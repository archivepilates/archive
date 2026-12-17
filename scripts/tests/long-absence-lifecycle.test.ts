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
