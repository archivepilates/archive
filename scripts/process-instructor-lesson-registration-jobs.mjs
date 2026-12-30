#!/usr/bin/env node
import { signupCutover } from "./lib/archive-sign-cutover.mjs";
import { captureStudioMateNativeApiClient, readExactStudioMateMember } from "./lib/studiomate-native-contract-source.mjs";
import { sameMemberDisplayName } from "./lib/member-display-name.mjs";

import { archiveAutomationPath } from "./lib/archive-automation-paths.mjs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { recordAutomationStatus } from "./lib/archive-core-ops-logging.mjs";
import { acquireStudioMateBrowserLock } from "./lib/studiomate-browser-lock.mjs";
import { ensureStudioMateLoggedIn } from "./lib/studiomate-login.mjs";
import { appendIdleHeartbeatIfDue } from "./lib/idle-heartbeat.mjs";
import { syncImwebInstructorOrders } from "./lib/imweb-instructor-orders.mjs";
import { publishHistoricalDisplayProof } from "./lib/instructor-order-display-proof.mjs";
import { sanitizeImwebFailureDetails } from "./lib/imweb-read-failure.mjs";
import { verifyInstructorPaidOrder } from "./lib/imweb-instructor-order-source.mjs";
import { assertInstructorOrderAttendeeFamily, hasIntactInstructorOrderAttendeeResolution, orderFingerprint, orderLedgerId } from "./lib/imweb-instructor-order-policy.mjs";
import { memberDispatchWindow, assertMemberDispatchAllowed, isMemberDispatchDeferred } from "./lib/member-dispatch-window.mjs";
import { assertNewMemberForm, assertStudioMateRegistrationAvailable, getNewMemberGradeInput, getNewMemberPhoneInput, observeMemberSave } from "./lib/studiomate-registration-flow.mjs";
import { processInstructorLessonCancellations } from "./lib/instructor-lesson-cancellation-worker.mjs";
import { bookInstructorLessonPair, recheckInstructorLessonPair } from "./lib/instructor-lesson-paired-booking-browser.mjs";
import { issuedInstructorTicketId, instructorTicketReceipt, assertExistingInstructorTicketBinding, instructorTicketResponseDiagnostics, isStudioMateInstructorTicketIssueResponse } from "./lib/instructor-ticket-issue-evidence.mjs";
import {
  INSTRUCTOR_LESSON_TICKET_NAME,
  INSTRUCTOR_LESSON_TICKET_PRICE,
  assertInstructorWebsitePaymentForm,
  deriveInstructorLessonRegistrationState,
  isInstructorLessonWaitlist,
  exactMemberCandidates,
  matchesReturningInstructor,
  isInstructorMemberGrade,
  isInstructorLessonNewMemberTestRecipient,
  normalizeInstructorLessonName,
  normalizeInstructorLessonPhone,
  paymentMethodLabel,
  selectExactInstructorLessonTicket,
  staleExternalActionStatus,
} from "./lib/instructor-lesson-registration-contract.mjs";

const require = createRequire(import.meta.url);
const admin = require("../firebase/kangsain-functions/functions/node_modules/firebase-admin");
const { require: requireTs } = createRequire(new URL("../firebase/kangsain-functions/functions/package.json", import.meta.url))("tsx/cjs/api");
const { NEW_CONFIRMATION_POLICY, RETURNING_CONFIRMATION_POLICY, canCheckReturningTicket, exactSingleOrderLedger, exactSameBuyerRoundLedger, SAME_BUYER_ROUNDS_POLICY,
  canRecheckDeferredMember, newMemberCreationMatches,
  recentSingleInstructorOrder, recentSameBuyerRound, sameBuyerRoundCandidate, returningTicketJobMatches } =
  requireTs("../firebase/kangsain-functions/functions/src/instructorLessonRegistration/returningInstructorConfirmationPolicy.ts", import.meta.url);

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const config = {
  projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "archive-pilates",
  baseUrl: process.env.STUDIOMATE_WEB_BASE_URL || "https://arcpilates.studiomate.kr",
  profileDir: expandHome(process.env.STUDIOMATE_EMERGENCY_PROFILE_DIR || archiveAutomationPath("automation/browser-profile")),
  headless: process.env.HEADLESS !== "false",
  waitForLogin: process.env.WAIT_FOR_LOGIN === "true",
  limit: Math.max(1, Number(valueArg("--limit") || process.env.INSTRUCTOR_LESSON_REGISTRATION_LIMIT || "1")),
  jobId: valueArg("--job-id") || process.env.INSTRUCTOR_LESSON_REGISTRATION_JOB_ID || "",
  simulateNewMemberTest: args.has("--simulate-new-member-test"),
  runLogPath: expandHome(
    process.env.INSTRUCTOR_LESSON_REGISTRATION_RUN_LOG
      || archiveAutomationPath("automation/runs/instructor-lesson-registration.jsonl"),
  ),
  lastResultPath: expandHome(
    process.env.INSTRUCTOR_LESSON_REGISTRATION_LAST_RESULT
      || archiveAutomationPath("automation/reports/instructor-lesson-registration/latest.json"),
  ),
};

if (!admin.apps.length) admin.initializeApp({ projectId: config.projectId });
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
const Timestamp = admin.firestore.Timestamp;

const summary = {
  ok: false,
  mode: apply ? "apply" : "dry-run",
  source: "studiomate_instructor_lesson_playwright_queue",
  startedAt: new Date().toISOString(),
  processed: 0,
  completed: 0,
  waiting: 0,
  reviewRequired: 0,
  failed: 0,
  jobs: [],
};

await mkdir(path.dirname(config.runLogPath), { recursive: true });
await mkdir(path.dirname(config.lastResultPath), { recursive: true });
if (apply && !config.jobId) {
  summary.cancellations = await processInstructorLessonCancellations({ db, admin, apply, profileDir: config.profileDir,
    headless: config.headless, limit: config.limit });
  summary.reviewRequired += summary.cancellations.reviewRequired;
}
if (apply) await recoverStaleJobs();
if (apply && !config.jobId) {
  try { summary.websiteOrders = await syncImwebInstructorOrders(db, { apply: true, publishDisplay: publishHistoricalDisplayProof }); }
  catch (error) {
    summary.websiteOrders = { ok: false, error: error.message, errorCode: error.code || 'ORDER_INTAKE_FAILED',
      queryAlertObservedAt: error.queryAlertObservedAt || null,
      failureDetails: sanitizeImwebFailureDetails(error.failureDetails) };
    console.error(`홈페이지 강사레슨 접수 확인필요: ${error.message}`);
  }
}

const candidates = await loadCandidates(config.limit);
if (config.simulateNewMemberTest) {
  if (!config.jobId) throw new Error("신규회원 테스트는 --job-id로 한 건을 지정해야 합니다.");
  if (candidates.length !== 1 || !isInstructorLessonNewMemberTestRecipient(candidates[0].data)) {
    throw new Error("신규회원 테스트는 김기효 테스트 계정 한 건에만 사용할 수 있습니다.");
  }
}
if (!candidates.length) {
  summary.ok = summary.websiteOrders?.ok !== false && summary.reviewRequired === 0;
  summary.finishedAt = new Date().toISOString();
  appendIdleHeartbeatIfDue(config.runLogPath, summary, 30 * 60 * 1000);
  await writeFile(config.lastResultPath, `${JSON.stringify(summary, null, 2)}\n`);
  if (summary.cancellations?.processed) await persistSummary();
  process.exit(summary.ok ? 0 : 1);
}

if (!apply) {
  summary.ok = true;
  summary.jobs = candidates.map(({ ref, data }) => ({
    jobId: ref.id,
    memberName: data.memberName,
    phoneLast4: normalizeInstructorLessonPhone(data.memberPhone).slice(-4),
    lessonDate: data.lessonDate,
    currentStep: data.currentStep,
    status: data.status,
  }));
  summary.finishedAt = new Date().toISOString();
  await persistSummary();
  process.exit(0);
}

let releaseBrowserLock = null;
let context = null;
try {
  if (candidates.length) {
    releaseBrowserLock = await acquireStudioMateBrowserLock({
      owner: "instructor-lesson-registration-queue",
      waitMs: 5 * 60 * 1000,
    });
    const { chromium } = await import("playwright");
    context = await chromium.launchPersistentContext(config.profileDir, { headless: config.headless });
    for (const openPage of context.pages()) await openPage.close();
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(new URL("/users", config.baseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
    await ensureStudioMateLoggedIn(page, { headless: config.headless, waitForLogin: config.waitForLogin });
    for (const candidate of candidates) await runCandidate(candidate, page);
  }
} finally {
  await context?.close().catch(() => {});
  await releaseBrowserLock?.().catch(() => {});
}

summary.ok = summary.failed === 0 && summary.reviewRequired === 0 && summary.websiteOrders?.ok !== false;
summary.finishedAt = new Date().toISOString();
await persistSummary();
if (!summary.ok) process.exitCode = 1;

async function runCandidate(candidate, page) {
  const claimed = await claimJob(candidate.ref);
  if (!claimed) return;
  const newMemberSimulation = config.simulateNewMemberTest && isInstructorLessonNewMemberTestRecipient(claimed);
  if (claimed.blocked) {
    summary.processed += 1;
    summary.reviewRequired += 1;
    summary.jobs.push({
      jobId: candidate.ref.id,
      memberName: claimed.memberName,
      phoneLast4: normalizeInstructorLessonPhone(claimed.memberPhone).slice(-4),
      lessonDate: claimed.lessonDate,
      currentStep: claimed.currentStep,
      status: "review_required",
      error: "외부 작업 실행 흔적이 있어 자동 재시도를 차단했습니다.",
    });
    return;
  }
  const item = {
    jobId: candidate.ref.id,
    memberName: claimed.memberName,
    phoneLast4: normalizeInstructorLessonPhone(claimed.memberPhone).slice(-4),
    lessonDate: claimed.lessonDate,
    currentStep: claimed.currentStep,
    status: "processing",
  };
  const nativeDispatch = { attempted: false };
  summary.processed += 1;
  try {
    if (!page) throw new Error("StudioMate 브라우저가 준비되지 않았습니다.");
    const paid = await verifyInstructorPaidOrder(db, claimed);
    if (claimed.nightPreflight && claimed.externalOrder?.attendeeResolutionKey && !nightOrderReadback(claimed, paid)) {
      assertMemberDispatchAllowed();
    }
    const processed = await processStudioMateRegistration(page, candidate.ref, {
      ...claimed,
      newMemberSimulation,
      nativeDispatch,
    });
    item.status = processed.status;
    item.detail = processed.detail;
    if (processed.status === "completed") summary.completed += 1;
    else summary.waiting += 1;
  } catch (error) {
    if ((isMemberDispatchDeferred(error) || error.code === "STUDIOMATE_REGISTRATION_MAINTENANCE") && !nativeDispatch.attempted) {
      await deferClaim(candidate.ref, claimed, error.nextAllowedAt, error.code, claimed.nightPreflight === true);
      summary.processed -= 1;
      summary.deferred = (summary.deferred || 0) + 1;
      summary.jobs.push({ ...item, ...memberDispatchWindow(), status: "deferred",
        ...(error.code === "STUDIOMATE_REGISTRATION_MAINTENANCE"
          ? { reason: error.code, nextAllowedAt: error.nextAllowedAt } : {}) });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    const current = (await candidate.ref.get()).data() || claimed;
    if (current.claimToken && current.claimToken !== claimed.claimToken) {
      item.status = "review_required";
      item.error = "작업 임대가 변경되어 현재 작업자가 오류 상태를 덮어쓰지 않았습니다.";
      summary.reviewRequired += 1;
      summary.jobs.push(item);
      return;
    }
    const status = current.pairedBookingVerified && current.currentStep === "bookings" ? "review_required" : staleExternalActionStatus(current);
    await markFailure(candidate.ref, current, message, status);
    item.status = status;
    item.error = message;
    if (status === "review_required") summary.reviewRequired += 1;
    else summary.failed += 1;
  }
  summary.jobs.push(item);
}

async function processStudioMateRegistration(page, ref, job) {
  let memberId = String(job.studiomateMemberId || "");
  let mode = String(job.mode || "unresolved");
  let simulatedNewMember = false;
  let returningMember = false;
  let verifiedNewMember = false;
  if (!memberId || job.currentStep === "member" || job.nightPreflight) {
    const lookup = await lookupExactMember(page, job);
    if (lookup.matches.length > 1) {
      throw new Error("같은 전화번호의 StudioMate 회원이 2명 이상입니다. 회원카드를 먼저 병합·확인하세요.");
    }
    if (lookup.matches.length === 1) {
      const selected = lookup.matches[0];
      await selected.locator.click();
      await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
      const detail = await readVerifiedMemberDetail(page, lookup.apiMemberId);
      if (job.newMemberSimulation) {
        memberId = detail.memberId;
        mode = "new_member";
        simulatedNewMember = true;
      } else if (!isInstructorMemberGrade(detail.gradeText)) {
        throw new Error("기존 StudioMate 회원이 강사회원 등급이 아닙니다. 운영자가 회원등급을 확인하세요.");
      } else {
        memberId = detail.memberId;
        mode = job.memberCreatedByRegistration === true ? "new_member" : "returning_member";
        if (mode === "returning_member" && lookup.apiMemberName !== normalizeInstructorLessonName(job.memberName) &&
            sameMemberDisplayName(lookup.apiMemberName, job.memberName) && job.studiomateMemberId === memberId) {
          const readPage = await page.context().newPage();
          try {
            const api = await captureStudioMateNativeApiClient(readPage);
            lookup.verifiedOwner = await readExactStudioMateMember(api, job.memberPhone, { requireComplete: true });
          } finally {
            await readPage.close();
          }
        }
        if (mode === "returning_member" && !matchesReturningInstructor(job, lookup, memberId)) {
          throw new Error("기존 강사회원의 이름·회원번호·전체 연락처 일치를 확인하지 못했습니다.");
        }
        returningMember = !config.jobId && mode === "returning_member";
      }
    } else {
      if (!job.enrollmentPreflight) assertMemberDispatchAllowed();
      if (!lookup.verifiedZero) {
        throw new Error("StudioMate 검색 결과가 있으나 전화번호 정확 일치를 증명하지 못해 신규 생성을 중단했습니다.");
      }
      const created = await createInstructorMember(page, ref, job);
      memberId = created.memberId;
      verifiedNewMember = created.verifiedNewMember === true;
      mode = "new_member";
    }
    if (!returningMember && !job.nativeDispatch.attempted) assertMemberDispatchAllowed();
    await completeStep(ref, job.claimToken, "member", {
      mode,
      studiomateMemberId: memberId,
      memberCreatedByRegistration: mode === "new_member" && !simulatedNewMember,
      newMemberSimulation: simulatedNewMember,
      detail: simulatedNewMember
        ? "김기효 테스트 계정으로 신규 강사회원 후속 흐름 시뮬레이션"
        : mode === "new_member"
          ? "강사회원 신규 생성 검증 완료"
          : "기존 강사회원 정확매칭 완료",
      nextStep: "ticket",
    });
    job.nativeDispatch.attempted = false;
  }

  await openMemberDetail(page, memberId);
  const activeTicket = await findActiveInstructorTicket(page, job.lessonDate);
  const paidOrder = await verifyInstructorPaidOrder(db, job);
  if (activeTicket && job.externalOrder) {
    const payment = activeTicket.text.match(/결제\s*금액\s*([\d,]+)\s*원/);
    assertExistingInstructorTicketBinding(job, activeTicket);
    if (!payment || Number(payment[1].replaceAll(",", "")) !== paidOrder.assessment.paidAmount) {
      throw new Error("동일 수강일 수강권의 ID·결제액 연결 확인필요: 자동 재발급 금지");
    }
  }
  let ticketId = String(job.ticketId || "");
  let firstConfirmation;
  if (activeTicket) {
    ticketId = activeTicket.ticketId || ticketId;
  } else {
    if (job.ticketId || job.ticketIssueReceipt) throw new Error("기존 발급 증거가 있어 새 수강권 발급을 차단했습니다. 원본 연결 확인이 필요합니다.");
    const issued = await issueInstructorLessonTicket(page, ref, { ...job, mode, studiomateMemberId: memberId },
      returningMember || verifiedNewMember);
    ticketId = issued.ticketId;
    firstConfirmation = issued.firstConfirmation;
  }
  const completedOrder = await verifyInstructorPaidOrder(db, job);
  await completeStep(ref, job.claimToken, "ticket", {
    ticketId,
    firstConfirmation,
    ...(completedOrder ? { ticketPaymentAmount: completedOrder.assessment.paidAmount } : {}),
    detail: (activeTicket ? "기존 동일 수강일 수강권 재사용" : "강사레슨 (2T) 발급 검증 완료")
      + (job.externalOrder ? ` · 홈페이지 ${job.externalOrder.paidAmount.toLocaleString("ko-KR")}원 / 주문 ${job.externalOrder.orderNo}` : ""),
    nextStep: job.bookingAutomation === "same_group_pair_v1" ? "bookings" : "followup",
  });
  job.nativeDispatch.attempted = false;
  if (job.bookingAutomation === "same_group_pair_v1") {
    const bookingJob = { ...job, studiomateMemberId: memberId, ticketId };
    const nativeBooking = job.pairedBookingVerified
      ? await recheckInstructorLessonPair(page.context(), bookingJob)
      : await bookInstructorLessonPair(page.context(), bookingJob, {
      checkpoint: async (plan) => {
        assertMemberDispatchAllowed();
        await startExternalEffect(ref, job.claimToken, "bookings", "StudioMate 반배정·예약",
          { pairedBookingIntent: { userTicketId: plan.userTicketId, group: plan.group,
            lectureIds: plan.missing.map(session => session.lectureId) } });
        job.nativeDispatch.attempted = true;
      },
    });
    ticketId = nativeBooking.userTicketId;
    await completeStep(ref, job.claimToken, "bookings", {
      ticketId, nativeBooking, nextStep: "followup",
      detail: `${nativeBooking.group}반 두 세션 StudioMate 예약 확인`,
    });
    job.nativeDispatch.attempted = false;
  }
  await preparePostTicketSteps(ref, job.claimToken, {
    ...job,
    mode,
    studiomateMemberId: memberId,
    ticketId,
  });

  await verifyInstructorPaidOrder(db, job);
  return completeStudioMateRegistration(ref, job.claimToken, {
    mode,
    memberId,
    ticketId,
  });
}

async function lookupExactMember(page, job) {
  await page.goto(new URL("/users", config.baseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
  const search = page.locator('input[placeholder="이름 또는 전화번호로 검색"]').first();
  await search.waitFor({ state: "visible" });
  const searchResponse = page.waitForResponse(
    (response) => response.request().method() === "GET" && /\/v2\/staff\/members\/top-bar-search(?:\?|$)/.test(response.url()),
    { timeout: 15_000 },
  ).catch(() => null);
  await search.fill(normalizeInstructorLessonPhone(job.memberPhone));
  const response = await searchResponse;
  if (!response) throw new Error("StudioMate 회원 검색 응답을 확인하지 못했습니다.");
  const payload = await response.json().catch(() => null);
  if (!response.ok() || !payload) throw new Error(`StudioMate 회원 검색 실패: ${response.status()}`);
  const apiMembers = memberRowsFromPayload(payload);
  if (!apiMembers) throw new Error("StudioMate 회원 검색 응답 구조를 확인하지 못했습니다.");
  const rows = page.locator(".members .member");
  const candidates = [];
  const count = await rows.count();
  for (let index = 0; index < count; index += 1) {
    const locator = rows.nth(index);
    if (!(await locator.isVisible().catch(() => false))) continue;
    const text = await locator.innerText().catch(() => "");
    candidates.push({ locator, text, name: memberNameFromSearchText(text), phone: memberPhoneFromText(text) });
  }
  const matches = exactMemberCandidates(candidates, { phone: job.memberPhone, name: job.memberName });
  const apiMatches = exactMemberCandidates(apiMembers, { phone: job.memberPhone, name: job.memberName });
  if (apiMembers.length > 0 && apiMatches.length !== 1) {
    throw new Error("StudioMate 검색 응답에 회원이 있으나 전화번호 정확 일치가 1건이 아닙니다.");
  }
  if (apiMatches.length === 1 && matches.length !== 1) {
    throw new Error("StudioMate 검색 API와 화면의 전화번호 정확 일치 결과가 다릅니다.");
  }
  return {
    matches,
    candidates,
    apiMemberId: apiMatches.length === 1 ? String(apiMatches[0].id || "") : "",
    apiPhoneMatchCount: apiMatches.length,
    apiMemberName: apiMatches.length === 1 ? normalizeInstructorLessonName(apiMatches[0].name) : "",
    verifiedZero: apiMembers.length === 0 && candidates.length === 0,
  };
}

async function createInstructorMember(page, ref, job) {
  assertStudioMateRegistrationAvailable();
  await page.goto(new URL("/users/create", config.baseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
  const nameInput = page.locator('input[placeholder="이름을 입력해주세요"]').first();
  const phoneInput = await getNewMemberPhoneInput(page, config.baseUrl);
  await nameInput.fill(normalizeInstructorLessonName(job.memberName));
  await phoneInput.fill(normalizeInstructorLessonPhone(job.memberPhone));

  const gradeInput = await getNewMemberGradeInput(page, config.baseUrl);
  await gradeInput.click();
  const gradeOptions = page.locator(".el-select-dropdown__item:visible").filter({ hasText: /^강사회원$/ });
  await gradeOptions.first().waitFor({ state: "visible", timeout: 15_000 });
  if ((await gradeOptions.count()) !== 1) throw new Error("StudioMate 강사회원 등급 선택값을 정확히 찾지 못했습니다.");
  await gradeOptions.first().click();
  if (!isInstructorMemberGrade(await gradeInput.inputValue())) {
    throw new Error("StudioMate 강사회원 등급 선택 검증에 실패했습니다.");
  }

  const paidBefore = await verifyInstructorPaidOrder(db, job);
  const creationProof = job.enrollmentPreflight && !config.jobId && !job.newMemberSimulation
    ? nightOrderReadback(job, paidBefore) : null;
  if (creationProof) creationProof.creating = true;
  await assertNewMemberForm(page, { baseUrl: config.baseUrl,
    memberName: normalizeInstructorLessonName(job.memberName), memberPhone: normalizeInstructorLessonPhone(job.memberPhone) });
  assertStudioMateRegistrationAvailable();
  if (!creationProof) assertMemberDispatchAllowed();
  await startExternalEffect(ref, job.claimToken, "member", "member_create", {}, creationProof);
  if (!creationProof || Date.now() - Date.parse(creationProof.checkedAt) > 60_000) assertMemberDispatchAllowed();
  assertStudioMateRegistrationAvailable();
  job.nativeDispatch.attempted = true;
  await page.getByRole("button", { name: "회원 등록 완료", exact: true }).click();
  // Prove persistence by a fresh exact-phone lookup, not a versioned write-response URL.
  const saved = await observeMemberSave(page, config.baseUrl);
  const lookup = await lookupExactMember(page, job);
  if (lookup.matches.length !== 1 || !lookup.apiMemberId || (saved.memberId && lookup.apiMemberId !== saved.memberId)) {
    throw new Error("생성 후 StudioMate 검색 원천에서 동일 회원 ID·전화번호를 확인하지 못했습니다.");
  }
  if (creationProof && (normalizeInstructorLessonName(lookup.matches[0].name) !== normalizeInstructorLessonName(job.memberName)
    || lookup.apiMemberName !== normalizeInstructorLessonName(job.memberName))) {
    throw new Error("신규 강사회원 저장 후 이름 불일치: 수강권 발급 중단");
  }
  await lookup.matches[0].locator.click();
  const detail = await readVerifiedMemberDetail(page, lookup.apiMemberId);
  if (!isInstructorMemberGrade(detail.gradeText)) throw new Error("생성된 회원의 강사회원 등급을 확인하지 못했습니다.");
  return { memberId: detail.memberId, verifiedNewMember: Boolean(creationProof) };
}

async function readVerifiedMemberDetail(page, expectedMemberId) {
  await page.waitForURL(/\/users\/detail\?id=\d+/, { timeout: 30_000 });
  const memberId = new URL(page.url()).searchParams.get("id") || "";
  if (!/^\d+$/.test(memberId)) throw new Error("StudioMate 회원 ID를 확인하지 못했습니다.");
  if (!expectedMemberId || memberId !== String(expectedMemberId)) {
    throw new Error("StudioMate 검색 원천의 회원 ID와 상세 화면 ID가 다릅니다.");
  }
  const gradeText = await page.locator(".member-detail__header__user-grade").innerText().catch(() => "");
  if (!gradeText) throw new Error("StudioMate 회원 상세의 회원등급을 확인하지 못했습니다.");
  return { memberId, gradeText };
}

async function openMemberDetail(page, memberId) {
  await page.goto(new URL(`/users/detail?id=${encodeURIComponent(memberId)}`, config.baseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await page.locator(".member-detail__header").waitFor({ state: "visible", timeout: 30_000 });
}

async function findActiveInstructorTicket(page, lessonDate, refreshed = false) {
  const cards = page
    .locator(".member-basic__user-tickets")
    .first()
    .locator(".userticket-card, .ticket-card");
  const matches = [];
  const count = await cards.count();
  for (let index = 0; index < count; index += 1) {
    const locator = cards.nth(index);
    if (!await locator.isVisible()) continue;
    if (await locator.evaluate(element => Boolean(element.parentElement?.closest(".userticket-card, .ticket-card")))) continue;
    const text = await locator.innerText().catch(() => "");
    const title = normalizeInstructorLessonName(await locator.locator("h3").innerText().catch(() => ""));
    if (title !== INSTRUCTOR_LESSON_TICKET_NAME) continue;
    const dates = ticketDates(text);
    if (dates.length < 2) throw new Error("강사레슨 수강권의 이용 시작일·종료일을 확인하지 못했습니다.");
    if (dates[0] !== lessonDate || dates.at(-1) !== lessonDate) continue;
    matches.push({ locator, text, ticketId: await locator.getAttribute("data-id").catch(() => "") || "" });
  }
  if (matches.length > 1) {
    if (refreshed) throw new Error("동일 수강일의 강사레슨 (2T) 수강권이 2개 이상입니다.");
    await page.reload({ waitUntil: "networkidle", timeout: 60000 });
    await page.locator(".member-detail__header").waitFor({ state: "visible", timeout: 30000 });
    return findActiveInstructorTicket(page, lessonDate, true);
  }
  return matches[0] || null;
}

function nightOrderReadback(job, paid, now = Date.now()) {
  if (!paid) return null;
  const order = job.externalOrder;
  const checkedAt = new Date(now).toISOString();
  if (!order.attendeeResolutionKey) return recentSingleInstructorOrder(job, now)
    ? { fingerprint: orderFingerprint(paid.order), checkedAt } : null;
  const manifest = paid.attendeeResolution;
  const paymentCompleteTime = paid.assessment.paymentCompleteTime;
  return sameBuyerRoundCandidate(job) && manifest?.policy === SAME_BUYER_ROUNDS_POLICY && manifest.version === 2
    && manifest.resolutionKey === order.attendeeResolutionKey
    && recentSameBuyerRound(job, now, paymentCompleteTime)
    ? { fingerprint: manifest.sourceFingerprint, checkedAt, paymentCompleteTime, attendeeResolutionKey: manifest.resolutionKey } : null;
}

async function freshInstructorTicketOrder(ref, job, paid) {
  const proof = nightOrderReadback(job, paid);
  if (!proof) return null;
  const source = (await registration(ref.id).get()).data();
  const created = job.mode === "new_member" && job.enrollmentPreflight === true;
  if (!source || !returningTicketJobMatches(job, source)
    || source.mode !== (created ? "new_member" : "returning_member") || source.evidence?.studiomateMemberId !== job.studiomateMemberId
    || source.evidence?.memberCreatedByRegistration !== created || source.evidence?.newMemberSimulation
    || source.steps?.member?.status !== "verified") return null;
  const ledger = (await db.collection("imwebInstructorLessonOrders").doc(orderLedgerId(job.externalOrder.orderNo)).get()).data();
  const eligible = proof.attendeeResolutionKey ? exactSameBuyerRoundLedger(source, ledger, job.externalOrder)
    : recentSingleInstructorOrder(source) && exactSingleOrderLedger(source, ledger, job.externalOrder);
  return eligible && ledger?.fingerprint === proof.fingerprint
    ? { ...proof, policy: created ? NEW_CONFIRMATION_POLICY : RETURNING_CONFIRMATION_POLICY } : null;
}

async function issueInstructorLessonTicket(page, ref, job, verifiedInstructor) {
  assertStudioMateRegistrationAvailable();
  const cards = page
    .locator(".member-basic__user-tickets")
    .first()
    .locator(".userticket-card, .ticket-card");
  const addCard = cards.filter({ hasText: "새로운 수강권 만들기" });
  if ((await addCard.count()) !== 1) throw new Error("StudioMate 수강권 추가 버튼을 찾지 못했습니다.");
  await addCard.click();
  const dialog = page.locator(".ticket-issue-modal");
  await dialog.waitFor({ state: "visible" });
  const search = dialog.locator('input[placeholder="수강권명 검색"]').first();
  await search.fill(INSTRUCTOR_LESSON_TICKET_NAME);
  await page.waitForFunction(
    (ticketName) => [...document.querySelectorAll(".ticket-issue-modal .ticket-card h3")]
      .some((node) => String(node.textContent || "").replace(/\s+/g, " ").trim() === ticketName),
    INSTRUCTOR_LESSON_TICKET_NAME,
  );
  const ticketCards = dialog.locator(".ticket-card");
  const ticketSummaries = [];
  for (let index = 0; index < await ticketCards.count(); index += 1) {
    const locator = ticketCards.nth(index);
    ticketSummaries.push({
      locator,
      title: normalizeInstructorLessonName(await locator.locator("h3").innerText().catch(() => "")),
      text: await locator.innerText().catch(() => ""),
    });
  }
  const selected = selectExactInstructorLessonTicket(ticketSummaries);
  await selected.locator.locator(".ticket-card__click-listener").click();

  const startInput = dialog.locator('input[placeholder="이용시작일"]').first();
  await setElementDate(startInput, job.lessonDate);
  const endInput = dialog.locator('input[placeholder="이용종료일"]').first();
  await setElementDate(endInput, job.lessonDate);
  await dialog.getByRole("button", { name: "다음", exact: true }).click();
  await dialog.getByRole("button", { name: "완료", exact: true }).waitFor({ state: "visible" });
  await selectPaymentMethod(dialog, job.paymentMethod);
  if (job.externalOrder) {
    const { assessment } = await verifyInstructorPaidOrder(db, job);
    const fields = await dialog.locator(".price-input, .point-input").evaluateAll(nodes => nodes.map(node => ({
      label: node.querySelector("label")?.textContent?.trim(),
      value: node.querySelector("input")?.value,
      inputCount: node.querySelectorAll("input").length,
      visible: Boolean(node.querySelector("input")?.getClientRects().length),
    })));
    assertInstructorWebsitePaymentForm(fields, assessment.paidAmount);
  }

  const paidBefore = await verifyInstructorPaidOrder(db, job);
  const ticketProof = verifiedInstructor ? await freshInstructorTicketOrder(ref, job, paidBefore) : null;
  assertStudioMateRegistrationAvailable();
  if (!ticketProof) assertMemberDispatchAllowed();
  await startExternalEffect(ref, job.claimToken, "ticket", "ticket_issue", {}, ticketProof);
  const responsePromise = page.waitForResponse(isStudioMateInstructorTicketIssueResponse, { timeout: 15_000 })
    .catch(() => null);
  if (!ticketProof || Date.now() - Date.parse(ticketProof.checkedAt) > 60_000) assertMemberDispatchAllowed();
  assertStudioMateRegistrationAvailable();
  job.nativeDispatch.attempted = true;
  await dialog.getByRole("button", { name: "완료", exact: true }).click();
  await dialog.waitFor({ state: "hidden", timeout: 30_000 });
  const response = await responsePromise;
  const payload = response
    ? await response.json().catch(async () => ({ raw: await response.text() }))
    : null;
  if (response && !response.ok()) {
    throw new Error(`StudioMate 수강권 발급 실패: ${response.status()} ${JSON.stringify(payload).slice(0, 500)}`);
  }
  // Retain structure only so an accepted-but-unparseable response can be reconciled without replay.
  await commitClaimedState(ref, job.claimToken, {
    ticketIssueResponseObservation: { ...instructorTicketResponseDiagnostics({ observed: !!response,
      ok: response?.ok(), status: response?.status(), contentType: response?.headers()?.['content-type'], payload }),
      observedAt: FieldValue.serverTimestamp() },
    updatedAt: FieldValue.serverTimestamp(),
  }, { updatedAt: FieldValue.serverTimestamp() });
  const responseTicketId = issuedInstructorTicketId(payload);
  await commitClaimedState(ref, job.claimToken, {
    ticketIssueReceipt: { ...instructorTicketReceipt(job, responseTicketId), receivedAt: FieldValue.serverTimestamp() },
    updatedAt: FieldValue.serverTimestamp(),
  }, { updatedAt: FieldValue.serverTimestamp() });
  await openMemberDetail(page, job.studiomateMemberId);
  const verified = await findActiveInstructorTicket(page, job.lessonDate);
  if (!verified) throw new Error("발급 후 StudioMate 상세에서 강사레슨 (2T) 수강권을 확인하지 못했습니다.");
  let paidAfter;
  if (job.externalOrder) {
    paidAfter = await verifyInstructorPaidOrder(db, job);
    const { assessment } = paidAfter;
    const payment = verified.text.match(/결제\s*금액\s*([\d,]+)\s*원/);
    if (!payment || Number(payment[1].replaceAll(",", "")) !== assessment.paidAmount) {
      throw new Error("발급 후 홈페이지 결제금액과 수강권 결제금액 불일치: 자동 재발급 금지");
    }
  }
  if (verified.ticketId && verified.ticketId !== responseTicketId) throw new Error("발급 응답과 원본 수강권 고유번호 불일치: 자동 재발급 금지");
  const proof = ticketProof && /^\d+$/.test(responseTicketId || "") && await freshInstructorTicketOrder(ref, job, paidAfter);
  return { ticketId: responseTicketId, firstConfirmation: proof ? {
    ...proof, orderNo: job.externalOrder.orderNo, itemNo: job.externalOrder.itemNo,
    memberId: job.studiomateMemberId, ticketId: responseTicketId, lessonDate: job.lessonDate, paidAmount: paidAfter.assessment.paidAmount,
  } : undefined };
}

async function preparePostTicketSteps(ref, claimToken, job) {
  const paidOrder = await verifyInstructorPaidOrder(db, job);
  const registrationRef = registration(ref.id);
  const eformRef = db.collection("eformsignInstructorMemberJobs").doc(ref.id);
  await db.runTransaction(async (transaction) => {
    const [jobSnapshot, registrationSnapshot, eformSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(registrationRef),
      transaction.get(eformRef),
    ]);
    const currentJob = jobSnapshot.data() || {};
    if (!jobSnapshot.exists || currentJob.status !== "processing" || currentJob.claimToken !== claimToken) {
      throw new Error("수강권 확인 뒤 작업 임대가 변경되어 후속 처리 준비를 중단했습니다.");
    }
    if (!registrationSnapshot.exists) throw new Error("강사레슨 등록 원본을 찾지 못했습니다.");
    const registrationData = registrationSnapshot.data() || {};
    if (isInstructorLessonWaitlist(registrationData)) throw new Error("수강대기는 가입서·안내 자동 처리 대상이 아닙니다.");
    if (registrationData.externalOrderReviewRequired) throw new Error("홈페이지 주문 변경 확인필요: 후속 처리 중단");
    const currentSteps = registrationData.steps || {};
    const pairedBooking = currentJob.bookingAutomation === "same_group_pair_v1";
    if (pairedBooking && (currentSteps.bookings?.status !== "verified" || registrationData.nativeBooking?.status !== "verified")) {
      throw new Error("두 세션 예약 확인 전에는 가입서·확정 안내를 처리하지 않습니다.");
    }
    const now = FieldValue.serverTimestamp();
    const newMember = String(job.mode || currentJob.mode || "") === "new_member";
    const policy = (await transaction.get(db.doc("archiveSignPolicy/combined"))).data();
    const selection = signupCutover(registrationData, policy, eformSnapshot.exists, paidOrder?.order);
    const flow = newMember || (selection?.mode === "instructor-v1" && registrationData.evidence?.returningFirstConfirmation)
      ? selection : null;
    const eformStep = currentSteps.eformsign || {};
    const memoStep = currentSteps.memo || {};
    const confirmationStep = currentSteps.confirmation || {};
    const steps = {
      ...currentSteps,
      eformsign: newMember
        ? (eformStep.status && eformStep.status !== "pending"
          ? eformStep
          : flow?.mode === "review" ? stepValue("review_required", "강사회원 가입서", "개별 주문·회원 대조 필요 · 자동 발송 보류")
          : stepValue("queued", "강사회원 가입서", flow ? "아카이브 전자서명 · 통합 안내 대기" : "수강권 발급 뒤 이폼싸인 브라우저 큐 등록"))
        : stepValue("not_required", "강사회원 가입서", "재수강 강사회원은 재발송하지 않음"),
      memo: newMember
        ? (memoStep.status && memoStep.status !== "pending"
          ? memoStep
          : stepValue("waiting_external", "가입서 완료 메모", "가입서 완료 뒤 자동 등록"))
        : stepValue("not_required", "가입서 완료 메모", "재수강 건"),
      bookings: pairedBooking ? currentSteps.bookings
        : stepValue("not_required", "반배정·예약", "수업 생성 시 운영자가 StudioMate에서 직접 처리"),
      confirmation: confirmationStep.status && confirmationStep.status !== "pending"
        ? confirmationStep
        : stepValue("pending", "예약확정 안내", "수강권 발급 확인 후 알림톡 자동 등록"),
    };
    transaction.update(registrationRef, {
      ...(flow ? { archiveSignFlow: flow } : {}),
      mode: job.mode || currentJob.mode,
      steps,
      nextAction: newMember ? "강사회원 가입서 발송·작성 대기" : "없음",
      updatedAt: now,
    });
    if (newMember && !eformSnapshot.exists && String(steps.eformsign?.status || "") !== "verified") {
      transaction.set(eformRef, {
        jobId: ref.id,
        registrationId: ref.id,
        studioId: job.studioId,
        memberName: job.memberName,
        memberPhone: normalizeInstructorLessonPhone(job.memberPhone),
        lessonDate: job.lessonDate,
        studiomateMemberId: job.studiomateMemberId,
        ticketName: INSTRUCTOR_LESSON_TICKET_NAME,
        ticketPrice: paidOrder?.assessment.paidAmount ?? INSTRUCTOR_LESSON_TICKET_PRICE,
        ...(flow ? { archiveSignFlow: flow } : {}),
        status: flow ? (flow.mode === "review" ? "archive_review" : "archive_waiting") : "pending",
        attempts: 0,
        maxAttempts: 3,
        externalEffectStarted: false,
        createdAt: now,
        updatedAt: now,
      });
    }
  });
}

async function completeStudioMateRegistration(ref, claimToken, { mode, memberId, ticketId }) {
  const registrationRef = registration(ref.id);
  let state = { status: "processing", nextAction: "회원·수강권 검증 중" };
  await db.runTransaction(async (transaction) => {
    const [jobSnapshot, registrationSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(registrationRef),
    ]);
    const currentJob = jobSnapshot.data() || {};
    if (!jobSnapshot.exists || currentJob.status !== "processing" || currentJob.claimToken !== claimToken) {
      throw new Error("수강권 발급 완료 전 작업 임대가 변경되었습니다.");
    }
    if (!registrationSnapshot.exists) throw new Error("강사레슨 등록 원본을 찾지 못했습니다.");
    const registrationData = registrationSnapshot.data() || {};
    if (isInstructorLessonWaitlist(registrationData)) throw new Error("수강대기는 발급 완료 처리 대상이 아닙니다.");
    if (registrationData.cancellation?.jobId || registrationData.externalOrderReviewRequired) {
      throw new Error("홈페이지 주문 변경·취소 확인필요: 등록 완료 중단");
    }
    const steps = registrationData.steps || {};
    state = deriveInstructorLessonRegistrationState({ mode, steps, bookingAutomation: registrationData.bookingAutomation });
    const now = FieldValue.serverTimestamp();
    transaction.set(ref, {
      status: "done",
      currentStep: "complete",
      claimToken: null,
      claimedAt: null,
      claimedBy: null,
      leaseExpiresAt: null,
      nextRunAt: null,
      mode,
      studiomateMemberId: memberId,
      ticketId,
      externalEffectStarted: false,
      effectType: null,
      effectStartedAt: null,
      lastError: null,
      completedAt: now,
      updatedAt: now,
    }, { merge: true });
    transaction.update(registrationRef, {
      status: state.status,
      nextAction: state.nextAction,
      steps,
      ...(state.status === "action_required" ? {} : { lastError: null }),
      ...(state.status === "completed" ? { completedAt: now } : {}),
      updatedAt: now,
    });
  });
  return {
    status: state.status,
    detail: state.status === "completed"
      ? "회원·수강권·안내 검증 완료"
      : `수강권 발급 완료 · ${state.nextAction}`,
  };
}

async function setElementDate(locator, value) {
  const display = displayDate(value);
  await locator.click();
  await locator.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await locator.fill(display).catch(async () => {
    await locator.evaluate((element, nextValue) => {
      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      nativeSetter?.call(element, nextValue);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, display);
  });
  await locator.press("Enter").catch(() => {});
}

async function loadCandidates(limit) {
  if (config.jobId) {
    const snapshot = await db.collection("studiomateInstructorLessonJobs").doc(config.jobId).get();
    return snapshot.exists ? [{ ref: snapshot.ref, data: snapshot.data() }] : [];
  }
  const snapshots = await Promise.all(
    ["pending", "retry"].map((status) =>
      db.collection("studiomateInstructorLessonJobs").where("status", "==", status).get()),
  );
  const now = Date.now();
  const window = memberDispatchWindow(now);
  return snapshots.flatMap((snapshot) => snapshot.docs)
    .map((doc) => ({ ref: doc.ref, data: doc.data() }))
    .filter(({ data }) => window.allowed
      ? !data.nextRunAt || timestampMillis(data.nextRunAt) <= now
      : eligibleNightJob(data, window, now))
    .sort((a, b) => timestampMillis(a.data.createdAt) - timestampMillis(b.data.createdAt))
    .slice(0, limit);
}

function eligibleNightJob(data, window, now) {
  return !config.jobId && window.nextAllowedAt != null && data.status === "pending"
    && data.attempts === 0 && !data.claimToken && canCheckReturningTicket(data, now)
    && data.nightEnrollmentCheckedUntil !== window.nextAllowedAt
    && (data.nightReturningCheckedUntil !== window.nextAllowedAt || canRecheckDeferredMember(data, window.nextAllowedAt))
    && (!data.nextRunAt || timestampMillis(data.nextRunAt) <= now ||
      (data.nextAllowedAt === window.nextAllowedAt && timestampMillis(data.nextRunAt) === Date.parse(window.nextAllowedAt)));
}

async function claimJob(ref) {
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const source = await transaction.get(registration(ref.id));
    if (isInstructorLessonWaitlist(source.data())) {
      // An orphan must leave the runnable queue or it can starve later paid jobs.
      if (snapshot.exists && ["pending", "retry"].includes(String(snapshot.data()?.status || ""))) {
        transaction.set(ref, { status: "review_required", nextRunAt: null,
          lastError: "수강대기 원본에 발급 작업이 연결돼 자동 처리를 차단했습니다.",
          updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      return null;
    }
    if (source.data()?.cancellation?.jobId) return null;
    if (!snapshot.exists || !["pending", "retry"].includes(String(snapshot.data()?.status || ""))) return null;
    const data = snapshot.data();
    const r = source.data() || {};
    if ((data.bookingAutomation === "same_group_pair_v1" || r.bookingAutomation === "same_group_pair_v1")
      && !pairedBookingSourceMatches(data, r, ref.id)) {
      const message = "대기 확정 접수와 자동 반배정 작업 원본이 일치하지 않습니다.";
      transaction.update(ref, { status: "review_required", nextRunAt: null, lastError: message, updatedAt: FieldValue.serverTimestamp() });
      if (source.exists) transaction.update(source.ref || registration(ref.id), { status: "action_required",
        nextAction: "반배정 접수 원본 확인", lastError: message, updatedAt: FieldValue.serverTimestamp() });
      return { ...data, blocked: true };
    }
    const nowMs = Date.now();
    const window = memberDispatchWindow(nowMs);
    const nightCandidate = !window.allowed && eligibleNightJob(data, window, nowMs);
    const lookupMayStart = !config.jobId && data.status === "pending" && data.attempts === 0 && !data.claimToken
      && returningTicketJobMatches(data, r)
      && (recentSingleInstructorOrder(r, nowMs) || (
        sameBuyerRoundCandidate(data) && sameBuyerRoundCandidate(r) && exactSameBuyerRoundLedger(r,
          (await transaction.get(db.collection("imwebInstructorLessonOrders").doc(orderLedgerId(data.externalOrder.orderNo)))).data(),
          data.externalOrder)
      ));
    const nightPreflight = nightCandidate && lookupMayStart;
    if (nightCandidate && !nightPreflight) {
      transaction.update(ref, { nightReturningCheckedUntil: window.nextAllowedAt, nightEnrollmentCheckedUntil: window.nextAllowedAt });
      return null;
    }
    if (data.nextRunAt && timestampMillis(data.nextRunAt) > nowMs && !nightPreflight) return null;
    if (data.externalEffectStarted || data.effectStartedAt) {
      const message = "외부 작업 실행 흔적이 있어 자동 재시도를 차단했습니다.";
      const stateStep = registrationStepName(data.currentStep);
      transaction.set(ref, {
        status: "review_required",
        lastError: message,
        nextRunAt: null,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      transaction.update(registration(ref.id), {
        status: "action_required",
        nextAction: "외부 작업 결과 운영자 확인",
        lastError: message,
        [`steps.${stateStep}`]: stepValue(
          "review_required",
          stepLabel(stateStep),
          message,
        ),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { ...data, blocked: true };
    }
    if (!window.allowed && !nightPreflight) {
      transaction.update(ref, {
        nextRunAt: Timestamp.fromMillis(Date.parse(window.nextAllowedAt)),
        nextAllowedAt: window.nextAllowedAt,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return null;
    }
    const attempts = Number(data.attempts || 0) + 1;
    const claimToken = randomUUID();
    transaction.set(ref, {
      status: "processing",
      attempts,
      claimToken,
      claimedBy: `${os.hostname()}:${process.pid}`,
      claimedAt: FieldValue.serverTimestamp(),
      leaseExpiresAt: Timestamp.fromMillis(Date.now() + 30 * 60 * 1000),
      nextRunAt: null,
      updatedAt: FieldValue.serverTimestamp(),
      lastError: null,
    }, { merge: true });
    transaction.set(registration(ref.id), {
      status: "processing",
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    // Carry proof through a 23:00 boundary even if the first lookup started during the day.
    const enrollmentPreflight = !config.jobId && data.status === "pending" && data.attempts === 0 && !data.claimToken
      && data.currentStep === "member" && !data.studiomateMemberId
      && canCheckReturningTicket(data, nowMs) && lookupMayStart;
    return { ...data, attempts, claimToken, nightPreflight, enrollmentPreflight, dispatchUndo: restoreFields(data,
      ["status", "attempts", "claimToken", "claimedBy", "claimedAt", "leaseExpiresAt", "lastError"]) };
  });
}

function restoreFields(data, fields) {
  return Object.fromEntries(fields.map(field => [field, data[field] === undefined ? FieldValue.delete() : data[field]]));
}

async function deferClaim(ref, job, nextAllowedAt = memberDispatchWindow().nextAllowedAt, reason = "MEMBER_DISPATCH_DEFERRED", checkedNight = false) {
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const source = await transaction.get(registration(ref.id));
    const current = snapshot.data();
    if (current?.claimToken !== job.claimToken || current.status !== "processing") {
      throw new Error("instructor_registration_quiet_claim_changed");
    }
    transaction.update(ref, {
      ...job.dispatchUndo,
      externalEffectStarted: false,
      effectType: null,
      effectStartedAt: null,
      nextRunAt: Timestamp.fromMillis(Date.parse(nextAllowedAt)),
      nextAllowedAt,
      ...(checkedNight && reason !== "STUDIOMATE_REGISTRATION_MAINTENANCE"
        ? { nightReturningCheckedUntil: nextAllowedAt, nightEnrollmentCheckedUntil: nextAllowedAt } : {}),
      updatedAt: FieldValue.serverTimestamp(),
      dispatchDeferrals: [...(current.dispatchDeferrals || []), {
        claimToken: job.claimToken, claimedAt: current.claimedAt,
        deferredStep: current.currentStep,
        effectPreparedAt: current.effectStartedAt || null, deferredAt: new Date().toISOString(),
        providerPostCount: 0, nextAllowedAt,
        reason,
      }],
    });
    // Preserve verified prior steps and any concurrent operator hold/cancellation.
    if (source.exists && !source.data().cancellation && !source.data().externalOrderReviewRequired
      && source.data().status === "processing") {
      transaction.update(registration(ref.id), {
        nextAction: reason === "STUDIOMATE_REGISTRATION_MAINTENANCE"
          ? "StudioMate 회원등록 개편 점검 종료 후 원본 재검증 대기"
          : "회원·수강권 자동 처리 가능 시간 대기 (09:00 이후)",
        ...(current.externalEffectStarted ? {
          [`steps.${current.currentStep}`]: stepValue("pending", stepLabel(current.currentStep),
            reason === "STUDIOMATE_REGISTRATION_MAINTENANCE" ? "개편 점검시간으로 외부 작업 보류" : "발송 가능 시간까지 외부 작업 보류"),
        } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });
}

async function startExternalEffect(ref, claimToken, stepName, effectType, extraJobValues = {}, orderProof = null) {
  const now = FieldValue.serverTimestamp();
  await commitClaimedState(ref, claimToken, {
    status: "processing",
    currentStep: stepName,
    externalEffectStarted: true,
    effectType,
    effectStartedAt: now,
    ...extraJobValues,
    updatedAt: now,
  }, {
    status: "processing",
    nextAction: `${effectType} 결과 확인 중`,
    [`steps.${stepName}`]: stepValue("processing", stepLabel(stepName), "외부 작업 실행 중"),
    updatedAt: now,
  }, orderProof);
}

async function completeStep(ref, claimToken, stepName, values = {}) {
  const now = FieldValue.serverTimestamp();
  const evidence = {};
  if (values.studiomateMemberId) evidence.studiomateMemberId = values.studiomateMemberId;
  if (values.ticketId) evidence.ticketId = values.ticketId;
  if (Number.isFinite(values.ticketPaymentAmount)) evidence.ticketPaymentAmount = values.ticketPaymentAmount;
  if (values.firstConfirmation) {
    if (values.firstConfirmation.policy === NEW_CONFIRMATION_POLICY) evidence.newMemberFirstConfirmation = values.firstConfirmation;
    else if (values.firstConfirmation.policy === RETURNING_CONFIRMATION_POLICY) evidence.returningFirstConfirmation = values.firstConfirmation;
  }
  await commitClaimedState(ref, claimToken, {
    status: "processing",
    currentStep: values.nextStep || stepName,
    externalEffectStarted: false,
    effectType: null,
    effectStartedAt: null,
    ...(values.mode ? { mode: values.mode } : {}),
    ...(typeof values.memberCreatedByRegistration === "boolean"
      ? { memberCreatedByRegistration: values.memberCreatedByRegistration }
      : {}),
    ...(typeof values.newMemberSimulation === "boolean"
      ? { newMemberSimulation: values.newMemberSimulation }
      : {}),
    ...(values.studiomateMemberId ? { studiomateMemberId: values.studiomateMemberId } : {}),
    ...(values.ticketId ? { ticketId: values.ticketId } : {}),
    ...(values.nativeBooking ? { pairedBookingVerified: true, pairedBookingProof: values.nativeBooking } : {}),
    updatedAt: now,
  }, {
    status: "processing",
    ...(values.mode ? { mode: values.mode } : {}),
    nextAction: nextStepLabel(values.nextStep),
    [`steps.${stepName}`]: stepValue("verified", stepLabel(stepName), values.detail || "검증 완료"),
    ...Object.fromEntries(Object.entries(evidence).map(([key, value]) => [`evidence.${key}`, value])),
    ...(values.nativeBooking ? { nativeBooking: { ...values.nativeBooking, verifiedAt: now } } : {}),
    ...(typeof values.memberCreatedByRegistration === "boolean"
      ? { "evidence.memberCreatedByRegistration": values.memberCreatedByRegistration }
      : {}),
    ...(typeof values.newMemberSimulation === "boolean"
      ? { "evidence.newMemberSimulation": values.newMemberSimulation }
      : {}),
    updatedAt: now,
  });
}

async function commitClaimedState(ref, claimToken, jobPatch, registrationPatch, orderProof = null) {
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const registrationSnapshot = await transaction.get(registration(ref.id));
    if (isInstructorLessonWaitlist(registrationSnapshot.data())) throw new Error("수강대기는 자동 발급·발송 대상이 아닙니다.");
    if (registrationSnapshot.data()?.cancellation?.jobId) throw new Error("강사레슨 취소 요청으로 등록 후속 처리를 중단합니다.");
    if (registrationSnapshot.data()?.externalOrderReviewRequired) throw new Error("홈페이지 주문 변경으로 자동 처리 중단: 운영자 확인필요");
    const current = snapshot.data() || {};
    if (!snapshot.exists || current.status !== "processing" || current.claimToken !== claimToken) {
      throw new Error("강사레슨 작업 임대가 변경되어 외부 작업 결과 반영을 중단했습니다.");
    }
    if (orderProof) {
      const row = registrationSnapshot.data() || {};
      const order = current.externalOrder;
      const ledger = order && (await transaction.get(db.collection("imwebInstructorLessonOrders").doc(orderLedgerId(order.orderNo)))).data();
      const created = orderProof.policy === NEW_CONFIRMATION_POLICY;
      const validStep = orderProof.creating
        ? jobPatch.effectType === "member_create" && newMemberCreationMatches(current, row)
        : jobPatch.effectType === "ticket_issue" && current.currentStep === "ticket"
          && current.mode === (created ? "new_member" : "returning_member") && row.mode === current.mode
          && row.steps?.member?.status === "verified" && row.steps?.ticket?.status === "pending"
          && row.evidence?.studiomateMemberId === current.studiomateMemberId
          && row.evidence?.memberCreatedByRegistration === created && current.memberCreatedByRegistration === created
          && !row.evidence?.newMemberSimulation && !current.newMemberSimulation;
      const now = Date.now();
      const allocated = Boolean(order?.attendeeResolutionKey);
      const passes = allocated
        ? orderProof.attendeeResolutionKey === order.attendeeResolutionKey
          && sameBuyerRoundCandidate(current)
          && recentSameBuyerRound(current, now, orderProof.paymentCompleteTime)
          && exactSameBuyerRoundLedger(row, ledger, order)
          && hasIntactInstructorOrderAttendeeResolution(ledger.attendeeResolution)
        : !orderProof.attendeeResolutionKey && recentSingleInstructorOrder(current, now)
          && recentSingleInstructorOrder(row, now) && exactSingleOrderLedger(row, ledger, order);
      if (!validStep || ref.id !== current.registrationId || !passes || !returningTicketJobMatches(current, row)
        || ledger?.fingerprint !== orderProof.fingerprint || current.ticketId || current.ticketIssueReceipt
        || row.evidence?.ticketId || current.externalEffectStarted || current.effectStartedAt) {
        throw new Error("강사레슨 결제·회원 원본 또는 발급 선점 변경: 저장 중단");
      }
      if (allocated) {
        const manifest = ledger.attendeeResolution;
        const family = await Promise.all(manifest.attendees.map(async a => a.registrationId === ref.id ? row
          : (await transaction.get(registration(a.registrationId))).data()));
        assertInstructorOrderAttendeeFamily(manifest, family);
      }
    }
    if (current.bookingAutomation === "same_group_pair_v1" && !pairedBookingSourceMatches(current, registrationSnapshot.data(), ref.id)) {
      throw new Error("자동 반배정 승인 원본이 변경되었습니다.");
    }
    transaction.set(ref, jobPatch, { merge: true });
    if (registrationPatch) transaction.update(registration(ref.id), registrationPatch);
  });
}

async function markFailure(ref, job, message, status, staleBefore = null) {
  const currentStep = registrationStepName(job.currentStep);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const source = await transaction.get(registration(ref.id));
    if (source.data()?.cancellation?.jobId) return;
    const current = snapshot.data() || {};
    if (!snapshot.exists || current.status !== "processing" || (current.claimToken || null) !== (job.claimToken || null)) return;
    if (staleBefore !== null && timestampMillis(current.leaseExpiresAt) > staleBefore) return;
    transaction.set(ref, {
      status,
      claimToken: null,
      claimedAt: null,
      claimedBy: null,
      leaseExpiresAt: null,
      lastError: message.slice(0, 1200),
      nextRunAt: status === "retry" ? Timestamp.fromMillis(Date.now() + 5 * 60 * 1000) : null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    transaction.update(registration(ref.id), {
      status: status === "review_required" ? "action_required" : status,
      nextAction: status === "review_required" ? "운영자 확인" : "자동 재시도 대기",
      lastError: message.slice(0, 500),
      [`steps.${currentStep}`]: stepValue(status, stepLabel(currentStep), message.slice(0, 240)),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

async function recoverStaleJobs() {
  const snapshot = config.jobId
    ? { docs: [await db.collection("studiomateInstructorLessonJobs").doc(config.jobId).get()]
      .filter(doc => doc.exists && doc.data().status === "processing") }
    : await db.collection("studiomateInstructorLessonJobs").where("status", "==", "processing").limit(20).get();
  const now = Date.now();
  for (const doc of snapshot.docs) {
    const data = doc.data();
    if (timestampMillis(data.leaseExpiresAt) > now) continue;
    const status = staleExternalActionStatus(data);
    await markFailure(doc.ref, data, "작업자 중단 후 임대시간이 만료되었습니다.", status, now);
  }
}

async function persistSummary() {
  await writeFile(config.lastResultPath, `${JSON.stringify(summary, null, 2)}\n`);
  await appendFile(config.runLogPath, `${JSON.stringify(summary)}\n`);
  await recordAutomationStatus(db, {
    automationId: "instructor-lesson-registration-queue",
    title: "강사레슨 등록 자동화",
    ownerArea: "instructor-lessons",
    status: summary.ok ? "healthy" : summary.reviewRequired ? "warning" : "failed",
    lastRunAt: summary.finishedAt || new Date().toISOString(),
    lastResult: `처리 ${summary.processed}건 · 완료 ${summary.completed}건 · 대기 ${summary.waiting}건`
      + (summary.websiteOrders?.historicalHoldCount ? ` · 과거 공동 보류 ${summary.websiteOrders.historicalHoldCount}건` : ""),
    warnings: [...summary.jobs, ...(summary.cancellations?.results || [])].filter((job) => job.error || job.status === "review_required")
      .map((job) => `${job.jobId}: ${job.error || "취소 원본 확인 필요"}`),
  }).catch(() => {});
  console.log(JSON.stringify(summary, null, 2));
}

function registration(id) {
  return db.collection("instructorLessonRegistrations").doc(id);
}

function stepValue(status, label, detail) {
  return { status, label, detail, updatedAt: FieldValue.serverTimestamp() };
}

function stepLabel(stepName) {
  return {
    member: "회원·등급 확인",
    ticket: "강사레슨 (2T) 발급",
    bookings: "StudioMate 반배정·예약",
  }[stepName] || stepName;
}

function registrationStepName(stepName) {
  return String(stepName || "member");
}

function nextStepLabel(stepName) {
  return {
    ticket: "강사레슨 (2T) 수강권 확인",
    bookings: "StudioMate 반배정·두 세션 예약 대기",
    followup: "가입서 후속 처리 준비",
  }[stepName] || "처리 중";
}

function pairedBookingSourceMatches(job, row, id) {
  return row?.bookingAutomation === "same_group_pair_v1" && job.bookingAutomation === row.bookingAutomation
    && row.source?.type === "archive_core_operator" && row.waitlistHistory?.conversionSource === "core_roster"
    && row.courseKind === "standard" && !row.cancellation && !row.nativeRosterReconciliation && !job.externalOrder
    && row.registrationId === id && job.registrationId === id && row.studioId === job.studioId
    && row.lessonDate === job.lessonDate && row.memberName === job.memberName && row.memberPhone === job.memberPhone
    && row.paymentMethod === job.paymentMethod && row.ticketName === job.ticketName
    && row.bookingDailyLimitAcknowledged === job.bookingDailyLimitAcknowledged
    && row.operatorChecks?.paymentConfirmed === true && row.operatorChecks?.seatConfirmed === true;
}

function memberNameFromSearchText(text) {
  return normalizeInstructorLessonName(String(text || "").split(/\n/)[0]);
}

function memberPhoneFromText(text) {
  return String(text || "").match(/01\d[\s-]*\d{3,4}[\s-]*\d{4}/)?.[0] || "";
}

function memberRowsFromPayload(payload) {
  const candidates = [
    payload,
    payload?.data,
    payload?.members,
    payload?.items,
    payload?.content,
    payload?.results,
    payload?.rows,
    payload?.list,
    payload?.data?.members,
    payload?.data?.items,
    payload?.data?.content,
    payload?.data?.results,
    payload?.data?.rows,
    payload?.data?.list,
  ];
  const rows = candidates.find((value) => Array.isArray(value));
  if (!rows) return null;
  return rows.map((row) => ({
    id: row?.id || row?.memberId || row?.userId || row?.user?.id || "",
    name: row?.name || row?.memberName || row?.userName || row?.user?.name || "",
    phone: row?.phone || row?.phoneNumber || row?.mobile || row?.mobilePhone || row?.contact || row?.user?.phone || "",
  }));
}

function ticketDates(value) {
  return [...String(value || "").matchAll(/(20\d{2})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})/g)]
    .map((match) => `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`);
}

async function selectPaymentMethod(dialog, value) {
  const label = paymentMethodLabel(value);
  if (!label) throw new Error("StudioMate 결제수단 값이 없습니다.");
  const paymentPanel = dialog.locator(".payment-form__element.right").first();
  await paymentPanel.waitFor({ state: "visible", timeout: 20_000 });
  const action = paymentPanel.getByText(label, { exact: true });
  if ((await action.count()) !== 1) throw new Error(`StudioMate ${label} 결제수단 입력을 정확히 찾지 못했습니다.`);
  await action.click();
}

function displayDate(value) {
  const [year, month, day] = String(value).split("-").map(Number);
  return `${year}. ${month}. ${day}.`;
}

function timestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  const seconds = Number(value.seconds ?? value._seconds);
  return Number.isFinite(seconds) ? seconds * 1000 : Date.parse(String(value)) || 0;
}

function valueArg(name) {
  const argv = process.argv.slice(2);
  const inline = argv.find((value) => value.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] || "" : "";
}

function expandHome(value) {
  return value?.startsWith("~/") ? path.join(os.homedir(), value.slice(2)) : value;
}
