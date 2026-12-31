export const ROUND_CORRECTION_POLICY = "imweb_instructor_round_correction_v1";
export const VERIFIED_MANUAL_ROUND_BASIS = "manual_native_date_with_original_paid_order_v1";
export const ROUND_CORRECTION_SOURCE_MAX_AGE_MS = 45 * 60_000;

const registrationId = /^ilr_[a-f0-9]{24}$/;
const nativeId = /^[1-9]\d{0,15}$/;
const digest = /^[a-f0-9]{64}$/;
const orderId = /^\d{15}$/;

function exactDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// A correction retires only this historical registration's seat, not native tickets or bookings.
export function verifiedInstructorRoundCorrection(row: Record<string, any> | null | undefined) {
  const p = row?.roundCorrection;
  const allocation = p?.attendeeResolutionKey;
  const validAllocation = allocation === undefined ? !row?.externalOrder?.attendeeResolutionKey
    : typeof allocation === "string" && digest.test(allocation)
      && row?.orderAllocation?.resolutionKey === allocation && row?.externalOrder?.attendeeResolutionKey === allocation
      && row?.externalOrder?.quantity === 2 && row?.externalOrder?.paidAmount === 80000
      && row?.externalOrder?.totalPaidAmount === 160000 && row?.ticketPrice === 80000;
  const manual = p?.basis === VERIFIED_MANUAL_ROUND_BASIS;
  const lifecycle = manual ? allocation === undefined && typeof p.approvalDigest === "string" && digest.test(p.approvalDigest)
    && row?.mode === "returning_member" && row.status === "completed" && !row.externalOrderReviewRequired && !row.lastError
    && row.operatorChecks?.paymentConfirmed === true && row.operatorChecks?.seatConfirmed === true
    && row.ticketPrice === 80000 && row.externalOrder?.paidAmount === 80000 && row.evidence?.ticketPaymentAmount === 80000
    : p?.basis === undefined && row?.status === "action_required" && row.externalOrderReviewRequired === true;
  if (!row || !p || p.policy !== ROUND_CORRECTION_POLICY || p.status !== "verified"
    || !lifecycle
    || row.cancellation || row.newMemberSimulation || row.evidence?.newMemberSimulation
    || row.externalEffectStarted || row.intakeOnly || (row.courseKind && row.courseKind !== "standard")
    || row.studioId !== p.studioId || p.studioId !== "5330"
    || typeof p.registrationId !== "string" || !registrationId.test(p.registrationId)
    || row.registrationId !== p.registrationId
    || typeof p.orderNo !== "string" || !orderId.test(p.orderNo)
    || row.source?.type !== "imweb_paid_order" || row.source.sourceId !== p.orderNo
    || typeof p.itemNo !== "string" || !p.itemNo.startsWith(p.orderNo + "-")
    || row.source.itemNo !== p.itemNo || row.externalOrder?.itemNo !== p.itemNo
    || row.externalOrder?.orderNo !== p.orderNo || !validAllocation
    || row.externalOrder.registrationId !== p.registrationId
    || row.lessonDate !== p.fromLessonDate || row.externalOrder.lessonDate !== p.fromLessonDate
    || !exactDate(p.fromLessonDate) || !exactDate(p.toLessonDate) || p.fromLessonDate === p.toLessonDate
    || typeof p.sourceFingerprint !== "string" || !digest.test(p.sourceFingerprint)
    || typeof p.memberId !== "string" || !nativeId.test(p.memberId) || row.evidence?.studiomateMemberId !== p.memberId
    || typeof p.ticketId !== "string" || !nativeId.test(p.ticketId) || row.evidence?.ticketId !== p.ticketId
    || !["member", "ticket", "confirmation"].every(key => row.steps?.[key]?.status === "verified")
    || typeof p.verifiedAt !== "string" || !Number.isFinite(Date.parse(p.verifiedAt))) return null;
  if (new Date(p.verifiedAt).toISOString() !== p.verifiedAt) return null;
  if (p.sourceObservedAt !== undefined && (typeof p.sourceObservedAt !== "string"
    || !Number.isFinite(Date.parse(p.sourceObservedAt)) || new Date(p.sourceObservedAt).toISOString() !== p.sourceObservedAt
    || Date.parse(p.sourceObservedAt) < Date.parse(p.verifiedAt))) return null;
  return p as { policy: typeof ROUND_CORRECTION_POLICY; status: "verified"; studioId: string;
    registrationId: string; orderNo: string; itemNo: string; fromLessonDate: string; toLessonDate: string;
    sourceFingerprint: string; basis?: typeof VERIFIED_MANUAL_ROUND_BASIS; approvalDigest?: string; memberId: string; ticketId: string; attendeeResolutionKey?: string; verifiedAt: string; sourceObservedAt?: string };
}

export function freshInstructorRoundCorrection(row: Record<string, any> | null | undefined, now = Date.now()) {
  const correction = verifiedInstructorRoundCorrection(row);
  if (!correction) return null;
  const observed = correction.sourceObservedAt ?? correction.verifiedAt;
  const at = Date.parse(observed);
  return typeof observed === "string" && Number.isFinite(at) && new Date(at).toISOString() === observed
    && at >= Date.parse(correction.verifiedAt) && at <= now && now - at <= ROUND_CORRECTION_SOURCE_MAX_AGE_MS
    ? correction : null;
}

export function instructorRoundCorrectionSeatClaim(row: Record<string, any>) {
  if (row.roundCorrection?.status === "source_changed") {
    return verifiedInstructorRoundCorrection({ ...row, roundCorrection: { ...row.roundCorrection, status: "verified" } });
  }
  return verifiedInstructorRoundCorrection(row);
}

export function hasInstructorRoundCorrectionClaim(
  rows: Record<string, any>[], scope: { studioId: string; lessonDate: string; memberPhone: string },
  normalizePhone: (value: unknown) => string,
) {
  // An invalidated correction also requires operator review before a new enrollment.
  return rows.length > 100 || rows.some(row => row.roundCorrection?.policy === ROUND_CORRECTION_POLICY
    && row.roundCorrection.toLessonDate === scope.lessonDate && row.studioId === scope.studioId
    && normalizePhone(row.memberPhone) === scope.memberPhone);
}
