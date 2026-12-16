import assert from "node:assert/strict";
import test from "node:test";
import { deferRefundBrowserClaim, isRefundBrowserBusyBeforeSend, REFUND_BROWSER_BUSY } from "../lib/eformsign-refund-browser-defer.mjs";

function setup({ previous = "pending", attempts = 0, jobPatch = {}, casePatch = {} } = {}) {
  const ref = { id: "fixture" };
  const binding = { caseId: ref.id, memberId: "member", ticketKey: "ticket", studioId: "5330", calculationHash: "hash" };
  const caseRef = { id: "case-fixture" };
  const nowIso = "2026-12-14T09:00:00.000Z";
  const data = new Map([
    [ref, { ...binding, status: "processing", attempts: attempts + 1, dispatchToken: "claim-a", ...jobPatch }],
    [caseRef, { ...binding, status: "sending", ...casePatch }],
  ]);
  const patches = [];
  const db = {
    collection(name) {
      assert.equal(name,"refundCases");
      return { doc(id) { assert.equal(id,"fixture"); return caseRef; } };
    },
    runTransaction(fn) {
      return fn({
        get: async r => ({ data: () => data.get(r) }),
        update(r, patch) { patches.push([r, patch]); },
      });
    },
  };
  return {
    ref, caseRef, patches,
    input: {
      db, ref, nowIso, updatedAt: "SERVER_TIMESTAMP",
      job: { ...binding, attempts: attempts + 1, dispatchToken: "claim-a", dispatchUndo: {
        job: { status: previous, attempts, dispatchToken: "old" },
        case: { status: previous === "pending" ? "agreement_queued" : "retry" },
      } },
    },
  };
}

test("only typed native browser contention before final send is deferred", () => {
  const busy = Object.assign(new Error("busy"), { code: REFUND_BROWSER_BUSY });
  assert.equal(isRefundBrowserBusyBeforeSend(busy, false), true);
  assert.equal(isRefundBrowserBusyBeforeSend(busy, true), false);
  for (const error of [new Error("busy"), new Error("login required"), new Error("source ticket changed"),
    Object.assign(new Error("busy in unrelated component"), { code: "STUDIOMATE_BROWSER_BUSY" })]) {
    assert.equal(isRefundBrowserBusyBeforeSend(error, false), false);
  }
});

test("contention leaves pending request queued and restores the unspent attempt", async () => {
  const { ref, caseRef, patches, input } = setup();
  await deferRefundBrowserClaim(input);
  assert.deepEqual(patches, [
    [ref, { status: "pending", attempts: 0, dispatchToken: "old", updatedAt: "SERVER_TIMESTAMP",
      lastBrowserDeferral: { reason: REFUND_BROWSER_BUSY, at: input.nowIso, providerPostCount: 0 } }],
    [caseRef, { status: "agreement_queued", updatedAt: "SERVER_TIMESTAMP" }],
  ]);
});

test("contention on retry does not exhaust the last attempt", async () => {
  const { patches, input } = setup({ previous: "retry", attempts: 2 });
  await deferRefundBrowserClaim(input);
  assert.equal(patches[0][1].attempts, 2);
  assert.equal(patches[0][1].status, "retry");
  assert.equal(patches[1][1].status, "retry");
});

test("send evidence, changed claims, and terminal states never re-enter the queue", async () => {
  for (const options of [
    { jobPatch: { status: "sending" } },
    { jobPatch: { dispatchToken: "claim-b" } },
    { jobPatch: { sendClickedAt: "sent" } },
    { jobPatch: { externalEffectStarted: true } },
    { jobPatch: { retiredAt: "now" } },
    { jobPatch: { attempts: 5 } },
    { casePatch: { agreementCompletion: {} } },
    { casePatch: { ticketKey: "another" } },
    { casePatch: { calculationHash: "new" } },
    { jobPatch: { documentId: "existing-document" } },
    { casePatch: { sendClickedAt: "sent" } },
    { casePatch: { eformsignDocumentId: "existing-document" } },
    { casePatch: { status: "agreement_sent" } },
    { previous: "failed" },
  ]) {
    const { patches, input } = setup(options);
    await assert.rejects(() => deferRefundBrowserClaim(input), /refund_browser_busy/);
    assert.deepEqual(patches, []);
  }
});
