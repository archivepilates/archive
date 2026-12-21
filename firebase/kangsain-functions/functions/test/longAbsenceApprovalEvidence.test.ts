import assert from "node:assert/strict";
import { test } from "node:test";
import { LONG_ABSENCE_APPROVAL_MAX_AGE_MS, longAbsenceApprovalEvidenceKey, verifiedLongAbsenceApprovalEvidence } from "../src/alimtalk/longAbsenceApprovalEvidence";

const target = { studioId: "5330", memberId: "1234", memberName: "테스트", memberPhone: "01000000000",
  candidateId: "long_absence_1234_2026-12-21", sourceDate: "2026-12-21", templateCode: "mock",
  payload: { lastAttendanceDate: "2026-12-09" } };
const now = Date.parse("2026-12-21T02:30:00Z");
const receipt = { version: 1, status: "clear", observedAt: new Date(now - 1000).toISOString(),
  binding: longAbsenceApprovalEvidenceKey(target) };

test("only fresh exact clear observation can enter approval", () => {
  assert.equal(verifiedLongAbsenceApprovalEvidence(target, receipt, now), true);
  for (const status of ["holding", "unverified", null]) assert.equal(verifiedLongAbsenceApprovalEvidence(target, { ...receipt, status }, now), false);
  assert.equal(verifiedLongAbsenceApprovalEvidence(target, null, now), false);
  for (const observedAt of ["invalid", new Date(now + 1).toISOString(), new Date(now - LONG_ABSENCE_APPROVAL_MAX_AGE_MS - 1).toISOString()]) {
    assert.equal(verifiedLongAbsenceApprovalEvidence(target, { ...receipt, observedAt }, now), false);
  }
  const wrongDay = Date.parse("2026-12-20T14:59:00Z");
  assert.equal(verifiedLongAbsenceApprovalEvidence(target, { ...receipt, observedAt: new Date(wrongDay).toISOString() }, wrongDay + 120_000), false);
});

test("member, template, and attendance changes invalidate observation", () => {
  for (const patch of [{ memberId: "4321" }, { memberName: "다른회원" }, { memberPhone: "01000000001" },
    { studioId: "9999" }, { candidateId: "other" }, { templateCode: "other" },
    { payload: { lastAttendanceDate: "2026-12-10" } }]) {
    assert.equal(verifiedLongAbsenceApprovalEvidence({ ...target, ...patch }, receipt, now), false);
  }
});
