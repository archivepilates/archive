import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isReviewedMacRelease, loadHealthReview, reviewedChartIds } from "../lib/system-health-operator-decisions.mjs";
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
