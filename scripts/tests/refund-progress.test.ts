import test from "node:test";
import assert from "node:assert/strict";
import { calculateRefund } from "../../firebase/kangsain-functions/functions/src/refund/refundPolicy";
import { refundNoticePreview, refundProgress } from "../../core/assets/refund-progress.js";
import { rehearseRefund } from "../lib/refund-signature-rehearsal.mjs";

const input = { memberId: "qa", ticketKey: "qa1", requestedAt: "2026-12-14T00:00:00+09:00" };
const calculation = calculateRefund({
  memberName: "가상회원", ticketName: "합성 수강권", ticketKind: "count", paidAmount: 200000,
  totalCount: 10, remainingCount: 8, normalUnitAmount: 25000,
});
const preview = { ok: true, member: { memberId: "qa" }, ticket: { ticketKey: "qa1" }, calculation };
const binding = { id: "a".repeat(64), kind: "refund", studioId: "5330", memberId: "qa", ticketKey: "qa1",
  amount: 130000, requestedOn: "2026-12-14", calculationHash: calculation.calculationHash, termsUnchanged: true };
const doc = { ...binding, link: "https://sign.studiomate.kr/" + binding.id, links: 1,
  expired: false, cancelled: false, status: "waiting" };
const mock = { synthetic: true, document: doc, legacyDocuments: 0, smsAttempts: 0, existingJobs: 0,
  historyComplete: true, templateApproved: true, independentLink: true, nativeSmsCount: 0,
  recipientVerified: true, claim: "none" };
const sent = { ...mock, claim: "accepted", providerMessageId: "qa-only" };
const signature = { ...binding, status: "signed", signedAt: "2026-12-14T10:00:00+09:00" };
const signed = { ...sent, document: { ...doc, status: "signed" }, signature };
const settlement = { ...binding, status: "settled", receiptId: "qa", settledAt: "2026-12-14T11:00:00+09:00" };
const run = (evidence: object) => rehearseRefund(input, preview, evidence);

test("native mock: one link, dispatch then signature then independent payment proof", () => {
  assert.deepEqual(run(mock), { stage: "preview", body: calculation.message,
    buttons: [{ title: "환불 내역 확인·서명", href: doc.link }] });
  assert.deepEqual(run(sent), { stage: "requested" });
  assert.deepEqual(run(signed), { stage: "signed" });
  assert.deepEqual(run({ ...signed, settlement }), { stage: "settled" });
});

test("native mock: missing history, previous attempts or an unknown result cannot produce a second link", () => {
  for (const patch of [{ synthetic: false }, { legacyDocuments: 1 }, { smsAttempts: 1 }, { existingJobs: 1 },
    { historyComplete: false }, { nativeSmsCount: 1 }, { independentLink: false }, { recipientVerified: false },
    { templateApproved: false }, { templateApproved: "pending" }, { providerMessageId: "previous" },
    { claim: "inflight" }, { claim: "unknown" }, { claim: "accepted" }]) {
    assert.equal(run({ ...mock, ...patch }).stage, "review");
  }
});

test("native mock: wrong member, ticket, contract, terms or amount and unsafe links fail closed", () => {
  for (const patch of [{ memberId: "qa2" }, { studioId: "other" }, { ticketKey: "qa2" }, { kind: "join" },
    { amount: 1 }, { calculationHash: "other" }, { requestedOn: "2026-12-13" }, { termsUnchanged: false },
    { links: 2 }, { expired: true }, { cancelled: true }, { link: doc.link + "?x" }, { link: "https://example.invalid/" + doc.id },
    { link: "https://sign.studiomate.kr/" + "b".repeat(64) }]) {
    assert.equal(run({ ...mock, document: { ...doc, ...patch } }).stage, "review");
  }
  for (const bad of [null, { ...signature, id: "unrelated" }, { ...signature, memberId: "other" }, { ...signature, status: "waiting" }]) {
    assert.equal(run({ ...signed, signature: bad }).stage, "review");
  }
  assert.equal(run({ ...sent, settlement }).stage, "review");
  assert.equal(run({ ...signed, settlement: { ...settlement, amount: 1 } }).stage, "review");
});

test("reuse server message including period calculation and KST request day, reject stale preview", () => {
  const period = calculateRefund({ memberName: "합성", ticketName: "합성 기간권", ticketKind: "period",
    paidAmount: 300000, totalCount: null, remainingCount: null, totalContractWeeks: 10, remainingWeeks: 6 });
  const draft = refundNoticePreview(input, { ...preview, calculation: period });
  assert.equal(draft.body, period.message);
  assert.equal(draft.amount, period.refundAmount);
  assert.equal(draft.requestedOn, "2026-12-14");
  for (const change of [{ memberId: "another" }, { ticketKey: "another" }, { requestedAt: "2026-02-30T00:00:00+09:00" }])
    assert.equal(refundNoticePreview({ ...input, ...change }, preview), null);
  assert.equal(refundNoticePreview(input, { ...preview, calculation: {} }), null);
});

test("case dispatch evidence cannot prove receipt, member signature or payment", () => {
  const sms = { status: "sent", provider: "solapi", providerMessageId: "qa", sentAt: signature.signedAt,
    deliveryStatus: "not_verified", calculationHash: binding.calculationHash };
  const row = { calculation, calculationHash: binding.calculationHash, smsNotice: sms, status: "agreement_sent",
    agreementSentAt: signature.signedAt, eformsignDocumentId: "qa", completedAt: signature.signedAt };
  const stages = (patch = {}) => refundProgress({ ...row, ...patch }, Date.parse).map(([, v]) => v);
  assert.deepEqual(stages(), ["예상액 산정", "SOLAPI 접수", "요청 발송 기록", "이폼싸인 확인 필요", "결제 내역 확인 필요"]);
  for (const patch of [{ eformsignDocumentId: "" }, { status: "send_review_required" }, { status: "agreement_queued" },
    { status: "refunded" }, { status: "signed" }]) assert.equal(stages(patch)[2], "원본 확인 필요");
  for (const patch of [{ calculationHash: "old" }, { providerMessageId: "" }, { status: "unknown" }])
    assert.equal(stages({ smsNotice: { ...sms, ...patch } })[1], "원본 확인 필요");
  assert.equal(stages({ calculationHash: "old" })[0], "원본 확인 필요");
});

test("independent recipient readback binds the specific agreement, never the actual refund", () => {
  const time = "2022-01-02T12:00:00Z";
  const proof = { source: "eformsign_recipient_readback_v1", caseId: "case-a", documentId: "doc-a",
    templateId: "form-a", calculationHash: calculation.calculationHash, signedAt: time, completedAt: time, verifiedAt: time };
  const stages = (patch = {}, extra = {}) => refundProgress({ id: proof.caseId, caseId: proof.caseId,
    calculation, calculationHash: proof.calculationHash, status: "agreement_sent", agreementSentAt: time,
    eformsignDocumentId: proof.documentId, eformsignTemplateId: proof.templateId,
    agreementCompletion: { ...proof, ...patch }, ...extra }, Date.parse).slice(3).map(([, v]) => v);
  assert.deepEqual(stages(), ["이폼싸인 서명 확인", "결제 내역 확인 필요"]);
  for (const key of Object.keys(proof)) assert.equal(stages({ [key]: "invalid" })[0], "이폼싸인 확인 필요");
  for (const extra of [{ id: "other" }, { status: "failed" }, { agreementSentAt: "2022-01-03" }])
    assert.equal(stages({}, extra)[0], "이폼싸인 확인 필요");
  assert.equal(stages({ signedAt: "2022-01-03" })[0], "이폼싸인 확인 필요");
});
