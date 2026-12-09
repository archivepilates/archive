import type { AlimtalkCandidateDoc } from "../types/models";
import { stableHash } from "../utils/hash";
import { ticketFactTemplateCodes } from "./ticketNoticePolicy";

const DAY_MS = 86_400_000;

export function isTicketExpiryNotice(type: string): type is "ticket_expiring" | "private_ticket_expiring" {
  return type === "ticket_expiring" || type === "private_ticket_expiring";
}

export function ticketExpiryIdentity(candidate: AlimtalkCandidateDoc) {
  const p = candidate.payload || {};
  const rawIssue = String(p.userTicketId || "").trim();
  const issue = rawIssue && !/^(excel|usage|fallback)[_:-]/i.test(rawIssue) ? stableHash(rawIssue) : "";
  const title = String(p.ticketName || p.ticket || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const type = candidate.type;
  const expiry = expiryDay(p.expiresAt || p.expiryDate || p.expireDate || "")
    || (isTicketExpiryNotice(type) && candidate.templateCode === ticketFactTemplateCodes(type)[0]
      ? legacyExpiryDay(candidate.sourceDate, p.remainingDays) : "");
  return { issue, product: title ? stableHash([type, title]) : "", expiry };
}

export type TicketExpiryIdentity = ReturnType<typeof ticketExpiryIdentity>;

// A renewal case or product ID does not prove a distinct issuance after a member merge.
export function ticketExpiryIdentityConflict(left: TicketExpiryIdentity, right: TicketExpiryIdentity): boolean {
  if (left.issue && right.issue) return left.issue === right.issue;
  return Boolean(left.product && left.product === right.product
    && (!left.expiry || !right.expiry || left.expiry === right.expiry));
}

export function ticketExpiryRecent(transportAt: number, now: number, days: number): boolean {
  return !transportAt || transportAt >= now - days * DAY_MS;
}

function expiryDay(value: string): string {
  const match = String(value || "").trim().match(/^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?$/);
  if (!match) return "";
  const day = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : "";
}

function legacyExpiryDay(source: string, remaining: string): string {
  if (!expiryDay(source) || !/^\d{1,2}$/.test(remaining || "")) return "";
  return new Date(Date.parse(source + "T00:00:00Z") + Number(remaining) * DAY_MS).toISOString().slice(0, 10);
}
