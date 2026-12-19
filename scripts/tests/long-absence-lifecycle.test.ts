import test from "node:test";
import assert from "node:assert/strict";
import { longAbsenceQueuePreflight as preflight, longAbsenceStaleDisposition as disposition, LONG_ABSENCE_STALE_EXPIRED as EXPIRED,
  LONG_ABSENCE_TRANSPORT_REVIEW as REVIEW } from "../../firebase/kangsain-functions/functions/src/alimtalk/longAbsenceLifecycle";

const today = "2026-12-17";
const queued = { sourceDate: "2026-12-14", status: "queued", attempts: 0 };
test("only a known untouched prior-day queued candidate expires", () => {
  assert.equal(disposition(queued, today, false)?.reasonCode, EXPIRED);
  assert.equal(disposition({...queued, status: "processing"}, today, false)?.reasonCode, REVIEW);
  assert.equal(disposition({...queued, attempts: 1}, today, false)?.reasonCode, REVIEW);
  assert.equal(disposition({...queued, attempts: undefined}, today, false)?.reasonCode, REVIEW);
  assert.equal(disposition({...queued, longAbsenceTransportStartedAt: {}}, today, false)?.reasonCode, REVIEW);
  assert.equal(disposition({...queued, longAbsenceReceiptReviewRequired: true}, today, false)?.reasonCode, REVIEW);
  assert.equal(disposition({...queued, sentAt: {}}, today, false)?.reasonCode, REVIEW);
  assert.equal(disposition(queued, today, true)?.reasonCode, REVIEW);
});
test("maintenance cannot act on today, a future date, an invalid key or settled rows", () => {
  for (const sourceDate of [today, "2026-12-18", "yesterday"]) assert.equal(disposition({...queued, sourceDate}, today, false), null);
  for (const status of ["candidate", "reviewed", "skipped", "failed", "sent"])
    assert.equal(disposition({...queued, status}, today, false), null);
});

test("same-day dispatch rejects known attempts and invalid or future eligibility times", () => {
  const now = Date.parse("2026-12-17T03:00:00Z");
  assert.equal(preflight(queued, now), "");
  assert.equal(preflight({...queued, nextEligibleAt: "2026-12-17T03:00:00Z"}, now), "");
  assert.equal(preflight({...queued, nextEligibleAt: "2026-12-17T03:00:01Z"}, now), "not_due");
  assert.equal(preflight({...queued, nextEligibleAt: "invalid"}, now), "not_due");
  assert.equal(preflight({...queued, longAbsenceTransportStartedAt: {}}, now), "attempt_evidence_present");
  assert.equal(preflight({...queued, longAbsenceReceiptReviewRequired: true}, now), "attempt_evidence_present");
  assert.equal(preflight({...queued, status: "reviewed"}, now), "state_changed");
});

import { hasLongAbsenceTransportEvidence, longAbsencePriorCandidateIds, longAbsenceApprovalProfileIssue } from "../../firebase/kangsain-functions/functions/src/alimtalk/longAbsenceLifecycle";

test("approval and transport share a rolling 14-day identity window crossing years", () => {
  const ids = longAbsencePriorCandidateIds("123", "2027-01-02");
  assert.equal(ids.length, 14);
  assert.equal(ids[0], "long_absence_123_2027-01-01");
  assert.equal(ids[13], "long_absence_123_2026-12-19");
  assert.deepEqual(longAbsencePriorCandidateIds("123", "2027-02-30"), []);
  assert.deepEqual(longAbsencePriorCandidateIds("123/456", "2027-01-02"), []);
});

test("approval holds legacy or ambiguous attempts but does not equate an unattempted queue with a send", () => {
  assert.equal(hasLongAbsenceTransportEvidence({ status: "queued", attempts: 0 }), false);
  assert.equal(hasLongAbsenceTransportEvidence({ status: "processing", attempts: 0 }), true);
  assert.equal(hasLongAbsenceTransportEvidence({ status: "reviewed", reasonCode: REVIEW }), true);
  assert.equal(hasLongAbsenceTransportEvidence({ status: "failed", attempts: 1 }), true);
  assert.equal(hasLongAbsenceTransportEvidence({ status: "candidate", sentAt: {} }), true);
});

test("approval holds unknown, future or stale source sync", () => {
  const now = Date.parse("2026-12-19T02:30:00Z");
  assert.equal(longAbsenceApprovalProfileIssue(now - 86_400_000, now), "");
  for (const time of [NaN, 0, now - 86_400_001, now + 1])
    assert.ok(longAbsenceApprovalProfileIssue(time, now));
});
