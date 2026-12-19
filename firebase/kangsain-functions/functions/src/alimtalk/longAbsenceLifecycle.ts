export const LONG_ABSENCE_TRANSPORT_REVIEW = "long_absence_transport_review_required";
export const LONG_ABSENCE_PRIOR_RECEIPT_UNVERIFIED = "long_absence_prior_receipt_unverified";

export const LONG_ABSENCE_STALE_EXPIRED = "long_absence_stale_expired";

type PendingAbsence = {
  sourceDate?: string;
  status?: string;
  attempts?: number;
  sentAt?: unknown;
  longAbsenceTransportStartedAt?: unknown;
  longAbsenceReceiptReviewRequired?: boolean;
};

export function longAbsenceStaleDisposition(row: PendingAbsence, today: string, ledgerExists: boolean) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || !row.sourceDate
      || !/^\d{4}-\d{2}-\d{2}$/.test(row.sourceDate) || row.sourceDate >= today
      || !["queued", "processing"].includes(row.status || "")) return null;

  // Legacy processing is ambiguous even with attempts=0; that counter was written after POST.
  const safeToExpire = row.status === "queued" && row.attempts === 0 && !row.sentAt
    && row.longAbsenceTransportStartedAt == null && row.longAbsenceReceiptReviewRequired !== true && !ledgerExists;
  return safeToExpire
    ? {status: "skipped", reasonCode: LONG_ABSENCE_STALE_EXPIRED,
      lastError: "발송 가능일이 지나 종료했어요. 지난 안내는 다시 보내지 않아요."} as const
    : longAbsenceTransportReview;
}

export const longAbsenceTransportReview = {
  status: "reviewed",
  reasonCode: LONG_ABSENCE_TRANSPORT_REVIEW,
  lastError: "발송사 접수 결과 확인이 필요해요. 기존 발송 기록을 대조하기 전에는 다시 보내지 않아요.",
} as const;

export function longAbsenceQueuePreflight(
  row: PendingAbsence & { nextEligibleAt?: string | null },
  now = Date.now(),
) {
  if (row.status !== "queued") return "state_changed";
  if (row.attempts !== 0 || row.sentAt || row.longAbsenceTransportStartedAt != null || row.longAbsenceReceiptReviewRequired === true) return "attempt_evidence_present";
  if (row.nextEligibleAt != null && !(Date.parse(row.nextEligibleAt) <= now)) return "not_due";
  return "";
}

// The preview mirrors the 14-day window used by the final native transport guard.
export function longAbsencePriorCandidateIds(memberId: string, sourceDate: string): string[] {
  if (!/^[1-9]\d{0,15}$/.test(memberId) || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) return [];
  const day = Date.parse(`${sourceDate}T00:00:00Z`);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== sourceDate) return [];
  return Array.from({ length: 14 }, (_, i) =>
    `long_absence_${memberId}_${new Date(day - (i + 1) * 86_400_000).toISOString().slice(0, 10)}`);
}

export function hasLongAbsenceTransportEvidence(row: PendingAbsence & { reasonCode?: string }): boolean {
  return row.longAbsenceTransportStartedAt != null || row.status === "processing" || row.status === "sent"
    || Boolean(row.attempts) || Boolean(row.sentAt) || row.longAbsenceReceiptReviewRequired === true
    || row.reasonCode === LONG_ABSENCE_TRANSPORT_REVIEW;
}

export function longAbsenceApprovalProfileIssue(syncedMs: number, now = Date.now()): string {
  return Number.isFinite(syncedMs) && syncedMs > 0 && syncedMs <= now && now - syncedMs <= 86_400_000
    ? "" : "장기 미출석 회원 원천 동기화가 24시간 이내인지 확인 필요";
}
