#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const surfaces = valuesFor("--surface");
const selectedSurfaces = surfaces.length ? surfaces : ["archivein", "core"];
const expectedSha = valueFor("--sha") || git(["rev-parse", "HEAD"]);
const cacheBust = `codex=${Date.now()}`;

const checks = [];

if (selectedSurfaces.includes("archivein")) {
  checks.push(
    jsonCheck("archivein-release-custom-domain", "https://in.archivepilates.com/release.json", (json) => json?.source?.head === expectedSha),
    jsonCheck("archivein-release-webapp-path", "https://archive-pilates.web.app/archivein/release.json", (json) => json?.source?.head === expectedSha),
    textCheck("onsite-welcome-retired-custom-domain", "https://in.archivepilates.com/onsiteWelcome/", [
      "data-onsite-welcome-retired", "https://arcpilates.studiomate.kr/users/create",
    ]),
    textCheck("onsite-welcome-retired-webapp-path", "https://archive-pilates.web.app/archivein/onsiteWelcome/", [
      "data-onsite-welcome-retired", "https://arcpilates.studiomate.kr/users/create",
    ]),
    textCheck("archivein-root-retired-custom-domain", "https://in.archivepilates.com/", [
      "ARCHIVE IN 운영자 앱 종료 안내",
      "ARCHIVE CORE",
    ]),
    textCheck("archivein-root-retired-webapp-path", "https://archive-pilates.web.app/archivein/", [
      "ARCHIVE IN 운영자 앱 종료 안내",
      "ARCHIVE CORE",
    ]),
    textCheck("private-chart-upload-custom-domain", "https://in.archivepilates.com/private-chart/", [
      "프라이빗 오늘 기록",
      "기록 저장 · 리포트 확인",
      "선택 기록",
      "uploadMediaFileDirect",
      "completeMediaUpload",
      "Drive 직접 업로드 중",
      "focusMediaUploadPanelIfRequested",
    ]),
    textCheck("private-chart-upload-webapp-path", "https://archive-pilates.web.app/archivein/private-chart/", [
      "프라이빗 오늘 기록",
      "기록 저장 · 리포트 확인",
      "선택 기록",
      "uploadMediaFileDirect",
      "completeMediaUpload",
      "Drive 직접 업로드 중",
      "focusMediaUploadPanelIfRequested",
    ]),
    textCheck("private-survey-form-custom-domain", "https://in.archivepilates.com/privateSurvey/", [
      "ARCHIVE PILATES 프라이빗 사전설문",
      "surveyForm",
      "api/privateSurveySubmit",
    ]),
    textCheck("private-survey-form-webapp-path", "https://archive-pilates.web.app/archivein/privateSurvey/", [
      "ARCHIVE PILATES 프라이빗 사전설문",
      "surveyForm",
      "api/privateSurveySubmit",
    ]),
    statusCheck("private-survey-api-custom-domain", "https://in.archivepilates.com/api/privateSurveySubmit", [403]),
    statusCheck("private-survey-api-webapp-path", "https://archive-pilates.web.app/archivein/api/privateSurveySubmit", [403]),
    textCheck("instructor-observation-form-custom-domain", "https://in.archivepilates.com/instructor-observation/", [
      "ARCHIVE PILATES 타 강사 수업 분석",
      "surveyForm",
      "api/instructorObservationSurvey",
      "핵심 관찰: 수업 목표",
    ]),
    textCheck("instructor-observation-form-webapp-path", "https://archive-pilates.web.app/archivein/instructor-observation/", [
      "ARCHIVE PILATES 타 강사 수업 분석",
      "surveyForm",
      "api/instructorObservationSurvey",
      "핵심 관찰: 수업 목표",
    ]),
    statusCheck("instructor-observation-api-custom-domain", "https://in.archivepilates.com/api/instructorObservationSurvey", [405]),
    statusCheck("instructor-observation-api-webapp-path", "https://archive-pilates.web.app/archivein/api/instructorObservationSurvey", [405]),
    textCheck("recommended-meal-survey-custom-domain", "https://in.archivepilates.com/recommendedMealSurvey/", [
      "ARCHIVE PILATES 추천식단 프로그램",
      "mealSurveyForm",
      "api/recommendedMealSurvey",
      ".option:has(input:checked)",
      "min-height: 46px",
    ]),
    textCheck(
      "recommended-meal-survey-webapp-path",
      "https://archive-pilates.web.app/archivein/recommendedMealSurvey/",
      [
        "ARCHIVE PILATES 추천식단 프로그램",
        "mealSurveyForm",
        "api/recommendedMealSurvey",
        ".option:has(input:checked)",
        "min-height: 46px",
      ],
    ),
    textCheck("method-breathing-cue-card-custom-domain", "https://in.archivepilates.com/method/breathing-260627/", [
      "호흡 큐카드 | ARCHIVE METHOD",
      "ARCHIVE METHOD VIDEO",
      "ARCHIVE PILATES 홈페이지 가입하기",
      "archivepilates.imweb.me/?mode=join",
    ]),
    textCheck("method-breathing-cue-card-webapp-path", "https://archive-pilates.web.app/archivein/method/breathing-260627/", [
      "호흡 큐카드 | ARCHIVE METHOD",
      "ARCHIVE METHOD VIDEO",
      "ARCHIVE PILATES 홈페이지 가입하기",
      "archivepilates.imweb.me/?mode=join",
    ]),
    textCheck("method-pelvis-hip-cue-card-custom-domain", "https://in.archivepilates.com/method/pelvis-hip-260725/", [
      "골반.고관절 큐카드 | ARCHIVE METHOD",
      "ARCHIVE METHOD VIDEO",
      "ARCHIVE PILATES 홈페이지 가입하기",
      "archivepilates.imweb.me/?mode=join",
    ]),
    textCheck("method-pelvis-hip-cue-card-webapp-path", "https://archive-pilates.web.app/archivein/method/pelvis-hip-260725/", [
      "골반.고관절 큐카드 | ARCHIVE METHOD",
      "ARCHIVE METHOD VIDEO",
      "ARCHIVE PILATES 홈페이지 가입하기",
      "archivepilates.imweb.me/?mode=join",
    ]),
    statusCheck("method-cue-card-review-api-custom-domain", "https://in.archivepilates.com/api/methodCueCardReview", [405]),
    statusCheck("method-cue-card-review-api-webapp-path", "https://archive-pilates.web.app/archivein/api/methodCueCardReview", [405]),
    textCheck("archivein-service-worker-cache-clear-custom-domain", "https://in.archivepilates.com/sw.js", [
      "LEGACY_CACHE_PREFIX",
      "caches.delete",
    ]),
    textCheck("archivein-service-worker-cache-clear-webapp-path", "https://archive-pilates.web.app/archivein/sw.js", [
      "LEGACY_CACHE_PREFIX",
      "caches.delete",
    ]),
  );
}

if (selectedSurfaces.includes("core")) {
  checks.push(
    jsonCheck(
      "core-release-custom-domain",
      "https://core.archivepilates.com/release.json",
      (json) => json?.source?.head === expectedSha && json?.runtimeContractVersion === "2026-08-01.1",
    ),
    jsonCheck(
      "core-release-webapp-path",
      "https://archive-pilates.web.app/core/release.json",
      (json) => json?.source?.head === expectedSha && json?.runtimeContractVersion === "2026-08-01.1",
    ),
    textCheck("core-home-actions-custom-domain", "https://core.archivepilates.com/", [
      "./member-registration/",
      "오늘 처리할 일",
      "homeDecisionList",
      "renewalPipelineList",
      "parkingRegistrationForm",
      "수강료 문의",
      "pricingInquiryForm",
      "pricingInquiryHistoryPanel",
      "recommendedMealProgramForm",
      "recommendedMealHistoryPanel",
    ]),
    textCheck("core-home-actions-webapp-path", "https://archive-pilates.web.app/core/", [
      "./member-registration/",
      "오늘 처리할 일",
      "homeDecisionList",
      "renewalPipelineList",
      "parkingRegistrationForm",
      "수강료 문의",
      "pricingInquiryForm",
      "pricingInquiryHistoryPanel",
      "recommendedMealProgramForm",
      "recommendedMealHistoryPanel",
    ]),
    textCheck("core-member-registration-custom-domain", "https://core.archivepilates.com/member-registration/", [
      "https://arcpilates.studiomate.kr/users/create",
      "data-member-registration-dashboard",
    ]),
    textCheck("core-member-registration-webapp-path", "https://archive-pilates.web.app/core/member-registration/", [
      "https://arcpilates.studiomate.kr/users/create",
      "data-member-registration-dashboard",
    ]),
    textCheck("core-app-bundle-custom-domain", "https://core.archivepilates.com/assets/app.js", [
      "memberRegistrationDashboard",
      "studiomate-member-registration",
      "pricingInquiryAlimtalkRequests",
      "recommendedMealProgramRequests",
      "operatorSendRecommendedMealProgramAlimtalk",
      "pendingPrivateProgressRows",
      "privateInstructorPendingList",
      "renderHomeDecisions",
      "renewalCases",
      "handleRenewalActionClick",
      "CORE_NAV_GROUPS",
      '["instructor-lessons", "instructor-lessons/"]',
      "removeParkingVehicle",
      "data-parking-vehicle-id",
      "CORE_RUNTIME_CONTRACT_VERSION",
      "renderReadHealth",
      "getBookingsForLessonWindow",
      "deriveLessonOccurrencesFromBookings",
      "normalizedLessonKind",
      "operatorLifecycle",
      'data-renewal-action="selected"',
      '"contacted", "considering", "snoozed", "resolved", "excluded"',
      "groupRenewalRows",
      "renderRenewalCaseDetail",
      "isCurrentCommunicationFailure",
      "이전·테스트 실패 이력",
      "재등록 의사 없음",
      "alimtalkTemplateTitle",
      "강사용 프라이빗 오늘 기록 안내 v4",
      "privateLessonSessions",
      '["recording", "기록 대기"',
      '"delivered", "전달 완료"',
    ]),
    textCheck("core-app-bundle-webapp-path", "https://archive-pilates.web.app/core/assets/app.js", [
      "memberRegistrationDashboard",
      "studiomate-member-registration",
      "isCurrentCommunicationFailure",
      "이전·테스트 실패 이력",
      'data-renewal-action="selected"',
      '"contacted", "considering", "snoozed", "resolved", "excluded"',
      "groupRenewalRows",
      "renderRenewalCaseDetail",
      "재등록 의사 없음",
      "pricingInquiryAlimtalkRequests",
      "recommendedMealProgramRequests",
      "operatorSendRecommendedMealProgramAlimtalk",
      "pendingPrivateProgressRows",
      "privateInstructorPendingList",
      "renderHomeDecisions",
      "renewalCases",
      "handleRenewalActionClick",
      "activateNav",
      "removeParkingVehicle",
      "data-parking-vehicle-id",
      "CORE_RUNTIME_CONTRACT_VERSION",
      "renderReadHealth",
      "getBookingsForLessonWindow",
      "deriveLessonOccurrencesFromBookings",
      "normalizedLessonKind",
      "operatorLifecycle",
      "privateLessonSessions",
      '["recording", "기록 대기"',
      '"delivered", "전달 완료"',
    ]),
    textCheck("core-rules-recommended-meal-custom-domain", "https://core.archivepilates.com/rules/", [
      "2026.08.04 기준",
      "아카이브 추천식단 프로그램 v2",
      "추천식단 확인",
      "강사용 프라이빗 오늘 기록 안내 v4",
      "APPROVED·BA·IMAGE",
    ]),
    textCheck("core-rules-recommended-meal-webapp-path", "https://archive-pilates.web.app/core/rules/", [
      "2026.08.04 기준",
      "아카이브 추천식단 프로그램 v2",
      "추천식단 확인",
      "강사용 프라이빗 오늘 기록 안내 v4",
      "APPROVED·BA·IMAGE",
    ]),
  );
}

const results = [];
for (const check of checks) {
  results.push(await runCheck(check));
}

const failures = results.filter((result) => !result.ok);
if (failures.length) {
  console.error("Live release canary failed.");
  console.error(JSON.stringify({ expectedSha, failures, results }, null, 2));
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      guard: "live-release-canary",
      expectedSha,
      surfaces: selectedSurfaces,
      checked: results.map((result) => result.id),
    },
    null,
    2,
  ),
);

async function runCheck(check) {
  try {
    const response = await fetch(withCacheBust(check.url), {
      headers: {
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
      redirect: "follow",
    });
    const body = await response.text();
    if (check.type === "status") {
      const ok = check.statuses.includes(response.status);
      return {
        id: check.id,
        url: check.url,
        ok,
        status: response.status,
        expectedStatuses: check.statuses,
        reason: ok ? undefined : "unexpected_status",
      };
    }
    if (!response.ok) {
      return { id: check.id, url: check.url, ok: false, status: response.status, reason: "http_status" };
    }
    if (check.type === "json") {
      let json;
      try {
        json = JSON.parse(body);
      } catch {
        return { id: check.id, url: check.url, ok: false, status: response.status, reason: "invalid_json" };
      }
      const ok = check.predicate(json);
      return {
        id: check.id,
        url: check.url,
        ok,
        status: response.status,
        reason: ok ? undefined : "sha_mismatch",
        liveSha: json?.source?.head,
      };
    }
    const missing = check.markers.filter((marker) => !body.includes(marker));
    return { id: check.id, url: check.url, ok: missing.length === 0, status: response.status, missing };
  } catch (error) {
    return { id: check.id, url: check.url, ok: false, reason: error?.message || String(error) };
  }
}

function jsonCheck(id, url, predicate) {
  return { id, url, type: "json", predicate };
}

function textCheck(id, url, markers) {
  return { id, url, type: "text", markers };
}

function statusCheck(id, url, statuses) {
  return { id, url, type: "status", statuses };
}

function withCacheBust(url) {
  return `${url}${url.includes("?") ? "&" : "?"}${cacheBust}`;
}

function valueFor(flag) {
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === flag && args[index + 1]) return args[index + 1];
    if (args[index].startsWith(`${flag}=`)) return args[index].slice(flag.length + 1);
  }
  return "";
}

function valuesFor(flag) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === flag && args[index + 1]) values.push(args[index + 1]);
    if (args[index].startsWith(`${flag}=`)) values.push(args[index].slice(flag.length + 1));
  }
  return values;
}

function git(commandArgs) {
  const result = spawnSync("git", commandArgs, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `git ${commandArgs.join(" ")} failed`);
  return result.stdout.trim();
}
