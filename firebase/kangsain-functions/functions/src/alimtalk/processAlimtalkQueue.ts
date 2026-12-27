import { inspectSignup } from "./instructorSign";
import { sendCombined } from "./combinedConfirmation";
import { ticketNoticeProof, claimNativeTicketNoticeTransport, TicketNoticeNativeTransportBlocked } from "./ticketNoticeNativeGuard";
import { NATIVE_TRANSPORT_AGE_MS } from "./ticketNoticeNativeEvidence";
import { createHmac, randomBytes } from "node:crypto";
import { assertMemberDispatchRequestAllowed, MemberDispatchRequestBlockedError,
  reconcileMemberDispatchRequestOutcome, reconcileQueuedMemberDispatchRequests } from "./memberDispatchRequests";
import { memberDispatchWindow, assertMemberDispatchAllowed, isMemberDispatchDeferred,
  MEMBER_DISPATCH_WINDOW_POLICY } from "../memberSignup/memberDispatchWindow";
import { reconcileHoldingNoticeQueue, sendHoldingNotice } from "./holdingNoticeRuntime";
import { holdingRecoveryPatch } from "./holdingNoticeScheduling";
import { selectHoldingQueueCandidates } from "./holdingQueueSelection";
import { holdingAutomationEnabled, holdingClaimIssue, isHoldingNoticeCandidate,
  holdingDeferredPretransportIssue,
  HOLDING_NOTICE_SETTINGS, HOLDING_NOTICE_SOURCE_COLLECTION, HOLDING_NOTICE_CLAIM_COLLECTION } from "./holdingNoticeQueue";
import { reconcileMembershipWelcomeQueue, sendMembershipWelcome } from "../memberSignup/membershipWelcomeRuntime";
import { MEMBERSHIP_WELCOME_TEMPLATE } from "../memberSignup/membershipWelcomePolicy";
import { isMembershipWelcomeCandidate, membershipAutomationEnabled, membershipWelcomeClaimIssue,
  MembershipWelcomePreflightError, deferMembershipWelcomePreflight,
  MEMBERSHIP_AUTOMATION_SETTINGS, MEMBERSHIP_CONTRACT_COLLECTION } from "../memberSignup/membershipWelcomeQueue";
import { membershipWelcomeReadbackIssue } from "../memberSignup/membershipWelcomeReadback";
import { logger } from "firebase-functions";
import { db } from "../config/firebase";
import { solapiApiKey, solapiApiSecret, solapiPfid } from "../config/secrets";
import { refs } from "../firestore/refs";
import type {
  AlimtalkCandidateDoc,
  AlimtalkSendDoc,
  BookingDoc,
  PrivateLessonChartRecordDoc,
  PrivateLessonChartRequestDoc,
} from "../types/models";
import { errorMessage } from "../utils/errors";
import { nowTimestamp, todayKst } from "../utils/date";
import { stableHash } from "../utils/hash";
import { privateReportIdentityReview, privateReportRecipientIssue } from "../privateLessonChart/privateReportRecipient";
import { ensureShortLink } from "../utils/shortLinks";
import { ALIMTALK_TEMPLATES, ALIMTALK_TEMPLATE_CHANNEL_IDS, alimtalkDedupePolicy } from "./templates";
import { isRetryableTemplateStatusIssue } from "./eligibility";
import { alimtalkDedupeKey, normalizePhone } from "./dedupe";
import { claimTicketExpiryTransport, TicketExpiryTransportBlocked } from "./ticketExpiryTransport";
import { isTicketExpiryNotice } from "./ticketExpiryIdentity";
import { targetEligibilityIssue as autoSendabilityIssue, targetDuplicateIssue as findCompletedDuplicateForCandidate,
  privateSurveySendabilityIssue, renewalCandidateSendabilityIssue, longAbsenceCandidateSendabilityIssue,
  instructorLessonConfirmationSendabilityIssue } from "./targetValidationChecks";
import { alimtalkTemplateReadiness, isAlimtalkTemplateApproved } from "./templateStatus";
import { normalizeInstructorLessonManagementNumber } from "./instructorLessonManagement";
import { genericInstructorLessonQueueBlock } from "./instructorLessonDeliveryGuard";
import { hasExplicitAlimtalkTestOverride } from "./testRecipients";
import { currentPrivateLessonReportRevision, privateLessonReportCandidateId } from "../privateLessonChart/privateLessonReportRevision";
import {
  TICKET_NOTICE_POLICY, isTicketFactNotice, isTicketFactReplacementCode, ticketFactPayloadIssue, ticketFactReplacementVariables, ticketFactTemplateIssue,
} from "./ticketNoticePolicy";
import { alimtalkApprovalClaimIssue } from "./approvalStore";
import {
  RECOMMENDED_MEAL_DRAFT_COLLECTION,
  RECOMMENDED_MEAL_REPORT_COLLECTION,
} from "../mealPlan/recommendedMealProgram";
import { RECOMMENDED_MEAL_REQUEST_COLLECTION } from "../mealPlan/recommendedMealSurvey";
import { candidateDispatchWindow, assertCandidateDispatchAllowed } from "./recommendedMealTestWindow";
import {
  claimReturningConfirmationTransport, isFirstReturningConfirmation, mayQueueFirstReturningConfirmation,
  returningConfirmationTransportRef,
} from "../instructorLessonRegistration/returningInstructorConfirmationTransport";
import {
  syncInstructorLessonConfirmationOutcome,
  instructorLessonConfirmationAllocationSendabilityIssue,
} from "../instructorLessonRegistration/instructorLessonConfirmation";

import { LONG_ABSENCE_PRIOR_RECEIPT_UNVERIFIED, longAbsenceQueuePreflight, longAbsenceStaleDisposition, longAbsenceTransportReview } from "./longAbsenceLifecycle";

const SOLAPI_SEND_URL = "https://api.solapi.com/messages/v4/send-many/detail";
const PROCESSING_STALE_MS = 10 * 60 * 1000;
const RECOMMENDED_MEAL_ALREADY_SENT = "추천식단 이미 발송 완료";
type DispatchCandidate = AlimtalkCandidateDoc & { nextEligibleAt?: string | null; queueLeaseId?: string;
  ticketExpiryQueueGuarded?: boolean; longAbsenceTransportStartedAt?: unknown; longAbsenceReceiptReviewRequired?: boolean };

type NativeHoldingReader = (member: Pick<AlimtalkCandidateDoc, "memberId" | "memberName" | "memberPhone" | "studioId">) =>
  Promise<{ status: "clear" | "holding" | "unverified"; observedAt?: string }>;
class LongAbsenceHoldingBlock extends Error {}
const NATIVE_HOLDING_MAX_AGE_MS = 30_000;
const HOLDING_READER_REQUIRED = "long_absence_native_holding_reader_required";
const HOLDING_ACTIVE = "long_absence_native_holding_active";
const HOLDING_UNVERIFIED = "long_absence_native_holding_unverified";
const ABSENCE_RECENT_RECEIPT = "long_absence_recent_receipt_confirmed";
const ABSENCE_SOURCE_CHANGED = "long_absence_source_recheck_blocked";

function needsNativeHolding(candidate: unknown): boolean {
  const row = candidate as Partial<AlimtalkCandidateDoc> | undefined;
  const template = ALIMTALK_TEMPLATES?.long_absence?.code;
  return row?.type === "long_absence" || Boolean(template && row?.templateCode === template);
}

function validLongAbsenceNativeTarget(candidate: AlimtalkCandidateDoc): boolean {
  return candidate.type === "long_absence" && candidate.templateCode === ALIMTALK_TEMPLATES?.long_absence?.code
    && candidate.studioId === "5330" && /^[1-9]\d{0,15}$/.test(candidate.memberId)
    && /^010\d{8}$/.test(normalizePhone(candidate.memberPhone))
    && Boolean(candidate.memberName?.trim()) && candidate.sourceDate === todayKst()
    && candidate.candidateId === `long_absence_${candidate.memberId}_${candidate.sourceDate}`;
}

export class InstructorOrderAttendeePreflightError extends Error {}

export interface AlimtalkCandidateProcessResult {
  processed: boolean;
  status: "not_found" | "not_claimed" | "sent" | "skipped" | "deferred" | "failed";
  lastError?: string | null;
  solapiMessageId?: string;
  nextEligibleAt?: string | null;
}

export async function processAlimtalkQueue({ scheduledReturning = false } = {}): Promise<{
  processed: number;
  sent: number;
  failed: number;
  deferred: number;
}> {
  await safeReconcileQueuedMemberDispatchRequests();
  if (memberDispatchWindow().allowed) {
    await reconcileMembershipWelcomeQueue().catch((error) =>
      logger.error("Membership welcome reconciliation unavailable", {
        error: errorMessage(error),
      }),
    );
    await reconcileHoldingNoticeQueue().catch(error => logger.error("Holding reconciliation unavailable", { error: errorMessage(error) }));
  }
  const nightReturningOnly = scheduledReturning && !memberDispatchWindow().allowed;
  const query = refs.alimtalkCandidates().where("status", "in", ["queued", "processing"]);
  const candidates = await selectHoldingQueueCandidates(
    nightReturningOnly ? query.where("type", "==", "instructor_lesson_confirmation") : query,
    (candidate) => !needsNativeHolding(candidate) && (!nightReturningOnly || isFirstReturningConfirmation(candidate)),
  );

  let processed = 0;
  let sent = 0;
  let failed = 0;
  let deferred = 0;
  let membershipProcessed = false;
  let holdingProcessed = false;

  for (const candidateSnap of candidates) {
    if (needsNativeHolding(candidateSnap.data())) continue;
    const window = memberDispatchWindow();
    if (!window.allowed && !(scheduledReturning && isFirstReturningConfirmation(candidateSnap.data()))) {
      await deferMemberDispatchCandidate(candidateSnap.data(), window);
      deferred += 1;
      continue;
    }
    if (isHoldingNoticeCandidate(candidateSnap.data())) {
      if (holdingProcessed) continue;
    }
    if (isMembershipWelcomeCandidate(candidateSnap.data())) {
      if (membershipProcessed) continue;
      membershipProcessed = true;
    }
    const claimed = await claimCandidate(candidateSnap.data(), undefined, scheduledReturning);
    if (!claimed) {
      if (!memberDispatchWindow().allowed) deferred += 1;
      continue;
    }
    processed += 1;
    if (isHoldingNoticeCandidate(claimed)) {
      holdingProcessed = true;
      const outcome = await processClaimedHoldingNotice(claimed);
      if (outcome.status === "sent") sent += 1;
      else if (outcome.status === "failed") failed += 1;
      else deferred += 1;
      continue;
    }
    try {
      await safeSyncInstructorLessonConfirmationOutcome(claimed, { status: "processing" });
      const instructorLessonBlock = genericInstructorLessonQueueBlock(claimed);
      if (instructorLessonBlock) {
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            ...instructorLessonBlock,
            maxAttempts: 1,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        if (instructorLessonBlock.status === "failed") failed += 1;
        continue;
      }
      const sendabilityIssue = await autoSendabilityIssue(claimed, todayKst());
      if (sendabilityIssue) {
        if (sendabilityIssue.startsWith(TICKET_NOTICE_POLICY.pendingReason)) {
          await deferTicketFactTemplateReview(claimed, sendabilityIssue);
          deferred += 1;
          continue;
        }
        if (isRetryableTemplateStatusIssue(sendabilityIssue)) {
          await deferCandidateForTemplateStatus(claimed, sendabilityIssue);
          await safeSyncInstructorLessonConfirmationOutcome(claimed, {
            status: "queued",
            reasonCode: "template_status_retry",
            detail: sendabilityIssue,
          });
          deferred += 1;
          continue;
        }
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode: "auto_sendability_blocked",
            lastError: sendabilityIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        await markPrivateLessonReportFailed(claimed, sendabilityIssue);
        await safeSyncInstructorLessonConfirmationOutcome(claimed, {
          status: "skipped",
          reasonCode: "auto_sendability_blocked",
          detail: sendabilityIssue,
        });
        continue;
      }
      const privateSurveyIssue = await privateSurveySendabilityIssue(claimed);
      if (privateSurveyIssue) {
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode: "private_survey_booking_blocked",
            lastError: privateSurveyIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        continue;
      }
      const renewalIssue = await renewalCandidateSendabilityIssue(claimed);
      if (renewalIssue) {
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode: "renewal_source_recheck_blocked",
            lastError: renewalIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        continue;
      }
      const longAbsenceIssue = await longAbsenceCandidateSendabilityIssue(claimed);
      if (longAbsenceIssue) {
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode: "long_absence_source_recheck_blocked",
            lastError: longAbsenceIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        continue;
      }
      const instructorLessonConfirmationIssue = await instructorLessonConfirmationSendabilityIssue(claimed);
      if (instructorLessonConfirmationIssue) {
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode: "instructor_lesson_confirmation_source_blocked",
            lastError: instructorLessonConfirmationIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        await safeSyncInstructorLessonConfirmationOutcome(claimed, {
          status: "skipped",
          reasonCode: "instructor_lesson_confirmation_source_blocked",
          detail: instructorLessonConfirmationIssue,
        });
        continue;
      }
      const dedupeKey = alimtalkDedupeKey(claimed);
      const dedupePolicy = alimtalkDedupePolicy(claimed.templateCode);
      const duplicate = hasExplicitAlimtalkTestOverride(claimed)
        ? ""
        : await findCompletedDuplicateForCandidate(claimed, dedupeKey, dedupePolicy.windowDays);
      if (duplicate) {
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            dedupeKey,
            reasonCode: "duplicate_send_blocked",
            lastError: `중복 발송 차단(${dedupePolicy.label}): ${duplicate}`,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        await markPrivateLessonReportFailed(claimed, "중복 발송 차단");
        await safeSyncInstructorLessonConfirmationOutcome(claimed, {
          status: "skipped",
          reasonCode: "duplicate_send_blocked",
          detail: `기존 성공 발송 확인: ${duplicate}`,
        });
        continue;
      }
      const privateReportIssue = await lockPrivateLessonReportForSend(claimed);
      if (privateReportIssue) {
        await markPrivateLessonReportFailed(claimed, privateReportIssue);
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode: "private_report_revision_blocked",
            lastError: privateReportIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        continue;
      }
      const finalPrivateReportIssue = await finalPrivateLessonReportSendabilityIssue(claimed);
      if (finalPrivateReportIssue) {
        await markPrivateLessonReportFailed(claimed, finalPrivateReportIssue);
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode: "private_report_final_guard_blocked",
            lastError: finalPrivateReportIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        continue;
      }
      const mealReportIssue = await recommendedMealReportSendabilityIssue(claimed);
      if (mealReportIssue) {
        if (mealReportIssue !== RECOMMENDED_MEAL_ALREADY_SENT) {
          await markRecommendedMealReportFailed(claimed, mealReportIssue);
        }
        await refs.alimtalkCandidate(claimed.candidateId).set(
          {
            status: "skipped",
            reasonCode:
              mealReportIssue === RECOMMENDED_MEAL_ALREADY_SENT
                ? "recommended_meal_already_sent"
                : "recommended_meal_revision_blocked",
            lastError: mealReportIssue,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );
        continue;
      }
      const result = await sendSolapiAlimtalk(claimed, undefined, scheduledReturning);
      const attempts = (claimed.attempts || 0) + 1;
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "sent",
          dedupeKey,
          attempts,
          maxAttempts: claimed.maxAttempts || 2,
          sentAt: nowTimestamp(),
          lastError: null,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      await refs.alimtalkSend(claimed.candidateId).set(
        {
          sendId: claimed.candidateId,
          studioId: claimed.studioId,
          candidateId: claimed.candidateId,
          memberId: claimed.memberId,
          memberName: claimed.memberName,
          memberPhone: claimed.memberPhone,
          templateCode: result.providerTemplateCode || claimed.templateCode,
          dedupeKey,
          dedupePolicy: dedupePolicy.label,
          dedupeWindowDays: dedupePolicy.windowDays,
          status: "done",
          attempts,
          maxAttempts: 1,
          nextRunAt: nowTimestamp(),
          solapiMessageId: result.messageId,
          variables: result.variables,
          lastError: null,
          createdByUid: claimed.reviewedByUid || "system",
          createdAt: nowTimestamp(),
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      await markPrivateLessonReportSent(claimed);
      await markRecommendedMealReportSent(claimed);
      await safeSyncInstructorLessonConfirmationOutcome(claimed, {
        status: "sent",
        solapiMessageId: result.messageId,
        detail: "강사레슨 예약확정 안내 발송 완료",
      });
      sent += 1;
    } catch (err) {
      if (err instanceof TicketExpiryTransportBlocked || err instanceof TicketNoticeNativeTransportBlocked) {
        await reviewBlockedTicketExpiry(claimed, err);
        deferred += 1;
        continue;
      }
      if (err instanceof InstructorOrderAttendeePreflightError) {
        if (!(await skipBlockedInstructorAllocation(claimed, err.message))) deferred += 1;
        continue;
      }
      if (err instanceof MemberDispatchRequestBlockedError) {
        if (!(await skipBlockedMemberDispatchRequest(claimed, err.message))) deferred += 1;
        continue;
      }
      if (isMemberDispatchDeferred(err)) {
        quietDispatchErrorDetail(err);
        await deferMemberDispatchCandidate(claimed, { reason: err.message, nextAllowedAt: err.nextAllowedAt }, true);
        deferred += 1;
        continue;
      }
      if (err instanceof MembershipWelcomePreflightError) {
        const recorded = await deferMembershipWelcomePreflight({ db, timestamp: nowTimestamp }, claimed, err);
        if (recorded) deferred += 1;
        else {
          failed += 1;
          logger.error("Membership welcome preflight state conflict; no attempt recorded", { candidateId: claimed.candidateId });
        }
        continue;
      }
      const message = errorMessage(err);
      await markPrivateLessonReportFailed(claimed, message);
      await markRecommendedMealReportFailed(claimed, message);
      const attempts = (claimed.attempts || 0) + 1;
      const maxAttempts = claimed.maxAttempts || 2;
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "failed",
          attempts,
          maxAttempts,
          lastError: message,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      await refs.alimtalkSend(claimed.candidateId).set(
        {
          sendId: claimed.candidateId,
          studioId: claimed.studioId,
          candidateId: claimed.candidateId,
          memberId: claimed.memberId,
          memberName: claimed.memberName,
          memberPhone: claimed.memberPhone,
          templateCode: claimed.templateCode,
          dedupeKey: alimtalkDedupeKey(claimed),
          dedupePolicy: alimtalkDedupePolicy(claimed.templateCode).label,
          dedupeWindowDays: alimtalkDedupePolicy(claimed.templateCode).windowDays,
          status: "failed",
          attempts,
          maxAttempts,
          nextRunAt: nowTimestamp(),
          lastError: message,
          createdByUid: claimed.reviewedByUid || "system",
          createdAt: nowTimestamp(),
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      await safeSyncInstructorLessonConfirmationOutcome(claimed, {
        status: "failed",
        detail: message,
      });
      failed += 1;
      logger.warn("processAlimtalkQueue send failed", {
        candidateId: claimed.candidateId,
        templateCode: claimed.templateCode,
        message,
      });
    }
  }

  for (const snap of candidates) {
    const candidate = snap.data();
    if (["pricing_info", "recommended_meal_survey"].includes(candidate.type)) await safeReconcileMemberDispatchRequest(candidate.candidateId);
  }
  await safeReconcileQueuedMemberDispatchRequests();
  logger.info("processAlimtalkQueue completed", { processed, sent, failed, deferred });
  return { processed, sent, failed, deferred };
}

export async function processAlimtalkCandidate(candidateId: string): Promise<AlimtalkCandidateProcessResult> {
  const candidate = (await refs.alimtalkCandidate(candidateId).get()).data();
  try {
    return await processAlimtalkCandidateOutcome(candidate);
  } finally {
    if (candidate && ["pricing_info", "recommended_meal_survey"].includes(candidate.type)) await safeReconcileMemberDispatchRequest(candidateId);
  }
}

// This maintenance path never posts to the provider and cannot requeue an old candidate.
export async function closeStaleLongAbsenceCandidate(candidateId: string, { preview = true } = {}) {
  // Safe, exact legacy keys can be closed without ever allowing them into native dispatch.
  if (!/^long_absence_[A-Za-z0-9_-]{1,120}_\d{4}-\d{2}-\d{2}$/.test(candidateId)) return null;
  return db.runTransaction(async tx => {
    const candidateRef = refs.alimtalkCandidate(candidateId);
    const current = (await tx.get(candidateRef)).data() as DispatchCandidate | undefined;
    if (!current || current.type !== "long_absence" || current.templateCode !== ALIMTALK_TEMPLATES.long_absence.code
      || current.studioId !== "5330" || current.candidateId !== candidateId
      || candidateId !== `long_absence_${current.memberId}_${current.sourceDate}`) return null;
    const send = await tx.get(refs.alimtalkSend(candidateId));
    const patch = longAbsenceStaleDisposition(current, todayKst(), send.exists);
    if (!patch) return null;
    const receipt = send.data();
    // An exact existing acceptance may repair a split write; do not infer acceptance by phone/date.
    if (receipt?.status === "done" && typeof receipt.solapiMessageId === "string" && receipt.solapiMessageId.trim()
      && receipt.candidateId === candidateId && receipt.studioId === current.studioId
      && receipt.memberId === current.memberId && receipt.templateCode === current.templateCode
      && /^010\d{8}$/.test(normalizePhone(current.memberPhone))
      && normalizePhone(receipt.memberPhone) === normalizePhone(current.memberPhone) && receipt.createdAt) {
      if (!preview) tx.update(candidateRef, { status: "sent", queueLeaseId: null, lastError: null,
        reasonCode: "long_absence_provider_accepted_reconciled", longAbsenceReceiptReviewRequired: false, dedupeKey: receipt.dedupeKey || alimtalkDedupeKey(current),
        attempts: Math.max(current.attempts || 0, receipt.attempts || 0, 1),
        sentAt: current.sentAt || receipt.createdAt, updatedAt: nowTimestamp() });
      return "reconciled" as const;
    }
    if (!preview) tx.update(candidateRef, { ...patch, queuedBy: null, queueLeaseId: null,
      longAbsenceReceiptReviewRequired: patch.status === "reviewed", updatedAt: nowTimestamp() });
    return patch.status === "skipped" ? "expired" as const : "review" as const;
  });
}

// Internal Mac runtime only. No callable accepts native evidence or a reader from its request.
export async function processLongAbsenceWithNativeHolding(candidateId: string, readNative: NativeHoldingReader): Promise<AlimtalkCandidateProcessResult> {
  if (!/^long_absence_[1-9]\d{0,15}_\d{4}-\d{2}-\d{2}$/.test(candidateId) || typeof readNative !== "function")
    return { processed: false, status: "not_claimed", lastError: HOLDING_UNVERIFIED };
  const candidate = (await refs.alimtalkCandidate(candidateId).get()).data();
  if (!candidate || candidate.candidateId !== candidateId || !validLongAbsenceNativeTarget(candidate))
    return { processed: false, status: "not_claimed", lastError: HOLDING_UNVERIFIED };
  return processAlimtalkCandidateOutcome(candidate, readNative);
}

// Only the enqueue transaction writes the same timestamp to the record and the reviewed candidate.
export async function processJustApprovedPrivateReport(recordId: string, record: PrivateLessonChartRecordDoc) {
  const revision = record.approvedRevision;
  const id = record.publicReportApproval?.candidateId;
  if (!revision || !id || record.recordId !== recordId || record.requestId !== recordId ||
      record.publicReportApproval?.status !== "queued" || !record.publicReportApproval.approvedAt ||
      record.approvedReportSnapshot?.revision !== revision || id !== privateLessonReportCandidateId(recordId, revision) ||
      !memberDispatchWindow().allowed) return;
  const row = (await refs.alimtalkCandidate(id).get()).data();
  if (!row || row.candidateId !== id || row.type !== "private_lesson_report" ||
      row.templateCode !== ALIMTALK_TEMPLATES.private_lesson_report.code ||
      row.sourceActionKey !== recordId || row.payload?.recordId !== recordId || row.payload?.requestId !== recordId ||
      row.payload?.reportRevision !== revision || row.memberId !== record.memberId || row.studioId !== record.studioId ||
      !normalizePhone(row.memberPhone) || normalizePhone(row.memberPhone) !== normalizePhone(record.memberPhone) ||
      row.status !== "queued" || row.queuedBy !== "auto" || row.reviewedByUid !== "staff:private-chart" ||
      !row.reviewedAt?.isEqual(record.updatedAt) || !row.updatedAt?.isEqual(record.updatedAt) ||
      row.attempts !== 0 || row.sentAt || row.privateReportTransportStartedAt || hasExplicitAlimtalkTestOverride(row)) return;
  return processAlimtalkCandidateOutcome(row);
}

async function processAlimtalkCandidateOutcome(candidate: AlimtalkCandidateDoc | undefined,
  readNative?: NativeHoldingReader): Promise<AlimtalkCandidateProcessResult> {
  if (!candidate) return { processed: false, status: "not_found", lastError: "알림톡 후보가 없습니다" };
  if (needsNativeHolding(candidate) && !readNative)
    return { processed: false, status: "deferred", lastError: HOLDING_READER_REQUIRED };
  const window = await candidateDispatchWindow(candidate);
  if (!window.allowed) {
    await deferMemberDispatchCandidate(candidate, window);
    return { processed: false, status: "deferred", lastError: window.reason, nextEligibleAt: window.nextAllowedAt };
  }
  const claimed = await claimCandidate(candidate, readNative);
  if (!claimed && !(await candidateDispatchWindow(candidate)).allowed) {
    const deferred = await candidateDispatchWindow(candidate);
    return { processed: false, status: "deferred", lastError: deferred.reason, nextEligibleAt: deferred.nextAllowedAt };
  }
  if (!claimed) return { processed: false, status: "not_claimed", lastError: "알림톡 후보를 처리할 수 없습니다" };
  return processClaimedCandidateOutcome(claimed, readNative);
}

async function processClaimedCandidateOutcome(claimed: AlimtalkCandidateDoc,
  readNative?: NativeHoldingReader): Promise<AlimtalkCandidateProcessResult> {
  if (isHoldingNoticeCandidate(claimed)) return processClaimedHoldingNotice(claimed);
  const recoveringReport = claimed.type === "private_lesson_report" && claimed.attempts === 1;
  let acceptedReportId: string | undefined;

  try {
    await safeSyncInstructorLessonConfirmationOutcome(claimed, { status: "processing" });
    const instructorLessonBlock = genericInstructorLessonQueueBlock(claimed);
    if (instructorLessonBlock) {
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          ...instructorLessonBlock,
          maxAttempts: 1,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      return {
        processed: true,
        status: instructorLessonBlock.status,
        lastError: instructorLessonBlock.lastError,
      };
    }
    const sendabilityIssue = await autoSendabilityIssue(claimed, todayKst());
    if (sendabilityIssue) {
      if (sendabilityIssue.startsWith(TICKET_NOTICE_POLICY.pendingReason)) {
        await deferTicketFactTemplateReview(claimed, sendabilityIssue);
        return { processed: true, status: "deferred", lastError: sendabilityIssue };
      }
      if (!recoveringReport && isRetryableTemplateStatusIssue(sendabilityIssue)) {
        await deferCandidateForTemplateStatus(claimed, sendabilityIssue);
        await safeSyncInstructorLessonConfirmationOutcome(claimed, {
          status: "queued",
          reasonCode: "template_status_retry",
          detail: sendabilityIssue,
        });
        return { processed: true, status: "deferred", lastError: sendabilityIssue };
      }
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          reasonCode: "auto_sendability_blocked",
          lastError: sendabilityIssue,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      await markPrivateLessonReportFailed(claimed, sendabilityIssue);
      await safeSyncInstructorLessonConfirmationOutcome(claimed, {
        status: "skipped",
        reasonCode: "auto_sendability_blocked",
        detail: sendabilityIssue,
      });
      return { processed: true, status: "skipped", lastError: sendabilityIssue };
    }

    const privateSurveyIssue = await privateSurveySendabilityIssue(claimed);
    if (privateSurveyIssue) {
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          reasonCode: "private_survey_booking_blocked",
          lastError: privateSurveyIssue,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      return { processed: true, status: "skipped", lastError: privateSurveyIssue };
    }

    const renewalIssue = await renewalCandidateSendabilityIssue(claimed);
    if (renewalIssue) {
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          reasonCode: "renewal_source_recheck_blocked",
          lastError: renewalIssue,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      return { processed: true, status: "skipped", lastError: renewalIssue };
    }

    const instructorLessonConfirmationIssue = await instructorLessonConfirmationSendabilityIssue(claimed);
    if (instructorLessonConfirmationIssue) {
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          reasonCode: "instructor_lesson_confirmation_source_blocked",
          lastError: instructorLessonConfirmationIssue,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      await safeSyncInstructorLessonConfirmationOutcome(claimed, {
        status: "skipped",
        reasonCode: "instructor_lesson_confirmation_source_blocked",
        detail: instructorLessonConfirmationIssue,
      });
      return { processed: true, status: "skipped", lastError: instructorLessonConfirmationIssue };
    }

    const dedupeKey = alimtalkDedupeKey(claimed);
    const dedupePolicy = alimtalkDedupePolicy(claimed.templateCode);
    const duplicate = hasExplicitAlimtalkTestOverride(claimed)
      ? ""
      : await findCompletedDuplicateForCandidate(claimed, dedupeKey, dedupePolicy.windowDays);
    if (duplicate) {
      const lastError = `중복 발송 차단(${dedupePolicy.label}): ${duplicate}`;
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          dedupeKey,
          reasonCode: "duplicate_send_blocked",
          lastError,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      await markPrivateLessonReportFailed(claimed, "중복 발송 차단");
      await safeSyncInstructorLessonConfirmationOutcome(claimed, {
        status: "skipped",
        reasonCode: "duplicate_send_blocked",
        detail: `기존 성공 발송 확인: ${duplicate}`,
      });
      return { processed: true, status: "skipped", lastError };
    }

    const privateReportIssue = await lockPrivateLessonReportForSend(claimed);
    if (privateReportIssue) {
      await markPrivateLessonReportFailed(claimed, privateReportIssue);
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          reasonCode: "private_report_revision_blocked",
          lastError: privateReportIssue,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      return { processed: true, status: "skipped", lastError: privateReportIssue };
    }
    const finalPrivateReportIssue = await finalPrivateLessonReportSendabilityIssue(claimed);
    if (finalPrivateReportIssue) {
      await markPrivateLessonReportFailed(claimed, finalPrivateReportIssue);
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          reasonCode: "private_report_final_guard_blocked",
          lastError: finalPrivateReportIssue,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      return { processed: true, status: "skipped", lastError: finalPrivateReportIssue };
    }
    const mealReportIssue = await recommendedMealReportSendabilityIssue(claimed);
    if (mealReportIssue) {
      if (mealReportIssue !== RECOMMENDED_MEAL_ALREADY_SENT) {
        await markRecommendedMealReportFailed(claimed, mealReportIssue);
      }
      await refs.alimtalkCandidate(claimed.candidateId).set(
        {
          status: "skipped",
          reasonCode:
            mealReportIssue === RECOMMENDED_MEAL_ALREADY_SENT
              ? "recommended_meal_already_sent"
              : "recommended_meal_revision_blocked",
          lastError: mealReportIssue,
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      return { processed: true, status: "skipped", lastError: mealReportIssue };
    }
    const result = await sendSolapiAlimtalk(claimed, readNative);
    if (recoveringReport) acceptedReportId = result.messageId;
    const attempts = (claimed.attempts || 0) + 1;
    const acceptedCandidate = {
        status: "sent" as const,
        dedupeKey,
        attempts,
        maxAttempts: claimed.maxAttempts || 2,
        sentAt: nowTimestamp(),
        lastError: null,
        updatedAt: nowTimestamp(),
    };
    const receipt = {
        sendId: claimed.candidateId,
        studioId: claimed.studioId,
        candidateId: claimed.candidateId,
        memberId: claimed.memberId,
        memberName: claimed.memberName,
        memberPhone: claimed.memberPhone,
        templateCode: result.providerTemplateCode || claimed.templateCode,
        dedupeKey,
        dedupePolicy: dedupePolicy.label,
        dedupeWindowDays: dedupePolicy.windowDays,
        status: "done" as const,
        attempts,
        maxAttempts: claimed.maxAttempts || 2,
        nextRunAt: nowTimestamp(),
        solapiMessageId: result.messageId,
        variables: result.variables,
        lastError: null,
        createdByUid: claimed.reviewedByUid || "system",
        createdAt: nowTimestamp(),
        updatedAt: nowTimestamp(),
    };
    if (claimed.type === "long_absence") {
      // Keep provider acceptance and its exact message ID together, or neither is committed.
      try {
        await db.runTransaction(async tx => {
          const candidateRef = refs.alimtalkCandidate(claimed.candidateId);
          const receiptRef = refs.alimtalkSend(claimed.candidateId);
          const current = (await tx.get(candidateRef)).data() as DispatchCandidate | undefined;
          if (!sameLongAbsenceLease(current, claimed) || current.longAbsenceTransportStartedAt == null)
            throw new Error("long_absence_acceptance_lease_changed");
          tx.update(candidateRef, { ...acceptedCandidate, queueLeaseId: null, longAbsenceReceiptReviewRequired: false });
          tx.create(receiptRef, receipt);
        });
      } catch {
        // If persistence failed ambiguously the durable transport marker still forbids replay.
        await settleBlockedLongAbsence(claimed, longAbsenceTransportReview.reasonCode).catch(() => false);
        return { processed: true, status: "deferred", solapiMessageId: result.messageId,
          lastError: longAbsenceTransportReview.reasonCode };
      }
    } else {
      await refs.alimtalkCandidate(claimed.candidateId).set(acceptedCandidate, { merge: true });
      await refs.alimtalkSend(claimed.candidateId).set(receipt, { merge: true });
    }
    await markPrivateLessonReportSent(claimed);
    await markRecommendedMealReportSent(claimed);
    await safeSyncInstructorLessonConfirmationOutcome(claimed, {
      status: "sent",
      solapiMessageId: result.messageId,
      detail: "강사레슨 예약확정 안내 발송 완료",
    });
    return { processed: true, status: "sent", solapiMessageId: result.messageId };
  } catch (err) {
    // A provider acceptance must never be overwritten by the generic failure handler.
    if (acceptedReportId) return { processed: true, status: "sent", solapiMessageId: acceptedReportId,
      lastError: "private_report_accepted_reconcile_only" };
    if (recoveringReport && isMemberDispatchDeferred(err)) {
      await markPrivateLessonReportFailed(claimed, err.message);
      await refs.alimtalkCandidate(claimed.candidateId).set({ status: "skipped",
        reasonCode: "private_report_recovery_window_review", lastError: err.message, updatedAt: nowTimestamp() }, { merge: true });
      return { processed: true, status: "skipped", lastError: err.message };
    }
    if (err instanceof LongAbsenceHoldingBlock) {
      const recorded = await settleBlockedLongAbsence(claimed, err.message).catch(() => false);
      return { processed: true, status: recorded && isLongAbsenceExclusion(err.message) ? "skipped" : "deferred",
        lastError: recorded ? err.message : "long_absence_native_holding_review_unconfirmed" };
    }
    if (err instanceof TicketExpiryTransportBlocked || err instanceof TicketNoticeNativeTransportBlocked) {
      await reviewBlockedTicketExpiry(claimed, err);
      return { processed: true, status: "deferred", lastError: err.message };
    }
    if (err instanceof InstructorOrderAttendeePreflightError) {
      const recorded = await skipBlockedInstructorAllocation(claimed, err.message);
      return { processed: true, status: recorded ? "skipped" : "deferred",
        lastError: recorded ? err.message : "instructor_lesson_confirmation_state_review_required" };
    }
    if (err instanceof MemberDispatchRequestBlockedError) {
      const recorded = await skipBlockedMemberDispatchRequest(claimed, err.message);
      return { processed: true, status: recorded ? "skipped" : "deferred",
        lastError: recorded ? err.message : "member_dispatch_request_state_review_required" };
    }
    if (isMemberDispatchDeferred(err)) {
      await deferMemberDispatchCandidate(claimed, { reason: err.message, nextAllowedAt: err.nextAllowedAt }, true);
      const detail = quietDispatchErrorDetail(err);
      return { processed: true, status: "deferred", lastError: detail,
        nextEligibleAt: detail === err.message ? err.nextAllowedAt : null };
    }
    if (err instanceof MembershipWelcomePreflightError) {
      const recorded = await deferMembershipWelcomePreflight({ db, timestamp: nowTimestamp }, claimed, err);
      if (!recorded) logger.error("Membership welcome preflight state conflict; no attempt recorded", { candidateId: claimed.candidateId });
      return { processed: true, status: recorded ? "deferred" : "failed", lastError: recorded ? err.message : "membership_welcome_preflight_state_conflict" };
    }
    if (claimed.type === "long_absence") {
      // Network/receipt errors after a claim require review, not a second provider POST.
      await settleBlockedLongAbsence(claimed, longAbsenceTransportReview.reasonCode).catch(() => false);
      return { processed: true, status: "deferred", lastError: longAbsenceTransportReview.reasonCode };
    }
    const message = errorMessage(err);
    await markPrivateLessonReportFailed(claimed, message);
    await markRecommendedMealReportFailed(claimed, message);
    const attempts = (claimed.attempts || 0) + 1;
    const maxAttempts = claimed.maxAttempts || 2;
    await refs.alimtalkCandidate(claimed.candidateId).set(
      {
        status: "failed",
        attempts,
        maxAttempts,
        lastError: message,
        updatedAt: nowTimestamp(),
      },
      { merge: true },
    );
    await refs.alimtalkSend(claimed.candidateId).set(
      {
        sendId: claimed.candidateId,
        studioId: claimed.studioId,
        candidateId: claimed.candidateId,
        memberId: claimed.memberId,
        memberName: claimed.memberName,
        memberPhone: claimed.memberPhone,
        templateCode: claimed.templateCode,
        dedupeKey: alimtalkDedupeKey(claimed),
        dedupePolicy: alimtalkDedupePolicy(claimed.templateCode).label,
        dedupeWindowDays: alimtalkDedupePolicy(claimed.templateCode).windowDays,
        status: "failed",
        attempts,
        maxAttempts,
        nextRunAt: nowTimestamp(),
        lastError: message,
        createdByUid: claimed.reviewedByUid || "system",
        createdAt: nowTimestamp(),
        updatedAt: nowTimestamp(),
      },
      { merge: true },
    );
    await safeSyncInstructorLessonConfirmationOutcome(claimed, {
      status: "failed",
      detail: message,
    });
    logger.warn("processAlimtalkCandidate send failed", {
      candidateId: claimed.candidateId,
      templateCode: claimed.templateCode,
      message,
    });
    return { processed: true, status: "failed", lastError: message };
  }
}

async function settleBlockedLongAbsence(candidate: DispatchCandidate, reason: string): Promise<boolean> {
  return db.runTransaction(async tx => {
    const ref = refs.alimtalkCandidate(candidate.candidateId);
    const current = (await tx.get(ref)).data() as DispatchCandidate | undefined;
    if (!sameLongAbsenceLease(current, candidate)) return false;
    if ((await tx.get(refs.alimtalkSend(candidate.candidateId))).exists) return false;
    tx.update(ref, { status: isLongAbsenceExclusion(reason) ? "skipped" : "reviewed", queuedBy: null,
      queueLeaseId: null, reasonCode: reason, updatedAt: nowTimestamp(),
      longAbsenceReceiptReviewRequired: reason === longAbsenceTransportReview.reasonCode,
      lastError: reason === longAbsenceTransportReview.reasonCode ? longAbsenceTransportReview.lastError
        : reason === ABSENCE_RECENT_RECEIPT ? "최근 14일 내 장기 미방문 안내의 발송사 접수가 확인되어 발송 제외"
        : reason === LONG_ABSENCE_PRIOR_RECEIPT_UNVERIFIED ? "이전 장기 미방문 안내의 발송사 접수 결과가 확인될 때까지 보류해요."
        : reason === HOLDING_ACTIVE ? "StudioMate 원본의 수강권 정지기간에 포함되어 발송 제외"
        : reason === ABSENCE_SOURCE_CHANGED ? "장기 미출석 출석·예약·수강 주기 조건이 바뀌어 발송 제외"
        : "StudioMate 원본 정지기간 또는 장기 미출석 근거를 확인할 수 없어 발송 보류" });
    return true;
  });
}

function isLongAbsenceExclusion(reason: string): boolean {
  return reason === HOLDING_ACTIVE || reason === ABSENCE_SOURCE_CHANGED || reason === ABSENCE_RECENT_RECEIPT;
}

function sameLongAbsenceLease(current: DispatchCandidate | undefined, candidate: DispatchCandidate): current is DispatchCandidate {
  return Boolean(current && current.status === "processing" && current.attempts === 0
    && /^[a-f0-9]{32}$/.test(candidate.queueLeaseId || "") && candidate.queueLeaseId === current.queueLeaseId
    && current.candidateId === candidate.candidateId
    && stableHash([current.studioId, current.memberId, current.memberName, current.memberPhone,
      current.type, current.templateCode, current.sourceDate, current.payload]) ===
      stableHash([candidate.studioId, candidate.memberId, candidate.memberName, candidate.memberPhone,
        candidate.type, candidate.templateCode, candidate.sourceDate, candidate.payload]));
}

async function reviewBlockedTicketExpiry(candidate: DispatchCandidate, issue: TicketExpiryTransportBlocked | TicketNoticeNativeTransportBlocked) {
  await db.runTransaction(async tx => {
    const ref = refs.alimtalkCandidate(candidate.candidateId);
    const current = (await tx.get(ref)).data() as DispatchCandidate | undefined;
    if (!current || current.status !== "processing" || current.queueLeaseId !== candidate.queueLeaseId) return;
    tx.update(ref, { status: "reviewed", queuedBy: null, reasonCode: issue.message,
      lastError: "수강권 안내 원본 또는 기존 요청 확인 필요", updatedAt: nowTimestamp() });
  });
}

async function safeReconcileMemberDispatchRequest(candidateId: string): Promise<void> {
  try {
    await reconcileMemberDispatchRequestOutcome({ db, timestamp: nowTimestamp }, candidateId);
  } catch {
    logger.error("Member request outcome reconciliation unavailable", { candidateId });
  }
}

async function safeReconcileQueuedMemberDispatchRequests(): Promise<void> {
  try {
    await reconcileQueuedMemberDispatchRequests({ db, timestamp: nowTimestamp });
  } catch {
    logger.error("Queued member request outcome reconciliation unavailable");
  }
}

async function skipBlockedMemberDispatchRequest(candidate: AlimtalkCandidateDoc, issue: string): Promise<boolean> {
  return db.runTransaction(async tx => {
    const ref = db.doc(`alimtalkCandidates/${candidate.candidateId}`);
    const current = (await tx.get(ref)).data();
    const send = await tx.get(db.doc(`alimtalkSends/${candidate.candidateId}`));
    if (!current || current.status !== "processing" || send.exists || current.attempts !== candidate.attempts ||
      !(candidate as DispatchCandidate).queueLeaseId || current.queueLeaseId !== (candidate as DispatchCandidate).queueLeaseId) return false;
    tx.update(ref, { status: "skipped", reasonCode: "member_dispatch_request_blocked", lastError: issue,
      nextEligibleAt: null, queueLeaseId: null, updatedAt: nowTimestamp() });
    return true;
  });
}

async function skipBlockedInstructorAllocation(candidate: AlimtalkCandidateDoc, issue: string): Promise<boolean> {
  const recorded = await db.runTransaction(async tx => {
    const ref = refs.alimtalkCandidate(candidate.candidateId);
    const current = (await tx.get(ref)).data() as DispatchCandidate | undefined;
    const send = await tx.get(refs.alimtalkSend(candidate.candidateId));
    const lease = (candidate as DispatchCandidate).queueLeaseId;
    if (!current || current.status !== "processing" || send.exists || current.attempts !== candidate.attempts
      || !lease || current.queueLeaseId !== lease
      || stableHash([current.studioId, current.memberId, current.memberName, current.memberPhone, current.type, current.templateCode, current.payload])
        !== stableHash([candidate.studioId, candidate.memberId, candidate.memberName, candidate.memberPhone, candidate.type, candidate.templateCode, candidate.payload])) return false;
    tx.update(ref, { status: "skipped", reasonCode: "instructor_lesson_confirmation_source_blocked",
      lastError: issue, nextEligibleAt: null, queueLeaseId: null, updatedAt: nowTimestamp() });
    return true;
  });
  if (recorded) await safeSyncInstructorLessonConfirmationOutcome(candidate, {
    status: "skipped", reasonCode: "instructor_lesson_confirmation_source_blocked", detail: issue,
  });
  return recorded;
}

function quietDispatchErrorDetail(error: Error): string {
  const issue = (error as Error & { pretransportStateIssue?: string }).pretransportStateIssue;
  if (issue) logger.error("Member dispatch safely held; state review required", { issue });
  return issue || error.message;
}

function quietHoursPatch(window: { reason: string; nextAllowedAt: string | null }) {
  return { status: "queued", reasonCode: window.reason, lastError: window.reason,
    nextEligibleAt: window.nextAllowedAt, quietHoursPolicy: MEMBER_DISPATCH_WINDOW_POLICY,
    queueLeaseId: null, updatedAt: nowTimestamp() };
}

async function deferMemberDispatchCandidate(candidate: AlimtalkCandidateDoc,
  window: { reason: string; nextAllowedAt: string | null }, ownedProcessing = false): Promise<void> {
  await db.runTransaction(async tx => {
    const ref = db.doc(`alimtalkCandidates/${candidate.candidateId}`);
    const current = (await tx.get(ref)).data();
    // Never release another worker's processing lease, or resurrect a terminal/reviewed row.
    if (!current || current.status !== (ownedProcessing ? "processing" : "queued") ||
      current.attempts !== candidate.attempts) return;
    if (ownedProcessing ? !(candidate as DispatchCandidate).queueLeaseId ||
      current.queueLeaseId !== (candidate as DispatchCandidate).queueLeaseId :
      !current.updatedAt?.isEqual(candidate.updatedAt)) return;
    // Only a proven pre-POST deferral by this lease may release the transport reservation.
    if (ownedProcessing && current.type === "private_lesson_report" && current.payload?.recordId) {
      const chart = refs.privateLessonChartRecord(current.payload.recordId);
      const record = (await tx.get(chart)).data();
      if (!record || record.publicReportApproval?.candidateId !== current.candidateId ||
          record.sentRevision || record.publicReportApproval?.sentAt ||
          (record.privateReportTransportCandidateId && record.privateReportTransportCandidateId !== current.candidateId)) return;
      if (record.publicReportApproval?.status === "processing") {
        tx.update(chart, { privateReportTransportCandidateId: null,
          publicReportApproval: { ...record.publicReportApproval, status: "queued" } });
      }
    }
    tx.update(ref, { ...quietHoursPatch(window), ...(ownedProcessing && current.type === "private_lesson_report"
      ? { privateReportTransportStartedAt: null } : {}) });
  });
}

async function deferTicketFactTemplateReview(candidate: AlimtalkCandidateDoc, issue: string): Promise<void> {
  await refs.alimtalkCandidate(candidate.candidateId).set({
    status: "reviewed",
    reasonCode: "ticket_fact_template_review",
    lastError: issue,
    updatedAt: nowTimestamp(),
  }, { merge: true });
}

async function deferCandidateForTemplateStatus(candidate: AlimtalkCandidateDoc, issue: string): Promise<void> {
  await refs.alimtalkCandidate(candidate.candidateId).set(
    {
      status: "queued",
      reasonCode: "template_status_retry",
      lastError: issue,
      updatedAt: nowTimestamp(),
    },
    { merge: true },
  );
}

async function markPrivateLessonReportSent(candidate: AlimtalkCandidateDoc): Promise<void> {
  if (candidate.type !== "private_lesson_report") return;
  const recordId = String(candidate.payload?.recordId || candidate.sourceActionKey || "").trim();
  const reportRevision = String(candidate.payload?.reportRevision || "").trim();
  const sentAt = nowTimestamp();
  if (recordId) {
    await db.runTransaction(async (tx) => {
      const ref = refs.privateLessonChartRecord(recordId);
      const snap = await tx.get(ref);
      const record = snap.data();
      if (!record) return;
      const snapshot =
        reportRevision && record.approvedReportSnapshot?.revision === reportRevision
          ? record.approvedReportSnapshot
          : record.approvedReportSnapshot || null;
      tx.set(
        ref,
        {
          gptStatus: "published",
          sentRevision: reportRevision || record.approvedRevision || "",
          sentReportSnapshot: snapshot,
          publicReportApproval: {
            ...(record.publicReportApproval || {}),
            status: "sent",
            candidateId: candidate.candidateId,
            sentAt,
            lastError: null,
          },
          notionSync: {
            ...(record.notionSync || {}),
            status: "pending",
            error: "",
          },
          updatedAt: sentAt,
        },
        { merge: true },
      );
    });
  }
}

async function recommendedMealReportSendabilityIssue(candidate: AlimtalkCandidateDoc): Promise<string> {
  if (candidate.type !== "recommended_meal_report") return "";
  const reportId = String(candidate.payload?.reportId || candidate.sourceActionKey || "").trim();
  const revision = String(candidate.payload?.reportRevision || "").trim();
  if (!reportId || !revision) return "추천식단 reportId 또는 revision 없음";
  const [reportSnap, draftSnap] = await Promise.all([
    db.collection(RECOMMENDED_MEAL_REPORT_COLLECTION).doc(reportId).get(),
    db.collection(RECOMMENDED_MEAL_DRAFT_COLLECTION).doc(reportId).get(),
  ]);
  const report = reportSnap.data();
  const draft = draftSnap.data();
  if (!report || !draft) return "추천식단 승인 문서 없음";
  if (report.publicationStatus === "sent") return RECOMMENDED_MEAL_ALREADY_SENT;
  if (report.approvalStatus !== "approved") return "추천식단 운영자 승인 없음";
  if (String(report.approvedRevision || "") !== revision) return "추천식단 승인 revision 불일치";
  if (String(report.reportRevision || "") !== revision) return "추천식단 현재 revision 불일치";
  if (String(draft.revision || "") !== revision) return "추천식단 초안 revision 변경됨";
  if (String(report.approvedSnapshot?.revision || "") !== revision) return "추천식단 승인 스냅샷 불일치";
  if (!candidate.payload?.shortLinkId) return "추천식단 짧은 링크 없음";
  return "";
}

async function markRecommendedMealReportSent(candidate: AlimtalkCandidateDoc): Promise<void> {
  if (candidate.type !== "recommended_meal_report") return;
  const reportId = String(candidate.payload?.reportId || candidate.sourceActionKey || "").trim();
  const revision = String(candidate.payload?.reportRevision || "").trim();
  if (!reportId) return;
  const sentAt = nowTimestamp();
  await db.runTransaction(async (tx) => {
    const reportRef = db.collection(RECOMMENDED_MEAL_REPORT_COLLECTION).doc(reportId);
    const requestRef = db.collection(RECOMMENDED_MEAL_REQUEST_COLLECTION).doc(reportId);
    const reportSnap = await tx.get(reportRef);
    const report = reportSnap.data();
    if (!report || String(report.approvedRevision || "") !== revision) return;
    tx.set(
      reportRef,
      {
        sentRevision: revision,
        sentSnapshot: report.approvedSnapshot || null,
        approvalStatus: "sent",
        publicationStatus: "sent",
        sentAt,
        lastError: null,
        updatedAt: sentAt,
      },
      { merge: true },
    );
    tx.set(requestRef, { recommendationStatus: "sent", completedAt: sentAt, updatedAt: sentAt }, { merge: true });
  });
}

async function markRecommendedMealReportFailed(candidate: AlimtalkCandidateDoc, message: string): Promise<void> {
  if (candidate.type !== "recommended_meal_report") return;
  const reportId = String(candidate.payload?.reportId || candidate.sourceActionKey || "").trim();
  if (!reportId) return;
  await db
    .collection(RECOMMENDED_MEAL_REPORT_COLLECTION)
    .doc(reportId)
    .set(
      { publicationStatus: "send_failed", lastError: message.slice(0, 500), updatedAt: nowTimestamp() },
      { merge: true },
    );
}

async function lockPrivateLessonReportForSend(candidate: AlimtalkCandidateDoc): Promise<string> {
  if (candidate.type !== "private_lesson_report") return "";
  const recordId = String(candidate.payload?.recordId || candidate.sourceActionKey || "").trim();
  const revision = String(candidate.payload?.reportRevision || "").trim();
  if (!recordId || !revision) return "승인된 리포트 리비전 정보가 없습니다.";
  return db.runTransaction(async (tx) => {
    const candidateRef = refs.alimtalkCandidate(candidate.candidateId);
    const recordRef = refs.privateLessonChartRecord(recordId);
    const requestId = String(candidate.payload?.requestId || recordId);
    const requestRef = refs.privateLessonChartRequest(requestId);
    const [candidateSnap, recordSnap, requestSnap] = await Promise.all([
      tx.get(candidateRef),
      tx.get(recordRef),
      tx.get(requestRef),
    ]);
    const currentCandidate = candidateSnap.data();
    const record = recordSnap.data();
    const chartRequest = requestSnap.data();
    if (currentCandidate?.status !== "processing" || !sameReportLease(currentCandidate, candidate)) return "발송 후보 상태가 변경되었습니다.";
    if (!record || !chartRequest) return "프라이빗 수업 기록을 찾을 수 없습니다.";
    if (chartRequest.status === "cancelled" || chartRequest.cancelledAt) return "취소된 수업입니다.";
    if (!matchesReportApproval(candidate, record, chartRequest)) return "승인된 리포트의 발송 대상이 변경되었습니다.";
    const booking = chartRequest.bookingId ? (await tx.get(refs.booking(chartRequest.bookingId))).data() : undefined;
    if (
      !booking ||
      booking.appStatus !== "reserved" ||
      booking.sessionOrder?.counted === false ||
      ["absent", "late_cancel"].includes(String(booking.attendanceStatus || "")) ||
      /cancel|deleted|inactive/i.test(String(booking.sourceStatus || ""))
    ) {
      return "예약 취소 또는 시간변경 상태를 다시 확인해야 합니다.";
    }
    const scheduleIssue = privateLessonReportScheduleIssue(booking, chartRequest, record);
    if (scheduleIssue) return scheduleIssue;
    if (record.approvedRevision !== revision || record.approvedReportSnapshot?.revision !== revision) {
      return "승인본과 발송 후보의 리비전이 다릅니다.";
    }
    if (currentPrivateLessonReportRevision(record) !== revision) {
      return "승인 후 리포트 내용이 변경되었습니다.";
    }
    tx.set(
      recordRef,
      {
        publicReportApproval: {
          ...(record.publicReportApproval || {}),
          status: "processing",
          candidateId: candidate.candidateId,
          lastError: null,
        },
        updatedAt: nowTimestamp(),
      },
      { merge: true },
    );
    return "";
  });
}

function sameReportLease(current: DispatchCandidate, claimed: DispatchCandidate): boolean {
  return !!claimed.queueLeaseId && current.queueLeaseId === claimed.queueLeaseId &&
    current.type === claimed.type && current.candidateId === claimed.candidateId &&
    current.memberId === claimed.memberId && current.memberPhone === claimed.memberPhone &&
    current.studioId === claimed.studioId && current.templateCode === claimed.templateCode &&
    current.sourceActionKey === claimed.sourceActionKey && stableHash(current.payload) === stableHash(claimed.payload);
}

function matchesReportApproval(row: AlimtalkCandidateDoc, record: PrivateLessonChartRecordDoc,
  request: PrivateLessonChartRequestDoc, recovering = false) {
  const revision = row.payload?.reportRevision;
  return !!revision && row.templateCode === ALIMTALK_TEMPLATES.private_lesson_report.code &&
    row.candidateId === privateLessonReportCandidateId(record.recordId, revision) &&
    row.sourceActionKey === record.recordId && row.payload.recordId === record.recordId &&
    row.payload.requestId === record.requestId && record.requestId === request.requestId &&
    record.bookingId === request.bookingId && record.staffId === request.staffId &&
    !!row.memberId && row.memberId === record.memberId && row.memberId === request.memberId &&
    row.studioId === record.studioId && row.studioId === request.studioId &&
    !!normalizePhone(row.memberPhone) && normalizePhone(row.memberPhone) === normalizePhone(record.memberPhone) &&
    normalizePhone(row.memberPhone) === normalizePhone(request.memberPhone) &&
    !record.sentRevision && !record.publicReportApproval?.sentAt && !record.privateReportTransportCandidateId &&
    record.publicReportApproval?.candidateId === row.candidateId &&
    (recovering ? record.publicReportApproval.status === "failed" : ["queued", "processing"].includes(record.publicReportApproval.status));
}

type ReportLedger = AlimtalkSendDoc & {
  privateReportRecovery?: { lease: string; revision: string; failedAt: AlimtalkSendDoc["updatedAt"];
    checkedAt: AlimtalkSendDoc["updatedAt"] };
};

function freshHistoryCheck(at?: AlimtalkSendDoc["updatedAt"]) {
  const age = Date.now() - (at?.toMillis?.() ?? NaN);
  return age >= 0 && age <= 60_000;
}

function sameUnsentFailure(row: DispatchCandidate, send: ReportLedger) {
  const failureFields = new Set(["studioId", "lastError", "sendId", "memberName", "templateCode", "createdAt",
    "maxAttempts", "memberPhone", "dedupePolicy", "dedupeKey", "candidateId", "nextRunAt", "attempts",
    "createdByUid", "dedupeWindowDays", "memberId", "status", "updatedAt", "privateReportRecovery"]);
  return row.attempts === 1 && row.maxAttempts === 2 && row.privateReportTransportStartedAt === null &&
    !row.sentAt && row.lastError === privateReportIdentityReview && send.status === "failed" &&
    send.lastError === row.lastError && send.attempts === 1 && send.maxAttempts === 2 &&
    send.sendId === row.candidateId && send.candidateId === row.candidateId && send.studioId === row.studioId &&
    send.memberId === row.memberId && send.memberName === row.memberName && send.memberPhone === row.memberPhone &&
    send.createdByUid === row.reviewedByUid && send.templateCode === row.templateCode &&
    send.dedupeKey === alimtalkDedupeKey(row) && send.updatedAt && send.createdAt &&
    Object.keys(send).every(key => failureFields.has(key));
}

// Operator-only, never exported as a callable or invoked by the queue. No new candidate or attempt reset.
export async function recoverUnsentPrivateReport(
  target: { recordId: string; revision: string; bookingId: string; memberId: string; lessonDate: string; failedAtMs: number },
  noProviderHistory: (row: Readonly<AlimtalkCandidateDoc>) => Promise<boolean>,
): Promise<AlimtalkCandidateProcessResult> {
  const blocked = { processed: false, status: "not_claimed" as const };
  const { recordId, revision } = target;
  const id = privateLessonReportCandidateId(recordId, revision);
  const candidateRef = refs.alimtalkCandidate(id);
  const candidate = (await candidateRef.get()).data() as DispatchCandidate | undefined;
  if (!candidate || candidate.type !== "private_lesson_report" || candidate.status !== "failed" ||
      candidate.candidateId !== id || candidate.sourceDate !== target.lessonDate || candidate.sourceDate > todayKst() ||
      candidate.memberId !== target.memberId || candidate.updatedAt?.toMillis() !== target.failedAtMs ||
      !candidate.queueLeaseId || candidate.privateReportTransportStartedAt !== null || candidate.sentAt ||
      candidate.queuedBy !== "auto" || candidate.reviewedByUid !== "staff:private-chart" || !candidate.reviewedAt ||
      candidate.lastError !== privateReportIdentityReview || candidate.payload?.reportRevision !== revision ||
      candidate.templateCode !== ALIMTALK_TEMPLATES.private_lesson_report.code || hasExplicitAlimtalkTestOverride(candidate) ||
      !memberDispatchWindow().allowed || await noProviderHistory(candidate) !== true) return blocked;
  const checkedAt = nowTimestamp();
  const claimed = await db.runTransaction(async tx => {
    const chart = refs.privateLessonChartRecord(recordId), ledger = refs.alimtalkSend(id);
    const row = (await tx.get(candidateRef)).data() as DispatchCandidate | undefined;
    const send = (await tx.get(ledger)).data() as ReportLedger | undefined;
    const record = (await tx.get(chart)).data();
    const request = (await tx.get(refs.privateLessonChartRequest(recordId))).data();
    const approval = record?.publicReportApproval;
    if (!row || !send || !record || !request || !approval || !sameReportLease(row, candidate) ||
        row.status !== "failed" || !row.updatedAt?.isEqual(candidate.updatedAt) || row.sourceDate !== target.lessonDate ||
        row.queuedBy !== candidate.queuedBy || row.reviewedByUid !== candidate.reviewedByUid ||
        !candidate.reviewedAt || !row.reviewedAt?.isEqual(candidate.reviewedAt) || !approval.approvedAt || approval.receipt ||
        approval.lastError !== privateReportIdentityReview || record.bookingId !== target.bookingId ||
        request.lessonDate !== target.lessonDate || record.lessonDate !== target.lessonDate ||
        request.status === "cancelled" || request.cancelledAt || record.sentReportSnapshot ||
        !matchesReportApproval(row, record, request, true) || record.approvedRevision !== revision ||
        record.approvedReportSnapshot?.revision !== revision || currentPrivateLessonReportRevision(record) !== revision ||
        !sameUnsentFailure(row, send) || "privateReportRecovery" in send || hasExplicitAlimtalkTestOverride(row) ||
        row.nextEligibleAt || await alimtalkApprovalClaimIssue(tx, row) || await privateReportRecipientIssue(tx, row)) return null;
    const history = await tx.get(refs.alimtalkCandidates().where("sourceActionKey", "==", recordId));
    if (history.docs.some(doc => doc.id !== id && doc.data().type === "private_lesson_report") ||
        !(await candidateDispatchWindow(row, ref => tx.get(ref))).allowed ||
        !freshHistoryCheck(checkedAt)) return null;
    const lease = randomBytes(16).toString("hex"), updatedAt = nowTimestamp();
    const next = { ...row, status: "processing" as const, queueLeaseId: lease, updatedAt };
    tx.update(db.doc(ledger.path), { privateReportRecovery: { lease, revision, checkedAt,
      priorLease: row.queueLeaseId, status: send.status, attempts: send.attempts, lastError: send.lastError,
      createdAt: send.createdAt, failedAt: send.updatedAt, candidateFailedAt: row.updatedAt } });
    tx.update(candidateRef, { status: next.status, queueLeaseId: lease, updatedAt });
    tx.update(chart, { publicReportApproval: { ...approval, status: "processing" }, updatedAt });
    return next;
  });
  return claimed ? processClaimedCandidateOutcome(claimed) : blocked;
}

async function finalPrivateLessonReportSendabilityIssue(candidate: AlimtalkCandidateDoc,
  tx?: FirebaseFirestore.Transaction): Promise<string> {
  if (candidate.type !== "private_lesson_report") return "";
  const recordId = String(candidate.payload?.recordId || candidate.sourceActionKey || "").trim();
  const requestId = String(candidate.payload?.requestId || recordId).trim();
  const revision = String(candidate.payload?.reportRevision || "").trim();
  const read = <T>(ref: FirebaseFirestore.DocumentReference<T>) => tx ? tx.get(ref) : ref.get();
  const ref = refs.alimtalkCandidate(candidate.candidateId);
  const [candidateSnap, recordSnap, requestSnap] = await Promise.all([
    read(ref), read(refs.privateLessonChartRecord(recordId)), read(refs.privateLessonChartRequest(requestId)),
  ]);
  const currentCandidate = candidateSnap.data();
  const record = recordSnap.data();
  const chartRequest = requestSnap.data();
  if (currentCandidate?.status !== "processing" || !sameReportLease(currentCandidate, candidate) ||
      currentCandidate.privateReportTransportStartedAt) return "발송 직전 후보 상태가 변경되었습니다.";
  if (!record || !chartRequest) return "발송 직전 프라이빗 수업 기록을 찾을 수 없습니다.";
  if (!matchesReportApproval(candidate, record, chartRequest)) return "발송 직전 리포트 대상이 변경되었습니다.";
  if (chartRequest.status === "cancelled" || chartRequest.cancelledAt) return "발송 직전 취소된 수업입니다.";
  const booking = chartRequest.bookingId ? (await read(refs.booking(chartRequest.bookingId))).data() : undefined;
  if (
    !booking ||
    booking.memberId !== candidate.memberId || booking.studioId !== candidate.studioId ||
    (booking as BookingDoc & { archiveBooking?: { isCanonical?: boolean } }).archiveBooking?.isCanonical === false ||
    booking.supersededByBookingId || (booking.memberPhone && normalizePhone(booking.memberPhone) !== normalizePhone(candidate.memberPhone)) ||
    booking.appStatus !== "reserved" ||
    booking.sessionOrder?.counted === false ||
    (booking.lectureDate < todayKst() && booking.attendanceStatus !== "attended") ||
    ["absent", "late_cancel"].includes(String(booking.attendanceStatus || "")) ||
    /cancel|deleted|inactive|stale|missing/i.test(String(booking.sourceStatus || ""))
  ) {
    return "발송 직전 예약 취소 또는 시간변경 상태입니다.";
  }
  const scheduleIssue = privateLessonReportScheduleIssue(booking, chartRequest, record);
  if (scheduleIssue) return `발송 직전 ${scheduleIssue}`;
  if (
    record.publicReportApproval?.status !== "processing" ||
    record.approvedRevision !== revision ||
    record.approvedReportSnapshot?.revision !== revision ||
    currentPrivateLessonReportRevision(record) !== revision
  ) {
    return "발송 직전 승인본 리비전이 변경되었습니다.";
  }
  if (tx) {
    const send = (await tx.get(refs.alimtalkSend(candidate.candidateId))).data() as ReportLedger | undefined;
    if (send || candidate.attempts || currentCandidate.attempts) {
      const proof = send?.privateReportRecovery;
      if (!send || !proof || !sameUnsentFailure(currentCandidate, send) || !sameUnsentFailure(candidate, send) ||
          proof.lease !== (candidate as DispatchCandidate).queueLeaseId || proof.revision !== revision ||
          !send.updatedAt.isEqual(proof.failedAt) || !freshHistoryCheck(proof.checkedAt) || record.publicReportApproval.receipt)
        return "기존 리포트 발송 기록 확인 필요";
    }
    const [recipientIssue, history] = await Promise.all([
      privateReportRecipientIssue(tx, candidate),
      tx.get(refs.alimtalkCandidates().where("sourceActionKey", "==", recordId)),
    ]);
    if (recipientIssue) return recipientIssue;
    if (send && !freshHistoryCheck(send.privateReportRecovery?.checkedAt)) return "기존 리포트 발송 기록 재확인 필요";
    if (history.docs.some(doc => {
      const other = doc.data();
      return other.type === "private_lesson_report" && doc.id !== candidate.candidateId &&
        (other.privateReportTransportStartedAt || other.attempts || other.sentAt || ["processing", "sent"].includes(other.status));
    })) return "이전 리포트 발송 결과 확인 필요";
    assertMemberDispatchAllowed();
    tx.update(ref, { privateReportTransportStartedAt: nowTimestamp() });
    // An ambiguous POST must also block a *different* revision of the same chart.
    tx.update(refs.privateLessonChartRecord(recordId), { privateReportTransportCandidateId: candidate.candidateId });
  }
  return "";
}

export function privateLessonReportScheduleIssue(
  booking: BookingDoc,
  chartRequest: PrivateLessonChartRequestDoc,
  record: PrivateLessonChartRecordDoc,
): string {
  const snapshot = record.approvedReportSnapshot;
  if (!snapshot) return "승인된 리포트 일정 정보가 없습니다.";

  const bookingStart = booking.lectureStartAt?.toMillis?.() || 0;
  const requestStart = chartRequest.lessonStartAt?.toMillis?.() || 0;
  const snapshotStart = snapshot.lessonStartAt?.toMillis?.() || 0;
  const bookingDate = String(booking.lectureDate || "");
  const requestDate = String(chartRequest.lessonDate || "");
  const snapshotDate = String(snapshot.lessonDate || "");
  const memberChanged = Boolean(
    booking.memberId && chartRequest.memberId && booking.memberId !== chartRequest.memberId,
  );
  const staffChanged = booking.staffId && chartRequest.staffId
    ? booking.staffId !== chartRequest.staffId
    : normalizedOperationalName(booking.staffName) !== normalizedOperationalName(chartRequest.staffName);
  const snapshotChanged =
    normalizedOperationalName(snapshot.memberName) !== normalizedOperationalName(record.memberName) ||
    normalizedOperationalName(snapshot.staffName) !== normalizedOperationalName(record.staffName);

  if (
    booking.bookingId !== chartRequest.bookingId ||
    memberChanged ||
    staffChanged ||
    !bookingDate ||
    bookingDate !== requestDate ||
    requestDate !== snapshotDate ||
    !bookingStart ||
    bookingStart !== requestStart ||
    requestStart !== snapshotStart ||
    snapshotChanged
  ) {
    return "예약의 날짜·시간·강사가 승인본과 달라 재승인이 필요합니다.";
  }
  return "";
}

function normalizedOperationalName(value: unknown): string {
  return String(value || "").normalize("NFKC").replace(/[\s·._-]+/g, "").toLowerCase();
}

async function markPrivateLessonReportFailed(candidate: AlimtalkCandidateDoc, message: string): Promise<void> {
  if (candidate.type !== "private_lesson_report") return;
  const recordId = String(candidate.payload?.recordId || candidate.sourceActionKey || "").trim();
  if (!recordId) return;
  await db.runTransaction(async tx => {
    const ref = refs.privateLessonChartRecord(recordId);
    const record = (await tx.get(ref)).data();
    if (!record || record.publicReportApproval?.candidateId !== candidate.candidateId ||
        record.approvedRevision !== candidate.payload?.reportRevision || record.publicReportApproval.status === "sent") return;
    tx.set(ref, { publicReportApproval: { ...record.publicReportApproval, status: "failed", lastError: message },
      updatedAt: nowTimestamp() }, { merge: true });
  });
}

async function processClaimedHoldingNotice(candidate: AlimtalkCandidateDoc): Promise<AlimtalkCandidateProcessResult> {
  try {
    const result = await sendHoldingNotice(candidate);
    return { processed: true, status: "sent", solapiMessageId: result.messageId };
  } catch (error) {
    if (isMemberDispatchDeferred(error)) {
      await deferMemberDispatchCandidate(candidate, { reason: error.message, nextAllowedAt: error.nextAllowedAt }, true);
      const detail = quietDispatchErrorDetail(error);
      return { processed: true, status: "deferred", lastError: detail,
        nextEligibleAt: detail === error.message ? error.nextAllowedAt : null };
    }
    const message = errorMessage(error);
    // The holding dispatcher owns attempted outcomes. Never let generic retry bookkeeping overwrite it.
    const claim = await db.collection(HOLDING_NOTICE_CLAIM_COLLECTION).doc(candidate.candidateId).get();
    if (!claim.exists) {
      await db.runTransaction(async tx => {
        const ref = refs.alimtalkCandidate(candidate.candidateId);
        const current = (await tx.get(ref)).data();
        const durable = await tx.get(claim.ref);
        if (!durable.exists && current?.status === "processing" && current.attempts === 0) {
          tx.update(ref, { status: "reviewed", queuedBy: null, holdingApprovalSnapshot: null,
            reviewedByUid: null, reviewedAt: null, lastError: message, updatedAt: nowTimestamp() });
        }
      });
    }
    logger.warn("Holding dispatch stopped without automatic replay", { candidateId: candidate.candidateId, error: message });
    return { processed: true, status: claim.exists ? "failed" : "deferred", lastError: message };
  }
}

export async function claimCandidate(candidate: AlimtalkCandidateDoc, readNative?: NativeHoldingReader,
  scheduledReturning = false): Promise<AlimtalkCandidateDoc | null> {
  return db.runTransaction(async (tx) => {
    const ref = refs.alimtalkCandidate(candidate.candidateId);
    const snap = await tx.get(ref);
    const current = snap.data();
    if (!current) return null;
    if (candidate.type === "private_lesson_report" || current.type === "private_lesson_report") {
      // Only this version installs an explicit null before transport. Legacy processing is ambiguous.
      const strandedBeforePost = current.status === "processing" &&
        current.privateReportTransportStartedAt === null && isStaleProcessing(current);
      if (candidate.type !== current.type || current.candidateId !== candidate.candidateId ||
          !current.updatedAt?.isEqual(candidate.updatedAt) || (current.status !== "queued" && !strandedBeforePost) ||
          current.privateReportTransportStartedAt || current.sentAt || current.attempts ||
          (await tx.get(refs.alimtalkSend(current.candidateId))).exists) return null;
    }
    const confirmationRegistration = current.type === "instructor_lesson_confirmation" ? String(current.payload?.registrationId || "") : "";
    if (/^ilr_[a-f0-9]{24}$/.test(confirmationRegistration)
      && (await tx.get(returningConfirmationTransportRef(confirmationRegistration))).exists) {
      if (current.status === "queued" || (current.status === "processing" && isStaleProcessing(current))) {
        tx.update(ref, { status: "reviewed", queueLeaseId: null, reasonCode: "instructor_confirmation_transport_review",
          lastError: "최초 전송 선점 기록이 있어 기존 SOLAPI 결과 확인이 필요합니다. 재전송하지 않습니다.", updatedAt: nowTimestamp() });
      }
      return null;
    }
    if (readNative && !validLongAbsenceNativeTarget(current)) return null;
    if (needsNativeHolding(current)) {
      if (!readNative || !validLongAbsenceNativeTarget(current) || longAbsenceQueuePreflight(current as DispatchCandidate)
        || (await tx.get(refs.alimtalkSend(current.candidateId))).exists) return null;
    }
    const signup = /^ilr_[a-f0-9]{24}$/.test(confirmationRegistration)
      ? await inspectSignup(tx, db, current, isFirstReturningConfirmation(current)) : {kind:"legacy"} as const;
    if (signup.kind === "wait") return null;
    if (signup.kind === "cancelled") {
      if (current.status === "queued") tx.update(ref,{status:"skipped",reasonCode:"archive_sign_cancelled",updatedAt:nowTimestamp()});
      return null;
    }
    if (signup.kind === "hold") {
      if (current.status === "queued") {
        tx.update(ref, {status:"reviewed",reasonCode:"archive_sign_review_required",
          lastError:"가입서 발급 전 회원·원장·기존 서명 대조 필요",updatedAt:nowTimestamp()});
        tx.update(db.doc("instructorLessonRegistrations/"+confirmationRegistration), {
          status:"action_required",nextAction:"통합 안내 보류 · 회원·원장·서명 이력 대조 필요",updatedAt:nowTimestamp()});
      }
      return null;
    }
    const window = await candidateDispatchWindow(current, ref => tx.get(ref));
    const nightReturning = !window.allowed && signup.kind !== "combined" && !(current as any).combinedClaim && scheduledReturning && isFirstReturningConfirmation(current)
      && await mayQueueFirstReturningConfirmation(current, tx);
    if (!window.allowed && !nightReturning) {
      if (current.status === "queued") tx.update(db.doc(ref.path), quietHoursPatch(window));
      return null;
    }
    const nextEligibleAt = (current as DispatchCandidate).nextEligibleAt;
    if (nextEligibleAt != null && !(Date.parse(nextEligibleAt) <= Date.now())
      && !(nightReturning && nextEligibleAt === window.nextAllowedAt && current.reasonCode === window.reason)) return null;
    if (isHoldingNoticeCandidate(current)) {
      // Only a manager-authenticated queued review may capture an approval binding.
      // Processing/attempted rows are never automatically reclaimed for this action.
      if (current.status === "processing" && isStaleProcessing(current)) {
        const claim = await tx.get(db.collection(HOLDING_NOTICE_CLAIM_COLLECTION).doc(current.candidateId));
        const send = await tx.get(refs.alimtalkSend(current.candidateId));
        const recovery = holdingRecoveryPatch(current, Date.now(), claim.exists, send.exists);
        if (recovery) tx.update(ref, { ...recovery, updatedAt: nowTimestamp() });
        return null;
      }
      const config = (await tx.get(db.doc(HOLDING_NOTICE_SETTINGS))).data();
      if (!holdingAutomationEnabled(config)) return null;
      if (current.status !== "queued") return null;
      const next = { ...current, status: "processing" as const,
        queueLeaseId: randomBytes(16).toString("hex"), updatedAt: nowTimestamp() };
      if (holdingClaimIssue(next)) return null;
      const source = (await tx.get(db.collection(HOLDING_NOTICE_SOURCE_COLLECTION).doc(String(current.payload?.holdingSourceId)))).data();
      const observed = Date.parse(source?.observedAt || "");
      if (!source || source.identityVerified !== true || source.sourceVersion !== current.payload?.holdingSourceVersion) {
        const cancelled = source?.identityVerified === true && source.holds?.some((hold: any) =>
          hold.id === current.payload?.holdId && hold.status === "cancelled");
        tx.update(ref, { status: cancelled ? "skipped" : "reviewed", queuedBy: null,
          holdingApprovalSnapshot: null, reviewedByUid: null, reviewedAt: null,
          reasonCode: cancelled ? "holding_cancelled" : "holding_source_changed_review_required", updatedAt: nowTimestamp() });
        return null;
      }
      if (!Number.isFinite(observed) || observed > Date.now() || Date.now() - observed > 15 * 60_000 ||
        observed <= (current.createdAt?.toMillis?.() || Infinity)) return null;
      const claim = await tx.get(db.collection(HOLDING_NOTICE_CLAIM_COLLECTION).doc(current.candidateId));
      const send = await tx.get(refs.alimtalkSend(current.candidateId));
      if ((claim.exists || send.exists) && holdingDeferredPretransportIssue(claim.data(), send.data(), current, Date.now())) return null;
      tx.update(ref, next);
      return next;
    }
    if (isMembershipWelcomeCandidate(current)) {
      const settings = await tx.get(db.doc(MEMBERSHIP_AUTOMATION_SETTINGS));
      if (!membershipAutomationEnabled(settings.data())) return null;
      // Never coerce missing attempts to zero or start work before fresh native readback.
      if (membershipWelcomeClaimIssue(current)) return null;
      const sourceId = String(current.payload?.sourceContractId || "");
      if (!/^[a-f0-9]{64}$/.test(sourceId)) return null;
      const source = await tx.get(db.collection(MEMBERSHIP_CONTRACT_COLLECTION).doc(sourceId));
      if (!source.exists || membershipWelcomeReadbackIssue(source.data()!, new Date(), current)) return null;
    }
    if (current.status === "processing" && !isStaleProcessing(current)) return null;
    if (!["queued", "processing"].includes(current.status)) return null;
    if (isTicketExpiryNotice(current.type) && !(current as DispatchCandidate).ticketExpiryQueueGuarded
      && (current.status === "processing" || (current.attempts || 0) > 0 || current.reasonCode === "ticket_expiry_legacy_transport_review")) {
      tx.update(ref, { status: "reviewed", queuedBy: null, reasonCode: "ticket_expiry_legacy_transport_review",
        lastError: "이전 만료 안내 발송 결과 확인 필요", updatedAt: nowTimestamp() });
      return null;
    }
    if (isTicketFactNotice(current.type)) {
      if (current.sourceDate !== todayKst()) {
        // Close only a provably unattempted queued notice; ambiguous transport stays untouched.
        if (current.status === "queued" && !current.attempts && !current.sentAt
          && !(await tx.get(refs.alimtalkSend(current.candidateId))).exists) {
          tx.update(ref, { status: "reviewed", queuedBy: null, reasonCode: "ticket_notice_native_day_closed",
            lastError: "기준일 내 원본·발송 검증 미완료: 재발송 없이 확인 필요", updatedAt: nowTimestamp() });
        }
        return null;
      }
      if (!await ticketNoticeProof(current, NATIVE_TRANSPORT_AGE_MS, tx)) {
        // Keep the exact approved snapshot eligible for a later same-day native observation.
        if (current.status === "queued" && current.reasonCode !== "ticket_notice_native_proof_pending")
          tx.update(ref, { reasonCode: "ticket_notice_native_proof_pending",
            lastError: "스튜디오메이트 최신 수강권 원본 확인 대기", updatedAt: nowTimestamp() });
        return null;
      }
    }
    const approvalIssue = await alimtalkApprovalClaimIssue(tx, current);
    if (approvalIssue) {
      tx.set(ref, {
        status: "reviewed",
        reasonCode: approvalIssue,
        lastError: "현재 수신자와 발송 내용에 대한 별도 승인이 필요합니다.",
        updatedAt: nowTimestamp(),
      }, { merge: true });
      return null;
    }
    if ((current.attempts || 0) >= (current.maxAttempts || 2)) {
      tx.set(
        ref,
        {
          status: "failed",
          maxAttempts: current.maxAttempts || 2,
          lastError: current.lastError || "발송 실패 재시도 한도 초과",
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
      return null;
    }
    const next = {
      ...current,
      status: "processing" as const,
      ...(signup.kind === "combined" ? { combinedClaim: signup.reserve() } : {}),
      ...(isTicketExpiryNotice(current.type) ? { ticketExpiryQueueGuarded: true } : {}),
      ...(current.type === "private_lesson_report" ? { privateReportTransportStartedAt: null } : {}),
      attempts: current.attempts || 0,
      maxAttempts: current.maxAttempts || 2,
      queueLeaseId: randomBytes(16).toString("hex"),
      updatedAt: nowTimestamp(),
    };
    tx.set(ref, next, { merge: true });
    return next;
  });
}

function isStaleProcessing(candidate: AlimtalkCandidateDoc): boolean {
  const updatedAt = candidate.updatedAt?.toMillis?.() || 0;
  return updatedAt > 0 && Date.now() - updatedAt >= PROCESSING_STALE_MS;
}

export async function sendSolapiAlimtalk(
  candidate: AlimtalkCandidateDoc,
  readNative?: NativeHoldingReader,
  scheduledReturning = false,
): Promise<{ messageId: string; variables: Record<string, string>; providerTemplateCode?: string }> {
  if (!(scheduledReturning && isFirstReturningConfirmation(candidate))) await assertCandidateDispatchAllowed(candidate);
  if (needsNativeHolding(candidate)) {
    if (!readNative || !validLongAbsenceNativeTarget(candidate)) throw new LongAbsenceHoldingBlock(HOLDING_READER_REQUIRED);
    return sendSolapiMessage(candidate, readNative);
  }
  if (isHoldingNoticeCandidate(candidate)) return sendHoldingNotice(candidate);
  if (candidate.type === "membership_welcome" || candidate.templateCode === MEMBERSHIP_WELCOME_TEMPLATE.templateId) {
    return sendMembershipWelcome(candidate, () => sendSolapiMessage(candidate));
  }
  return sendSolapiMessage(candidate, undefined, scheduledReturning);
}

async function sendSolapiMessage(candidate: AlimtalkCandidateDoc, readNative?: NativeHoldingReader, scheduledReturning = false): Promise<{ messageId: string; variables: Record<string, string>; providerTemplateCode?: string }> {
  if (needsNativeHolding(candidate) && !readNative) throw new LongAbsenceHoldingBlock(HOLDING_READER_REQUIRED);
  const to = normalizePhone(candidate.memberPhone);
  if (!to) throw new Error("member phone is empty");
  if (!candidate.templateCode) throw new Error("templateCode is empty");
  // Membership dispatch already checked the full uncached provider contract before its durable claim.
  if (isTicketFactReplacementCode(candidate.templateCode)) {
    const readiness = await alimtalkTemplateReadiness(candidate.templateCode);
    const issue = ticketFactTemplateIssue(candidate, readiness.state) || ticketFactPayloadIssue(candidate);
    if (!readiness.approved || issue) throw new Error(issue || TICKET_NOTICE_POLICY.pendingReason + " 승인 원문 확인 필요");
  } else if (candidate.type !== "membership_welcome" && !(await isAlimtalkTemplateApproved(candidate.templateCode)))
    throw new Error(`template is not approved: ${candidate.templateCode}`);

  const variables = await templateVariables(candidate);
  const body = {
    messages: [
      {
        to,
        type: "ATA",
        kakaoOptions: {
          pfId: ALIMTALK_TEMPLATE_CHANNEL_IDS[candidate.templateCode] || solapiPfid.value(),
          templateId: candidate.templateCode,
          disableSms: true,
          variables,
        },
      },
    ],
    strict: true,
    allowDuplicates: false,
    showMessageList: true,
  };

  const options = {
    method: "POST",
    headers: {
      Authorization: solapiAuthHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  };
  await assertMemberDispatchRequestAllowed({ db }, candidate);
  if (candidate.type === "instructor_lesson_confirmation") {
    try {
      const allocationIssue = await instructorLessonConfirmationAllocationSendabilityIssue(candidate);
      if (allocationIssue) throw new InstructorOrderAttendeePreflightError(allocationIssue);
    } catch (error) {
      if (error instanceof InstructorOrderAttendeePreflightError) throw error;
      throw new InstructorOrderAttendeePreflightError("instructor_order_attendee_source_read_failed");
    }
  }
  const combined = candidate.type === "instructor_lesson_confirmation" &&
    !!(candidate as AlimtalkCandidateDoc & {combinedClaim?: string}).combinedClaim;
  if (combined) {
    if (!isFirstReturningConfirmation(candidate)) throw new Error("통합 예약 안내 최초 발송 대상 확인 필요");
    assertMemberDispatchAllowed();
  }
  if (candidate.type === "instructor_lesson_confirmation" && isFirstReturningConfirmation(candidate)) {
    const nightSourceVerified = await claimReturningConfirmationTransport(candidate, scheduledReturning);
    if (!nightSourceVerified) assertMemberDispatchAllowed();
  } else {
    await assertCandidateDispatchAllowed(candidate, true);
  }
  if (combined) {
    return sendCombined({db, c:candidate, channel:ALIMTALK_TEMPLATE_CHANNEL_IDS[candidate.templateCode],
      authorization:solapiAuthHeader, variables, windowCheck:()=>assertMemberDispatchAllowed()});
  }
  if (isTicketExpiryNotice(candidate.type)) {
    const releaseProvenUnsent = await claimTicketExpiryTransport(candidate);
    try {
      await assertCandidateDispatchAllowed(candidate, true);
    } catch (error) {
      if (isMemberDispatchDeferred(error)) await releaseProvenUnsent?.();
      throw error;
    }
  }
  if (isTicketFactNotice(candidate.type)) {
    await claimNativeTicketNoticeTransport(candidate);
    assertMemberDispatchAllowed();
  }
  if (needsNativeHolding(candidate)) await assertLongAbsenceNativeTransport(candidate, readNative);
  if (candidate.type === "private_lesson_report") {
    const issue = await db.runTransaction(tx => finalPrivateLessonReportSendabilityIssue(candidate, tx));
    if (issue) throw new Error(issue);
    assertMemberDispatchAllowed();
  }
  try {
    const response = await fetch(SOLAPI_SEND_URL, candidate.type === "long_absence" || candidate.type === "private_lesson_report"
      ? { ...options, signal: AbortSignal.timeout(20_000) } : options);
    const result = (await response.json().catch(() => ({}))) as SolapiSendResponse;
    if (!response.ok) {
      throw new Error(result.errorMessage || result.message || `SOLAPI ${response.status}`);
    }
    if (Array.isArray(result.failedMessageList) && result.failedMessageList.length) {
      throw new Error(result.failedMessageList[0]?.statusMessage || "SOLAPI rejected message");
    }
    if (candidate.type === "long_absence" && (result.messageList?.length !== 1 || !result.messageList[0]?.messageId))
      throw new Error("long_absence_provider_receipt_unverified");
    if (candidate.type === "private_lesson_report" && (result.messageList?.length !== 1 || !result.messageList[0]?.messageId))
      throw new Error("private_report_provider_receipt_unverified");
    return {
      messageId: result.messageList?.[0]?.messageId || result.groupInfo?.groupId || "",
      variables,
    };
  } catch (error) {
    // A typed error from an invoked provider is no longer proof that no POST occurred.
    if (error instanceof TicketExpiryTransportBlocked || error instanceof TicketNoticeNativeTransportBlocked || isMemberDispatchDeferred(error) || error instanceof MemberDispatchRequestBlockedError
      || error instanceof InstructorOrderAttendeePreflightError || error instanceof LongAbsenceHoldingBlock)
      throw new Error("member_dispatch_error_after_transport_started", { cause: error });
    throw error;
  }
}

async function assertLongAbsenceNativeTransport(candidate: DispatchCandidate, readNative?: NativeHoldingReader): Promise<void> {
  if (!readNative || !validLongAbsenceNativeTarget(candidate) || !candidate.queueLeaseId)
    throw new LongAbsenceHoldingBlock(HOLDING_UNVERIFIED);
  const began = Date.now();
  let result: Awaited<ReturnType<NativeHoldingReader>>;
  try {
    result = await readNative({ studioId: candidate.studioId, memberId: candidate.memberId,
      memberName: candidate.memberName, memberPhone: normalizePhone(candidate.memberPhone) });
  } catch {
    throw new LongAbsenceHoldingBlock(HOLDING_UNVERIFIED);
  }
  const observed = Date.parse(result?.observedAt || "");
  const checkFresh = () => {
    const now = Date.now();
    if (!validLongAbsenceNativeTarget(candidate) || !Number.isFinite(observed) || observed < began
      || observed > now || now - observed > NATIVE_HOLDING_MAX_AGE_MS) throw new LongAbsenceHoldingBlock(HOLDING_UNVERIFIED);
  };
  checkFresh();
  if (result.status === "holding") throw new LongAbsenceHoldingBlock(HOLDING_ACTIVE);
  if (result.status !== "clear") throw new LongAbsenceHoldingBlock(HOLDING_UNVERIFIED);
  // The hourly runner can see newer attendance, bookings or a new pass cycle than the daily candidate.
  const sourceIssue = await longAbsenceCandidateSendabilityIssue(candidate).catch(() => null);
  if (sourceIssue === null) throw new LongAbsenceHoldingBlock(HOLDING_UNVERIFIED);
  if (sourceIssue) throw new LongAbsenceHoldingBlock(ABSENCE_SOURCE_CHANGED);
  try {
    await db.runTransaction(async tx => {
      const ref = refs.alimtalkCandidate(candidate.candidateId);
      const current = (await tx.get(ref)).data() as DispatchCandidate | undefined;
      const send = await tx.get(refs.alimtalkSend(candidate.candidateId));
      if (!sameLongAbsenceLease(current, candidate) || send.exists || current.longAbsenceTransportStartedAt != null
        || await alimtalkApprovalClaimIssue(tx, current)) throw new LongAbsenceHoldingBlock(HOLDING_UNVERIFIED);
      // A crashed or ambiguous prior-day POST may have reached Solapi without a receipt.
      // The same member may have a brand new daily row; do not let it bypass the 14-day window.
      const day = Date.parse(`${current.sourceDate}T00:00:00+09:00`);
      const priorRefs = Array.from({ length: 14 }, (_, index) => {
        const date = new Date(day - (index + 1) * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
        return refs.alimtalkCandidate(`long_absence_${current.memberId}_${date}`);
      });
      const prior = await tx.getAll(...priorRefs);
      const transportEvidence = prior.filter((snap) => {
        const row = snap.data() as DispatchCandidate | undefined;
        return row && row.memberId === current.memberId && row.studioId === current.studioId
          && needsNativeHolding(row) && (row.longAbsenceTransportStartedAt != null || row.status === "processing"
            || row.status === "sent" || Boolean(row.attempts) || row.longAbsenceReceiptReviewRequired === true
            || row.reasonCode === longAbsenceTransportReview.reasonCode);
      });
      if (transportEvidence.length) {
        const priorSends = await tx.getAll(...transportEvidence.map(snap => refs.alimtalkSend(snap.id)));
        const confirmed = priorSends.some(snap => {
          const receipt = snap.data();
          return receipt?.status === "done" && receipt.candidateId === snap.id && receipt.studioId === current.studioId
            && receipt.memberId === current.memberId && receipt.templateCode === current.templateCode
            && typeof receipt.solapiMessageId === "string" && Boolean(receipt.solapiMessageId.trim());
        });
        if (confirmed) throw new LongAbsenceHoldingBlock(ABSENCE_RECENT_RECEIPT);
        throw new LongAbsenceHoldingBlock(LONG_ABSENCE_PRIOR_RECEIPT_UNVERIFIED);
      }
      checkFresh();
      assertMemberDispatchAllowed();
      tx.update(ref, {
        longAbsenceNativeCheckedAt: new Date(observed).toISOString(),
        longAbsenceTransportStartedAt: nowTimestamp(),
        updatedAt: nowTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof LongAbsenceHoldingBlock || isMemberDispatchDeferred(error)) throw error;
    throw new LongAbsenceHoldingBlock(HOLDING_UNVERIFIED);
  }
  checkFresh();
  assertMemberDispatchAllowed();
}

export function solapiAuthHeader(): string {
  const apiKey = solapiApiKey.value();
  const apiSecret = solapiApiSecret.value();
  const dateTime = new Date().toISOString();
  const salt = randomBytes(16).toString("hex");
  const signature = createHmac("sha256", apiSecret)
    .update(dateTime + salt)
    .digest("hex");
  return `HMAC-SHA256 apiKey=${apiKey}, date=${dateTime}, salt=${salt}, signature=${signature}`;
}

async function templateVariables(candidate: AlimtalkCandidateDoc): Promise<Record<string, string>> {
  if (candidate.type === "membership_welcome") return { "#{이름}": candidate.memberName };
  if (isTicketFactReplacementCode(candidate.templateCode)) return ticketFactReplacementVariables(candidate);
  const payload = candidate.payload || {};
  const memberName = String(payload.memberName || candidate.memberName || "");
  const surveyId = String(payload.surveyId || payload.responseId || "");
  const accessToken = String(payload.accessToken || "");
  const managementNumber = normalizeInstructorLessonManagementNumber(
    String(payload.managementNumber || payload.materialNumber || payload.archiveMethodId || ""),
  );
  const shortLinkId = await shortLinkIdForCandidate(candidate, surveyId, accessToken, managementNumber);
  const reportLinkId = await reportLinkIdForCandidate(candidate);
  const inbodyLinkId = await inbodyLinkIdForCandidate(candidate);
  return {
    "#{이름}": memberName,
    "#{회원명}": String(payload.memberName || candidate.memberName || ""),
    "#{회차}": String(payload.sessionLabel || payload.sessionNumberText || ""),
    "#{수업일시}": String(payload.lessonDateTime || payload.lessonDate || ""),
    "#{강사명}": String(payload.staffName || payload.instructorName || ""),
    "#{예약주차}": String(payload.reservationWeek || payload.weekLabel || ""),
    "#{남은일수}": String(payload.remainingDays ?? ""),
    "#{수강권명}": String(payload.ticketName || payload.ticket || ""),
    "#{잔여횟수}": String(payload.remainingCount ?? ""),
    "#{만료일}": String(payload.expiresAt || payload.expiryDate || payload.expireDate || ""),
    "#{미방문일수}": String(payload.absenceDays || payload.daysSinceLastVisit || ""),
    "#{마지막출석일}": String(payload.lastAttendanceDateText || payload.lastAttendanceDate || ""),
    "#{설문ID}": surveyId,
    "#{접근토큰}": accessToken,
    "#{관리번호}": managementNumber,
    "#{수업일}": String(payload.lessonDateText || payload.lessonDate || ""),
    "#{수업시간}": String(payload.lessonTimeText || ""),
    "#{수업구성}": String(payload.lessonComposition || ""),
    "#{링크ID}": shortLinkId,
    "#{주차링크ID}": String(payload.parkingLinkId || ""),
    "#{리포트링크ID}": reportLinkId,
    "#{인바디링크ID}": inbodyLinkId,
  };
}

async function safeSyncInstructorLessonConfirmationOutcome(
  candidate: AlimtalkCandidateDoc,
  outcome: Parameters<typeof syncInstructorLessonConfirmationOutcome>[1],
): Promise<void> {
  try {
    await syncInstructorLessonConfirmationOutcome(candidate, outcome);
  } catch (error) {
    logger.error("instructor lesson confirmation outcome sync failed", {
      candidateId: candidate.candidateId,
      error: errorMessage(error),
    });
  }
}

async function inbodyLinkIdForCandidate(candidate: AlimtalkCandidateDoc): Promise<string> {
  const existing = String(candidate.payload?.inbodyLinkId || "");
  if (existing) return existing;
  if (candidate.type !== "private_lesson_report") return "";
  const targetUrl = (await latestInbodyReportUrlForCandidate(candidate)) || inbodyNoDataUrl(candidate.memberName);
  const link = await ensureShortLink({
    type: "inbody_report",
    targetUrl,
    sourceId: `${candidate.candidateId}_inbody`,
  });
  const links = { inbodyLinkId: link.linkId, inbodyShortUrl: link.shortUrl, inbodyReportUrl: targetUrl,
    inbodyReportStatus: targetUrl.includes("status=no-data") ? "no_data" : "found" };
  await refs.alimtalkCandidate(candidate.candidateId).set({ payload: links, updatedAt: nowTimestamp() }, { merge: true });
  Object.assign(candidate.payload, links);
  return link.linkId;
}

async function latestInbodyReportUrlForCandidate(candidate: AlimtalkCandidateDoc): Promise<string> {
  const explicit = String(candidate.payload?.inbodyReportUrl || candidate.payload?.latestInbodyReportUrl || "");
  if (explicit) return explicit;
  const rows: Array<{ testAtMs: number; memberReportUrl: string }> = [];
  const byMemberId = candidate.memberId
    ? await db.collection("inbodyWebhookEvents").where("matchedMemberId", "==", candidate.memberId).limit(20).get()
    : null;
  for (const doc of byMemberId?.docs || []) {
    const data = doc.data();
    const memberReportUrl = String(data.memberReportUrl || "");
    if (!memberReportUrl || data.memberReportStatus !== "synced") continue;
    rows.push({ testAtMs: data.testAt?.toMillis?.() || 0, memberReportUrl });
  }
  const phone = normalizePhone(candidate.memberPhone);
  const byPhone = phone
    ? await db.collection("inbodyWebhookEvents").where("userToken", "==", phone).limit(20).get()
    : null;
  for (const doc of byPhone?.docs || []) {
    const data = doc.data();
    const memberReportUrl = String(data.memberReportUrl || "");
    if (!memberReportUrl || data.memberReportStatus !== "synced") continue;
    rows.push({ testAtMs: data.testAt?.toMillis?.() || 0, memberReportUrl });
  }
  rows.sort((a, b) => b.testAtMs - a.testAtMs);
  return rows[0]?.memberReportUrl || "";
}

function inbodyNoDataUrl(memberName: string): string {
  const url = new URL("https://in.archivepilates.com/reports/inbody-members/");
  url.searchParams.set("status", "no-data");
  if (memberName) url.searchParams.set("member", memberName);
  return url.toString();
}

async function reportLinkIdForCandidate(candidate: AlimtalkCandidateDoc): Promise<string> {
  const existing = String(candidate.payload?.reportLinkId || "");
  if (existing) return existing;
  const publicReportUrl = String(candidate.payload?.publicReportUrl || "");
  if (!["private_lesson_report", "inbody_report"].includes(candidate.type) || !publicReportUrl) return "";
  const link = await ensureShortLink({
    type: candidate.type === "inbody_report" ? "inbody_report" : "private_report",
    targetUrl: publicReportUrl,
    sourceId: candidate.candidateId,
  });
  const links = { reportLinkId: link.linkId, reportShortUrl: link.shortUrl };
  await refs.alimtalkCandidate(candidate.candidateId).set({
    payload: candidate.type === "private_lesson_report" ? links : { ...candidate.payload, ...links },
    updatedAt: nowTimestamp(),
  }, { merge: true });
  if (candidate.type === "private_lesson_report") Object.assign(candidate.payload, links);
  return link.linkId;
}

async function shortLinkIdForCandidate(
  candidate: AlimtalkCandidateDoc,
  surveyId: string,
  accessToken: string,
  managementNumber: string,
): Promise<string> {
  const existing = String(candidate.payload?.shortLinkId || "");
  if (candidate.type === "private_survey" && surveyId && accessToken) {
    const link = await ensureShortLink({
      type: "private_survey",
      targetUrl: privateSurveyTargetUrl(surveyId, accessToken),
      sourceId: candidate.candidateId,
    });
    if (existing !== link.linkId || String(candidate.payload?.shortUrl || "") !== link.shortUrl) {
      await refs.alimtalkCandidate(candidate.candidateId).set(
        {
          payload: { ...candidate.payload, shortLinkId: link.linkId, shortUrl: link.shortUrl },
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
    }
    return link.linkId;
  }
  if (candidate.type === "group_survey" && surveyId && accessToken) {
    const link = await ensureShortLink({
      type: "group_survey",
      targetUrl: groupSurveyTargetUrl(surveyId, accessToken),
      sourceId: candidate.candidateId,
    });
    if (existing !== link.linkId || String(candidate.payload?.shortUrl || "") !== link.shortUrl) {
      await refs.alimtalkCandidate(candidate.candidateId).set(
        {
          payload: { ...candidate.payload, shortLinkId: link.linkId, shortUrl: link.shortUrl },
          updatedAt: nowTimestamp(),
        },
        { merge: true },
      );
    }
    return link.linkId;
  }
  if (existing) return existing;
  if (candidate.type === "instructor_lesson_material" && managementNumber) {
    const link = await ensureShortLink({
      type: "method_material",
      targetUrl: methodMaterialTargetUrl(managementNumber),
      sourceId: candidate.candidateId,
    });
    await refs.alimtalkCandidate(candidate.candidateId).set(
      {
        payload: { ...candidate.payload, shortLinkId: link.linkId, shortUrl: link.shortUrl },
        updatedAt: nowTimestamp(),
      },
      { merge: true },
    );
    return link.linkId;
  }
  return "";
}

function privateSurveyTargetUrl(surveyId: string, accessToken: string): string {
  const url = new URL("https://in.archivepilates.com/privateSurvey");
  url.searchParams.set("id", surveyId);
  url.searchParams.set("token", accessToken);
  return url.toString();
}

function groupSurveyTargetUrl(surveyId: string, accessToken: string): string {
  const url = new URL("https://in.archivepilates.com/groupSurvey");
  url.searchParams.set("id", surveyId);
  url.searchParams.set("token", accessToken);
  return url.toString();
}

function methodMaterialTargetUrl(managementNumber: string): string {
  return `https://in.archivepilates.com/method/${encodeURIComponent(managementNumber)}`;
}

interface SolapiSendResponse {
  message?: string;
  errorMessage?: string;
  failedMessageList?: Array<{ statusMessage?: string }>;
  messageList?: Array<{ messageId?: string }>;
  groupInfo?: { groupId?: string };
}
