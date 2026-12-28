import test from "node:test";
import assert from "node:assert/strict";
import { HOLDING_NOTICE_TEMPLATE, HOLDING_NOTICE_TEMPLATE_ID } from "../lib/holding-allowance-notice.mjs";
import { holdingOperatorNoticeId } from "../lib/holding-notice-identity.mjs";
import { followUpHoldingReceipts } from "../lib/holding-receipt-followup.mjs";
import { assertHoldingExpansionEligible } from "../lib/holding-notice-live-readback.mjs";
import { HOLDING_SOURCE, holdingFingerprint, normalizeHoldingObservation, sourceInstant } from "../lib/studiomate-holding-source.mjs";
import {
  HOLDING_AUTO_MODE, HOLDING_AUTO_EVENTS, HOLDING_AUTO_POLICY, HOLDING_AUTO_CUTOVER,
  holdingAutomaticConfigIssue, automaticHoldingReadback, automaticHoldingEvidence, automaticHoldingEvent, automaticHoldingEventIssue,
} from "../lib/holding-notice-automatic.mjs";
import {
  dispatchVerifiedOperatorHolding, verifiedOperatorHoldingPlan, reconcileVerifiedOperatorHolding, reconcileExistingHoldingAttempt,
} from "../lib/holding-notice-operator-dispatch.mjs";

const NOW = new Date("2026-10-08T03:00:00.000Z");
const MEMBER = Object.freeze({ memberId: "901", name: "Synthetic Holding Member", phone: "01000000901", studioId: "5330" });
const change = (field, before, after) => ({ field, before, after });
const creation = (at, start, end) => ({ at, staff: "Synthetic Operator", type: "수강권정지",
  changes: [change("정지시작일", "내역없음", start), change("정지종료일", "내역없음", end)] });

function config() {
  return { mode: HOLDING_AUTO_MODE, autoSendEnabled: true, canonicalSourcePromoted: true,
    calculationMode: "live_studiomate_readback", sourceScanEnabled: true, rosterDiscoveryEnabled: true,
    studioId: "5330", templateId: HOLDING_NOTICE_TEMPLATE_ID, automaticPolicyId: HOLDING_AUTO_POLICY,
    cutoverAt: HOLDING_AUTO_CUTOVER, automaticSourceCollection: HOLDING_AUTO_EVENTS, nativeE2eVerified: true,
    activationCommit: "a".repeat(40), baselineInitializedAt: "2026-10-07T14:00:00.000Z" };
}

function evidence(now = NOW) {
  return { source: HOLDING_SOURCE, studioId: MEMBER.studioId, memberId: MEMBER.memberId, memberName: MEMBER.name,
    ticketName: "Synthetic Annual Pass", memberUrl: `https://arcpilates.studiomate.kr/users/detail?id=${MEMBER.memberId}`,
    observedAt: now.toISOString(), historyComplete: true, activeHoldsComplete: true,
    activeHolds: [{ start: "2026-10-08", end: "2026-10-14" }], currentHold: { start: "2026-10-08", end: "2026-10-14" },
    history: [
      { at: "2026. 01. 01. 12:00", staff: "Synthetic Operator", type: "발급",
        changes: [change("이용시작일", "내역없음", "2026-01-01"), change("이용종료일", "내역없음", "2026-12-31")] },
      { at: "2026. 07. 01. 12:00", staff: "Synthetic Operator", type: "일괄변경",
        changes: [change("이용종료일", "2026-12-31", "2027-01-04")] },
      creation("2026. 10. 08. 09:00", "2026-10-08", "2026-10-14"),
    ] };
}

function planFor(raw = evidence(), settings = config(), now = NOW) {
  const { approval } = automaticHoldingEvidence(raw, settings, now);
  // The operator plan additionally binds the canonical recipient phone.
  return verifiedOperatorHoldingPlan(raw, MEMBER, { ...approval, memberPhone: MEMBER.phone }, now);
}

const template = () => ({ ...structuredClone(HOLDING_NOTICE_TEMPLATE), templateId: HOLDING_NOTICE_TEMPLATE_ID, status: "APPROVED" });

// In-memory, serialized transactions follow the existing operator test harness.
class Store {
  docs = new Map();
  tail = Promise.resolve();
  transactionReads = [];
  creates = [];

  doc(path) { return { path, get: async () => this.snapshot(path) }; }
  snapshot(path) {
    const row = structuredClone(this.docs.get(path));
    return { exists: this.docs.has(path), data: () => structuredClone(row) };
  }
  querySnapshot({ name, field, value, n }) {
    const docs = [...this.docs].filter(([path, row]) => path.startsWith(`${name}/`) && row[field] === value)
      .slice(0, n).map(([path]) => ({ id: path.split("/")[1], ...this.snapshot(path) }));
    return { size: docs.length, docs };
  }
  collection(name) {
    return { where: (field, operator, value) => {
      assert.equal(operator, "==");
      return { query: true, name, field, value,
        limit: n => ({ query: true, name, field, value, n,
          get: async () => this.querySnapshot({ name, field, value, n }) }) };
    } };
  }
  async runTransaction(fn) {
    const previous = this.tail;
    let release;
    this.tail = new Promise(resolve => { release = resolve; });
    await previous;
    const writes = [];
    try {
      const result = await fn({
        get: async ref => {
          assert.equal(writes.length, 0, "all transaction reads must precede claims");
          this.transactionReads.push(ref.path || `${ref.name}?${ref.field}=${ref.value}`);
          return ref.query ? this.querySnapshot(ref) : this.snapshot(ref.path);
        },
        create: (ref, row) => {
          assert.equal(this.docs.has(ref.path), false);
          assert.equal(writes.some(([path]) => path === ref.path), false);
          writes.push([ref.path, structuredClone(row)]);
        },
        update: (ref, row) => {
          assert.ok(this.docs.has(ref.path));
          writes.push([ref.path, { ...this.docs.get(ref.path), ...structuredClone(row) }]);
        },
      });
      for (const [path, row] of writes) {
        if (!this.docs.has(path)) this.creates.push(path);
        this.docs.set(path, row);
      }
      return result;
    } finally { release(); }
  }
  batch() {
    const updates = [];
    return {
      update: (ref, row) => updates.push([ref.path, structuredClone(row)]),
      commit: async () => {
        for (const [path, row] of updates) {
          assert.ok(this.docs.has(path));
          this.docs.set(path, { ...this.docs.get(path), ...row });
        }
      },
    };
  }
}

function harness({ raw = evidence(), plan = planFor(raw), failure = "", providerPrior = false } = {}) {
  const db = new Store(), posts = [], calls = [], exclusions = [];
  const settings = config();
  const selected = { id: plan.creationEvidenceFingerprint, registeredAt: sourceInstant(raw.history[2].at) };
  const eventPath = `${HOLDING_AUTO_EVENTS}/${plan.id}`;
  db.docs.set("settings/holdingNotice", settings);
  db.docs.set(`memberProfiles/${MEMBER.memberId}`, structuredClone(MEMBER));
  db.docs.set(eventPath, automaticHoldingEvent(plan, selected, settings));
  const row = { type: "ATA", messageId: "synthetic-automatic-message", groupId: "synthetic-automatic-group", to: MEMBER.phone,
    status: "COMPLETE", statusCode: "4000", text: plan.message,
    kakaoOptions: { templateId: HOLDING_NOTICE_TEMPLATE_ID, disableSms: true, variables: structuredClone(plan.variables) } };
  const request = async (url, method, body) => {
    calls.push({ url, method: method || "GET" });
    if (method === "POST") {
      assert.equal(url, "/messages/v4/send-many/detail");
      assert.equal(db.docs.get(`holdingNoticeClaims/${plan.id}`).status, "claimed");
      assert.equal(db.docs.get(`alimtalkCandidates/${plan.id}`).status, "processing");
      assert.equal(db.docs.get(`alimtalkSends/${plan.id}`).providerOutcome, "claimed_no_retry");
      assert.ok(db.transactionReads.includes(eventPath));
      assert.ok(db.transactionReads.includes("settings/holdingNotice"));
      assert.ok(db.transactionReads.includes(`memberProfiles/${MEMBER.memberId}`));
      assert.equal(body.strict, true);
      assert.equal(body.allowDuplicates, false);
      assert.equal(body.messages.length, 1);
      assert.equal(body.messages[0].to, MEMBER.phone);
      assert.equal(body.messages[0].kakaoOptions.disableSms, true);
      posts.push(structuredClone(body));
      if (failure === "throw") throw new Error("synthetic_provider_outcome_unknown");
      if (failure === "acceptance") return { messageList: [] };
      return { messageList: [structuredClone(row)] };
    }
    assert.match(url, /^\/messages\/v4\/list\?/);
    assert.equal(new URL(url, "https://synthetic.invalid").searchParams.get("to"), MEMBER.phone);
    if (posts.length && failure === "receipt") return { messageList: [{ ...row, text: "synthetic mismatched receipt" }] };
    return { messageList: posts.length || providerPrior ? { [row.messageId]: structuredClone(row) } : {} };
  };
  const recipientIssue = async (tx, profile) => {
    exclusions.push(structuredClone(profile));
    const exclusion = (await tx.get(db.doc(`syntheticRecipientExclusions/${profile.phone}`))).data();
    return exclusion?.reason || "";
  };
  const run = (overrides = {}) => dispatchVerifiedOperatorHolding({ db, stamp: () => NOW.toISOString(), plan,
    template: template(), request, automatic: true, recipientIssue, readLatest: async () => structuredClone(raw),
    now: () => new Date(NOW), ...overrides });
  return { db, plan, posts, calls, exclusions, eventPath, request, run, row };
}

async function freshReceipt(status = "PENDING") {
  const h = harness();
  Object.assign(h.row, { status, statusCode: "2000" });
  const attempt = await h.run();
  const before = h.calls.length, waits = [], controller = new AbortController();
  const check = (options = {}) => followUpHoldingReceipts({
    attempts: [attempt, attempt], db: h.db, stamp: () => NOW.toISOString(), request: h.request,
    deadline: { remaining: () => 90_000, signal: controller.signal },
    wait: async ms => { waits.push(ms); }, ...options,
  });
  const verify = n => {
    assert.equal(h.posts.length, 1);
    assert.deepEqual(h.calls.slice(before).map(call => call.method), Array(n).fill("GET"));
  };
  return { ...h, attempt, check, waits, controller, verify, id: attempt.id };
}

test("new PENDING receipt becomes delivered in the same run with one POST and one follow-up GET", async () => {
  const h = await freshReceipt();
  const send = () => h.db.docs.get(`alimtalkSends/${h.id}`);
  assert.equal(send().status, "processing");
  const observedAt = send().observedAt;
  Object.assign(h.row, { status: "COMPLETE", statusCode: "4000" });
  assert.equal((await h.check()).get(h.id).status, "delivered");
  assert.deepEqual(h.waits, [8000]);
  assert.equal(send().observedAt, observedAt);
  assert.equal(send().status, "done");
  assert.equal(send().holdingMemoStatus, "ready");
  assert.equal(h.db.docs.get(`alimtalkCandidates/${h.id}`).status, "sent");
  assert.equal(h.db.docs.get(`holdingNoticeClaims/${h.id}`).status, "delivered");
  assert.equal(h.db.docs.get(h.eventPath).status, "delivered");
  h.verify(1);
});

test("pending then SENDING is acceptance only; concurrent completion is idempotent", async () => {
  const h = await freshReceipt();
  h.row.status = "SENDING";
  assert.equal((await h.check()).get(h.id).status, "accepted");
  assert.deepEqual(h.waits, [8000, 12000]);
  assert.equal(h.db.docs.get(`holdingNoticeClaims/${h.id}`).status, "accepted");
  assert.notEqual(h.db.docs.get(h.eventPath).status, "delivered");
  Object.assign(h.row, { status: "COMPLETE", statusCode: "4000" });
  for (const updates of await Promise.all([h.check(), h.check()])) assert.equal(updates.get(h.id).status, "delivered");
  h.verify(4);
});

test("initially accepted receipt may finish on the second lookup without changing the first sentAt", async () => {
  const h = await freshReceipt("SENDING");
  const candidate = () => h.db.docs.get(`alimtalkCandidates/${h.id}`);
  const sentAt = candidate().sentAt;
  const updates = await h.check({ wait: async ms => {
    if (ms === 12000) Object.assign(h.row, { status: "COMPLETE", statusCode: "4000" });
  } });
  assert.equal(updates.get(h.id).status, "delivered");
  assert.equal(candidate().sentAt, sentAt);
  h.verify(2);
});

test("still pending stays intact for the regular lookup; deadline and non-post results skip waits", async () => {
  const h = await freshReceipt(), before = structuredClone(h.db.docs);
  await h.check({ attempts: [{ ...h.attempt, deliveryComplete: true }, { ...h.attempt, providerPostCount: 0 },
    { ...h.attempt, duplicateBlocked: true }, { ...h.attempt, solapiMessageId: "" }] });
  await h.check({ deadline: { remaining: () => 37_999, signal: h.controller.signal } });
  assert.deepEqual(h.waits, []);
  assert.equal((await h.check()).size, 0);
  assert.deepEqual(h.waits, [8000, 12000]);
  await h.check({ wait: async () => { h.controller.abort(); throw new Error("aborted"); } });
  assert.deepEqual(h.db.docs, before);
  h.verify(2);
  Object.assign(h.row, { status: "COMPLETE", statusCode: "4000" });
  const later = await reconcileVerifiedOperatorHolding({ db: h.db, stamp: () => NOW.toISOString(), id: h.id, request: h.request });
  assert.equal(later.deliveryComplete, true);
  h.verify(3);
});

test("a transient provider lookup can recover only within the two shared checks", async () => {
  for (const unavailable of [1, 2]) {
    const h = await freshReceipt();
    Object.assign(h.row, { status: "COMPLETE", statusCode: "4000" });
    let reads = 0;
    const updates = await h.check({ request: async (url, method) => {
      assert.equal(method, "GET");
      if (++reads <= unavailable) throw new DOMException("timed out", "TimeoutError");
      return h.request(url, method);
    } });
    assert.equal(reads, 2);
    assert.equal(updates.get(h.id).status, unavailable === 1 ? "delivered" : "review");
    assert.equal(h.posts.length, 1);
  }
});

test("immediate and scheduled checks reject the same wrong automatic channel or group", async () => {
  for (const invalid of [{ type: "SMS" }, { type: undefined }, { groupId: "wrong" }]) {
    const h = await freshReceipt();
    Object.assign(h.row, { status: "COMPLETE", statusCode: "4000" }, invalid);
    assert.equal((await h.check()).get(h.id).status, "review");
    await assert.rejects(reconcileVerifiedOperatorHolding({ db: h.db, stamp: () => NOW.toISOString(),
      id: h.id, request: h.request }), /holding_automatic_receipt_mismatch/);
    assert.equal(h.db.docs.get(`alimtalkSends/${h.id}`).status, "processing");
    h.verify(2);
  }
});

test("terminal, unknown and mismatched receipts require review without retries or memo release", async () => {
  for (const change of [{ status: "FAILED" }, { status: "COMPLETE", statusCode: "3000" }, { status: "UNKNOWN" },
    { type: "SMS" }, { to: "wrong" }, { groupId: "another" }, { text: "changed" }, { messageId: "other" }]) {
    const h = await freshReceipt(), before = structuredClone(h.db.docs);
    Object.assign(h.row, { status: "COMPLETE", statusCode: "4000" }, change);
    assert.equal((await h.check()).get(h.id).status, "review");
    assert.deepEqual(h.db.docs, before);
    h.verify(1);
  }
  const h = await freshReceipt();
  const timeout = await h.check({ request: async () => { throw new Error("timeout"); } });
  assert.equal(timeout.get(h.id).status, "review");
  h.db.docs.get(`alimtalkSends/${h.id}`).solapiMessageId = "changed";
  assert.equal((await h.check()).get(h.id).reason, "holding_fresh_receipt_changed");
  h.verify(0);
});

function assertUnclaimed(h) {
  assert.equal(h.posts.length, 0);
  for (const collection of ["alimtalkCandidates", "alimtalkSends", "holdingNoticeClaims"])
    assert.equal(h.db.docs.has(`${collection}/${h.plan.id}`), false, collection);
  assert.deepEqual(h.db.creates, []);
}

test("cutover is exactly 2026-10-08 00:00 KST, inclusive for activation and native registration", () => {
  assert.equal(HOLDING_AUTO_MODE, "live_readback_auto");
  assert.equal(HOLDING_AUTO_EVENTS, "holdingNoticeEvents");
  assert.equal(HOLDING_AUTO_POLICY, "holding_new_registrations_20261008");
  assert.equal(HOLDING_AUTO_CUTOVER, "2026-10-07T15:00:00.000Z");
  const before = new Date(Date.parse(HOLDING_AUTO_CUTOVER) - 1), boundary = new Date(HOLDING_AUTO_CUTOVER);
  assert.equal(holdingAutomaticConfigIssue(config(), before), "holding_cutover_not_reached");
  assert.equal(holdingAutomaticConfigIssue(config(), boundary), "");
  const raw = evidence(boundary);
  raw.history[2].at = "2026. 10. 08. 00:00:00";
  assert.throws(() => automaticHoldingEvidence(raw, config(), before), /holding_cutover_not_reached/);
  assert.equal(automaticHoldingEvidence(raw, config(), boundary).selected.registeredAt, HOLDING_AUTO_CUTOVER);
  raw.history[2].at = "2026. 10. 07. 23:59:59";
  assert.throws(() => automaticHoldingEvidence(raw, config(), boundary), /holding_historical_registration_excluded/);
});

test("pre-cutover history with a future holding start never becomes an automatic send", async () => {
  const raw = evidence();
  raw.history[2] = creation("2026. 10. 07. 23:59:59", "2026-10-20", "2026-10-26");
  raw.activeHolds = [{ start: "2026-10-20", end: "2026-10-26" }];
  raw.currentHold = structuredClone(raw.activeHolds[0]);
  assert.throws(() => automaticHoldingEvidence(raw, config(), NOW), /selected_hold_not_current_saved_controls/);
  raw.currentHold = null; // Scheduled periods require blank current controls.
  assert.throws(() => automaticHoldingEvidence(raw, config(), NOW), /holding_historical_registration_excluded/);
  const obs = normalizeHoldingObservation(raw);
  const approval = { confirmed: true, reason: "Synthetic historical candidate must be rejected", approvedBy: HOLDING_AUTO_POLICY,
    memberId: MEMBER.memberId, memberPhone: MEMBER.phone, observationFingerprint: obs.observationFingerprint,
    creationEvidenceFingerprint: obs.history[2].fingerprint };
  const plan = verifiedOperatorHoldingPlan(raw, MEMBER, approval, NOW), h = harness({ raw, plan });
  await assert.rejects(h.run(), /holding_historical_registration_excluded/);
  assertUnclaimed(h);
});

test("new native evidence binds approval and recalculates allowance from original issuance", () => {
  const raw = evidence(), proof = automaticHoldingEvidence(raw, config(), NOW), obs = normalizeHoldingObservation(raw);
  assert.equal(proof.selected.registeredAt, "2026-10-08T00:00:00.000Z");
  assert.equal(proof.selected.id, obs.history[2].fingerprint);
  assert.equal(proof.approval.confirmed, true);
  assert.equal(proof.approval.approvedBy, HOLDING_AUTO_POLICY);
  assert.equal(proof.approval.memberId, MEMBER.memberId);
  assert.equal(proof.approval.observationFingerprint, obs.observationFingerprint);
  assert.equal(proof.approval.creationEvidenceFingerprint, proof.selected.id);
  assert.deepEqual(proof.live.summary, { ok: true, originalDays: 365, totalDays: 73, usedDays: 7, remainingDays: 66, overageDays: 0 });
  const later = new Date(NOW.getTime() + 1000);
  assert.equal(planFor(evidence(later), config(), later).id, planFor(raw).id);
});

test("native readback freshness is bounded and future or incomplete observations fail closed", () => {
  const atLimit = { ...evidence(), observedAt: new Date(NOW.getTime() - 120_000).toISOString() };
  assert.ok(automaticHoldingEvidence(atLimit, config(), NOW).selected);
  for (const raw of [
    { ...evidence(), observedAt: new Date(NOW.getTime() - 120_001).toISOString() },
    { ...evidence(), observedAt: new Date(NOW.getTime() + 1).toISOString() },
    { ...evidence(), historyComplete: false }, { ...evidence(), activeHoldsComplete: false },
    { ...evidence(), currentHold: null },
  ]) assert.throws(() => automaticHoldingEvidence(raw, config(), NOW));
});

test("registration older than 48 hours requires review even with a fresh native readback", () => {
  const boundary = new Date(Date.parse(HOLDING_AUTO_CUTOVER) + 48 * 3600_000), raw = evidence(boundary);
  raw.history[2].at = "2026. 10. 08. 00:00:00";
  assert.ok(automaticHoldingEvidence(raw, config(), boundary).selected);
  const expired = new Date(boundary.getTime() + 1);
  raw.observedAt = expired.toISOString();
  assert.throws(() => automaticHoldingEvidence(raw, config(), expired), /holding_registration_too_old_review_required/);
});

test("cancelled, ambiguous and unsupported native holding histories cannot authorize a send", async t => {
  const cases = [
    ["cancelled selected holding", raw => { raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권 정지취소", changes: [] }); }],
    ["ambiguous cancellation", raw => {
      raw.history.push(creation("2026. 10. 08. 09:01", "2026-10-20", "2026-10-26"),
        { at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권 정지취소", changes: [] });
      raw.activeHolds.push({ start: "2026-10-20", end: "2026-10-26" });
    }],
    ["duplicate creation", raw => { raw.history.push({ ...structuredClone(raw.history[2]), at: "2026. 10. 08. 09:01" }); }],
    ["missing creation", raw => { raw.history.pop(); }],
    ["unsupported cancellation", raw => { raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권홀딩해제", changes: [] }); }],
    ["no saved current controls", raw => { raw.currentHold.end = "2026-10-15"; }],
  ];
  for (const [name, mutate] of cases) await t.test(name, () => {
    const raw = evidence(); mutate(raw);
    assert.throws(() => automaticHoldingEvidence(raw, config(), NOW));
  });
});

test("canonical events have the exact minimal schema, without persisted raw ticket history", () => {
  const settings = config(), raw = evidence(), proof = automaticHoldingEvidence(raw, settings, NOW), plan = planFor(raw);
  const obs = normalizeHoldingObservation(raw), event = automaticHoldingEvent(plan, proof.selected, settings);
  assert.deepEqual(event, {
    schemaVersion: 1, id: plan.id, source: "studiomate_live_ticket_readback", memberId: MEMBER.memberId,
    memberPhone: MEMBER.phone, studioId: "5330", ticketName: "Synthetic Annual Pass",
    issuanceFingerprint: obs.issuanceFingerprint, creationEvidenceFingerprint: obs.history[2].fingerprint,
    registeredAt: "2026-10-08T00:00:00.000Z", policyId: HOLDING_AUTO_POLICY, cutoverAt: HOLDING_AUTO_CUTOVER,
    status: "ready", canonical: true,
  });
  assert.equal(automaticHoldingEventIssue(event, plan, settings, NOW), "");
  for (const field of ["sourceEvidence", "history", "activeHolds", "currentHold", "raw", "selected", "approval", "memberUrl"])
    assert.equal(Object.hasOwn(event, field), false, field);
});

test("canonical event identity is independent of document field order on readback", async t => {
  const reorder = event => Object.fromEntries(Object.entries(event).reverse());
  await t.test("issue API accepts the identical schema in a different field order", () => {
    const h = harness(), event = reorder(h.db.docs.get(h.eventPath));
    assert.deepEqual(event, h.db.docs.get(h.eventPath));
    assert.equal(automaticHoldingEventIssue(event, h.plan, config(), NOW), "");
  });
  await t.test("transaction accepts a reordered canonical document", async () => {
    const h = harness();
    const result = await h.run({ readLatest: async () => {
      h.db.docs.set(h.eventPath, reorder(h.db.docs.get(h.eventPath)));
      return evidence();
    } });
    assert.equal(result.deliveryComplete, true);
    assert.equal(h.posts.length, 1);
  });
});

const invalidConfigs = [
  ["mode", "operator_sample"], ["autoSendEnabled", false], ["autoSendEnabled", "true"],
  ["canonicalSourcePromoted", false], ["calculationMode", "cached"], ["sourceScanEnabled", false],
  ["rosterDiscoveryEnabled", false], ["studioId", "9999"], ["templateId", "synthetic-other-template"],
  ["automaticPolicyId", "synthetic-other-policy"], ["cutoverAt", "2026-10-07T15:00:00.001Z"],
  ["automaticSourceCollection", "workLanes"], ["nativeE2eVerified", false], ["activationCommit", ""],
  ["baselineInitializedAt", ""], ["baselineInitializedAt", "invalid"],
  ["baselineInitializedAt", HOLDING_AUTO_CUTOVER], ["baselineInitializedAt", "2026-10-08T00:00:00.000Z"],
];

test("all activation flags, policy, exact cutoff and baseline are checked again in the claim transaction", async t => {
  assert.equal(holdingAutomaticConfigIssue(config(), NOW), "");
  assert.equal(holdingAutomaticConfigIssue(undefined, NOW), "holding_automatic_configuration_required");
  for (const [field, value] of invalidConfigs) await t.test(`${field}=${value}`, async () => {
    const changed = { ...config(), [field]: value };
    assert.equal(holdingAutomaticConfigIssue(changed, NOW), "holding_automatic_configuration_required");
    assert.throws(() => automaticHoldingEvidence(evidence(), changed, NOW), /holding_automatic_configuration_required/);
    const h = harness();
    await assert.rejects(h.run({ readLatest: async () => {
      h.db.docs.set("settings/holdingNotice", changed);
      return evidence();
    } }), /holding_automatic_configuration_required/);
    assert.ok(h.db.transactionReads.includes("settings/holdingNotice"));
    assertUnclaimed(h);
  });
});

test("only the exact canonical event path can authorize dispatch, not a lane or alternate event id", async t => {
  for (const location of [null, `workLanes/synthetic/events`, `${HOLDING_AUTO_EVENTS}/synthetic-wrong-id`])
    await t.test(String(location), async () => {
      const h = harness(), event = h.db.docs.get(h.eventPath);
      h.db.docs.delete(h.eventPath);
      if (location) h.db.docs.set(location, event);
      await assert.rejects(h.run(), /holding_canonical_event_changed_or_missing/);
      assert.ok(h.db.transactionReads.includes(h.eventPath));
      assertUnclaimed(h);
    });
});

test("every canonical event field, missing field and unexpected raw evidence is tamper-evident", async t => {
  const sample = harness(), original = sample.db.docs.get(sample.eventPath);
  for (const field of Object.keys(original)) await t.test(field, async () => {
    for (const remove of [false, true]) {
      const h = harness(), event = h.db.docs.get(h.eventPath);
      if (remove) delete event[field];
      else event[field] = typeof event[field] === "boolean" ? false : typeof event[field] === "number" ? 2 : "synthetic-tamper";
      assert.equal(automaticHoldingEventIssue(event, h.plan, config(), NOW), "holding_canonical_event_changed_or_missing");
      await assert.rejects(h.run(), /holding_canonical_event_changed_or_missing/);
      assertUnclaimed(h);
    }
  });
  const h = harness();
  h.db.docs.get(h.eventPath).sourceEvidence = evidence();
  await assert.rejects(h.run(), /holding_canonical_event_changed_or_missing/);
  assertUnclaimed(h);
});

test("deleting or changing a canonical event after provider preflight is caught before claim", async () => {
  for (const mutate of [h => h.db.docs.delete(h.eventPath), h => { h.db.docs.get(h.eventPath).canonical = false; }]) {
    const h = harness();
    await assert.rejects(h.run({ readLatest: async () => { mutate(h); return evidence(); } }), /holding_canonical_event_changed_or_missing/);
    assertUnclaimed(h);
  }
});

test("staff and other recipient exclusions use the canonical member inside the transaction", async t => {
  for (const reason of ["synthetic_staff_excluded", "synthetic_recipient_opt_out"]) await t.test(reason, async () => {
    const h = harness();
    await assert.rejects(h.run({ readLatest: async () => {
      h.db.docs.set(`syntheticRecipientExclusions/${MEMBER.phone}`, { reason });
      return evidence();
    } }), new RegExp(reason));
    assert.deepEqual(h.exclusions, [MEMBER]);
    assert.ok(h.db.transactionReads.includes(`syntheticRecipientExclusions/${MEMBER.phone}`));
    assertUnclaimed(h);
  });
});

test("missing or changed canonical member blocks even when a matching mirror exists", async t => {
  for (const field of [null, "memberId", "name", "phone", "studioId"]) await t.test(String(field), async () => {
    const h = harness();
    h.db.docs.set(`member360Cards/${MEMBER.memberId}`, structuredClone(MEMBER));
    await assert.rejects(h.run({ readLatest: async () => {
      if (field) h.db.docs.get(`memberProfiles/${MEMBER.memberId}`)[field] = "synthetic-changed";
      else h.db.docs.delete(`memberProfiles/${MEMBER.memberId}`);
      return evidence();
    } }), /operator_member_changed/);
    assert.equal(h.exclusions.length, 0);
    assertUnclaimed(h);
  });
});

test("automatic ledger records deliveryMode and canonical identity but never raw history", async () => {
  const h = harness(), canonical = structuredClone(h.db.docs.get(h.eventPath)), result = await h.run();
  assert.equal(result.deliveryComplete, true);
  assert.equal(result.providerPostCount, 1);
  assert.equal(h.posts.length, 1);
  for (const collection of ["alimtalkCandidates", "alimtalkSends"]) {
    const row = h.db.docs.get(`${collection}/${h.plan.id}`);
    assert.deepEqual(row.payload, { holdingNotice: true, deliveryMode: "automatic_live_readback",
      source: "studiomate_live_ticket_readback", holdingEventId: h.plan.id, policyId: HOLDING_AUTO_POLICY });
    assert.equal(row.isTest, false);
    assert.equal(row.calculationMode, "live_studiomate_readback");
    assert.equal(row.reviewedByUid, HOLDING_AUTO_POLICY);
    assert.equal(row.attempts, 1);
    assert.equal(row.maxAttempts, 1);
    for (const field of ["sourceEvidence", "history", "activeHolds", "raw"])
      assert.equal(Object.hasOwn(row, field), false, field);
  }
  assert.equal(h.db.docs.get(`holdingNoticeClaims/${h.plan.id}`).status, "delivered");
  assert.deepEqual(h.db.docs.get(h.eventPath), canonical);
  const receipt = await reconcileVerifiedOperatorHolding({ db: h.db, stamp: () => NOW.toISOString(), id: h.plan.id, request: h.request });
  assert.equal(receipt.deliveryComplete, true);
  assert.equal(receipt.providerPostCount, 0);
  assert.equal(h.posts.length, 1);
});

test("delivered holding is matched before the age gate without GET, POST or ledger timestamp changes", async () => {
  const h = harness();
  await h.run();
  const later = new Date("2026-10-11T03:00:00.000Z"), raw = evidence(later);
  const proof = automaticHoldingReadback(raw, config(), later);
  const plan = verifiedOperatorHoldingPlan(raw, MEMBER, { ...proof.approval, memberPhone: MEMBER.phone }, later);
  assert.equal(plan.id, h.plan.id);
  assert.throws(() => automaticHoldingEvidence(raw, config(), later), /registration_too_old/);
  const before = structuredClone(h.db.docs);
  const prior = await reconcileExistingHoldingAttempt({ db: h.db, plan, stamp: () => later.toISOString(),
    request: async () => { throw new Error("no_provider_calls_for_terminal_delivery"); } });
  assert.equal(prior.deliveryComplete, true);
  assert.equal(prior.providerPostCount, 0);
  assert.deepEqual(h.db.docs, before);
  assert.equal(h.posts.length, 1);
});

test("old unseen holding still fails the 48-hour gate and cannot become a new automatic event", async () => {
  const h = harness(), later = new Date("2026-10-11T03:00:00.000Z"), raw = evidence(later);
  const proof = automaticHoldingReadback(raw, config(), later);
  const plan = verifiedOperatorHoldingPlan(raw, MEMBER, { ...proof.approval, memberPhone: MEMBER.phone }, later);
  assert.equal(await reconcileExistingHoldingAttempt({ db: h.db, plan,
    request: async () => { throw new Error("no_provider_calls"); } }), null);
  assert.throws(() => automaticHoldingEvidence(raw, config(), later), /registration_too_old/);
  assert.throws(() => automaticHoldingEventIssue(automaticHoldingEvent(plan, proof.selected, config()), plan, config(), later), /registration_too_old/);
  assert.equal(h.posts.length, 0);
  assert.equal(h.db.creates.length, 0);
});

test("same-event receipt lookup never retries unknown claims and rejects identity mismatches", async t => {
  for (const field of ["memberId", "memberPhone", "issuanceFingerprint", "creationEvidenceFingerprint", "candidateId", "solapiMessageId"]) {
    await t.test(field, async () => {
      const h = harness(); await h.run();
      h.db.docs.get(`holdingNoticeClaims/${h.plan.id}`)[field] = "mismatch";
      await assert.rejects(reconcileExistingHoldingAttempt({ db: h.db, plan: h.plan,
        request: async () => { throw new Error("must_not_query_or_send"); } }), /prior_claim_reconciliation_required/);
      assert.equal(h.posts.length, 1);
    });
  }
  const h = harness({ failure: "throw" }); await assert.rejects(h.run());
  await assert.rejects(reconcileExistingHoldingAttempt({ db: h.db, plan: h.plan,
    request: async () => { throw new Error("unknown_attempt_never_retries"); } }), /prior_claim_reconciliation_required/);
  assert.equal(h.posts.length, 1);
});

test("pending exact attempt reconciles GET-only even after 48 hours and preserves original sentAt", async () => {
  const h = harness(); await h.run();
  const send = h.db.docs.get(`alimtalkSends/${h.plan.id}`), claim = h.db.docs.get(`holdingNoticeClaims/${h.plan.id}`);
  send.status = "failed"; send.providerStatus = "SENDING"; send.providerStatusCode = "2000";
  claim.status = "accepted";
  const later = new Date("2026-10-11T03:00:00.000Z"), proof = automaticHoldingReadback(evidence(later), config(), later);
  const plan = verifiedOperatorHoldingPlan(evidence(later), MEMBER, { ...proof.approval, memberPhone: MEMBER.phone }, later);
  const sentAt = h.db.docs.get(`alimtalkCandidates/${plan.id}`).sentAt;
  const prior = await reconcileExistingHoldingAttempt({ db: h.db, stamp: () => later.toISOString(), plan,
    request: (url, method) => { assert.equal(method, "GET"); return h.request(url); } });
  assert.equal(prior.deliveryComplete, true);
  assert.equal(prior.providerPostCount, 0);
  assert.equal(h.db.docs.get(`alimtalkCandidates/${plan.id}`).sentAt, sentAt);
  assert.equal(h.posts.length, 1);
});

test("prior operator attempt keeps nonterminal receipts pending and exposes terminal failures without an automatic event", async () => {
  const h = harness(); await h.run();
  h.db.docs.delete(h.eventPath);
  const send = h.db.docs.get(`alimtalkSends/${h.plan.id}`), claim = h.db.docs.get(`holdingNoticeClaims/${h.plan.id}`);
  send.payload.deliveryMode = "operator_verified_one_off";
  send.providerStatus = "SENDING"; send.providerStatusCode = "2000"; claim.status = "accepted";
  const row = { messageId: send.solapiMessageId, groupId: send.solapiGroupId, to: MEMBER.phone, status: "SENDING", statusCode: "2000",
    text: send.message, kakaoOptions: { templateId: HOLDING_NOTICE_TEMPLATE_ID, disableSms: true, variables: send.variables } };
  const call = () => reconcileExistingHoldingAttempt({ db: h.db, stamp: () => NOW.toISOString(), plan: h.plan,
    request: async (_url, method) => { assert.equal(method, "GET"); return { messageList: [row] }; } });
  const before = structuredClone(h.db.docs);
  assert.equal((await call()).deliveryComplete, false);
  assert.deepEqual(h.db.docs, before);
  row.status = "COMPLETE"; row.statusCode = "3000";
  await assert.rejects(call(), /holding_receipt_terminal_failure:3000/);
  assert.equal(h.db.docs.has(h.eventPath), false);
  assert.equal(h.posts.length, 1);
});

test("same-event concurrent automatic calls and later replay produce exactly one POST", { timeout: 2000 }, async () => {
  const h = harness();
  let arrived = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const readLatest = async () => {
    if (++arrived === 2) release();
    await gate;
    return evidence();
  };
  const results = await Promise.all([h.run({ readLatest }), h.run({ readLatest })]);
  assert.equal(arrived, 2);
  assert.deepEqual(results.map(result => result.providerPostCount).sort(), [0, 1]);
  assert.equal(results.filter(result => result.duplicateBlocked).length, 1);
  assert.equal(h.posts.length, 1);
  assert.equal(h.db.creates.length, 3);
  await assert.rejects(h.run(), /prior_holding_local/);
  assert.equal(h.posts.length, 1);
});

test("unknown provider outcome retains durable claims and blocks every retry", async t => {
  for (const failure of ["throw", "acceptance", "receipt"]) await t.test(failure, async () => {
    const h = harness({ failure });
    await assert.rejects(h.run(), /provider_outcome_unknown|provider_acceptance_unknown|receipt_identity/);
    assert.equal(h.posts.length, 1);
    assert.equal(h.db.docs.get(`holdingNoticeClaims/${h.plan.id}`).status, "reconciliation_required");
    assert.equal(h.db.docs.get(`alimtalkSends/${h.plan.id}`).providerOutcome, "unknown_do_not_retry");
    assert.equal(h.db.docs.get(`alimtalkCandidates/${h.plan.id}`).status, "failed");
    await assert.rejects(h.run(), /prior_holding_local/);
    assert.equal(h.posts.length, 1);
    assert.equal(h.db.creates.length, 3);
  });
});

test("prior provider receipt without a known local canonical ledger blocks automatic dispatch", async () => {
  const h = harness({ providerPrior: true });
  await assert.rejects(h.run(), /prior_holding_provider/);
  assertUnclaimed(h);
});

test("manual dispatch stays blocked while automation is enabled, including default automatic=false", async () => {
  for (const automatic of [false, undefined]) {
    const h = harness();
    await assert.rejects(h.run({ automatic }), /inactive_automation/);
    assertUnclaimed(h);
  }
});

test("automatic dispatch requires policy-bound approval, not a manual approval relabelled as automatic", async () => {
  const h = harness(), plan = structuredClone(h.plan);
  plan.approval.approvedBy = "synthetic-manual-operator";
  await assert.rejects(h.run({ plan }), /holding_canonical_event_changed_or_missing/);
  assertUnclaimed(h);
});

test("fresh native source must be read after provider preflight and must remain unchanged before claim", async t => {
  const readers = [
    ["missing reader", undefined],
    ["reader failure", async () => { throw new Error("synthetic_reader_unavailable"); }],
    ["grade fallback changed", async () => ({ ...evidence(), gradeProductHash: "d".repeat(64) })],
    ["pre-request snapshot", async () => ({ ...evidence(), observedAt: new Date(NOW.getTime() - 1).toISOString() })],
    ["new source history", async () => {
      const raw = evidence();
      raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "일괄변경",
        changes: [change("이용종료일", "2027-01-04", "2027-01-05")] });
      return raw;
    }],
    ["changed holding controls", async () => { const raw = evidence(); raw.currentHold.end = "2026-10-15"; return raw; }],
    ["cancellation before claim", async () => {
      const raw = evidence();
      raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권 정지취소", changes: [] });
      return raw;
    }],
  ];
  for (const [name, readLatest] of readers) await t.test(name, async () => {
    const h = harness();
    await assert.rejects(h.run({ readLatest }));
    assert.equal(h.calls[0].method, "GET");
    assert.equal(h.db.transactionReads.length, 0);
    assertUnclaimed(h);
  });
  const h = harness();
  await h.run({ readLatest: async ({ memberId, ticketName }) => {
    assert.deepEqual(h.calls.map(call => call.method), ["GET"]);
    assert.equal(memberId, MEMBER.memberId);
    assert.equal(ticketName, "Synthetic Annual Pass");
    assert.deepEqual(h.db.creates, []);
    return evidence();
  } });
  assert.equal(h.posts.length, 1);
});

function scheduledAutomaticEvidence(now = NOW) {
  const raw = evidence(now);
  raw.currentHold = null;
  raw.activeHolds = [{ start: "2026-10-20", end: "2026-10-26" }];
  raw.history[2] = creation("2026. 10. 08. 09:00", "2026-10-20", "2026-10-26");
  return raw;
}

test("profile-less manual collection cannot bypass the grade rollout even if automation stops", async () => {
  const h = harness();
  h.db.docs.set("settings/holdingNotice", { ...config(), autoSendEnabled: false, canonicalSourcePromoted: false,
    blueNoticeFrom: "2026-12-21T15:00:00.000Z" });
  await assert.rejects(h.run({ automatic: false }), /holding_manual_native_verification_required/);
  assertUnclaimed(h);
});

for (const grade of ["Blue", "unassigned"]) test(`${grade} requires a new registration and fresh proof at claim`, async () => {
  const now = new Date("2026-12-22T11:00:00.000Z");
  const raw = scheduledAutomaticEvidence(now);
  raw.activeHolds = [{ start: "2027-01-11", end: "2027-01-15" }];
  raw.history[2] = creation("2026. 12. 22. 18:36", "2027-01-11", "2027-01-15");
  raw.gradeProductHash = "d".repeat(64);
  const ordinary = structuredClone(raw);
  delete ordinary.gradeProductHash;
  if (grade === "Blue") raw.blueGradeVerified = true;
  const activationIssue = grade === "Blue" ? /holding_blue_activation_required/ : /holding_unassigned_activation_required/;
  const proof = automaticHoldingReadback(raw, config(), now);
  const at = proof.selected.registeredAt;
  for (const blueNoticeFrom of [undefined, "broken", "2026-10-08T00:00:00.000Z"]) {
    assert.throws(() => automaticHoldingEvidence(raw, { ...config(), blueNoticeFrom }, now), activationIssue);
  }
  for (const blueNoticeFrom of [at, now.toISOString()]) {
    assert.throws(() => automaticHoldingEvidence(raw, { ...config(), blueNoticeFrom }, now), /holding_prior_review_no_backfill/);
  }
  assert.throws(() => assertHoldingExpansionEligible(raw, { ...proof, change: { changedAt: now.toISOString() } },
    { ...config(), blueNoticeFrom: at }), /holding_prior_review_no_backfill/);
  const active = { ...config(), blueNoticeFrom: new Date(Date.parse(at) - 1).toISOString() };
  const plan = planFor(raw, active, now), h = harness({ raw, plan });
  assert.equal(plan.id, planFor(ordinary, config(), now).id);
  await assert.rejects(h.run({ automatic: false, now: () => now }), /manual_expansion_not_authorized/);
  await assert.rejects(h.run({ now: () => now }), activationIssue);
  assertUnclaimed(h);
  h.db.docs.set("settings/holdingNotice", active);
  for (const patch of [{ blueGradeVerified: !raw.blueGradeVerified }, { gradeProductHash: undefined },
    { gradeProductHash: "b".repeat(64) }]) {
    await assert.rejects(h.run({ now: () => now, readLatest: async () => ({ ...raw, ...patch }) }), /live_ticket_changed/);
  }
  assertUnclaimed(h);
  assert.equal((await h.run({ now: () => now })).deliveryComplete, true);
  await assert.rejects(h.run({ now: () => now }), /prior_holding/);
  h.db.docs.set("settings/holdingNotice", config());
  const prior = await reconcileExistingHoldingAttempt({ db: h.db, plan, request: h.request });
  assert.equal(prior.duplicateBlocked, true);
  assert.equal(h.posts.length, 1);
});

function replacementConfig(from = "2026-12-21T15:00:00.000Z") {
  return { ...config(), replacementNoticeFrom: from, replacementExclusions: ["a", "b"].map(char => ({
    original: "holding_operator_notice_" + char.repeat(64), nativeIdentity: char.repeat(64) })) };
}

function replacement(now, day = "21") {
  const raw = scheduledAutomaticEvidence(now);
  const range = { start: "2027-01-11", end: "2027-01-31" };
  raw.activeHolds = [range];
  raw.history[2] = creation("2026. 12. " + day + ". 18:26", range.start, "2027-02-01");
  raw.history.push({ at: "2026. 12. " + day + ". 18:35", staff: "Synthetic Operator", type: "수강권 정지취소", changes: [] },
    creation("2026. 12. " + day + ". 18:36", range.start, range.end));
  raw.nativeBinding = { memberId: MEMBER.memberId, studioId: MEMBER.studioId, nativeName: MEMBER.name,
    userTicketId: "801", ticketName: raw.ticketName, holdId: "701", detailHoldId: "701", ...range,
    profileHash: holdingFingerprint([MEMBER.memberId, MEMBER.name, MEMBER.phone]) };
  return raw;
}

test("a verified pre-start cancellation uses only the replacement, without backfilling old reviews", async () => {
  const now = new Date("2026-12-21T11:00:00.000Z"), raw = replacement(now);
  const proof = automaticHoldingReadback(raw, config(), now);
  assert.equal(proof.live.holds.length, 1);
  assert.equal(proof.live.summary.usedDays, 21);
  assert.equal(proof.selected.id, proof.live.observation.history[4].fingerprint);
  assert.notEqual(proof.selected.id, proof.live.observation.history[2].fingerprint);
  const plan = verifiedOperatorHoldingPlan(raw, MEMBER, { ...proof.approval, memberPhone: MEMBER.phone }, now);
  const h = harness({ raw, plan });
  for (const from of [undefined, "invalid", "2026-12-20T15:00:00.000Z", "2026-12-21T15:00:00.000Z"]) {
    assert.throws(() => automaticHoldingEvidence(raw, replacementConfig(from), now), /prior_review_no_backfill/);
  }
  await assert.rejects(h.run({ now: () => now }), /prior_review_no_backfill/);
  assertUnclaimed(h);
});

test("same-minute, overlapping, incomplete and already-started cancellations cannot identify a replacement", () => {
  const now = new Date("2026-12-21T11:00:00.000Z");
  for (const mutate of [
    raw => { raw.history[4].at = raw.history[3].at; },
    raw => { raw.history.splice(3, 1); },
    raw => { delete raw.nativeBinding; },
    raw => { raw.nativeBinding.detailHoldId = "702"; },
    raw => { raw.nativeBinding.memberId = "902"; },
    raw => { raw.nativeBinding.end = "2027-02-01"; },
    raw => { raw.historyComplete = false; },
    raw => { raw.activeHolds.push({ ...raw.activeHolds[0], end: "2027-01-12" }); },
    raw => { raw.history[3].at = "2027. 01. 11. 00:00"; raw.history[4].at = "2027. 01. 11. 00:01";
      raw.observedAt = "2027-01-10T15:02:00.000Z"; raw.currentHold = raw.activeHolds[0]; },
  ]) {
    const raw = replacement(now); mutate(raw);
    assert.throws(() => automaticHoldingReadback(raw, config(), new Date(raw.observedAt)));
  }
});

test("future activation still checks an exact replacement twice and creates a single simulated claim", async () => {
  const now = new Date("2026-12-22T11:00:00.000Z"), raw = replacement(now, "22");
  const settings = replacementConfig();
  const proof = automaticHoldingEvidence(raw, settings, now), plan = planFor(raw, settings, now);
  const h = harness({ raw, plan });
  h.db.docs.set("settings/holdingNotice", settings);
  h.db.docs.set(h.eventPath, automaticHoldingEvent(plan, proof.selected, settings));
  const changed = structuredClone(raw);
  changed.nativeBinding.holdId = changed.nativeBinding.detailHoldId = "702";
  await assert.rejects(h.run({ now: () => now, readLatest: async () => changed }), /live_ticket_changed/);
  assertUnclaimed(h);
  assert.equal((await h.run({ now: () => now })).deliveryComplete, true);
  await assert.rejects(h.run({ now: () => now }), /prior_holding/);
  assert.equal(h.posts.length, 1);
});

test("a longer re-registration and subsequent date edits cannot bypass the no-backfill guard", () => {
  const now = new Date("2026-12-21T11:00:00.000Z"), raw = replacement(now);
  raw.history[2].changes[1].after = "2027-01-19";
  assert.throws(() => automaticHoldingEvidence(raw, config(), now), /prior_review_no_backfill/);
  for (const [key, field, after] of [["start", "정지시작일", "2027-01-12"], ["end", "정지종료일", "2027-02-02"]]) {
    const edited = replacement(now);
    edited.history.push({ at: "2026. 12. 21. 18:50", staff: "Synthetic", type: "수강권정지수정",
      changes: [change(field, edited.activeHolds[0][key], after)] });
    edited.activeHolds[0][key] = edited.nativeBinding[key] = after;
    assert.throws(() => automaticHoldingEvidence(edited, config(), now), /ambiguous_live_hold_identity/);
  }
});

test("a new replacement without valid activation remains reportable, not a silent historical exclusion", () => {
  const now = new Date("2026-12-22T11:00:00.000Z"), raw = replacement(now, "22");
  for (const from of [undefined, "invalid", "2026-12-20T15:00:00.000Z"]) {
    assert.throws(() => automaticHoldingEvidence(raw, from === undefined ? config() : replacementConfig(from), now),
      /holding_replacement_activation_required/);
  }
  const cutoff = sourceInstant(raw.history[4].at);
  assert.throws(() => automaticHoldingEvidence(raw, replacementConfig(cutoff), now),
    /prior_review_no_backfill/);
});

test("both preserved cases stay excluded by original or native identity even after history shortens", async () => {
  const now = new Date("2026-12-22T11:00:00.000Z"), raw = replacement(now, "22");
  raw.history.splice(2, 2);
  const plan = planFor(raw, config(), now);
  for (const index of [0, 1]) {
    const settings = replacementConfig();
    settings.replacementExclusions[index].original = plan.id;
    const h = harness({ raw, plan });
    h.db.docs.set("settings/holdingNotice", settings);
    await assert.rejects(h.run({ now: () => now }), /prior_review_no_backfill/);
    assertUnclaimed(h);
    const changed = structuredClone(raw);
    changed.history[2].at = "2026. 12. 22. 18:38";
    changed.holdingDetailIdentity = settings.replacementExclusions[index].nativeIdentity;
    assert.throws(() => automaticHoldingEvidence(changed, settings, now), /prior_review_no_backfill/);
    changed.holdingDetailIdentity = "c".repeat(64);
    assert.ok(automaticHoldingEvidence(changed, settings, now).selected);
  }
  const missing = replacementConfig();
  missing.replacementExclusions.pop();
  assert.throws(() => automaticHoldingEvidence(raw, missing, now), /replacement_exclusions_required/);
});

test("an ended replacement contributes its actual days but cannot supply a later hold identity", () => {
  const now = new Date("2027-02-03T05:00:00.000Z"), raw = replacement(now);
  const range = { start: "2027-02-11", end: "2027-02-12" };
  raw.activeHolds.push(range);
  raw.history.push(creation("2027. 02. 03. 11:00", range.start, range.end));
  raw.nativeBinding = { ...raw.nativeBinding, ...range, holdId: "705", detailHoldId: "705" };
  const proof = automaticHoldingEvidence(raw, replacementConfig(), now);
  assert.equal(proof.live.summary.usedDays, 23);
  assert.equal(proof.selected.start, range.start);
  assert.equal(proof.selected.replacesCancelled, undefined);
});

function editScheduledPeriod(raw) {
  raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권정지수정",
    changes: [change("정지종료일", "2026-10-26", "2026-10-28")] });
  raw.activeHolds[0].end = "2026-10-28";
}

test("single saved future holding with blank controls has a stable plan and one automatic mock POST", async () => {
  const raw = scheduledAutomaticEvidence(), proof = automaticHoldingEvidence(raw, config(), NOW);
  const plan = planFor(raw), later = new Date(NOW.getTime() + 1000);
  assert.equal(proof.live.currentHold, null);
  assert.equal(proof.selected.id, normalizeHoldingObservation(raw).history[2].fingerprint);
  assert.equal(planFor(scheduledAutomaticEvidence(later), config(), later).id, plan.id);
  assert.deepEqual(plan.summary, { ok: true, originalDays: 365, totalDays: 73,
    usedDays: 7, remainingDays: 66, overageDays: 0 });
  assert.equal(plan.variables["#{이번홀딩일수}"], "7");
  assert.equal(plan.variables["#{홀딩시작일}"], "2026-10-20");
  assert.equal(plan.variables["#{홀딩종료일}"], "2026-10-26");
  const h = harness({ raw, plan }), result = await h.run({ automatic: true });
  assert.equal(result.deliveryComplete, true);
  assert.equal(result.providerPostCount, 1);
  assert.equal(h.posts.length, 1);
  assert.deepEqual(h.calls.map(call => call.method), ["GET", "POST", "GET"]);
  assert.deepEqual(h.posts[0].messages[0].kakaoOptions.variables, plan.variables);
  assert.equal(h.db.docs.get(`alimtalkSends/${plan.id}`).payload.deliveryMode, "automatic_live_readback");
  assert.equal(h.db.docs.get(`holdingNoticeClaims/${plan.id}`).status, "delivered");
});

test("blank controls keep current and past holdings blocked; populated controls still select current", () => {
  for (const start of ["2026-10-07", "2026-10-08"]) {
    const raw = scheduledAutomaticEvidence();
    raw.activeHolds[0].start = start;
    raw.history[2].changes[0].after = start;
    assert.throws(() => automaticHoldingEvidence(raw, config(), NOW), /holding_current_controls_required/);
  }
  const raw = evidence();
  raw.history.push(creation("2026. 10. 08. 10:00", "2026-10-20", "2026-10-26"));
  raw.activeHolds.push({ start: "2026-10-20", end: "2026-10-26" });
  const proof = automaticHoldingEvidence(raw, config(), NOW);
  assert.equal(proof.selected.id, normalizeHoldingObservation(raw).history[2].fingerprint);
  assert.equal(proof.selected.start, raw.currentHold.start);
  assert.equal(proof.live.summary.usedDays, 14);
});

test("future automatic discovery rejects malformed, incomplete, unmatched, overlapping, cancelled and multiple ranges", async t => {
  const cases = [
    ["malformed date", raw => { raw.activeHolds[0].start = "not-a-date"; }],
    ["inverted range", raw => { raw.activeHolds[0].end = "2026-10-19"; }],
    ["incomplete history", raw => { raw.historyComplete = false; }],
    ["incomplete saved ranges", raw => { raw.activeHoldsComplete = false; }],
    ["missing creation end", raw => { raw.history[2].changes.pop(); }],
    ["unmatched saved range", raw => { raw.activeHolds[0].start = "2026-10-21"; }],
    ["future truncated range", raw => { raw.activeHolds[0].end = "2026-10-25"; }],
    ["overlap with current saved range", raw => {
      raw.history.push(creation("2026. 10. 08. 10:00", "2026-10-08", "2026-10-20"));
      raw.activeHolds.push({ start: "2026-10-08", end: "2026-10-20" });
    }],
    ["cancelled future", raw => {
      raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권 정지취소", changes: [] });
      raw.activeHolds = [];
    }],
    ["cancelled future still displayed", raw => {
      raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권 정지취소", changes: [] });
    }],
    ["multiple nonoverlapping futures", raw => {
      raw.history.push(creation("2026. 10. 08. 10:00", "2026-11-01", "2026-11-07"));
      raw.activeHolds.push({ start: "2026-11-01", end: "2026-11-07" });
    }],
  ];
  for (const [name, mutate] of cases) await t.test(name, () => {
    const raw = scheduledAutomaticEvidence();
    mutate(raw);
    assert.throws(() => automaticHoldingEvidence(raw, config(), NOW));
    assert.throws(() => planFor(raw));
  });
});

test("future start never bypasses native registration cutoff or inclusive 48-hour guard", () => {
  const boundary = new Date(HOLDING_AUTO_CUTOVER), raw = scheduledAutomaticEvidence(boundary);
  raw.history[2].at = "2026. 10. 08. 00:00:00";
  assert.equal(automaticHoldingEvidence(raw, config(), boundary).selected.registeredAt, HOLDING_AUTO_CUTOVER);
  raw.history[2].at = "2026. 10. 07. 23:59:59";
  assert.throws(() => automaticHoldingEvidence(raw, config(), boundary), /holding_historical_registration_excluded/);
  raw.history[2].at = "2026. 10. 08. 00:00:00";
  const limit = new Date(boundary.getTime() + 48 * 3600_000);
  raw.observedAt = limit.toISOString();
  assert.ok(automaticHoldingEvidence(raw, config(), limit).selected);
  const expired = new Date(limit.getTime() + 1);
  raw.observedAt = expired.toISOString();
  assert.throws(() => automaticHoldingEvidence(raw, config(), expired), /holding_registration_too_old_review_required/);
});

test("editing future period preserves creation key and canonical event, not stale approval", () => {
  const raw = scheduledAutomaticEvidence(), original = planFor(raw);
  const before = automaticHoldingEvent(original, automaticHoldingEvidence(raw, config(), NOW).selected, config());
  editScheduledPeriod(raw);
  const edited = planFor(raw);
  assert.equal(edited.id, original.id);
  assert.equal(edited.creationEvidenceFingerprint, original.creationEvidenceFingerprint);
  assert.equal(edited.issuanceFingerprint, original.issuanceFingerprint);
  assert.notEqual(edited.observationFingerprint, original.observationFingerprint);
  assert.equal(edited.variables["#{이번홀딩일수}"], "9");
  assert.equal(edited.summary.usedDays, 9);
  assert.equal(edited.summary.remainingDays, 64);
  assert.deepEqual(automaticHoldingEvent(edited, automaticHoldingEvidence(raw, config(), NOW).selected, config()), before);
  assert.throws(() => verifiedOperatorHoldingPlan(raw, MEMBER, original.approval, NOW), /observation_bound_operator_approval_required/);
});

test("future period edit or cancellation after provider preflight blocks before claims and mock POST", async t => {
  const mutations = [
    ["period edited", editScheduledPeriod],
    ["future cancelled", raw => {
      raw.history.push({ at: "2026. 10. 08. 10:00", staff: "Synthetic Operator", type: "수강권 정지취소", changes: [] });
      raw.activeHolds = [];
    }],
  ];
  for (const [name, mutate] of mutations) await t.test(name, async () => {
    const raw = scheduledAutomaticEvidence(), h = harness({ raw });
    let reads = 0;
    await assert.rejects(h.run({ automatic: true, readLatest: async () => {
      reads++;
      assert.deepEqual(h.calls.map(call => call.method), ["GET"]);
      assert.deepEqual(h.db.creates, []);
      const changed = structuredClone(raw);
      mutate(changed);
      return changed;
    } }), /observation_bound_operator_approval_required|selected_hold_not_current_saved_controls/);
    assert.equal(reads, 1);
    assert.deepEqual(h.calls.map(call => call.method), ["GET"]);
    assert.equal(h.db.transactionReads.length, 0);
    assertUnclaimed(h);
  });
});

test("future same-event replay and edited-period replay cannot produce a second mock POST", async () => {
  const raw = scheduledAutomaticEvidence(), h = harness({ raw });
  assert.equal((await h.run({ automatic: true })).providerPostCount, 1);
  const later = new Date(NOW.getTime() + 1000), replay = scheduledAutomaticEvidence(later);
  const replayPlan = planFor(replay, config(), later);
  assert.equal(replayPlan.id, h.plan.id);
  await assert.rejects(h.run({ plan: replayPlan, now: () => later, readLatest: async () => replay }), /prior_holding_local/);
  editScheduledPeriod(replay);
  const editedPlan = planFor(replay, config(), later);
  assert.equal(editedPlan.id, h.plan.id);
  await assert.rejects(h.run({ plan: editedPlan, now: () => later, readLatest: async () => replay }), /prior_holding_local/);
  assert.equal(h.posts.length, 1);
  assert.equal(h.db.creates.length, 3);
  assert.equal(h.db.docs.get(`holdingNoticeClaims/${h.plan.id}`).status, "delivered");
});

test("same source row is scoped to the member, issuance and creation, not the display name", () => {
  const plan = planFor();
  assert.equal(holdingOperatorNoticeId({ ...plan, memberName: "테스트회원2" }), plan.id);
  const ids = [plan, { ...plan, memberId: "902" }, { ...plan, issuanceFingerprint: "a".repeat(64) },
    { ...plan, creationEvidenceFingerprint: "b".repeat(64) }].map(holdingOperatorNoticeId);
  assert.equal(new Set(ids).size, 4);
});

test("two concurrent schedules are held; their expiry is not a new registration or the later third period", () => {
  const first = new Date("2026-11-09T05:00:00Z"), raw = scheduledAutomaticEvidence(first);
  raw.activeHolds = [{ start: "2026-11-13", end: "2026-11-23" }, { start: "2026-12-04", end: "2026-12-14" }];
  raw.history.splice(2, raw.history.length, ...raw.activeHolds.map(p => creation("2026. 11. 09. 13:28", p.start, p.end)));
  assert.throws(() => planFor(raw, config(), first), /single_current_creation_required/);
  const ended = new Date("2026-12-14T15:05:00Z");
  raw.observedAt = ended.toISOString();
  assert.throws(() => planFor(raw, config(), ended), /current_controls_required/);
  const now = new Date("2026-12-15T10:20:00Z");
  raw.observedAt = now.toISOString();
  raw.history.push(creation("2026. 12. 15. 19:14", "2026-12-16", "2026-12-25"));
  raw.activeHolds.push({ start: "2026-12-16", end: "2026-12-25" });
  const proof = automaticHoldingEvidence(raw, config(), now);
  assert.equal(new Set(proof.live.holds.map(h => h.id)).size, 3);
  assert.equal(proof.selected.registeredAt, "2026-12-15T10:14:00.000Z");
  assert.equal(proof.live.summary.usedDays, 32);
  assert.equal(planFor(raw, config(), now).creationEvidenceFingerprint, proof.selected.id);
});

test("a suffix needs live proof on both reads and never overrides recipient exclusion", async () => {
  const now = new Date("2026-12-16T02:00:00Z"), raw = evidence(now), member = { ...MEMBER, name: "김가상" };
  raw.memberName = "김가상2";
  raw.currentHold = { start: "2026-12-16", end: "2026-12-18" };
  raw.activeHolds = [raw.currentHold];
  raw.history[2] = creation("2026. 12. 16. 00:00", raw.currentHold.start, raw.currentHold.end);
  const { approval } = automaticHoldingEvidence(raw, config(), now);
  const make = () => verifiedOperatorHoldingPlan(raw, member, { ...approval, memberPhone: member.phone }, now);
  assert.throws(make, /identity_mismatch/);
  raw.nativeBinding = { memberId: member.memberId, studioId: member.studioId, nativeName: raw.memberName,
    userTicketId: "801", ticketName: raw.ticketName, holdId: "701", ...raw.currentHold,
    profileHash: holdingFingerprint([member.memberId, member.name, member.phone]) };
  const plan = make(), h = harness({ raw, plan });
  h.db.docs.set("memberProfiles/901", member);
  assert.equal(plan.variables["#{이름}"], member.name);
  assert.equal(plan.sourceEvidence.memberName, raw.memberName);
  await assert.rejects(h.run({ now: () => now, readLatest: async () => ({ ...raw, nativeBinding: null }) }), /identity_mismatch/);
  const key = "syntheticRecipientExclusions/" + member.phone;
  h.db.docs.set(key, { reason: "blocked_recipient" });
  await assert.rejects(h.run({ now: () => now }), /blocked_recipient/);
  assertUnclaimed(h);
  h.db.docs.delete(key);
  assert.equal((await h.run({ now: () => now })).deliveryComplete, true);
  await assert.rejects(h.run({ now: () => now }), /prior_holding/);
  assert.equal(h.posts.length, 1);
});

test("a refreshed overage from before cutover cannot promote or claim", async () => {
  const now = new Date("2026-12-16T02:00:00.000Z"), raw = scheduledAutomaticEvidence(now);
  raw.activeHolds = [{ start: "2026-12-17", end: "2027-03-01" }];
  raw.history[2] = creation("2026. 12. 15. 23:59", "2026-12-17", "2027-03-01");
  assert.throws(() => automaticHoldingEvidence(raw, config(), now), /prior_review_no_backfill/);
  const { approval } = automaticHoldingReadback(raw, config(), now);
  const plan = verifiedOperatorHoldingPlan(raw, MEMBER, { ...approval, memberPhone: MEMBER.phone }, now);
  const h = harness({ raw, plan });
  await assert.rejects(h.run({ now: () => now }), /prior_review_no_backfill/);
  await assert.rejects(h.run({ now: () => now, automatic: false }), /manual_expansion_not_authorized/);
  assertUnclaimed(h);
});

test("verified future overage at cutover uses the same claim exactly once", async () => {
  const now = new Date("2026-12-16T02:00:00.000Z"), raw = scheduledAutomaticEvidence(now);
  raw.activeHolds = [{ start: "2026-12-17", end: "2027-03-01" }];
  raw.history[2] = creation("2026. 12. 16. 00:00", "2026-12-17", "2027-03-01");
  assert.throws(() => planFor(raw, config(), now), /holding_native_binding_required/);
  raw.nativeBinding = { memberId: MEMBER.memberId, studioId: MEMBER.studioId, nativeName: MEMBER.name,
    userTicketId: "801", ticketName: raw.ticketName, holdId: "701", ...raw.activeHolds[0],
    profileHash: holdingFingerprint([MEMBER.memberId, MEMBER.name, MEMBER.phone]) };
  const plan = planFor(raw, config(), now);
  assert.equal(plan.summary.overageDays, 2);
  assert.match(plan.message, /초과 2일/);
  const h = harness({ raw, plan });
  const changed = structuredClone(raw);
  changed.nativeBinding.userTicketId = "802";
  await assert.rejects(h.run({ now: () => now, readLatest: async () => changed }), /live_ticket_changed/);
  assertUnclaimed(h);
  assert.equal((await h.run({ now: () => now })).deliveryComplete, true);
  await assert.rejects(h.run({ now: () => now }), /prior_holding/);
  assert.equal(h.posts.length, 1);
  assert.equal(h.db.docs.get(`holdingNoticeClaims/${plan.id}`).status, "delivered");
  const reconcile = next => reconcileExistingHoldingAttempt({ db: h.db, plan: next, request: h.request });
  assert.equal((await reconcile(plan)).deliveryComplete, true);
  await assert.rejects(reconcile(planFor(changed, config(), now)), /prior_claim_reconciliation_required/);
  h.db.docs.get(`holdingNoticeClaims/${plan.id}`).nativeIdentity = "a".repeat(64);
  await assert.rejects(reconcile(plan), /prior_claim_reconciliation_required/);
  assert.equal(h.posts.length, 1);
});
