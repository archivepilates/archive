#!/usr/bin/env node
import { archiveAutomationPath } from "./lib/archive-automation-paths.mjs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { memberDispatchWindow, assertMemberDispatchAllowed, isMemberDispatchDeferred } from "./lib/member-dispatch-window.mjs";
import os from "node:os";
import { readNativeRefundSource, refundNativeMemberPointer } from "./lib/studiomate-refund-native-source.mjs";
import { readRefundSendEvidence, waitForRefundTemplateReady } from "./lib/eformsign-refund-evidence.mjs";
import path from "node:path";
import { acquireEformsignBrowserLock } from "./lib/eformsign-browser-lock.mjs";
import {
  assertRefundJobStillWithinValidity,
  assertRefundSourceUnchanged,
  buildRefundDocumentName,
  buildRefundRecipientMessage,
  EFORMSIGN_PROGRESS_DOCUMENTS_URL,
  EFORMSIGN_REFUND_FIELD_IDS,
  EFORMSIGN_REFUND_TEMPLATE_URL,
  formatInputWon,
  isUnambiguousSendSuccess,
  normalizeRefundJob,
  staleRefundJobRecoveryStatus,
} from "./lib/eformsign-refund-browser-contract.mjs";
import { appendIdleHeartbeatIfDue } from "./lib/idle-heartbeat.mjs";
import { recordAutomationStatus } from "./lib/archive-core-ops-logging.mjs";
import { deferRefundBrowserClaim, isRefundBrowserBusyBeforeSend, REFUND_BROWSER_BUSY } from "./lib/eformsign-refund-browser-defer.mjs";

const args = parseArgs(process.argv.slice(2));
const apply = Boolean(args.apply);
const config = {
  projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "archive-pilates",
  profileDir: expandHome(process.env.EFORMSIGN_BROWSER_PROFILE_DIR || archiveAutomationPath("automation/eformsign-browser-profile")),
  runLogPath: expandHome(process.env.EFORMSIGN_REFUND_RUN_LOG || archiveAutomationPath("emergency/runs/eformsign-refund.jsonl")),
  lastResultPath: expandHome(
    process.env.EFORMSIGN_REFUND_LAST_RESULT || archiveAutomationPath("automation/reports/eformsign-refund-queue/latest.json"),
  ),
  headless: process.env.HEADLESS !== "false",
  waitForLogin: process.env.WAIT_FOR_LOGIN === "true",
  loginOnly: Boolean(args["login-only"]),
  jobId: String(args["job-id"] || process.env.EFORMSIGN_REFUND_JOB_ID || ""),
  limit: Math.max(1, Math.min(3, Number(args.limit || process.env.EFORMSIGN_REFUND_LIMIT || "1"))),
  staleLeaseMs: Math.max(5 * 60 * 1000, Number(process.env.EFORMSIGN_REFUND_STALE_LEASE_MS || 15 * 60 * 1000)),
};

const summary = {
  ok: false,
  mode: config.loginOnly ? "login-only" : apply ? "apply" : "dry-run",
  source: "eformsign_refund_playwright_queue",
  startedAt: new Date().toISOString(),
  processed: 0,
  sent: 0,
  retried: 0,
  reviewRequired: 0,
  failed: 0,
  jobs: [],
};

await mkdir(path.dirname(config.runLogPath), { recursive: true });
await mkdir(path.dirname(config.lastResultPath), { recursive: true });
const dispatchWindow = memberDispatchWindow();
if (!dispatchWindow.allowed) {
  Object.assign(summary, dispatchWindow, { ok: true, status: "deferred", finishedAt: new Date().toISOString() });
  await writeFile(config.lastResultPath, `${JSON.stringify(summary, null, 2)}\n`);
  appendIdleHeartbeatIfDue(config.runLogPath, summary, 30 * 60 * 1000);
  console.log(JSON.stringify(summary));
  process.exit(0);
}

const require = createRequire(import.meta.url);
const admin = require("../firebase/kangsain-functions/functions/node_modules/firebase-admin");
if (!admin.apps.length) admin.initializeApp({ projectId: config.projectId });
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
await mkdir(config.profileDir, { recursive: true });

if (apply && !config.loginOnly) await recoverStaleJobs();
const candidates = await loadCandidates(config.limit);
if (!candidates.length && !config.loginOnly) {
  summary.ok = true;
  summary.finishedAt = new Date().toISOString();
  appendIdleHeartbeatIfDue(config.runLogPath, summary, 30 * 60 * 1000);
  await persistSummary();
  process.exit(0);
}

if (!apply && !config.loginOnly) {
  summary.ok = true;
  summary.jobs = candidates.map(({ ref, data }) => ({ jobId: ref.id, status: data.status, dryRun: true }));
  summary.finishedAt = new Date().toISOString();
  await persistSummary();
  process.exit(0);
}

let context = null;
let releaseLock = null;
try {
  releaseLock = await acquireEformsignBrowserLock();
  const { chromium } = await import("playwright");
  context = await chromium.launchPersistentContext(config.profileDir, {
    headless: config.headless,
    viewport: { width: 1280, height: 900 },
  });
  const page = context.pages()[0] || await context.newPage();
  await ensureLoggedIn(page);

  if (config.loginOnly) {
    summary.ok = true;
    summary.authenticated = true;
  } else {
    for (const candidate of candidates) {
      if (!memberDispatchWindow().allowed) { Object.assign(summary, memberDispatchWindow(), { status: "deferred" }); break; }
      const claimed = await claimJob(candidate.ref);
      if (!claimed) continue;
      summary.processed += 1;
      const item = { jobId: candidate.ref.id, status: "processing" };
      let finalSendClicked = false;
      try {
        const job = normalizeRefundJob({ ...claimed, jobId: candidate.ref.id });
        await assertLiveRefundSource(job);
        const sendResult = await sendRefundAgreement(page, job, async () => {
          await assertLiveRefundSource(job);
          assertMemberDispatchAllowed();
          await markSending(candidate.ref, job);
          return () => { finalSendClicked = true; };
        });
        await markSent(candidate.ref, job, sendResult);
        item.status = "done";
        item.documentUrl = sendResult.documentUrl;
        summary.sent += 1;
      } catch (error) {
        if (isRefundBrowserBusyBeforeSend(error, finalSendClicked)) {
          const at = new Date().toISOString();
          await deferRefundBrowserClaim({ db, ref: candidate.ref, job: claimed, nowIso: at,
            updatedAt: FieldValue.serverTimestamp() });
          summary.processed -= 1;
          summary.browserDeferred = (summary.browserDeferred || 0) + 1;
          summary.status = "browser_deferred";
          Object.assign(item, { status: "browser_deferred", reason: REFUND_BROWSER_BUSY, providerPostCount: 0 });
          summary.jobs.push(item);
          // Other refund candidates would contend for the same browser. Let the
          // existing periodic runner retry instead of holding the eformsign lock.
          break;
        }
        if (isMemberDispatchDeferred(error) && !finalSendClicked) {
          await deferClaim(candidate.ref, claimed);
          summary.processed -= 1;
          summary.deferred = (summary.deferred || 0) + 1;
          Object.assign(summary, memberDispatchWindow(), { status: "deferred" });
          Object.assign(item, memberDispatchWindow(), { status: "deferred" });
          summary.jobs.push(item);
          continue;
        }
        const message = error instanceof Error ? error.message : String(error);
        const outcome = await markFailure(candidate.ref, claimed, message, finalSendClicked);
        item.status = outcome.status;
        item.error = message;
        if (outcome.status === "send_review_required") summary.reviewRequired += 1;
        else if (outcome.status === "retry") summary.retried += 1;
        else summary.failed += 1;
      }
      summary.jobs.push(item);
    }
    summary.ok = summary.failed === 0 && summary.reviewRequired === 0;
  }
} catch (error) {
  summary.ok = false;
  summary.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await context?.close().catch(() => {});
  await releaseLock?.().catch(() => {});
  summary.finishedAt = new Date().toISOString();
  await persistSummary();
}

if (!summary.ok) process.exitCode = 1;

async function loadCandidates(limit) {
  if (config.jobId) {
    const snapshot = await db.collection("eformsignRefundJobs").doc(config.jobId).get();
    if (!snapshot.exists || !["pending", "retry"].includes(String(snapshot.data()?.status || ""))) return [];
    return [{ ref: snapshot.ref, data: snapshot.data() }];
  }
  const snapshots = await Promise.all(
    ["pending", "retry"].map((status) => db.collection("eformsignRefundJobs").where("status", "==", status).limit(limit).get()),
  );
  return snapshots.flatMap((snapshot) => snapshot.docs.map((doc) => ({ ref: doc.ref, data: doc.data() })))
    .sort((a, b) => timestampMillis(a.data.createdAt) - timestampMillis(b.data.createdAt))
    .slice(0, limit);
}

async function recoverStaleJobs() {
  const snapshots = await Promise.all(
    ["processing", "sending"].map((status) =>
      db.collection("eformsignRefundJobs").where("status", "==", status).limit(20).get()),
  );
  const nowMs = Date.now();
  for (const snapshot of snapshots) {
    for (const doc of snapshot.docs) {
      const data = doc.data();
      const leaseAt = timestampMillis(data.updatedAt || data.claimedAt);
      if (!leaseAt || nowMs - leaseAt < config.staleLeaseMs) continue;
      const status = staleRefundJobRecoveryStatus(data);
      const message = status === "send_review_required"
        ? "이전 실행이 최종 전송 단계에서 중단되었습니다. 이폼싸인 발송 문서를 확인하세요."
        : status === "retry"
          ? "이전 실행이 전송 버튼 클릭 전에 중단되어 안전하게 재시도합니다."
          : "이전 실행이 반복 중단되어 자동 재시도를 종료했습니다.";
      const now = FieldValue.serverTimestamp();
      const caseId = String(data.caseId || doc.id);
      const batch = db.batch();
      batch.set(doc.ref, { status, lastError: message, recoveredAt: now, updatedAt: now }, { merge: true });
      batch.set(db.collection("refundCases").doc(caseId), { status, lastError: message, updatedAt: now }, { merge: true });
      await batch.commit();
    }
  }
}

async function assertLiveRefundSource(job) {
  const snapshot = await db.collection("memberProfiles").doc(job.memberId).get();
  if (!snapshot.exists) throw new Error("환불 대상 회원 원천이 없어 발송을 중단했습니다.");
  const profile = snapshot.data();
  const source = assertRefundSourceUnchanged(job, profile);
  await readNativeRefundSource({ ...job, studiomateMemberId: refundNativeMemberPointer(job, profile) });
  return source;
}

async function claimJob(ref) {
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || !["pending", "retry"].includes(String(snapshot.data()?.status || ""))) return null;
    const data = snapshot.data();
    if (data.sendClickedAt || data.externalEffectStarted || data.retiredAt || data.documentId || data.sentAt) return null;
    const caseRef = db.collection("refundCases").doc(String(data.caseId || ref.id));
    const caseData = (await transaction.get(caseRef)).data() || {};
    if (caseData.eformsignDocumentId || caseData.agreementSentAt || caseData.agreementCompletion) return null;
    if (!memberDispatchWindow().allowed) return null;
    const dispatchToken = randomUUID();
    const attempts = Number(data.attempts || 0) + 1;
    transaction.set(
      ref,
      {
        status: "processing",
        dispatchToken,
        attempts,
        claimedBy: os.hostname(),
        claimedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        lastError: null,
      },
      { merge: true },
    );
    transaction.set(
      db.collection("refundCases").doc(String(data.caseId || ref.id)),
      { status: "sending", updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    return { ...data, attempts, dispatchToken, dispatchUndo: {
      job: restoreFields(data, ["status", "attempts", "dispatchToken", "claimedBy", "claimedAt", "updatedAt", "lastError", "sendClickedAt"]),
      case: restoreFields(caseData, ["status", "updatedAt", "sendClickedAt"]),
    } };
  });
}

async function ensureLoggedIn(page) {
  await page.goto(EFORMSIGN_REFUND_TEMPLATE_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  if (await waitForRefundTemplateReady(page).then(() => true).catch(() => false)) return;
  if (!config.waitForLogin) {
    throw new Error("eformsign 전용 브라우저 프로필 로그인이 필요합니다.");
  }
  console.log("eformsign 로그인 후 환불동의서 템플릿 화면이 열릴 때까지 기다립니다.");
  await waitForRefundTemplateReady(page, { timeout: 5 * 60 * 1000 });
}

async function sendRefundAgreement(page, job, beforeFinalSend) {
  assertRefundJobStillWithinValidity(job);
  await page.goto(EFORMSIGN_REFUND_TEMPLATE_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  const startButton = await waitForRefundTemplateReady(page, { timeout: 30000 });
  const documentName = buildRefundDocumentName(job);
  const titleInput = page.locator("#document_name").first();
  if (await titleInput.isVisible().catch(() => false)) await titleInput.fill(documentName);
  await startButton.click();

  const frame = page.frameLocator("#viewer_frame");
  await fillFrameField(page, frame, EFORMSIGN_REFUND_FIELD_IDS.memberName, job.memberName);
  await fillFrameField(page, frame, EFORMSIGN_REFUND_FIELD_IDS.memberPhone, formatPhone(job.memberPhone));
  await fillFrameField(page, frame, EFORMSIGN_REFUND_FIELD_IDS.paymentAmount, formatInputWon(job.paymentAmount));
  await fillFrameField(page, frame, EFORMSIGN_REFUND_FIELD_IDS.penaltyAmount, formatInputWon(job.penaltyAmount));
  await fillFrameField(page, frame, EFORMSIGN_REFUND_FIELD_IDS.usedAmount, formatInputWon(job.usedAmount));
  await fillFrameField(page, frame, EFORMSIGN_REFUND_FIELD_IDS.refundAmount, formatInputWon(job.refundAmount));
  await fillFrameField(page, frame, EFORMSIGN_REFUND_FIELD_IDS.companySignerName, "배민진");
  await clickFrameControl(frame, EFORMSIGN_REFUND_FIELD_IDS.companySignature);
  const signatureOk = page.getByRole("button", { name: /^(확인|OK)$/ }).filter({ visible: true });
  if (await signatureOk.waitFor({ state: "visible", timeout: 2000 }).then(() => true).catch(() => false)
    && await signatureOk.count() === 1) await signatureOk.click();
  await commitRefundWritingDateIfNeeded(page, frame);
  await page.getByText(/(?:필수 입력 항목|Required fields)\s*\(8\s*\/\s*8\)/i).waitFor({ state: "visible", timeout: 30000 });

  await page.getByRole("button", { name: /^(전송|Send)$/ }).filter({ visible: true }).first().click();
  const sendHeading = page.getByRole("heading", { name: /^(문서 전송|Send document)$/ }).filter({ visible: true }).first();
  await sendHeading.waitFor({ state: "visible", timeout: 30000 });
  const sendModal = sendHeading.locator("xpath=ancestor::*[.//button[@subkey='cancelButton']][1]");
  const emailCheckbox = sendModal.locator('input[type="checkbox"][clonekey="useEmail"]').last();
  const smsCheckbox = sendModal.locator('input[type="checkbox"][clonekey="useSms"]').last();
  if (await emailCheckbox.isChecked().catch(() => false)) {
    await sendModal.locator('label[clonekey="useEmailLabel"]').last().click();
  }
  if (!(await smsCheckbox.isChecked().catch(() => false))) {
    await sendModal.locator('label[clonekey="useSmsLabel"]').last().click();
  }
  const recipientNameInput = sendModal.locator('input[name="flexdatalist-userName"]').last();
  await recipientNameInput.fill(job.memberName);
  const exactRecipientOption = page.getByRole("option", { name: job.memberName, exact: true });
  if (await exactRecipientOption.waitFor({ state: "visible", timeout: 1500 }).then(() => true).catch(() => false)) {
    await exactRecipientOption.click();
  }
  const phoneInput = sendModal.locator('input[type="tel"][subkey="inputOutsiderNumber"]').last();
  await phoneInput.waitFor({ state: "visible", timeout: 10000 });
  await phoneInput.fill(job.memberPhone);
  const messageBox = sendModal.getByRole("textbox", { name: "수신자에게 전달할 메시지를 입력하세요." });
  if (await messageBox.isVisible().catch(() => false)) await messageBox.fill(buildRefundRecipientMessage());

  assertRefundJobStillWithinValidity(job);
  const finalSendButton = sendModal.getByRole("button", { name: /^(전송|Send)$/ }).filter({ visible: true }).first();
  if (!(await finalSendButton.isEnabled())) throw new Error("이폼싸인 수신자 정보가 완성되지 않아 전송을 중단했습니다.");
  const onClick = await beforeFinalSend();
  assertMemberDispatchAllowed();
  if (typeof onClick === "function") onClick();
  await finalSendButton.click();
  const sendEvidence = await waitForSendEvidence(page, documentName, job.memberPhone);
  if (!isUnambiguousSendSuccess({ ...sendEvidence, documentName, recipientPhone: job.memberPhone })) {
    throw new Error("최종 전송 버튼 이후 성공 여부를 명확히 확인하지 못했습니다.");
  }
  return {
    documentName,
    documentId: sendEvidence.documentId,
    documentUrl: sendEvidence.url,
    evidence: sendEvidence.bodyText.slice(0, 500),
  };
}

async function fillFrameField(page, frame, fieldId, value) {
  const field = frame.locator(`#${fieldId}`);
  await field.waitFor({ state: "visible", timeout: 30000 });
  await field.click();
  await field.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await field.pressSequentially(String(value), { delay: 3 });
  await field.press("Enter");
}

async function clickFrameControl(frame, fieldId) {
  const control = frame.locator(`#${fieldId}`);
  await control.waitFor({ state: "visible", timeout: 30000 });
  await control.click({ force: true });
}

async function commitRefundWritingDateIfNeeded(page, frame, now = new Date()) {
  const complete = page.getByText(/(?:필수 입력 항목|Required fields)\s*\(8\s*\/\s*8\)/i);
  if (await complete.isVisible()) return;
  const dates = frame.locator('input[id^="dp"]:not([readonly]):not([disabled])').filter({ visible: true });
  const count = await dates.count();
  if (count === 0) return;
  if (count !== 1) throw new Error("환불동의서 작성일 입력란을 하나로 확인하지 못했습니다.");
  const date = dates.first();
  if (!(await date.inputValue()).trim()) {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(now);
    await date.click();
    await date.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
    await date.pressSequentially(today, { delay: 3 });
  }
  await date.press("Enter");
  await frame.locator(`#${EFORMSIGN_REFUND_FIELD_IDS.memberName}`).click();
}

async function waitForSendEvidence(page, documentName, recipientPhone) {
  const deadline = Date.now() + 30000;
  let last = { url: page.url(), bodyText: "", documentId: "" };
  let openedProgressDocuments = false;
  while (Date.now() < deadline) {
    last = await readRefundSendEvidence(page, documentName, recipientPhone);
    if (isUnambiguousSendSuccess({ ...last, documentName, recipientPhone })) return last;
    if (!openedProgressDocuments && /\/eform\/index\.html/.test(page.url())) {
      openedProgressDocuments = true;
      await page.goto(EFORMSIGN_PROGRESS_DOCUMENTS_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
      continue;
    }
    await sleep(500);
  }
  return last;
}

async function markSending(ref, job) {
  const now = FieldValue.serverTimestamp();
  const batch = db.batch();
  batch.set(ref, { status: "sending", sendClickedAt: now, updatedAt: now }, { merge: true });
  batch.set(db.collection("refundCases").doc(job.caseId), { status: "sending", sendClickedAt: now, updatedAt: now }, { merge: true });
  await batch.commit();
}

function restoreFields(data, fields) {
  return Object.fromEntries(fields.map(field => {
    const value = field.split(".").reduce((row, key) => row?.[key], data);
    return [field, value === undefined ? FieldValue.delete() : value];
  }));
}

async function deferClaim(ref, job) {
  await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (current?.dispatchToken !== job.dispatchToken || !["processing", "sending"].includes(current.status))
      throw new Error("refund_eform_quiet_claim_changed");
    const nextAllowedAt = memberDispatchWindow().nextAllowedAt;
    tx.update(ref, { ...job.dispatchUndo.job, nextAllowedAt,
      dispatchDeferrals: [...(current.dispatchDeferrals || []), { dispatchToken: job.dispatchToken, claimedAt: current.claimedAt,
        sendPreparedAt: current.sendClickedAt || null, deferredAt: new Date().toISOString(), providerPostCount: 0, nextAllowedAt }] });
    tx.update(db.collection("refundCases").doc(String(job.caseId || ref.id)), job.dispatchUndo.case);
  });
}

async function markSent(ref, job, sendResult) {
  const now = FieldValue.serverTimestamp();
  const batch = db.batch();
  batch.set(
    ref,
    {
      status: "done",
      documentId: sendResult.documentId,
      documentName: sendResult.documentName,
      documentUrl: sendResult.documentUrl,
      sendEvidence: sendResult.evidence,
      sentAt: now,
      completedAt: now,
      updatedAt: now,
      lastError: null,
    },
    { merge: true },
  );
  batch.set(
    db.collection("refundCases").doc(job.caseId),
    {
      status: "agreement_sent",
      eformsignDocumentName: sendResult.documentName,
      eformsignDocumentId: sendResult.documentId,
      eformsignDocumentUrl: sendResult.documentUrl,
      agreementSentAt: now,
      updatedAt: now,
    },
    { merge: true },
  );
  await batch.commit();
}

async function markFailure(ref, data, message, finalSendClicked) {
  const attempts = Number(data.attempts || 0);
  const maxAttempts = Number(data.maxAttempts || 3);
  const status = finalSendClicked ? "send_review_required" : attempts >= maxAttempts ? "failed" : "retry";
  const now = FieldValue.serverTimestamp();
  const caseId = String(data.caseId || ref.id);
  const batch = db.batch();
  batch.set(ref, { status, lastError: message.slice(0, 1200), updatedAt: now }, { merge: true });
  batch.set(db.collection("refundCases").doc(caseId), { status, lastError: message.slice(0, 1200), updatedAt: now }, { merge: true });
  await batch.commit();
  return { status };
}

async function persistSummary() {
  await writeFile(config.lastResultPath, `${JSON.stringify(summary, null, 2)}\n`);
  await appendFile(config.runLogPath, `${JSON.stringify(summary)}\n`);
  await recordAutomationStatus(db, {
    automationId: "eformsign-refund-queue",
    title: "이폼싸인 환불동의서 발송 큐",
    ownerArea: "refunds",
    status: summary.ok ? "healthy" : summary.reviewRequired ? "warning" : "failed",
    lastRunAt: summary.finishedAt || new Date().toISOString(),
    lastResult: summary.ok
      ? `처리 ${summary.processed}건 · 발송 ${summary.sent}건` + (summary.browserDeferred ? ` · 브라우저 대기 ${summary.browserDeferred}건` : "")
      : `실패 ${summary.failed}건 · 확인필요 ${summary.reviewRequired}건`,
    warnings: [summary.error, ...summary.jobs.filter((job) => job.error).map((job) => `${job.jobId}: ${job.error}`)].filter(Boolean),
  }).catch(() => {});
  console.log(JSON.stringify(summary, null, 2));
}

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith("--")) continue;
    const [name, inline] = value.slice(2).split("=", 2);
    if (inline !== undefined) parsed[name] = inline;
    else if (argv[index + 1] && !argv[index + 1].startsWith("--")) parsed[name] = argv[++index];
    else parsed[name] = true;
  }
  return parsed;
}

function timestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  const seconds = Number(value.seconds ?? value._seconds);
  return Number.isFinite(seconds) ? seconds * 1000 : Date.parse(String(value)) || 0;
}

function formatPhone(phone) {
  return String(phone).replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3");
}

function expandHome(value) {
  return value?.startsWith("~/") ? path.join(os.homedir(), value.slice(2)) : value;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
