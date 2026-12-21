import test from "node:test";
import assert from "node:assert/strict";
import { finishedHoldingDiscovery, reportHoldingReviewOnce, resolveHoldingReview, holdingDiscoveryReviewWarnings,
  historicalReviewEvidence, previousHoldingReview } from "../lib/holding-review-notifications.mjs";
import { holdingOperatorNoticeId } from "../lib/holding-notice-identity.mjs";
import { holdingRosterMemberKey } from "../lib/studiomate-holding-roster.mjs";
import { HOLDING_NOTICE_TEMPLATE_ID } from "../lib/holding-allowance-notice.mjs";
import { HOLDING_AUTO_CUTOVER } from "../lib/holding-notice-automatic.mjs";
import { holdingDetailEvidence } from "../lib/holding-native-binding.mjs";
import { HOLDING_SOURCE } from "../lib/studiomate-holding-source.mjs";

const NOW = new Date("2026-10-26T04:00:00.000Z");
const job = { jobId: "a".repeat(64), memberId: "901", ticketName: "Synthetic annual pass", transition: "ticket_changed" };
const delta = (field, before, after) => ({ field, before, after });
const evidence = () => ({ source: HOLDING_SOURCE, studioId: "5330", memberId: job.memberId,
  memberName: "Synthetic Member", ticketName: job.ticketName,
  memberUrl: "https://arcpilates.studiomate.kr/users/detail?id=901", observedAt: NOW.toISOString(),
  historyComplete: true, activeHoldsComplete: true, currentHold: null,
  activeHolds: [{ start: "2026-10-17", end: "2026-10-25" }],
  history: [{ at: "2026. 01. 01. 12:00", type: "발급", staff: "Synthetic",
    changes: [delta("이용시작일", "내역없음", "2026-01-01"), delta("이용종료일", "내역없음", "2026-12-31")] },
  { at: "2026. 10. 26. 11:45", type: "수강권정지", staff: "Synthetic",
    changes: [delta("정지시작일", "내역없음", "2026-10-17"), delta("정지종료일", "내역없음", "2026-10-25")] }] });

test("fully reconciled retrospective and shortened completed holds are no-send discovery exclusions", () => {
  assert.equal(finishedHoldingDiscovery(evidence(), job, NOW), true);
  const raw = evidence();
  raw.history[1].at = "2026. 10. 07. 11:45";
  raw.history[1].changes[1].after = "2026-10-31";
  raw.history.push({ at: "2026. 10. 26. 12:00", type: "수강권정지", staff: "Synthetic",
    changes: [delta("정지종료일", "2026-10-31", "2026-10-25")] });
  assert.equal(finishedHoldingDiscovery(raw, job, NOW), true);
});

test("current, future, missing controls, and non-ticket-change discoveries are not silently excluded", () => {
  for (const range of [{ start: "2026-10-26", end: "2026-10-30" }, { start: "2026-10-27", end: "2026-10-30" }]) {
    const raw = evidence();
    raw.activeHolds = [range];
    raw.history[1].changes = [delta("정지시작일", "내역없음", range.start), delta("정지종료일", "내역없음", range.end)];
    assert.equal(finishedHoldingDiscovery(raw, job, NOW), false);
    raw.currentHold = range;
    assert.equal(finishedHoldingDiscovery(raw, job, NOW), false);
  }
  assert.equal(finishedHoldingDiscovery(evidence(), { ...job, transition: "continued" }, NOW), false);
});

test("incomplete, stale, or mismatched source cannot establish a finished discovery", () => {
  for (const mutate of [raw => { raw.historyComplete = false; }, raw => { raw.activeHoldsComplete = false; },
    raw => { raw.observedAt = "2026-10-26T03:00:00.000Z"; }, raw => { raw.activeHolds = []; },
    raw => { raw.memberId = "902"; }]) {
    const raw = evidence(); mutate(raw);
    assert.throws(() => finishedHoldingDiscovery(raw, job, NOW));
  }
});

class Store {
  docs = new Map();
  tail = Promise.resolve();
  doc(path) { return { path, get: async () => ({ data: () => structuredClone(this.docs.get(path)) }) }; }
  getAll(...refs) { return Promise.all(refs.map(ref => ref.get())); }
  async runTransaction(fn) {
    const prior = this.tail;
    let release; this.tail = new Promise(resolve => { release = resolve; }); await prior;
    const writes = [];
    try {
      const result = await fn({ get: async ref => ({ exists: this.docs.has(ref.path), data: () => structuredClone(this.docs.get(ref.path)) }),
        create: (ref, row) => { assert.equal(this.docs.has(ref.path), false); writes.push([ref.path, structuredClone(row)]); },
        update: (ref, row) => writes.push([ref.path, { ...this.docs.get(ref.path), ...structuredClone(row) }]) });
      for (const [path, row] of writes) this.docs.set(path, row);
      return result;
    } finally { release(); }
  }
}

function continuedFixture({ shared = false, historical = false } = {}) {
  const raw = evidence(), range = { start: "2026-10-17", end: "2026-10-29" };
  raw.currentHold = range;
  raw.activeHolds = [range];
  raw.history[1].at = historical ? "2026. 10. 07. 11:45" : "2026. 10. 16. 11:45";
  raw.history[1].changes[1].after = range.end;
  const detail = holdingDetailEvidence(raw, { id: 15, member: { id: 901 }, studio_id: 5330,
    holdings: [{ id: 42, start_on: range.start, end_on: range.end }] }, "/v2/staff/userTickets/15", "2026-10-26");
  const error = shared ? new Error("holding_native_ticket_inactive", { cause: "verified_shared_ticket" })
    : new Error("holding_native_regular_ticket_unverified", { cause: "unlisted_regular_product" });
  error.holdingReview = historicalReviewEvidence(error, raw, detail, NOW);
  assert.ok(error.holdingReview);
  const memberPhone = "01000000901", { incident } = detail, db = new Store();
  const config = { cutoverAt: HOLDING_AUTO_CUTOVER, blueNoticeFrom: "2026-12-21T16:05:59.999Z" };
  const target = { ...job, transition: "continued", nativeReview: true, memberKey: holdingRosterMemberKey(memberPhone), status: "pending" };
  const args = { db, job: target, incident, error, config, now: new Date("2026-12-21T18:00:00Z") };
  const alert = () => reportHoldingReviewOnce({ db, job: target, reason: error.message, incident,
    send: async () => ({ ok: true, messageId: "synthetic" }) });
  const id = holdingOperatorNoticeId(error.holdingReview);
  const { memberId, studioId, issuanceFingerprint, creationEvidenceFingerprint, registeredAt } = error.holdingReview;
  const base = { memberId, memberPhone, issuanceFingerprint, creationEvidenceFingerprint };
  const binding = shared ? {} : { bindingHash: "d".repeat(64), nativeIdentity: detail.nativeIdentity };
  const common = { ...base, ...binding, studioId, id, candidateId: id, isTest: false,
    payload: { deliveryMode: "automatic_live_readback", holdingEventId: id } };
  const provider = { solapiMessageId: "fixture", solapiGroupId: "group" };
  const receipt = () => {
    db.docs.set("holdingNoticeEvents/" + id, { ...base, id, studioId, registeredAt, bindingHash: binding.bindingHash,
      source: "studiomate_live_ticket_readback", cutoverAt: HOLDING_AUTO_CUTOVER,
      ticketName: job.ticketName, canonical: true, status: "delivered" });
    db.docs.set("alimtalkSends/" + id, { ...common, ...provider, sendId: id, status: "done", templateCode: HOLDING_NOTICE_TEMPLATE_ID,
      providerStatus: "COMPLETE", providerStatusCode: "4000",
      variables: { "#{홀딩시작일}": range.start, "#{홀딩종료일}": range.end } });
    db.docs.set("holdingNoticeClaims/" + id, { ...base, ...binding, ...provider, candidateId: id, status: "delivered" });
    db.docs.set("alimtalkCandidates/" + id, { ...common, status: "sent" });
  };
  return { raw, detail, args, alert, receipt, id };
}

test("a repeated confirmed warning can only become a no-send disposition with exact delivery or pre-policy absence", async () => {
  for (const shared of [true, false]) {
    const { args, receipt, alert, id } = continuedFixture({ shared });
    receipt();
    assert.equal(await previousHoldingReview(args), null, "first warning");
    await alert();
    const before = structuredClone(args.db.docs);
    assert.equal(await previousHoldingReview(args), "holding_prior_attempt_no_resend");
    assert.deepEqual(args.db.docs, before);
    for (const [collection, patch] of [
      ["holdingNoticeEvents", { status: "ready" }], ["alimtalkSends", { memberId: "902" }],
      ["alimtalkSends", { memberPhone: "01000000902" }], ["alimtalkSends", { providerStatusCode: "2000" }],
      ["alimtalkSends", { variables: {} }], ["holdingNoticeClaims", { solapiMessageId: "other" }],
      ["alimtalkSends", { solapiGroupId: "other" }], ["holdingNoticeEvents", { studioId: "9001" }],
      ["alimtalkCandidates", { isTest: true }], ["holdingNoticeClaims", { bindingHash: "f".repeat(64) }],
      ["alimtalkCandidates", { issuanceFingerprint: "f".repeat(64) }],
    ]) {
      const key = collection + "/" + id;
      args.db.docs.set(key, { ...before.get(key), ...patch });
      assert.equal(await previousHoldingReview(args), null, collection);
      args.db.docs = structuredClone(before);
    }
    const old = continuedFixture({ shared, historical: true });
    await old.alert();
    assert.equal(await previousHoldingReview(old.args), "holding_historical_registration_excluded");
    old.args.db.docs.set("holdingNoticeClaims/" + old.id, { status: "claimed" });
    assert.equal(await previousHoldingReview(old.args), null);
  }
});

test("an Excel continuation cannot mask a new registration, changed cause, edit, cancellation or uncertain alert", async () => {
  const { args, alert, receipt, raw, detail } = continuedFixture();
  await alert();
  assert.equal(await previousHoldingReview(args), null, "no receipt after policy start");
  receipt();
  const { error, config } = args;
  const prior = error.holdingReview;
  for (const registeredAt of [config.blueNoticeFrom, "2026-12-21T16:06:00.000Z"]) {
    error.holdingReview = { ...prior, registeredAt };
    args.db.docs.get("holdingNoticeEvents/" + holdingOperatorNoticeId(prior)).registeredAt = registeredAt;
    assert.equal(await previousHoldingReview(args), registeredAt === config.blueNoticeFrom ? "holding_prior_attempt_no_resend" : null);
  }
  error.holdingReview = prior;
  receipt();
  assert.equal(await previousHoldingReview({ ...args, incident: "f".repeat(64) }), null);
  assert.equal(await previousHoldingReview({ ...args, config: { ...config, blueNoticeFrom: undefined } }), null);
  assert.equal(await previousHoldingReview({ ...args, now: new Date("2026-12-20T00:00:00Z") }), null);
  assert.equal(await previousHoldingReview({ ...args, job: { ...args.job, transition: "changed" } }), null);
  assert.equal(await previousHoldingReview({ ...args, error: { ...error, message: "new_reason" } }), null);
  const alertRef = [...args.db.docs.keys()].find(k => k.includes("/reviewAlerts/"));
  args.db.docs.get(alertRef).status = "claimed_no_retry";
  assert.equal(await previousHoldingReview(args), null);
  assert.equal(historicalReviewEvidence(new Error(error.message), raw, detail, NOW), null);
  assert.equal(historicalReviewEvidence(error, raw, { ...detail, start: "2026-10-18" }, NOW), null);
  const changed = structuredClone(raw);
  changed.history.push({ at: "2026. 10. 21. 10:00", type: "수강권정지수정", staff: "Synthetic",
    changes: [delta("정지종료일", "2026-10-29", "2026-10-30")] });
  changed.currentHold.end = changed.activeHolds[0].end = "2026-10-30";
  assert.equal(historicalReviewEvidence(error, changed, { ...detail, end: "2026-10-30" }, NOW), null);
  raw.history.push({ at: "2026. 10. 16. 12:00", type: "수강권정지취소", staff: "Synthetic", changes: [] },
    { ...raw.history[1], at: "2026. 10. 16. 12:30" });
  assert.equal(historicalReviewEvidence(error, raw, detail, NOW), null);
});

test("concurrent and hourly reimports report an unchanged native issue exactly once", async () => {
  const db = new Store(); let mails = 0;
  const input = { db, job, reason: "holding_allowance_overage", observationFingerprint: "b".repeat(64),
    send: async () => { mails++; return { ok: true, messageId: "synthetic" }; }, now: () => NOW };
  await Promise.all([reportHoldingReviewOnce(input), reportHoldingReviewOnce(input)]);
  const repeated = await reportHoldingReviewOnce({ ...input, job: { ...job, sourceImportId: "new-import", downloadedAt: NOW.toISOString() } });
  assert.equal(repeated.duplicateBlocked, true);
  assert.equal(mails, 1);
  assert.equal([...db.docs.values()][0].status, "sent");
  assert.ok([...db.docs.keys()].every(path => path.startsWith("workLanes/holding-allowance-notice/reviewAlerts/")));
});

test("changed source or reason can report once without clearing a previous claim", async () => {
  const db = new Store(); let mails = 0;
  const input = { db, job, reason: "first", observationFingerprint: "b".repeat(64),
    send: async () => ({ ok: true, messageId: `synthetic-${++mails}` }), now: () => NOW };
  await reportHoldingReviewOnce(input);
  await reportHoldingReviewOnce({ ...input, observationFingerprint: "c".repeat(64) });
  await reportHoldingReviewOnce({ ...input, reason: "second" });
  assert.equal(mails, 3);
  assert.equal(db.docs.size, 3);
});

test("one native incident survives job/import and observation changes; new cause, return, resolution and new hold are distinct", async () => {
  const db = new Store(); let mails = 0;
  const raw = evidence(), ticket = { id: 15, member: { id: 901 }, studio_id: 5330,
    holdings: [{ id: 23, start_on: "2026-10-17", end_on: "2026-10-25" }] };
  const identify = (t = ticket, data = raw) => holdingDetailEvidence(data, t, "/v2/staff/userTickets/" + t.id, "2026-10-18")?.incident;
  const incident = identify();
  assert.match(incident, /^[a-f0-9]{64}$/);
  assert.equal(identify(ticket, { ...raw, history: [...raw.history].reverse() }), incident);
  assert.notEqual(identify({ ...ticket, id: 16 }), incident);
  assert.equal(identify({ ...ticket, member: { id: 902 } }), undefined);
  assert.equal(identify({ ...ticket, holdings: [...ticket.holdings, ...ticket.holdings] }), undefined);
  assert.equal(identify({ ...ticket, holdings: [{ ...ticket.holdings[0], end_on: "2026-10-24" }] }), undefined);
  const input = { db, job, incident, reason: "ambiguous_live_hold_identity",
    send: async () => ({ ok: true, messageId: "synthetic-" + ++mails }), now: () => NOW };
  await Promise.all([reportHoldingReviewOnce(input), reportHoldingReviewOnce({ ...input,
    observationFingerprint: "f".repeat(64), job: { ...job, jobId: "e".repeat(64), sourceImportId: "later" } })]);
  assert.equal(mails, 1);
  const grade = { ...input, reason: "holding_native_grade_unverified" };
  await reportHoldingReviewOnce(grade);
  assert.equal((await reportHoldingReviewOnce(grade)).duplicateBlocked, true);
  await reportHoldingReviewOnce(input);
  assert.equal(mails, 3);
  await db.runTransaction(tx => resolveHoldingReview(tx, db, incident));
  await reportHoldingReviewOnce(input);
  assert.equal(mails, 4);
  const different = identify({ ...ticket, holdings: [{ ...ticket.holdings[0], id: 24 }] });
  assert.notEqual(different, incident);
  await reportHoldingReviewOnce({ ...input, incident: different });
  assert.equal(mails, 5);
  assert.equal([...db.docs.values()].filter(row => row.status === "sent").length, 5);
});

test("an exact legacy alert is not replayed; an unknown new transport stays claimed", async () => {
  const db = new Store(); let mails = 0;
  const input = { db, job, reason: "blocked", observationFingerprint: "a".repeat(64),
    send: async () => ({ ok: true, messageId: "synthetic-" + ++mails }) };
  await reportHoldingReviewOnce(input);
  const upgraded = { ...input, incident: "e".repeat(64) };
  assert.equal((await reportHoldingReviewOnce(upgraded)).duplicateBlocked, true);
  const changed = { ...upgraded, reason: "grade", send: async () => { mails++; throw new Error("timeout"); } };
  await assert.rejects(reportHoldingReviewOnce(changed), /timeout/);
  assert.equal((await reportHoldingReviewOnce(changed)).duplicateBlocked, true);
  assert.equal(mails, 2);
});

test("ambiguous child result or transport error stays claimed and cannot resend", async () => {
  for (const sendResult of [undefined, { ok: true }, new Error("synthetic timeout")]) {
    const db = new Store(); let mails = 0;
    const input = { db, job, reason: "review", observationFingerprint: "b".repeat(64), now: () => NOW,
      send: async () => { mails++; if (sendResult instanceof Error) throw sendResult; return sendResult; } };
    await assert.rejects(reportHoldingReviewOnce(input));
    assert.equal((await reportHoldingReviewOnce(input)).duplicateBlocked, true);
    assert.equal(mails, 1);
    assert.equal([...db.docs.values()][0].status, "claimed_no_retry");
  }
});

test("current unresolved discovery is visible without activating historical or unsafe sends", () => {
  const base = { sourceImportId: "current", downloadedAt: "2026-12-15T10:00:00Z" };
  const blocked = { ...base, status: "review", transition: "entered", jobId: "job", reason: "native_member_phone_match_required" };
  const others = [{ ...blocked, transition: "left" }, { ...blocked, baselineOnly: true },
    { ...blocked, sourceImportId: "old" }, { ...blocked, status: "pending" }];
  const warnings = holdingDiscoveryReviewWarnings([blocked, ...others], base);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].discoveryOnly, true);
  assert.equal(warnings[0].memberId, undefined);
  const previous = holdingDiscoveryReviewWarnings([{ ...blocked, reason: "holding_prior_review_no_backfill" },
    { ...blocked, reason: "unstructured message" }], base);
  assert.deepEqual(previous.map(r => r.reason), ["holding_prior_review_no_backfill", "holding_readback_review_required"]);
});
