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
