import { refundNoticePreview } from "../../core/assets/refund-progress.js";

// Offline contract for a future adapter, not a StudioMate API or a sender.
// Every field below is normalized synthetic evidence, never a client assertion.
export function rehearseRefund(input, preview, evidence) {
  const hold = (reason) => ({ stage: "review", reason });
  const draft = refundNoticePreview(input, preview);
  if (!draft || !draft.amount || evidence?.synthetic !== true) return hold("calculation");
  if (evidence.legacyDocuments !== 0 || evidence.smsAttempts !== 0 ||
      evidence.existingJobs !== 0 || evidence.historyComplete !== true) return hold("legacy");
  if (evidence.templateApproved !== true || evidence.independentLink !== true ||
      evidence.nativeSmsCount !== 0 || evidence.recipientVerified !== true) return hold("channel");
  const doc = evidence.document;
  const bound = record => record?.kind === "refund" && record.studioId === "5330" &&
    record.memberId === input.memberId && record.ticketKey === input.ticketKey &&
    record.amount === draft.amount && record.requestedOn === draft.requestedOn &&
    record.calculationHash === preview.calculation.calculationHash &&
    record.termsUnchanged === true && record.id === doc.id;
  if (!bound(doc) || !/^[a-f0-9]{64}$/.test(doc.id) || doc.link !== "https://sign.studiomate.kr/" + doc.id ||
      doc.links !== 1 || doc.expired !== false || doc.cancelled !== false) return hold("document");
  if (evidence.claim === "none" && !evidence.providerMessageId &&
      doc.status === "waiting" && !evidence.signature && !evidence.settlement) {
    return { stage: "preview", body: draft.body, buttons: [{ title: draft.button, href: doc.link }] };
  }
  if (evidence.claim !== "accepted" || !evidence.providerMessageId) return hold("dispatch");
  if (doc.status === "waiting" && !evidence.signature && !evidence.settlement) return { stage: "requested" };
  const signed = evidence.signature;
  if (doc.status !== "signed" || !bound(signed) || signed.status !== "signed" ||
      !Number.isFinite(Date.parse(signed.signedAt))) return hold("signature");
  const paid = evidence.settlement;
  if (!paid) return { stage: "signed" };
  if (!bound(paid) || !paid.receiptId || paid.status !== "settled" ||
      !(Date.parse(paid.settledAt) >= Date.parse(signed.signedAt))) return hold("settlement");
  return { stage: "settled" };
}
