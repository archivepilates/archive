import { createHash } from "node:crypto";
import type { AlimtalkCandidateDoc, MemberProfileDoc } from "../types/models";
import type { AlimtalkTemplateState } from "./templateStatus";

export const TICKET_NOTICE_POLICY = {
  purpose: "ticket_facts",
  followupPurchaseExcludes: false,
  reviewedAt: "2026-09-30",
  targetRule: "후속 수강권 구매 여부와 관계없이 기존권의 잔여횟수·만료 정보를 안내",
  pendingReason: "수강권 사실 안내 템플릿 검토 대기:",
  types: ["ticket_expiring", "remaining_low", "private_count_low", "private_ticket_expiring"],
} as const;

export type TicketFactNoticeType = typeof TICKET_NOTICE_POLICY.types[number];

export const TICKET_FACT_CHANNEL_ID = "KA01PF260511123220162lk0NUjstpVl";

export const TICKET_FACT_REPLACEMENT_TEMPLATES = {
  count: { code: "KA01TP261204113701876R1kkBYqsw64", label: "수강권 잔여 횟수 안내", status: "approved",
    imageId: "ST01FZ2612041137000018X1E9oX6duZ" },
  expiry: { code: "KA01TP261204113827561r4XDTZ696kN", label: "수강권 이용 기간 안내", status: "approved",
    imageId: "ST01FZ2612041138257746GLudyjc4qw" },
} as const;

export const LEGACY_TICKET_FACT_TEMPLATE_CODES = {
  remaining_low: "KA01TP260514145047393VpTbcCZKkCV",
  private_count_low: "KA01TP260514152235608d9icGOBotnV",
  ticket_expiring: "KA01TP260514145047261araXgWLVFRs",
  private_ticket_expiring: "KA01TP260514153314927WH270IppWQS",
} as const satisfies Record<TicketFactNoticeType, string>;

export function ticketFactReason(type: TicketFactNoticeType): "count" | "expiry" {
  return type === "remaining_low" || type === "private_count_low" ? "count" : "expiry";
}

export function isTicketFactReplacementCode(code: string): boolean {
  return code === TICKET_FACT_REPLACEMENT_TEMPLATES.count.code || code === TICKET_FACT_REPLACEMENT_TEMPLATES.expiry.code;
}

export function ticketFactTemplateCodes(type: TicketFactNoticeType): readonly [string, string] {
  return [LEGACY_TICKET_FACT_TEMPLATE_CODES[type], TICKET_FACT_REPLACEMENT_TEMPLATES[ticketFactReason(type)].code];
}

function validCount(value: unknown): boolean {
  return (typeof value === "number" || typeof value === "string" && /^\d+$/.test(value))
    && Number.isSafeInteger(Number(value)) && Number(value) >= 0;
}

export function ticketFactTemplateForPayload(type: TicketFactNoticeType, payload: Record<string, string>): string {
  // The old expiry copy needs only the name, pass and days. The old count copy
  // also needs the expiry date, so there is no honest fallback for a missing date.
  const [legacy, replacement] = ticketFactTemplateCodes(type);
  return ticketFactReason(type) === "expiry" && !validCount(payload.remainingCount) ? legacy : replacement;
}

export function ticketFactPayloadIssue(candidate: Pick<AlimtalkCandidateDoc, "type" | "templateCode" | "payload" | "memberName">): string {
  if (!isTicketFactNotice(candidate.type)) return "";
  const p = candidate.payload || {};
  const missing = (detail: string) => TICKET_NOTICE_POLICY.pendingReason + " " + detail;
  const replacement = isTicketFactReplacementCode(candidate.templateCode);
  const reason = ticketFactReason(candidate.type);
  if (!String(p.memberName || candidate.memberName || "").trim() || !String(p.ticketName || p.ticket || "").trim())
    return missing("회원명 또는 수강권명 원본 없음");
  if ((replacement || reason === "count") && !validCount(p.remainingCount))
    return missing("잔여횟수 원본 없음");
  if ((replacement || reason === "expiry") && !validCount(p.remainingDays))
    return missing("남은일수 원본 없음");
  if ((replacement || reason === "count") && !String(p.expiresAt || p.expiryDate || p.expireDate || "").trim())
    return missing("만료일 원본 없음");
  return "";
}

export function ticketFactReplacementVariables(candidate: Pick<AlimtalkCandidateDoc, "payload" | "memberName">): Record<string, string> {
  const p = candidate.payload || {};
  return {
    "#{이름}": String(p.memberName || candidate.memberName || ""),
    "#{수강권명}": String(p.ticketName || ""),
    "#{잔여횟수}": String(p.remainingCount ?? ""),
    "#{남은일수}": String(p.remainingDays ?? ""),
    "#{만료일}": String(p.expiresAt || ""),
  };
}

export function ticketFactExpiry(ticket: NonNullable<MemberProfileDoc["activeTickets"]>[number], sourceDate: string) {
  const date = ticket.expiresAt?.toDate?.();
  if (!date || !Number.isFinite(date.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate))
    return null;
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(date);
  const source = Date.parse(sourceDate + "T00:00:00+09:00");
  const expiry = Date.parse(day + "T00:00:00+09:00");
  if (!Number.isFinite(source) || !Number.isFinite(expiry)) return null;
  return {
    days: (expiry - source) / 86_400_000,
    label: new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric" })
      .format(date).replace(/\s/g, " "),
  };
}

// Reviewed approved copy includes no renewal solicitation. A changed contract requires review.
export const REVIEWED_TICKET_FACT_CONTRACTS: Readonly<Record<string, string>> = {
  "KA01TP260514153314927WH270IppWQS": "7bc46e639c64db89499b9d85752ed1e2609514fdecb6163bc63cdb99b6c361f0",
  "KA01TP260514152235608d9icGOBotnV": "1131eccfa127bc73db6fe97227159661b5399bf8231ca829101b85be6b67d6e2",
  "KA01TP260514145047393VpTbcCZKkCV": "344deea3f6172e6a2fa00d4ef5b486bbc145213882c6e52a5d5d1341aca37ae0",
  "KA01TP260514145047261araXgWLVFRs": "5650d4586081d6845d2c672451b03f6f160aa9fb1068b20ad6adcedf609b29c7",
  "KA01TP261204113701876R1kkBYqsw64": "d76e17cfcf0f12b782b94989dfe95ba539ccb34ca476c05a4d1383fbbd7911ed",
  "KA01TP261204113827561r4XDTZ696kN": "d76e17cfcf0f12b782b94989dfe95ba539ccb34ca476c05a4d1383fbbd7911ed",
};

export function isTicketFactNotice(type: string): type is TicketFactNoticeType {
  return (TICKET_NOTICE_POLICY.types as readonly string[]).includes(type);
}

export function ticketFactContractFingerprint(state: Pick<AlimtalkTemplateState, "content" | "buttons">): string {
  return createHash("sha256").update(JSON.stringify({
    content: state.content || "",
    buttons: (state.buttons || []).map((button) => ({
      name: button.name || "", type: button.type || "",
      mobileUrl: button.mobileUrl || "", desktopUrl: button.desktopUrl || "",
    })),
  })).digest("hex");
}

export function ticketFactTemplateIssue(
  candidate: Pick<AlimtalkCandidateDoc, "type" | "templateCode">,
  state?: AlimtalkTemplateState | null,
): string {
  if (!isTicketFactNotice(candidate.type))
    return isTicketFactReplacementCode(candidate.templateCode) ? TICKET_NOTICE_POLICY.pendingReason + " 발송 사유 불일치" : "";
  const expected = REVIEWED_TICKET_FACT_CONTRACTS[candidate.templateCode];
  if (!expected) return TICKET_NOTICE_POLICY.pendingReason + " 검증되지 않은 템플릿";
  if (!state || state.source !== "solapi" || state.status !== "APPROVED")
    return TICKET_NOTICE_POLICY.pendingReason + " 승인 원문 확인 필요";
  if (ticketFactContractFingerprint(state) !== expected)
    return TICKET_NOTICE_POLICY.pendingReason + " 본문 또는 버튼 변경";
  if (isTicketFactReplacementCode(candidate.templateCode)) {
    const replacement = TICKET_FACT_REPLACEMENT_TEMPLATES[ticketFactReason(candidate.type)];
    if (candidate.templateCode !== replacement.code || state.templateCode !== replacement.code
      || state.channelId !== TICKET_FACT_CHANNEL_ID || state.messageType !== "BA"
      || state.emphasizeType !== "IMAGE" || state.imageId !== replacement.imageId)
      return TICKET_NOTICE_POLICY.pendingReason + " 발송 사유·채널·이미지 계약 불일치";
  }
  return "";
}
