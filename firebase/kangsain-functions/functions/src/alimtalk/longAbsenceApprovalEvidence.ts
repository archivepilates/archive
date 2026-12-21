import { createHash } from "node:crypto";

export const LONG_ABSENCE_APPROVAL_EVIDENCE = "alimtalkLongAbsenceApprovalEvidence";
export const LONG_ABSENCE_APPROVAL_MAX_AGE_MS = 15 * 60_000;

interface Target {
  studioId: string;
  memberId: string;
  memberName: string;
  memberPhone: string;
  candidateId: string;
  sourceDate: string;
  templateCode: string;
  payload?: Record<string, unknown>;
}

export function longAbsenceApprovalEvidenceKey(target: Target): string {
  // Bound to the exact recipient, candidate, service day, and last-attendance fact.
  return createHash("sha256").update(JSON.stringify([
    target.studioId, target.memberId, target.memberName, target.memberPhone,
    target.candidateId, target.sourceDate, target.templateCode, target.payload?.lastAttendanceDate ?? null,
  ])).digest("hex");
}

export function verifiedLongAbsenceApprovalEvidence(target: Target, evidence: unknown, nowMs = Date.now()): boolean {
  if (!evidence || typeof evidence !== "object") return false;
  const row = evidence as Record<string, unknown>;
  const observed = typeof row.observedAt === "string" ? Date.parse(row.observedAt) : NaN;
  return row.version === 1 && row.status === "clear" && row.binding === longAbsenceApprovalEvidenceKey(target)
    && Number.isFinite(observed) && observed <= nowMs && nowMs - observed <= LONG_ABSENCE_APPROVAL_MAX_AGE_MS
    && new Date(observed + 9 * 3600_000).toISOString().slice(0, 10) === target.sourceDate;
}
