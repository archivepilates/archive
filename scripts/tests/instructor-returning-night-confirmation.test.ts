import assert from "node:assert/strict";
import test from "node:test";
import { db } from "../../firebase/kangsain-functions/functions/src/config/firebase";
import { ALIMTALK_TEMPLATES } from "../../firebase/kangsain-functions/functions/src/alimtalk/templates";
import { instructorLessonConfirmationCandidateId } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonConfirmation";
import { RETURNING_CONFIRMATION_POLICY, canCheckReturningTicket, returningConfirmationSourceMatches,
  returningTicketJobMatches } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/returningInstructorConfirmationPolicy";
import { claimReturningConfirmationTransport, isFirstReturningConfirmation } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/returningInstructorConfirmationTransport";
import { isMemberDispatchDeferred } from "../../firebase/kangsain-functions/functions/src/memberSignup/memberDispatchWindow";
import type { AlimtalkCandidateDoc } from "../../firebase/kangsain-functions/functions/src/types/models";

const now = Date.parse("2026-12-11T14:15:00Z");
const registrationId = "ilr_" + "a".repeat(24);
const phone = "01099998888";
const lessonDate = "2027-01-10";
const managementNumber = "example";
const orderNo = "202612111000001";
const itemNo = orderNo + "-1";
const fingerprint = "a".repeat(64);
const candidateId = instructorLessonConfirmationCandidateId({ phone, lessonDate, managementNumber });
const candidate = {
  candidateId, sourceActionKey: candidateId, studioId: "5330", memberId: "123", memberPhone: phone,
  memberName: "Test", type: "instructor_lesson_confirmation", status: "processing", attempts: 0, maxAttempts: 1,
  queuedBy: "auto", reviewedByUid: "system:instructor-lesson-ticket-issued",
  templateCode: ALIMTALK_TEMPLATES.instructor_lesson_confirmation.code, queueLeaseId: "lease-a",
  payload: { registrationId, firstConfirmationPolicy: RETURNING_CONFIRMATION_POLICY, queueSource: "ticket_verified_trigger",
    lessonDate, managementNumber, ticketId: "456", memberName: "Test" },
} as AlimtalkCandidateDoc & { queueLeaseId: string };
const externalOrder = { orderNo, itemNo, status: "ready", productNo: 1, registrationId,
  memberName: "Test", memberPhone: phone, lessonDate, paidAmount: 80000, paymentCompleteTime: "2026-12-11T13:55:00Z" };
const registration = {
  registrationId, externalOrder, studioId: "5330", memberName: "Test", memberPhone: phone, lessonDate,
  mode: "returning_member", status: "confirmation_pending", ticketName: "강사레슨 (2T)", ticketPrice: 80000, paymentMethod: "card",
  operatorChecks: { paymentConfirmed: true, seatConfirmed: true }, source: { type: "imweb_paid_order",
    sourceId: orderNo, itemNo, siteCode: "S20260516852c71a014d08" },
  steps: { member: { status: "verified" }, ticket: { status: "verified" },
    eformsign: { status: "not_required" }, memo: { status: "not_required" } },
  evidence: { studiomateMemberId: "123", ticketId: "456", confirmationCandidateId: candidateId, memberCreatedByRegistration: false,
    ticketPaymentAmount: 80000, returningFirstConfirmation: {
      policy: RETURNING_CONFIRMATION_POLICY, orderNo, itemNo, memberId: "123", ticketId: "456", lessonDate,
      fingerprint, paidAmount: 80000, checkedAt: "2026-12-11T14:10:00Z",
    } },
};
const ledger = { registrationId, orderNo, itemNo, paymentAmount: 80000, status: "queued", fingerprint };

test("only an untouched, recent, paid single order can enter overnight member preflight", () => {
  const job = { ...registration, currentStep: "member", mode: "unresolved" };
  assert.equal(canCheckReturningTicket(job, now), true);
  for (const patch of [{ mode: "new_member" }, { memberCreatedByRegistration: true }, { newMemberSimulation: true },
    { externalEffectStarted: true }, { effectStartedAt: "unknown" }, { currentStep: "bookings" }, { ticketIssueReceipt: {} },
    { externalOrder: { ...externalOrder, attendeeResolutionKey: "group" } }, { bookingAutomation: "same_group_pair_v1" },
    { externalOrder: { ...externalOrder, paymentCompleteTime: "2026-12-09T14:00:00Z" } }]) {
    assert.equal(canCheckReturningTicket({ ...job, ...patch }, now), false);
  }
  assert.equal(returningTicketJobMatches(job, registration), true);
  assert.equal(returningTicketJobMatches(job, { ...registration, memberPhone: "01099997777" }), false);
});

test("confirmation source fails closed for a changed order, ticket, role, or nonfresh proof", () => {
  assert.equal(returningConfirmationSourceMatches(registration, ledger, now, true), true);
  assert.equal(returningConfirmationSourceMatches(registration, { ...ledger, fingerprint: "b".repeat(64) }, now, true), false);
  assert.equal(returningConfirmationSourceMatches({ ...registration, cancellation: { status: "requested" } }, ledger, now, true), false);
  assert.equal(returningConfirmationSourceMatches({ ...registration, mode: "new_member" }, ledger, now, true), false);
  assert.equal(returningConfirmationSourceMatches({ ...registration, evidence: { ...registration.evidence, ticketId: "457" } }, ledger, now, true), false);
  assert.equal(returningConfirmationSourceMatches(registration, ledger, now + 26 * 60_000, true), false);
  assert.equal(isFirstReturningConfirmation(candidate), true);
  assert.equal(isFirstReturningConfirmation({ ...candidate, attempts: 1 }), false);
  assert.equal(isFirstReturningConfirmation({ ...candidate, payload: { ...candidate.payload, queueSource: "core_recovery" } }), false);
  assert.equal(isFirstReturningConfirmation({ ...candidate, type: "instructor_lesson_material" }), false);
});

test("23:00 boundary, unauthorized entry, and concurrent claim: an unknown POST is never replayed at 09:00", async t => {
  let clock = Date.parse("2026-12-11T14:00:00Z");
  t.mock.method(Date, "now", () => clock);
  const store = new Map<string, any>([
    [`instructorLessonRegistrations/${registrationId}`, structuredClone(registration)],
    [`imwebInstructorLessonOrders/imweb_${orderNo}`, ledger],
    [`alimtalkCandidates/${candidateId}`, candidate],
    [`studiomateInstructorLessonJobs/${registrationId}`, { status: "done", currentStep: "complete", mode: "returning_member",
      studiomateMemberId: "123", ticketId: "456", externalOrder, ticketIssueReceipt: { ticketId: "456", orderNo } }],
  ]);
  store.get(`instructorLessonRegistrations/${registrationId}`).evidence.returningFirstConfirmation.checkedAt =
    "2026-12-11T14:00:00Z";
  let last = Promise.resolve();
  t.mock.method(db, "runTransaction", (fn: (tx: any) => Promise<void>) => {
    const next = last.then(() => fn({
      get: async (ref: { path: string }) => ({ exists: store.has(ref.path), data: () => store.get(ref.path) }),
      create: (ref: { path: string }, doc: any) => {
        assert.equal(store.has(ref.path), false);
        store.set(ref.path, doc);
      },
    }));
    last = next.catch(() => {});
    return next;
  });
  await assert.rejects(claimReturningConfirmationTransport(candidate, false), isMemberDispatchDeferred);
  await assert.rejects(claimReturningConfirmationTransport({ ...candidate, queueLeaseId: "other" }, true), /선점 확인필요/);
  const attempts = await Promise.allSettled([
    claimReturningConfirmationTransport(candidate, true), claimReturningConfirmationTransport(candidate, true),
  ]);
  assert.equal(attempts.filter(outcome => outcome.status === "fulfilled").length, 1);
  assert.equal(store.has(`instructorLessonConfirmationTransports/${registrationId}`), true);
  // No provider receipt, as when the network drops after the POST. The next worker still cannot claim.
  assert.equal(store.has(`alimtalkSends/${candidateId}`), false);
  clock = Date.parse("2026-12-12T00:00:00Z");
  await assert.rejects(claimReturningConfirmationTransport(candidate, true), /선점 확인필요/);
  const changedSchedule = "updated";
  const newID = instructorLessonConfirmationCandidateId({ phone, lessonDate, managementNumber: changedSchedule });
  const changedCandidate = { ...candidate, candidateId: newID, sourceActionKey: newID,
    payload: { ...candidate.payload, managementNumber: changedSchedule } };
  store.set(`alimtalkCandidates/${newID}`, changedCandidate);
  store.get(`instructorLessonRegistrations/${registrationId}`).evidence.confirmationCandidateId = newID;
  await assert.rejects(claimReturningConfirmationTransport(changedCandidate, true), /선점 확인필요/);
});
