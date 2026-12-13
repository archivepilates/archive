import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// This is one signed-off review, not a general facility for muting alerts.
export function loadHealthReview(root, expectedDigest) {
  let fd;
  try {
    let dir = root;
    for (const part of ["automation", "state", "system-health-check", "operator-decisions"]) {
      dir = path.join(dir, part);
      const stat = lstatSync(dir);
      const denied = part === "operator-decisions" ? 0o077 : 0o022;
      if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & denied)) return null;
    }
    fd = openSync(path.join(dir, "2026-12-13-historical-chart-and-release.json"),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 ||
        (stat.mode & 0o077) || stat.size > 16384) return null;
    const { planDigest, evidence } = JSON.parse(readFileSync(fd, "utf8"));
    if (planDigest !== expectedDigest || digest(evidence) !== expectedDigest ||
        evidence.schemaVersion !== 1 || evidence.scope !== "internal_review_only") return null;
    return evidence;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function version(snapshot) {
  if (!snapshot?.exists || !snapshot.updateTime) throw new Error("Missing review source");
  return [snapshot.ref.path, snapshot.updateTime.seconds, snapshot.updateTime.nanoseconds];
}

// Match the exact three Firestore revisions verified by the operator. Any new
// submission, cancellation, retry or booking edit invalidates the decision.
export async function reviewedChartIds(db, decisions, states) {
  const candidates = new Map(states.filter(row => row.state === "overdue_failed" && row.needsAttention)
    .map(({ doc }) => [doc.id, doc]));
  const checks = (decisions || []).filter(row =>
    row.disposition === "closed_without_submission" && row.sourceState === "attended_unsubmitted_identity_held" &&
    row.notionProjectionChanged === false && candidates.has(row.recordId));
  if (!checks.length) return new Set();
  try {
    return await db.runTransaction(async tx => {
      const refs = [];
      for (const { recordId } of checks) {
        const { bookingId } = candidates.get(recordId).data;
        if (!/^[\w-]{1,160}$/.test(bookingId || "")) return new Set();
        refs.push(db.doc(`privateLessonChartRecords/${recordId}`), db.doc(`privateLessonChartRequests/${recordId}`),
          db.doc(`bookings/${bookingId}`));
      }
      const snapshots = await tx.getAll(...refs, { fieldMask: ["studioId"] });
      const matched = new Set();
      checks.forEach(({ recordId, sourceVersionDigest }, i) => {
        const group = snapshots.slice(i * 3, i * 3 + 3);
        const current = candidates.get(recordId).updateTime;
        if (group.length === 3 && group.every(s => s.exists && s.get("studioId") === "5330") &&
            group[0].updateTime.isEqual(current) && digest(group.map(version)) === sourceVersionDigest)
          matched.add(recordId);
      });
      return matched;
    }, { readOnly: true });
  } catch {
    return new Set();
  }
}

export function isReviewedMacRelease(run, release) {
  return release?.officialRoute === "mac_mini" && release.gitHubResult === "failed_before_deploy" &&
    release.disposition === "contents_verified_in_later_mac_release" &&
    run.headBranch === "main" && run.event === "workflow_dispatch" && run.conclusion === "failure" &&
    run.status === "completed" && run.databaseId === release.gitHubRun && run.attempt === release.attempt &&
    run.workflowDatabaseId === release.workflowId && run.headSha === release.failedSha;
}
