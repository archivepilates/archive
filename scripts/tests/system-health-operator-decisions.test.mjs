import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chartRetryProof, hasIncompleteIdentityReview, isReviewedMacRelease, loadHealthReview, reviewedChartIds } from "../lib/system-health-operator-decisions.mjs";
import { systemHealthEmail } from "../lib/system-health-email.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("only a private, pinned and unaltered receipt is usable", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "health-review-test-"));
  t.after(() => rmSync(root, { recursive: true }));
  const dir = path.join(root, "automation/state/system-health-check/operator-decisions");
  const file = path.join(dir, "2026-12-13-historical-chart-and-release.json");
  const evidence = { schemaVersion: 1, scope: "internal_review_only", notion: [] };
  const planDigest = hash(evidence);
  const load = () => loadHealthReview(root, planDigest);
  assert.equal(load(), null);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ planDigest, evidence }), { mode: 0o600 });
  assert.deepEqual(load(), evidence);
  assert.equal(loadHealthReview(root, "another digest"), null);
  chmodSync(file, 0o640);
  assert.equal(load(), null);
  chmodSync(file, 0o600);
  writeFileSync(file, JSON.stringify({ planDigest, evidence: { ...evidence, notion: ["extra"] } }));
  assert.equal(load(), null);
  rmSync(file);
  writeFileSync(file + ".copy", JSON.stringify({ planDigest, evidence }), { mode: 0o600 });
  symlinkSync(file + ".copy", file);
  assert.equal(load(), null);
});

const timestamp = (seconds = 1) => ({ seconds, nanoseconds: 17,
  isEqual: t => t.seconds === seconds && t.nanoseconds === 17 });
const states = ["a", "b", "c", "d", "e", "f", "g", "h"].map(id => ({
  state: "overdue_failed", needsAttention: true,
  doc: { id, data: { bookingId: "book-" + id }, updateTime: timestamp() },
}));
const decisions = states.slice(0, 4).map(({ doc: { id } }) => ({
  recordId: id, disposition: "closed_without_submission", sourceState: "attended_unsubmitted_identity_held",
  notionProjectionChanged: false, sourceVersionDigest: hash([
    ["privateLessonChartRecords/" + id, 1, 17], ["privateLessonChartRequests/" + id, 1, 17], ["bookings/book-" + id, 1, 17],
  ]),
}));
const database = (change = () => {}) => ({
  doc: path => ({ path }),
  runTransaction(fn, options) {
    assert.deepEqual(options, { readOnly: true });
    return fn({
      async getAll(...refs) {
        assert.deepEqual(refs.pop(), { fieldMask: ["studioId"] });
        const snapshots = refs.map(ref => ({ ref, updateTime: timestamp(), exists: true, get: () => "5330" }));
        change(snapshots);
        return snapshots;
      },
    });
  },
});

test("only the four unchanged reviews close, without changing the eight underlying failures", async () => {
  assert.deepEqual([...await reviewedChartIds(database(), decisions, states)], ["a", "b", "c", "d"]);
  assert.equal(states.filter(s => s.needsAttention).length, 8);
  assert.equal((await reviewedChartIds(database(), null, states)).size, 0);
  const changed = [{ ...states[0], state: "overdue_pending" }, ...states.slice(1)];
  assert.equal((await reviewedChartIds(database(), decisions, changed)).has("a"), false);
});

test("chart, request or attendance drift, missing records and failed reads do not mask an issue", async () => {
  for (const change of [
    rows => { rows[0].updateTime = timestamp(2); },
    rows => { rows[1].updateTime = timestamp(2); },
    rows => { rows[2].updateTime = timestamp(2); },
    rows => { rows[1].exists = false; },
    rows => { rows[1].get = () => "another-studio"; },
  ]) {
    const result = await reviewedChartIds(database(change), decisions, states);
    assert.deepEqual([...result], ["b", "c", "d"]);
  }
  const failed = database(() => { throw new Error("read unavailable"); });
  assert.equal((await reviewedChartIds(failed, decisions, states)).size, 0);
});

test("only a pinned pair of newer retry clocks can vary on an otherwise unchanged historical chart", async () => {
  const initial = { ...states[0].doc.data, notionSync: { error: "identity", status: "failed",
    attemptedAt: "2025-01-01T12:00:00Z", failedAt: "2025-01-01T12:01:00Z" } };
  const next = { ...initial, notionSync: { ...initial.notionSync,
    attemptedAt: "2025-02-01T12:00:00Z", failedAt: "2025-02-01T12:01:00Z" } };
  const source = ["privateLessonChartRecords/a", "privateLessonChartRequests/a", "bookings/book-a"]
    .map(path => ({ ref: { path }, exists: true, updateTime: timestamp() }));
  const pin = { charts: [chartRetryProof(decisions[0].sourceVersionDigest, initial, source)] };
  const changed = (data = next, receipt = pin, changedIndex = 0) => reviewedChartIds(database(group => {
    group[0].updateTime = timestamp(2);
    group[changedIndex].updateTime = timestamp(2);
  }), decisions, [{ ...states[0], doc: { ...states[0].doc, data, updateTime: timestamp(2) } }], receipt);
  assert.deepEqual([...(await changed())], ["a"]);
  for (const patch of [{ preSubmittedAt: "new" }, { postSubmittedAt: "new" }, { cancelledAt: "now" },
    { memberId: "other" }, { notionPageId: "other" }, { bookingId: "different" },
    ...[{ error: "new" }, { status: "pending" }, { failedAt: "" }, { attemptedAt: "invalid" },
      { failedAt: "2099-01-01" }, { attemptedAt: initial.notionSync.attemptedAt }]
      .map(p => ({ notionSync: { ...next.notionSync, ...p } }))]) {
    assert.equal((await changed({ ...next, ...patch })).size, 0);
  }
  for (const index of [1, 2]) assert.equal((await changed(next, pin, index)).size, 0);
  for (const receipt of [null, { charts: [] }, { charts: [...pin.charts, ...pin.charts] }])
    assert.equal((await changed(next, receipt)).size, 0);
});

test("incomplete identity is a diagnostic only for the exact held fingerprint and matching import", async () => {
  const id = "a".repeat(64);
  const issues = [{ name: "membershipContractDiscovery", reason: "member_coverage_review_1" }];
  const report = { sourceImportIds: ["import"], steps: [{ name: issues[0].name,
    stdout: { coverageLossIds: [id], sourceDownloadedAt: "latest" } }] };
  const state = { coverageLossIds: [id], fingerprints: { [id]: "before" }, coverageDiagnostics: {
    [hash(["coverage-diagnostic", id])]: { baseline: { rowCount: 5, rowDigest: "before" },
      latest: { rowCount: 4, sourceImportId: "import", asOf: "latest" } } } };
  const hint = { fingerprint: "before", status: "review", reason: "member_identity_is_incomplete" };
  const db = (rows = [hint]) => ({
    doc: () => ({ collection: () => ({ doc: () => "state", where: () => ({ select: () => ({ limit: () => "hints" }) }) }) }),
    runTransaction(fn, { readOnly }) {
      if (!readOnly) throw new Error("unexpected write");
      return fn({ get: async ref => ref === "state" ? { data: () => state } :
        { size: rows.length, docs: rows.map(row => ({ get: key => row[key] })) } });
    },
  });
  assert.equal(await hasIncompleteIdentityReview(db(), report, issues), true);
  for (const rows of [[], [hint, hint], [{ ...hint, status: "resolved" }], [{ ...hint, fingerprint: "other" }]])
    assert.equal(await hasIncompleteIdentityReview(db(rows), report, issues), false);
  assert.equal(await hasIncompleteIdentityReview(db(), { ...report, sourceImportIds: ["later"] }, issues), false);
  assert.equal(await hasIncompleteIdentityReview(null, report, issues), false);
  assert.equal(await hasIncompleteIdentityReview(db(), report, [...issues, ...issues]), false);
});

test("only the confirmed failed manual attempt has evidence of a replacement release", () => {
  const release = { officialRoute: "mac_mini", gitHubResult: "failed_before_deploy",
    disposition: "contents_verified_in_later_mac_release", gitHubRun: 3, attempt: 1, workflowId: 4, failedSha: "a" };
  const run = { headBranch: "main", event: "workflow_dispatch", conclusion: "failure", status: "completed",
    databaseId: 3, attempt: 1, workflowDatabaseId: 4, headSha: "a" };
  assert.equal(isReviewedMacRelease(run, release), true);
  assert.equal(isReviewedMacRelease(run, null), false);
  for (const field of Object.keys(run)) assert.equal(isReviewedMacRelease({ ...run, [field]: "changed" }, release), false);
  assert.equal(isReviewedMacRelease({ ...run, attempt: 2 }, release), false);
});

test("email explains dispositions separately from unresolved records", () => {
  const report = systemHealthEmail({
    mode: "quick", finishedAt: "2026-12-13T01:00:00Z", status: "action_required",
    criticalCount: 0, actionRequiredCount: 1, warningCount: 0, repairedCount: 0, restartRequestedCount: 0, findingCount: 1,
    checked: [{ id: "notion:privateLessonChartRecords", closedWithoutSubmission: 4 },
      { id: "github-ci", reviewedMacReleases: [{ githubConclusion: "failure" }] }],
    findings: [{ title: "Notion", cause: "확인필요 4건" }],
  }, "synthetic");
  const text = JSON.stringify(report);
  assert.match(text, /미제출 종결 4건/);
  assert.match(text, /Notion: 확인필요 4건/);
  assert.match(text, /GitHub 실패 이력은 유지/);
});
