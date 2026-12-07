import assert from "node:assert/strict";
import test from "node:test";
import {
  historicalDisplayBinding, readHistoricalDisplayProof,
} from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/historicalReviewDisplay";

const studio = "5330";
const date = "2026-12-07";
const id = `ilr_${"a".repeat(24)}`, other = `ilr_${"b".repeat(24)}`;
const orderNo = "202601010000001";
const hold = "다인 주문 변경·환불·취소 또는 수강자 연결 불일치: 공동 처리 보류";
const checkedAt = "2026-12-07T04:00:00.000Z";
const expiresAt = "2026-12-07T04:12:00.000Z";
const source = "imweb_order_native_attendance_solapi_delivery_v1";
const now = Date.parse("2026-12-07T04:01:00.000Z");

function fixture() {
  const key = "a".repeat(64);
  const row = {
    registrationId: id, studioId: studio, lessonDate: "2026-12-06", mode: "new_member",
    status: "action_required", lastError: hold, updatedAt: "2026-12-06T08:00:00.000Z",
    externalOrderReviewRequired: true, operatorChecks: { paymentConfirmed: false },
    source: { type: "imweb_paid_order", sourceId: orderNo },
    externalOrder: { orderNo, itemNo: `${orderNo}-1`, attendeeResolutionKey: key },
    steps: {
      member: { status: "verified" }, ticket: { status: "verified" }, bookings: { status: "not_required" },
      confirmation: { status: "verified" }, eformsign: { status: "verified" }, memo: { status: "verified" },
    },
    evidence: { studiomateMemberId: "11", ticketId: "12", confirmationCandidateId: "mock", confirmationSolapiMessageId: "mock-provider" },
  };
  const ledger = {
    orderNo, itemNo: row.externalOrder.itemNo, status: "review_required", reason: hold, updatedAt: row.updatedAt,
    fingerprint: "b".repeat(64), lastObservedFingerprint: "c".repeat(64), paymentAmount: 100,
    attendeeResolution: {
      status: "blocked", orderNo, itemNo: row.externalOrder.itemNo, lessonDate: row.lessonDate, studioId: studio,
      policy: "imweb_instructor_attendees_v1", version: 1, resolutionKey: key, sourceFingerprint: "b".repeat(64),
      totalPaidAmount: 100, attendees: [{ registrationId: id }, { registrationId: other }],
    },
    registrationIds: [id, other],
  };
  return { row, ledger };
}

test("only a fresh server proof of the exact historical order and registration can move the display", () => {
  const { row, ledger } = fixture();
  const binding = historicalDisplayBinding(id, row, ledger, studio, date);
  assert.match(binding!, /^[a-f0-9]{64}$/);
  const proof = readHistoricalDisplayProof({ version: 1, studioId: studio, status: "verified",
    source, checkedAt, expiresAt, bindings: [binding] }, studio, now);
  assert.equal(proof?.bindings.has(binding!), true);
  assert.equal(proof?.bindings.has(historicalDisplayBinding(id, row, {
    ...ledger, lastObservedFingerprint: "d".repeat(64),
  }, studio, date)!), false);
  assert.equal(proof?.bindings.has(historicalDisplayBinding(id, { ...row, updatedAt: checkedAt }, ledger, studio, date)!), false);
});

test("address review, new operational failure, cancellation, incomplete signup and wrong studio remain reviews", () => {
  const { row, ledger } = fixture();
  const outcomes = [
    { ...row, steps: { ...row.steps, memo: { status: "review_required" } } },
    { ...row, profileEnrichment: { status: "review_required" } },
    { ...row, lastError: "새 환불 확인 필요" },
    { ...row, cancellation: { status: "pending" } },
    { ...row, steps: { ...row.steps, confirmation: { status: "failed" } } },
    { ...row, steps: { ...row.steps, eformsign: { status: "not_required" } } },
    { ...row, studioId: "different" },
  ];
  for (const v of outcomes) assert.equal(historicalDisplayBinding(id, v, ledger, studio, date), null);
  assert.equal(historicalDisplayBinding(id, row, ledger, studio, row.lessonDate), null);
  assert.equal(historicalDisplayBinding(id, row, { ...ledger, status: "cancelled" }, studio, date), null);
  assert.equal(historicalDisplayBinding(id, row, { ...ledger, registrationIds: [id, id] }, studio, date), null);
});

test("missing, failed, late, future, ambiguous or cross-studio proof never changes the display", () => {
  const valid = { version: 1, studioId: studio, status: "verified", source, checkedAt, expiresAt, bindings: ["a".repeat(64)] };
  for (const value of [
    undefined, { ...valid, studioId: "different" }, { ...valid, status: "unavailable" }, { ...valid, source: "local_test" },
    { ...valid, expiresAt: "2026-12-07T04:14:00.000Z" }, { ...valid, bindings: ["bad"] },
    { ...valid, bindings: ["a".repeat(64), "a".repeat(64)] },
  ]) assert.equal(readHistoricalDisplayProof(value, studio, now), null);
  assert.equal(readHistoricalDisplayProof(valid, studio, Date.parse(expiresAt)), null);
  assert.equal(readHistoricalDisplayProof(valid, studio, Date.parse(checkedAt) - 1), null);
});
