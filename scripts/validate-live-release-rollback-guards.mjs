#!/usr/bin/env node
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { missingCoreMenu } from "./validate-core-menu.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const guardGroups = [
  {
    id: "staff-member-contact-precedence",
    reason:
      "현재 근무 강사와 회원이 같은 전화번호를 쓸 때 회원 동기화가 Google 연락처의 강사명을 덮는 회귀를 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/sync/protectedContactRules.ts",
        markers: [
          "buildActiveStaffContactIndex",
          "staff_profile_refresh",
          "activeStaffs.phones.has(phone)",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/sync/processContactSyncJobs.ts",
        markers: [
          "loadActiveStaffContactsByStudio",
          "finishProtectedStaffJob",
          'home_archivepilates: "skipped"',
          "latestMemberContactPolicy",
          "profile.memberGrade",
          "groupNames: effectivePolicy.contactGroupNames",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/sync/syncStudioMateMemberProfiles.ts",
        markers: [
          'resolveMemberGrade(sourceMemberGrade, previousProfile?.memberGrade || "")',
          "formatMemberContactDisplayName(doc.name, registeredAt, memberGrade)",
          "buildInstructorLessonContactGroupNames(instructorLessonDates)",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/sync/queueStaffContactSync.ts",
        markers: [
          "queueActiveStaffContactSync",
          'sourceReason: "staff_profile_refresh"',
          'home_archivepilates: "pending"',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/exports/sync.ts",
        markers: [
          "export const queueStaffContactSync = onDocumentWritten",
          'document: "staffs/{staffId}"',
        ],
      },
      {
        file: "scripts/emergency-import-studiomate-member-excel.mjs",
        markers: [
          "loadActiveStaffContacts",
          "const protectedStaffContact",
          "formatExcelMemberContactDisplayName",
          "activeStaff: protectedStaffContact",
          "memberGrade",
          "resolveInstructorLessonDates",
          "contactGroupNames",
        ],
      },
      {
        file: "scripts/lib/member-contact-display-name-policy.mjs",
        markers: [
          "if (activeStaff) return `${normalizedName} 아카이브`",
          'INSTRUCTOR_MEMBER_GRADE = "강사회원"',
          '[normalizedName, "강사회원", compactRegisteredAt]',
          "`강사레슨 ${date}`",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/google/peopleClient.ts",
        markers: [
          "memberships,metadata",
          "contactGroupsByName",
          "resourceNamesToAdd",
          "contactGroups",
        ],
      },
      {
        file: "scripts/sync-studiomate-staffs-from-browser.mjs",
        markers: [
          'const staffIdScope = valueArg("--staff-id")',
          "retireMissing: !staffIdScope",
          "if (options.retireMissing !== false)",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "회원카드는 유지하고 Google 연락처 이름만 강사명을 우선합니다.",
          "active staffs의 전화번호로 판단",
          "강사레슨 YYYY-MM-DD",
        ],
      },
    ],
  },
  {
    id: "archive-in-retired-operator-root",
    reason:
      "ARCHIVE IN 운영자 루트가 예전 앱 화면으로 되돌아가고 private-chart 최신 화면을 덮는 것을 막습니다.",
    files: [
      {
        file: "archivein/index.html",
        markers: [
          "ARCHIVE IN 운영자 앱 종료 안내",
          "ARCHIVE CORE",
          "private-chart",
        ],
      },
      {
        file: "archivein/manifest.webmanifest",
        markers: [
          "ARCHIVE IN 운영자 앱 종료 안내",
          '"short_name": "ARCHIVE IN"',
        ],
      },
      {
        file: "archivein/sw.js",
        markers: ["LEGACY_CACHE_PREFIX", "archive-in-", "caches.delete"],
      },
    ],
  },
  {
    id: "private-survey-native-form",
    reason:
      "회원 프라이빗 사전설문 페이지와 제출 API rewrite가 main 승격 과정에서 빠지는 것을 막습니다.",
    files: [
      {
        file: "archivein/privateSurvey/index.html",
        markers: [
          "ARCHIVE PILATES 프라이빗 사전설문",
          'id="surveyForm"',
          "api/privateSurveySubmit",
          "제출이 완료되었습니다.",
        ],
      },
      {
        file: "firebase.json",
        markers: [
          '"source": "/archivein/api/privateSurveySubmit"',
          '"source": "/archivein/privateSurvey/**"',
          '"source": "/api/privateSurveySubmit"',
          '"source": "/privateSurvey/**"',
        ],
      },
      {
        file: "scripts/validate-live-release-canary.mjs",
        markers: [
          "private-survey-form-custom-domain",
          "private-survey-form-webapp-path",
        ],
      },
    ],
  },
  {
    id: "instructor-observation-survey-notion-projection",
    reason:
      "온보딩 타 강사 수업 분석 설문, Firestore 원본, Notion 기록 투영이 다른 배포에서 빠지는 것을 막습니다.",
    files: [
      {
        file: "archivein/instructor-observation/index.html",
        markers: [
          "ARCHIVE PILATES 타 강사 수업 분석",
          'id="surveyForm"',
          'name="observationMode"',
          "수업 대상 강사",
          "api/instructorObservationSurvey",
          "핵심 관찰: 수업 목표",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/onboarding/instructorObservationSurvey.ts",
        markers: [
          'INSTRUCTOR_OBSERVATION_COLLECTION = "instructorObservationResponses"',
          "INSTRUCTOR_OBSERVATION_NOTION_DATABASE_ID",
          '"참관 방식": notionSelect(payload.observationMode)',
          '"수업 대상 강사": notionSelect(payload.observedInstructor)',
          "instructorObservationCanonicalKey",
          "syncInstructorObservationToNotion",
          'status: "검토 대기"',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/exports/app.ts",
        markers: [
          "instructorObservationSurveyApiHandler",
          "export const instructorObservationSurveyApi",
        ],
      },
      {
        file: "firebase.json",
        markers: [
          '"source": "/archivein/api/instructorObservationSurvey"',
          '"source": "/archivein/instructor-observation/**"',
          '"source": "/api/instructorObservationSurvey"',
          '"source": "/instructor-observation/**"',
        ],
      },
      {
        file: "scripts/validate-live-release-canary.mjs",
        markers: [
          "instructor-observation-form-custom-domain",
          "instructor-observation-api-custom-domain",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          'id="staff-evaluation"',
          "11개 관찰 문항",
          "instructorObservationResponses",
          "Notion 수업 분석 페이지",
        ],
      },
    ],
  },
  {
    id: "recommended-meal-program",
    reason:
      "추천식단 설문, API, CORE 단건 발송, SOLAPI 짧은 링크 연결이 다른 배포에서 빠지는 것을 막습니다.",
    files: [
      {
        file: "archivein/recommendedMealSurvey/index.html",
        markers: [
          "추천식단 설문",
          'id="mealSurveyForm"',
          "api/recommendedMealSurvey",
          "설문 제출이 완료되었습니다.",
          ".option:has(input:checked)",
          'schemaVersion: "meal-choice-v2"',
          'consentVersion: "meal-preferences-operator-v1-20261029"',
          "min-height: 48px",
        ],
      },
      {
        file: "scripts/verify-recommended-meal-survey.mjs",
        markers: [
          "minimumOptionHeight",
          "contractMismatchCases",
          "option target below 44px",
          "-viewport.png",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/mealPlan/recommendedMealChoicePolicy.ts",
        markers: ["parseMealChoices", "mealGenerationPreferences", 'key === "allergies" || key === "healthFlags"',
          "assertFreeGeminiProject", "info.billingEnabled !== false || info.billingAccountName"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/recommendedMealTestWindow.ts",
        markers: ["mealTestWindowApprovalValid", "attempted_do_not_replay", "send.exists", "until - from <= 86400000"],
      },
      {
        file: "firebase.json",
        markers: [
          '"source": "/archivein/api/recommendedMealSurvey"',
          '"source": "/archivein/recommendedMealSurvey/**"',
          '"source": "/api/recommendedMealSurvey"',
          '"source": "/recommendedMealSurvey/**"',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/mealPlan/recommendedMealAlimtalk.ts",
        markers: [
          "operatorSendRecommendedMealProgramAlimtalkHandler",
          "RECOMMENDED_MEAL_REQUEST_COLLECTION",
          "recommended_meal_survey",
          "reportLinkId",
          "reportShortUrl",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/templates.ts",
        markers: [
          "KA01TP260802163827071E2TTuX6CsWp",
          "ST01FZ260730122108103pEzxH5jOOpU",
          "KA01PF260511123220162lk0NUjstpVl",
          'label: "아카이브 추천식단 프로그램 v2"',
          'status: "approved"',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/eligibility.ts",
        markers: [
          "recommendedMealTemplateContractIssue",
          "추천식단 템플릿 2버튼 계약 불일치",
          "추천식단 템플릿 설문 버튼 URL 불일치",
          "추천식단 템플릿 리포트 버튼 URL 불일치",
        ],
      },
      {
        file: "scripts/audit-recommended-meal-alimtalk-template.mjs",
        markers: [
          "KA01TP260802163827071E2TTuX6CsWp",
          "ST01FZ260730122108103pEzxH5jOOpU",
          "survey short-link button mismatch",
          "report short-link button mismatch",
          "dual-link button contract mismatch",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/mealPlan/recommendedMealSurvey.ts",
        markers: [
          "recommendedMealSurveyApiHandler",
          "recommendedMealProgramResponses",
          "review_required",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/mealPlan/recommendedMealProgram.ts",
        markers: [
          "generateRecommendedMealProgramDraftHandler",
          "generateRecommendedMealProgramDraftForSubmittedResponse",
          "saveRecommendedMealProgramDraftHandler",
          "recommendedMealPlanApiHandler",
          "approvedMealPlanSnapshot",
          "reviewGateIssue",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/mealPlan/recommendedMealReportAlimtalk.ts",
        markers: [
          "operatorPublishRecommendedMealPlanHandler",
          "confirmPublish",
          "does not create a second Alimtalk candidate",
        ],
      },
      {
        file: "core/recommended-meals/index.html",
        menu: true,
        markers: [
          "data-recommended-meals-dashboard",
          'id="mealGenerateButton"',
          'id="mealSendButton"',
        ],
      },
      {
        file: "archivein/recommendedMealPlan/index.html",
        markers: [
          "noindex,nofollow,noarchive",
          "no-referrer",
          "/api/recommendedMealPlan",
        ],
      },
    ],
  },
  {
    id: "archive-method-cue-card-video-cta",
    reason:
      "ARCHIVE METHOD 강사레슨 큐카드의 수업촬영영상 시청용 아임웹 가입 CTA가 main 승격이나 Hosting 배포에서 빠지는 것을 막습니다.",
    files: [
      {
        file: "archivein/method/breathing-260627/index.html",
        markers: [
          "호흡 큐카드 | ARCHIVE METHOD",
          "ARCHIVE METHOD VIDEO",
          "ARCHIVE PILATES 홈페이지 가입하기",
          "archivepilates.imweb.me/?mode=join&amp;back_url=LzQ4",
          "../../logo120.png",
        ],
      },
      {
        file: "archivein/method/pelvis-hip-260725/index.html",
        markers: [
          "골반.고관절 큐카드 | ARCHIVE METHOD",
          "ARCHIVE METHOD VIDEO",
          "ARCHIVE PILATES 홈페이지 가입하기",
          "archivepilates.imweb.me/?mode=join&amp;back_url=LzQ4",
          "../../logo120.png",
        ],
      },
      {
        file: ".github/workflows/functions-affected-check.yml",
        markers: ["archivein/method/**"],
      },
      {
        file: "firebase.json",
        markers: ['"source": "/archivein/method/**"', '"source": "/method/**"'],
      },
      {
        file: "scripts/validate-live-release-canary.mjs",
        markers: [
          "method-breathing-cue-card-custom-domain",
          "method-breathing-cue-card-webapp-path",
          "method-pelvis-hip-cue-card-custom-domain",
          "method-pelvis-hip-cue-card-webapp-path",
        ],
      },
    ],
  },
  {
    id: "deploy-release-safety",
    reason:
      "오래된 브랜치나 배포 스냅샷이 live Hosting을 덮어쓰는 것을 배포 스크립트 단계에서 차단합니다.",
    files: [
      {
        file: "scripts/validate-release-branch-state.mjs",
        markers: [
          "--require-origin-main",
          "Deploy guard requires HEAD to match origin/main exactly",
          "exactOriginMain",
        ],
      },
      {
        file: "scripts/write-release-manifest.mjs",
        markers: [
          "archivein/release.json",
          "core/release.json",
          "requiresOriginMain",
          "criticalMarkers",
        ],
      },
      {
        file: "scripts/validate-live-release-canary.mjs",
        markers: [
          "live-release-canary",
          "private-chart-upload-custom-domain",
          "core-home-actions-custom-domain",
          "sha_mismatch",
        ],
      },
      {
        file: "scripts/deploy-archivein-live.sh",
        markers: [
          "validate-release-branch-state.mjs --require-origin-main",
          "write-release-manifest.mjs --surface archivein",
          "validate-live-release-canary.mjs --surface archivein",
        ],
        forbiddenMarkers: [
          "write-release-manifest.mjs --surface archivein --surface core",
        ],
      },
      {
        file: "scripts/deploy-archive-core-live.sh",
        markers: [
          "validate-release-branch-state.mjs --require-origin-main",
          "write-release-manifest.mjs --surface core",
          "validate-live-release-canary.mjs --surface core",
          "verify:archive-core-responsive",
          "validate:ticket-liability-price",
          "ARCHIVE_CORE_BASE_URL=https://core.archivepilates.com",
        ],
        forbiddenMarkers: [
          "write-release-manifest.mjs --surface core --surface archivein",
        ],
      },
      {
        file: "scripts/deploy-affected-functions.mjs",
        markers: [
          "for (const codebase of affected.codebases)",
          "`functions:${codebase}`",
          'command.push("--force")',
          "Deploying Functions codebase:",
          "failed to update function",
          "Firebase reported an incomplete Functions deployment",
        ],
      },
      {
        file: "scripts/reject-legacy-functions-deploy.mjs",
        markers: [
          "legacy firebase/kangsain-functions default Functions deploy is retired",
          "deploy-affected-functions.mjs",
          "process.exit(1)",
        ],
      },
      {
        file: "firebase/kangsain-functions/firebase.json",
        markers: [
          "reject-legacy-functions-deploy.mjs",
          '"codebase": "default"',
        ],
      },
      {
        file: "scripts/verify-archive-core-responsive.mjs",
        markers: [
          "mobile-320",
          "mobile-390",
          "tablet-768",
          "desktop-1440",
          "horizontalOverflow",
          "metricHeightMismatch",
          "metricContentOverflow",
          "shortTouchTarget",
        ],
      },
      {
        file: ".github/workflows/firebase-hosting-release.yml",
        markers: [
          "ARCHIVE PILATES OPS Firebase Hosting Release",
          "workflow_dispatch",
          "FIREBASE_SERVICE_ACCOUNT_ARCHIVE_PILATES",
          "validate:live-release-canary",
          "hosting:archive-pilates,hosting:archive-pilates-core",
        ],
      },
      {
        file: "firebase.json",
        markers: [
          '"site": "archive-pilates"',
          '"site": "archive-pilates-core"',
          "validate-release-branch-state.mjs --require-origin-main",
          "npm run validate:onsite-welcome",
          "npm run validate:archive-core-hosting",
        ],
      },
    ],
  },
  {
    id: "archive-core-home-actions",
    reason:
      "ARCHIVE CORE 운영 데스크 업무함과 재등록·주차·수강료 발송 UI가 예전 번들로 되돌아가는 것을 막습니다.",
    files: [
      {
        file: "core/index.html",
        menu: true,
        markers: [
          'id="homeDeskFilters"',
          'id="homeDecisionList"',
          'id="renewalPipeline"',
          "renewalPipelineList",
          "parkingRegistrationForm",
          "parkingOwnerNameField",
          "parkingOwnerPhoneField",
          'id="pricingInquiry"',
          "pricingInquiryForm",
          "pricingInquiryHistoryPanel",
          'id="pricingInquiryHistoryToggle"',
          "recommendedMealProgramForm",
          "recommendedMealHistoryPanel",
          'id="recommendedMealProgram"',
          "data-core-external-shortcuts",
          "https://archivepilates.imweb.me/admin",
          "https://mail.google.com/mail/?authuser=home@archivepilates.com",
          "https://new.smartplace.naver.com/",
          "https://arcpilates.studiomate.kr/",
          'target="_blank"',
          'rel="noopener noreferrer"',
        ],
      },
      {
        file: "core/assets/app.js",
        markers: [
          "pricingInquiryAlimtalkRequests",
          "pricingInquiryDisplayPhone",
          "pricingInquiryHistoryPanel",
          "operatorSendPricingInquiryAlimtalk",
          "recommendedMealProgramRequests",
          "operatorSendRecommendedMealProgramAlimtalk",
          "renderHomeDecisions",
          "renewalCandidateRows",
          "renderRenewalPipeline",
          "renewalCases",
          "handleRenewalActionClick",
          'data-renewal-action="selected"',
          '"contacted", "considering", "snoozed", "resolved", "excluded"',
          "groupRenewalRows",
          "renderRenewalCaseDetail",
          "isCurrentCommunicationFailure",
          "previousFailures.map(",
          'workflowStatus === "excluded" && !window.confirm(',
          "ALIMTALK_TEMPLATE_LABELS_BY_CODE",
          "alimtalkTemplateTitle",
          "humanizeAlimtalkTemplateText",
          "강사용 프라이빗 오늘 기록 안내 v4",
          "predictedDepletionDate",
          "mergeMemberCardsWithProfiles",
          "coreDataHealthIssues",
          "CORE_RUNTIME_CONTRACT_VERSION",
          "renderReadHealth",
          "getBookingsForLessonWindow",
          "deriveLessonOccurrencesFromBookings",
          "normalizedLessonKind",
          "operatorLifecycle",
          "emergencyLastAttendance",
          "syncParkingVisitorFields",
          'if (isVisitor) input.value = ""',
          "input.disabled = isVisitor",
          'addEventListener("change", syncParkingVisitorFields)',
        ],
      },
      {
        file: "core/assets/styles.css",
        markers: [
          ".kpis > .metric",
          "grid-auto-rows: 148px",
          "min-height: 148px",
          ".action-disclosure",
          ".renewal-actions",
          ".action-form label.is-disabled input:disabled",
          ".nav-secondary",
          ".admin-nav-open .nav-secondary",
        ],
      },
    ],
  },
  {
    id: "ticket-liability-price-quality",
    reason:
      "수강권 잔여금액 보고서가 분할결제를 회당가로 오인하거나 듀엣·강사레슨을 프라이빗·그룹 평균에 다시 섞는 회귀를 막습니다.",
    files: [
      {
        file: "scripts/generate-studiomate-ticket-liability-report.mjs",
        markers: [
          "loadPurchasePriceIndex",
          "ticketCycleKey",
          "ticket-liability-v4",
          "1:1 프라이빗 평균 회당가격",
          "잔여금액 비율",
        ],
      },
      {
        file: "scripts/lib/ticket-liability-price-policy.mjs",
        markers: [
          "ticketPriceCategory",
          "reservation_only",
          "동일권종 기준가 보정",
          "adjustedPriceRows",
        ],
      },
      {
        file: "core/business/index.html",
        menu: true,
        markers: [
          "ticketLiabilityPrivateAverage",
          "ticketLiabilityDuetAverage",
          "ticketLiabilityDuetAverageBasis",
          "ticketLiabilityTableBody",
        ],
      },
      {
        file: "core/assets/app.js",
        markers: [
          "row.residualValueShare",
          "(share * 100).toFixed(1)",
          "ticketLiabilityDuetAverage",
          "ticketLiabilityDuetAverageBasis",
        ],
      },
    ],
  },
  {
    id: "renewal-personalization",
    reason:
      "수강권 사실 안내와 재등록 관리를 분리하고, 후속권 보유자의 사실 안내 유지와 재등록 관리 제외가 되돌아가는 것을 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/renewal/renewalPolicy.ts",
        markers: [
          "hasSameKindAlternativeTicket",
          '"쿠폰"',
          "renewalSourceTicketKey",
          "predictedDepletionDate",
          "weeklyPace",
          "듀엣|duet|세미",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/renewalSendGuard.ts",
        markers: [
          "renewalCandidateSendabilityIssue",
          "재등록 안내 제외 수강권",
          "isRenewalManagedTicket",
          "renewalCandidateProfileIssue",
        ],
        forbiddenMarkers: [
          "hasSameKindAlternativeTicket",
          "hasSameKindActiveBackup",
          "hasOtherActiveTicket",
          "동일 유형 후속 수강권 보유",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/ticketNoticePolicy.ts",
        markers: [
          'purpose: "ticket_facts"',
          "followupPurchaseExcludes: false",
          "REVIEWED_TICKET_FACT_CONTRACTS",
          "ticketFactTemplateIssue",
          'state.source !== "solapi"',
          'state.status !== "APPROVED"',
          "ticketFactContractFingerprint(state) !== expected",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/eligibility.ts",
        markers: ["ticketFactTemplateIssue(candidate, readiness.state)"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/templateTargetRules.ts",
        markers: ["TICKET_NOTICE_POLICY.targetRule"],
        forbiddenMarkers: ["다른 현재 또는 사용예정 동일 유형 유효 수강권 보유"],
      },
      {
        file: "core/assets/app.js",
        markers: [
          '"쿠폰"',
          "renewalCaseIsCurrent",
          "renewalSourceTicketIdentity",
          "healthyAlternative",
          "isHealthyBackupTicket",
          "!Number.isFinite(remaining) && !Number.isFinite(days)",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/rebuildAlimtalkCandidates.ts",
        markers: [
          "await syncRenewalCases(profiles, bookingIndex, input.endDate)",
          ".select(",
          '"attendanceStatus"',
          '"ticketClassType"',
          "if (!isRenewalManagedTicket(ticket)) return [];",
          "currentLessonProfileTickets(profile, sourceDate).filter(isRenewalManagedTicket)",
          "noticePurpose: TICKET_NOTICE_POLICY.purpose",
          "!hasSameKindActiveBackup(currentOrUpcomingTickets, item.ticket, sourceDate)",
          "return hasSameKindAlternativeTicket(tickets, target, sourceDate);",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/queueDailyAlimtalk.ts",
        markers: [
          "selectDailyAlimtalkCandidates",
          "renewalCandidateSendabilityIssue",
          "privateSurveySendabilityIssue",
          "same_day_message_priority",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/dailyCandidateSelection.ts",
        markers: [
          "같은 회원의 재등록 안내가 있어 장기 미출석 안내를 당일 발송하지 않음",
          "같은 수강권의 잔여횟수·만료 안내 중 우선순위가 높은 1건만 당일 발송",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/privateSurveySendGuard.ts",
        markers: ["수업 시작 이후 프라이빗 사전설문 발송 제외"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/renewal/renewalPolicy.ts",
        markers: [
          "isHealthyRenewalAlternativeTicket",
          "remainingCount == null && remainingDays == null",
        ],
      },
      {
        file: "firebase/kangsain-functions/firestore.rules",
        markers: [
          "match /renewalCases/{caseId}",
          "operatorUpdatedByUid",
          "nextActionAt",
        ],
      },
    ],
  },
  {
    id: "pricing-inquiry-alimtalk",
    reason:
      "수강료 문의 알림톡 발송과 내부 메모 기록 기능이 빠지는 것을 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/pricingInquiryAlimtalk.ts",
        markers: [
          "pricingInquiryAlimtalkRequests",
          "operatorSendPricingInquiryAlimtalkHandler",
          "note",
          "pricingUrl",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/exports/alimtalk.ts",
        markers: [
          "operatorSendPricingInquiryAlimtalk",
          "operatorSendPricingInquiryAlimtalkHandler",
        ],
      },
    ],
  },
  {
    id: "core-parking-vehicle-removal",
    reason:
      "등록 차량 삭제와 회원/강사 카드 미러 정리가 후속 CORE 또는 Functions 배포에서 빠지는 것을 막습니다.",
    files: [
      {
        file: "core/assets/app.js",
        markers: [
          "handleParkingVehicleListClick",
          "data-parking-vehicle-id",
          "removeParkingVehicle",
          "앞으로 자동 주차권을 적용하지 않습니다.",
        ],
      },
      {
        file: "core/assets/styles.css",
        markers: [".parking-row-actions", ".parking-delete-button"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/parkingOperations.ts",
        markers: [
          "removeParkingVehicleHandler",
          'status: "archived"',
          "defaultVehicleNumber: FieldValue.delete()",
          "ownerVehicleMirror",
          "SCHEDULED_BOOKING_LOOKBACK_MINUTES",
          "loadParkingCandidateBookings",
          'scanMode === "full_day"',
          'ownerType === "visitor" ? "방문객"',
          'ownerType === "visitor" ? ""',
          'ownerName: isVisitor ? "방문객" : vehicle.ownerName',
          'ownerPhone: isVisitor ? "" : vehicle.ownerPhone',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/exports/app.ts",
        markers: [
          "removeParkingVehicleHandler",
          "export const removeParkingVehicle",
        ],
      },
      {
        file: "firebase/codebase-boundaries.json",
        markers: ['"removeParkingVehicle"'],
      },
      {
        file: "scripts/lib/affected-functions.mjs",
        markers: [
          "parking/parkingOperations.ts",
          '["functions-app", "functions-sync"]',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/exports/sync.ts",
        markers: [
          "scheduledCreateParkingDiscountJobs",
          'scanMode: "scheduled_window"',
        ],
      },
      {
        file: "firebase/kangsain-functions/firestore.indexes.json",
        markers: ['"fieldPath": "appStatus"', '"fieldPath": "lectureStartAt"'],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "차량을 보관 상태로 전환",
          "최근 75분 구간만 읽습니다.",
          "수업 시작 30분 뒤",
          "입차 기록 조회는 작업당 1회만 수행합니다.",
          "주차등록 확인필요 메일을 1회 발송합니다.",
          "확인메일 실패 상태와 오류를 표시합니다.",
          "오늘 자동적용 실행만 누락 복구를 위해 오늘 전체를 확인합니다.",
          "방문 차량은 일회성 등록이므로 차량번호와 선택 메모만 입력",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/parkingDiscountPolicy.ts",
        markers: ["PARKING_APPLY_AFTER_START_MINUTES = 30"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/processParkingDiscountJob.ts",
        markers: [
          "notifyNoEntryOnce",
          'operatorAlertType: "no_entry"',
          'operatorAlertStatus: "sending"',
          'operatorAlertStatus: "sent"',
          'operatorAlertStatus: "failed"',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/parkingOperatorAlerts.ts",
        markers: [
          "[주차등록][확인필요] 입차기록 없음",
          'const PARKING_REPORT_LABEL = "주차등록 보고"',
          "자동 재조회는 실행하지 않습니다.",
        ],
      },
      {
        file: "core/assets/app.js",
        markers: [
          'item.operatorAlertStatus === "failed"',
          "item.operatorAlertLastError",
        ],
      },
    ],
  },
  {
    id: "instructor-lesson-parking-pre-registration",
    reason:
      "강사레슨 D-1 개인별 주차 링크, 수업일 전용 차량, 취소 재검증과 샘플 무저장 계약이 다른 배포에서 빠지는 것을 막습니다.",
    files: [
      {
        file: "archivein/parking/index.html",
        markers: [
          "주차 사전등록",
          'params.get("preview") === "1"',
          'params.get("lessonDate")',
          'params.get("lessonStartAt")',
          "실제 차량번호는 저장되지 않습니다.",
          "parkingPreRegistration",
          "부산광역시 강서구 명지국제2로28번길 34 에코팰리스 704호",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/instructorLessonParkingPreRegistration.ts",
        markers: [
          "INSTRUCTOR_LESSON_PARKING_COLLECTION",
          'validDate: currentRequest.lessonDate',
          'parkingVehicleId: vehicleId',
          'parkingStatus: "pre_registered"',
          "instructorLessonParkingTokenMatches",
          "instructorLessonParkingPreviewTargetUrl",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/processParkingDiscountJob.ts",
        markers: [
          "claimCurrentParkingJob",
          "currentParkingBookingIssue",
          'reason: "booking_not_current"',
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/rebuildAlimtalkCandidates.ts",
        markers: [
          "attachInstructorLessonParkingPayload",
          "upsertInstructorLessonParkingPreRegistration",
          "parkingBookingIds",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/instructorLessonSampleApproval.ts",
        markers: [
          "ensureInstructorLessonParkingPreviewShortLink",
          'lessonStartAt: String(representative.payload?.lessonStartAt || "")',
        ],
      },
      {
        file: "firebase.json",
        markers: [
          "/api/parkingPreRegistration",
          "instructorLessonParkingPreRegistrationApi",
          '"source": "/parking/**"',
        ],
      },
      {
        file: "scripts/create-instructor-lesson-parking-solapi-template.mjs",
        markers: [
          "Refusing to create a SOLAPI template without --apply.",
          "강사레슨_수업자료 안내 v3",
          "#{주차링크ID}",
          "v2 remains active until v3 is APPROVED",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          'id="parking"',
          "instructorLessonParkingPreRegistrations",
          "해당 수업일에만 유효",
          "수업 시작 20분 후 닫고",
          "저장되지 않는 전용 프리뷰 링크",
        ],
      },
    ],
  },
  {
    id: "parking-staff-fixed-four-hours",
    reason:
      "강사 차량의 4시간 고정 할인과 회원·강사 차량의 입차시각 비사용 규칙이 다른 주차 또는 Functions 배포에서 되돌아가는 것을 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/parking/parkingDiscountPolicy.ts",
        markers: [
          "PARKING_DISCOUNT_UNIT_HOURS = 2",
          "STAFF_REQUIRED_DISCOUNT_HOURS = 4",
          "isStaffParkingJob",
          'policy: "staff_fixed_4h"',
          "requestedDiscountHours: STAFF_REQUIRED_DISCOUNT_HOURS",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/processParkingDiscountJob.ts",
        markers: [
          "resolveParkingDiscountPolicy(job)",
          "selectParkingCarForJob",
          "isStaffParkingJob(job)",
          "isMemberParkingJob(job)",
          "staff_vehicle_not_in_parking",
          "member_vehicle_not_in_parking",
          "등록된 직원 차량의 현재 입차 기록을 찾지 못했습니다",
          "등록된 회원 차량의 현재 입차 기록을 찾지 못했습니다",
          "parkingPolicy: parkingPolicy.policy",
          "resolveIparkingAccountStoreSeq(account, params.storSeq)",
          "role: account.role",
          "product_store_mismatch",
          "applied_verify",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/iparkingClient.ts",
        markers: [
          "IPARKING_ACCOUNT_POOL_JSON",
          "parseIparkingAccountPool",
          "resolveIparkingAccountStoreSeq",
          'role: "main" | "sub"',
          "storeSeq?: number",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/exports/app.ts",
        markers: [
          "iparkingAccountPoolJson,",
          "const parkingDiscountJobOptions",
          "secrets: [",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/parking/parkingOperations.ts",
        markers: [
          "STAFF_REQUIRED_DISCOUNT_HOURS,",
          'input.ownerType === "staff" ? STAFF_REQUIRED_DISCOUNT_HOURS',
          'parkingPolicy: input.ownerType === "staff" ? "staff_fixed_4h" : "standard"',
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "강사 차량은 수업 종류와 수업 시간에 관계없이",
          "총 4시간을 적용합니다.",
          "회원·강사 차량은 예약 수업시각과 입차시각을 비교하지 않고",
          "등록된 회원·강사 차량 자체가 현재 입차 목록에 없을 때만",
          "방문 차량은 기존 차량번호와 입차시각 안전 검증을 유지합니다.",
          "메인 계정은 704호와 705호",
          "서브 계정은 504호부터 508호",
          "각 계정의 고유 상점 번호",
        ],
      },
    ],
  },
  {
    id: "private-chart-post-only-review-send",
    reason:
      "프라이빗 오늘 기록의 간소화 입력과 같은 화면 검토·발송 기능이 롤백되는 것을 막습니다.",
    files: [
      {
        file: "archivein/private-chart/index.html",
        markers: [
          "reportSummaryEdit",
          "reportNextDirectionEdit",
          "기록 저장 · 리포트 확인",
          "검토 완료 · 회원에게 발송",
          'action: "editReport"',
          'action: "approveReport"',
          "회원 리포트 알림톡 발송이 완료되어 기록을 수정할 수 없습니다.",
          'key: "focusAreas", label: "진행 부위"',
          'key: "changes", label: "확인한 변화"',
          'key: "nextDirection", label: "다음 방향"',
          "선택 기록",
          "홈워크",
          "previousReportHtml",
          "withOtherChoice(field.options)",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/privateLessonChart/privateLessonChart.ts",
        markers: [
          'String(body.action || "") === "editReport"',
          "publicSummary",
          "publicNextDirection",
          "delete (postRecord as Record<string, unknown>).nextMemo",
          "validateSimplifiedPostAnswers",
          "simplifiedPrivateLessonDraft",
          'const provider = directNextDirection ? "archive_rules" : "gemini"',
          "homework",
          "previousPrivateLessonReportSummary",
          "applyPrivateLessonReportKeywords",
          "점수, 평균, 등급, 평가처럼 느껴지는 표현은 쓰지 않습니다.",
          "다음 수업 방향",
          "white-space:pre-wrap",
          "overflow-wrap:anywhere",
          ".note{padding:16px",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/templates.ts",
        markers: [
          'NATIVE_STAFF_PRIVATE_CHART_ALIMTALK_TEMPLATE_CODE = "KA01TP260903104439283cNjQW0YrrtV"',
          'label: "강사용 프라이빗 오늘 기록 안내 v4"',
          'status: "approved"',
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "강사용 프라이빗 오늘 기록 안내 v4",
          "2026.09.08 SOLAPI 승인",
          "v2·v3로 되돌아가지 않습니다.",
        ],
      },
    ],
  },
  {
    id: "private-media-drive-direct-upload",
    reason:
      "프라이빗 사진/영상 업로드가 Drive 직접 업로드가 아닌 예전 Function 중계 구조로 되돌아가는 것을 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/privateLessonChart/privateLessonMedia.ts",
        markers: [
          "const CHUNK_SIZE = 16 * 1024 * 1024;",
          "directUpload",
          'uploadMode: "drive_direct"',
          "completePrivateLessonMediaUpload",
        ],
      },
      {
        file: "archivein/private-chart/index.html",
        markers: [
          'input type="file" id="mediaFiles" accept="image/*,video/*" multiple',
          "init.chunkSize || 16 * 1024 * 1024",
          "uploadMediaFileDirect",
          "completeMediaUpload",
          "Drive 직접 업로드 중",
        ],
      },
      {
        file: "scripts/validate-private-media-upload-live.mjs",
        markers: [
          'uploadMode: "drive_direct"',
          "chunkSize",
          "completeMediaUpload",
        ],
      },
    ],
  },
  {
    id: "bookings-single-source-private-session-ledger",
    reason:
      "프라이빗 회차가 memberUsageEvents나 과거 미체크 예약으로 부풀려지는 것을 막고 bookings 단일 예약 원천 정책을 유지합니다.",
    files: [
      {
        file: "scripts/recompute-private-session-ledger.mjs",
        markers: [
          'computedFrom: ["bookings"]',
          "bookings_single_reservation_snapshot_attended_or_today_future",
        ],
      },
      {
        file: "scripts/lib/private-session-order-policy.mjs",
        markers: [
          "past_unchecked_attendance",
          "usage_booking_",
          "missing_from_latest_reservation_import",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/privateLessonChart/privateLessonChart.ts",
        markers: [
          "isPastUncheckedBooking",
          "past_unchecked_attendance",
          "nextSessionNumberFromPrivateLedger",
        ],
      },
      {
        file: "scripts/validate-data-source-policy.mjs",
        markers: [
          "memberUsageEvents is legacy audit data, not a live source",
          "privateSessionLedger must be recomputed from the single bookings reservation source",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "예약·출석·프라이빗 회차 판단의 단일 예약 원천은 bookings입니다.",
          "memberUsageEvents는 legacy 검증·백필 자료로만 보관",
          "예약 원천은 bookings, 회차 원천은 bookings에서 계산한 privateSessionLedger입니다.",
        ],
      },
    ],
  },
  {
    id: "studiomate-reservation-gap-catchup",
    reason:
      "StudioMate 동기화 장애가 자정을 넘겼을 때 지난 수업의 최종 출석 상태를 영구히 놓치는 회귀를 막습니다.",
    files: [
      {
        file: "scripts/run-studiomate-excel-emergency-mode.mjs",
        markers: [
          "studioMateReservationSyncWindow",
          '"--start-date"',
          "reservationWindow.startDate",
          '"--end-date"',
          "reservationWindow.endDate",
          "previousSyncEvidence",
        ],
      },
      {
        file: "scripts/lib/system-health-current-state.mjs",
        markers: [
          "export function studioMateReservationSyncWindow",
          "recover_gap_since_last_success",
          "maxCatchupDays = 7",
          "reservationOpenEndDate(today)",
        ],
      },
      {
        file: "scripts/tests/system-health-current-state.test.mjs",
        markers: [
          "reservation sync catches up across a failed midnight boundary without shrinking the future range",
          "reservation sync performs one overnight catch-up and then returns to the current day",
          "reservation catch-up is capped and explicit ranges remain exact",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "다음 정상 실행은 마지막 성공 예약일부터 최대 7일을 한 번 재수집합니다.",
        ],
      },
    ],
  },
  {
    id: "private-session-reschedule-reconcile",
    reason:
      "프라이빗 수업 시간변경/취소 시 기존 설문 링크와 Notion 차트가 과거 예약으로 롤백되는 것을 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/privateLessonChart/privateLessonChart.ts",
        markers: [
          "findReplacementPrivateBookingForChartRequest",
          "syncChartRequestToActiveBooking",
          "rescheduled_from_inactive_booking",
          "rescheduled_booking_reuse",
          "supersededByBookingId",
          "replacePageContent",
        ],
      },
      {
        file: "scripts/recompute-private-session-ledger.mjs",
        markers: [
          "migrate_chart_request_to_rescheduled_booking",
          "replacementBookingForRequest",
          "rescheduled booking matched during privateSessionLedger recompute",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "삭제, 취소, 시간변경은 sessionOrder.counted=false와 제외 사유를 남기고 해당 수업 이후 회차까지 연쇄 재계산합니다.",
          "supersededByBookingId를 우선 따라 같은 수업 세션으로 이관",
          "예약 시간·취소·회차 변경이 Firestore 회차 요청에 반영되면 Notion 제목과 본문도 갱신",
        ],
      },
    ],
  },
  {
    id: "private-chart-auto-reactivation-after-source-recovery",
    reason:
      "StudioMate 출석 원천이 복구된 뒤 프라이빗 차트가 자동취소 또는 Notion 확인필요 상태에 남는 회귀를 막습니다.",
    files: [
      {
        file: "scripts/lib/private-chart-consistency.mjs",
        markers: [
          "system_booking_reconcile",
          "classifyPrivateChartStateIssues",
          "isAutoPrivateChartReviewReason",
        ],
      },
      {
        file: "scripts/recompute-private-session-ledger.mjs",
        markers: [
          "requestCancelled && !autoCancelled",
          "reactivate_chart_request_from_canonical_ledger",
          "notionProjectionControl.reviewReason",
        ],
      },
      {
        file: "scripts/run-system-health-check.mjs",
        markers: [
          "loadPrivateChartStateAudit",
          "프라이빗 차트 자동 취소 복구 필요",
          "private-chart-state",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/privateLessonChart/privateLessonChart.ts",
        markers: [
          "cancellationSource",
          "recordDeletePatch.sessionStatus = FieldValue.delete()",
          'recordDeletePatch["notionProjectionControl.reviewReason"] = FieldValue.delete()',
        ],
      },
      {
        file: "scripts/tests/system-health-private-chart.test.mjs",
        markers: [
          "operator and unknown cancellations are never treated as automatic recovery",
          "without duplicate send",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "운영자·테스트·사유 불명 취소는 자동 복원하지 않습니다.",
          "기존 알림톡 발송 ID와 발송시각은 유지하고 재발송하지 않습니다.",
        ],
      },
    ],
  },
  {
    id: "onsite-welcome-retired-existing-contracts-preserved",
    reason:
      "현장 웰컴 신규 접수·발송·자동 재시도 재개를 막고 기존 회원가입서 작성·보관 경로를 보존합니다.",
    absentFiles: ["firebase/kangsain-functions/functions/src/alimtalk/onsiteWelcomeAlimtalk.ts"],
    files: [
      {
        file: "archivein/onsiteWelcome/index.html",
        markers: [
          "data-onsite-welcome-retired",
          "https://arcpilates.studiomate.kr/users/create",
        ],
        forbiddenMarkers: ["<form", "<script", "sendButton", "api/onsiteWelcomeRequest"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/memberSignup/onsiteWelcomeRequest.ts",
        markers: [
          "onsiteWelcomeRequestHandler",
          "response.status(410).json(",
          'code: "onsite_welcome_retired"',
          "const canSendAlimtalk = false",
          "await readAuthorizedRequest(requestId, accessToken)",
        ],
        forbiddenMarkers: ["onsiteWelcomeAlimtalk", "sendOnsiteWelcomeAlimtalkForRequest", "request.body", "createSignupContract"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/eligibility.ts",
        markers: [
          'export async function autoSendabilityIssue(candidate: AlimtalkCandidateDoc, today: string): Promise<string> {\n  if (candidate.type === "onsite_welcome") return "현장 웰컴 신규 발송 종료";',
        ],
      },
      {
        file: "scripts/process-onsite-welcome-requests.mjs",
        markers: [
          'status: "retired"',
          'source: "onsite_welcome_playwright_runner"',
          "ok: true",
          "processed: 0",
        ],
        forbiddenMarkers: ["import ", "import(", "require(", "claimNextRequest", "createSignupContract", "launchPersistentContext", "onsiteWelcomeRequests", "memberSignupContracts"],
      },
      {
        file: "archivein/memberSignup/index.html",
        markers: ["../api/memberSignupContract", "signatureImageDataUrl"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/memberSignup/memberSignupContract.ts",
        markers: [
          'if (request.method === "GET")',
          'if (request.method === "POST")',
          "readAuthorizedContract",
          "tryArchiveSubmittedContract",
          "enqueueStudioMateProfileWriteJob",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/memberSignup/memberSignupPdfArchive.ts",
        markers: ["createMemberSignupPdf", "uploadPdfToDrive", "signatureImageDataUrl"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/utils/shortLinks.ts",
        markers: ['| "member_signup"', '? "ms"', "redirectShortLinkHandler"],
      },
      {
        file: "firebase.json",
        markers: ['"source": "/api/memberSignupContract"', '"source": "/archivein/api/memberSignupContract"', '"functionId": "redirectShortLink"'],
      },
      {
        file: "scripts/run-system-health-check.mjs",
        markers: ['queueWorkers.set("onsiteWelcomeRequests", { state: "intentionally_retired"'],
        forbiddenMarkers: ["com.archive.onsite-welcome-requests"],
      },
      {
        file: "scripts/lib/system-health-queue-policy.mjs",
        markers: ['collection === "onsiteWelcomeRequests" || isExplicitlyRetired(data)) return false'],
      },
    ],
  },
  {
    id: "reservation-open-alimtalk-v4",
    reason:
      "삭제된 예약안내 v3가 다시 연결되거나 승인된 v4의 이미지·변수·버튼 계약이 빠지는 것을 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/templates.ts",
        markers: [
          "KA01TP26072806273194229P2ZesQwPp",
          "ST01FZ260728062730347ZXJsa4lUJuP",
          "스튜디오메이트 예약 안내 v4",
        ],
        forbiddenMarkers: [
          "KA01TP260518023011547VpbovK8MrI9",
          "스튜디오메이트 예약 안내 v3",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/eligibility.ts",
        markers: [
          "reservationOpenTemplateContractIssue",
          "예약오픈 안내 템플릿 예약주차 변수 없음",
          "https://archivepilates.notion.site/notice",
          "https://archivepilates.notion.site/studiomate",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/dedupe.ts",
        markers: ['"private_survey", "reservation_open"', "sameWeekSend"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/approvalGate.ts",
        markers: ["alimtalkApprovalId", "reservation_open"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/queueDailyAlimtalk.ts",
        markers: ['approvalScope: "reservation_open"'],
      },
      {
        file: "core/rules/index.html",
        markers: ["스튜디오메이트 예약 안내 v4", "동일 예약주차 기준 6일"],
      },
    ],
  },
  {
    id: "alimtalk-auto-staff-and-member-care-cooldown",
    reason:
      "자동 알림톡이 테스트 수신자 예외로 스텝에게 발송되거나 최근 재등록 안내 직후 장기 미방문 안내를 다시 보내는 회귀를 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/testRecipients.ts",
        markers: ["hasExplicitAlimtalkTestOverride", 'input.queuedBy === "operator"'],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/rebuildAlimtalkCandidates.ts",
        markers: [
          "hasExplicitAlimtalkTestOverride",
          "if (ALIMTALK_MEMBER_EXCLUSION_REASONS[profile.memberId]) return null;",
        ],
        forbiddenMarkers: ["&& !isAlimtalkTestRecipient(profile)", "|| isAlimtalkTestRecipient(profile)"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/dedupe.ts",
        markers: ["findRecentMemberCareDuplicate(candidate, 14)", '"private_count_low"', '"long_absence"'],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/eligibility.ts",
        markers: ["hasExplicitAlimtalkTestOverride(candidate)"],
      },
      {
        file: "core/rules/index.html",
        markers: ["최근 14일 안에 잔여횟수·만료·재등록 안내", "일일·주간 자동 후보에서는 다른 스텝과 동일하게 제외"],
      },
    ],
  },
  {
    id: "instructor-lesson-ticket-confirmation-v1",
    reason:
      "강사레슨 수강권 발급 뒤 예약확정 안내가 승인 템플릿, 캘린더 계약과 영구 중복 차단 없이 발송되거나 다시 예약 의존으로 돌아가는 회귀를 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/templates.ts",
        markers: [
          "KA01TP2608241233353269Jgtoiwnzi6",
          "ST01FZ260825101204154cOImfLX8Ri7",
          "강사레슨_예약확정 안내 v1",
          "강사레슨 예약확정 수업별 1회",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonConfirmation.ts",
        markers: [
          "confirmInstructorLessonBookingAndQueueAlimtalkHandler",
          "queueInstructorLessonConfirmationOnTicketVerifiedHandler",
          "queueInstructorLessonConfirmationForIssuedTicket",
          "instructorLessonTicketConfirmationIssue",
          "instructorLessonConfirmationSendabilityIssue",
          "syncInstructorLessonConfirmationOutcome",
          "${TICKET_NAME} 수강권 발급 검증 완료",
          "assertCalendarReady",
          'queuedBy: "auto"',
          "system:instructor-lesson-ticket-issued",
          "resolveNotionLessonSchedule",
          "scheduleSnapshot: JSON.stringify(config)",
          "노션 강사레슨 일정이 변경되었습니다",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/processAlimtalkQueue.ts",
        markers: [
          "instructorLessonConfirmationSendabilityIssue(claimed)",
          "instructor_lesson_confirmation_source_blocked",
          '"#{수업일}"',
          '"#{수업시간}"',
          '"#{수업구성}"',
        ],
      },
      {
        file: "core/assets/app.js",
        markers: [
          "confirmInstructorLessonBookingAndQueueAlimtalk",
          "data-confirm-instructor-lesson",
          "수강권 발급 증거와 캘린더를 다시 확인",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "강사레슨 예약확정 안내 v1",
          "강사레슨 (2T) 수강권 발급이 검증되면",
          "발송 직전 다시 확인",
        ],
      },
    ],
  },
  {
    id: "instructor-lesson-ticket-holder-seat-count",
    reason:
      "강사레슨 좌석 수가 수동 예약이나 회원 등급 제외로 되돌아가 실제 수강권 발급 인원보다 적게 표시되는 회귀를 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonSchedule.ts",
        markers: [
          "if (!hasInstructorLessonTicket(holder)) continue;",
          "const effectiveTicketMembers = mergeScheduleMembers",
          "verifiedRegistrationMembers",
        ],
        forbiddenMarkers: ["excludedTicketOnlyMember(holder)"],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "수강권 발급 고유 인원을 우선",
          "스텝·운영자도 실제 수강권이 발급되면 좌석에 포함",
        ],
      },
    ],
  },
  {
    id: "instructor-lesson-d1-sample-approval",
    reason:
      "강사레슨 D-1 알림톡이 샘플 성공과 명시적 승인 없이 일반 큐에서 발송되거나 불명확한 결과를 자동 재시도하는 회귀를 막습니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/instructorLessonSampleApproval.ts",
        markers: [
          'const APPROVAL_COLLECTION = "instructorLessonAlimtalkApprovals"',
          "const LIVE_SEND_HOUR_KST = 14;",
          "D-1 14:00 KST",
          'status: "sample_unknown"',
          'if (request.method === "GET")',
          'if (request.method !== "POST")',
          "instructorLessonContentFingerprint",
          "instructorLessonGroupSourceIssue",
          "instructorLessonReservationSnapshotIssue",
          'snapshotPolicy !== "bookings_single_source_reconcile_import_range"',
          "maxAttempts: 1",
          "instructorLessonApprovedCandidatesIssue",
          "instructor_lesson_approved_id_send completed",
        ],
        forbiddenMarkers: ["rebuildAlimtalkCandidatesForRange"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/instructorLessonDeliveryGuard.ts",
        markers: [
          "genericInstructorLessonQueueBlock",
          "instructor_lesson_sample_approval_required",
          "instructor_lesson_provider_outcome_unknown",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/processAlimtalkQueue.ts",
        markers: [
          "genericInstructorLessonQueueBlock(claimed)",
          "maxAttempts: 1",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/alimtalk/queueDailyAlimtalk.ts",
        markers: [
          "splitInstructorLessonCandidates(sendable)",
          "prepareInstructorLessonSampleApprovals",
          "sendable = split.other",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/exports/alimtalk.ts",
        markers: [
          "scheduledCheckInstructorLessonSampleApproval",
          'schedule: "30 11 * * *"',
          'schedule: "30 13 * * *"',
          "scheduledSendApprovedInstructorLessonAlimtalk",
          'schedule: "0 14 * * *"',
          "approveInstructorLessonAlimtalkBatch",
        ],
      },
      {
        file: "core/rules/index.html",
        markers: [
          "D-1 11:30",
          "POST 요청만 승인으로 기록",
          "D-1 13:30",
          "승인 전용 경로는 1회만 시도",
          "최신 StudioMate 전체 예약 스냅샷과 현재 예약 상태",
        ],
      },
    ],
  },
  {
    id: "monthly-settlement-health-evidence",
    reason: "월말 정산 관제가 오래된 stdout 로그 대신 해당 월의 실제 정산 산출물을 확인하도록 유지합니다.",
    files: [
      {
        file: "scripts/run-system-health-check.mjs",
        markers: ["monthlySettlementIndexPath(HOME, now)"],
      },
      {
        file: "scripts/lib/system-health-schedule-evidence.mjs",
        markers: ["expectedMonthlySettlementMonth", "아카이브 정산명세서 ${month}_INDEX.html"],
      },
    ],
  },
  {
    id: "refund-studiomate-source-selection",
    reason:
      "환불 화면이 이름+전화번호 조회로 되돌아가거나 StudioMate 횟수 원천을 수동 덮어쓰는 것을 막습니다.",
    files: [
      {
        file: "core/refunds/index.html",
        menu: true,
        markers: [
          "refundMemberCandidates",
          'id="refundTicketKind"',
          "refundCountUsage",
          "refundPeriodRange",
          "refundPeriodRemaining",
          "refundPeriodUsage",
          "refundOptionalDetails",
          "refundResultBalance",
          "refundConfirmCheck",
          "refundSmsButton",
        ],
        forbiddenMarkers: ['id="refundMemberPhone"'],
      },
      {
        file: "core/assets/app.js",
        markers: [
          "renderRefundCandidates",
          "data-refund-member-id",
          "memberId: refundFlow.member?.memberId",
          "refundCountUsage",
          "refundPeriodRange",
          "refundPeriodRemaining",
          "refundPeriodUsage",
          "refundOptionalDetails",
          "refundResultBalance",
          "remainingDays",
          "queueRefundStudioMateSms",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/refund/refundOperations.ts",
        markers: [
          "searchRefundMembers",
          "resolveMemberById",
          "deriveRefundPeriodUsage",
          "inferRefundContractDays",
          "automaticPeriodWeekUsage",
          'canonicalTicketKind === "count" ? "studiomate_active_ticket"',
          "StudioMate 총횟수·잔여횟수 원천",
          "studiomateRefundSmsJobs",
        ],
      },
      {
        file: "firebase/kangsain-functions/functions/src/refund/refundPolicy.ts",
        markers: [
          "archive-refund-studiomate-source-2026-08-20-v4",
          "remainingBalanceAmount",
          "remainingWeeks",
          "studiomate_period_weeks",
          "ARCHIVE PILATES 환불 예상금액 안내",
          "inferRefundContractDays",
          "totalContractDays",
          "remainingDays",
        ],
      },
      {
        file: "scripts/lib/affected-functions.mjs",
        markers: [
          'normalized.includes("/refund/")',
          'return ["functions-app"]',
        ],
      },
    ],
  },
  {
    id: "core-operating-rules",
    reason:
      "Notion 대신 ARCHIVE CORE 운영규칙 탭을 기준으로 쓰는 운영 정책이 빠지는 것을 막습니다.",
    files: [
      {
        file: "core/rules/index.html",
        markers: [
          'id="alimtalk"',
          "pricingInquiryAlimtalkRequests.note",
          "7일 안에 중복 발송하지 않습니다",
          "Notion은 읽기 전용 표시·열람용입니다. Private Session Records DB, 웹훅 승인, 예약 스케줄러는 사용하지 않습니다.",
          "업로드는 16MB 청크 기준",
          "기능 브랜치만 라이브에 배포되고 main으로 승격되지 않은 상태는 rollback",
        ],
      },
    ],
  },
  {
    id: "private-notion-event-projection",
    reason: "저장 후 Notion 백그라운드 반영과 야간 복구가 이전 야간 전용 방식으로 되돌아가지 않도록 확인합니다.",
    files: [
      {
        file: "firebase/kangsain-functions/functions/src/exports/privateChart.ts",
        markers: ["syncPrivateLessonNotionFromRecord", "syncPrivateLessonNotionFromRequest", 'schedule: "20 22 * * *"'],
      },
      {
        file: "firebase/kangsain-functions/functions/src/privateLessonChart/privateLessonNotionSync.ts",
        markers: ["reconcilePrivateNotionPages", "PRIVATE_NOTION_LEASE_MS", "!state.leaseToken", "currentVersion !== version", "assertPrivateNotionPageOwner", "source.control?.aliasOfRecordId"],
      },
      {
        file: "firebase/kangsain-functions/functions/src/privateLessonChart/privateLessonChart.ts",
        markers: ["claimPrivateNotionPage", "notionProjectionControl", "이전 양식 기록", "compactPrivateNotionBlocks"],
      },
    ],
  },
];

const failures = [];
for (const group of guardGroups) {
  for (const file of group.absentFiles || []) {
    if (fs.existsSync(path.join(repoRoot, file))) {
      failures.push({ group: group.id, reason: group.reason, file, forbidden: "__file__" });
    }
  }
  for (const item of group.files) {
    const content = readFile(item.file);
    if (!content) {
      failures.push({
        group: group.id,
        reason: group.reason,
        file: item.file,
        missing: "__file__",
      });
      continue;
    }
    if (item.menu) {
      for (const missing of missingCoreMenu(item.file, content)) {
        failures.push({ group: group.id, reason: group.reason, file: item.file, missing });
      }
    }
    for (const marker of item.markers) {
      if (!content.includes(marker)) {
        failures.push({
          group: group.id,
          reason: group.reason,
          file: item.file,
          missing: marker,
        });
      }
    }
    for (const marker of item.forbiddenMarkers || []) {
      if (content.includes(marker)) {
        failures.push({
          group: group.id,
          reason: group.reason,
          file: item.file,
          forbidden: marker,
        });
      }
    }
  }
}

// Static markers alone cannot prove that facts stay sendable while renewal cases
// remain suppressed by healthy follow-up tickets. These offline tests are mandatory.
const semanticTests = [
  "scripts/tests/alimtalk-member-exclusion-release.test.ts",
  "scripts/tests/alimtalk-ticket-facts.test.ts",
  "scripts/tests/ticket-notice-native-evidence.test.ts",
  "scripts/tests/renewal-policy.test.ts",
  "scripts/tests/renewal-core-visibility.test.mjs",
  "scripts/tests/alimtalk-release-policy-guard.test.mjs",
  "scripts/tests/instructor-lesson-bounded-send.test.mjs",
  "scripts/tests/recommended-meal-api.test.ts",
  "scripts/tests/recommended-meal-operator-cli.test.ts",
  "scripts/tests/recommended-meal-choice-policy.test.ts",
  "scripts/tests/recommended-meal-test-window.test.ts",
];
const semanticResult = spawnSync(process.execPath, [
  "--import", "./firebase/kangsain-functions/functions/node_modules/tsx/dist/loader.mjs",
  "--test", ...semanticTests,
], {
  cwd: repoRoot,
  encoding: "utf8",
  timeout: 60_000,
  maxBuffer: 4 * 1024 * 1024,
  env: {
    PATH: process.env.PATH,
    HOME: path.join(repoRoot, ".offline-policy-tests-no-home"),
    TSX_DISABLE_CACHE: "1",
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:1",
    GCLOUD_PROJECT: "demo-alimtalk-policy",
  },
});
if (semanticResult.error || semanticResult.signal || semanticResult.status !== 0) {
  failures.push({
    group: "renewal-personalization",
    reason: "Mandatory offline ticket-fact and renewal-management regression tests failed.",
    tests: semanticTests,
    status: semanticResult.status,
    signal: semanticResult.signal,
    error: semanticResult.error?.message,
    output: `${semanticResult.stdout || ""}${semanticResult.stderr || ""}`,
  });
}

if (failures.length) {
  console.error("Live release rollback guard failed.");
  console.error(
    "This deploy appears to remove or overwrite a currently active ARCHIVE PILATES feature.",
  );
  console.error(JSON.stringify({ failures }, null, 2));
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      guard: "archive-live-release-rollback-guards",
      semanticTests,
      groups: guardGroups.map((group) => group.id),
      checkedFiles: [
        ...new Set(
          guardGroups.flatMap((group) => group.files.map((item) => item.file)),
        ),
      ],
    },
    null,
    2,
  ),
);

function readFile(relativePath) {
  const absolutePath = path.join(repoRoot, relativePath);
  return fs.existsSync(absolutePath)
    ? fs.readFileSync(absolutePath, "utf8")
    : "";
}
