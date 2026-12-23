import type { Firestore, DocumentData } from "firebase-admin/firestore";
import type { ProviderMessageEvidence } from "./providerLedgerAudit";

export type ReceiptOutcome = "accepted" | "delivered" | "failed" | "unknown";
export type CoreMatch = "core" | "core_legacy" | "conflict" | null;

export function receiptOutcome({ status, statusCode, replaced }: ProviderMessageEvidence): ReceiptOutcome {
  // A successful fallback is not proof of delivery on the original Kakao channel.
  if (replaced) return "unknown";
  const state = status.toUpperCase();
  if (state === "COMPLETE" && statusCode === "4000") return "delivered";
  if (state === "FAILED" && statusCode !== "4000" && /^\d{4}$/.test(statusCode)) return "failed";
  if (["PENDING", "SENDING"].includes(state) && /^[23]\d{3}$/.test(statusCode)) return "accepted";
  return "unknown";
}

const token = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const millis = (value: unknown): number =>
  value instanceof Date ? value.getTime() : ((value as { toMillis?: () => number })?.toMillis?.() ?? NaN);

// Provider facts are not dispatch authority. A receipt cannot vouch for itself:
// recheck the original sender ledger or the exact, independently claimed manual action.
export async function reconcileReceipt(
  db: Firestore,
  message: ProviderMessageEvidence,
  source: CoreMatch,
  write: boolean,
): Promise<"matched" | "missing" | "conflict"> {
  const { messageId, groupId, templateId, pfId, createdAt, sentAt, reportedAt, status, statusCode } = message;
  const outcome = receiptOutcome(message);
  if (
    !token(messageId) ||
    !token(templateId) ||
    !token(groupId) ||
    !createdAt ||
    source === "conflict" ||
    outcome === "unknown" ||
    message.replaced ||
    (sentAt && sentAt < createdAt) ||
    (reportedAt && reportedAt < createdAt)
  )
    return "conflict";
  const ref = db.doc("alimtalkProviderReceipts/" + messageId);
  return db.runTransaction(async (tx) => {
    const prior: DocumentData | undefined = (await tx.get(ref)).data();
    if (
      prior &&
      (prior.version !== 1 ||
        prior.messageId !== messageId ||
        prior.templateId !== templateId ||
        prior.groupId !== groupId ||
        prior.pfId !== pfId ||
        (prior.createdAt && prior.createdAt !== createdAt))
    )
      return "conflict";
    if (prior?.route === "manual_readback") {
      // A separately authorized correction is one terminal document, not a fabricated
      // historical dispatch claim. Recheck the whole provider tuple on every audit.
      if (source || outcome !== "delivered" || !sentAt || !reportedAt || !token(pfId) ||
          !message.smsDisabled || !/^[a-f0-9]{64}$/.test(prior.manualKey) ||
          !/^[a-f0-9]{64}$/.test(prior.reviewDigest) || !(millis(prior.reconciledAt) >= Date.parse(reportedAt)) ||
          prior.outcome !== "delivered") return "conflict";
    } else if (prior?.route === "manual") {
      if (
        source ||
        !/^[a-f0-9]{64}$/.test(prior.manualKey) ||
        !token(pfId) ||
        !message.smsDisabled ||
        (outcome === "delivered" && (!sentAt || !reportedAt))
      )
        return "conflict";
      const proof = (await tx.get(db.doc("alimtalkManualReceiptKeys/" + prior.manualKey))).data();
      if (
        !proof ||
        proof.version !== 1 ||
        proof.state !== "accepted" ||
        proof.messageId !== messageId ||
        proof.groupId !== groupId ||
        proof.pfId !== pfId ||
        proof.templateId !== templateId ||
        !(
          millis(proof.claimedAt) <= Date.parse(createdAt) + 60_000 &&
          Date.parse(createdAt) <= millis(prior.acceptedAt) + 60_000 &&
          millis(proof.claimedAt) <= millis(prior.acceptedAt) &&
          millis(prior.acceptedAt) - millis(proof.claimedAt) <= 5 * 60_000
        )
      )
        return "conflict";
    } else if (!source) {
      return "missing";
    } else if (prior && prior.route !== source) {
      return "conflict";
    }
    const fields = {
      version: 1,
      route: source ?? prior?.route,
      messageId,
      groupId,
      templateId,
      pfId: pfId ?? "",
      createdAt,
      sentAt: sentAt ?? null,
      reportedAt: reportedAt ?? null,
      status,
      statusCode,
      outcome,
    };
    if (prior && Object.entries(fields).every(([key, value]) => prior[key] === value)) return "matched";
    // Never roll a terminal outcome back, or quietly replace a different final receipt.
    if (prior && prior.outcome !== "accepted") return "conflict";
    if (write) {
      if (prior) tx.update(ref, fields);
      else tx.create(ref, fields);
    }
    return "matched";
  });
}
