import { createHash } from "node:crypto";
import { alimtalkApprovalSnapshotKey } from "./approvalPolicy";
import type { AlimtalkCandidateDoc } from "../types/models";
import { isTicketFactNotice, ticketFactReason } from "./ticketNoticePolicy";

export const TICKET_NOTICE_NATIVE_EVIDENCE = "alimtalkTicketNoticeNativeEvidence";
export const NATIVE_APPROVAL_AGE_MS = 15 * 60_000;
export const NATIVE_TRANSPORT_AGE_MS = 120_000;
const id = (v: unknown): v is string => typeof v === "string" && /^[1-9]\d{0,63}$/.test(v);

export interface TicketNoticeNativeEvidence {
  version: 1;
  status: "verified" | "mismatch" | "unverified";
  binding: string;
  observedAt: string;
  nativeMemberId?: string;
  userTicketId?: string;
  productId?: string;
}

export function ticketNoticeNativeBinding(candidate: AlimtalkCandidateDoc): string {
  return createHash("sha256").update(JSON.stringify([candidate.candidateId, alimtalkApprovalSnapshotKey(candidate)])).digest("hex");
}

export function readVerifiedTicketNoticeEvidence(candidate: AlimtalkCandidateDoc, evidence: unknown,
  now = Date.now(), maxAge = NATIVE_APPROVAL_AGE_MS): TicketNoticeNativeEvidence | undefined {
  if (!isTicketFactNotice(candidate.type) || !evidence || typeof evidence !== "object") return;
  const v = evidence as TicketNoticeNativeEvidence;
  const observed = Date.parse(v.observedAt);
  if (v.version !== 1 || v.status !== "verified" || v.binding !== ticketNoticeNativeBinding(candidate)
    || !Number.isFinite(observed) || observed > now || now - observed > maxAge
    || new Date(observed + 9 * 3600_000).toISOString().slice(0, 10) !== candidate.sourceDate
    || !id(v.nativeMemberId) || !id(v.userTicketId) || !id(v.productId)
    || (id(candidate.memberId) && candidate.memberId !== v.nativeMemberId)
    || (candidate.payload.userTicketId && candidate.payload.userTicketId !== v.userTicketId)
    || (candidate.payload.ticketId && candidate.payload.ticketId !== v.productId)) return;
  return v;
}

export function nativeTicketNoticeKey(candidate: AlimtalkCandidateDoc, evidence: TicketNoticeNativeEvidence): string {
  return JSON.stringify([candidate.studioId, candidate.sourceDate, evidence.nativeMemberId, evidence.userTicketId]);
}

export function ticketNoticeNativeFactsAgree(candidate: AlimtalkCandidateDoc, ticket: {
  memberId: string; studioId: string; userTicketId: string; productId: string; title: string;
  availableClassType: string; availabilityStartAt: string; expireAt: string; active: boolean;
  usable: boolean; cancelled: boolean; refunded: boolean; remainingCoupon: number | null;
}): boolean {
  const p = candidate.payload;
  if (!isTicketFactNotice(candidate.type) || ticket.studioId !== candidate.studioId
    || !id(ticket.memberId) || !id(ticket.userTicketId) || !id(ticket.productId)
    || (id(candidate.memberId) && ticket.memberId !== candidate.memberId)
    || (p.userTicketId && p.userTicketId !== ticket.userTicketId)
    || (p.ticketId && p.ticketId !== ticket.productId) || p.ticketName !== ticket.title
    || !ticket.active || !ticket.usable || ticket.cancelled || ticket.refunded
    || !/^\d{4}-\d{2}-\d{2}$/.test(ticket.availabilityStartAt)
    || !/^\d{4}-\d{2}-\d{2}$/.test(ticket.expireAt)
    || ticket.availabilityStartAt > candidate.sourceDate || ticket.expireAt < candidate.sourceDate) return false;
  const privateType = candidate.type === "private_count_low" || candidate.type === "private_ticket_expiring";
  if (privateType ? !/^(P|PRIVATE|D|DUET)$/i.test(ticket.availableClassType)
    : !/^(G|GROUP)$/i.test(ticket.availableClassType)) return false;
  if (/강사레슨|강사용|직원|스텝|교육용/.test(ticket.title)) return false;
  const date = new Date(ticket.expireAt + "T00:00:00+09:00");
  const source = Date.parse(candidate.sourceDate + "T00:00:00+09:00");
  const days = (date.getTime() - source) / 86_400_000;
  if (!Number.isSafeInteger(days) || days < 0) return false;
  const match = String(p.expiresAt || "").match(/^(\d{4})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})\.?$/);
  if (!match || [match[1], match[2].padStart(2,"0"), match[3].padStart(2,"0")].join("-") !== ticket.expireAt) return false;
  if (p.remainingDays !== String(days)) return false;
  if (ticketFactReason(candidate.type) === "expiry" && days > 14) return false;
  if (p.remainingCount !== "" && (!/^\d+$/.test(p.remainingCount) || ticket.remainingCoupon !== Number(p.remainingCount))) return false;
  if (ticketFactReason(candidate.type) === "count" && (!Number.isSafeInteger(ticket.remainingCoupon)
    || ticket.remainingCoupon! < 1 || ticket.remainingCoupon! > (privateType ? 3 : 4) || !p.remainingCount)) return false;
  return true;
}
