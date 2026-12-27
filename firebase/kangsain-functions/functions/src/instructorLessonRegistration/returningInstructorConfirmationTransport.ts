import type { DocumentReference, DocumentSnapshot, Transaction } from "firebase-admin/firestore";
import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import { normalizePhone } from "../alimtalk/dedupe";
import { ALIMTALK_TEMPLATES } from "../alimtalk/templates";
import { hasExplicitAlimtalkTestOverride } from "../alimtalk/testRecipients";
import type { AlimtalkCandidateDoc } from "../types/models";
import { nowTimestamp } from "../utils/date";
import { stableHash } from "../utils/hash";
import { MemberDispatchDeferredError, memberDispatchWindow } from "../memberSignup/memberDispatchWindow";
import { instructorLessonConfirmationCandidateId, instructorOrderAttendeeGuard } from "./instructorLessonConfirmation";
import { NEW_CONFIRMATION_POLICY, RETURNING_CONFIRMATION_POLICY, firstConfirmationProof,
  returningConfirmationSourceMatches, returningTicketJobMatches } from "./returningInstructorConfirmationPolicy";

type Candidate = AlimtalkCandidateDoc & { queueLeaseId?: string };
type Read = (ref: DocumentReference) => Promise<DocumentSnapshot>;

export const returningConfirmationTransportRef = (registrationId: string) => db.doc(`instructorLessonConfirmationTransports/${registrationId}`);

// Retain the existing queue interface and per-registration transport key for both policies.
export function isFirstReturningConfirmation(candidate: unknown): boolean {
  const c = candidate as Candidate | null | undefined;
  return c?.type === "instructor_lesson_confirmation" && c.templateCode === ALIMTALK_TEMPLATES.instructor_lesson_confirmation.code
    && (c.payload?.firstConfirmationPolicy === RETURNING_CONFIRMATION_POLICY || c.payload?.firstConfirmationPolicy === NEW_CONFIRMATION_POLICY)
    && c.payload?.queueSource === "ticket_verified_trigger"
    && /^ilr_[a-f0-9]{24}$/.test(String(c.payload.registrationId || "")) && c.attempts === 0 && c.maxAttempts === 1
    && c.queuedBy === "auto" && c.reviewedByUid === "system:instructor-lesson-ticket-issued" && !hasExplicitAlimtalkTestOverride(c)
    && (!c.payload.attendeeResolutionKey || /^[a-f0-9]{64}$/.test(String(c.payload.attendeeResolutionKey))) && /^010\d{8}$/.test(normalizePhone(c.memberPhone))
    && c.sourceActionKey === c.candidateId && c.candidateId === instructorLessonConfirmationCandidateId({
      phone: normalizePhone(c.memberPhone), lessonDate: String(c.payload.lessonDate || ""),
      managementNumber: String(c.payload.managementNumber || ""),
    });
}

async function currentSourceMatches(candidate: Candidate, read: Read, fresh: boolean): Promise<boolean> {
  if (!isFirstReturningConfirmation(candidate)) return false;
  const source = (await read(db.doc(`instructorLessonRegistrations/${candidate.payload!.registrationId}`))).data();
  const orderNo = source?.externalOrder?.orderNo;
  const created = candidate.payload!.firstConfirmationPolicy === NEW_CONFIRMATION_POLICY;
  if (!source || !/^\d{15}$/.test(orderNo || "") || source.status === "cancelled" || source.cancellation
    || source.evidence?.confirmationCandidateId !== candidate.candidateId || source.evidence.confirmationSolapiMessageId
    || firstConfirmationProof(source)?.policy !== candidate.payload!.firstConfirmationPolicy
    || source.externalOrder?.attendeeResolutionKey !== candidate.payload!.attendeeResolutionKey
    || (created ? source.steps?.eformsign?.status === "pending" || source.steps?.memo?.status === "pending"
      : source.steps?.eformsign?.status !== "not_required" || source.steps?.memo?.status !== "not_required")
    || source.studioId !== candidate.studioId || source.lessonDate !== candidate.payload!.lessonDate
    || source.memberPhone !== normalizePhone(candidate.memberPhone) || source.memberName !== candidate.memberName
    || candidate.payload!.memberName !== source.memberName || source.evidence.studiomateMemberId !== candidate.memberId
    || source.evidence.ticketId !== candidate.payload!.ticketId) return false;
  const job = (await read(db.doc(`studiomateInstructorLessonJobs/${candidate.payload!.registrationId}`))).data();
  if (job?.status !== "done" || job.currentStep !== "complete" || job.mode !== source.mode
    || job.newMemberSimulation || (created && (job.memberCreatedByRegistration !== true
      || !returningTicketJobMatches(job, source) || job.ticketIssueReceipt?.memberId !== candidate.memberId
      || job.ticketIssueReceipt?.lessonDate !== source.lessonDate || job.ticketIssueReceipt?.paidAmount !== source.ticketPrice
      || (fresh && source.status !== "waiting_signature") || source.steps?.confirmation?.status !== "queued"))
    || job.externalEffectStarted || job.effectStartedAt || job.claimToken
    || job.studiomateMemberId !== candidate.memberId || job.ticketId !== candidate.payload!.ticketId
    || job.externalOrder?.orderNo !== orderNo || job.externalOrder?.itemNo !== source.externalOrder.itemNo
    || job.ticketIssueReceipt?.ticketId !== job.ticketId || job.ticketIssueReceipt?.orderNo !== orderNo) return false;
  const ledger = (await read(db.doc(`imwebInstructorLessonOrders/imweb_${orderNo}`))).data();
  if (!returningConfirmationSourceMatches(source, ledger, Date.now(), fresh)) return false;
  if (!candidate.payload!.attendeeResolutionKey) return true;
  const guard = await instructorOrderAttendeeGuard(String(candidate.payload!.registrationId), source,
    async path => (await read(db.doc(path))).data() || null, new Date(Date.now()));
  return !guard.issue && guard.resolutionKey === candidate.payload!.attendeeResolutionKey
    && returningTicketJobMatches(job, source) && job.ticketIssueReceipt?.memberId === candidate.memberId
    && job.ticketIssueReceipt?.lessonDate === source.lessonDate && job.ticketIssueReceipt?.paidAmount === source.ticketPrice;
}

export async function mayQueueFirstReturningConfirmation(candidate: Candidate, tx: Transaction): Promise<boolean> {
  return await currentSourceMatches(candidate, ref => tx.get(ref), true)
    && !(await tx.get(refs.alimtalkSend(candidate.candidateId))).exists;
}

export class ReturningConfirmationTransportHeld extends Error {}

export async function claimReturningConfirmationTransport(candidate: Candidate, scheduled: boolean): Promise<boolean> {
  if (!isFirstReturningConfirmation(candidate)) throw new ReturningConfirmationTransportHeld("강사레슨 최초 확정 안내 원본 확인필요");
  const matches = await db.runTransaction(async tx => {
    const claim = returningConfirmationTransportRef(String(candidate.payload!.registrationId));
    const live = (await tx.get(refs.alimtalkCandidate(candidate.candidateId))).data() as Candidate | undefined;
    if (!live || live.status !== "processing" || !candidate.queueLeaseId || live.queueLeaseId !== candidate.queueLeaseId
      || !isFirstReturningConfirmation(live)
      || stableHash([live.memberId, live.memberName, live.memberPhone, live.studioId, live.payload])
        !== stableHash([candidate.memberId, candidate.memberName, candidate.memberPhone, candidate.studioId, candidate.payload])
      || (await tx.get(claim)).exists || (await tx.get(refs.alimtalkSend(candidate.candidateId))).exists) return null;
    const combinedRoute = (await tx.get(db.doc("archiveSignRoutes/" + candidate.payload!.registrationId))).data();
    const combinedClaim = (candidate as Candidate & {combinedClaim?: string}).combinedClaim;
    if ((live as Candidate & {combinedClaim?: string}).combinedClaim !== combinedClaim ||
      (combinedRoute ? !combinedClaim || combinedRoute.claim !== combinedClaim || combinedRoute.status !== "reserved"
        || combinedRoute.candidateId !== live.candidateId : !!combinedClaim)) return null;
    const maySend = await currentSourceMatches(live, ref => tx.get(ref), false);
    if (!maySend) return null;
    const freshSource = scheduled && await currentSourceMatches(live, ref => tx.get(ref), true);
    if (!memberDispatchWindow().allowed && !freshSource) throw new MemberDispatchDeferredError();
    // This claim is never released: a crash or unknown SOLAPI result is not permission to POST again.
    tx.create(claim, { policy: live.payload!.firstConfirmationPolicy, registrationId: live.payload!.registrationId, candidateId: live.candidateId,
      ticketId: live.payload!.ticketId, leaseId: live.queueLeaseId, startedAt: nowTimestamp() });
    return freshSource;
  });
  if (matches === null) throw new ReturningConfirmationTransportHeld("강사레슨 최초 확정 안내 원본 또는 전송 선점 확인필요");
  return matches;
}
