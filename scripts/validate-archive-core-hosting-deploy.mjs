import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { coreMenuFiles, missingCoreMenu, missingPrivateStages } from "./validate-core-menu.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const required = [
  { file: "core/center-management/index.html", label: "CORE cleaning entry", markers: ["data-cleaning-checklist", "../assets/app.js", "../assets/cleaning-checklist.css"] },
  { file: "core/assets/cleaning-checklist.js", label: "CORE cleaning records", markers: ["coreCleaningChecklist", 'record(id, "done", "")', "yesterdayByItem", "[...completions, ...prior]", "Asia/Seoul"] },
  {
    file: "core/climate/index.html",
    label: "operator LG climate control entry",
    markers: ["data-climate-dashboard", "../assets/app.js", "../assets/climate.css"],
  },
  {
    file: "core/assets/climate.js",
    label: "LG climate callable client",
    markers: ["getCoreAirConditioners", "operatorControlCoreAirConditioner", "operatorReconcileCoreAirConditioner"],
  },
  {
    file: "core/sequence/index.html",
    label: "sequence studio CORE entry",
    markers: ['data-section="sequence"', 'data-sequence-studio', 'data-src="./studio.html?v=20261218-finished"', "data-auth-only-dashboard", "./sequence.css", "../assets/app.js"],
  },
  {
    file: "core/sequence/studio.html",
    label: "Firestore sequence studio",
    markers: ["archiveSequenceStore", "cloudRecovery", "importLegacy", "function makePDF", "font-assets", "data-sequence-archive", 'href="./archive-editor.css?v=20261217-archive" media="screen"'],
  },
  {
    file: "core/sequence/archive-editor.css",
    label: "ARCHIVE instructor sequence screen theme",
    markers: ["@media screen", "--sequence-ivory: #f6f2e9", "--sequence-orange: #ef4b23"],
  },
  {
    file: "core/sequence/archive-finished.css",
    label: "ARCHIVE sequence finished view",
    markers: ["@media screen", "--finished-orange: #ef4b23", ".finished-grid"],
  },
  {
    file: "core/assets/sequence-store.js",
    label: "sequence note storage contract",
    markers: ["sequenceNotes", "sequenceNoteImages", "runTransaction", "IMAGE_MAX_BYTES = 64 * 1024", "sequence/conflict", "where('deleted', '==', false)"],
  },
  {
    file: "core/index.html",
    label: "ARCHIVE CORE home latest action dashboard",
    markers: [
      "core-desk-title",
      "core-desk-home.css",
      'id="recommendedMealProgram"',
      "data-core-external-shortcuts",
      "https://archivepilates.imweb.me/admin",
      "https://mail.google.com/mail/?authuser=home@archivepilates.com",
      "https://new.smartplace.naver.com/",
      "https://arcpilates.studiomate.kr/",
      "data-section=\"staff\"",
      "./member-registration/",
      "./instructor-lessons/",
      "data-ticket-liability-link",
      "./business/#ticketLiability",
      "site.webmanifest?v=20261011",
      "icons/archive-pilates-icon-192.png?v=20261011",
      "favicon.ico?v=20261011",
    ],
    forbiddenMarkers: ["https://in.archivepilates.com/onsiteWelcome/", "회원가입서 발송"],
  },
  {
    file: "core/site.webmanifest",
    label: "ARCHIVE CORE app icon manifest",
    markers: ["ARCHIVE CORE", "ARCHIVE PILATES Operations Platform", "icons/archive-pilates-icon-512.png?v=20261011"],
  },
  {
    file: "core/assets/app.js",
    validate: missingPrivateStages,
    label: "pricing inquiry send history runtime",
    markers: [
      "renewalCandidateRows",
      "renderRenewalPipeline",
      "groupRenewalRows",
      "activeRenewalMemberRows",
      "getCommunicationActions",
      "communicationReadRequirements",
      "hasMetricValue",
      "currentPrivateSessionState",
      "parkingJobNeedsAttention",
      "renewalCases",
      "handleRenewalActionClick",
      "ALIMTALK_TEMPLATE_LABELS_BY_CODE",
      "alimtalkTemplateTitle",
      "humanizeAlimtalkTemplateText",
      "강사용 프라이빗 오늘 기록 안내 v4",
      "predictedDepletionDate",
      "mergeMemberCardsWithProfiles",
      "coreDataHealthIssues",
      "pricingInquiryAlimtalkRequests",
      "pricingInquiryDisplayPhone",
      "pricingInquiryHistoryPanel",
      "operatorSendPricingInquiryAlimtalk",
      "recommendedMealProgramRequests",
      "operatorSendRecommendedMealProgramAlimtalk",
      "removeParkingVehicle",
      "data-parking-vehicle-id",
      "submitInstructorEvaluationQuiz",
      "CORE_NAV_GROUPS",
      "buildCoreNavigation(nav)",
      '["studiomate-member-registration", "member-registration/"]',
      "loadMemberRegistrationDashboard",
      "renderMemberRegistrationDashboard",
      "member-registration-progress",
      "identityConfirmed",
      "ticketConfirmed",
      "contractCreated",
      "memberRegistrationWelcomeState",
      "item.steps.map(",
      "getRecentStudioCollectionBy",
      "invalid_payment_transaction",
      "no_fresh_native_issuance",
      "prior_purchase_without_signed_contract",
      "legacy_member_before_contract_cutover",
      "https://arcpilates.studiomate.kr/users/detail?id=",
      '["instructor-lessons", "instructor-lessons/"]',
      "enhanceRuleSections",
      "CORE_RUNTIME_CONTRACT_VERSION",
      "COMMAND_MEMBER_SEARCH_MIN_LENGTH",
      "ensureMemberDirectory",
      "hasCommandMenuMatch",
      "handleCommandPaletteInput",
      "getCollectionDocumentsByIds",
      "renewalMemberProfiles",
      "renderReadHealth",
      "getBookingsForLessonWindow",
      "deriveLessonOccurrencesFromBookings",
      "normalizedLessonKind",
      "operatorLifecycle",
      "emergencyLastAttendance",
      "getInstagramContentDashboard",
      "saveInstagramContentDraft",
      "approveInstagramContent",
      "holdInstagramContent",
      "renderInstagramContentDashboard",
      "ticketLiabilityReports",
      "renderTicketLiabilityReports",
      "renderTicketLiabilityMonth",
      "row.residualValueShare",
      "(share * 100).toFixed(1)",
      "getRefundMemberTickets",
      "renderRefundCandidates",
      "previewRefund",
      "sendRefundAgreement",
      "queueRefundStudioMateSms",
      "handleRefundSmsSend",
      "renderRefundCases",
      "getVideoWatchDashboard",
      "renderVideoWatchDashboard",
      "videoWatchRangeDays",
      "videoWatchContentType",
      "getInstructorLessonRegistrationDashboard",
      "operatorCreateInstructorLessonRegistration",
      "renderInstructorLessonRegistrationDashboard",
      "renderInstructorLessonSchedule",
      "instructorLessonScheduleSourceLabel",
      "renderInstructorLessonRoster",
      "handleInstructorLessonRegistrationSubmit",
      "staffEvaluationIdentityPhone",
      "promotedStaffEvaluationKey",
      "promotedToCurrentStaff",
    ],
    forbiddenMarkers: ["https://in.archivepilates.com/onsiteWelcome/", "회원가입서 발송"],
  },
  {
    file: "core/member-registration/index.html",
    label: "member registration progress dashboard",
    markers: [
      "data-member-registration-dashboard",
      "https://arcpilates.studiomate.kr/users/create",
      "memberRegistrationRecentCount",
      "memberRegistrationActiveCount",
      "memberRegistrationReviewCount",
      "memberRegistrationCompletedCount",
      "memberRegistrationObservationCount",
    ],
    forbiddenMarkers: ["https://in.archivepilates.com/onsiteWelcome/", "회원가입서 발송"],
  },
  {
    file: "core/instructor-lessons/index.html",
    label: "instructor lesson operations hub",
    markers: [
      "data-instructor-lessons-dashboard",
      "instructorLessonRegistrationForm",
      "instructorLessonMemberName",
      "instructorLessonMemberPhone",
      "instructorLessonDate",
      "instructorLessonPaymentMethod",
      "instructor-seat-overview",
      "강사레슨 (2T)",
      "신규 강사회원에게 자동 발송",
      "수업 생성 전에도 접수",
    ],
    forbiddenMarkers: [
      'data-section="members"',
      'data-section="lessons"',
      'data-section="content"',
      "staffHrList",
      "https://in.archivepilates.com/instructor-evaluation/",
    ],
  },
  {
    file: "core/business/index.html",
    label: "monthly ticket liability dashboard",
    markers: [
      "ticketLiability",
      "ticketLiabilityMonthSelect",
      "ticketLiabilityHolders",
      "ticketLiabilityRemaining",
      "ticketLiabilityValue",
      "ticketLiabilityDelta",
      "ticketLiabilityDeltaRate",
      "ticketLiabilityCoverage",
      "ticketLiabilityGroupAverage",
      "ticketLiabilityGroupAverageBasis",
      "ticketLiabilityPrivateAverage",
      "ticketLiabilityPrivateAverageBasis",
      "ticketLiabilityDuetAverage",
      "ticketLiabilityDuetAverageBasis",
      "ticketLiabilityTableBody",
    ],
  },
  {
    file: "core/content/index.html",
    label: "Instagram content operations page",
    markers: [
      "data-instagram-dashboard",
      "instagramApprovalList",
      "instagramScheduleList",
      "instagramDraftForm",
      "instagramPreviewDialog",
      "instagramHistoryList",
    ],
  },
  {
    file: "core/staff/index.html",
    label: "staff HR cards page",
    markers: ["staffHrList", "staffEvaluationChart"],
  },
  {
    file: "core/members/index.html",
    label: "member search page",
    markers: ["data-members-dashboard", "memberSearchInput", "membersTable", "memberPagination"],
  },
  {
    file: "core/members/detail/index.html",
    label: "member detail page",
    markers: ["memberDetailPrimaryAction", "memberDetailTicketsList", "memberDetailPurchasesList", "member-history-disclosure"],
  },
  {
    file: "core/lessons/index.html",
    label: "lesson operations page",
    markers: ["data-lessons-dashboard", "connectionLabel", "lessonsTodayList", "lessonsInstructorList", "lessonsDeletedList"],
  },
  {
    file: "core/private/index.html",
    label: "private lesson progress page",
    markers: ["privateScopeTabs", "data-private-scope=\"today\"", "data-private-scope=\"overdue\"", "privateInstructorPendingList", "privateProgressList"],
  },
  {
    file: "core/refunds/index.html",
    label: "manager-reviewed refund workflow",
    markers: [
      "data-refund-dashboard",
      "refundLookupForm",
      "refundMemberCandidates",
      "refundTicketList",
      "refundCalculationForm",
      "refundCountUsage",
      "refundPeriodRange",
      "refundPeriodRemaining",
      "refundPeriodUsage",
      "refundOptionalDetails",
      "refundMessage",
      "refundResultBalance",
      "refundConfirmCheck",
      "refundSendButton",
      "refundCaseList",
    ],
  },
  {
    file: "core/messages/index.html",
    label: "alimtalk operations page",
    markers: ["data-messages-dashboard", "messagesDecisionList", "messagesTemplateList", "messagesSendList"],
  },
  {
    file: "core/automation/index.html",
    label: "automation status page",
    markers: ["data-member-operation-progress", "automationHealthList", "automationList"],
  },
  {
    file: "core/staff/evaluation/index.html",
    label: "instructor evaluation quiz page",
    markers: ["instructorEvaluationQuizForm", "evaluationQuizQuestions", "evaluationQuizSubmit"],
  },
  {
    file: "firebase/kangsain-functions/firestore.rules",
    label: "manager-only CORE operational reads",
    markers: [
      "match /staffEvaluationSubmissions/{submissionId}",
      "match /staffHrCards/{staffId}",
      "match /quizResults/{resultId}",
      "match /studiomateMembershipContracts/{contractId}",
      "allow read: if isManager()",
    ],
    patterns: [
      {
        label: "manager-only staff evaluation submission read block",
        pattern:
          /match \/staffEvaluationSubmissions\/\{submissionId\}\s*\{\s*allow read: if isManager\(\);\s*allow write: if false;\s*\}/m,
      },
      {
        label: "manager-only StudioMate membership contract read block",
        pattern:
          /match \/studiomateMembershipContracts\/\{contractId\}\s*\{\s*allow read: if isManager\(\) && sameStudioClaim\(resource\.data\.studioId\);\s*allow write: if false;\s*\}/m,
      },
      {
        label: "manager-only staff HR card and quiz-result read blocks",
        pattern:
          /match \/staffHrCards\/\{staffId\}\s*\{\s*allow read: if isManager\(\);\s*allow write: if false;[\s\S]*?match \/quizResults\/\{resultId\}\s*\{\s*allow read: if isManager\(\);\s*allow write: if false;\s*\}/m,
      },
    ],
  },
  {
    file: "core/video-analytics/index.html",
    label: "member video watch analytics dashboard",
    markers: [
      "data-video-watch-dashboard",
      "videoWatchRange",
      "videoWatchContentType",
      "videoWatchBuyerList",
      "videoWatchMemberDetailTitle",
      "videoWatchMemberHistory",
      "video-watch-member-layout",
      "video-watch-member-list",
    ],
    forbiddenMarkers: [
      "측정 기준",
      "video-watch-policy",
      "videoWatchTrend",
      "videoWatchVideoTableBody",
      "videoWatchRecentList",
      "날짜별 시청",
      "영상별 현황",
      "최근 시청 세션",
    ],
  },
  {
    file: "scripts/lib/affected-functions.mjs",
    label: "paid video watch Functions deployment routing",
    markers: ['normalized.includes("/videoAnalytics/")'],
    patterns: [
      {
        label: "video analytics routes to functions-app",
        pattern: /normalized\.includes\("\/videoAnalytics\/"\)\) return \["functions-app"\]/,
      },
    ],
  },
  {
    file: "core/assets/styles.css",
    label: "stable KPI card sizing",
    markers: [
      ".kpis > .metric",
      "grid-auto-rows: 148px",
      "min-height: 148px",
      ".action-disclosure",
      ".renewal-actions",
      ".parking-delete-button",
      ".external-tool-grid",
      ".external-tool-link",
      ".instructor-tool-grid",
      ".instructor-tool-link",
      ".nav-secondary",
      ".admin-nav-open .nav-secondary",
      ".social-work-grid",
      ".social-item",
      ".social-preview-dialog",
      ".ticket-liability-summary",
      ".liability-table",
      ".refund-stepper",
      ".refund-ticket-option",
      ".refund-amount-grid",
      ".video-watch-kpis",
      ".video-watch-member-layout",
      ".video-watch-member-button",
      ".video-watch-history-row",
      ".video-watch-progress",
    ],
  },
  {
    file: "core/rules/index.html",
    label: "ARCHIVE CORE source health and operator lifecycle rules",
    markers: [
      "open, acknowledged, in_progress, blocked, resolved",
      "memberProfiles.emergencyLastAttendance",
      "canonicalActionKey",
      'id="social-content"',
      "ticketLiabilityReports",
      "최근 8주",
      "renewalCases",
      'id="cloud-cost"',
      "2026-08-22",
      "72시간 사용량 비교를 완료했습니다",
      'id="refunds"',
      "refundCases",
      'id="video-watch"',
      "videoWatchEvents",
      "videoWatchSessions",
      "상세 이벤트는 180일",
      'data-studiomate-registration-revamp="notice225-v1"',
      'id="instructor-waitlist-20261030"',
    ],
    patterns: [{ pattern: /\d{4}\.\d{2}\.\d{2} 기준/, label: "current rules date" }],
  },
  {
    file: "privacy/index.html",
    label: "member video watch privacy disclosure",
    markers: [
      "2026년 9월 1일",
      "회원 전용 영상 시청 분석",
      "가명 처리된 회원 식별값",
      "회원 전용 영상 상세 시청 이벤트: 수집일로부터 180일",
      "회원 전용 영상 시청 세션 요약: 수집일로부터 1년",
      "구매·권한·환불 여부를 자동 결정하거나 광고 및 자동 메시지 발송 대상을 정하는 데 사용하지 않습니다",
    ],
  },
  {
    file: "scripts/imweb-video-watch-tracker.js",
    label: "fail-open member video watch tracker",
    markers: [
      "archive-method-watch-",
      "private-lesson-support-movement-a-260829",
      "private-lesson-external-feedback-a-260919",
      "student_share",
      "window.MEMBER_HASH",
      "SHA-256",
      "enablejsapi",
      "progress_${milestone}",
      "Analytics failure must never interrupt playback",
    ],
  },
  {
    file: "core/assets/imweb-video-watch-tracker-20260901.js",
    label: "deployable member video watch tracker asset",
    markers: [
      "archive-method-watch-",
      "private-lesson-support-movement-d-260830",
      "private-lesson-external-feedback-b-260919",
      "student_share",
      "window.MEMBER_HASH",
      "videoWatchEventApi",
      "Analytics failure must never interrupt playback",
    ],
  },
];

const failures = [];
for (const file of coreMenuFiles) {
  const absolute = path.join(repoRoot, file);
  const html = fs.existsSync(absolute) ? fs.readFileSync(absolute, "utf8") : "";
  for (const missing of missingCoreMenu(file, html)) {
    failures.push({ file, label: "CORE menu structure", missing });
  }
}
for (const item of required) {
  const absolutePath = path.join(repoRoot, item.file);
  const content = fs.existsSync(absolutePath) ? fs.readFileSync(absolutePath, "utf8") : "";
  for (const missing of item.validate?.(content) || []) {
    failures.push({ file: item.file, label: item.label, missing });
  }
  for (const marker of item.markers) {
    if (!content.includes(marker)) {
      failures.push({ file: item.file, label: item.label, missing: marker });
    }
  }
  for (const marker of item.forbiddenMarkers || []) {
    if (content.includes(marker)) {
      failures.push({ file: item.file, label: item.label, unexpected: marker });
    }
  }
  for (const expected of item.patterns || []) {
    if (!expected.pattern.test(content)) {
      failures.push({ file: item.file, label: item.label, missing: expected.label });
    }
  }
}

const coreRuntime = fs.readFileSync(path.join(repoRoot, "core/assets/app.js"), "utf8");
for (const collectionName of ["studiomateMembershipContracts", "alimtalkCandidates", "alimtalkSends"]) {
  const studioScopedRead = `getRecentStudioCollectionBy(db, runtime, "${collectionName}"`;
  if (!coreRuntime.includes(studioScopedRead)) {
    failures.push({
      file: "core/assets/app.js",
      label: "member registration studio-scoped source reads",
      missing: studioScopedRead,
    });
  }
}

const coreAppSource = fs.readFileSync(path.join(repoRoot, "core/assets/app.js"), "utf8");
const videoWatchBuyerListSource = coreAppSource.slice(
  coreAppSource.indexOf("function renderVideoWatchMemberList(rows)"),
  coreAppSource.indexOf("function renderVideoWatchMemberDetail(member)"),
);
if (
  !videoWatchBuyerListSource.includes("row.buyerName") ||
  !videoWatchBuyerListSource.includes(".slice(0, 10)") ||
  /row\.(videoCodes|sessions|activeDays|totalWatchSeconds|lastWatchedAt|maxProgressPercent)/.test(videoWatchBuyerListSource)
) {
  failures.push({
    file: "core/assets/app.js",
    label: "paid video buyer list privacy and presentation",
    missing: "render only the member name in the buyer list",
  });
}
const refreshSource = coreAppSource.slice(
  coreAppSource.indexOf("async function refresh()"),
  coreAppSource.indexOf("enhanceNav();"),
);
const openCommandPaletteSource = coreAppSource.slice(
  coreAppSource.indexOf("function openCommandPalette()"),
  coreAppSource.indexOf("function handleCommandPaletteInput()"),
);
const commandPaletteInputSource = coreAppSource.slice(
  coreAppSource.indexOf("function handleCommandPaletteInput()"),
  coreAppSource.indexOf("function closeCommandPalette()"),
);
const collectionReadSource = coreAppSource.slice(
  coreAppSource.indexOf("async function getCollectionBy"),
  coreAppSource.indexOf("async function getOptionalCollectionBy"),
);
if (!refreshSource || refreshSource.includes("shouldLoadMembers || shouldLoadHome")) {
  failures.push({
    file: "core/assets/app.js",
    label: "ARCHIVE CORE home read budget",
    missing: "load the full member directory only on the Members page",
  });
}
if (!refreshSource || /const shouldLoadPrivate\s*=.*shouldLoadHome/.test(refreshSource)) {
  failures.push({
    file: "core/assets/app.js",
    label: "ARCHIVE CORE home read budget",
    missing: "keep private lesson session reads off the Home route",
  });
}
if (!openCommandPaletteSource || openCommandPaletteSource.includes("ensureMemberDirectory")) {
  failures.push({
    file: "core/assets/app.js",
    label: "ARCHIVE CORE command palette read budget",
    missing: "opening the command palette must not load the member directory",
  });
}
if (!commandPaletteInputSource.includes("hasCommandMenuMatch(term)")) {
  failures.push({
    file: "core/assets/app.js",
    label: "ARCHIVE CORE command palette read budget",
    missing: "do not load the member directory for known operation menu searches",
  });
}
if (!refreshSource.includes('getCollectionDocumentsByIds(db, runtime, "memberProfiles", renewalMemberIds, 1000)')) {
  failures.push({
    file: "core/assets/app.js",
    label: "ARCHIVE CORE renewal accuracy",
    missing: "load only renewal-case member profiles before validating Home renewal rows",
  });
}
if ((collectionReadSource.match(/firestore\.limit\(maxItems\)/g) || []).length < 2) {
  failures.push({
    file: "core/assets/app.js",
    label: "ARCHIVE CORE collection read budget",
    missing: "bound both ordered and fallback collection reads on the Firestore server",
  });
}
const alimtalkTemplateSource = fs.readFileSync(
  path.join(repoRoot, "firebase/kangsain-functions/functions/src/alimtalk/templates.ts"),
  "utf8",
);
const knownTemplateCodes = [...new Set(alimtalkTemplateSource.match(/KA\d{2}TP[0-9A-Za-z]+/g) || [])];
for (const templateCode of knownTemplateCodes) {
  if (!coreAppSource.includes(`${templateCode}:`)) {
    failures.push({
      file: "core/assets/app.js",
      label: "ARCHIVE CORE Korean Alimtalk template title map",
      missing: templateCode,
    });
  }
}
const coreRulesSource = fs.readFileSync(path.join(repoRoot, "core/rules/index.html"), "utf8");
if (/KA\d{2}TP[0-9A-Za-z]+/.test(coreRulesSource)) {
  failures.push({
    file: "core/rules/index.html",
    label: "operator-facing Korean Alimtalk template titles",
    missing: "remove raw SOLAPI template IDs from visible rules",
  });
}

const firebaseConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, "firebase.json"), "utf8"));
const firestoreIndexes = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "firebase/kangsain-functions/firestore.indexes.json"), "utf8"),
);
const ttlCollectionGroups = new Set(
  (firestoreIndexes.fieldOverrides || [])
    .filter((entry) => entry.fieldPath === "expiresAt" && entry.ttl === true)
    .map((entry) => entry.collectionGroup),
);
for (const collectionGroup of ["videoWatchEvents", "videoWatchSessions", "videoWatchRateLimits"]) {
  if (!ttlCollectionGroups.has(collectionGroup)) {
    failures.push({
      file: "firebase/kangsain-functions/firestore.indexes.json",
      label: "paid video watch data retention",
      missing: `${collectionGroup}.expiresAt TTL`,
    });
  }
}
const coreHostingConfig = (firebaseConfig.hosting || []).find((entry) => entry.site === "archive-pilates-core");
const coreHeaders = coreHostingConfig?.headers || [];
const headerPolicy = new Map(
  coreHeaders.map((entry) => [entry.source, entry.headers?.find((header) => header.key === "Cache-Control")?.value]),
);
const requiredCachePolicies = [
  ["/index.html", "no-cache, no-store, must-revalidate"],
  ["/", "no-cache, no-store, must-revalidate"],
  ["/**/", "no-cache, no-store, must-revalidate"],
  ["/**/*.html", "no-cache, no-store, must-revalidate"],
  ["/release.json", "no-cache, no-store, must-revalidate"],
  ["/site.webmanifest", "no-cache, no-store, must-revalidate"],
  ["/**/*.js", "public, max-age=0, must-revalidate"],
  ["/**/*.css", "public, max-age=0, must-revalidate"],
  ["/**/*.{png,jpg,jpeg,gif,webp,svg,ico,woff,woff2,ttf,otf}", "public, max-age=3600, stale-while-revalidate=86400"],
];
if (!coreHostingConfig) {
  failures.push({ file: "firebase.json", label: "ARCHIVE CORE Hosting target", missing: "archive-pilates-core" });
} else {
  for (const [source, expected] of requiredCachePolicies) {
    if (headerPolicy.get(source) !== expected) {
      failures.push({
        file: "firebase.json",
        label: `ARCHIVE CORE cache policy: ${source}`,
        missing: `${source} => ${expected}`,
      });
    }
  }
  if (headerPolicy.has("/**")) {
    failures.push({
      file: "firebase.json",
      label: "ARCHIVE CORE cache policy",
      missing: "remove /** no-store catch-all",
    });
  }
}

for (const file of collectHtmlFiles(path.join(repoRoot, "core"))) {
  const relative = path.relative(repoRoot, file);
  const content = fs.readFileSync(file, "utf8");
  for (const marker of ["site.webmanifest?v=20261011", "icons/favicon-32.png?v=20261011", "icons/apple-touch-icon.png?v=20261011", "favicon.ico?v=20261011"]) {
    if (!content.includes(marker)) {
      failures.push({ file: relative, label: "ARCHIVE CORE app icon links", missing: marker });
    }
  }
  if (!content.includes("data-core-desk-theme") || !/core-desk-theme\.css[^>]+media="screen"/.test(content)) {
    failures.push({ file: relative, label: "ARCHIVE CORE screen theme", missing: "screen-only CORE desk theme" });
  }
  for (const marker of ['data-section="members"', 'data-section="lessons"', 'data-section="content"']) {
    if (content.includes(marker)) {
      failures.push({ file: relative, label: "ARCHIVE CORE simplified navigation", missing: `remove ${marker}` });
    }
  }
}

let branch = "unknown";
let head = "unknown";
try {
  branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
} catch {
  // Content markers are the actual deploy gate; git metadata is only for reporting.
}

if (failures.length) {
  console.error("ARCHIVE CORE hosting deploy guard failed.");
  console.error("This prevents deploying an older CORE bundle that loses current home actions or sizing fixes.");
  console.error(JSON.stringify({ branch, head, failures }, null, 2));
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      branch,
      head,
      checked: required.map((item) => item.file),
      guard: "archive-core-hosting-current-ui",
    },
    null,
    2,
  ),
);

function collectHtmlFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolutePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectHtmlFiles(absolutePath));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".html")) files.push(absolutePath);
  }
  return files;
}
