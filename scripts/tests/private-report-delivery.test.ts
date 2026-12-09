import assert from "node:assert/strict";
import test from "node:test";
import { resolvePrivateReportDelivery, readPrivateReportProviderReceipt } from "../../firebase/kangsain-functions/functions/src/privateLessonChart/privateReportDelivery";

const base = { reportReady: true, reportSent: false, excluded: false, stale: false, approvalStatus: "queued", hasSend: false };
test("terminal queue outcome is not hidden by stale approval and only a confirmed internal skip can be requested again", () => {
  const skip = { status: "skipped", reasonCode: "auto_sendability_blocked", lastError: "출산예정 회원 알림톡 제외" };
  const block = resolvePrivateReportDelivery({ ...base, excluded: true, candidate: skip });
  assert.equal(block?.status, "blocked");
  assert.doesNotMatch(block?.reason || "", /출산|임신/);
  assert.equal(resolvePrivateReportDelivery({ ...base, candidate: skip })?.status, "retry_available");
  for (const extras of [{ hasSend: true }, { reportSent: true }, { stale: true }]) {
    assert.equal(resolvePrivateReportDelivery({ ...base, candidate: skip, ...extras })?.status, "unknown");
  }
  assert.equal(resolvePrivateReportDelivery({ ...base, candidate: { ...skip, lastError: "중복 발송 차단" } })?.status, "blocked");
  assert.equal(resolvePrivateReportDelivery({ ...base, candidate: { status: "failed" } })?.status, "failed");
  assert.equal(resolvePrivateReportDelivery({ ...base, candidate: { status: "candidate" } })?.status, "retry_available");
});
test("acceptance and actual provider delivery are distinct; exact recipient, template and final result are required", () => {
  const target = { type: "ATA", messageId: "synthetic", to: "01000000001", kakaoOptions: { templateId: "fixture" },
    status: "COMPLETE", statusCode: "4000", dateProcessed: "2026-12-09T06:00:00Z" };
  const parse = (row: typeof target) => readPrivateReportProviderReceipt({ row }, "synthetic", "01000000001", "fixture");
  const accepted = { ...base, reportSent: true, hasSend: true, providerMessageId: "synthetic" };
  assert.equal(resolvePrivateReportDelivery(accepted)?.status, "submitted");
  for (const patch of [{ to: "01000000002" }, { messageId: "other" }, { kakaoOptions: { templateId: "other" } }, { status: "PENDING" }, { type: "SMS" }]) {
    assert.equal(parse({ ...target, ...patch }), undefined);
  }
  assert.equal(resolvePrivateReportDelivery({ ...accepted, receipt: parse(target) })?.status, "delivered");
  assert.equal(resolvePrivateReportDelivery({ ...accepted, receipt: parse({ ...target, statusCode: "3024" }) })?.status, "failed");
});
