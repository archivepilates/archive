type Status = "ready" | "queued" | "processing" | "blocked" | "retry_available" | "failed" | "submitted" | "delivered" | "unknown";
type Candidate = { status?: string; reasonCode?: string | null; lastError?: string | null };
export type PrivateReportProviderReceipt = { status: "delivered" | "failed"; at: string };
export type PrivateReportDelivery = { status: Status; reason?: string; at?: string };

export function privateReportListStatus(record: { publicReportApproval?: {
  status?: string; receipt?: { status: string; revision: string };
}; sentRevision?: string } | null, sent: boolean) {
  const approval = record?.publicReportApproval;
  if (sent) {
    const receipt = approval?.receipt;
    if (record?.sentRevision && receipt?.revision === record.sentRevision && approval?.status === "sent") {
      if (receipt.status === "delivered") return "delivered";
      if (receipt.status === "failed") return "report_failed";
    }
    return "report_accepted";
  }
  if (approval?.status === "queued") return "report_queued";
  if (approval?.status === "processing") return "report_processing";
  if (approval?.status === "failed") return "report_review_needed";
  return null;
}

export async function lookupPrivateReportReceipt(messageId: string, phone: string, template: string,
  authorize: () => string): Promise<PrivateReportProviderReceipt | undefined> {
  if (!messageId || !phone || !template) return undefined;
  try {
    const params = new URLSearchParams({ messageId, limit: "5" });
    const response = await fetch(`https://api.solapi.com/messages/v4/list?${params}`, {
      headers: { Authorization: authorize() }, signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return undefined;
    const json = await response.json();
    return readPrivateReportProviderReceipt(json?.messageList, messageId, phone, template);
  } catch {
    return undefined; // Read failure is never permission to send again.
  }
}

export function privateReportInternalExclusionSkip(candidate: Candidate | undefined): boolean {
  return candidate?.status === "skipped" && candidate.reasonCode === "auto_sendability_blocked" &&
    /^(출산예정 회원|스텝 계정|현재 근무 스텝 계정) 알림톡 제외$/.test(candidate.lastError || "");
}

// Only safe operator labels are exposed to the authenticated chart; never the underlying health or identity reason.
export function resolvePrivateReportDelivery(input: {
  reportReady: boolean; reportSent: boolean; excluded: boolean; stale: boolean;
  approvalStatus: string; candidate?: Candidate; hasSend: boolean;
  providerMessageId?: string; receipt?: PrivateReportProviderReceipt; acceptedAt?: string;
}): PrivateReportDelivery | null {
  if (!input.reportReady) return null;
  if (input.receipt) return { status: input.receipt.status, at: input.receipt.at,
    ...(input.receipt.status === "failed" ? { reason: "카카오에서 전달 실패를 확인했어요. 운영자에게 확인해 주세요." } : {}) };
  if (input.providerMessageId) return { status: "submitted", at: input.acceptedAt };
  if (input.hasSend || input.reportSent || input.candidate?.status === "sent" || input.stale) {
    return { status: "unknown", reason: "발송 결과를 먼저 확인해 주세요. 확인 전에는 다시 보내지 않아요." };
  }
  if (input.excluded) return { status: "blocked", reason: "수신 제외 설정으로 알림톡을 보내지 않아요." };
  switch (input.candidate?.status) {
    case "queued": return { status: "queued" };
    case "processing": return { status: "processing" };
    case "candidate": return { status: "retry_available", reason: "알림톡 템플릿 승인 대기 중이에요. 승인 후 발송을 다시 요청해 주세요." };
    case "skipped": return privateReportInternalExclusionSkip(input.candidate)
      ? { status: "retry_available", reason: "이전 요청은 수신 제외로 미발송됐어요. 지금은 다시 요청할 수 있어요." }
      : { status: "blocked", reason: "발송 조건을 충족하지 않아 보내지 않았어요. 운영자에게 확인해 주세요." };
    case "failed": return { status: "failed", reason: "발송 처리에 실패했어요. 운영자에게 확인해 주세요." };
  }
  if (input.approvalStatus === "failed") return { status: "failed", reason: "운영자에게 발송 결과를 확인해 주세요." };
  if (["queued", "processing"].includes(input.approvalStatus)) return { status: "unknown", reason: "발송 기록을 확인 중이에요. 다시 보내지 않아요." };
  return { status: "ready" };
}

export function readPrivateReportProviderReceipt(
  rows: unknown, messageId: string, memberPhone: string, templateId: string,
): PrivateReportProviderReceipt | undefined {
  if (!rows || typeof rows !== "object") return undefined;
  const matches = Object.values(rows).filter((x) => x && x.messageId === messageId);
  if (matches.length !== 1) return undefined;
  const x = matches[0];
  const phone = (v: unknown) => String(v || "").replace(/\D/g, "").replace(/^8210/, "010");
  if (x.type !== "ATA" || phone(x.to) !== phone(memberPhone) ||
      x.kakaoOptions?.templateId !== templateId || x.status !== "COMPLETE") return undefined;
  const code = String(x.statusCode || "");
  const time = String(x.dateProcessed || x.dateUpdated || "");
  const ms = Date.parse(time);
  const at = Number.isFinite(ms) ? new Date(ms).toISOString() : "";
  if (code === "4000") return { status: "delivered", at };
  if (/^[345]\d{3}$/.test(code)) return { status: "failed", at };
  return undefined;
}
