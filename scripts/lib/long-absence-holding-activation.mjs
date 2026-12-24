import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { archiveAutomationPath } from "./archive-automation-paths.mjs";

export const LONG_ABSENCE_HOLDING_ACTIVATION = "long_absence_native_holding_v1";

export function longAbsenceHoldingCutover(now = Date.now(), root = archiveAutomationPath()) {
  return readActivation("long-absence-native-holding.json", LONG_ABSENCE_HOLDING_ACTIVATION, now, root);
}

export function longAbsenceMaintenanceCutover(now = Date.now(), root = archiveAutomationPath()) {
  return readActivation("long-absence-maintenance.json", "long_absence_maintenance_v1", now, root);
}

export function ticketNoticeNativeCutover(now = Date.now(), root = archiveAutomationPath()) {
  return readActivation("ticket-notice-native.json", "ticket_notice_native_v1", now, root);
}

function readActivation(fileName, policy, now, root) {
  let fd;
  try {
    let dir = root;
    for (const part of ["", "automation", "state"]) {
      if (part) dir = path.join(dir, part);
      const stat = lstatSync(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o022)) return null;
    }
    fd = openSync(path.join(dir, fileName), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) || stat.size > 300) return null;
    const row = JSON.parse(readFileSync(fd, "utf8"));
    if (Object.keys(row).sort().join(",") !== "activatedAt,policy" || row.policy !== policy
      || typeof row.activatedAt !== "string") return null;
    const activatedAt = Date.parse(row.activatedAt);
    if (!Number.isFinite(now) || !Number.isFinite(activatedAt) || activatedAt > now
      || row.activatedAt !== new Date(activatedAt).toISOString()) return null;
    return activatedAt;
  } catch { return null; }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function candidateCreatedAfterLongAbsenceCutover(candidate, cutover) {
  if (!Number.isFinite(cutover) || typeof candidate?.createdAt?.toMillis !== "function") return false;
  try {
    const created = candidate.createdAt.toMillis();
    return Number.isFinite(created) && created >= cutover;
  } catch { return false; }
}

export async function selectLongAbsenceAfterCutover(query, { cutover, limit = 4, signal, eligibilityIssue }) {
  const picked = [];
  let cursor, excludedBeforeCutover = 0;
  const preflight = {};
  while (!signal?.aborted) {
    const page = await (cursor ? query.startAfter(cursor) : query).limit(25).get();
    for (const row of page.docs) {
      const data = row.data();
      if (!candidateCreatedAfterLongAbsenceCutover(data, cutover)) {
        excludedBeforeCutover += 1;
        continue;
      }
      const issue = eligibilityIssue?.(data, row.id);
      if (issue) {
        preflight[issue] = (preflight[issue] || 0) + 1;
        continue;
      }
      if (picked.length === limit) return { picked, excludedBeforeCutover, preflight, backlog: true };
      picked.push(row);
    }
    if (page.docs.length < 25) break;
    cursor = page.docs.at(-1);
  }
  return { picked, excludedBeforeCutover, preflight, backlog: Boolean(signal?.aborted) };
}
