import { createHmac, randomBytes } from "node:crypto";
import { logger } from "firebase-functions";
import { FieldPath } from "firebase-admin/firestore";
import { solapiApiKey, solapiApiSecret } from "../config/secrets";
import { refs } from "../firestore/refs";
import { sendAlimtalkLogEmail } from "../google/driveDocsMailer";
import { addDays, todayKst } from "../utils/date";
import { reconcileReceipt, receiptOutcome } from "./providerReceiptLedger";

const SOLAPI_MESSAGE_LIST_URL = "https://api.solapi.com/messages/v4/list";

export interface ProviderMessageEvidence {
  messageId: string;
  groupId: string;
  templateId: string;
  status: string;
  statusCode: string;
  pfId?: string;
  createdAt?: string;
  sentAt?: string;
  reportedAt?: string;
  replaced?: boolean;
  smsDisabled?: boolean;
}

export interface ProviderLedgerAuditResult {
  date: string;
  providerMessageCount: number;
  ledgerMessageCount: number;
  missingInLedger: ProviderMessageEvidence[];
  outcomes?: Record<ReturnType<typeof receiptOutcome>, number>;
  reviewCount?: number;
  writeErrors?: number;
  followUp?: { resolved: number; failed: number; review: number };
}

interface LedgerProviderMessageReference {
  solapiMessageId?: unknown;
  providerMessageId?: unknown;
  status?: unknown;
  templateCode?: unknown;
  solapiGroupId?: unknown;
  providerGroupId?: unknown;
}

interface SolapiMessageListResponse {
  nextKey?: string;
  messageList?: Record<string, unknown>;
  errorMessage?: string;
  message?: string;
}

export async function auditPreviousDayAlimtalkProviderLedger(
  baseDate = todayKst(),
): Promise<ProviderLedgerAuditResult> {
  return reconcileDay(baseDate, false);
}

async function reconcileDay(baseDate: string, write: boolean): Promise<ProviderLedgerAuditResult> {
  const date = addDays(baseDate, -1);
  const start = new Date(`${date}T00:00:00+09:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const all = await listSolapiAlimtalkMessages(start, end);
  const outcomes = { delivered: 0, accepted: 0, failed: 0, unknown: 0 };
  const groups = new Map<string, number>();
  const groupKey = (m: ProviderMessageEvidence) => JSON.stringify([m.groupId, m.templateId]);
  for (const message of all) {
    outcomes[receiptOutcome(message)]++;
    groups.set(groupKey(message), (groups.get(groupKey(message)) ?? 0) + 1);
  }
  const providerMessages = all.filter(
    (m) => isCompletedProviderMessage(m) || (write && receiptOutcome(m) !== "unknown"),
  );
  // Provider creation time bounds the audit. Ledger timestamps can move or predate a retry.
  const rows = await lookupLedgerProviderMessages(providerMessages.map((message) => message.messageId));
  const ledger = indexLedgerRows(rows);
  const unresolved = providerMessages.filter((m) => !ledger.has(m.messageId));
  // Older send paths stored SOLAPI's groupId in a message ID field.
  const legacyRows = await lookupLedgerProviderMessages(unresolved.map((message) => message.groupId));
  for (const [id, matches] of indexLedgerRows(legacyRows)) {
    ledger.set(id, [...(ledger.get(id) || []), ...matches]);
  }
  const missingInLedger: ProviderMessageEvidence[] = [];
  let reviewCount = outcomes.unknown,
    writeErrors = 0;
  for (let offset = 0; offset < providerMessages.length; offset += 8) {
    const batch = providerMessages.slice(offset, offset + 8);
    const results = await Promise.all(
      batch.map(async (message) => {
        const source = matchSource(message, ledger, groups.get(groupKey(message)) === 1);
        try {
          return await reconcileReceipt(refs.alimtalkSends().firestore, message, source, write);
        } catch (error) {
          if (!write) throw error;
          return "storage_error";
        }
      }),
    );
    results.forEach((result, index) => {
      if (result === "matched") return;
      if (result === "storage_error") writeErrors++;
      if (isCompletedProviderMessage(batch[index])) missingInLedger.push(batch[index]);
      else reviewCount++;
    });
  }
  const followUp = write ? await recheckOlderAcceptances(start) : undefined;
  return {
    date,
    providerMessageCount: outcomes.delivered,
    ledgerMessageCount: outcomes.delivered - missingInLedger.length,
    missingInLedger,
    outcomes,
    reviewCount,
    writeErrors,
    followUp,
  };
}

function matchSource(
  message: ProviderMessageEvidence,
  ledger: Map<string, LedgerProviderMessageReference[]>,
  uniqueGroup: boolean,
) {
  const exact = ledger.get(message.messageId);
  const candidates = exact ?? ledger.get(message.groupId) ?? [];
  const valid = candidates.filter(
    (row) =>
      (row.status === "done" ||
        (!isCompletedProviderMessage(message) &&
          (row.status === "processing" || (row.status === "failed" && receiptOutcome(message) === "failed")))) &&
      !!message.templateId &&
      String(row.templateCode || "").trim() === message.templateId &&
      [row.solapiGroupId, row.providerGroupId].every((id) => !id || id === message.groupId) &&
      [...ledgerProviderMessageIds([row])].every((id) => id === message.messageId || id === message.groupId),
  );
  if (!candidates.length) return null;
  if (valid.length !== 1) return "conflict";
  return exact ? "core" : uniqueGroup ? "core_legacy" : "conflict";
}

// Only revisit pending entries produced by this ledger. No creation-date sweep, resend or new timer.
async function recheckOlderAcceptances(start: Date) {
  const db = refs.alimtalkSends().firestore;
  const cursor = db.doc("alimtalkProviderReceiptChecks/pending");
  const after = await db.runTransaction(async (tx) => (await tx.get(cursor)).data()?.after ?? null);
  const query = db.collection("alimtalkProviderReceipts").where("outcome", "==", "accepted")
    .orderBy(FieldPath.documentId());
  const pending = await (after ? query.startAfter(after) : query).limit(31).get();
  const stats = { resolved: 0, failed: 0, review: 0 };
  let budget = 5;
  let last: string | null = null;
  for (const doc of pending.docs.slice(0, 30)) {
    if (budget === 0) break;
    last = doc.id;
    const prior = doc.data();
    const time = prior.createdAt ? Date.parse(prior.createdAt) : prior.acceptedAt?.toMillis?.();
    if (time >= start.getTime()) continue;
    if (
      !Number.isFinite(time) ||
      prior.version !== 1 ||
      prior.messageId !== doc.id ||
      prior.route === "core_legacy"
    ) {
      stats.review++;
      continue;
    }
    budget--;
    try {
      const url = new URL(SOLAPI_MESSAGE_LIST_URL);
      url.searchParams.set("messageId", doc.id);
      url.searchParams.set("limit", "2");
      const response = await fetch(url, {
        headers: { Authorization: solapiAuthHeader() },
        signal: AbortSignal.timeout(5000),
      });
      const result = (await response.json()) as SolapiMessageListResponse;
      if (!response.ok || result.nextKey || Object.keys(result.messageList ?? {}).length !== 1)
        throw Error("pending_lookup_incomplete");
      const message = providerMessageEvidence(doc.id, result.messageList?.[doc.id]);
      if (
        !message ||
        !message.createdAt ||
        Date.parse(message.createdAt) >= start.getTime() ||
        !["delivered", "failed"].includes(receiptOutcome(message))
      )
        throw Error("pending_not_final");
      const rows = await lookupLedgerProviderMessages([doc.id]);
      const source = matchSource(message, indexLedgerRows(rows), false);
      if ((await reconcileReceipt(db, message, source, true)) !== "matched") throw Error("pending_evidence_mismatch");
      if (receiptOutcome(message) === "failed") stats.failed++;
      else stats.resolved++;
    } catch {
      stats.review++;
    }
  }
  // Advance past inconclusive lookups too. At the end, wrap on the next scheduled run.
  const next = last && last !== pending.docs.at(-1)?.id ? last : null;
  if (next) stats.review++;
  if (next !== after) {
    await db.runTransaction(async (tx) => {
      if (((await tx.get(cursor)).data()?.after ?? null) !== after) throw Error("receipt_cursor_changed");
      tx.set(cursor, { after: next });
    });
  }
  return stats;
}

async function lookupLedgerProviderMessages(ids: string[]): Promise<LedgerProviderMessageReference[]> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const rows = new Map<string, LedgerProviderMessageReference>();
  for (let offset = 0; offset < uniqueIds.length; offset += 30) {
    const batch = uniqueIds.slice(offset, offset + 30);
    // Single-field indexed reads avoid both a collection scan and timestamp/status composite indexes.
    const snapshots = await Promise.all(
      ["solapiMessageId", "providerMessageId"].map((field) =>
        refs
          .alimtalkSends()
          .where(field, "in", batch)
          .select("solapiMessageId", "providerMessageId", "status", "templateCode", "solapiGroupId", "providerGroupId")
          .get(),
      ),
    );
    for (const snapshot of snapshots) for (const doc of snapshot.docs) rows.set(doc.id, doc.data());
  }
  return [...rows.values()];
}

function indexLedgerRows(rows: LedgerProviderMessageReference[]): Map<string, LedgerProviderMessageReference[]> {
  const index = new Map<string, LedgerProviderMessageReference[]>();
  for (const row of rows) {
    for (const id of ledgerProviderMessageIds([row])) {
      index.set(id, [...(index.get(id) || []), row]);
    }
  }
  return index;
}

function isCompletedProviderMessage(message: ProviderMessageEvidence): boolean {
  return receiptOutcome(message) === "delivered";
}

export async function auditPreviousDayAlimtalkProviderLedgerAndNotify(): Promise<ProviderLedgerAuditResult | null> {
  try {
    const result = await reconcileDay(todayKst(), true);
    if (
      !result.missingInLedger.length &&
      !result.reviewCount &&
      !result.outcomes?.accepted &&
      !result.outcomes?.failed &&
      !result.followUp?.review &&
      !result.followUp?.failed
    ) {
      logger.info("SOLAPI provider ledger audit completed", result);
      return result;
    }
    const evidence = result.missingInLedger
      .slice(0, 20)
      .map(
        (message) =>
          `- ${message.messageId} / ${message.templateId || "템플릿 확인필요"} / ${message.statusCode || message.status}`,
      )
      .join("\n");
    await sendAlimtalkLogEmail({
      subject: `[알림톡][확인필요] SOLAPI ${result.missingInLedger.length ? "원장 ID 불일치 " + result.missingInLedger.length + "건" : "전달 상태 확인"} · ${result.date}`,
      status: "attention",
      body: [
        "주체: ARCHIVE CORE / 알림톡 원장 대조 자동화",
        `결론: 전달 완료 중 원장 대조 미확인 ${result.missingInLedger.length}건. 접수는 전달 완료가 아닙니다.`,
        "핵심:",
        `- 기준일 ${result.date}`,
        `- SOLAPI 알림톡 ${result.providerMessageCount}건`,
        `- 공통 원장 대조 완료 ${result.ledgerMessageCount}건 · 원장 처리 오류 ${result.writeErrors}건`,
        `- 접수 ${result.outcomes?.accepted}건 · 실패 ${result.outcomes?.failed}건 · 상태 미확인 ${result.outcomes?.unknown}건`,
        `- 이전 접수 재조회: 전달 ${result.followUp?.resolved}건 · 실패 ${result.followUp?.failed}건 · 확인 필요 ${result.followUp?.review}건`,
        `- 미완료 중 원장 확인 필요 ${result.reviewCount}건. 기존 발송 기록 변경이나 회원 재발송은 하지 않았습니다.`,
        "검증:",
        evidence,
        "주의: SOLAPI 콘솔 직접 발송, 레거시 메시지 ID 필드 또는 원장 기록 실패 여부를 확인해야 합니다.",
        "다음: 불일치 메시지의 발송 경로를 확인하고 시스템 발송이면 원장 쓰기를 보강합니다.",
      ].join("\n"),
    });
    logger.warn("SOLAPI provider messages missing from Firestore ledger", result);
    return result;
  } catch (error) {
    const message = "SOLAPI 조회 또는 원장 검증 오류. 이미 처리된 영수증은 유지합니다.";
    logger.error("SOLAPI provider ledger audit failed", { message });
    await sendAlimtalkLogEmail({
      subject: `[알림톡][실패] SOLAPI 원장 대조 불가 · ${todayKst()}`,
      status: "failure",
      body: [
        "주체: ARCHIVE CORE / 알림톡 원장 대조 자동화",
        "결론: 전일 SOLAPI 발송과 Firestore 원장을 대조하지 못했습니다.",
        `핵심: ${message}`,
        "검증: 발송이나 회원 데이터 변경은 수행하지 않았습니다.",
        "주의: 알림톡 발송 기능 자체의 실패를 뜻하지는 않습니다.",
        "다음: SOLAPI 조회 권한과 API 응답을 확인합니다.",
      ].join("\n"),
    });
    return null;
  }
}

export function ledgerProviderMessageIds(rows: ReadonlyArray<LedgerProviderMessageReference>): Set<string> {
  return new Set(
    rows
      .flatMap((row) => [row.solapiMessageId, row.providerMessageId])
      .map((value) => String(value || "").trim())
      .filter(Boolean),
  );
}

export function compareProviderMessagesWithLedger(
  date: string,
  providerMessages: ProviderMessageEvidence[],
  ledgerMessageIds: ReadonlySet<string>,
): ProviderLedgerAuditResult {
  const completedProviderMessages = providerMessages.filter(isCompletedProviderMessage);
  const missingInLedger = completedProviderMessages.filter(
    (message) => !ledgerMessageIds.has(message.messageId) && !ledgerMessageIds.has(message.groupId),
  );
  return {
    date,
    providerMessageCount: completedProviderMessages.length,
    ledgerMessageCount: ledgerMessageIds.size,
    missingInLedger,
  };
}

export function providerMessageEvidence(messageId: string, raw: unknown): ProviderMessageEvidence | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const type = String(row.type || "").toUpperCase();
  if (type !== "ATA") return null;
  const kakaoOptions =
    row.kakaoOptions && typeof row.kakaoOptions === "object" ? (row.kakaoOptions as Record<string, unknown>) : {};
  const normalizedMessageId = String(row.messageId || messageId || "").trim();
  if (!normalizedMessageId || normalizedMessageId !== messageId) throw Error("provider_id_mismatch");
  const iso = (value: unknown) =>
    typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;
  return {
    messageId: normalizedMessageId,
    groupId: String(row.groupId || "").trim(),
    templateId: String(kakaoOptions.templateId || row.templateId || "").trim(),
    status: String(row.status || "").trim(),
    statusCode: String(row.statusCode || "").trim(),
    pfId: String(kakaoOptions.pfId || "").trim(),
    createdAt: iso(row.dateCreated),
    sentAt: iso(row.dateProcessed),
    reportedAt: iso(row.dateReported),
    smsDisabled: kakaoOptions.disableSms === true,
    replaced: Boolean(row.replacement) || (Array.isArray(row.replacements) && row.replacements.length > 0) || Number(row.resendCount) > 0,
  };
}

async function listSolapiAlimtalkMessages(start: Date, end: Date): Promise<ProviderMessageEvidence[]> {
  const rows: ProviderMessageEvidence[] = [];
  let startKey = "";
  for (let page = 0; page < 20; page += 1) {
    const url = new URL(SOLAPI_MESSAGE_LIST_URL);
    url.searchParams.set("startDate", start.toISOString());
    url.searchParams.set("endDate", end.toISOString());
    url.searchParams.set("dateType", "CREATED");
    url.searchParams.set("type", "ATA");
    url.searchParams.set("limit", "500");
    if (startKey) url.searchParams.set("startKey", startKey);
    const response = await fetch(url, {
      headers: { Authorization: solapiAuthHeader() },
    });
    const result = (await response.json().catch(() => ({}))) as SolapiMessageListResponse;
    if (!response.ok) {
      throw new Error(result.errorMessage || result.message || `SOLAPI ${response.status}`);
    }
    if (!result.messageList || typeof result.messageList !== "object") throw Error("provider_list_incomplete");
    for (const [messageId, raw] of Object.entries(result.messageList)) {
      const evidence = providerMessageEvidence(messageId, raw);
      if (
        evidence &&
        (!evidence.createdAt ||
          (Date.parse(evidence.createdAt) >= start.getTime() && Date.parse(evidence.createdAt) < end.getTime()))
      )
        rows.push(evidence);
    }
    const nextKey = String(result.nextKey || "").trim();
    if (!nextKey) return uniqueProviderMessages(rows);
    if (nextKey === startKey) throw Error("provider_pagination_stalled");
    startKey = nextKey;
  }
  throw new Error("SOLAPI 메시지 목록 페이지가 20회를 초과했습니다");
}

function uniqueProviderMessages(rows: ProviderMessageEvidence[]): ProviderMessageEvidence[] {
  const unique = new Map<string, ProviderMessageEvidence>();
  for (const row of rows) {
    const prior = unique.get(row.messageId);
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) throw Error("provider_duplicate_conflict");
    unique.set(row.messageId, row);
  }
  return [...unique.values()];
}

function solapiAuthHeader(): string {
  const dateTime = new Date().toISOString();
  const salt = randomBytes(16).toString("hex");
  const signature = createHmac("sha256", solapiApiSecret.value())
    .update(dateTime + salt)
    .digest("hex");
  return `HMAC-SHA256 apiKey=${solapiApiKey.value()}, date=${dateTime}, salt=${salt}, signature=${signature}`;
}
