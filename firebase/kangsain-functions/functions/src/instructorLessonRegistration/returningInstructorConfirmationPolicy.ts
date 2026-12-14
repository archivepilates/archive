export const SAME_BUYER_ROUNDS_POLICY = "imweb_instructor_same_buyer_rounds_v2";
export const RETURNING_CONFIRMATION_POLICY = "verified_returning_instructor_first_confirmation_v1";
export const NEW_CONFIRMATION_POLICY = "verified_new_instructor_first_confirmation_v1";
const PROOF_MAX_AGE_MS = 25 * 60_000;
const ORDER_MAX_AGE_MS = 24 * 60 * 60_000;
const studioId = "5330";
const siteCode = "S20260516852c71a014d08";
const ticketName = "강사레슨 (2T)";

type Row = Record<string, any>;

function matchesInstructorOrderLine(job: Row): boolean {
  const order = job.externalOrder;
  return Boolean(order && !job.bookingAutomation && !job.operatorOrderAllocation
    && !job.externalOrderReviewRequired && !job.cancellation && !job.waitlistOnly && !job.intakeOnly
    && order.status === "ready" && job.studioId === studioId && job.ticketName === ticketName && job.paymentMethod === "card"
    && /^ilr_[a-f0-9]{24}$/.test(job.registrationId || "") && job.registrationId === order.registrationId
    && /^\d{15}$/.test(order.orderNo || "") && String(order.itemNo || "").startsWith(order.orderNo + "-")
    && order.productNo === 1 && /^\d{4}-\d{2}-\d{2}$/.test(job.lessonDate || "") && job.lessonDate === order.lessonDate
    && /^010\d{8}$/.test(job.memberPhone || "") && job.memberPhone === order.memberPhone
    && Boolean(job.memberName) && job.memberName === order.memberName
    && Number.isSafeInteger(order.paidAmount) && order.paidAmount > 0 && job.ticketPrice === order.paidAmount);
}

function recentPaidAt(value: unknown, now: number): boolean {
  const paidAt = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(paidAt) && paidAt <= now && now - paidAt <= ORDER_MAX_AGE_MS;
}

export function recentSingleInstructorOrder(job: Row, now = Date.now()): boolean {
  const order = job.externalOrder;
  return matchesInstructorOrderLine(job) && !job.orderAllocation && !order.attendeeResolutionKey && !(order.quantity > 1)
    && (!order.totalPaidAmount || order.totalPaidAmount === order.paidAmount) && recentPaidAt(order.paymentCompleteTime, now);
}

// This shape only admits a read-only check. The approved manifest and independently
// re-read payment timestamp are required before any write outside the queue.
export function sameBuyerRoundCandidate(job: Row): boolean {
  const order = job.externalOrder;
  return matchesInstructorOrderLine(job) && /^[a-f0-9]{64}$/.test(order.attendeeResolutionKey || "")
    && /^\d{15}-\d+$/.test(order.itemNo)
    && Number.isSafeInteger(order.quantity) && order.quantity >= 2 && order.quantity <= 10
    && Number.isSafeInteger(order.totalPaidAmount) && order.totalPaidAmount > order.paidAmount
    && (!job.orderAllocation || job.orderAllocation.resolutionKey === order.attendeeResolutionKey);
}

export function recentSameBuyerRound(job: Row, now: number, paidAt: unknown): boolean {
  return sameBuyerRoundCandidate(job) && recentPaidAt(paidAt, now);
}

export function exactSingleOrderLedger(registration: Row, ledger: Row | undefined, order: Row, signupInProgress = false): boolean {
  return exactRegistrationSource(registration, order, signupInProgress)
    && ledger?.status === "queued" && !ledger.attendeeResolution
    && (ledger.registrationIds == null || (Array.isArray(ledger.registrationIds)
      && ledger.registrationIds.length === 1 && ledger.registrationIds[0] === registration.registrationId))
    && ledger.registrationId === registration.registrationId && ledger.orderNo === order.orderNo
    && ledger.itemNo === order.itemNo && ledger.paymentAmount === order.paidAmount && /^[a-f0-9]{64}$/.test(ledger.fingerprint);
}

function exactRegistrationSource(registration: Row, order: Row, signupInProgress: boolean): boolean {
  return registration.source?.type === "imweb_paid_order" && registration.source.siteCode === siteCode
    && registration.source.sourceId === order.orderNo && registration.source.itemNo === order.itemNo
    && registration.operatorChecks?.paymentConfirmed === true && registration.operatorChecks?.seatConfirmed === true
    && !registration.roundCorrection && !registration.nativeRosterReconciliation
    && (!registration.evidence?.eformsignDocumentId || signupInProgress)
    && (["queued", "processing", "confirmation_pending", "completed"].includes(registration.status)
      || (registration.mode === "new_member" && registration.status === "waiting_signature")
      || (signupInProgress && registration.status === "memo_pending"));
}

export function exactSameBuyerRoundLedger(registration: Row, ledger: Row | undefined, order: Row, signupInProgress = false): boolean {
  const manifest = ledger?.attendeeResolution;
  return sameBuyerRoundCandidate(registration) && exactRegistrationSource(registration, order, signupInProgress)
    && registration.externalOrder.attendeeResolutionKey === order.attendeeResolutionKey
    && ledger?.status === "queued" && ledger.orderNo === order.orderNo && manifest?.orderNo === order.orderNo
    && manifest?.version === 2 && manifest.policy === SAME_BUYER_ROUNDS_POLICY && manifest.status === "approved"
    && manifest.studioId === studioId && manifest.resolutionKey === order.attendeeResolutionKey
    && manifest.sourceFingerprint === ledger.fingerprint && /^[a-f0-9]{64}$/.test(ledger.fingerprint)
    && ledger.paymentAmount === order.totalPaidAmount && manifest.totalPaidAmount === order.totalPaidAmount
    && Array.isArray(manifest.attendees) && manifest.attendees.length === order.quantity
    && manifest.attendees.every((a: Row) => a && Number.isSafeInteger(a.paidAmount) && a.paidAmount > 0)
    && manifest.attendees.reduce((sum: number, a: Row) => sum + a.paidAmount, 0) === order.totalPaidAmount
    && manifest.attendees.some((a: Row) => a.registrationId === registration.registrationId
      && a.memberName === registration.memberName && a.memberPhone === registration.memberPhone
      && a.itemNo === order.itemNo && a.lessonDate === registration.lessonDate && a.paidAmount === order.paidAmount);
}

export function canCheckReturningTicket(job: Row, now = Date.now()): boolean {
  return (recentSingleInstructorOrder(job, now) || sameBuyerRoundCandidate(job)) && !job.memberCreatedByRegistration && !job.newMemberSimulation
    && ["member", "ticket"].includes(job.currentStep) && ["unresolved", "returning_member"].includes(job.mode || "unresolved")
    && !job.ticketId && !job.ticketIssueReceipt && !job.externalEffectStarted && !job.effectStartedAt;
}

export function returningTicketJobMatches(job: Row, registration: Row): boolean {
  return ["registrationId", "studioId", "memberName", "memberPhone", "lessonDate", "ticketPrice"]
    .every(key => job[key] === registration[key])
    && job.externalOrder?.orderNo === registration.externalOrder?.orderNo
    && job.externalOrder?.itemNo === registration.externalOrder?.itemNo
    && job.externalOrder?.attendeeResolutionKey === registration.externalOrder?.attendeeResolutionKey;
}

// The old worker also marked zero-match searches as checked. Only reconsider a
// single read-only deferral, never a prepared mutation or an ambiguous attempt.
export function canRecheckDeferredMember(job: Row, until: string): boolean {
  const history = job.dispatchDeferrals;
  if (!Array.isArray(history) || history.length !== 1) return false;
  const prior = history[0];
  return job.nightReturningCheckedUntil === until && job.nightEnrollmentCheckedUntil !== until
    && job.nextAllowedAt === until && prior?.nextAllowedAt === until
    && prior.reason === "member_dispatch_deferred" && prior.deferredStep === "member"
    && prior.providerPostCount === 0 && prior.effectPreparedAt === null
    && job.currentStep === "member" && !job.studiomateMemberId && !job.lastError;
}

export function newMemberCreationMatches(job: Row, row: Row): boolean {
  return job.attempts === 1 && job.currentStep === "member" && !job.studiomateMemberId
    && canCheckReturningTicket(job) && (job.mode ?? "unresolved") === "unresolved"
    && row.mode === "unresolved" && row.status === "processing" && !row.evidence?.studiomateMemberId
    && !row.evidence?.memberCreatedByRegistration && !row.evidence?.newMemberSimulation
    && !row.evidence?.ticketId && !row.evidence?.confirmationCandidateId && !row.evidence?.confirmationSolapiMessageId
    && ["member", "ticket", "eformsign", "memo", "confirmation"].every(key => row.steps?.[key]?.status === "pending");
}

export function firstConfirmationProof(registration: Row) {
  const evidence = registration.evidence;
  if (!evidence || (evidence.returningFirstConfirmation && evidence.newMemberFirstConfirmation)) return null;
  if (registration.mode === "returning_member" && evidence.memberCreatedByRegistration === false
    && evidence.returningFirstConfirmation?.policy === RETURNING_CONFIRMATION_POLICY) return evidence.returningFirstConfirmation;
  if (registration.mode === "new_member" && evidence.memberCreatedByRegistration === true
    && evidence.newMemberFirstConfirmation?.policy === NEW_CONFIRMATION_POLICY) return evidence.newMemberFirstConfirmation;
  return null;
}

export function returningConfirmationSourceMatches(registration: Row, ledger: Row | undefined, now: number, fresh: boolean): boolean {
  const proof = firstConfirmationProof(registration);
  const created = registration.mode === "new_member";
  // The separate daytime signup worker may advance before the confirmation queue runs.
  const signupInProgress = created && !fresh && (
    (registration.steps?.eformsign?.status === "processing" && !registration.evidence?.eformsignDocumentId)
    || (["sent", "verified"].includes(registration.steps?.eformsign?.status) && Boolean(registration.evidence?.eformsignDocumentId))
  );
  const order = registration.externalOrder;
  if (!proof || !order) return false;
  const asOf = fresh ? now : Date.parse(proof.checkedAt);
  const eligibleOrder = order.attendeeResolutionKey
    ? proof.attendeeResolutionKey === order.attendeeResolutionKey
      && recentSameBuyerRound(registration, asOf, proof.paymentCompleteTime)
      && exactSameBuyerRoundLedger(registration, ledger, order, signupInProgress)
    : !proof.attendeeResolutionKey && recentSingleInstructorOrder(registration, asOf)
      && exactSingleOrderLedger(registration, ledger, order, signupInProgress);
  if (!eligibleOrder || registration.evidence.newMemberSimulation
    || registration.steps?.member?.status !== "verified" || registration.steps?.ticket?.status !== "verified"
    || (!signupInProgress && !(created ? ["pending", "queued"] : ["pending", "not_required"]).includes(registration.steps?.eformsign?.status))
    || !(signupInProgress ? ["waiting_external", "queued", "processing", "verified"]
      : created ? ["pending", "waiting_external"] : ["pending", "not_required"]).includes(registration.steps?.memo?.status)) return false;
  const checked = Date.parse(proof.checkedAt);
  return Number.isFinite(checked) && checked <= now
    && (!fresh || now - checked <= PROOF_MAX_AGE_MS)
    && proof.fingerprint === ledger?.fingerprint && proof.orderNo === order.orderNo && proof.itemNo === order.itemNo
    && /^\d+$/.test(proof.memberId) && proof.memberId === registration.evidence.studiomateMemberId
    && /^\d+$/.test(proof.ticketId) && proof.ticketId === registration.evidence.ticketId
    && proof.lessonDate === registration.lessonDate && proof.paidAmount === registration.evidence.ticketPaymentAmount
    && proof.paidAmount === order.paidAmount;
}
