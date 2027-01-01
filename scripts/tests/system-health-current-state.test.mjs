import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import {
  canResolveHealthFinding, classifyPrivateRoundIssues, loadSyncRunEvidence,
  recoveredMainFailureIds, studioMateReservationSyncWindow, successfulSyncReport,
  summarizeSyncReports, unresolvedMainWorkflowFailures,
} from "../lib/system-health-current-state.mjs";
import { canAutoRetryQueueDocument, classifyNotionDocument, classifyQueueDocument, notionAttentionSummary, privateChartFolderHealth, queryCoverage } from "../lib/system-health-queue-policy.mjs";
import { classifyCloudReadError, readSystemHealthCloudState } from "../lib/system-health-cloud-state.mjs";
import { inspectHealthWorktrees } from "../lib/system-health-worktrees.mjs";
import { recordAutomationStatus } from "../lib/archive-core-ops-logging.mjs";
import { reviewedChartIds } from "../lib/system-health-operator-decisions.mjs";

const now = new Date("2026-09-05T02:00:00Z");
const step = (name) => ({ name, exitCode: 0, stdout: { ok: true,
  ...(name === "syncArchiveDashboardDbFromExcels" ? { firebaseSync: { ok: true, firestorePatch: { ok: true } } } : {}),
  ...(name === "syncArchiveDashboardDbFromExport" ? { firestorePatch: { ok: true } } : {}),
} });
const report = (overrides = {}) => ({
  source: "studiomate_excel_emergency_mode", mode: "apply", ok: true, download: true,
  finishedAt: "2026-09-04T10:15:00Z",
  steps: ["download", "memberProfiles", "memberPhoneDedupe", "reservations", "deletedClassLogs"].map(step), ...overrides,
});
const entry = (date, value) => ({ file: `${date}-run-apply.json`, report: value });
const helpFailure = (reason = "roster_generation_unverified") => ({
  name: "helpMemberRoster", exitCode: 1, stdoutOk: false,
  stdout: { ok: false, status: "held", reason },
});
const helpPublished = (observedAt) => ({
  ...step("helpMemberRoster"), stdout: { ok: true, status: "general_published", observedAt },
});

test("sync success requires complete source apply, not fresh partial or dry-run output", () => {
  assert.equal(successfulSyncReport(report()), true);
  for (const value of [
    report({ mode: "dry-run" }), report({ source: "child_import" }), report({ download: false }),
    report({ skippedImports: "missing source" }), report({ finishedAt: "invalid" }), report({ steps: [step("download")] }),
    report({ steps: report().steps.map((item) => item.name === "reservations" ? { ...item, stdoutOk: false } : item) }),
  ]) assert.equal(successfulSyncReport(value), false);
});

test("only a fresh, unambiguous latest member import supplies internal-seat evidence privately", () => {
  const steps = report().steps;
  const proof = "a".repeat(64);
  steps[0].stdout.startedAt = now.toISOString();
  steps[1].stdout.internalSeatProofs = [proof];
  const current = report({ steps, finishedAt: now.toISOString() });
  const sample = (latest) => {
    const seen = [];
    const summary = summarizeSyncReports([entry("1", current), entry("2", latest)], {
      nowMs: now.getTime(), maxAgeMinutes: 95, onSeatProofs: values => seen.push(...values),
    });
    assert.equal(JSON.stringify(summary).includes(proof), false);
    return seen;
  };
  assert.deepEqual(sample(current), [proof]);
  for (const invalid of [
    { notificationRefresh: true }, { download: false }, { mode: "dry-run" },
    { steps: [...steps, steps[1]] }, { steps: report().steps },
    { steps: [step("download"), ...steps.slice(1)] },
    { steps: [{ ...steps[0], stdout: { ok: true, startedAt: report().finishedAt } }, ...steps.slice(1)] },
    { steps: steps.map(item => item.name === "memberProfiles" ? { ...item, exitCode: 1 } : item) },
    { finishedAt: report().finishedAt }, { finishedAt: "2026-09-05T02:01:00Z" },
  ]) assert.deepEqual(sample({ ...current, ...invalid }), []);
});

test("approved sales fallback is successful only with download and DB success", () => {
  const value = report({ source: "archive_dashboard_sales_daily", dbSyncSucceeded: true,
    steps: [step("downloadSalesExcels"), { ...step("syncArchiveDashboardDbFromExcels"), exitCode: 1 }, step("syncArchiveDashboardDbFromExport")] });
  assert.equal(successfulSyncReport(value), true);
  assert.equal(successfulSyncReport({ ...value, steps: value.steps.slice(1) }), false);
  assert.equal(successfulSyncReport({ ...value, dbSyncSucceeded: false }), false);
});

test("contract failures stay actionable without invalidating member/reservation source freshness", () => {
  const value = report({ finishedAt: now.toISOString(), steps: [...report().steps,
    { name: "membershipContractDiscovery", exitCode: 0, stdoutOk: false,
      stdout: { ok: false }, stderr: "member_coverage_review_1" }] });
  assert.equal(successfulSyncReport(value), true);
  const evidence = summarizeSyncReports([entry("2026-09-05T02", value)], { nowMs: now.getTime(), maxAgeMinutes: 95 });
  assert.equal(evidence.stale, false);
  assert.equal(evidence.latestAttemptSucceeded, true);
  assert.equal(evidence.consecutiveFailures, 0);
  assert.deepEqual(evidence.contractIssues, [{ name: "membershipContractDiscovery", reason: "member_coverage_review_1" }]);
});

test("staff sidecar errors stay actionable without invalidating canonical source freshness", () => {
  const value = report({ status: "partial", finishedAt: now.toISOString(), steps: [...report().steps,
    { name: "staffEmployment", exitCode: 1, stdoutOk: false, stdout: { ok: false, error: "incomplete_staff_roster" } }] });
  assert.equal(successfulSyncReport(value), true);
  const evidence = summarizeSyncReports([entry("2026-09-05T02", value)], { nowMs: now.getTime(), maxAgeMinutes: 95 });
  assert.equal(evidence.stale, false);
  assert.equal(evidence.latestAttemptSucceeded, true);
  assert.deepEqual(evidence.staffEmploymentIssues, [{ name: "staffEmployment", reason: "incomplete_staff_roster" }]);
  const brokenImport = { ...value, steps: value.steps.map(s => s.name === "reservations" ? { ...s, exitCode: 1 } : s) };
  assert.equal(successfulSyncReport(brokenImport), false);
});

test("health-only evidence separates 18 partial syncs from the last verified Help publish", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "health-help-evidence-test-"));
  const healthNow = Date.parse("2026-12-02T01:52:00Z");
  const priorFinish = "2026-12-01T07:25:44.000Z";
  const priorObservation = "2026-12-01T07:22:00.000Z";
  const options = { nowMs: healthNow, maxAgeMinutes: 95 };
  const store = (value) => writeFileSync(path.join(dir, entry(value.finishedAt, value).file), JSON.stringify(value));
  try {
    store(report({ finishedAt: priorFinish, steps: [...report().steps, helpPublished(priorObservation)] }));
    for (let i = 0; i < 18; i++) {
      const steps = report().steps;
      const download = new Date(healthNow - (12 + i * 60) * 60000).toISOString();
      steps[0].stdout = { ok: true, startedAt: download,
        downloads: { reservation: { range: { startDate: "2026-12-01", endDate: "2026-12-13" } } } };
      store(report({ status: "partial", finishedAt: new Date(Date.parse(download) + 600000).toISOString(),
        steps: [...steps, { name: "membershipContractDiscovery", exitCode: 0, stdoutOk: false, stderr: "member_coverage_review_1" }, helpFailure()] }));
    }
    const outcome = loadSyncRunEvidence(dir, { ...options, monitorHelpRoster: true });
    assert.equal(outcome.latestAttemptSucceeded, true);
    assert.equal(outcome.consecutiveFailures, 0);
    assert.equal(outcome.stale, false);
    assert.equal(outcome.successAgeMinutes, 12);
    assert.equal(outcome.reservationRange.endDate, "2026-12-13");
    assert.equal(outcome.contractIssues[0].reason, "member_coverage_review_1");
    assert.deepEqual(outcome.helpRoster, { state: "failed", reason: "roster_generation_unverified",
      lastVerifiedPublishAt: priorFinish, lastPublishedSourceObservedAt: priorObservation });
    const legacy = loadSyncRunEvidence(dir, options);
    assert.equal(legacy.latestAttemptSucceeded, false);
    assert.equal(legacy.consecutiveFailures, 18);
    assert.equal(legacy.lastSuccessAt, priorFinish);
    assert.equal("helpRoster" in legacy, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Help holds cannot mask failed or stale primary sources", () => {
  const options = { nowMs: now.getTime(), maxAgeMinutes: 95, monitorHelpRoster: true };
  const hold = { ...helpFailure(), stderr: "synthetic private detail" };
  const steps = report().steps;
  steps[0].stdout.startedAt = "2026-09-04T10:00:00Z";
  const partial = report({ status: "partial", finishedAt: now.toISOString(), steps: [hold, ...steps] });
  const stale = summarizeSyncReports([entry("2026-09-05T02", partial)], options);
  assert.equal(stale.latestAttemptSucceeded, true);
  assert.equal(stale.stale, true);
  assert.equal(stale.successAgeMinutes, 960);
  for (const name of ["reservations", "holdingRosterDiscovery", "privateSessionLedgerDeltaVerify"]) {
    const failed = { name, exitCode: 1, stderr: "source step failed" };
    const unavailable = summarizeSyncReports([entry("2026-09-05T02", { ...partial,
      steps: [hold, ...steps.filter(step => step.name !== name), failed] })], options);
    assert.equal(unavailable.latestAttemptSucceeded, false);
    assert.equal(unavailable.consecutiveFailures, 1);
    assert.equal(unavailable.stale, true);
    assert.equal(unavailable.failedStep, name);
    assert.equal(unavailable.error, "source step failed");
    assert.equal(unavailable.helpRoster.state, "failed");
    assert.doesNotMatch(JSON.stringify(unavailable), /synthetic private detail/);
  }
});

test("untrusted Help error details and non-apply receipts cannot enter health evidence", () => {
  const options = { nowMs: now.getTime(), maxAgeMinutes: 95, monitorHelpRoster: true };
  const syntheticPrivate = "synthetic-private@example.invalid";
  const hold = summarizeSyncReports([entry("2026-09-05T02", report({
    steps: [...report().steps, { ...helpFailure(syntheticPrivate), stderr: syntheticPrivate }],
  }))], options);
  assert.equal(hold.helpRoster.reason, "publish_step_failed");
  assert.doesNotMatch(JSON.stringify(hold), /synthetic-private/);
  for (const overrides of [{ mode: "dry-run" }, { download: false }, { source: "studiomate_notification_refresh" }]) {
    const fake = summarizeSyncReports([entry("2026-09-05T02", report({ ...overrides,
      steps: [...report().steps, helpPublished("2026-09-04T10:12:00Z")],
    }))], options);
    assert.equal(fake.helpRoster.state, "not_run");
    assert.equal(fake.helpRoster.lastVerifiedPublishAt, "");
  }
});

test("nested sales Firestore failures and missing write evidence cannot reset freshness", () => {
  for (const firebaseSync of [undefined, null, { ok: false, firestorePatch: { ok: false, status: 403 } }, { ok: true, firestorePatch: { ok: false } }]) {
    const value = report({ source: "archive_dashboard_sales_daily", dbSyncSucceeded: true,
      steps: [step("downloadSalesExcels"), { ...step("syncArchiveDashboardDbFromExcels"), stdout: { ok: true, firebaseSync } }] });
    assert.equal(successfulSyncReport(value), false);
    assert.equal(summarizeSyncReports([entry("2026-09-05T02", value)], { nowMs: now.getTime(), maxAgeMinutes: 95 }).failedStep, "syncArchiveDashboardDbFromExcels");
  }
});

test("a fresh failure does not reset source freshness or last success", () => {
  const value = summarizeSyncReports([
    entry("2026-09-04T10", report()),
    entry("2026-09-05T01", report({ ok: false, steps: [{ name: "download", exitCode: 1, stderr: "Executable doesn't exist at /runtime/browser\nother detail" }] })),
    { file: "2026-09-05T02-member-import-apply.json", report: report() },
  ], { nowMs: now.getTime(), maxAgeMinutes: 95 });
  assert.equal(value.stale, true);
  assert.equal(value.latestAttemptSucceeded, false);
  assert.equal(value.consecutiveFailures, 1);
  assert.equal(value.lastSuccessAt, report().finishedAt);
  assert.equal(value.missingBrowserExecutable, true);
});

test("fresh completion cannot conceal an old source snapshot", () => {
  const steps = report().steps;
  steps[0].stdout.startedAt = "2026-09-04T10:00:00Z";
  const value = summarizeSyncReports([entry("2026-09-05T02", report({ steps, finishedAt: now.toISOString() }))], { nowMs: now.getTime(), maxAgeMinutes: 95 });
  assert.equal(value.stale, true);
  assert.equal(value.successAgeMinutes, 960);
});

test("missing, corrupt and child reports cannot create success evidence", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "health-evidence-test-"));
  try {
    writeFileSync(path.join(dir, "2026-09-04-run-apply.json"), JSON.stringify(report()));
    writeFileSync(path.join(dir, "2026-09-05-run-apply.json"), "incomplete json");
    writeFileSync(path.join(dir, "2026-09-06-run-dry-run.json"), JSON.stringify(report()));
    const result = loadSyncRunEvidence(dir, { nowMs: now.getTime(), maxAgeMinutes: 95 });
    assert.equal(result.latestAttemptSucceeded, false);
    assert.equal(result.consecutiveFailures, 1);
    assert.equal(loadSyncRunEvidence(path.join(dir, "missing")).lastSuccessAt, "");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("reservation sync catches up across a failed midnight boundary without shrinking the future range", () => {
  const result = studioMateReservationSyncWindow({
    now: new Date("2026-09-07T03:00:00Z"),
    evidence: {
      latestAttemptSucceeded: false,
      lastSuccessAt: "2026-09-04T10:08:28Z",
      reservationRange: { startDate: "2026-09-04", endDate: "2026-09-13" },
    },
  });
  assert.deepEqual(result, {
    startDate: "2026-09-04",
    endDate: "2026-09-20",
    catchup: true,
    reason: "recover_gap_since_last_success",
    today: "2026-09-07",
  });
});

test("reservation sync performs one overnight catch-up and then returns to the current day", () => {
  const overnight = studioMateReservationSyncWindow({
    now: new Date("2026-09-07T00:00:00Z"),
    evidence: {
      latestAttemptSucceeded: true,
      lastSuccessAt: "2026-09-06T14:15:00Z",
      reservationRange: { startDate: "2026-09-06", endDate: "2026-09-13" },
    },
  });
  assert.equal(overnight.startDate, "2026-09-06");
  assert.equal(overnight.catchup, true);

  const current = studioMateReservationSyncWindow({
    now: new Date("2026-09-07T01:00:00Z"),
    evidence: {
      latestAttemptSucceeded: true,
      lastSuccessAt: "2026-09-07T00:15:00Z",
      reservationRange: { startDate: "2026-09-06", endDate: "2026-09-20" },
    },
  });
  assert.equal(current.startDate, "2026-09-07");
  assert.equal(current.catchup, false);
});

test("reservation catch-up is capped and explicit ranges remain exact", () => {
  const capped = studioMateReservationSyncWindow({
    now: new Date("2026-09-07T03:00:00Z"),
    evidence: {
      latestAttemptSucceeded: false,
      lastSuccessAt: "2026-08-20T00:00:00Z",
      reservationRange: { startDate: "2026-08-20", endDate: "2026-08-30" },
    },
  });
  assert.equal(capped.startDate, "2026-08-31");
  assert.equal(capped.endDate, "2026-09-20");

  const explicit = studioMateReservationSyncWindow({
    now: new Date("2026-09-07T03:00:00Z"),
    requestedStartDate: "2026-09-04",
    requestedEndDate: "2026-09-04",
    evidence: capped,
  });
  assert.deepEqual(explicit, {
    startDate: "2026-09-04",
    endDate: "2026-09-04",
    catchup: false,
    reason: "explicit_range",
    today: "2026-09-07",
  });
});

const run = (id, conclusion, overrides = {}) => ({ databaseId: id, workflowDatabaseId: 42, workflowName: "affected-check", headBranch: "main", status: "completed", conclusion, createdAt: `2026-09-0${id}T00:00:00Z`, ...overrides });
test("CI requires later success for the same workflow and branch", () => {
  assert.deepEqual(unresolvedMainWorkflowFailures([run(1, "failure"), run(2, "success")]), []);
  assert.deepEqual(recoveredMainFailureIds([run(1, "failure"), run(2, "success")]), ["1"]);
  for (const other of [run(1, "success"), run(3, "success", { headBranch: "feature" }), run(3, "success", { workflowDatabaseId: 99 }), run(3, "cancelled"), run(3, "", { status: "queued" })]) {
    assert.equal(unresolvedMainWorkflowFailures([run(2, "failure"), other]).some((item) => item.databaseId === 2), true);
    assert.deepEqual(recoveredMainFailureIds([run(2, "failure"), other]), []);
  }
});

test("round checker distinguishes unchecked attendance, cancellation and exclusions", () => {
  const booking = (id, data = {}) => ({ id, data: { lessonType: "private", lectureDate: "2026-09-04", appStatus: "reserved", attendanceStatus: "unchecked", sessionOrder: { privateCumulativeRound: 3 }, ...data } });
  const result = classifyPrivateRoundIssues([
    booking("unchecked"), booking("unchecked-without-round", { sessionOrder: { counted: false, excludedReason: "past_unchecked_attendance" } }), booking("cancelled", { status: "cancelled" }),
    booking("source-cancelled", { sourceStatus: "lecture_deleted" }),
    booking("attended", { attendanceStatus: "attended" }),
    booking("future", { lectureDate: "2026-09-06" }),
    booking("duplicate", { archiveBooking: { isCanonical: false } }),
    booking("absent", { attendanceStatus: "absent" }), booking("group", { lessonType: "group" }),
  ], { now });
  assert.deepEqual(result.pastUncheckedWithOrder.map((doc) => doc.id), ["unchecked"]);
  assert.deepEqual(result.pastUnchecked.map((doc) => doc.id), ["unchecked", "unchecked-without-round"]);
  assert.deepEqual(result.cancelledWithOrder.map((doc) => doc.id), ["cancelled", "source-cancelled"]);
  assert.deepEqual(result.countable.map((doc) => doc.id), ["attended", "future"]);
  assert.deepEqual(result.excludedWithOrder.map((doc) => doc.id), ["duplicate", "absent"]);
});

test("resolution requires completed coverage and positive CI recovery evidence", () => {
  const finding = { findingId: "old", checkKey: "github-ci", sourceRefs: ["workflow:main:1"] };
  assert.equal(canResolveHealthFinding(finding, new Set(), new Set(["github-ci"])), false);
  assert.equal(canResolveHealthFinding(finding, new Set(), new Set(["github-ci", "github-run:1"])), true);
  assert.equal(canResolveHealthFinding(finding, new Set(["old"]), new Set(["github-ci", "github-run:1"])), false);
  assert.equal(canResolveHealthFinding({ ...finding, checkKey: "private-attendance", sourceRefs: ["bookings/1"] }, new Set(), new Set(["private-attendance"])), false);
  assert.equal(canResolveHealthFinding(
    { ...finding, checkKey: "private-chart-state", sourceRefs: ["privateLessonChartRequests/1", "bookings/1"] },
    new Set(),
    new Set(["private-chart-state", "privateLessonChartRequests/1", "bookings/1"]),
  ), true);
  assert.equal(canResolveHealthFinding({ findingId: "admin", title: "운영자 Firestore 권한 검증 실패" }, new Set(), new Set()), false);
});

// Parse the real runner functions so persistence ordering and read-only guards cannot drift from these tests.
const require = createRequire(import.meta.url);
const ts = require("../../firebase/kangsain-functions/functions/node_modules/typescript");
const runner = readFileSync(new URL("../run-system-health-check.mjs", import.meta.url), "utf8");
const tree = ts.createSourceFile("health.mjs", runner, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
function runnerFunction(name, globals) {
  const node = tree.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === name);
  assert.ok(node, name);
  return vm.runInNewContext(`(${node.getText(tree)})`, globals);
}
const baseGlobals = (overrides = {}) => ({
  READ_ONLY: true, MODE: "weekly", REPAIR: false, findings: [], repairs: [], checked: [], completedChecks: new Set(), now,
  runId: "synthetic-health-test", REPORT_DIR: "/unused", path, console: { log() {} },
  effectiveSeverityRank: () => 0, needsCodexAction: () => false, ...overrides,
});

function findingHarness(overrides = {}) {
  const globals = baseGlobals({
    stableId: runnerFunction("stableId", { require }), cleanArray: (value) => Array.isArray(value) ? value.filter(Boolean) : [],
    ...overrides,
  });
  globals.addFinding = runnerFunction("addFinding", globals);
  globals.reportQueueCoverage = runnerFunction("reportQueueCoverage", globals);
  return globals;
}

function resolves(prior, current) {
  return canResolveHealthFinding(prior, new Set(current.findings.map((finding) => finding.findingId)), current.completedChecks);
}

async function queueAudit({ active = [], failed = [], activeError = null, failuresComplete = true } = {}) {
  const globals = findingHarness({
    RECENT_FAILURE_MINUTES: 10080, db: {}, queueWorkers: new Map(), classifyQueueDocument, queryCoverage, canAutoRetryQueueDocument,
    loadStatusDocs: async () => { if (activeError) throw activeError; return active; },
    loadRecentQueueFailures: async () => ({ docs: failed, coverage: { complete: failuresComplete } }),
  });
  await runnerFunction("inspectQueue", globals)({ collection: "jobs", area: "queue", title: "queue", staleStatuses: ["processing"], staleMinutes: 30 });
  return globals;
}

test("queue age/failure identity is stable across counts and date errors, then resolves on full verification", async () => {
  const past = new Date(now.getTime() - 7200000);
  const first = await queueAudit({ active: [
    { id: "old", data: { status: "pending", createdAt: past } },
    { id: "undated", data: { status: "retry" } },
  ], failed: [{ id: "failed-1" }] });
  assert.deepEqual(first.findings.map((finding) => finding.checkKey), ["queue:jobs:age", "queue:jobs:failed"]);
  const changed = await queueAudit({ active: [{ id: "new-undated", data: { status: "pending" } }], failed: [{ id: "failed-2" }, { id: "failed-3" }] });
  assert.deepEqual(changed.findings.map((finding) => finding.findingId), first.findings.map((finding) => finding.findingId));
  assert.equal(first.findings.every((prior) => !resolves(prior, changed)), true);
  const healthy = await queueAudit();
  assert.equal(first.findings.every((prior) => resolves(prior, healthy)), true);
  assert.equal(healthy.completedChecks.has("queue:jobs:coverage"), true);
});

test("capped and permission-failed queue reads preserve prior age, failure and coverage findings", async () => {
  const prior = await queueAudit({ active: [{ id: "overdue", data: { status: "pending", createdAt: new Date(0) } }], failed: [{ id: "failed" }] });
  const capped = await queueAudit({
    active: Array.from({ length: 250 }, (_, id) => ({ id: String(id), data: { status: "pending", nextRunAt: new Date(now.getTime() + 60000) } })),
    failuresComplete: false,
  });
  const denied = await queueAudit({ activeError: { code: 7 }, failuresComplete: false });
  const coverage = capped.findings.find((finding) => finding.checkKey === "queue:jobs:coverage");
  assert.ok(coverage);
  assert.equal(denied.findings[0].findingId, coverage.findingId);
  for (const partial of [capped, denied]) {
    assert.equal(prior.findings.every((finding) => !resolves(finding, partial)), true);
    assert.equal(partial.completedChecks.size, 0);
  }
  assert.equal(resolves(coverage, await queueAudit()), true);
});

async function notionAudit(rows, error = null, { auditNow = now, collectionName = "privateLessonChartRecords", folderState = "active" } = {}) {
  const globals = findingHarness({ now: auditNow, classifyNotionDocument, notionAttentionSummary, queryCoverage,
    reviewedChartIds, privateChartFolderHealth, healthReview: null, chartRetryPin: null, db: {
    doc: path => ({ path }),
    async getAll(ref, options) {
      assert.equal(ref.path, "syncStates/privateLessonNotionReconciliation");
      assert.deepEqual(Array.from(options.fieldMask), ["folderState", "folderCheckedAt"]);
      if (folderState === "denied") throw Error("denied");
      return [{ data: () => ({ folderState, folderCheckedAt: auditNow.getTime() }) }];
    },
    collection: (collection) => ({
    where(field, op, statuses) {
      assert.equal(field, "notionSync.status");
      assert.equal(op, "in");
      assert.deepEqual(Array.from(statuses), ["pending", "failed"]);
      return this;
    },
    limit(limit) { assert.equal(limit, 250); return this; },
    async get() {
      if (collection === collectionName && error) throw error;
      return { docs: collection === collectionName ? rows.filter((data) => ["pending", "failed"].includes(data.notionSync?.status))
        .map((data, index) => ({ id: String(index), data: () => data })) : [] };
    },
  }) } });
  await runnerFunction("checkNotionSync", globals)();
  return globals;
}

test("ongoing folder incident is independent of chart count, stable and never auto-repaired", async () => {
  const [incident] = (await notionAudit([], null, { folderState: "trashed" })).findings;
  assert.equal(incident.checkKey, "notion:privateLessonChartRecords:ongoingFolder");
  assert.equal(incident.autoRepairable, false);
  assert.match(incident.cause, /휴지통/);
  for (const folderState of ["trashed", "moved", "denied"]) {
    const check = await notionAudit([], null, { folderState });
    assert.equal(check.findings.length, 1);
    assert.equal(check.findings[0].findingId, incident.findingId);
    assert.equal(resolves(incident, check), false);
  }
  assert.equal(resolves(incident, await notionAudit([])), true);
});

test("Notion stable findings resolve for fully verified aliases, never a capped or failed sample", async () => {
  const first = await notionAudit([{ notionSync: { status: "pending" }, updatedAt: new Date(0) }]);
  const changed = await notionAudit(Array(3).fill({ notionSync: { status: "failed" }, updatedAt: new Date(0) }));
  const prior = first.findings[0];
  assert.equal(prior.checkKey, "notion:privateLessonChartRecords:sync");
  assert.equal(changed.findings[0].findingId, prior.findingId);
  const alias = { notionSync: { status: "pending" }, notionProjectionControl: { aliasOfRecordId: "owner" } };
  const partial = await notionAudit(Array(250).fill(alias));
  const denied = await notionAudit([], { code: 7 });
  assert.equal(resolves(prior, partial), false);
  assert.equal(resolves(prior, denied), false);
  const coverage = partial.findings[0];
  assert.equal(coverage.checkKey, "notion:privateLessonChartRecords:coverage");
  assert.equal(coverage.findingId, denied.findings[0].findingId);
  const healthy = await notionAudit([...Array(6).fill(alias), ...Array(2).fill({ ...alias, notionSync: { status: "failed" } })]);
  assert.equal(resolves(prior, healthy), true);
  assert.equal(resolves(coverage, healthy), true);
});

test("Notion chart report labels verified fixtures and submitted backlog without hiding historical or undated issues", async () => {
  const failed = { notionSync: { status: "failed", failedAt: new Date(0) } };
  const fixture = { ...failed, isTest: true, source: "notion_projection_live_canary", studioId: "notion-live-canary",
    recordId: "0", requestId: "0", memberId: "0", staffId: "0", bookingId: "0", memberPhone: "", staffPhone: "" };
  const rows = [fixture, { ...failed, studioId: "5330", postSubmittedAt: new Date(0) }, { notionSync: { status: "pending" } }];
  const audit = await notionAudit(rows);
  const finding = audit.findings[0];
  const chart = audit.checked.find(({ id }) => id === "notion:privateLessonChartRecords");
  assert.equal(chart.coverage.complete, true);
  assert.deepEqual({ ...chart.chartIssueKinds }, { verifiedFixture: 1, outOfScopeUnverified: 0, submittedProjection: 1,
    preSubmitIdentityHold: 0, identityHoldWithProjectionEvidence: 0, other: 1 });
  assert.equal(chart.issueRefs.length, 3);
  assert.match(finding.cause, /확인필요 3건.*날짜 미상 1.*제출 증거 있음 1.*검증용 데이터 1/);
  assert.equal(audit.completedChecks.has(finding.checkKey), false);
  const capped = await notionAudit([...rows, ...Array(247).fill(failed)]);
  assert.equal(capped.findings[0].checkKey, "notion:privateLessonChartRecords:coverage");
  assert.match(capped.findings[1].cause, /250건 이상/);
  assert.equal(resolves(finding, capped), false);
  const survey = await notionAudit(rows, null, { collectionName: "privateSurveyResponses" });
  assert.doesNotMatch(survey.findings[0].cause, /검증용 데이터/);
});

test("linked identity holds and out-of-scope records with no fixture provenance stay actionable", async () => {
  const failed = { status: "failed", failedAt: new Date(0),
    error: "Notion 회원 폴더 자동 연결 확인 필요: 회원·강사·제출 원본 신원이 일치하지 않습니다." };
  const linked = Array.from({ length: 6 }, (_, i) => ({ studioId: "5330", recordId: String(i), requestId: String(i),
    gptStatus: "waiting_post", ...(i < 2 ? { cancelledAt: new Date(0) } : {}),
    notionSync: i < 3 ? { ...failed, pageId: "synthetic-member-page" }
      : { ...failed, instructorPageId: "synthetic-instructor-page", syncedAt: new Date(0) },
  }));
  const unknownScope = Array.from({ length: 2 }, () => ({ studioId: "non-production-scope", prePlan: { synthetic: true },
    postRecord: { synthetic: true }, notionSync: failed }));
  const audit = await notionAudit([...linked, ...unknownScope]);
  const chart = audit.checked.find(({ id }) => id === "notion:privateLessonChartRecords");
  assert.deepEqual({ ...chart.chartIssueKinds }, { verifiedFixture: 0, outOfScopeUnverified: 2, submittedProjection: 0,
    preSubmitIdentityHold: 0, identityHoldWithProjectionEvidence: 6, other: 0 });
  assert.equal(chart.overdueFailed, 8);
  assert.equal(chart.cancelledWithoutSubmission, 0);
  assert.equal(chart.issueRefs.length, 8);
  const finding = audit.findings[0];
  assert.equal(finding.severity, "action_required");
  assert.match(finding.cause, /확인필요 8건.*기존 연결·동기화 흔적이 있는 신원 보류 6.*센터 외·테스트 출처 미확인 2/);
  assert.match(finding.suggestedAction, /검증된 테스트로 간주하지 않고 확인 대상으로 유지/);
  assert.equal(audit.completedChecks.has(finding.checkKey), false);
});

// Exercise both real persistence paths against synthetic in-memory collections only.
function notionFindingStore() {
  const rows = new Map();
  const snapshot = (ref) => ({ ref, id: ref.id, exists: rows.has(ref.path), data: () => rows.get(ref.path) });
  const apply = (ref, data) => rows.set(ref.path, { ...rows.get(ref.path), ...data });
  const db = {
    collection(name) {
      assert.ok(["systemHealthFindings", "codexActionQueue", "systemHealthRuns"].includes(name));
      const filters = [];
      return {
        doc(id) {
          const ref = { id, path: `${name}/${id}` };
          return { ...ref, get: async () => snapshot(ref), set: async (data) => apply(ref, data) };
        },
        where(field, op, value) { filters.push((data) => op === "in" ? value.includes(data[field]) : data[field] === value); return this; },
        limit() { return this; },
        async get() {
          return { docs: [...rows].filter(([key, data]) => key.startsWith(`${name}/`) && filters.every((filter) => filter(data)))
            .map(([key]) => snapshot({ id: key.split("/")[1], path: key })) };
        },
      };
    },
    batch() {
      const writes = [];
      return { set: (ref, data) => writes.push([ref, data]), commit: async () => { for (const [ref, data] of writes) apply(ref, data); } };
    },
  };
  return {
    rows,
    async persist(audit) {
      const globals = { ...audit, db, READ_ONLY: false, NO_EMAIL: true,
        FieldValue: { serverTimestamp: () => "synthetic-timestamp" },
        canResolveHealthFinding, needsCodexAction: (finding) => finding.severity === "action_required",
        effectiveSeverityRank: (finding, ranks) => ranks[finding.severity],
        writeFileSync() {}, recordAutomationStatus: async () => {},
        sendAttentionEmail: () => assert.fail("Email is prohibited in synthetic tests"),
      };
      globals.syncCodexActionQueue = runnerFunction("syncCodexActionQueue", globals);
      await runnerFunction("writeResults", globals)();
    },
    finding: (id) => rows.get(`systemHealthFindings/${id}`),
    queue: (id) => rows.get(`codexActionQueue/${id}`),
  };
}

test("fresh Notion failures retain initial grace without opening incidents or proving recovery", async () => {
  for (const collectionName of ["privateLessonChartRecords", "privateSurveyResponses"]) {
    const audit = await notionAudit([{ notionSync: { status: "failed", failedAt: now, error: "synthetic failure" } }], null, { collectionName });
    assert.equal(audit.findings.length, 0);
    assert.equal(audit.completedChecks.has(`notion:${collectionName}:sync`), false);
    assert.equal(audit.checked.find((item) => item.id === `notion:${collectionName}`).withinGrace, 1);
    const store = notionFindingStore();
    await store.persist(audit);
    assert.equal([...store.rows.keys()].some((key) => /^(systemHealthFindings|codexActionQueue)\//.test(key)), false);
  }
});

test("refreshed failed and pending retries cannot resolve either existing Notion incident store", async () => {
  for (const collectionName of ["privateLessonChartRecords", "privateSurveyResponses"]) {
    const prior = (await notionAudit([{ notionSync: { status: "failed", failedAt: new Date(0) } }], null, { collectionName })).findings[0];
    for (const [status, timestamp] of [["failed", "failedAt"], ["failed", "attemptedAt"], ["pending", "pendingAt"], ["pending", "attemptedAt"]]) {
      for (const queueStatus of ["open", "in_progress", "blocked"]) {
        const store = notionFindingStore();
        store.rows.set(`systemHealthFindings/${prior.findingId}`, { ...prior, status: "open" });
        store.rows.set(`codexActionQueue/${prior.findingId}`, { ...prior, queueId: prior.findingId, source: "system-health-check", status: queueStatus });
        for (const minutesAgo of [5, 0]) {
          const audit = await notionAudit([{ notionSync: { status, [timestamp]: new Date(now.getTime() - minutesAgo * 60000), error: "synthetic retry" } }], null, { collectionName });
          assert.equal(audit.findings.length, 0);
          assert.equal(resolves(prior, audit), false);
          await store.persist(audit);
          assert.equal(store.finding(prior.findingId).status, "open");
          assert.equal(store.queue(prior.findingId).status, queueStatus);
          assert.equal(store.finding(prior.findingId).resolvedAt, undefined);
          assert.equal(store.queue(prior.findingId).resolvedAt, undefined);
        }
      }
    }
  }
});

test("verified or explicitly deferred Notion recovery closes both stores and genuine recurrence reopens them", async () => {
  const failed = { notionSync: { status: "failed", failedAt: new Date(0), error: "synthetic failure" } };
  const deferred = { gptStatus: "waiting_post", notionSync: { status: "pending", error: "", deferredVersion: "synthetic-digest" } };
  const recoveries = [
    [{ notionSync: { status: "synced", syncedAt: now } }],
    [{ ...deferred, notionSync: { ...deferred.notionSync, deferredReason: "awaiting_submission" } }],
    [{ ...deferred, cancelledAt: now, notionSync: { ...deferred.notionSync, deferredReason: "cancelled_without_submission" } }],
  ];
  for (const rows of recoveries) {
    const store = notionFindingStore();
    const initial = await notionAudit([failed]);
    const prior = initial.findings[0];
    await store.persist(initial);
    assert.equal(store.finding(prior.findingId).status, "open");
    assert.equal(store.queue(prior.findingId).status, "open");
    const firstSeenAt = store.queue(prior.findingId).firstSeenAt;
    const recovered = await notionAudit(rows);
    assert.equal(resolves(prior, recovered), true);
    await store.persist(recovered);
    assert.equal(store.finding(prior.findingId).status, "resolved");
    assert.equal(store.queue(prior.findingId).status, "resolved");
    const fresh = { notionSync: { status: "failed", failedAt: now, error: "synthetic recurrence" } };
    await store.persist(await notionAudit([fresh]));
    assert.equal(store.finding(prior.findingId).status, "resolved");
    assert.equal(store.queue(prior.findingId).status, "resolved");
    const recurrence = await notionAudit([fresh], null, { auditNow: new Date(now.getTime() + 61 * 60000) });
    assert.equal(recurrence.findings[0].findingId, prior.findingId);
    await store.persist(recurrence);
    assert.equal(store.finding(prior.findingId).status, "open");
    assert.equal(store.queue(prior.findingId).status, "open");
    assert.equal(store.queue(prior.findingId).firstSeenAt, firstSeenAt);
  }
});

async function cloudAudit({ deniedCode, partial = false, noBackup = false, newSchedule = false } = {}) {
  const database = { name: "projects/test/databases/(default)", uid: "test-generation",
    deleteProtectionState: "DELETE_PROTECTION_ENABLED", pointInTimeRecoveryEnablement: "POINT_IN_TIME_RECOVERY_ENABLED" };
  const request = async ({ url, method }) => {
    assert.equal(method, "GET");
    if (deniedCode) throw { code: deniedCode };
    if (url.endsWith("/backupSchedules")) return { data: { backupSchedules: [{ dailyRecurrence: {}, createTime: new Date(newSchedule ? now.getTime() - 3600000 : 0).toISOString() }] } };
    if (url.endsWith("/backups")) return { data: { unreachable: partial ? ["test-region"] : [], backups: noBackup ? [] : [
      { database: database.name, databaseUid: database.uid, state: "READY", snapshotTime: now.toISOString(), expireTime: new Date(now.getTime() + 3600000).toISOString() },
    ] } };
    if (url.includes("cloudscheduler")) return { data: { state: "ENABLED", schedule: "*/10 * * * *" } };
    return { data: database };
  };
  const globals = findingHarness({ PROJECT_ID: "test", queueWorkers: new Map(), classifyCloudReadError,
    require: () => ({ GoogleAuth: class { request(options) { return request(options); } } }),
    readSystemHealthCloudState: (options) => readSystemHealthCloudState({ ...options,
      schedulers: [{ functionName: "scheduledProcessContactSyncJobs", expectedState: "ENABLED", collection: "contactSyncJobs" }],
    }),
  });
  await runnerFunction("checkCloudMetadata", globals)();
  return globals;
}

test("cloud permission findings keep stable IDs and resolve only after positive metadata reads", async () => {
  const denied = await cloudAudit({ deniedCode: 403 });
  const unavailable = await cloudAudit({ deniedCode: 500 });
  assert.equal(denied.findings.every((finding) => finding.checkKey.startsWith("cloud:")), true);
  assert.deepEqual(denied.findings.map((finding) => finding.findingId), unavailable.findings.map((finding) => finding.findingId));
  assert.equal(denied.completedChecks.size, 0);
  const healthy = await cloudAudit();
  assert.equal(denied.findings.every((finding) => resolves(finding, healthy)), true);
  const partial = await cloudAudit({ partial: true });
  assert.equal(resolves(denied.findings.find((finding) => finding.checkKey === "cloud:firestore-backups"), partial), false);
  assert.equal(partial.completedChecks.has("cloud:cloud-metadata"), false);
});

test("backup failure cannot resolve on partial reads or first-schedule grace without a READY backup", async () => {
  const failed = await cloudAudit({ noBackup: true });
  const prior = failed.findings.find((finding) => finding.checkKey === "cloud:firestore-backup-state");
  assert.ok(prior);
  assert.equal(resolves(prior, await cloudAudit({ partial: true })), false);
  assert.equal(resolves(prior, await cloudAudit({ noBackup: true, newSchedule: true })), false);
  assert.equal(resolves(prior, await cloudAudit()), true);
});

test("MCP finding IDs are per URL and disabling checks cannot erase an unverified route failure", async () => {
  const url = "https://test.invalid/mcp";
  const audit = async (status) => {
    const globals = findingHarness({ process: { env: status === null ? {} : { SYSTEM_HEALTH_MCP_URLS: url } },
      probeMcpEndpoints: async () => [{ url, status, state: status === 405 ? "reachable_not_functionally_verified" : "unreachable", needsAttention: status !== 405 }],
    });
    await runnerFunction("checkMcpReachability", globals)();
    return globals;
  };
  const failed = await audit(502);
  const changed = await audit(404);
  assert.equal(failed.findings[0].checkKey, `mcp:${url}`);
  assert.equal(failed.findings[0].findingId, changed.findings[0].findingId);
  assert.equal(resolves(failed.findings[0], await audit(null)), false);
  assert.equal(resolves(failed.findings[0], await audit(405)), true);
});

test("optional MCP endpoints are disabled without configuration and never raise findings", async () => {
  for (const env of [{}, { SYSTEM_HEALTH_MCP_URLS: "" }, { SYSTEM_HEALTH_MCP_URLS: " , \n " }]) {
    const checked = [];
    await runnerFunction("checkMcpReachability", baseGlobals({
      checked, process: { env },
      probeMcpEndpoints: () => assert.fail("unconfigured MCP must not be probed"),
      addFinding: () => assert.fail("unconfigured MCP must not create findings"),
    }))();
    assert.equal(checked.length, 1);
    assert.equal(checked[0].id, "caddy-mcp-reachability");
    assert.equal(checked[0].checks[0].state, "disabled_not_configured");
    assert.equal(checked[0].checks[0].needsAttention, false);
  }
});

test("explicit MCP endpoints still warn for unreachable routes only", async () => {
  const emitted = [];
  const urls = ["https://first.invalid/mcp", "https://second.invalid/mcp"];
  let probes = 0;
  await runnerFunction("checkMcpReachability", baseGlobals({
    process: { env: { SYSTEM_HEALTH_MCP_URLS: urls.join(", ") } },
    probeMcpEndpoints: async (actualUrls) => {
      probes++;
      assert.deepEqual(Array.from(actualUrls), urls);
      return [
        { url: urls[0], state: "unreachable", status: 502, needsAttention: true },
        { url: urls[1], state: "reachable_not_functionally_verified", status: 405, needsAttention: false },
      ];
    },
    addFinding: (finding) => emitted.push(finding),
  }))();
  assert.equal(probes, 1);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].severity, "warning");
  assert.equal(emitted[0].sourceRefs[0], urls[0]);
  assert.equal(emitted[0].autoRepairable, false);
});

test("read-only mode cannot persist findings, queues, files or emails", async () => {
  const forbidden = () => { assert.fail("unexpected mutation"); };
  await runnerFunction("writeResults", baseGlobals({ writeFileSync: forbidden, db: { collection: forbidden }, sendAttentionEmail: forbidden, syncCodexActionQueue: forbidden }))();
  for (const name of ["runWeeklyArtifactRetention", "checkAdminAccess"]) {
    await runnerFunction(name, baseGlobals({ spawnSync: forbidden }))();
  }
  await runnerFunction("refreshRuntimeCheckout", baseGlobals({
    HOME: "/home/test", ROOT: "/home/test/dev/archive-in-runtime", spawnSync: forbidden,
    gitDirty: () => false, execText: () => "0 0",
  }))();
});

test("read-only orchestration and LaunchAgent checks never write status", async () => {
  const forbidden = () => { assert.fail("unexpected mutation"); };
  const functions = ["refreshRuntimeCheckout", "checkBrowserRuntime", "checkLaunchAgents", "checkWebSurfaces", "checkAdminAccess", "checkQueues", "checkPrivateLessonConsistency", "checkAlimtalk", "checkDataSourceAndReports", "checkGitAndCi", "runWeeklyArtifactRetention", "writeResults"];
  const invoked = [];
  await runnerFunction("main", baseGlobals({ mkdirSync: forbidden, ...Object.fromEntries(functions.map((name) => [name, () => invoked.push(name)])) }))();
  assert.equal(invoked.length, functions.length);
  await runnerFunction("checkLaunchAgents", baseGlobals({
    AUTOMATIONS: [{ id: "fixture", title: "fixture", plist: "/fixture", maxAgeMinutes: 95 }],
    existsSync: () => true,
    launchAgentState: () => ({ loaded: true, state: "not running", runs: 1, lastExitCode: 0 }),
    latestEvidence: () => ({ exists: true, ageMinutes: 1 }),
    completedChecks: new Set(), db: {}, recordAutomationStatus: forbidden,
  }))();
});

test("health checker preserves staff scan warnings and resolves them after recovery", async () => {
  for (const state of ["failed", "recovered", "not_run"]) {
    const failed = state === "failed", recovered = state === "recovered";
    const emitted = [], statuses = [], completedChecks = new Set();
    const pipeline = {
      latestPath: "/fixture-run-apply.json", lastSuccessAt: now.toISOString(),
      latestAttemptSucceeded: true, stale: false, successAgeMinutes: 1, contractIssues: [],
      staffEmploymentIssues: failed ? [{ name: "staffEmployment", reason: "incomplete_roster" }] : [], staffEmploymentChecked: recovered,
    };
    await runnerFunction("checkLaunchAgents", baseGlobals({
      READ_ONLY: false,
      AUTOMATIONS: [{ id: "studiomate-excel-sync", area: "studiomate", title: "fixture", plist: "/fixture", maxAgeMinutes: 95, syncEvidence: true }],
      syncEvidence: new Map(), completedChecks, db: {},
      existsSync: () => true,
      loadSyncRunEvidence: () => pipeline,
      launchAgentState: () => ({ loaded: true, state: "not running", runs: 1, lastExitCode: 0 }),
      fileEvidence: () => ({ exists: true, ageMinutes: 1 }),
      addFinding: finding => emitted.push(finding),
      recordAutomationStatus: async (_db, status) => statuses.push(status),
    }))();
    assert.equal(statuses[0].status, failed ? "warning" : "healthy");
    assert.equal(emitted.length, failed ? 1 : 0);
    assert.equal(completedChecks.has("sync:studiomate-excel-sync:staff-employment"), recovered);
    if (failed) {
      assert.equal(emitted[0].checkKey, "sync:studiomate-excel-sync:staff-employment");
      assert.match(statuses[0].lastResult, /강사 근무명단/);
      assert.ok(statuses[0].warnings.some(w => /incomplete_roster/.test(w)));
    }
  }
});

async function helpRosterAudit(entries, lastExitCode = 0) {
  const statuses = [];
  const globals = findingHarness({
    READ_ONLY: false,
    AUTOMATIONS: [{ id: "studiomate-excel-sync", area: "studiomate", title: "StudioMate Excel sync",
      plist: "/fixture", maxAgeMinutes: 95, syncEvidence: true }],
    syncEvidence: new Map(), db: {},
    existsSync: () => true,
    loadSyncRunEvidence: (_dir, options) => summarizeSyncReports(entries, options),
    launchAgentState: () => ({ loaded: true, state: "not running", runs: 1, lastExitCode }),
    fileEvidence: (file) => ({ exists: true, ageMinutes: 1, path: file }),
    recordAutomationStatus: async (_db, status) => statuses.push(status),
  });
  await runnerFunction("checkLaunchAgents", globals)();
  return { ...globals, status: statuses[0] };
}

test("health checker reports Help and contract holds separately from primary sync", async () => {
  const finish = now.toISOString();
  const older = entry("2026-09-04T10", report({ steps: [...report().steps, helpPublished("2026-09-04T10:10:00Z")] }));
  const contract = { name: "membershipContractDiscovery", exitCode: 0,
    stdoutOk: false, stderr: "member_coverage_review_1" };
  const partial = report({ status: "partial", finishedAt: finish, steps: [...report().steps, contract, helpFailure()] });
  const audit = await helpRosterAudit([entry("2026-09-05T02", partial), older]);
  assert.equal(audit.status.observedRunId, "2026-09-05T02-run-apply");
  assert.equal((await helpRosterAudit([])).status.observedRunId, "");
  const helpKey = "sync:studiomate-excel-sync:help-member-roster";
  assert.deepEqual(audit.findings.map(f => f.checkKey), ["sync:studiomate-excel-sync:membership-contract", helpKey]);
  assert.equal(audit.findings[1].severity, "action_required");
  assert.equal(audit.findings[1].autoRepairable, false);
  assert.match(audit.findings[1].impact, /2026-09-04T10:15:00.000Z/);
  assert.equal(audit.completedChecks.has(helpKey), false);
  assert.equal(audit.status.status, "warning");
  assert.match(audit.status.lastResult, /회원·예약 동기화 정상.*회원 계약.*Help 수강권/);
  assert.equal(audit.checked[0].syncEvidence.consecutiveFailures, 0);

  const launchExit = await helpRosterAudit([entry("2026-09-05T02", partial)], 1);
  assert.equal(launchExit.status.observedRunId, "2026-09-05T02-run-apply");
  assert.equal(launchExit.status.status, "failed");
  assert.ok(launchExit.findings.some(f => f.checkKey === "sync:studiomate-excel-sync:execution"));
  const oldSource = { ...partial, steps: [{ ...step("download"), stdout: { ok: true, startedAt: "2026-09-04T10:00:00Z" } },
    ...partial.steps.slice(1)] };
  const stale = await helpRosterAudit([entry("2026-09-05T02", oldSource)]);
  assert.equal(stale.status.status, "failed");
  assert.ok(stale.findings.some(f => f.checkKey === "sync:studiomate-excel-sync"));
  assert.ok(!stale.findings.some(f => f.checkKey === "sync:studiomate-excel-sync:execution"));
});

test("Excel health updates keep source evidence, but newer failures and stale downloads block its use", async () => {
  const first = "2026-09-05T01-59-00-000Z", later = "2026-09-05T01-59-30-000Z";
  const receipt = { runId: first + "-run-apply", status: "healthy",
    lastRunAt: "2026-09-05T01:59:01.000Z", sourceImportIds: ["a".repeat(32), "b".repeat(32)] };
  const healthy = report({ finishedAt: receipt.lastRunAt, steps: [...report().steps, helpPublished("2026-09-05T01:58:00Z")] });
  const oldDownload = { ...healthy, steps: [{ ...step("download"), stdout: { ok: true, startedAt: "2026-09-05T00:20:00Z" } },
    ...healthy.steps.slice(1)] };
  const check = async (entries, before = receipt) => {
    const { status } = await helpRosterAudit(entries);
    const current = structuredClone(before);
    const db = { collection: () => ({ doc: id => id }), runTransaction: cb => cb({
      get: () => ({ data: () => current }),
      update: (id, patch) => { assert.equal(id, "studiomate-excel-sync"); Object.assign(current, patch); },
    }) };
    await recordAutomationStatus(db, status);
    for (const key of ["runId", "lastRunAt", "sourceImportIds"]) assert.deepEqual(current[key], before[key]);
    return current;
  };
  const partial = { ...healthy, steps: [...report().steps, helpFailure()] };
  assert.equal((await check([entry(first, partial)])).status, "warning");
  assert.equal((await check([entry(first, oldDownload)])).status, "failed");
  const failed = report({ ok: false, steps: [], finishedAt: now.toISOString() });
  assert.equal((await check([entry(later, failed), entry(first, healthy)])).status, "failed");
  assert.equal((await check([])).status, "failed");
  const newer = { ...receipt, runId: later + "-run-apply", lastRunAt: "2026-09-05T02:00:10Z" };
  assert.deepEqual(await check([entry(first, failed)], newer), newer);
  assert.deepEqual(await check([], newer), newer);
});

test("only a verified receipt in the latest run can resolve a Help finding", async () => {
  const older = entry("2026-09-04T10", report({ steps: [...report().steps, helpPublished("2026-09-04T10:10:00Z")] }));
  const audit = (steps) => helpRosterAudit([entry("2026-09-05T02", report({
    finishedAt: now.toISOString(), steps: [...report().steps, ...steps],
  })), older]);
  const hold = await audit([helpFailure()]);
  const [prior] = hold.findings;
  assert.ok(prior);
  const publish = helpPublished("2026-09-05T01:58:00Z");
  for (const steps of [
    [], [{ ...publish, stdout: { ok: true, skipped: "not due" } }],
    [step("helpMemberRoster")], [{ ...publish, stdoutOk: false }],
    [helpPublished("invalid")], [helpPublished("2026-09-05")], [helpPublished("2026-09-05T02:01:00Z")], [publish, publish],
  ]) {
    const check = await audit(steps);
    assert.equal(check.checked[0].syncEvidence.helpRoster.lastVerifiedPublishAt, "2026-09-04T10:15:00.000Z");
    assert.equal(resolves(prior, check), false);
  }
  const unverified = await audit([step("helpMemberRoster")]);
  assert.equal(unverified.findings[0].findingId, prior.findingId);
  assert.equal(unverified.findings[0].cause, "publish_receipt_unverified");
  const recovered = await audit([publish]);
  assert.equal(recovered.status.status, "healthy");
  assert.equal(recovered.checked[0].syncEvidence.helpRoster.lastVerifiedPublishAt, now.toISOString());
  assert.equal(resolves(prior, recovered), true);
});

test("a verified Help publish with isolated product holds is a separate review, not a worker failure", async () => {
  const observation=helpPublished("2026-09-05T01:58:00Z");
  const receipt=(unreviewedProducts,heldProductMembers)=>({...observation,stdout:{
    ...observation.stdout,unreviewedProducts,heldProductMembers}});
  const audit=(latest)=>helpRosterAudit([entry("2026-09-05T02",report({
    finishedAt:now.toISOString(),steps:[...report().steps,latest],
  }))]);
  const review=await audit(receipt(2,3));
  const [finding]=review.findings;
  assert.equal(finding.checkKey,"sync:studiomate-excel-sync:help-member-products");
  assert.equal(finding.severity,"warning");
  assert.equal(finding.autoRepairable,false);
  assert.match(finding.impact,/3명/);
  assert.equal(review.checked[0].syncEvidence.consecutiveFailures,0);
  assert.equal(review.checked[0].syncEvidence.helpRoster.state,"verified");
  assert.equal(resolves(finding,await audit(observation)),false);
  assert.equal(resolves(finding,await audit(receipt(0,1))),false);
  assert.equal(resolves(finding,await audit(helpFailure())),false);
  assert.equal(resolves(finding,await audit(receipt(0,0))),true);
});

test("run-evidence write failure prevents any queue resolution", async () => {
  let queueWrites = 0;
  const error = new Error("injected run write failure");
  await assert.rejects(runnerFunction("writeResults", baseGlobals({
    READ_ONLY: false, writeFileSync() {}, FieldValue: { serverTimestamp: () => null },
    db: { collection: () => ({ doc: () => ({ set: async () => { throw error; } }) }) },
    syncCodexActionQueue: async () => { queueWrites++; },
  }))(), error);
  assert.equal(queueWrites, 0);
});

test("queue age uses stored data timestamps, not missing wrapper fields", async () => {
  const emitted = [];
  const data = { status: "processing", updatedAt: now };
  await runnerFunction("inspectQueue", baseGlobals({
    RECENT_FAILURE_MINUTES: 10080,
    loadStatusDocs: async (_collection, statuses) => statuses.includes("processing") ? [{ id: "job", status: "processing", data }] : [],
    db: {}, queueWorkers: new Map(), classifyQueueDocument, queryCoverage,
    loadRecentQueueFailures: async () => ({ docs: [], coverage: { complete: true } }),
    reportQueueCoverage() {}, addFinding: (finding) => emitted.push(finding),
  }))({ collection: "queue", title: "queue", activeStatuses: ["processing"], staleStatuses: ["processing"], staleMinutes: 20 });
  assert.deepEqual(emitted, []);
});

test("read-only and retired writeQueue cannot trigger any recovery write", async () => {
  const forbidden = () => assert.fail("unexpected queue mutation");
  for (const globals of [{ READ_ONLY: true, APPLY: true }, { READ_ONLY: false, APPLY: true }]) {
    const repair = runnerFunction("repairStaleQueue", baseGlobals({ ...globals, db: { batch: forbidden } }));
    assert.equal((await repair({ collection: "writeQueue" }, [{ data: { status: "processing" } }])).updated, 0);
    if (globals.READ_ONLY) assert.equal((await repair({ collection: "contactSyncJobs" }, [])).updated, 0);
  }
});

test("retired worker backlog is reported without repair even with repair enabled", async () => {
  const emitted = [];
  const rows = [{ id: "legacy", status: "processing", data: { status: "processing", updatedAt: new Date(now.getTime() - 7200000) } }];
  await runnerFunction("inspectQueue", baseGlobals({
    REPAIR: true, RECENT_FAILURE_MINUTES: 10080, db: {}, classifyQueueDocument, queryCoverage, canAutoRetryQueueDocument,
    queueWorkers: new Map([["writeQueue", { state: "intentionally_retired" }]]),
    loadStatusDocs: async () => rows,
    loadRecentQueueFailures: async () => ({ docs: [], coverage: { complete: true } }),
    repairStaleQueue: () => assert.fail("must not retry retired worker"), reportQueueCoverage() {},
    addFinding: (finding) => emitted.push(finding),
  }))({ collection: "writeQueue", title: "queue", activeStatuses: ["processing"], staleStatuses: ["processing"], staleMinutes: 20 });
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].autoRepairable, false);
  assert.equal(emitted[0].repairStatus, "not_attempted");
});

test("unavailable or capped evidence produces an actionable finding even with zero rows", () => {
  const emitted = [];
  const check = runnerFunction("reportQueueCoverage", baseGlobals({ addFinding: (finding) => emitted.push(finding) }));
  check({ title: "queue", collection: "jobs" }, { failures: queryCoverage({ limit: 50, error: { code: 7 } }) });
  assert.equal(emitted[0].severity, "action_required");
  assert.equal(emitted[0].autoRepairable, false);
});

test("GitHub query failure cannot overwrite prior workflow failure identity", async () => {
  const emitted = [];
  await runnerFunction("checkGitAndCi", baseGlobals({
    gitWorktrees: () => [], inspectHealthWorktrees, GH: "gh", ROOT: "/unused", process: { env: {} },
    spawnSync: () => ({ status: 1, stderr: "query failed" }), addFinding: (finding) => emitted.push(finding),
  }))();
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].checkKey, "github-ci-lookup");
});

test("previously flagged bookings remain covered outside the recent sample", async () => {
  const doc = (id, data) => ({ id, exists: true, data: () => data });
  const current = doc("current", { lessonType: "group" });
  const prior = doc("prior", { lessonType: "private" });
  const query = { orderBy() { return this; }, limit() { return this; }, get: async () => ({ size: 1, docs: [current] }), doc: (id) => ({ id }) };
  const rows = await runnerFunction("loadRecentBookings", baseGlobals({ db: {
    collection: (name) => name === "bookings" ? query : { where: () => ({ get: async () => ({ docs: [doc("finding", { area: "private", sourceRefs: ["bookings/prior"] })] }) }) },
    getAll: async (...refs) => { assert.equal(refs[0].id, "prior"); return [prior]; },
  } }))(1);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, "prior");
});
