import fs from "node:fs";
import path from "node:path";
import { archiveAutomationPath } from "./archive-automation-paths.mjs";
import { readFixedConnection } from "./fixed-booking-templates.mjs";
import { receiptKey } from "./manual-alimtalk-receipt.mjs";

export function shouldCheckFixedBookings({ apply, download, scheduledRun, notificationRefresh, manual, steps }) {
  return apply && download && scheduledRun && !notificationRefresh && !manual &&
    ["memberProfiles", "reservations"].every(name => {
      const sources = steps.filter(step => step.name === name);
      const [source] = sources;
      return sources.length === 1 && source.exitCode === 0 && source.stdoutOk === true &&
        typeof source.stdout?.sourceImportId === "string" && source.stdout.sourceImportId.trim().length > 0;
    });
}

function readReport(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1 ||
        info.mode & 0o077 || info.size > 4_000_000) throw Error("unsafe_report");
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally { fs.closeSync(fd); }
}

function recentReports(directory, pattern, connectedAt, now) {
  const info = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!info) return [];
  if (!info.isDirectory() || fs.realpathSync(directory) !== directory || info.mode & 0o077 ||
      info.uid !== process.getuid()) throw Error("unsafe_directory");
  const rows = [];
  for (const name of fs.readdirSync(directory)) {
    const match = pattern.exec(name);
    if (!match) continue;
    const time = Number(match[1]);
    // Filter before opening. Never read old rosters, partial claims, previews or test sends.
    if (time <= connectedAt || now - time > 24 * 3600_000) continue;
    if (time > now || rows.length >= 100) throw Error("review_required");
    rows.push({ file: path.join(directory, name), time });
  }
  return rows.sort((a, b) => b.time - a.time);
}

function monthlyRecords(report, month) {
  if (!Array.isArray(report.finalResults) || !report.finalResults.length ||
      report.month !== month || report.retriesComplete !== true || report.status !== "final" ||
      !Array.isArray(report.hits) || report.verified !== report.hits.length || report.missing !== 0 ||
      report.duplicates !== 0 || report.unexpected !== 0 || report.baselineIntact !== true ||
      !report.hits.every(hit => hit.timeValid === true && hit.count === 1) ||
      !report.finalResults.every(row => row.kind === "unbooked" && row.month === month &&
        row.run?.runId === report.runId && row.exportProof?.total === report.total))
    return null;
  const key = row => JSON.stringify([row.registrationId, row.date, row.time]);
  const hits = new Set(report.hits.map(key));
  const booked = report.finalResults.flatMap(row => row.slots.filter(s => s.status === "booked").map(key));
  if (hits.size !== report.verified || new Set(booked).size !== booked.length ||
      booked.length !== hits.size || !booked.every(k => hits.has(k))) return null;
  return report.finalResults.filter(row => row.slots.some(slot => slot.status !== "booked"));
}

// Files are discovery evidence only, never a recipient source. Output is aggregate-only.
// No API here can claim a send, change a pass, or write to a queue.
export async function inspectFixedBookings({ db, now = Date.now(), root = archiveAutomationPath("operations") }) {
  const connectedAt = await readFixedConnection(db);
  if (connectedAt > now) throw Error("activation_in_future");
  const kst = new Date(now + 9 * 3600_000);
  const month = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
  const monthly = recentReports(path.join(root, month + "-fixed-booking"),
    /^verified(?:-contact|-extra)?-(\d{13})\.json$/, connectedAt, now);
  const deductions = recentReports(path.join(root, "fixed-cancel-watch"),
    /^deduction-confirmed-(\d{13})\.json$/, connectedAt, now);
  const summary = { mode: "evidence_only", sendAllowed: false, month, deduction: "awaiting_native_receipt",
    unbooked: "awaiting_final_export", review: 0, deferred: 0, priorOrDuplicate: 0, held: {} };
  const hold = code => { summary.held[code] = (summary.held[code] || 0) + 1; };
  const inputs = [];
  if (monthly.length) {
    const report = readReport(monthly[0].file);
    const cases = monthlyRecords(report, month);
    if (!cases) {
      summary.unbooked = "unconfirmed";
      hold("fixed_final_results_required");
    } else {
      summary.unbooked = cases.length ? "review" : "no_failure_reported";
      inputs.push(...cases);
    }
  }
  for (const report of deductions) {
    summary.deduction = "review";
    const row = readReport(report.file);
    if (row.kind === "deduction") inputs.push(row);
    else hold("fixed_deduction_unverified");
  }
  if (inputs.length > 100) throw Error("review_required");
  if (!inputs.length) return summary;
  const { previewFixedNotice } = await import("./fixed-booking-notices.mjs");
  const counts = new Map();
  for (const row of inputs) {
    const plan = previewFixedNotice(row, { now, connectedAt, priorKeys: new Set() });
    if (!plan.actionKey) { hold(plan.reason); continue; }
    const record = counts.get(plan.actionKey) ?? { status: plan.status, count: 0 };
    record.count++;
    counts.set(plan.actionKey, record);
  }
  if (counts.size) {
    const keys = [...counts.keys()];
    const existing = await db.getAll(...keys.flatMap(key => [
      db.doc("alimtalkCandidates/" + key), db.doc("alimtalkSends/" + key),
      db.doc("alimtalkManualReceiptKeys/" + receiptKey(key)),
    ]));
    if (existing.length !== keys.length * 3) throw Error("incomplete_read");
    for (const [i, key] of keys.entries()) {
      const record = counts.get(key);
      if (record.count !== 1 || existing.slice(3*i, 3*i+3).some(doc => doc.exists !== false))
        summary.priorOrDuplicate += record.count;
      else if (record.status === "deferred") summary.deferred++;
      else summary.review++;
    }
  }
  return summary;
}
