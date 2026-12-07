import { createHash } from "node:crypto";

const JOINT_HOLD = "다인 주문 변경·환불·취소 또는 수강자 연결 불일치: 공동 처리 보류";
export const MAX_HISTORICAL_DISPLAY_PROOF_AGE_MS = 12 * 60_000;
export const HISTORICAL_DISPLAY_PROOF_SOURCE = "imweb_order_native_attendance_solapi_delivery_v1";
const ROW_ID = /^ilr_[a-f0-9]{24}$/;
const ORDER_ID = /^\d{15}$/;
const DIGEST = /^[a-f0-9]{64}$/;
type Source = Record<string, any>;

function timestampMs(value: unknown): number {
  if (typeof value === "string") return Date.parse(value);
  if (value && typeof (value as { toMillis?: unknown }).toMillis === "function") {
    return (value as { toMillis(): number }).toMillis();
  }
  return NaN;
}

export function historicalDisplayOrderNumber(id: string, row: Source, studioId: string): string | null {
  const state = row.steps;
  const order = row.externalOrder;
  const mode = row.mode;
  if (!ROW_ID.test(id) || row.registrationId !== id || row.studioId !== studioId
    || row.status !== "action_required" || row.lastError !== JOINT_HOLD || row.courseKind === "team"
    || row.externalOrderReviewRequired !== true || row.operatorChecks?.paymentConfirmed !== false
    || row.cancellation || row.externalEffectStarted || row.effectStartedAt
    || row.source?.type !== "imweb_paid_order" || !ORDER_ID.test(order?.orderNo || "")
    || row.source?.sourceId !== order.orderNo || !DIGEST.test(order.attendeeResolutionKey || "")
    || !["returning_member", "new_member"].includes(mode) || state?.member?.status !== "verified"
    || state?.ticket?.status !== "verified" || state?.confirmation?.status !== "verified"
    || !["verified", "not_required"].includes(state?.bookings?.status)
    || (mode === "new_member" && (state?.eformsign?.status !== "verified" || state?.memo?.status !== "verified"))
    || (mode === "returning_member" && (state?.eformsign?.status !== "not_required" || state?.memo?.status !== "not_required"))
    || ["review_required", "retry", "failed", "unknown"].includes(row.profileEnrichment?.status)
    || !/^[1-9]\d*$/.test(String(row.evidence?.studiomateMemberId || ""))
    || !row.evidence?.confirmationCandidateId || !row.evidence?.confirmationSolapiMessageId) return null;
  return order.orderNo;
}

export function historicalDisplayBinding(
  id: string, row: Source, ledger: Source, studioId: string, today: string,
): string | null {
  const orderNo = historicalDisplayOrderNumber(id, row, studioId);
  if (!orderNo) return null;
  const order = row.externalOrder;
  const resolution = ledger.attendeeResolution;
  const registrationTime = timestampMs(row.updatedAt);
  const ledgerTime = timestampMs(ledger.updatedAt);
  const attendees = resolution?.attendees;
  if (ledger.orderNo !== orderNo || ledger.status !== "review_required" || ledger.reason !== JOINT_HOLD
    || !DIGEST.test(ledger.lastObservedFingerprint || "") || !DIGEST.test(ledger.fingerprint || "")
    || resolution?.status !== "blocked" || resolution?.version !== 1 || resolution?.policy !== "imweb_instructor_attendees_v1"
    || resolution.studioId !== studioId || resolution.orderNo !== orderNo
    || resolution.resolutionKey !== order.attendeeResolutionKey || resolution.sourceFingerprint !== ledger.fingerprint
    || ledger.itemNo !== resolution.itemNo || order.itemNo !== resolution.itemNo
    || ledger.paymentAmount !== resolution.totalPaidAmount || resolution.lessonDate !== row.lessonDate
    || !/^\d{4}-\d{2}-\d{2}$/.test(row.lessonDate || "") || row.lessonDate >= today
    || !Array.isArray(ledger.registrationIds) || !Array.isArray(attendees)
    || attendees.length < 2 || attendees.length > 10 || attendees.length !== ledger.registrationIds.length
    || new Set(ledger.registrationIds).size !== attendees.length
    || new Set(attendees.map(person => person?.registrationId)).size !== attendees.length
    || attendees.some(person => !ROW_ID.test(person?.registrationId || "") || !ledger.registrationIds.includes(person.registrationId))
    || !attendees.some(person => person.registrationId === id)
    || !Number.isFinite(registrationTime) || !Number.isFinite(ledgerTime)) return null;

  // The proof applies only to this registration revision and recorded order revision.
  return createHash("sha256").update(JSON.stringify([
    studioId, id, orderNo, row.lessonDate, resolution.resolutionKey, ledger.lastObservedFingerprint,
    registrationTime, ledgerTime, row.evidence.studiomateMemberId, row.evidence.ticketId || "",
    row.evidence.confirmationCandidateId, row.evidence.confirmationSolapiMessageId,
  ])).digest("hex");
}

export function readHistoricalDisplayProof(
  value: Source | undefined, studioId: string, nowMs: number,
): { validUntil: number; bindings: Set<string> } | null {
  const checkedAt = timestampMs(value?.checkedAt);
  const expiresAt = timestampMs(value?.expiresAt);
  if (value?.version !== 1 || value.studioId !== studioId || value.status !== "verified"
    || value.source !== HISTORICAL_DISPLAY_PROOF_SOURCE
    || !Number.isFinite(checkedAt) || !Number.isFinite(expiresAt) || !Number.isFinite(nowMs)
    || nowMs < checkedAt || nowMs >= expiresAt || expiresAt - checkedAt > MAX_HISTORICAL_DISPLAY_PROOF_AGE_MS
    || !Array.isArray(value.completionBindings) || !value.completionBindings.length || value.completionBindings.length > 40
    || !value.completionBindings.every(digest => typeof digest === "string" && DIGEST.test(digest))
    || new Set(value.completionBindings).size !== value.completionBindings.length
    || !Array.isArray(value.bindings) || !value.bindings.length || value.bindings.length > value.completionBindings.length
    || !value.bindings.every(digest => typeof digest === "string" && value.completionBindings.includes(digest))
    || new Set(value.bindings).size !== value.bindings.length) return null;
  return { validUntil: expiresAt, bindings: new Set(value.bindings) };
}
