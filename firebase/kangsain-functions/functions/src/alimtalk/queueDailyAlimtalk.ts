import { logger } from "firebase-functions";
import { DEFAULT_STUDIO_ID } from "../config/constants";
import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import type { AlimtalkCandidateDoc } from "../types/models";
import { nowTimestamp, todayKst } from "../utils/date";
import { autoSendabilityIssue } from "./eligibility";
import { isUnattemptedTicketFactDraft, rebuildAlimtalkCandidatesForRange } from "./rebuildAlimtalkCandidates";
import { approvalQueueEligibilityIssue, requireApprovalForLargeAlimtalkBatch } from "./approvalGate";
import { longAbsencePreApprovalIssue } from "./longAbsenceApprovalGuard";
import { alimtalkApprovalId, alimtalkApprovalSnapshotKey, usesAlimtalkBatchApproval } from "./approvalPolicy";
import { alimtalkApprovalClaimIssue, approvalCandidateBinding, readApprovalBatches } from "./approvalStore";
import { privateSurveySendabilityIssue } from "./privateSurveySendGuard";
import { renewalCandidateSendabilityIssue } from "./renewalSendGuard";
import { isTicketFactNotice } from "./ticketNoticePolicy";
import { screenNativeTicketNotices } from "./ticketNoticeNativeGuard";
import { selectDailyAlimtalkCandidates } from "./dailyCandidateSelection";
import {
  prepareInstructorLessonSampleApprovals,
  splitInstructorLessonCandidates,
  type InstructorLessonSampleApprovalSummary,
} from "./instructorLessonSampleApproval";

// The Mac reader runs hourly, so its verified receipt may follow the 11:30
// roster. Reuse the existing queue tick to create a *pending* approval only.
export function lateLongAbsenceApprovalWindow(now: Date): boolean {
  const kst = new Date(now.getTime() + 9 * 60 * 60_000);
  const minute = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  return minute >= 11 * 60 + 40 && minute < 19 * 60;
}

export async function prepareLateVerifiedLongAbsenceApprovals(): Promise<void> {
  if (!lateLongAbsenceApprovalWindow(new Date())) return;
  const today = todayKst(), studioId = DEFAULT_STUDIO_ID;
  const known = await db.runTransaction(tx => readApprovalBatches(tx, alimtalkApprovalId(studioId, today)),
    { readOnly: true });
  const handled = new Set(known.flatMap(batch => (batch.targets || []).filter(target =>
    batch.status !== "pending" || batch.emailSentAt || target.status !== "included").map(target => target.candidateId)));
  const rows = await refs.alimtalkCandidates().where("sourceDate", "==", today)
    .where("type", "==", "long_absence").where("status", "==", "candidate").limit(20).get();
  const eligible: AlimtalkCandidateDoc[] = [];
  for (const doc of rows.docs) {
    const row = doc.data();
    if (handled.has(doc.id) || row.studioId !== studioId || row.candidateId !== doc.id || row.attempts || row.sentAt
      || await longAbsencePreApprovalIssue(row).catch(() => "source_unavailable")
      || await autoSendabilityIssue(row, today)) continue;
    const competing = await refs.alimtalkCandidates().where("memberId", "==", row.memberId)
      .where("sourceDate", "==", today).limit(21).get();
    // Late preparation must not overtake any existing same-day renewal notice.
    if (competing.size >= 21 || competing.docs.some(d => {
      const c = d.data();
      return c.studioId === studioId && isTicketFactNotice(c.type)
        && ["candidate", "reviewed", "queued", "processing", "sent", "failed"].includes(c.status);
    })) continue;
    eligible.push(row);
  }
  if (!eligible.length || !lateLongAbsenceApprovalWindow(new Date())) return;
  await requireApprovalForLargeAlimtalkBatch({ studioId, today, candidates: eligible,
    approvalScope: "daily", preScreenApprovalCount: 10 });
}

// Existing ten-minute tick can approve newly observed ticket facts without a new scheduler.
export async function prepareLateVerifiedTicketNoticeApprovals(): Promise<void> {
  if (!lateLongAbsenceApprovalWindow(new Date())) return;
  const today = todayKst(), studioId = DEFAULT_STUDIO_ID;
  const rows = await refs.alimtalkCandidates().where("sourceDate", "==", today)
    .where("type", "in", ["ticket_expiring","remaining_low","private_count_low","private_ticket_expiring"])
    .where("status", "in", ["candidate","reviewed"]).limit(81).get();
  if (rows.size > 80) throw new Error("ticket_notice_native_roster_limit");
  const eligible: AlimtalkCandidateDoc[] = [];
  for (const doc of rows.docs) {
    const row = doc.data();
    if (row.studioId !== studioId || row.candidateId !== doc.id || row.attempts || row.sentAt
      || row.queuedBy || row.reviewedByUid || row.reasonCode === "ticket_notice_native_issuance_already_claimed"
      || await autoSendabilityIssue(row, today) || await renewalCandidateSendabilityIssue(row)) continue;
    eligible.push(row);
  }
  const { selected } = await screenNativeTicketNotices(eligible);
  if (!selected.length || !lateLongAbsenceApprovalWindow(new Date())) return;
  const approval = await requireApprovalForLargeAlimtalkBatch({ studioId, today, candidates: selected,
    approvalScope: "daily", preScreenApprovalCount: 10 });
  for (const row of selected) {
    if (approval.allowedCandidateIds.includes(row.candidateId)) await queueCandidate(row, today, true);
  }
}

export async function queueDailyAlimtalkCandidates(
  input: {
    studioId?: string;
    today?: string;
  } = {},
): Promise<{
  rebuilt: number;
  queued: number;
  blocked: number;
  approvalRequired?: boolean;
  approvalId?: string;
  pendingApprovalIds?: string[];
  instructorLessonSample?: InstructorLessonSampleApprovalSummary;
  longAbsenceHeldBeforeApproval?: number;
}> {
  const studioId = input.studioId || DEFAULT_STUDIO_ID;
  const today = input.today || todayKst();
  const rebuilt = await rebuildAlimtalkCandidatesForRange({
    studioId,
    startDate: today,
    endDate: today,
  });
  const candidates = await listRebuiltCandidates(rebuilt.candidateIds, studioId);

  let sendable: AlimtalkCandidateDoc[] = [];
  let blocked = 0;
  for (const candidate of candidates) {
    if (!["candidate", "reviewed", "failed"].includes(candidate.status)) {
      blocked += 1;
      continue;
    }
    const autoIssue = await autoSendabilityIssue(candidate, today);
    if (autoIssue) {
      if (autoIssue.startsWith("수강권 사실 안내 템플릿 검토 대기:")) {
        await markTicketFactTemplateReview(candidate, autoIssue);
      }
      blocked += 1;
      continue;
    }
    const privateSurveyIssue = await privateSurveySendabilityIssue(candidate);
    if (privateSurveyIssue) {
      await markDailyCandidateSkipped(candidate, "private_survey_booking_blocked", privateSurveyIssue);
      blocked += 1;
      continue;
    }
    const renewalIssue = await renewalCandidateSendabilityIssue(candidate);
    if (renewalIssue) {
      if (isTicketFactNotice(candidate.type) && candidate.sourceDate === today && isUnattemptedTicketFactDraft(candidate)) {
        await markTicketFactTemplateReview(candidate, renewalIssue, "ticket_fact_source_review");
      } else {
        await markDailyCandidateSkipped(candidate, "renewal_source_recheck_blocked", renewalIssue);
      }
      blocked += 1;
      continue;
    }
    sendable.push(candidate);
  }

  // Keep the original approval threshold even when native evidence holds rows.
  const originalApprovalCount = sendable.filter(usesAlimtalkBatchApproval).length;
  const nativeScreen = await screenNativeTicketNotices(sendable);
  blocked += nativeScreen.held.size;
  sendable = nativeScreen.selected;
  const selection = selectDailyAlimtalkCandidates(sendable, nativeScreen.identities);
  sendable = selection.selected;
  blocked += selection.suppressed.length;
  await Promise.all(
    selection.suppressed.map(({ candidate, reason }) =>
      markDailyCandidateSkipped(candidate, "same_day_message_priority", reason),
    ),
  );

  const split = splitInstructorLessonCandidates(sendable);
  const instructorLessonSample = await prepareInstructorLessonSampleApprovals({
    studioId,
    sourceDate: today,
    candidates: split.instructorLesson,
  });
  sendable = split.other;
  blocked += split.instructorLesson.length;

  // Screening the roster must not turn a previously large batch into an automatic send.
  const preScreenApprovalCount = Math.max(originalApprovalCount, sendable.filter(usesAlimtalkBatchApproval).length);
  let absenceHeld = 0;
  const screened: AlimtalkCandidateDoc[] = [];
  for (const candidate of sendable) {
    const issue = candidate.type === "long_absence"
      ? await longAbsencePreApprovalIssue(candidate)
        .catch(() => "장기 미출석 원천 조회 실패")
      : "";
    if (issue) {
      // No status change: a temporary source outage must not consume eligibility.
      absenceHeld += 1;
      blocked += 1;
    } else screened.push(candidate);
  }
  sendable = screened;
  if (absenceHeld) logger.info("Daily long absence candidates held before approval", {
    studioId, today, held: absenceHeld,
  });
  const approval = await requireApprovalForLargeAlimtalkBatch({
    studioId,
    today,
    candidates: sendable,
    approvalScope: "daily",
    preScreenApprovalCount,
  });
  if (approval.required && !approval.approved) {
    logger.info("queueDailyAlimtalkCandidates awaiting approval", {
      studioId,
      today,
      rebuilt: rebuilt.candidates,
      sendable: sendable.length,
      blocked,
      approvalId: approval.approvalId,
      emailed: approval.emailed,
    });
  }

  let queued = 0;
  const allowed = new Set(approval.allowedCandidateIds);
  for (const candidate of sendable) {
    if (!allowed.has(candidate.candidateId)) {
      blocked += 1;
      continue;
    }
    const didQueue = await queueCandidate(candidate, today, approval.required);
    if (didQueue) queued += 1;
    else blocked += 1;
  }

  logger.info("queueDailyAlimtalkCandidates completed", {
    studioId,
    today,
    rebuilt: rebuilt.candidates,
    queued,
    blocked,
  });
  return {
    rebuilt: rebuilt.candidates,
    queued,
    blocked,
    approvalRequired: approval.required,
    approvalId: approval.approvalId,
    pendingApprovalIds: approval.pendingApprovalIds,
    instructorLessonSample,
    longAbsenceHeldBeforeApproval: absenceHeld,
  };
}

async function markDailyCandidateSkipped(
  candidate: AlimtalkCandidateDoc,
  reasonCode: string,
  lastError: string,
): Promise<void> {
  if (isTicketFactNotice(candidate.type)) {
    await db.runTransaction(async tx => {
      const ref = refs.alimtalkCandidate(candidate.candidateId);
      const current = (await tx.get(ref)).data();
      if (!current || !["candidate", "reviewed", "failed"].includes(current.status)
        || alimtalkApprovalSnapshotKey(current) !== alimtalkApprovalSnapshotKey(candidate)) return;
      tx.update(ref, { status: "skipped", reasonCode, lastError, updatedAt: nowTimestamp() });
    });
    return;
  }
  await refs.alimtalkCandidate(candidate.candidateId).set(
    {
      status: "skipped",
      reasonCode,
      lastError,
      updatedAt: nowTimestamp(),
    },
    { merge: true },
  );
}

async function markTicketFactTemplateReview(candidate: AlimtalkCandidateDoc, lastError: string, reasonCode = "ticket_fact_template_review"): Promise<void> {
  await db.runTransaction(async (tx) => {
    const ref = refs.alimtalkCandidate(candidate.candidateId);
    const current = (await tx.get(ref)).data();
    if (!current || !["candidate", "reviewed", "failed"].includes(current.status)) return;
    if (alimtalkApprovalSnapshotKey(current) !== alimtalkApprovalSnapshotKey(candidate)) return;
    tx.set(
      ref,
      { status: "reviewed", reasonCode, lastError, updatedAt: nowTimestamp() },
      { merge: true },
    );
  });
}

export async function queueReservationOpenAlimtalkCandidates(
  input: {
    studioId?: string;
    today?: string;
  } = {},
): Promise<{
  rebuilt: number;
  queued: number;
  blocked: number;
  approvalRequired?: boolean;
  approvalId?: string;
  pendingApprovalIds?: string[];
}> {
  const studioId = input.studioId || DEFAULT_STUDIO_ID;
  const today = input.today || todayKst();
  const rebuilt = await rebuildAlimtalkCandidatesForRange({
    studioId,
    startDate: today,
    endDate: today,
    mode: "reservation_open",
  });
  const candidates = await listRebuiltCandidates(rebuilt.candidateIds, studioId);

  const sendable: AlimtalkCandidateDoc[] = [];
  let blocked = 0;
  for (const candidate of candidates) {
    if (
      candidate.type !== "reservation_open" ||
      !["candidate", "reviewed", "failed"].includes(candidate.status) ||
      (await autoSendabilityIssue(candidate, today))
    ) {
      blocked += 1;
      continue;
    }
    sendable.push(candidate);
  }

  const approval = await requireApprovalForLargeAlimtalkBatch({
    studioId,
    today,
    candidates: sendable,
    approvalScope: "reservation_open",
  });
  if (approval.required && !approval.approved) {
    logger.info("queueReservationOpenAlimtalkCandidates awaiting approval", {
      studioId,
      today,
      rebuilt: rebuilt.candidates,
      sendable: sendable.length,
      blocked,
      approvalId: approval.approvalId,
      emailed: approval.emailed,
    });
  }

  let queued = 0;
  const allowed = new Set(approval.allowedCandidateIds);
  for (const candidate of sendable) {
    if (!allowed.has(candidate.candidateId)) {
      blocked += 1;
      continue;
    }
    const didQueue = await queueCandidate(candidate, today, approval.required, "system:auto-reservation-open-1230");
    if (didQueue) queued += 1;
    else blocked += 1;
  }

  logger.info("queueReservationOpenAlimtalkCandidates completed", {
    studioId,
    today,
    rebuilt: rebuilt.candidates,
    queued,
    blocked,
  });
  return {
    rebuilt: rebuilt.candidates,
    queued,
    blocked,
    approvalRequired: approval.required,
    approvalId: approval.approvalId,
    pendingApprovalIds: approval.pendingApprovalIds,
  };
}

async function listRebuiltCandidates(candidateIds: string[], studioId: string): Promise<AlimtalkCandidateDoc[]> {
  const uniqueIds = [...new Set(candidateIds)];
  const snaps = await Promise.all(uniqueIds.map((candidateId) => refs.alimtalkCandidate(candidateId).get()));
  return snaps
    .map((snap) => snap.data())
    .filter((candidate): candidate is AlimtalkCandidateDoc => Boolean(candidate && candidate.studioId === studioId));
}

async function queueCandidate(
  candidate: AlimtalkCandidateDoc,
  today: string,
  approvalRequired: boolean,
  reviewedByUid = "system:auto-daily-1130",
): Promise<boolean> {
  if (await approvalQueueEligibilityIssue(candidate, today)) return false;
  return db.runTransaction(async (tx) => {
    const ref = refs.alimtalkCandidate(candidate.candidateId);
    const snap = await tx.get(ref);
    const current = snap.data();
    if (!current) return false;
    if (!["candidate", "reviewed", "failed"].includes(current.status)) return false;
    if ((current.attempts || 0) >= (current.maxAttempts || 2)) return false;
    if (alimtalkApprovalSnapshotKey(current) !== alimtalkApprovalSnapshotKey(candidate)) return false;
    const binding = {
      ...approvalCandidateBinding(current, today),
      approvalGateMode: approvalRequired ? "snapshot" as const : "below_threshold" as const,
    };
    if (await alimtalkApprovalClaimIssue(tx, { ...current, ...binding }, today)) return false;
    if (await approvalQueueEligibilityIssue(current, today)) return false;
    tx.set(
      ref,
      {
        status: "queued",
        ...binding,
        queuedBy: "auto",
        reviewedByUid,
        reviewedAt: nowTimestamp(),
        attempts: current.attempts || 0,
        maxAttempts: current.maxAttempts || 2,
        lastError: null,
        updatedAt: nowTimestamp(),
      },
      { merge: true },
    );
    return true;
  });
}
