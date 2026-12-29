import { uiIcon } from "./ui-icons.js";
import { prepareCoreAccess, renderInstructorCore } from "./core-instructor-access.js";
import { finishCoreNavigation, sharedNavigationRuntime, initCoreNavigationDocument, sameCorePath, updateCoreNavigationSelection } from "./core-navigation.js";
import { createRealmSafeWhere } from "./firestore-query.js";
import { operationalReadPlan } from "./core-read-plan.js";
import { refundNoticePreview, refundProgress } from "./refund-progress.js";
const CORE_BRAND_IMAGE_URL = new URL("../icons/archive-pilates-icon-192.png", import.meta.url).href;
const FIREBASE_APP_VERSION = globalThis.ARCHIVE_CORE_FIREBASE_VERSION || "10.14.1";
const CORE_RUNTIME_CONTRACT_VERSION = "2026-09-25.1";
const WORK_LANE_ID = "archive-core-transition";
const STUDIO_ID = "5330";

const templateCatalogHost = document.querySelector("[data-template-catalog]");
if (templateCatalogHost) {
  import("./alimtalk-catalog.js")
    .then(({ mountTemplateCatalog }) => mountTemplateCatalog(templateCatalogHost))
    .catch(() => {
      templateCatalogHost.innerHTML = '<h2 id="catalogTitle">템플릿 카탈로그</h2><p role="status">카탈로그 모듈 확인 필요 · 화면을 새로고침해 주세요.</p>';
    });
}

const ALIMTALK_TEMPLATE_LABELS_BY_CODE = Object.freeze({
  KA01TP261006054728079NtSGrYdtSQH: "수강권 홀딩 현황 안내 v1 (삭제됨)",
  KA01TP2610061247076605VQTRV7FTPK: "수강권 홀딩 현황 안내 v2",
  KA01TP260514145047261araXgWLVFRs: "그룹 기간권 잔여기간 안내 v3",
  KA01TP260514145047393VpTbcCZKkCV: "그룹 횟수권 잔여횟수 안내 v3",
  KA01TP260514152235608d9icGOBotnV: "프라이빗 횟수권 잔여횟수 안내 v1",
  KA01TP260514153314927WH270IppWQS: "프라이빗 기간권 잔여기간 안내 v1",
  KA01TP260514153632171uiWXYoeiOLS: "프라이빗 사전설문 안내 v1 (미사용)",
  KA01TP260519093416836f1EHZYJ00uM: "담당강사 사전설문 제출 안내 v1",
  KA01TP260808034937468FF5LLYH823H: "담당강사 사전설문 제출 안내 v2",
  KA01TP2605210729364330NbhZVAu9zA: "그룹 첫 수업 사전확인 안내 v1",
  KA01TP260521120040094XcMvYgFTryj: "강사레슨 수업자료 안내 v1",
  KA01TP260724090746135DWCIb2boEw7: "강사레슨 수업자료 안내 v2",
  KA01TP260825074722212ylmndmsB3V4: "강사레슨 수업자료 안내 v3",
  KA01TP2608241233353269Jgtoiwnzi6: "강사레슨 예약확정 안내 v1",
  KA01TP260522041704111wu4Z0cu9cgl: "첫 그룹수업 회원 확인 v1",
  KA01TP260524083643752cySb9BoDOjN: "장기 미방문 수업안내 v1",
  KA01TP260527182741301uIuSTL01YQ1: "강사용 프라이빗 차트 작성 안내 v2 (삭제됨)",
  KA01TP260528081225871Fr92FW901Vo: "프라이빗 회원 리포트 안내 v1",
  KA01TP260528090148593isshfXtt8vE: "회원용 인바디 리포트 안내 v1",
  KA01TP260602101939427lPhGyuDLvFM: "신규회원 웰컴 v5",
  KA01TP260914091233543JoFDsn7KfCr: "신규회원 웰컴 v6",
  KA01TP260611053817155zqYlw27wEOU: "회원용 수강료 안내 링크 v1",
  KA01TP26072806273194229P2ZesQwPp: "스튜디오메이트 예약 안내 v4",
  KA01TP260728111926523p2JzzTgHsS8: "아카이브 추천식단 프로그램 v1 (삭제됨)",
  KA01TP260802163827071E2TTuX6CsWp: "아카이브 추천식단 프로그램 v2",
  KA01TP260731123545629Sx4N5CZa5BF: "아카이브 추천식단 도착 안내 v1 (미사용)",
  KA01TP260729144645970fv13He8mfsK: "프라이빗 사전설문 안내 v2",
  KA01TP260729144657202OV26yAD15wR: "강사용 프라이빗 차트 작성 안내 v3 (삭제됨)",
  KA01TP260903104439283cNjQW0YrrtV: "강사용 프라이빗 오늘 기록 안내 v4",
});

const ALIMTALK_TEMPLATE_LABELS_BY_TYPE = Object.freeze({
  reservation_open: "스튜디오메이트 예약 안내",
  new_member: "신규회원 안내",
  onsite_welcome: "신규회원 웰컴",
  membership_welcome: "신규회원 웰컴 v6",
  ticket_expiring: "그룹 기간권 잔여기간 안내",
  remaining_low: "그룹 횟수권 잔여횟수 안내",
  private_count_low: "프라이빗 횟수권 잔여횟수 안내",
  private_survey: "프라이빗 사전설문 안내",
  group_survey: "그룹 첫 수업 사전확인 안내",
  private_ticket_expiring: "프라이빗 기간권 잔여기간 안내",
  long_absence: "장기 미방문 수업안내",
  staff_private_survey: "담당강사 사전설문 제출 안내",
  staff_private_chart: "강사용 프라이빗 오늘 기록 안내",
  staff_group_survey: "첫 그룹수업 회원 확인",
  instructor_lesson_material: "강사레슨 수업자료 안내",
  instructor_lesson_confirmation: "강사레슨 예약확정 안내",
  private_lesson_report: "프라이빗 회원 리포트 안내",
  inbody_report: "회원용 인바디 리포트 안내",
  pricing_info: "회원용 수강료 안내",
  recommended_meal_survey: "아카이브 추천식단 프로그램 v2",
});

const state = {
  firebaseRuntime: null,
  automationItems: [],
  sourceImports: [],
  qualityIssues: [],
  businessSnapshot: null,
  businessMonths: [],
  businessMembers: [],
  ticketLiabilityReports: [],
  members: [],
  memberCards: [],
  memberProfiles: [],
  renewalCases: [],
  renewalMembers: [],
  memberDetail: null,
  alimtalkCandidates: [],
  alimtalkSends: [],
  onsiteWelcomeRequests: [],
  memberSignupContracts: [],
  pricingInquiryAlimtalkRequests: [],
  recommendedMealProgramRequests: [],
  recommendedMealReview: null,
  refundCases: [],
  parkingVehicles: [],
  parkingJobs: [],
  parkingConfig: null,
  staffItems: [],
  staffHrCards: [],
  staffEvaluationSubmissions: [],
  staffEvaluationRows: [],
  instructorEvaluationQuiz: null,
  instructorEvaluationTargets: [],
  privateRequests: [],
  privateRecords: [],
  privateLedgerEntries: [],
  privateSessions: [],
  lessonOccurrences: [],
  bookings: [],
  reservations: [],
  deletedClassLogs: [],
  deletedLessons: [],
  instagramDashboard: null,
  videoWatchDashboard: null,
  instructorLessonRegistrationDashboard: null,
  memberRegistrationDashboard: null,
  lane: null,
  authReady: null,
  memberDirectoryLoadPromise: null,
  memberDirectoryLoadStatus: "idle",
  readWarnings: [],
  readStates: {},
  communicationActions: {},
  readTruncated: {},
};

let memberSearchTerm = "";
let memberFilter = "all";
let memberPage = 1;
let selectedStaffKey = "";
let selectedMealRequestId = "";
let mealQueueFilter = "active";
let mealReviewSequence = 0;
let mealReviewLoading = false;
let mealActionPending = "";
let mealDraftDirty = false;
let mealReviewStale = true;
let mealPublishNeedsReview = false;
let mealEditorDay = 0;
let videoWatchRangeDays = 30;
let videoWatchContentType = "paid";
let videoWatchMembers = [];
let selectedVideoWatchMemberId = "";
let instructorLessonRegistrationFilter = "active";
let memberRegistrationFilter = "active";
let memberRegistrationTypeFilter = "all";
let renewalView = "today";
let renewalVisibleLimit = 20;
let homeWorkFilter = "all";
let privateScope = "today";
let selectedInstructorLessonDate = "";
let instructorLessonCancellationTarget = null;
let instructorLessonCancellationBusy = false;
const instructorLessonCancellationReceipts = new Map();
let instructorWaitlistPromotionTarget = null;
let instructorWaitlistPromotionBusy = false;
const instructorWaitlistPromotionAttempts = new Set();
let refundFlow = { candidates: [], member: null, tickets: [], selectedTicket: null, preview: null };

const MEMBER_PAGE_SIZE = 20;
const COMMAND_MEMBER_SEARCH_MIN_LENGTH = 2;
const COMMAND_ITEMS = [
  {
    title: "에어컨",
    detail: "센터 LG 에어컨 상태와 설정 확인",
    href: "./climate/",
    keywords: "LG ThinQ 에어컨 냉방 난방 온도 풍량 시설",
  },
  {
    title: "회원 검색",
    detail: "회원명, 전화번호, 수강권, 최근 방문 확인",
    href: "./members/",
    keywords: "member 회원 검색 전화번호 수강권 방문",
  },
  {
    title: "회원등록",
    detail: "최근 등록 단계 확인 후 StudioMate에서 신규회원 등록",
    href: "./member-registration/",
    keywords: "회원등록 신규회원 스튜디오메이트 studiomate 수강권 계약서",
  },
  {
    title: "강사레슨 운영",
    detail: "수강권 발급과 가입서 처리, 일정별 접수 확인",
    href: "./instructor-lessons/",
    keywords: "강사레슨 강사회원 수강신청 등록 수강권 예약 가입서 이폼싸인",
  },
  {
    title: "시퀀스 노트",
    detail: "수업 시퀀스 작성, 보관과 PDF 다운로드",
    href: "./sequence/",
    keywords: "sequence 시퀀스 노트 수업 동작 큐잉 PDF",
  },
  {
    title: "수강료 안내 발송",
    detail: "문의 전화번호 입력 후 승인 템플릿으로 즉시 발송",
    href: "#pricingInquiry",
    keywords: "수강료 가격 문의 알림톡 발송 상담",
  },
  {
    title: "추천식단 관리",
    detail: "설문·InBody 기반 식단 초안 검토와 승인 발송",
    href: "./recommended-meals/",
    keywords: "추천식단 식단 다이어트 설문 인바디 검토 발송 alimtalk",
  },
  {
    title: "환불 안내·동의서",
    detail: "회원 수강권 환불 예상액 검토, StudioMate 문자와 이폼싸인 발송",
    href: "./refunds/",
    keywords: "refund 환불 수강권 동의서 이폼싸인",
  },
  {
    title: "재등록 관리",
    detail: "만료 임박, 잔여 부족, 재등록 대기 회원 확인",
    href: "#renewalPipeline",
    keywords: "renewal 재등록 만료 잔여 수강권 상담",
  },
  {
    title: "주차등록",
    detail: "회원/강사 차량 등록과 오늘 자동 주차권 적용",
    href: "#parkingTools",
    keywords: "parking 주차 차량 등록 할인권 아이파킹",
  },
  {
    title: "프라이빗 진행",
    detail: "오늘 수업 기록과 리포트 전달 확인",
    href: "./private/",
    keywords: "private 프라이빗 차트 리포트 설문 회차",
  },
  {
    title: "알림톡 확인",
    detail: "후보, 발송, 실패, 대기 상태 확인",
    href: "./messages/",
    keywords: "alimtalk 알림톡 실패 후보 발송 카카오",
  },
  {
    title: "자동화 관제",
    detail: "실패, 지연, 중복 실행 확인",
    href: "./automation/",
    keywords: "automation 자동화 launchagent 실패 지연",
  },
  {
    title: "수강권 잔여금액",
    detail: "월말 수강권별 환산 잔여횟수와 잔여금액 확인",
    href: "./business/#ticketLiability",
    keywords: "ticket liability 수강권 잔여금액 잔여횟수 월말",
  },
  {
    title: "운영규칙",
    detail: "현재 유효한 운영 규칙과 데이터 기준 확인",
    href: "./rules/",
    keywords: "rules 규칙 운영규칙 데이터 정책",
  },
  {
    title: "원본 데이터",
    detail: "회원목록, 예약내역, 삭제 수업 import 상태 확인",
    href: "./imports/",
    keywords: "imports 원본 데이터 엑셀 예약 회원목록",
  },
  {
    title: "강사 인사기록",
    detail: "강사 평가, 퀴즈, 월별 지표 확인",
    href: "./staff/",
    keywords: "staff 강사 평가 인사기록 퀴즈",
  },
];

function qs(id) {
  return document.getElementById(id);
}

function setText(id, value) {
  const element = qs(id);
  if (element) element.textContent = value;
}

function setPillText(id, value) {
  const element = qs(id);
  if (!element) return;
  element.textContent = statusLabel(value);
  element.className = `pill ${normalizeStatus(value)}`;
}

function formatDate(value) {
  if (!value) return "-";
  if (Array.isArray(value) && !value.length) return "-";
  const ms = timestampMs(value);
  const raw = ms ? new Date(ms) : typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(raw.getTime())) return String(value);
  return new Intl.DateTimeFormat("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(raw);
}

function normMonth(value) {
  if (!value) return "";
  const stringValue = String(value);
  const match = stringValue.match(/(20\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonth(value) {
  const month = normMonth(value);
  if (!month) return "-";
  return `${month.slice(2, 4)}년 ${Number(month.slice(5, 7))}월`;
}

function toNumber(value) {
  if (typeof value === "number") return value;
  if (value === null || value === undefined || value === "") return 0;
  return Number(String(value).replaceAll(",", "").replace("%", "").trim()) || 0;
}

function formatManwon(value) {
  if (!Number.isFinite(value)) return "-";
  const manwon = Math.round(value / 10000);
  return `${manwon.toLocaleString("ko-KR")}만`;
}

function formatCount(value, suffix = "건") {
  return `${toNumber(value).toLocaleString("ko-KR")}${suffix}`;
}

function shortDate(value) {
  if (!value) return "-";
  if (Array.isArray(value) && !value.length) return "-";
  const raw = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(raw.getTime())) return String(value);
  return new Intl.DateTimeFormat("ko-KR", {
    year: "2-digit",
    month: "numeric",
    day: "numeric",
  }).format(raw);
}

function compactDateTime(value) {
  if (!value) return "-";
  if (Array.isArray(value) && !value.length) return "-";
  const raw = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(raw.getTime())) return String(value);
  const month = raw.getMonth() + 1;
  const day = raw.getDate();
  const hours = String(raw.getHours()).padStart(2, "0");
  const minutes = String(raw.getMinutes()).padStart(2, "0");
  return `${month}.${day} ${hours}:${minutes}`;
}

function formatRate(value) {
  if (!Number.isFinite(value)) return "-";
  return `${value.toFixed(1)}%`;
}

function memberDetailHref(memberId, depth = "root") {
  if (!memberId) return depth === "nested" ? "../../members/" : "../members/";
  const prefix = depth === "nested" ? "../../members/detail/" : "../members/detail/";
  return `${prefix}?id=${encodeURIComponent(memberId)}`;
}

function deltaText(current, previous, suffix = "%") {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return "비교 데이터 대기";
  const diff = suffix === "%p" ? current - previous : ((current - previous) / previous) * 100;
  const marker = diff >= 0 ? "▲" : "▼";
  const sign = diff >= 0 ? "+" : "";
  return `${marker} ${sign}${diff.toFixed(1)}${suffix} vs 전월`;
}

function memberCountDeltaText(current, previous, label = "전년동월") {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return `${label} 비교 대기`;
  const diff = current - previous;
  const percent = (diff / previous) * 100;
  const marker = diff >= 0 ? "▲" : "▼";
  const sign = diff >= 0 ? "+" : "";
  return `${marker} ${sign}${diff.toLocaleString("ko-KR")}명 · ${sign}${percent.toFixed(1)}% vs ${label}`;
}

function normalizeStatus(value) {
  const status = String(value || "unknown").toLowerCase();
  if (["success", "ok", "healthy", "done", "active", "completed", "sent", "eligible", "published"].includes(status)) return "good";
  if (["failed", "error", "critical", "blocked"].includes(status)) return "danger";
  if (
    ["running", "pending", "warning", "review", "manual_review", "review_needed", "stale", "queued", "skipped", "template_pending", "held", "publishing", "blocked_config"].includes(status)
  )
    return "warn";
  return "";
}

function statusLabel(value) {
  const status = String(value || "unknown").toLowerCase();
  const labels = {
    active: "진행",
    success: "성공",
    completed: "완료",
    done: "완료",
    failed: "실패",
    error: "오류",
    blocked: "중단",
    running: "실행중",
    pending: "대기",
    manual_review: "수동확인",
    eligible: "적용가능",
    queued: "대기",
    sent: "발송완료",
    skipped: "차단",
    template_pending: "승인대기",
    submitted: "제출",
    passed: "합격",
    review_needed: "검토필요",
    pre_submitted: "사전 제출",
    post_submitted: "사후 제출",
    draft_created: "초안 생성",
    draft: "초안",
    review: "승인 필요",
    held: "보류",
    publishing: "발행 중",
    published: "발행 완료",
    blocked_config: "연결 필요",
    cancelled: "취소",
    warning: "주의",
    stale: "지연",
    reviewing: "검토",
    open: "확인",
    critical: "긴급",
  };
  return labels[status] || value || "확인";
}

function pill(value) {
  const tone = normalizeStatus(value);
  return `<span class="pill ${tone}">${escapeHtml(statusLabel(value))}</span>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function setConnection(label, detail) {
  setText("connectionLabel", label);
  setText("connectionDetail", detail);
}

const READ_TIMESTAMP_FIELDS = [
  "sourceUpdatedAt",
  "syncedAt",
  "updatedAt",
  "importedAt",
  "rebuiltAt",
  "generatedAt",
  "submittedAt",
  "createdAt",
];

function readValueCount(value) {
  if (Array.isArray(value)) return value.length;
  if (typeof value?.exists === "function") return value.exists() ? 1 : 0;
  return value === null || value === undefined ? 0 : 1;
}

function readValueRows(value) {
  if (Array.isArray(value)) return value;
  if (typeof value?.exists === "function" && value.exists()) return [value.data()];
  return [];
}

function latestReadSourceMs(value) {
  return readValueRows(value).reduce((latest, item) => {
    const itemLatest = READ_TIMESTAMP_FIELDS.reduce((current, field) => Math.max(current, timestampMs(item?.[field])), 0);
    return Math.max(latest, itemLatest);
  }, 0);
}

function setReadState(label, status, details = {}) {
  state.readStates[label] = {
    label,
    status,
    checkedAt: Date.now(),
    count: details.count ?? 0,
    sourceUpdatedAtMs: details.sourceUpdatedAtMs ?? 0,
    message: details.message || "",
  };
}

function readState(label) {
  return state.readStates[label] || { label, status: "idle", count: 0, sourceUpdatedAtMs: 0, message: "" };
}

function readUnavailable(label) {
  return ["unavailable", "permission-denied"].includes(readState(label).status);
}

function hoursSince(value) {
  const ms = Number(value || 0);
  return ms ? Math.max(0, (Date.now() - ms) / (60 * 60 * 1000)) : Number.POSITIVE_INFINITY;
}

function sourceAgeText(value) {
  const ageHours = hoursSince(value);
  if (!Number.isFinite(ageHours)) return "원본 시각 없음";
  if (ageHours < 1) return `${Math.max(1, Math.round(ageHours * 60))}분 전`;
  if (ageHours < 48) return `${Math.round(ageHours)}시간 전`;
  return `${Math.round(ageHours / 24)}일 전`;
}

function currentReadRequirements() {
  if (qs("videoWatchBuyerList")) {
    return [{ label: "videoWatchDashboard", title: "영상 시청 기록", staleAfterHours: null }];
  }
  if (qs("lessonsTodayList")) return [{ label: "bookings", title: "예약 원본", staleAfterHours: 30 }];
  if (qs("membersTable")) {
    return [
      { label: "memberProfiles", title: "회원 원본", staleAfterHours: 30 },
      { label: "member360Cards", title: "회원 요약", staleAfterHours: 72 },
    ];
  }
  if (qs("staffHrList")) {
    return [
      { label: "staffs", title: "강사 명단", staleAfterHours: null },
      { label: "dashboardSnapshots/current", title: "강사 지표", staleAfterHours: 24 * 35 },
    ];
  }
  if (qs("instructorLessonRegistrationList")) {
    return [{ label: "instructorLessonRegistrations", title: "강사레슨 등록", staleAfterHours: null }];
  }
  if (qs("memberRegistrationList")) {
    return [{ label: "memberRegistrationDashboard", title: "회원등록 진행상황", staleAfterHours: null }];
  }
  if (qs("messagesCandidateList")) {
    return [
      { label: "alimtalkCandidates", title: "알림톡 후보", staleAfterHours: null },
      { label: "alimtalkSends", title: "알림톡 발송", staleAfterHours: null },
      ...communicationReadRequirements(),
    ];
  }
  if (qs("privateProgressList")) {
    return [
      { label: "privateLessonSessions", title: "수업 진행", staleAfterHours: null },
      { label: "privateLessonChartRecords", title: "수업 기록", staleAfterHours: null },
    ];
  }
  if (qs("homeDecisionList")) {
    return [
      { label: "automationStatus", title: "자동화 상태", staleAfterHours: 30 },
      { label: "sourceImports", title: "StudioMate 원본", staleAfterHours: 36 },
      { label: "renewalMemberProfiles", title: "재등록 회원 원본", staleAfterHours: 30 },
      { label: "renewalCases", title: "재등록 상담", staleAfterHours: null },
      ...communicationReadRequirements(),
    ];
  }
  return [];
}

function renderReadHealth() {
  const requirements = currentReadRequirements();
  if (!requirements.length) {
    setConnection(state.readWarnings.length ? "부분 연결" : "연결됨", `화면 조회 ${formatDate(new Date())}`);
    return;
  }

  const unavailable = requirements.filter((item) => readUnavailable(item.label));
  if (unavailable.length) {
    document.body.dataset.sourceHealth = "unavailable";
    setConnection(
      "원본 확인 필요",
      `${[...new Set(unavailable.map((item) => item.title))].join(", ")} 조회 실패 · 새로고침이 필요합니다.`,
    );
    return;
  }

  if (requirements.some((item) => state.readTruncated[item.label])) {
    document.body.dataset.sourceHealth = "partial";
    setConnection("일부 조회", "조회 한도에 도달했습니다. 업무 건수는 확인된 최소값입니다.");
    return;
  }

  const stale = requirements
    .map((item) => ({ ...item, state: readState(item.label) }))
    .filter(
      (item) =>
        Number.isFinite(item.staleAfterHours) &&
        item.state.count > 0 &&
        hoursSince(item.state.sourceUpdatedAtMs) > item.staleAfterHours,
    )
    .sort((a, b) => hoursSince(b.state.sourceUpdatedAtMs) - hoursSince(a.state.sourceUpdatedAtMs));
  if (stale.length) {
    const oldest = stale[0];
    document.body.dataset.sourceHealth = "stale";
    setConnection("원본 지연", `${oldest.title} ${sourceAgeText(oldest.state.sourceUpdatedAtMs)} · 최신화 전 외부 판단 보류`);
    return;
  }

  const nonEmpty = requirements
    .map((item) => ({ ...item, state: readState(item.label) }))
    .filter((item) => item.state.count > 0)
    .sort((a, b) => b.state.sourceUpdatedAtMs - a.state.sourceUpdatedAtMs);
  document.body.dataset.sourceHealth = nonEmpty.length ? "current" : "empty";
  if (!nonEmpty.length) {
    setConnection("조회 완료 · 0건", qs("homeDecisionList") ? `화면 조회 ${formatDate(new Date())}` : "원본 읽기는 성공했고 현재 표시할 기록이 없습니다.");
    return;
  }
  setConnection("조회 완료", `화면 조회 ${formatDate(new Date())}`);
}

const COMMUNICATION_ACTION_FIELDS = {
  alimtalkCandidates: ["status", "sendStatus", "deliveryStatus", "resultStatus", "solapiStatus", "alimtalkStatus"],
  alimtalkSends: ["status", "sendStatus", "deliveryStatus", "resultStatus", "solapiStatus", "alimtalkStatus"],
  onsiteWelcomeRequests: ["status"],
  memberSignupContracts: ["status", "syncStatus", "studiomateSyncStatus", "studiomateProfileSyncStatus", "studiomateProfileSync.status", "driveArchive.status"],
  pricingInquiryAlimtalkRequests: ["status", "sendStatus"],
};

function communicationReadRequirements() {
  const titles = {
    alimtalkCandidates: "알림톡 대기·실패",
    alimtalkSends: "알림톡 발송 결과",
    onsiteWelcomeRequests: "기존 웰컴 후속 처리",
    memberSignupContracts: "가입서 후속 처리",
    pricingInquiryAlimtalkRequests: "수강료 안내",
  };
  return Object.keys(COMMUNICATION_ACTION_FIELDS).map((name) => ({ label: `actions:${name}`, title: titles[name], staleAfterHours: null }));
}

function communicationActionItems(name) {
  return state.communicationActions[name] ?? state[name] ?? [];
}

function homeActionReadsIncomplete() {
  return currentReadRequirements().some((item) => readUnavailable(item.label) || state.readTruncated[item.label]);
}

async function getCommunicationActions(db, runtime, name, maxItems = 300) {
  const failureStatuses = ["failed", "error", "critical", "blocked"];
  const label = `actions:${name}`;
  state.readTruncated[label] = false;
  const byId = new Map();
  // Status queries do not depend on the latest-history window or a composite index.
  const conditions = COMMUNICATION_ACTION_FIELDS[name].map((field) => runtime.where(field, "in",
    name === "alimtalkCandidates" && field === "status"
      ? [...failureStatuses, "queued", "pending", "review", "reviewed", "processing", "template_pending"]
      : failureStatuses,
  ));
  if (["onsiteWelcomeRequests", "memberSignupContracts"].includes(name)) conditions.push(runtime.where("lastError", ">", ""));
  if (name === "memberSignupContracts") conditions.push(runtime.where("driveArchive.lastError", ">", ""));
  for (const condition of conditions) {
    const snapshot = await runtime.getDocs(runtime.query(runtime.collection(db, name), condition, runtime.limit(maxItems + 1)));
    if (snapshot.metadata?.fromCache) throw new Error("서버에서 최신 업무 상태를 확인하지 못했습니다.");
    if (snapshot.docs.length > maxItems) state.readTruncated[label] = true;
    for (const item of snapshot.docs.slice(0, maxItems)) byId.set(item.id, { ...item.data(), id: item.id });
  }
  return studioItems([...byId.values()]);
}

function coreHref(path = "") {
  const home = document.querySelector('.nav [data-section="home"]')?.getAttribute("href") || "./";
  return `${home.replace(/\/?$/, "/")}${path.replace(/^\.\//, "")}`;
}

function commandSearchText(item) {
  return [item.title, item.detail, item.keywords, item.phone, item.memberName, item.name, item.id]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function commandPaletteEntries() {
  const memberEntries = state.members.map((member) => {
    const memberId = member.memberId || member.id || "";
    const name = member.name || member.memberName || memberId || "회원";
    const phone = normalizePhone(member.phone || member.memberPhone || "");
    const ticketCount = toNumber(member.activeTicketCount || member.currentTicketsSummary?.activeCount);
    return {
      title: `${name} 회원`,
      detail: `${phone ? formatPhoneNumber(phone) : "전화번호 없음"} · 활성 수강권 ${ticketCount.toLocaleString("ko-KR")}개`,
      href: memberId ? `./members/detail/?id=${encodeURIComponent(memberId)}` : "./members/",
      keywords: "member 회원 상세 수강권 방문",
      phone,
      memberName: name,
      id: memberId,
    };
  });
  return [...COMMAND_ITEMS, ...memberEntries].map((item) => ({
    ...item,
    href: /^https?:/.test(item.href) ? item.href : coreHref(item.href),
  }));
}

function hasCommandMenuMatch(term) {
  const normalized = String(term || "").trim().toLowerCase();
  if (!normalized) return true;
  if (COMMAND_ITEMS.some((item) => commandSearchText(item).includes(normalized))) return true;
  return Object.values(NAV_LABELS).some((label) => String(label).toLowerCase().includes(normalized));
}

async function ensureMemberDirectory() {
  if (state.memberDirectoryLoadStatus === "success") return true;
  if (state.memberDirectoryLoadStatus === "loading" && state.memberDirectoryLoadPromise) {
    return state.memberDirectoryLoadPromise;
  }
  state.memberDirectoryLoadStatus = "loading";
  state.memberDirectoryLoadPromise = (async () => {
    try {
      const runtime = await initFirebase();
      const { db } = runtime;
      const [members, memberProfiles] = await Promise.all([
        safeRead("member360Cards", () => getCollectionBy(db, runtime, "member360Cards", "totalRevenue", 2000), []),
        safeRead("memberProfiles", () => getCollectionBy(db, runtime, "memberProfiles", "updatedAt", 2000), []),
      ]);
      if (readUnavailable("member360Cards") || readUnavailable("memberProfiles")) {
        state.memberDirectoryLoadStatus = "failed";
        return false;
      }
      state.memberCards = studioItems(members);
      state.memberProfiles = studioItems(memberProfiles);
      state.members = mergeMemberCardsWithProfiles(state.memberCards, state.memberProfiles);
      state.memberDirectoryLoadStatus = "success";
      renderRenewalPipeline();
      renderHomeDecisions();
      return true;
    } catch (error) {
      state.memberDirectoryLoadStatus = "failed";
      console.warn("ARCHIVE CORE member directory load skipped", error);
      return false;
    } finally {
      state.memberDirectoryLoadPromise = null;
    }
  })();
  return state.memberDirectoryLoadPromise;
}

function renderCommandPaletteResults() {
  const list = qs("commandPaletteResults");
  const input = qs("commandPaletteInput");
  if (!list) return;
  const term = String(input?.value || "").trim().toLowerCase();
  if (state.memberDirectoryLoadStatus === "loading" && term.length >= COMMAND_MEMBER_SEARCH_MIN_LENGTH) {
    list.innerHTML = `<div class="command-palette-empty">회원 디렉터리를 불러오는 중입니다.</div>`;
    return;
  }
  const entries = commandPaletteEntries()
    .filter((item) => !term || commandSearchText(item).includes(term))
    .slice(0, 9);
  if (!entries.length) {
    list.innerHTML =
      state.memberDirectoryLoadStatus === "failed" && term.length >= COMMAND_MEMBER_SEARCH_MIN_LENGTH
        ? `<div class="command-palette-empty">회원 목록을 불러오지 못했습니다. Members 화면에서 다시 검색하세요.</div>`
        : `<div class="command-palette-empty">검색 결과가 없습니다. 회원명, 전화번호 끝자리, 메뉴명을 다시 입력하세요.</div>`;
    return;
  }
  list.innerHTML = entries
    .map(
      (item) => `
        <a href="${escapeHtml(item.href)}"${item.external ? ' target="_blank" rel="noopener noreferrer"' : ""}>
          <strong>${escapeHtml(item.title)}</strong>
          <span>${escapeHtml(item.detail)}</span>
        </a>
      `,
    )
    .join("");
}

function openCommandPalette() {
  ensureCommandPalette();
  const palette = qs("commandPalette");
  const input = qs("commandPaletteInput");
  if (!palette || !input) return;
  palette.hidden = false;
  palette.classList.add("open");
  renderCommandPaletteResults();
  window.setTimeout(() => {
    input.focus();
    input.select();
  }, 20);
}

function handleCommandPaletteInput() {
  const term = String(qs("commandPaletteInput")?.value || "").trim();
  if (
    term.length < COMMAND_MEMBER_SEARCH_MIN_LENGTH ||
    hasCommandMenuMatch(term) ||
    state.memberDirectoryLoadStatus !== "idle"
  ) {
    renderCommandPaletteResults();
    return;
  }
  const loadPromise = ensureMemberDirectory();
  renderCommandPaletteResults();
  void loadPromise.then(() => renderCommandPaletteResults());
}

function closeCommandPalette() {
  const palette = qs("commandPalette");
  if (!palette) return;
  palette.classList.remove("open");
  palette.hidden = true;
  qs("commandPaletteOpen")?.focus();
}

function ensureCommandPalette() {
  if (qs("commandPalette")) return;
  const dialog = document.createElement("div");
  dialog.id = "commandPalette";
  dialog.className = "command-palette";
  dialog.hidden = true;
  dialog.innerHTML = `<div class="command-palette-card" role="dialog" aria-modal="true" aria-label="회원 또는 업무 검색"><button type="button" class="secondary-action command-palette-close" data-command-close aria-label="검색 닫기" title="검색 닫기">${uiIcon("x")}</button><label class="command-palette-search"><span>회원 또는 업무 검색</span><input id="commandPaletteInput" type="search" autocomplete="off" /></label><div id="commandPaletteResults" class="command-palette-results"></div></div>`;
  document.body.appendChild(dialog);
  qs("commandPaletteInput").addEventListener("input", handleCommandPaletteInput);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target.closest("a, [data-command-close]")) closeCommandPalette();
  });
}

function setRuleSectionOpen(section, open) {
  if (!section) return;
  section.classList.toggle("is-collapsed", !open);
  const button = section.querySelector(":scope > .panel-header .reference-toggle");
  if (!button) return;
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? "접기" : "보기";
}

function enhanceRuleSections() {
  document.querySelectorAll(".rule-section").forEach((section) => {
    const header = section.querySelector(":scope > .panel-header");
    if (!header || header.querySelector(".reference-toggle")) return;
    const button = document.createElement("button");
    button.className = "reference-toggle";
    button.type = "button";
    button.addEventListener("click", () => setRuleSectionOpen(section, section.classList.contains("is-collapsed")));
    header.appendChild(button);
    setRuleSectionOpen(section, window.location.hash === `#${section.id}`);
  });
}

function revealHashTarget() {
  const id = window.location.hash.replace(/^#/, "");
  if (qs("renewalPipeline") && !document.querySelector("[data-core-navigation-frame]:not([hidden])")) activateNav();
  if (id === "renewalPipeline") return;
  if (!id) return;
  const target = document.getElementById(id);
  if (target?.classList?.contains("rule-section")) setRuleSectionOpen(target, true);
  const details = target?.matches?.("details") ? target : target?.closest?.("details");
  if (details) details.open = true;
}

const NAV_ICONS = {
  home: "house",
  members: "users",
  lessons: "calendar-days",
  "studiomate-member-registration": "user-plus",
  "instructor-lessons": "clipboard-check",
  private: "file-text",
  sequence: "notebook-pen",
  "recommended-meals": "utensils",
  signatures: "receipt-text",
  refunds: "receipt-text",
  staff: "user-round",
  messages: "messages-square",
  inquiries: "messages-square",
  content: "file-text",
  automation: "activity",
  business: "chart-no-axes-combined",
  imports: "download",
  rules: "book-open",
  settings: "settings-2",
  climate: "air-vent",
  cleaning: "clipboard-check",
};

function navIcon(section) {
  return uiIcon(NAV_ICONS[section] || NAV_ICONS.home, "nav-icon");
}

const NAV_LABELS = {
  home: "홈",
  sequence: "시퀀스 노트",
  members: "회원 찾기",
  lessons: "수업",
  "studiomate-member-registration": "회원등록",
  "instructor-lessons": "강사레슨",
  private: "프라이빗",
  "recommended-meals": "추천식단",
  refunds: "환불",
  staff: "강사",
  messages: "알림톡",
  inquiries: "회원 문의",
  content: "콘텐츠",
  automation: "자동화",
  business: "경영",
  imports: "원본",
  rules: "운영규칙",
  settings: "설정",
  climate: "에어컨",
  cleaning: "청소 체크리스트",
};

const CORE_NAV_GROUPS = [
  ["members", "회원", "members", [
    ["members", "members/"], ["studiomate-member-registration", "member-registration/"],
    ["inquiries", "inquiries/"], ["refunds", "refunds/"],
    ...(window.ARCHIVE_SIGN_ENABLED === true ? [["signatures", "signatures/", "전자서명"]] : []),
    ["renewal", "#renewalPipeline", "재등록"],
  ]],
  ["lessons", "수업·레슨", "instructor-lessons", [
    ["private", "private/"], ["sequence", "sequence/"], ["instructor-lessons", "instructor-lessons/"],
  ]],
  ["center", "센터관리", "cleaning", [
    ["cleaning", "center-management/"], ["climate", "climate/"],
  ]],
  ["operations", "운영관리", "settings", [
    ["automation", "automation/", "시스템 상태"], ["imports", "imports/", "가져온 원본"],
    ["messages", "messages/"], ["business", "business/"], ["staff", "staff/", "강사 관리"],
    ["rules", "rules/"], ["settings", "settings/"], ["recommended-meals", "recommended-meals/"],
  ]],
];

function buildCoreNavigation(nav) {
  const home = nav.querySelector('[data-section="home"]');
  const base = new URL(home?.getAttribute("href") || "./", location.href);
  const linkFor = (section, path, label = NAV_LABELS[section]) => {
    const link = document.createElement("a");
    link.href = new URL(path, base).href;
    if (section === "signatures") link.target = "_top";
    link.dataset.section = section;
    link.dataset.enhanced = "true";
    link.innerHTML = `${navIcon(section)}<span class="nav-label"><span>${escapeHtml(label)}</span></span>`;
    return link;
  };
  nav.classList.add("core-grouped-nav");
  nav.setAttribute("aria-label", "운영 메뉴");
  nav.replaceChildren(linkFor("home", "./"), ...CORE_NAV_GROUPS.map(([key, label, icon, children]) => {
    const detail = document.createElement("details");
    detail.className = "core-nav-group";
    detail.dataset.coreNavGroup = key;
    const summary = document.createElement("summary");
    summary.innerHTML = `${navIcon(icon)}<span>${escapeHtml(label)}</span>${uiIcon("chevron-down", "core-nav-chevron")}`;
    const links = document.createElement("div");
    links.className = "core-nav-children";
    links.append(...children.map(args => linkFor(...args)));
    detail.append(summary, links);
    return detail;
  }));
  const center = CORE_NAV_GROUPS[2][3];
  const active = center.find(([, path]) => sameCorePath(new URL(path, base).pathname, location.pathname));
  if (active) {
    const subnav = document.createElement("nav");
    subnav.className = "core-center-nav";
    subnav.dataset.coreCenterNav = "";
    subnav.setAttribute("aria-label", "센터관리 업무");
    for (const args of center) {
      const link = linkFor(...args);
      if (args[0] === active[0]) link.setAttribute("aria-current", "page");
      subnav.append(link);
    }
    document.querySelector(".shell > .main")?.prepend(subnav);
  }
}

function enhanceNav() {
  const nav = document.querySelector(".nav");
  if (!nav) return;
  const sidebar = nav.closest(".sidebar");
  const brandMark = sidebar?.querySelector(".brand-mark");
  if (brandMark) brandMark.innerHTML = `<img src="${CORE_BRAND_IMAGE_URL}" width="36" height="36" alt="" />`;
  if (sidebar && !sidebar.querySelector(".mobile-nav-toggle")) {
    nav.id = "coreNavigation";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "mobile-nav-toggle";
    toggle.setAttribute("aria-controls", nav.id);
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "메뉴");
    toggle.setAttribute("title", "메뉴");
    toggle.innerHTML = uiIcon("menu");
    toggle.addEventListener("click", () => toggle.setAttribute("aria-expanded", String(sidebar.classList.toggle("is-open"))));
    sidebar.prepend(toggle);
  }
  if (!qs("commandPaletteOpen")) {
    const search = document.createElement("button");
    search.id = "commandPaletteOpen";
    search.className = "command-search-button";
    search.type = "button";
    search.textContent = "회원 또는 업무 검색";
    search.setAttribute("aria-haspopup", "dialog");
    document.querySelector(".top-actions")?.prepend(search);
  }
  const searchButton = qs("commandPaletteOpen");
  if (searchButton) {
    searchButton.setAttribute("aria-label", "회원 또는 업무 검색");
    searchButton.innerHTML = `${uiIcon("search")}<span>회원·업무 검색</span>`;
  }
  const refreshButton = qs("refreshButton");
  if (refreshButton) {
    refreshButton.setAttribute("aria-label", "새로고침");
    refreshButton.setAttribute("title", "새로고침");
    refreshButton.innerHTML = uiIcon("refresh-cw");
  }
  const quickActionIcons = {
    "#pricingInquiry": "receipt-text",
    "./member-registration/": "user-plus",
    "#parkingTools": "square-parking",
    "./instructor-lessons/": "clipboard-check",
  };
  document.querySelectorAll(".quick-action").forEach((link) => {
    const icon = quickActionIcons[link.getAttribute("href")];
    if (!icon || link.querySelector(".ui-icon")) return;
    link.insertAdjacentHTML("afterbegin", uiIcon(icon));
  });
  buildCoreNavigation(nav);
}

function activateNav() {
  updateCoreNavigationSelection(document, new URL(location.href));
}

async function initFirebase() {
  if (state.firebaseRuntime) return state.firebaseRuntime;
  const shared = sharedNavigationRuntime();
  if (shared) {
    state.firebaseRuntime = shared;
    return shared;
  }
  const config = window.KANGSAIN_FIREBASE_CONFIG;
  if (!config?.apiKey) throw new Error("Firebase 설정을 찾을 수 없습니다.");

  const [{ initializeApp, getApps }, firestore, auth, functions] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_APP_VERSION}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_APP_VERSION}/firebase-firestore.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_APP_VERSION}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_APP_VERSION}/firebase-functions.js`),
  ]);

  const app = getApps().length ? getApps()[0] : initializeApp(config);
  state.firebaseRuntime = {
    app,
    db: firestore.getFirestore(app),
    authClient: auth.getAuth(app),
    functionsClient: functions.getFunctions(app, config.functionsRegion || "asia-northeast3"),
    httpsCallable: functions.httpsCallable,
    auth,
    ...firestore,
    where: createRealmSafeWhere(firestore.where),
  };
  return state.firebaseRuntime;
}

function ensureLoginGate() {
  if (qs("coreLoginGate")) return;
  const gate = document.createElement("div");
  gate.className = "login-gate";
  gate.id = "coreLoginGate";
  gate.innerHTML = `
    <form class="login-card" id="coreLoginForm">
      <div class="login-brand"><img src="${CORE_BRAND_IMAGE_URL}" width="48" height="48" alt="ARCHIVE PILATES" /><h2>ARCHIVE CORE</h2></div>
      <label>
        <span>휴대폰번호</span>
        <input id="coreLoginPhone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="01000000000" />
      </label>
      <label>
        <span>비밀번호</span>
        <input id="coreLoginPassword" type="password" autocomplete="current-password" placeholder="비밀번호" />
      </label>
      <button type="submit">로그인</button>
      <div class="login-error" id="coreLoginError"></div>
    </form>
  `;
  document.body.appendChild(gate);
  qs("coreLoginForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const phone = qs("coreLoginPhone")?.value.replace(/\D/g, "") || "";
    const password = qs("coreLoginPassword")?.value.trim() || "";
    if (!phone || !password) {
      setText("coreLoginError", "휴대폰번호와 비밀번호를 입력하세요.");
      return;
    }
    setText("coreLoginError", "");
    try {
      const runtime = await initFirebase();
      await runtime.auth.signInWithEmailAndPassword(runtime.authClient, `p${phone}@archivepilates.com`, password);
      gate.classList.remove("on");
      await refresh();
    } catch (error) {
      setText("coreLoginError", loginErrorMessage(error));
    }
  });
}

function loginErrorMessage(error) {
  const code = String(error?.code || "");
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    return "로그인 정보를 확인하세요.";
  }
  if (code.includes("too-many-requests")) return "요청이 많습니다. 잠시 후 다시 시도하세요.";
  if (code.includes("unauthorized-domain")) return "Firebase Auth 허용 도메인 확인이 필요합니다.";
  return error?.message || "로그인에 실패했습니다.";
}

function showLoginGate(message = "") {
  ensureLoginGate();
  const gate = qs("coreLoginGate");
  if (!gate) return;
  setText("coreLoginError", message);
  gate.classList.add("on");
}

function hideLoginGate() {
  const gate = qs("coreLoginGate");
  if (gate) gate.classList.remove("on");
}

async function waitForAuth(runtime) {
  if (runtime.authClient.currentUser) return runtime.authClient.currentUser;
  if (!state.authReady) {
    state.authReady = new Promise((resolve) => {
      const unsubscribe = runtime.auth.onAuthStateChanged(runtime.authClient, (user) => {
        unsubscribe();
        state.authReady = null;
        resolve(user || null);
      });
    });
  }
  return state.authReady;
}

async function safeRead(label, operation, fallback) {
  try {
    const value = await operation();
    const count = readValueCount(value);
    setReadState(label, count ? "success" : "empty", {
      count,
      sourceUpdatedAtMs: latestReadSourceMs(value),
    });
    return value;
  } catch (error) {
    state.readWarnings.push({ label, message: error?.message || String(error) });
    setReadState(label, isPermissionDenied(error) ? "permission-denied" : "unavailable", {
      message: error?.message || String(error),
    });
    console.warn(`ARCHIVE CORE read skipped: ${label}`, error);
    return fallback;
  }
}

function isPermissionDenied(error) {
  const text = `${error?.code || ""} ${error?.message || ""}`.toLowerCase();
  return text.includes("permission-denied") || text.includes("missing or insufficient permission");
}

async function getRecentCollection(db, firestore, collectionName, maxItems = 8) {
  return getRecentCollectionBy(db, firestore, collectionName, "updatedAt", maxItems);
}

async function getRecentCollectionBy(db, firestore, collectionName, orderField = "updatedAt", maxItems = 8) {
  try {
    const queryRef = firestore.query(
      firestore.collection(db, collectionName),
      firestore.orderBy(orderField, "desc"),
      firestore.limit(maxItems),
    );
    const snapshot = await firestore.getDocs(queryRef);
    return snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }));
  } catch (error) {
    if (String(error?.code || error?.message || "").includes("permission")) throw error;
    const snapshot = await firestore.getDocs(
      firestore.query(firestore.collection(db, collectionName), firestore.limit(maxItems)),
    );
    return snapshot.docs
      .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))
      .sort((a, b) => String(b[orderField] || "").localeCompare(String(a[orderField] || "")))
      .slice(0, maxItems);
  }
}

async function getCurrentPrivateLessonSessions(db, firestore, maxItems = 500) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 7);
  const end = new Date();
  end.setHours(24, 0, 0, 0);
  try {
    const snapshot = await firestore.getDocs(
      firestore.query(
        firestore.collection(db, "privateLessonSessions"),
        firestore.where("lessonStartAt", ">=", start),
        firestore.where("lessonStartAt", "<", end),
        firestore.orderBy("lessonStartAt", "asc"),
        firestore.limit(maxItems),
      ),
    );
    return snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }));
  } catch (error) {
    if (String(error?.code || error?.message || "").includes("permission")) throw error;
    const snapshot = await firestore.getDocs(firestore.collection(db, "privateLessonSessions"));
    return snapshot.docs
      .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))
      .filter((session) => {
        const ms = timestampMs(session.lessonStartAt || session.lessonDate);
        return ms >= start.getTime() && ms < end.getTime();
      })
      .sort((a, b) => timestampMs(a.lessonStartAt || a.lessonDate) - timestampMs(b.lessonStartAt || b.lessonDate))
      .slice(0, maxItems);
  }
}

async function getCollectionBy(db, firestore, collectionName, orderField = "updatedAt", maxItems = 1000) {
  try {
    const snapshot = await firestore.getDocs(
      firestore.query(
        firestore.collection(db, collectionName),
        firestore.orderBy(orderField, "desc"),
        firestore.limit(maxItems),
      ),
    );
    return snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }));
  } catch (error) {
    if (String(error?.code || error?.message || "").includes("permission")) throw error;
    const snapshot = await firestore.getDocs(
      firestore.query(firestore.collection(db, collectionName), firestore.limit(maxItems)),
    );
    return snapshot.docs
      .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))
      .sort((a, b) => String(b[orderField] || "").localeCompare(String(a[orderField] || "")))
      .slice(0, maxItems);
  }
}

// Only a direct memberProfiles document can establish the StudioMate destination.
// Neither a mirror nor a resolved hint on an Excel alias is sufficient.
function memberCareProfile(snapshot) {
  const data = snapshot.data();
  const id = snapshot.id;
  const matchesId = value => value === id || (Number.isSafeInteger(value) && String(value) === id);
  const verified = !snapshot.metadata?.fromCache && !snapshot.metadata?.hasPendingWrites &&
    typeof id === "string" && /^[1-9]\d{0,63}$/.test(id) && String(data.studioId) === STUDIO_ID &&
    matchesId(data.memberId) && (data.id == null || matchesId(data.id)) &&
    [data.studiomateMemberId, data.studioMateMemberId].every(value => value == null || matchesId(value)) &&
    !data.mergedInto && !data.mergedIntoMemberId && !data.supersededByMemberId && !data.canonicalMemberId &&
    !["merged", "superseded"].includes(data.status) && data.externalActionEligible !== false &&
    !data.isTest && !data.testMode && !data.syntheticTest && !data.synthetic && !data.isSynthetic && !data.isFallback &&
    !/excel|fallback|synthetic|test/i.test([data.source, data.sourceType, data.memberIdSource].join(" "));
  return { id, ...data, careMemberId: verified ? id : "" };
}

async function getCollectionDocumentsByIds(db, firestore, collectionName, documentIds, maxItems = 1000) {
  const ids = [...new Set((documentIds || []).map((value) => String(value || "").trim()).filter(Boolean))].slice(
    0,
    maxItems,
  );
  if (!ids.length) return [];
  const batches = [];
  for (let index = 0; index < ids.length; index += 30) batches.push(ids.slice(index, index + 30));
  const snapshots = await Promise.all(
    batches.map((batch) =>
      firestore.getDocs(
        firestore.query(
          firestore.collection(db, collectionName),
          firestore.where(firestore.documentId(), "in", batch),
        ),
      ),
    ),
  );
  return snapshots.flatMap((snapshot) => {
    if (snapshot.metadata?.fromCache) throw new Error("서버에서 최신 회원 수강권을 확인하지 못했습니다.");
    return snapshot.docs.map(docSnapshot => collectionName === "memberProfiles"
      ? memberCareProfile(docSnapshot)
      : { id: docSnapshot.id, ...docSnapshot.data() });
  });
}

async function getOptionalCollectionBy(db, firestore, collectionName, orderField = "updatedAt", maxItems = 1000) {
  try {
    return await getCollectionBy(db, firestore, collectionName, orderField, maxItems);
  } catch (error) {
    if (isPermissionDenied(error)) {
      console.warn(`ARCHIVE CORE optional collection skipped: ${collectionName}`, error);
      throw error;
    }
    throw error;
  }
}

async function getStudioCollectionBy(db, firestore, collectionName, orderField = "updatedAt", maxItems = 1000) {
  const snapshot = await firestore.getDocs(
    firestore.query(
      firestore.collection(db, collectionName),
      firestore.where("studioId", "==", STUDIO_ID),
      firestore.limit(maxItems),
    ),
  );
  return snapshot.docs
    .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))
    .sort((a, b) => String(b[orderField] || "").localeCompare(String(a[orderField] || "")));
}

async function getRecentStudioCollectionBy(db, firestore, collectionName, orderField = "updatedAt", maxItems = 1000) {
  const collectionRef = firestore.collection(db, collectionName);
  try {
    const snapshot = await firestore.getDocs(
      firestore.query(
        collectionRef,
        firestore.where("studioId", "==", STUDIO_ID),
        firestore.orderBy(orderField, "desc"),
        firestore.limit(maxItems),
      ),
    );
    return snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }));
  } catch (error) {
    if (isPermissionDenied(error)) throw error;
    const snapshot = await firestore.getDocs(
      firestore.query(
        collectionRef,
        firestore.where("studioId", "==", STUDIO_ID),
        firestore.limit(maxItems),
      ),
    );
    return snapshot.docs
      .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))
      .sort((a, b) => timestampMs(b[orderField]) - timestampMs(a[orderField]));
  }
}

async function getBookingsForLessonWindow(db, firestore) {
  const rangeStart = startOfLocalDay(new Date());
  rangeStart.setDate(rangeStart.getDate() - 1);
  const rangeEnd = startOfLocalDay(new Date());
  rangeEnd.setDate(rangeEnd.getDate() + 8);
  const snapshot = await firestore.getDocs(
    firestore.query(
      firestore.collection(db, "bookings"),
      firestore.where("lectureDate", ">=", dateKey(rangeStart)),
      firestore.where("lectureDate", "<=", dateKey(rangeEnd)),
      firestore.limit(2000),
    ),
  );
  return snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }));
}

function studioItems(items) {
  return items.filter((item) => String(item.studioId || STUDIO_ID) === STUDIO_ID);
}

function memberDetailId() {
  const params = new URLSearchParams(window.location.search);
  return (params.get("id") || params.get("memberId") || "").trim();
}

async function getLimitedSubcollection(db, firestore, memberId, subcollection, maxItems = 12) {
  const snapshot = await firestore.getDocs(
    firestore.query(firestore.collection(db, "members", memberId, subcollection), firestore.limit(maxItems)),
  );
  return snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }));
}

async function loadMemberDetail(runtime, memberId) {
  if (!memberId) return { missingId: true };
  const { db, doc, getDoc } = runtime;
  const [profileSnapshot, memberSnapshot, cardSnapshot, summarySnapshot, tickets, purchases, bookings, memos, alimtalkLogs, tags] =
    await Promise.all([
      getDoc(doc(db, "memberProfiles", memberId)),
      getDoc(doc(db, "members", memberId)),
      getDoc(doc(db, "member360Cards", memberId)),
      getDoc(doc(db, "members", memberId, "summary", "current")),
      getLimitedSubcollection(db, runtime, memberId, "tickets", 12),
      getLimitedSubcollection(db, runtime, memberId, "purchases", 12),
      getLimitedSubcollection(db, runtime, memberId, "bookings", 12),
      getLimitedSubcollection(db, runtime, memberId, "memos", 8),
      getLimitedSubcollection(db, runtime, memberId, "alimtalkLogs", 8),
      getLimitedSubcollection(db, runtime, memberId, "tags", 20),
    ]);
  return {
    id: memberId,
    missing: !profileSnapshot.exists() && !memberSnapshot.exists() && !cardSnapshot.exists(),
    profile: profileSnapshot.exists() ? memberCareProfile(profileSnapshot) : null,
    member: memberSnapshot.exists() ? { id: memberSnapshot.id, ...memberSnapshot.data() } : null,
    card: cardSnapshot.exists() ? { id: cardSnapshot.id, ...cardSnapshot.data() } : null,
    summary: summarySnapshot.exists() ? summarySnapshot.data() : null,
    tickets,
    purchases,
    bookings,
    memos,
    alimtalkLogs,
    tags,
  };
}

function renderLane(lane) {
  setText("laneStatus", statusLabel(lane?.status || "active"));
  setText(
    "laneUpdated",
    lane?.updatedAt ? `${formatDate(lane.updatedAt)} 업데이트` : "workLanes/archive-core-transition",
  );
}

function renderAutomation(items) {
  const failedItems = items.filter((item) =>
    ["failed", "error", "critical", "blocked"].includes(String(item.status || item.health || "").toLowerCase()),
  );
  const launchAgentItems = items.filter((item) => String(item.runner || item.source || "").toLowerCase().includes("launchagent"));
  const codexItems = items.filter((item) => String(item.runner || item.source || "").toLowerCase().includes("codex"));
  const knownAutomationItems = [...launchAgentItems, ...codexItems];
  const knownAutomationIds = new Set(knownAutomationItems.map((item) => item.id || item.automationId || item.title || item.name));
  const otherStatusItems = items.filter((item) => !knownAutomationIds.has(item.id || item.automationId || item.title || item.name));
  const activeCodexItems = codexItems.filter((item) => ["active", "healthy"].includes(String(item.status || "").toLowerCase()));
  const latestItem = [...items].sort((a, b) => {
    const left = new Date(a.updatedAt?.toDate?.() || a.updatedAt || a.lastRunAt || a.checkedAt || 0).getTime();
    const right = new Date(b.updatedAt?.toDate?.() || b.updatedAt || b.lastRunAt || b.checkedAt || 0).getTime();
    return right - left;
  })[0];
  const automationMode = qs("automationMode");
  if (automationMode) {
    automationMode.textContent = failedItems.length ? "확인 필요" : items.length ? "연결" : "기록 대기";
    automationMode.className = `pill ${failedItems.length ? "danger" : items.length ? "good" : "warn"}`;
  }
  setText("automationStatusCount", formatCount(knownAutomationItems.length || items.length));
  setText("automationFailedCount", formatCount(failedItems.length));
  setText("automationRecentRun", latestItem ? formatDate(latestItem.updatedAt || latestItem.lastRunAt || latestItem.checkedAt) : "기록 대기");
  setText("automationConnectedState", items.length ? "상태 기록 연결됨" : "기록 대기");
  setText(
    "automationRunnerCount",
    `LaunchAgent ${launchAgentItems.length} · Codex ${codexItems.length}${
      otherStatusItems.length ? ` · 기타 ${otherStatusItems.length}` : ""
    }`,
  );
  setText("automationCodexActiveCount", formatCount(activeCodexItems.length));
  setText(
    "automationNextAction",
    items.length
      ? activeCodexItems.length
        ? "Codex ACTIVE 자동화는 LaunchAgent와 중복 실행되지 않는지 먼저 확인합니다."
        : "안정적인 정기 실행은 Mac mini LaunchAgent 기준으로 관리합니다."
      : "Mac mini / Excel / 알림톡 작업이 automationStatus에 결과를 쓰도록 연결해야 합니다.",
  );

  const list = qs("automationList");
  if (!list) return;
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">최근 자동화 기록이 없습니다. 작업 결과 저장 연결이 다음 단계입니다.</div>`;
    return;
  }

  const orderedItems = [...knownAutomationItems, ...otherStatusItems];
  list.innerHTML = orderedItems
    .map((item) => {
      const name = item.title || item.name || item.id;
      const detail = item.summary || item.message || item.lastResult || item.description || "상세 기록 없음";
      const updated = formatDate(item.updatedAt || item.lastRunAt || item.checkedAt);
      const nextRun = item.nextRunAt || item.nextScheduledAt ? ` · 다음 ${formatDate(item.nextRunAt || item.nextScheduledAt)}` : "";
      const error = item.lastError || item.errorMessage ? ` · ${item.lastError || item.errorMessage}` : "";
      const runner = item.runner || item.source || item.kind || "runner 미기록";
      const schedule = item.schedule || item.rrule || "";
      const owner = item.ownerArea ? ` · ${item.ownerArea}` : "";
      return `
        <div class="status-row">
          <div>
            <strong>${escapeHtml(name)}</strong>
            <p>${escapeHtml(runner)}${escapeHtml(owner)}${schedule ? ` · ${escapeHtml(schedule)}` : ""}</p>
            <p>${escapeHtml(detail)} · ${escapeHtml(updated)}${escapeHtml(nextRun)}${escapeHtml(error)}</p>
          </div>
          ${pill(item.status || item.health)}
        </div>
      `;
    })
    .join("");

  const healthList = qs("automationHealthList");
  if (healthList) {
    const flows = [
      {
        title: "Mac mini LaunchAgent",
        source: launchAgentItems.find((item) => ["failed", "warning"].includes(String(item.status || "").toLowerCase())) || launchAgentItems[0],
        detail: "안정적인 정기 실행의 기본 주체입니다.",
      },
      {
        title: "Codex 자동화",
        source: activeCodexItems[0] || codexItems[0],
        detail: "기본은 테스트와 리뷰입니다. ACTIVE 항목은 중복 여부를 확인합니다.",
      },
      {
        title: "운영 상태 기록",
        source: items[0],
        detail: "새 자동화는 automationStatus에 상태를 써야 CORE 관제에 표시됩니다.",
      },
    ];
    healthList.innerHTML = flows
      .map((flow) => {
        const status = flow.source?.status || flow.source?.health || (flow.source ? "active" : "pending");
        const updated = flow.source ? formatDate(flow.source.updatedAt || flow.source.lastRunAt || flow.source.checkedAt) : "기록 대기";
        const lastResult = flow.source?.lastResult || flow.source?.summary || flow.source?.message || flow.detail;
        return `
          <div class="status-row">
            <div>
              <strong>${escapeHtml(flow.title)}</strong>
              <p>${escapeHtml(lastResult)} · ${escapeHtml(updated)}</p>
            </div>
            ${pill(status)}
          </div>
        `;
      })
      .join("");
  }
}

function renderImports(items) {
  setText("importCount", String(items.length));
  setText("sourceImportCount", formatCount(items.length));
  setText("importConnectionState", items.length ? "최근 원본 처리 기록 연결됨" : "원본 처리 기록 대기");
  const latest = items[0];
  setText("latestImportKind", latest ? sourceKindLabel(latest.sourceKind || latest.kind || latest.fileName || latest.id) : "원본 대기");
  setText(
    "latestImportNote",
    latest
      ? `${latest.sourceFileName || latest.sourceKind || latest.id} · ${formatDate(latest.updatedAt || latest.importedAt || latest.createdAt)}`
      : "최근 import 결과가 없습니다.",
  );
  const table = qs("importsTable");
  if (!table) return;
  if (!items.length) {
    table.innerHTML = `<tr><td colspan="4">최근 원본 처리 기록이 없습니다.</td></tr>`;
    return;
  }

  table.innerHTML = items
    .map((item) => {
      const source = item.sourceKind || item.kind || item.fileName || item.id;
      const rows = item.importedRows ?? item.rowCount ?? item.rows ?? "-";
      const updated = formatDate(item.updatedAt || item.importedAt || item.createdAt);
      return `
        <tr>
          <td><strong>${escapeHtml(sourceKindLabel(source))}</strong><br><span>${escapeHtml(item.sourceFileName || item.fileName || item.id)}</span></td>
          <td>${pill(item.status || item.importStatus)}</td>
          <td>${escapeHtml(rows)}</td>
          <td>${escapeHtml(updated)}</td>
        </tr>
      `;
    })
    .join("");
}

function sourceKindLabel(value) {
  const raw = String(value || "");
  if (raw.includes("member")) return "회원목록";
  if (raw.includes("reservation")) return "예약내역";
  if (raw.includes("deleted")) return "삭제 수업";
  if (raw.includes("sales")) return "매출 원본";
  return raw || "원본";
}

function renderQualityIssues(items) {
  const activeIssues = items.filter(isOperatorActionableQualityIssue);
  const resolvedIssues = items.filter((item) => isResolvedQualityIssue(item) || isExplicitlyHiddenFromOperator(item));
  const latestIssue = activeIssues[0];
  setText("qualityCount", String(activeIssues.length));
  setText("qualityOpenCount", formatCount(activeIssues.length));
  setText("qualityResolvedCount", formatCount(resolvedIssues.length));
  setText("latestQualityTitle", latestIssue ? latestIssue.title || latestIssue.issueType || "품질 이슈" : "열린 이슈 없음");
  setText(
    "latestQualityNote",
    latestIssue
      ? `${latestIssue.summary || "상세 기록 없음"} · ${qualityActionText(latestIssue)}`
      : "외부 실행 전 정지해야 할 열린 품질 이슈가 없습니다.",
  );

  const list = qs("qualityList");
  if (!list) return;
  if (!activeIssues.length) {
    list.innerHTML = `<div class="empty-state">열린 데이터 품질 이슈가 없습니다. import 검증 작업이 기록을 만들면 여기에서 확인합니다.</div>`;
    return;
  }

  list.innerHTML = activeIssues
    .map((item) => {
      const title = item.title || item.issueType || item.id;
      const detail = item.summary || item.description || item.memberName || "상세 기록 없음";
      const action = qualityActionText(item);
      const href = item.memberId ? memberDetailHref(item.memberId) : null;
      const tagName = href ? "a" : "div";
      const attrs = href ? ` class="status-row status-link" href="${escapeHtml(href)}"` : ` class="status-row"`;
      return `
        <${tagName}${attrs}>
          <div>
            <strong>${escapeHtml(title)}</strong>
            <p>${escapeHtml(detail)} · ${escapeHtml(action)} · ${escapeHtml((item.sourcePaths || []).map((path) => path.split("/").pop()).slice(0, 1).join(", "))}</p>
          </div>
          ${pill(item.severity || item.status)}
        </${tagName}>
      `;
    })
    .join("");
}

function qualityActionText(item) {
  const type = String(item.issueType || item.type || item.title || "").toLowerCase();
  if (type.includes("phone") || type.includes("전화")) return "전화번호 확인 전 외부 실행 보류";
  if (type.includes("duplicate") || type.includes("중복")) return "중복 기준 우선순위 확인";
  if (type.includes("name") || type.includes("동명이인")) return "이름 단독 매칭 금지, 전화번호/StudioMate ID 확인";
  if (type.includes("excel")) return "실제 StudioMate memberId 해소 후 사용";
  return "운영자가 매칭 상태 확인";
}

function hasOperatorActionFlag(item) {
  const flags = [
    item.operatorActionRequired,
    item.requiresOperatorAction,
    item.reviewRequired,
    item.operatorVisible,
    item.needsOperatorReview,
  ];
  return flags.some((value) => value === true || (typeof value === "number" && value > 0) || value === "true");
}

function isExplicitlyHiddenFromOperator(item) {
  return (
    item.operatorVisible === false ||
    item.operatorActionRequired === false ||
    item.requiresOperatorAction === false ||
    item.reviewRequired === false ||
    item.reviewRequired === 0 ||
    String(item.operatorAction || item.nextAction || "").includes("추가 조치 없음")
  );
}

function isResolvedQualityIssue(item) {
  return ["resolved", "closed", "done", "auto_resolved", "ignored"].includes(String(item.status || "").toLowerCase()) || Boolean(item.resolvedAt);
}

function isOperatorActionableQualityIssue(item) {
  if (isResolvedQualityIssue(item) || isExplicitlyHiddenFromOperator(item)) return false;
  if (hasOperatorActionFlag(item)) return true;
  const severity = String(item.severity || item.priority || "").toLowerCase();
  const status = String(item.status || "").toLowerCase();
  const text = [item.title, item.issueType, item.type, item.summary, item.description, item.operatorAction, item.nextAction]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const systemHandled = [
    "canonical key",
    "canonicalusagekey",
    "정규화",
    "중복",
    "duplicate",
    "excluded",
    "외부 실행 원천에서 제외",
    "외부 실행 보류",
    "자동 처리",
    "자동 정리",
    "누락 행",
    "이름/전화번호 누락",
    "전화번호가 없어",
  ].some((keyword) => text.includes(keyword));
  if (systemHandled) return false;
  if (["critical", "danger", "blocked"].includes(severity) || ["needs_action", "blocked"].includes(status)) {
    return true;
  }
  return false;
}

function activeQualityIssues() {
  return state.qualityIssues.filter(isOperatorActionableQualityIssue);
}

function normalizePhone(value) {
  return String(value || "").replace(/\D/g, "");
}

function normalizedMemberName(item) {
  return String(item.name || item.memberName || "").trim().replace(/\s+/g, "");
}

function memberMergeKey(item) {
  const phone = normalizePhone(item.phone || item.mobile || item.phoneNumber);
  const name = normalizedMemberName(item);
  if (name && phone.length >= 8) return `name-phone:${name}:${phone}`;
  const last4 = normalizePhone(item.phoneLast4).slice(-4);
  if (name && last4.length === 4) return `name-last4:${name}:${last4}`;
  return `id:${item.memberId || item.id}`;
}

function timestampMs(value) {
  if (!value) return 0;
  if (Array.isArray(value) && !value.length) return 0;
  if (typeof value?.toDate === "function") return value.toDate().getTime() || 0;
  if (Number.isFinite(Number(value?.seconds))) return Number(value.seconds) * 1000 + Math.floor(Number(value.nanoseconds || 0) / 1000000);
  if (Number.isFinite(Number(value?._seconds))) return Number(value._seconds) * 1000 + Math.floor(Number(value._nanoseconds || 0) / 1000000);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function dateKey(value) {
  const ms = timestampMs(value);
  if (!ms) return "";
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function todayStartMs(referenceDate = new Date()) {
  return startOfLocalDay(referenceDate).getTime();
}

function startOfLocalDay(value = new Date()) {
  const date = value instanceof Date ? new Date(value) : new Date(timestampMs(value));
  date.setHours(0, 0, 0, 0);
  return date;
}

function isWithinDays(value, startDate, days) {
  const ms = timestampMs(value);
  if (!ms) return false;
  const start = startOfLocalDay(startDate).getTime();
  const end = start + days * 24 * 60 * 60 * 1000;
  return ms >= start && ms < end;
}

function ticketLabel(ticket) {
  if (typeof ticket === "string") return ticket;
  return ticket?.name || ticket?.ticketName || ticket?.title || "";
}

function uniqueTickets(items) {
  const tickets = [];
  const seen = new Set();
  items
    .flatMap((item) => item.currentTicketsSummary || item.activeTicketNames || [])
    .forEach((ticket) => {
      const label = ticketLabel(ticket);
      if (!label || seen.has(label)) return;
      seen.add(label);
      tickets.push(ticket);
    });
  return tickets;
}

function memberStableId(item) {
  return String(item?.memberId || item?.id || "").trim();
}

function profileActiveTickets(profile) {
  return Array.isArray(profile?.activeTickets) ? profile.activeTickets.filter(isCurrentProfileTicket) : [];
}

function hasProfileActiveTicketsField(profile) {
  return Boolean(profile && Array.isArray(profile.activeTickets));
}

function isCurrentProfileTicket(ticket) {
  const expiresMs = ticketExpiresMs(ticket);
  if (expiresMs && expiresMs + 24 * 60 * 60 * 1000 < Date.now()) return false;
  return true;
}

function currentTicketSummaryFromProfile(profile, fallback = []) {
  const activeTickets = profileActiveTickets(profile);
  if (hasProfileActiveTicketsField(profile)) return activeTickets;
  return fallback || [];
}

function mergeMemberCardsWithProfiles(cards = [], profiles = []) {
  const cardsById = new Map();
  for (const card of cards) {
    const id = memberStableId(card);
    if (id) cardsById.set(id, card);
  }
  const mergedById = new Map();
  for (const card of cards) {
    const id = memberStableId(card);
    if (id) mergedById.set(id, { ...card, dataSources: { ...(card.dataSources || {}), card: "member360Cards" } });
  }
  for (const profile of profiles) {
    const id = memberStableId(profile);
    if (!id) continue;
    const card = cardsById.get(id) || {};
    const activeTickets = profileActiveTickets(profile);
    const profileVisitAt = profile.emergencyLastAttendance || profile.lastAttendanceAt || profile.recentVisitAt;
    const cardVisitAt = card.recentVisitAt || card.lastAttendanceAt;
    const recentVisitAt = timestampMs(profileVisitAt) >= timestampMs(cardVisitAt) ? profileVisitAt || cardVisitAt : cardVisitAt;
    mergedById.set(id, {
      ...card,
      ...profile,
      id,
      memberId: profile.memberId || card.memberId || id,
      totalRevenue: toNumber(card.totalRevenue),
      purchaseCount: toNumber(card.purchaseCount),
      bookingCount: toNumber(card.bookingCount),
      attendedCount: toNumber(card.attendedCount),
      absentCount: toNumber(card.absentCount),
      recentPurchases: card.recentPurchases || [],
      recentBookings: card.recentBookings || [],
      recentMemos: card.recentMemos || [],
      signals: card.signals || [],
      recentVisitAt,
      currentTicketsSummary: currentTicketSummaryFromProfile(profile, card.currentTicketsSummary || []),
      activeTicketCount: hasProfileActiveTicketsField(profile) ? activeTickets.length : toNumber(card.activeTicketCount),
      sourceProfileUpdatedAt: profile.updatedAt || profile.syncedAt || card.sourceProfileUpdatedAt || null,
      cardRebuiltAt: card.rebuiltAt || null,
      dataSources: {
        ...(card.dataSources || {}),
        card: card.id ? "member360Cards" : "",
        profile: "memberProfiles",
      },
    });
  }
  return [...mergedById.values()];
}

const RENEWAL_EXCLUDED_TICKET_KEYWORDS = ["강사레슨", "강사용", "직원", "상담", "체험", "락커", "양말", "토삭스", "상품권", "쿠폰"];

function ticketNameText(ticket) {
  return String(ticketLabel(ticket) || "").trim();
}

function ticketClassText(ticket) {
  return String(ticket?.classType || ticket?.ticketClassType || ticket?.lessonType || ticket?.ticketType || "").trim();
}

function renewalTicketKind(ticket) {
  const text = `${ticketClassText(ticket)} ${ticketNameText(ticket)}`.toLowerCase();
  if (/프라이빗|개인|1:1|private|semi|세미|duet|듀엣/.test(text)) return "private";
  if (/그룹|group|소그룹/.test(text)) return "group";
  return "lesson";
}

function isRenewalManagedTicket(ticket) {
  const name = ticketNameText(ticket);
  if (!name) return false;
  return !RENEWAL_EXCLUDED_TICKET_KEYWORDS.some((keyword) => name.includes(keyword));
}

function ticketRemainingCount(ticket) {
  const value = ticket?.remainingCount ?? ticket?.remaining ?? ticket?.remainCount;
  if (value === null || value === undefined || value === "") return Number.NaN;
  return Number(value);
}

function ticketMaxCount(ticket) {
  const value = ticket?.maxCount ?? ticket?.totalCount ?? ticket?.usableCount;
  if (value === null || value === undefined || value === "") return Number.NaN;
  return Number(value);
}

function ticketExpiresMs(ticket) {
  return timestampMs(ticket?.expiresAt || ticket?.expireAt || ticket?.endAt || ticket?.expiryDate);
}

function daysUntilDate(ms, referenceDate = new Date()) {
  if (!ms) return Number.POSITIVE_INFINITY;
  const start = todayStartMs(referenceDate);
  const target = startOfLocalDay(new Date(ms)).getTime();
  return Math.ceil((target - start) / (24 * 60 * 60 * 1000));
}

function renewalCountThreshold(kind) {
  return kind === "private" ? 3 : 5;
}

function isHealthyBackupTicket(ticket, referenceDate = new Date()) {
  if (!isRenewalManagedTicket(ticket)) return false;
  const kind = renewalTicketKind(ticket);
  const remaining = ticketRemainingCount(ticket);
  const days = daysUntilDate(ticketExpiresMs(ticket), referenceDate);
  if (!Number.isFinite(remaining) && !Number.isFinite(days)) return false;
  if (Number.isFinite(remaining) && remaining <= renewalCountThreshold(kind)) return false;
  if (Number.isFinite(days) && days <= 30) return false;
  return true;
}

function renewalSourceTicketIdentity(memberId, kind, ticket) {
  const userTicketId = String(ticket?.userTicketId || "").trim();
  if (userTicketId) return `user:${userTicketId}`;
  const availableFrom = timestampMs(ticket?.availableFrom || ticket?.startDate) || "";
  const paymentAt = timestampMs(ticket?.paymentAt || ticket?.paymentDate || ticket?.purchasedAt) || "";
  const maxCount = ticketMaxCount(ticket);
  return [
    `member:${memberId}`,
    `kind:${kind}`,
    `name:${ticketNameText(ticket).toLowerCase()}`,
    `from:${availableFrom}`,
    `paid:${paymentAt}`,
    `max:${Number.isFinite(maxCount) ? maxCount : ""}`,
  ].join("|");
}

function renewalCaseIsCurrent(item, member, referenceDate = new Date()) {
  const memberId = String(item.memberId || member?.memberId || member?.id || "");
  const kind = String(item.kind || "lesson");
  const tickets = (member?.currentTicketsSummary || [])
    .filter((ticket) => ticket && typeof ticket !== "string")
    .filter((ticket) => renewalTicketKind(ticket) === kind && isRenewalManagedTicket(ticket));
  const caseIdentity = String(item.ticketIdentity || "");
  const exactTicket = caseIdentity
    ? tickets.find((ticket) => renewalSourceTicketIdentity(memberId, kind, ticket) === caseIdentity)
    : null;
  const healthyAlternative = tickets.some(
    (ticket) =>
      renewalSourceTicketIdentity(memberId, kind, ticket) !== caseIdentity &&
      isHealthyBackupTicket(ticket, referenceDate),
  );
  if (healthyAlternative) return false;
  if (exactTicket && isHealthyBackupTicket(exactTicket, referenceDate)) return false;
  return true;
}

function hasSameKindBackupTicket(tickets, target, referenceDate = new Date()) {
  const targetKind = renewalTicketKind(target);
  return tickets.some((ticket) => {
    if (ticket === target) return false;
    if (renewalTicketKind(ticket) !== targetKind) return false;
    return isHealthyBackupTicket(ticket, referenceDate);
  });
}

function renewalTicketRisk(ticket, tickets, referenceDate = new Date()) {
  if (!isRenewalManagedTicket(ticket)) return null;
  const kind = renewalTicketKind(ticket);
  const remaining = ticketRemainingCount(ticket);
  const maxCount = ticketMaxCount(ticket);
  const days = daysUntilDate(ticketExpiresMs(ticket), referenceDate);
  const reasons = [];
  if (Number.isFinite(days) && days < 0) reasons.push("기간 만료");
  else if (Number.isFinite(days) && days <= 30) reasons.push(`만료 D-${days}`);
  if (Number.isFinite(remaining) && remaining <= renewalCountThreshold(kind)) reasons.push(`잔여 ${remaining}회`);
  if (!reasons.length) return null;
  if (hasSameKindBackupTicket(tickets, ticket, referenceDate)) return null;
  const urgent =
    (Number.isFinite(days) && days <= 7) ||
    (Number.isFinite(remaining) && remaining <= (kind === "private" ? 1 : 2));
  const warning =
    urgent ||
    (Number.isFinite(days) && days <= 14) ||
    (Number.isFinite(remaining) && remaining <= (kind === "private" ? 2 : 3));
  return {
    ticket,
    kind,
    days,
    remaining,
    maxCount,
    priority: urgent ? "urgent" : warning ? "warning" : "follow",
    reason: reasons.join(" · "),
  };
}

function renewalStatusValue(priority) {
  if (priority === "urgent") return "critical";
  if (priority === "warning" || priority === "waiting") return "warning";
  return "reviewing";
}

function renewalActionText(candidate) {
  if (candidate.priority === "waiting") return "최근 방문 이력 기준 복귀 연락";
  if (candidate.priority === "urgent") return "오늘 수업 전후 현장 상담";
  if (candidate.topRisk?.kind === "private") return "프라이빗 다음 블록 상담";
  return "그룹권 재등록/소진 플랜 상담";
}

function renewalCandidateRows(referenceDate = new Date()) {
  const syncedRows = renewalCaseRows(referenceDate);
  if (syncedRows) return syncedRows;
  const mergedMembers = mergeDuplicateMembers(state.members || []);
  const rows = [];
  for (const member of mergedMembers) {
    const memberId = member.memberId || member.id || "";
    const name = member.name || member.memberName || memberId || "회원";
    const tickets = (member.currentTicketsSummary || member.activeTicketNames || []).filter((ticket) => typeof ticket !== "string");
    const activeTicketCount = toNumber(member.activeTicketCount || tickets.length);
    const risks = tickets
      .map((ticket) => renewalTicketRisk(ticket, tickets, referenceDate))
      .filter(Boolean)
      .sort((a, b) => {
        const priorityRank = { urgent: 3, warning: 2, follow: 1 };
        return (
          (priorityRank[b.priority] || 0) - (priorityRank[a.priority] || 0) ||
          (Number.isFinite(a.days) ? a.days : 9999) - (Number.isFinite(b.days) ? b.days : 9999) ||
          (Number.isFinite(a.remaining) ? a.remaining : 9999) - (Number.isFinite(b.remaining) ? b.remaining : 9999)
        );
      });
    const recentVisitMs = timestampMs(member.recentVisitAt);
    const recentVisitDays = recentVisitMs ? Math.max(0, Math.floor((todayStartMs(referenceDate) - startOfLocalDay(new Date(recentVisitMs)).getTime()) / (24 * 60 * 60 * 1000))) : Number.POSITIVE_INFINITY;
    const recentlyVisited = recentVisitDays <= 45;
    if (!risks.length && !(activeTicketCount === 0 && recentlyVisited && toNumber(member.totalRevenue) > 0)) continue;
    const topRisk = risks[0] || null;
    const priority = topRisk?.priority || "waiting";
    const phone = normalizePhone(member.phone || member.memberPhone || member.phoneNumber || "");
    const ticketName = topRisk ? ticketNameText(topRisk.ticket) : "활성 수강권 없음";
    const reason = topRisk ? topRisk.reason : `최근 방문 ${recentVisitDays}일 전`;
    rows.push({
      member,
      memberId,
      name,
      phone,
      priority,
      topRisk,
      ticketName,
      reason,
      recentVisitDays,
      activeTicketCount,
      href: memberId ? `./members/detail/?id=${encodeURIComponent(memberId)}` : "./members/",
      action: renewalActionText({ priority, topRisk }),
    });
  }
  const priorityRank = { urgent: 4, warning: 3, waiting: 2, follow: 1 };
  return rows.sort(
    (a, b) =>
      (priorityRank[b.priority] || 0) - (priorityRank[a.priority] || 0) ||
      timestampMs(b.member.recentVisitAt) - timestampMs(a.member.recentVisitAt) ||
      toNumber(b.member.totalRevenue) - toNumber(a.member.totalRevenue),
  );
}

function actionableRenewalCaseItems(items = state.renewalCases, referenceDate = new Date()) {
  const now = referenceDate.getTime();
  return (items || [])
    .filter((item) => item.active !== false && !["resolved", "excluded"].includes(String(item.workflowStatus || "open")))
    .filter((item) => item.workflowStatus !== "snoozed" || !timestampMs(item.nextActionAt) || timestampMs(item.nextActionAt) <= now);
}

function renewalCaseRows(referenceDate = new Date()) {
  if (!state.renewalCases.length) return readState("renewalCases").status === "idle" ? null : [];
  const memberById = new Map(
    mergeMemberCardsWithProfiles(state.members || [], state.renewalMembers || []).map((member) => [
      String(member.memberId || member.id || ""),
      member,
    ]),
  );
  const verifiedProfiles = new Map(
    (state.renewalMembers || []).filter(hasProfileActiveTicketsField).map((member) => [String(member.memberId || member.id || ""), member]),
  );
  const rows = state.renewalCases
    .filter((item) => {
      return isRenewalManagedTicket({ name: item.ticketName || "" });
    })
    .map((item) => {
      const member = memberById.get(String(item.memberId || "")) || {};
      const memberId = item.memberId || member.memberId || member.id || "";
      const profile = verifiedProfiles.get(String(memberId));
      const sourceVerified = Boolean(profile) && !readUnavailable("renewalMemberProfiles");
      const recovered = sourceVerified && !renewalCaseIsCurrent(item, member, referenceDate);
      const terminal = item.active === false || ["resolved", "excluded"].includes(item.workflowStatus) || recovered;
      const planned = ["contacted", "considering"].includes(item.workflowStatus) ||
        (item.workflowStatus === "snoozed" && timestampMs(item.nextActionAt) > referenceDate.getTime());
      return {
        member,
        memberId,
        name: member.name || member.memberName || item.memberName || "회원",
        phone: normalizePhone(member.phone || member.memberPhone || member.phoneNumber || item.phone || item.memberPhone || item.phoneNumber || ""),
        priority: item.priority || "follow",
        topRisk: { kind: item.kind || "lesson" },
        ticketName: item.ticketName || "수강권 확인",
        reason: item.reason || "재등록 확인",
        recentVisitDays: Number.POSITIVE_INFINITY,
        activeTicketCount: toNumber(member.activeTicketCount ?? item.activeTicketCount),
        href: coreHref(memberId ? `members/detail/?id=${encodeURIComponent(memberId)}` : "members/"),
        action: item.recommendation || "최근 이용 패턴 기준 재등록 상담",
        predictedDepletionDate: item.predictedDepletionDate || "",
        remainingCount: item.remainingCount,
        careMemberId: sourceVerified && profile.careMemberId === String(item.memberId) &&
          !item.syntheticTest && !item.isTest && !item.testMode && !item.synthetic && !item.isFallback
          ? profile.careMemberId : "",
        weeklyUsagePace: toNumber(item.weeklyUsagePace),
        nextBookingDate: String(item.nextBookingDate || "").slice(0, 10) >= dateKey(referenceDate) ? item.nextBookingDate : "",
        workflowStatus: item.workflowStatus || "open",
        renewalCaseId: item.caseId || item.id || "",
        sourceVerified,
        recovered,
        nextActionAt: item.nextActionAt,
        view: terminal ? "history" : planned ? "planned" : item.priority === "urgent" ? "today" : item.priority === "waiting" ? "return" : "planned",
      };
    });
  const priorityRank = { urgent: 4, warning: 3, waiting: 2, follow: 1 };
  return rows.sort(
    (a, b) =>
      (priorityRank[b.priority] || 0) - (priorityRank[a.priority] || 0) ||
      String(a.predictedDepletionDate || "9999-12-31").localeCompare(String(b.predictedDepletionDate || "9999-12-31")),
  );
}

function groupRenewalRows(rows) {
  const groups = new Map();
  const rank = { today: 3, planned: 2, return: 1, history: 0 };
  for (const [index, row] of rows.entries()) {
    const key = row.phone || row.memberId || row.renewalCaseId || `unknown:${index}`;
    const group = groups.get(key);
    if (!group) groups.set(key, { ...row, cases: [row] });
    else {
      const cases = [...group.cases, row];
      groups.set(key, { ...(rank[row.view] > rank[group.view] ? row : group), cases });
    }
  }
  return [...groups.values()].sort((a, b) => rank[b.view] - rank[a.view]);
}

function activeRenewalMemberRows() {
  return groupRenewalRows(renewalCandidateRows().filter((row) => row.view !== "history"));
}

function ticketFingerprint(tickets = []) {
  return (tickets || [])
    .filter((ticket) => ticket && typeof ticket !== "string")
    .map((ticket) =>
      [
        ticketNameText(ticket),
        renewalTicketKind(ticket),
        ticketRemainingCount(ticket),
        ticketExpiresMs(ticket),
        ticketMaxCount(ticket),
      ].join("|"),
    )
    .sort()
    .join(";");
}

function latestPurchaseDateMs(member) {
  return Math.max(
    0,
    ...(member?.recentPurchases || []).map((purchase) => timestampMs(purchase.paymentDate || purchase.purchasedAt || purchase.createdAt)),
  );
}

function latestActiveTicketStartMs(profile) {
  return Math.max(0, ...profileActiveTickets(profile).map((ticket) => timestampMs(ticket.availableFrom || ticket.startDate || ticket.issuedAt)));
}

function latestActiveTicketPaymentMs(profile) {
  return Math.max(0, ...profileActiveTickets(profile).map((ticket) => timestampMs(ticket.paymentAt || ticket.paymentDate || ticket.purchasedAt)));
}

function hasActiveTicketPaymentEvidence(profile) {
  return profileActiveTickets(profile).some(
    (ticket) =>
      timestampMs(ticket.paymentAt || ticket.paymentDate || ticket.purchasedAt) ||
      toNumber(ticket.paymentAmount ?? ticket.amountTotal ?? ticket.price),
  );
}

function coreDataHealthIssues() {
  const cardsById = new Map(state.memberCards.map((card) => [memberStableId(card), card]).filter(([id]) => id));
  const issues = [];
  for (const profile of state.memberProfiles || []) {
    const memberId = memberStableId(profile);
    if (!memberId) continue;
    const card = cardsById.get(memberId);
    const profileUpdatedAt = timestampMs(profile.updatedAt || profile.syncedAt);
    if (!card) {
      issues.push({
        memberId,
        memberName: profile.name || profile.memberName || memberId,
        level: "warning",
        type: "missing_member360_card",
        label: "CORE 회원 미러 없음",
        detail: "memberProfiles는 있지만 member360Cards가 없어 CORE 상세/매출 화면이 불완전합니다.",
      });
      continue;
    }
    const cardUpdatedAt = timestampMs(card.rebuiltAt || card.updatedAt || card.sourceProfileUpdatedAt);
    const profileTickets = ticketFingerprint(profileActiveTickets(profile));
    const cardTickets = ticketFingerprint(card.currentTicketsSummary || []);
    if (profileUpdatedAt && cardUpdatedAt && profileUpdatedAt > cardUpdatedAt + 5 * 60 * 1000 && profileTickets !== cardTickets) {
      issues.push({
        memberId,
        memberName: profile.name || profile.memberName || memberId,
        level: "warning",
        type: "stale_member360_ticket_summary",
        label: "CORE 수강권 미러 지연",
        detail: "memberProfiles 최신 수강권과 member360Cards 수강권 요약이 다릅니다.",
      });
    }
    const latestTicketStart = latestActiveTicketStartMs(profile);
    const latestPurchase = Math.max(latestPurchaseDateMs(card), latestActiveTicketPaymentMs(profile));
    if (latestTicketStart && !hasActiveTicketPaymentEvidence(profile) && (!latestPurchase || latestTicketStart > latestPurchase + 30 * 24 * 60 * 60 * 1000)) {
      issues.push({
        memberId,
        memberName: profile.name || profile.memberName || memberId,
        level: "warning",
        type: "missing_recent_purchase_amount",
        label: "최근 구매금액 미러 누락",
        detail: "활성 수강권 시작일 이후 구매 이력이 없어 금액 표시가 최신 원천과 맞지 않을 수 있습니다.",
      });
    }
  }
  return issues.sort((a, b) => String(a.memberName).localeCompare(String(b.memberName), "ko"));
}

function purchaseRowsWithProfileTickets(purchases = [], profile = {}) {
  const out = [...(purchases || [])];
  const seen = new Set(
    out.map((item) =>
      [item.ticketName || item.productName || item.name || "", item.paymentDate || item.purchasedAt || item.createdAt || "", toNumber(item.amountTotal ?? item.price ?? item.amount ?? item.revenue)].join("|"),
    ),
  );
  for (const ticket of profileActiveTickets(profile)) {
    const amountTotal = toNumber(ticket.paymentAmount ?? ticket.amountTotal ?? ticket.price);
    const paymentDate = ticket.paymentAt || ticket.paymentDate || ticket.purchasedAt;
    if (!amountTotal && !paymentDate) continue;
    const key = [ticket.ticketName || ticket.name || "", paymentDate || "", amountTotal].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.unshift({
      id: `active_ticket_payment_${key}`,
      ticketName: ticket.ticketName || ticket.name || "현재 수강권",
      paymentDate,
      amountTotal,
      paymentMethod: ticket.paymentMethod || "",
      category: ticket.paymentType || "현재 수강권",
      status: ticket.status || "현재 수강권",
    });
  }
  return out;
}

function memberRank(item) {
  const stableId = String(item.memberId || item.id || "");
  const isFallback = stableId.startsWith("excel_") || stableId.startsWith("usage_");
  return (
    (toNumber(item.activeTicketCount) > 0 ? 100 : 0) +
    (timestampMs(item.recentVisitAt) ? 40 : 0) +
    (toNumber(item.totalRevenue) > 0 ? 20 : 0) +
    (normalizePhone(item.phone).length >= 8 ? 10 : 0) +
    (isFallback ? -50 : 0)
  );
}

function mergeMemberGroup(group) {
  if (group.length === 1) return group[0];
  const sorted = [...group].sort((a, b) => memberRank(b) - memberRank(a) || timestampMs(b.updatedAt) - timestampMs(a.updatedAt));
  const primary = sorted[0];
  const ids = sorted.map((item) => String(item.memberId || item.id || "")).filter(Boolean);
  const recent = sorted.reduce((latest, item) => (timestampMs(item.recentVisitAt) > timestampMs(latest) ? item.recentVisitAt : latest), primary.recentVisitAt);
  return {
    ...primary,
    currentTicketsSummary: uniqueTickets(sorted),
    activeTicketCount: Math.max(...sorted.map((item) => toNumber(item.activeTicketCount || (item.currentTicketsSummary || []).length))),
    totalRevenue: Math.max(...sorted.map((item) => toNumber(item.totalRevenue))),
    recentVisitAt: recent,
    phone: primary.phone || sorted.find((item) => item.phone)?.phone,
    phoneLast4: primary.phoneLast4 || sorted.find((item) => item.phoneLast4)?.phoneLast4,
    mergedMemberCount: group.length,
    mergedMemberIds: ids,
  };
}

function mergeDuplicateMembers(items) {
  const groups = new Map();
  items.forEach((item) => {
    const key = memberMergeKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  return [...groups.values()]
    .map(mergeMemberGroup)
    .sort((a, b) => toNumber(b.totalRevenue) - toNumber(a.totalRevenue) || timestampMs(b.recentVisitAt) - timestampMs(a.recentVisitAt));
}

function memberHasQualityIssue(item) {
  const activeIssues = activeQualityIssues();
  const memberId = String(item.memberId || item.id || "");
  const memberName = String(item.name || item.memberName || "");
  return activeIssues.some((issue) => {
    const target = [issue.memberId, issue.memberName, issue.name, issue.profileId].filter(Boolean).join(" ");
    return (memberId && target.includes(memberId)) || (memberName && target.includes(memberName));
  });
}

function matchesMemberSearch(item) {
  if (!memberSearchTerm) return true;
  const haystack = [
    item.name,
    item.memberName,
    item.memberId,
    item.id,
    item.phone,
    item.phoneLast4,
    ...(item.tagLabels || []),
    ...(item.currentTicketsSummary || []).map((ticket) => (typeof ticket === "string" ? ticket : ticket.name || ticket.ticketName)),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(memberSearchTerm.toLowerCase());
}

function matchesMemberFilter(item) {
  if (memberFilter === "active-ticket") return toNumber(item.activeTicketCount) > 0;
  if (memberFilter === "recent-visit") return Boolean(item.recentVisitAt);
  if (memberFilter === "revenue") return toNumber(item.totalRevenue) > 0;
  if (memberFilter === "quality") return memberHasQualityIssue(item);
  return true;
}

function renderMemberFilterButtons(items) {
  const counts = {
    all: items.length,
    "active-ticket": items.filter((item) => toNumber(item.activeTicketCount) > 0).length,
    "recent-visit": items.filter((item) => item.recentVisitAt).length,
    revenue: items.filter((item) => toNumber(item.totalRevenue) > 0).length,
    quality: items.filter(memberHasQualityIssue).length,
  };
  setText("memberFilterAllCount", counts.all);
  setText("memberFilterActiveCount", counts["active-ticket"]);
  setText("memberFilterRecentCount", counts["recent-visit"]);
  setText("memberFilterRevenueCount", counts.revenue);
  setText("memberFilterQualityCount", counts.quality);
  document.querySelectorAll("[data-member-filter]").forEach((button) => {
    const active = button.dataset.memberFilter === memberFilter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderMemberPagination(totalItems) {
  const pagination = qs("memberPagination");
  if (!pagination) return;
  if (totalItems <= MEMBER_PAGE_SIZE) {
    pagination.innerHTML = `<span>전체 ${totalItems.toLocaleString("ko-KR")}명</span>`;
    return;
  }
  const totalPages = Math.ceil(totalItems / MEMBER_PAGE_SIZE);
  memberPage = Math.min(Math.max(memberPage, 1), totalPages);
  const start = (memberPage - 1) * MEMBER_PAGE_SIZE + 1;
  const end = Math.min(memberPage * MEMBER_PAGE_SIZE, totalItems);
  pagination.innerHTML = `
    <span>${start.toLocaleString("ko-KR")}-${end.toLocaleString("ko-KR")} / ${totalItems.toLocaleString("ko-KR")}명</span>
    <div class="pagination-actions">
      <button class="filter-button" type="button" data-member-page="prev" ${memberPage <= 1 ? "disabled" : ""}>이전</button>
      <strong>${memberPage.toLocaleString("ko-KR")} / ${totalPages.toLocaleString("ko-KR")}</strong>
      <button class="filter-button" type="button" data-member-page="next" ${memberPage >= totalPages ? "disabled" : ""}>다음</button>
    </div>
  `;
}

function renderMembers(items) {
  const table = qs("membersTable");
  if (!table) return;
  if (readUnavailable("memberProfiles") && readUnavailable("member360Cards")) {
    ["membersVisibleCount", "membersActiveTicketCount", "membersRecentVisitCount", "membersRevenueCount"].forEach((id) => setText(id, "-"));
    table.innerHTML = `<tr><td colspan="4"><span class="error-state">회원 원본과 요약을 읽지 못했습니다. 현재 0명으로 판단하지 않습니다.</span></td></tr>`;
    renderMemberPagination(0);
    return;
  }
  const mergedItems = mergeDuplicateMembers(items);
  renderMemberFilterButtons(mergedItems);
  const visibleItems = mergedItems.filter(matchesMemberSearch).filter(matchesMemberFilter);
  const totalPages = Math.max(1, Math.ceil(visibleItems.length / MEMBER_PAGE_SIZE));
  memberPage = Math.min(Math.max(memberPage, 1), totalPages);
  const pageItems = visibleItems.slice((memberPage - 1) * MEMBER_PAGE_SIZE, memberPage * MEMBER_PAGE_SIZE);
  setText("membersVisibleCount", String(visibleItems.length));
  setText("membersActiveTicketCount", String(visibleItems.filter((item) => toNumber(item.activeTicketCount) > 0).length));
  setText("membersRecentVisitCount", String(visibleItems.filter((item) => item.recentVisitAt).length));
  setText("membersRevenueCount", String(visibleItems.filter((item) => toNumber(item.totalRevenue) > 0).length));

  if (!items.length) {
    table.innerHTML = `<tr><td colspan="4">회원 데이터가 없거나 권한 확인이 필요합니다.</td></tr>`;
    renderMemberPagination(0);
    return;
  }
  if (!visibleItems.length) {
    table.innerHTML = `<tr><td colspan="4">검색어와 일치하는 회원이 없습니다.</td></tr>`;
    renderMemberPagination(0);
    return;
  }

  table.innerHTML = pageItems
    .map((item) => {
      const ticketNames = (item.currentTicketsSummary || item.activeTicketNames || [])
        .map((ticket) => (typeof ticket === "string" ? ticket : ticket.name))
        .filter(Boolean)
        .slice(0, 2);
      const ticketText = ticketNames.length ? ticketNames.join(", ") : "활성 수강권 없음";
      const phone = item.phoneLast4 ? ` · ${item.phoneLast4}` : "";
      const detailHref = `./detail/?id=${encodeURIComponent(item.memberId || item.id)}`;
      const mergedNote =
        item.mergedMemberCount > 1
          ? `<br><span class="member-merge-note">중복 ${item.mergedMemberCount}건 병합 · ${escapeHtml((item.mergedMemberIds || []).join(", "))}</span>`
          : "";
      return `
        <tr>
          <td><a class="member-link" href="${detailHref}"><strong>${escapeHtml(item.name || item.memberId || item.id)}</strong></a><br><span>${escapeHtml(item.memberId || item.id)}${escapeHtml(phone)}</span>${mergedNote}</td>
          <td>${escapeHtml(ticketText)}<br><span>${escapeHtml(toNumber(item.activeTicketCount) ? `${item.activeTicketCount}개` : "0개")}</span></td>
          <td>${escapeHtml(formatDate(item.recentVisitAt))}</td>
          <td>${escapeHtml(formatManwon(toNumber(item.totalRevenue)))}</td>
        </tr>
      `;
    })
    .join("");
  renderMemberPagination(visibleItems.length);
}

function isFailureStatus(value) {
  return ["failed", "error", "critical", "blocked"].includes(String(value || "").toLowerCase());
}

function isClosedStatus(value) {
  return ["resolved", "closed", "done", "completed", "success", "sent", "skipped", "excluded", "ignored"].includes(
    String(value || "").toLowerCase(),
  );
}

function isResolvedOperationalItem(item) {
  return Boolean(
    item?.resolvedAt ||
      item?.resolutionStatus === "resolved" ||
      item?.actionStatus === "resolved" ||
      item?.actionStatus === "completed" ||
      item?.operatorStatus === "resolved" ||
      item?.operatorStatus === "completed" ||
      item?.reviewStatus === "resolved" ||
      item?.reviewStatus === "completed" ||
      item?.resolved === true ||
      item?.completed === true ||
      isClosedStatus(item?.status) ||
      isClosedStatus(item?.sendStatus),
  );
}

function operatorLifecycle(item) {
  if (isResolvedOperationalItem(item)) return "resolved";
  const values = [
    item?.operatorStatus,
    item?.actionStatus,
    item?.resolutionStatus,
    item?.reviewStatus,
    item?.sendStatus,
    item?.status,
    item?.health,
  ]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  if (values.some((value) => ["blocked", "critical"].includes(value))) return "blocked";
  if (values.some((value) => ["failed", "error"].includes(value))) return "blocked";
  if (values.some((value) => ["running", "processing", "in_progress"].includes(value))) return "in_progress";
  if (values.some((value) => ["acknowledged", "reviewed"].includes(value))) return "acknowledged";
  return "open";
}

function operatorActionKey(item, domain = "action") {
  const explicitKey =
    item?.canonicalActionKey ||
    item?.canonicalBookingKey ||
    item?.dedupeKey ||
    item?.candidateId ||
    item?.requestId ||
    item?.jobId ||
    item?.automationId ||
    item?.id;
  if (explicitKey) return String(explicitKey);
  const memberKey = item?.memberId || item?.memberName || "";
  const actionKey = item?.templateCode || item?.title || item?.name || "";
  return memberKey || actionKey ? `${domain}:${memberKey}:${actionKey}` : "";
}

function uniqueOperatorItems(items = [], domain = "action") {
  const byKey = new Map();
  for (const [index, item] of items.entries()) {
    const key = operatorActionKey(item, domain) || `${domain}:unkeyed:${index}`;
    const current = byKey.get(key);
    const itemMs = timestampMs(item.updatedAt || item.createdAt || item.lastRunAt || item.sentAt);
    const currentMs = timestampMs(current?.updatedAt || current?.createdAt || current?.lastRunAt || current?.sentAt);
    if (!current || itemMs >= currentMs) byKey.set(key, item);
  }
  return [...byKey.values()];
}

function isPendingStatus(value) {
  return ["queued", "pending", "review", "reviewed", "processing", "template_pending"].includes(
    String(value || "").toLowerCase(),
  );
}

function isAlimtalkTemplateIdentifier(value) {
  return /^KA\d{2}TP[0-9A-Za-z]+$/.test(String(value || "").trim());
}

function alimtalkTemplateTitle(item = {}) {
  const templateCode = String(item.templateCode || item.templateId || "").trim();
  const explicitName = String(item.templateName || "").trim();
  if (explicitName && !isAlimtalkTemplateIdentifier(explicitName)) return explicitName;
  if (ALIMTALK_TEMPLATE_LABELS_BY_CODE[templateCode]) return ALIMTALK_TEMPLATE_LABELS_BY_CODE[templateCode];
  const candidateType = String(item.candidateType || item.type || "").trim().toLowerCase();
  if (ALIMTALK_TEMPLATE_LABELS_BY_TYPE[candidateType]) return ALIMTALK_TEMPLATE_LABELS_BY_TYPE[candidateType];
  return "알림톡 템플릿";
}

function alimtalkRowTitle(item = {}) {
  const title = String(item.title || "").trim();
  return title && !isAlimtalkTemplateIdentifier(title) ? title : alimtalkTemplateTitle(item);
}

function humanizeAlimtalkTemplateText(value) {
  return String(value || "").replace(/KA\d{2}TP[0-9A-Za-z]+/g, (templateCode) => {
    return ALIMTALK_TEMPLATE_LABELS_BY_CODE[templateCode] || "알림톡 템플릿";
  });
}

function communicationActionText(item) {
  return [
    item?.status,
    item?.sendStatus,
    item?.reasonCode,
    item?.skipCode,
    item?.reason,
    item?.skipReason,
    item?.excludeReason,
    item?.exclusionReason,
    item?.dedupeReason,
    item?.dedupePolicy,
    item?.lastError,
    item?.errorMessage,
    item?.operatorAction,
    item?.nextAction,
    item?.templateName,
    item?.templateCode,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function isNonActionableCommunicationItem(item) {
  const deliveredFailure = [item?.sendStatus, item?.deliveryStatus, item?.resultStatus, item?.solapiStatus, item?.alimtalkStatus].some(isFailureStatus);
  const operatorResolved = item?.resolvedAt || item?.resolved === true || item?.completed === true ||
    [item?.status, item?.sendStatus, item?.resolutionStatus, item?.actionStatus, item?.operatorStatus, item?.reviewStatus]
      .some((value) => ["resolved", "closed", "done", "completed", "skipped", "excluded", "ignored"].includes(String(value || "").toLowerCase()));
  if (operatorResolved || (!deliveredFailure && isResolvedOperationalItem(item))) return true;
  const code = String(item?.reasonCode || item?.skipCode || item?.excludeCode || "").toLowerCase();
  if (
    [
      "auto_sendability_blocked",
      "duplicate_send_blocked",
      "not_current_target",
      "duplicate_booking_source",
      "inactive_booking",
      "operator_excluded",
      "template_deleted",
      "legacy_replaced",
    ].includes(code)
  ) {
    return true;
  }
  const text = communicationActionText(item);
  return [
    "skipped",
    "excluded",
    "duplicate",
    "dedupe",
    "중복",
    "제외",
    "차단",
    "발송 제외",
    "중복 발송 차단",
    "운영자 제외",
    "규칙 제외",
    "이미 처리",
    "대체",
    "중지",
    "템플릿 삭제",
    "삭제된",
    "레거시",
  ].some((keyword) => text.includes(keyword));
}

function isCurrentCommunicationFailure(item, referenceDate = new Date()) {
  const ids = [item?.id, item?.candidateId, item?.requestId].map((value) => String(value || ""));
  if (item?.syntheticTest === true || item?.isTest === true || item?.testMode === true ||
      ids.some((id) => /^(test_|e2e_|private_survey_(staff_)?psr-test-)/i.test(id))) return false;
  const now = referenceDate.getTime();
  const upcoming = [item?.scheduledAt, item?.scheduledFor, item?.lessonDate, item?.lectureDate]
    .some((value) => timestampMs(value) >= startOfLocalDay(referenceDate).getTime());
  const lastActivity = Math.max(0, ...[item?.failedAt, item?.lastAttemptAt, item?.deliveryUpdatedAt,
    item?.updatedAt, item?.sentAt, item?.createdAt].map(timestampMs).filter(Number.isFinite));
  // Preserve the record as history; missing dates must not silently hide an unresolved failure.
  return upcoming || !lastActivity || lastActivity >= now - 7 * 24 * 60 * 60 * 1000;
}

function failedAlimtalkCandidates(items = communicationActionItems("alimtalkCandidates"), includeArchived = false) {
  return uniqueOperatorItems(
    items.filter((item) => hasCommunicationFailureSignal(item) && !isNonActionableCommunicationItem(item) &&
      (includeArchived || isCurrentCommunicationFailure(item))),
    "alimtalk-candidate",
  );
}

function failedAlimtalkSends(items = communicationActionItems("alimtalkSends"), includeArchived = false) {
  return uniqueOperatorItems(
    items.filter((item) => hasCommunicationFailureSignal(item) && !isNonActionableCommunicationItem(item) &&
      (includeArchived || isCurrentCommunicationFailure(item))),
    "alimtalk-send",
  );
}

function hasCommunicationFailureSignal(item) {
  return [
    item?.status,
    item?.sendStatus,
    item?.deliveryStatus,
    item?.resultStatus,
    item?.solapiStatus,
    item?.alimtalkStatus,
  ].some(isFailureStatus);
}

function onsiteWelcomeProblems(items = communicationActionItems("onsiteWelcomeRequests"), includeArchived = false) {
  return items.filter((item) => !isResolvedOperationalItem(item) && (includeArchived || isCurrentCommunicationFailure(item)) &&
    (isFailureStatus(item.status) || Boolean(item.lastError)));
}

function signupContractProblems(items = communicationActionItems("memberSignupContracts"), includeArchived = false) {
  return items.filter(
    (item) =>
      !isResolvedOperationalItem(item) &&
      (includeArchived || isCurrentCommunicationFailure(item)) &&
      (isFailureStatus(item.status) ||
        isFailureStatus(item.syncStatus) ||
        isFailureStatus(item.studiomateSyncStatus) ||
      isFailureStatus(item.studiomateProfileSyncStatus) ||
      isFailureStatus(item.studiomateProfileSync?.status) ||
      isFailureStatus(item.driveArchive?.status) ||
        Boolean(item.lastError || item.driveArchive?.lastError)),
  );
}

function pricingInquiryProblems(items = communicationActionItems("pricingInquiryAlimtalkRequests"), includeArchived = false) {
  return items.filter((item) => !isResolvedOperationalItem(item) && (includeArchived || isCurrentCommunicationFailure(item)) &&
    (isFailureStatus(item.status) || isFailureStatus(item.sendStatus)));
}

function problemRequestRows(includeArchived = false) {
  return uniqueOperatorItems(
    [
    ...onsiteWelcomeProblems(undefined, includeArchived).map((item) => ({
      ...item,
      title: "현장 웰컴 준비 실패",
      memberName: item.memberName || item.name || item.memberNameHint,
      memberPhone: item.phone || item.memberPhone,
      reason: item.lastError || item.progressLabel || item.requestId,
      status: item.status || "error",
      updatedAt: item.updatedAt || item.createdAt,
    })),
    ...signupContractProblems(undefined, includeArchived).map((item) => ({
      ...item,
      title: "회원가입서 후속 처리 실패",
      memberName: item.memberName || item.name,
      memberPhone: item.phone || item.memberPhone,
      reason:
        item.lastError ||
        item.driveArchive?.lastError ||
        item.syncStatus ||
        item.studiomateSyncStatus ||
        item.studiomateProfileSyncStatus ||
        item.contractId,
      status:
        item.status ||
        item.syncStatus ||
        item.studiomateSyncStatus ||
        item.studiomateProfileSyncStatus ||
        item.studiomateProfileSync?.status ||
        item.driveArchive?.status ||
        "error",
      updatedAt: item.updatedAt || item.submittedAt || item.createdAt,
    })),
    ...pricingInquiryProblems(undefined, includeArchived).map((item) => ({
      ...item,
      title: "수강료 안내 발송 실패",
      memberName: item.memberName || item.name || item.memberPhone || item.phone,
      memberPhone: item.memberPhone || item.phone,
      reason: item.lastError || item.requestId,
      status: item.status || item.sendStatus || "error",
      updatedAt: item.updatedAt || item.completedAt || item.createdAt,
    })),
    ],
    "communication-flow",
  );
}

function renderMessages(candidates, sends) {
  if (!qs("messagesCandidateList")) return;
  if (currentReadRequirements().some((item) => readUnavailable(item.label))) {
    ["messagesCandidateCount", "messagesSendCount", "messagesSentCount", "messagesFailedCount"].forEach((id) => setText(id, "-"));
    setPillText("messagesPendingDecision", "blocked");
    setPillText("messagesRiskDecision", "blocked");
    ["messagesDecisionList", "messagesTemplateList", "messagesCandidateList", "messagesSendList"].forEach((id) => {
      const element = qs(id);
      if (element) element.innerHTML = `<div class="empty-state error-state">알림톡 원본을 읽지 못했습니다. 0건으로 판단하지 않습니다.</div>`;
    });
    return;
  }
  const sentCandidates = candidates.filter((item) => String(item.status || "").toLowerCase() === "sent");
  const { failedCandidates, failedSends, flowProblems, pendingCandidates } = communicationProblemSummary();
  const totalFailures = failedCandidates.length + failedSends.length + flowProblems.length;
  const partial = homeActionReadsIncomplete();
  setText("messagesCandidateCount", `${partial ? "최소 " : ""}${formatCount(pendingCandidates.length)}`);
  setText("messagesSendCount", formatCount(sends.length));
  setText("messagesSentCount", formatCount(sentCandidates.length));
  setText("messagesFailedCount", `${partial ? "최소 " : ""}${formatCount(totalFailures)}`);
  setText("messagesPendingDecision", pendingCandidates.length ? `${pendingCandidates.length}건 확인` : "대기 없음");
  setText("messagesRiskDecision", partial ? "일부 조회" : totalFailures ? `${totalFailures}건 실패` : "미해결 실패 없음");

  const renderAlimtalkRow = (item, options = {}) => {
    const title = alimtalkRowTitle(item);
    const template = alimtalkTemplateTitle(item);
    const member = item.memberName || item.name || item.memberId || item.id;
    const date = formatDate(item.sentAt || item.updatedAt || item.createdAt || item.sourceDate);
    const unresolvedAbsenceReceipt = item.type === "long_absence" && item.longAbsenceReceiptReviewRequired === true;
    const longAbsenceState = unresolvedAbsenceReceipt ? "접수 확인 필요" : item.type === "long_absence" ? ({
      long_absence_stale_expired: "발송기한 만료",
      long_absence_transport_review_required: "접수 확인 필요",
      long_absence_prior_receipt_unverified: "이전 접수 확인 필요",
      long_absence_provider_accepted_reconciled: "발송사 접수 확인",
    })[item.reasonCode] : "";
    const reason = humanizeAlimtalkTemplateText((unresolvedAbsenceReceipt && "발송사 접수 기록 대조 전에는 다시 발송하지 않아요.") || (longAbsenceState && item.lastError) || item.reason || item.lastError || item.dedupePolicy || item.candidateId || "");
    const templateContext = title !== template ? `${template} · ` : "";
    const validationId = options.validateCandidate ? String(item.candidateId || item.id || "") : "";
    const validationButton = /^[A-Za-z0-9_-]{1,160}$/.test(validationId)
      ? `<button type="button" class="atv-row-button" data-validate-alimtalk-candidate="${escapeHtml(validationId)}" aria-label="${escapeHtml(member)} 대상 검증">검증</button>` : "";
    const operationId = String(item.candidateId || item.id || "");
    const progressLink = /^holding_operator_notice_[a-f0-9]{64}$/.test(operationId)
      ? `<a class="atv-row-button" href="../automation/?holdingNotice=${encodeURIComponent(operationId)}" aria-label="${escapeHtml(member)} 홀딩 처리 현황">진행 상태</a>` : "";
    return `
      <div class="status-row">
        <div>
          <strong>${escapeHtml(member)}</strong>
          <p>${escapeHtml(title)} · ${escapeHtml(templateContext)}${escapeHtml(date)}${reason ? ` · ${escapeHtml(reason)}` : ""}</p>
        </div>
        <div class="atv-row-actions">${validationButton}${progressLink}${pill(longAbsenceState || options.status?.(item) || item.status || item.sendStatus)}</div>
      </div>
    `;
  };

  const candidateList = qs("messagesCandidateList");
  candidateList.innerHTML = candidates.length
    ? candidates.map((item) => renderAlimtalkRow(item, { validateCandidate: true })).join("")
    : `<div class="empty-state">최근 알림톡 내역이 없습니다.</div>`;

  const sendList = qs("messagesSendList");
  if (sendList) {
    const failureRows = [
      ...failedCandidates.map((item) => ({
        ...item,
        title: item.title || "후보 단계 실패",
        reason: item.lastError || item.reason || item.candidateId,
      })),
      ...flowProblems,
      ...failedSends,
    ];
    sendList.innerHTML = failureRows.length
      ? failureRows.map((item) => renderAlimtalkRow(item, { status: (row) => row.status || row.sendStatus || "failed" })).join("")
      : `<div class="empty-state">${partial ? "일부 내역만 조회되어 전체 실패 여부를 확정할 수 없습니다." : "현재 확인할 실패 알림톡이 없습니다."}</div>`;
    const previousFailures = uniqueOperatorItems([
      ...failedAlimtalkCandidates(undefined, true), ...failedAlimtalkSends(undefined, true), ...problemRequestRows(true),
    ], "communication-history").filter((item) => !isCurrentCommunicationFailure(item));
    if (previousFailures.length) sendList.innerHTML += `<details><summary>이전·테스트 실패 이력 ${previousFailures.length}건</summary>${previousFailures.map((item) => renderAlimtalkRow(item, { status: () => "failed" })).join("")}</details>`;
  }

  const templateList = qs("messagesTemplateList");
  if (templateList) {
    const templateMap = new Map();
    for (const item of [...candidates, ...sends]) {
      const key = alimtalkTemplateTitle(item);
      const current = templateMap.get(key) || { label: key, candidates: 0, sends: 0, failed: 0, sent: 0 };
      if (candidates.includes(item)) current.candidates += 1;
      if (sends.includes(item)) current.sends += 1;
      const status = String(item.status || item.sendStatus || "").toLowerCase();
      if (["failed", "error"].includes(status) && !isNonActionableCommunicationItem(item)) current.failed += 1;
      if (["sent", "done", "success", "completed"].includes(status)) current.sent += 1;
      templateMap.set(key, current);
    }
    const rows = [...templateMap.values()]
      .sort((a, b) => b.failed - a.failed || b.sends + b.candidates - (a.sends + a.candidates))
      .slice(0, 8);
    templateList.innerHTML = rows.length
      ? rows
          .map((row) => {
            const status = row.failed ? "failed" : row.sent ? "success" : "active";
            return `
              <div class="status-row">
                <div>
                  <strong>${escapeHtml(row.label)}</strong>
                  <p>후보 ${escapeHtml(row.candidates)}건 · 발송 ${escapeHtml(row.sends)}건 · 실패 ${escapeHtml(row.failed)}건</p>
                </div>
                ${pill(status)}
              </div>
            `;
          })
          .join("")
      : `<div class="empty-state">최근 템플릿별 기록이 없습니다.</div>`;
  }

  const decisionList = qs("messagesDecisionList");
  if (decisionList) {
    const rows = [
      {
        title: "오늘 볼 것",
        detail: pendingCandidates.length
          ? "대기/검토/처리중 후보가 있습니다. 실제 발송 전 중복과 템플릿을 확인하세요."
          : "최근 후보 기준으로 즉시 승인해야 할 대기 항목은 보이지 않습니다.",
        status: pendingCandidates.length ? "warning" : "success",
      },
      {
        title: "실패 로그",
        detail: totalFailures
          ? `후보 실패 ${failedCandidates.length}건, 발송 실패 ${failedSends.length}건, 회원가입/수강료 흐름 문제 ${flowProblems.length}건을 확인해야 합니다.`
          : "최근 후보/발송/회원가입 흐름에서 실패 상태는 보이지 않습니다.",
        status: totalFailures ? "failed" : "success",
      },
      {
        title: "운영 경계",
        detail: "이 탭은 확인용입니다. 실제 발송 전에는 대상자와 템플릿을 다시 확인합니다.",
        status: "active",
      },
    ];
    decisionList.innerHTML = rows
      .map(
        (row) => `
          <div class="status-row">
            <div><strong>${escapeHtml(row.title)}</strong><p>${escapeHtml(row.detail)}</p></div>
            ${pill(row.status)}
          </div>
        `,
      )
      .join("");
  }
}

function setPricingInquiryStatus(message, tone = "") {
  const element = qs("pricingInquiryStatus");
  if (!element) return;
  element.textContent = message;
  element.className = `form-status ${tone}`.trim();
}

function pricingInquiryDisplayPhone(item) {
  const phone = normalizePhone(item.memberPhone || item.phone || item.inquiryPhone || "");
  if (!phone) return "전화번호 없음";
  return formatPhoneNumber(phone);
}

function formatPhoneNumber(value) {
  const phone = normalizePhone(value);
  if (/^010\d{8}$/.test(phone)) return `${phone.slice(0, 3)}-${phone.slice(3, 7)}-${phone.slice(7)}`;
  return phone || "전화번호 없음";
}

function pricingInquiryRecentTime(item) {
  return item.completedAt || item.sentAt || item.updatedAt || item.createdAt || item.requestedAt;
}

function renderPricingInquiryRecentList() {
  const list = qs("pricingInquiryHistoryList");
  const count = qs("pricingInquiryHistoryCount");
  if (!list) return;
  const items = [...(state.pricingInquiryAlimtalkRequests || [])]
    .sort((a, b) => timestampMs(pricingInquiryRecentTime(b)) - timestampMs(pricingInquiryRecentTime(a)))
    .slice(0, 20);
  if (count) count.textContent = `${items.length}건`;
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">최근 수강료 안내 발송 이력이 없습니다.</div>`;
    return;
  }
  list.innerHTML = items
    .map((item) => {
      const name = item.memberName || item.name || "고객";
      const phone = pricingInquiryDisplayPhone(item);
      const status = item.status || item.sendStatus || "unknown";
      const time = formatDate(pricingInquiryRecentTime(item));
      const note = item.note || item.payload?.note || "";
      const error = item.lastError || item.errorMessage || "";
      const buttonUrl = item.buttonUrl || item.pricingUrl || "";
      const meta = [phone, time, item.requestedByName ? `처리 ${item.requestedByName}` : "", item.solapiMessageId ? `SOLAPI ${item.solapiMessageId}` : ""]
        .filter(Boolean)
        .join(" · ");
      return `
        <div class="status-row">
          <div>
            <strong>${escapeHtml(name)}</strong>
            <p class="meta-line">${escapeHtml(meta)}</p>
            ${note ? `<p class="note-line">메모: ${escapeHtml(note)}</p>` : `<p class="meta-line">내부 메모 없음</p>`}
            ${error ? `<p class="note-line">확인: ${escapeHtml(error)}</p>` : ""}
            ${buttonUrl ? `<p class="meta-line">링크: ${escapeHtml(buttonUrl)}</p>` : ""}
          </div>
          ${pill(status)}
        </div>
      `;
    })
    .join("");
}

function togglePricingInquiryHistory() {
  const panel = qs("pricingInquiryHistoryPanel");
  const button = qs("pricingInquiryHistoryToggle");
  if (!panel || !button) return;
  const nextOpen = panel.hidden;
  panel.hidden = !nextOpen;
  button.setAttribute("aria-expanded", String(nextOpen));
  button.textContent = nextOpen ? "최근 발송/메모 닫기" : "최근 발송/메모 보기";
  if (nextOpen) renderPricingInquiryRecentList();
}

function setRecommendedMealStatus(message, tone = "") {
  const element = qs("recommendedMealStatus");
  if (!element) return;
  element.textContent = message;
  element.className = `form-status ${tone}`.trim();
}

function recommendedMealRecentTime(item) {
  return item.submittedAt || item.completedAt || item.updatedAt || item.createdAt;
}

function renderRecommendedMealRecentList() {
  const list = qs("recommendedMealHistoryList");
  const count = qs("recommendedMealHistoryCount");
  if (!list) return;
  const items = [...(state.recommendedMealProgramRequests || [])]
    .sort((a, b) => timestampMs(recommendedMealRecentTime(b)) - timestampMs(recommendedMealRecentTime(a)))
    .slice(0, 20);
  if (count) count.textContent = `${items.length}건`;
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">최근 추천식단 요청이 없습니다.</div>`;
    return;
  }
  list.innerHTML = items
    .map((item) => {
      const status = String(item.status || "pending");
      const inbody = item.inbody?.status === "available" ? "InBody 연결" : "InBody 확인 필요";
      const recommendation =
        item.recommendationStatus === "review_required"
          ? "운영자 검토 필요"
          : item.recommendationStatus === "ready_for_draft"
            ? "식단 초안 준비 가능"
            : "설문 대기";
      const meta = [
        formatPhoneNumber(item.memberPhone || ""),
        formatDate(recommendedMealRecentTime(item)),
        inbody,
        recommendation,
      ]
        .filter(Boolean)
        .join(" · ");
      return `
        <div class="status-row">
          <div>
            <strong>${escapeHtml(item.memberName || "회원")}</strong>
            <p class="meta-line">${escapeHtml(meta)}</p>
            ${item.note ? `<p class="note-line">메모: ${escapeHtml(item.note)}</p>` : ""}
            ${item.lastError ? `<p class="note-line">확인: ${escapeHtml(item.lastError)}</p>` : ""}
          </div>
          ${pill(status)}
        </div>
      `;
    })
    .join("");
}

function toggleRecommendedMealHistory() {
  const panel = qs("recommendedMealHistoryPanel");
  const button = qs("recommendedMealHistoryToggle");
  if (!panel || !button) return;
  const nextOpen = panel.hidden;
  panel.hidden = !nextOpen;
  button.setAttribute("aria-expanded", String(nextOpen));
  button.textContent = nextOpen ? "최근 요청 닫기" : "최근 요청 보기";
  if (nextOpen) renderRecommendedMealRecentList();
}

function mealFlowStatus(item) {
  const status = String(item.recommendationStatus || item.status || "");
  if (status === "published" || item.recommendationStatus === "sent") return { label: "리포트 공개", tone: "success", stage: "sent" };
  if (status === "draft_failed") return { label: "초안 생성 확인", tone: "danger", stage: "review" };
  if (status === "send_failed") return { label: "공개 실패", tone: "danger", stage: "review" };
  if (status === "approved") return { label: "공개 준비", tone: "active", stage: "review" };
  if (["awaiting_operator_review", "draft_ready", "operator_edited"].includes(status)) {
    return { label: "운영자 검토", tone: "warning", stage: "review" };
  }
  if (status === "review_required") return { label: "주의 응답 확인", tone: "danger", stage: "review" };
  if (["operator_call_required", "ready_for_draft"].includes(status)) return { label: "관리자 호출 대기", tone: "active", stage: "ready" };
  if (status === "submitted") return { label: "설문 제출", tone: "active", stage: "ready" };
  return { label: "설문 대기", tone: "neutral", stage: "awaiting" };
}

function mealQueueItems() {
  const rows = [...(state.recommendedMealProgramRequests || [])].sort(
    (a, b) => timestampMs(recommendedMealRecentTime(b)) - timestampMs(recommendedMealRecentTime(a)),
  );
  if (mealQueueFilter === "sent") return rows.filter((item) => mealFlowStatus(item).stage === "sent");
  if (mealQueueFilter === "review") return rows.filter((item) => mealFlowStatus(item).stage === "review");
  return rows.filter((item) => mealFlowStatus(item).stage !== "sent");
}

function renderRecommendedMealQueue() {
  const list = qs("recommendedMealQueue");
  if (!list) return;
  const all = state.recommendedMealProgramRequests || [];
  const grouped = all.reduce(
    (acc, item) => {
      const stage = mealFlowStatus(item).stage;
      acc[stage] = (acc[stage] || 0) + 1;
      return acc;
    },
    {},
  );
  setText("mealAwaitingCount", grouped.awaiting || 0);
  setText("mealReadyCount", grouped.ready || 0);
  setText("mealReviewCount", grouped.review || 0);
  setText("mealSentCount", grouped.sent || 0);
  const items = mealQueueItems();
  setText("mealQueueCount", `${items.length}건`);
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">선택한 상태의 추천식단 요청이 없습니다.</div>`;
    return;
  }
  list.innerHTML = items
    .map((item) => {
      const flow = mealFlowStatus(item);
      const selected = (item.requestId || item.id) === selectedMealRequestId ? " is-active" : "";
      const meta = [
        formatPhoneNumber(item.memberPhone || ""),
        item.inbody?.status === "available" ? "InBody 있음" : "InBody 없음",
        formatDate(recommendedMealRecentTime(item)),
      ]
        .filter(Boolean)
        .join(" · ");
      return `<button class="status-row meal-queue-button${selected}" type="button" aria-pressed="${Boolean(selected)}" data-meal-request-id="${escapeHtml(item.requestId || item.id || "")}">
        <span><strong>${escapeHtml(item.memberName || "회원")}</strong><small>${escapeHtml(meta)}</small></span>
        ${pill(flow.label, flow.tone)}
      </button>`;
    })
    .join("");
}

function mealReviewSetMessage(message, tone = "") {
  const element = qs("mealReviewMessage");
  if (!element) return;
  element.textContent = message;
  element.className = `form-status ${tone}`.trim();
  element.setAttribute("role", tone === "danger" ? "alert" : "status");
}

function mealReviewIsPublished() {
  return ["published", "sent"].includes(state.recommendedMealReview?.report?.publicationStatus);
}

function mealReviewIsReadOnly() {
  const review = state.recommendedMealReview;
  const report = review?.report;
  return mealReviewIsPublished() || review?.report?.publicationStatus === "approved"
    || ["approved", "sent"].includes(review?.report?.approvalStatus) || review?.draft?.status === "approved"
    || review?.request?.recommendationStatus === "approved"
    || Boolean(report?.candidateId || report?.approvedAt || report?.publishedAt || report?.sentAt || report?.sentRevision
      || report?.approvedSnapshot || report?.publishedSnapshot || report?.sentSnapshot);
}

function selectMealEditorDay(index, { focus = false } = {}) {
  mealEditorDay = Math.max(0, Math.min(6, Number(index) || 0));
  document.querySelectorAll("[data-meal-day]").forEach((panel) => { panel.hidden = Number(panel.dataset.mealDay) !== mealEditorDay; });
  document.querySelectorAll("[data-meal-editor-day]").forEach((tab) => {
    const active = Number(tab.dataset.mealEditorDay) === mealEditorDay;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    if (focus && active) tab.focus();
  });
  setText("mealDayPosition", `${mealEditorDay + 1} / 7일`);
}

function mealDraftFormValid() {
  const form = qs("mealDraftForm");
  const firstInvalid = [...form.querySelectorAll("input, textarea")].find((field) => !field.validity.valid);
  const day = firstInvalid?.closest("[data-meal-day]");
  if (day) selectMealEditorDay(Number(day.dataset.mealDay));
  return form.reportValidity();
}

function syncMealReviewControls() {
  const form = qs("mealDraftForm");
  if (!form) return;
  const review = state.recommendedMealReview;
  const busy = mealReviewLoading || Boolean(mealActionPending);
  const current = !mealReviewStale && (review?.request?.requestId || review?.request?.id) === selectedMealRequestId;
  const locked = busy || !current || mealReviewIsReadOnly();
  form.querySelectorAll("input, textarea, button").forEach((element) => {
    element.disabled = element.hasAttribute("data-meal-editor-day") ? busy || !current : locked;
  });
  const copyButton = qs("mealGenerateButton");
  copyButton.disabled = locked || !review?.response || !review?.request?.requestId;
  const copyLabel = mealActionPending === "copy" ? "복사 중" : "작성 요청 복사";
  if (copyButton.dataset.mealLabel !== copyLabel) {
    copyButton.innerHTML = `${uiIcon("clipboard-check")}<span>${copyLabel}</span>`;
    copyButton.dataset.mealLabel = copyLabel;
  }
  qs("mealSaveButton").textContent = mealActionPending === "save" ? "저장 중" : "수정 저장";
  qs("mealSendButton").textContent = mealActionPending === "publish" ? "저장·공개 중" : "검토 완료 후 리포트 공개";
  qs("mealSendButton").disabled = locked || mealPublishNeedsReview;
  const panel = qs("recommendedMealReviewPanel");
  panel.setAttribute("aria-busy", String(busy));
  panel.classList.toggle("meal-review-loading", mealReviewStale || mealReviewLoading || mealActionPending === "refresh");
  const refreshButton = qs("refreshButton");
  if (refreshButton && mealActionPending !== "refresh") refreshButton.disabled = Boolean(mealActionPending);
  document.querySelectorAll("[data-meal-request-id], [data-meal-filter]").forEach((button) => {
    button.disabled = Boolean(mealActionPending);
    button.setAttribute("aria-pressed", String(button.dataset.mealRequestId
      ? button.dataset.mealRequestId === selectedMealRequestId
      : button.classList.contains("is-active")));
  });
  setText("mealUiStatus", busy ? "작업 중 · 현재 요청 확인 후 완료됩니다." : mealDraftDirty ? "미저장 수정 내용 있음" : "");
  const stage = mealReviewIsPublished() ? 3 : review?.draft ? 2 : review?.response ? 1 : 0;
  document.querySelectorAll("[data-meal-stage]").forEach((item) => {
    const index = Number(item.dataset.mealStage);
    item.classList.toggle("is-complete", index < stage);
    if (index === stage) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
}

function mealReviewCanAct(action) {
  const review = state.recommendedMealReview;
  if (mealActionPending || mealReviewLoading) return false;
  if (mealReviewStale || !review || (review.request?.requestId || review.request?.id) !== selectedMealRequestId) {
    mealReviewSetMessage("목록에서 요청을 다시 선택해 현재 상태를 확인하세요.", "warn");
    return false;
  }
  if (mealReviewIsReadOnly()) return false;
  if (action !== "copy" && !review.draft?.publicContent) return false;
  if (action === "copy" && (!review.response || mealDraftDirty)) {
    mealReviewSetMessage(mealDraftDirty ? "미저장 수정 내용을 먼저 저장하세요. 작성 요청은 저장된 원본을 기준으로 합니다." : "회원 설문 제출 후 작성 요청을 복사할 수 있습니다.", "warn");
    return false;
  }
  if (action === "publish" && mealPublishNeedsReview) {
    mealReviewSetMessage("직전 공개 요청 결과를 새로고침으로 확인한 뒤 진행하세요. 확인 전에는 다시 공개하지 않습니다.", "warn");
    return false;
  }
  return true;
}

function requireCurrentMealRequest(requestId) {
  const review = state.recommendedMealReview;
  if (mealReviewStale || mealReviewLoading || requestId !== selectedMealRequestId
    || (review?.request?.requestId || review?.request?.id) !== requestId || mealReviewIsReadOnly()) {
    throw new Error("현재 검토 요청을 확인하지 못했습니다. 자료를 다시 조회한 뒤 진행하세요.");
  }
}

function mealGenerationSummary(draft) {
  if (!draft) return "관리자 호출 대기 · 저장된 초안 없음 · 새 AI API 호출 없음";
  const provider = String(draft.provider || "");
  const fallback = provider.startsWith("safe_");
  const label = provider === "operator_assisted" ? "관리자 호출 작성 초안 · Codex 채팅 작성 · 새 AI API 호출 없음"
    : provider === "operator" ? "관리자 직접 작성 초안 · 새 AI API 호출 없음"
    : provider === "gemini" ? "이전 Gemini 생성 초안 · 기록 보존 · 새 AI API 호출 없음"
    : provider === "safe_health_review" ? "기존 건강 주의 초안 · AI 생성 없이 운영자·전문가 검토 대기"
    : fallback ? "기존 기본 초안 · AI 생성 아님 · 새 AI API 호출 없음"
    : "기존 초안 · 생성 출처 확인 필요 · 새 AI API 호출 없음";
  const error = String(draft.generationError || "");
  let action = "";
  if (["gemini_free_tier_identity_unverified", "gemini_free_tier_billing_unverified"].includes(error)) action = "과거 생성 보류: 무료 등급 미확인 · API 재시도 없음";
  else if (error === "gemini_paid_or_unknown_billing_blocked") action = "과거 생성 보류: 무료 사용 조건 미충족 · API 재시도 없음";
  else if (/quota|429|daily.*(?:limit|claimed)/i.test(error)) action = "과거 생성 보류: 무료 한도·일일 시도 제한 · API 재시도 없음";
  else if (error && /^(gemini_|meal_ai_)/.test(error)) action = "과거 AI 생성 보류 기록 · API 재시도 없음";
  else if (error) action = `과거 보류 기록: ${error}`;
  const code = /^(gemini_|meal_ai_)[a-z0-9_]+$/.test(error) ? error : "";
  return [label, provider === "safe_health_review" ? "새 AI API 호출 없음" : "", action, code].filter(Boolean).join(" · ");
}

function mealAnswerLabel(key) {
  return {
    primaryGoal: "식단 목표",
    goalDetail: "목표 상세",
    targetTimeline: "목표 기간",
    wakeTime: "기상 시간",
    sleepTime: "취침 시간",
    sleepQuality: "수면 상태",
    workType: "업무 형태",
    workIntensity: "업무 강도",
    workSchedule: "업무 시간",
    mealBreakWindow: "식사 가능 시간",
    exerciseSchedule: "운동 일정",
    mealsPerDay: "하루 식사 횟수",
    breakfastPattern: "아침 식사",
    mainMealSource: "주된 식사 마련 방식",
    regularMealPattern: "평소 식사",
    snackPattern: "간식·야식·음주",
    lateNightFrequency: "야식",
    eatingOutFrequency: "외식",
    cookingAccess: "식사 준비 환경",
    mealBudget: "식비",
    allergies: "알레르기",
    avoidFoods: "섭취 어려운 음식",
    preferredFoods: "선호 음식",
    alcoholFrequency: "음주 빈도",
    alcoholAmount: "음주량",
    smokingStatus: "흡연",
    medicalConditions: "질환·주의사항",
    healthFlags: "건강상 주의사항",
    schemaVersion: "설문 버전",
    aiProcessingConsent: "AI 처리 동의",
    consentVersion: "동의 문안 버전",
    medications: "복용 약물",
    pregnancyStatus: "임신·수유",
    eatingDisorderHistory: "섭식 관련 치료 경험",
    weekendDifference: "주말 패턴",
    additionalNote: "추가 메모",
  }[key] || key;
}

function renderMealSource(review) {
  setText("mealSurveyState", review?.response ? "제출됨" : "미제출");
  const inbody = review?.inbody;
  const inbodyElement = qs("mealInbodySummary");
  if (inbodyElement) {
    if (!inbody) {
      inbodyElement.innerHTML = `<p class="meal-source-warning">연결된 InBody 측정값이 없습니다. 식단 확정 전 확인하세요.</p>`;
    } else {
      const metrics = [
        ["측정일", inbody.testAt ? formatDate(inbody.testAt) : "-"],
        ["체중", Number.isFinite(Number(inbody.weightKg)) ? `${inbody.weightKg}kg` : "-"],
        ["골격근량", Number.isFinite(Number(inbody.skeletalMuscleMassKg)) ? `${inbody.skeletalMuscleMassKg}kg` : "-"],
        ["체지방률", Number.isFinite(Number(inbody.percentBodyFat)) ? `${inbody.percentBodyFat}%` : "-"],
        ["기초대사량", Number.isFinite(Number(inbody.basalMetabolicRateKcal)) ? `${inbody.basalMetabolicRateKcal}kcal` : "-"],
        ["목표체중", Number.isFinite(Number(inbody.targetWeightKg)) ? `${inbody.targetWeightKg}kg` : "-"],
      ];
      inbodyElement.innerHTML = `<dl class="meal-source-list">${metrics
        .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
        .join("")}</dl>`;
    }
  }
  const answers = review?.response?.answers || {};
  const operatorConsent = answers.aiProcessingConsent === true && answers.consentVersion === "meal-preferences-operator-v1-20261029";
  setText("mealConsentState", !review?.response ? "설문 미제출"
    : `${operatorConsent ? "관리자 검토·작성지원 동의 기록" : answers.aiProcessingConsent === true ? "과거 AI 처리 동의 기록" : answers.consentVersion ? "정보 활용 동의 기록" : "기존 응답 · 동의 기록 미확인"} · 응답·초안 보존 · 동의 이력 자동 무효화 없음`);
  const surveyElement = qs("mealSurveySummary");
  if (surveyElement) {
    const rows = Object.entries(answers)
      .filter(([key, value]) => key !== "consent" && value != null && String(value).trim())
      .map(([key, value]) => [mealAnswerLabel(key), Array.isArray(value) ? value.join(", ") : String(value)]);
    surveyElement.innerHTML = rows.length
      ? `<dl class="meal-answer-list">${rows
          .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
          .join("")}</dl>`
      : `<p>설문 제출 전입니다.</p>`;
  }
}

function mealDayEditorHtml(day, index) {
  const row = day || {};
  const fields = [
    ["breakfast", "아침", row.breakfast],
    ["lunch", "점심", row.lunch],
    ["dinner", "저녁", row.dinner],
    ["snack", "간식", row.snack],
    ["timingTip", "타이밍 팁", row.timingTip],
  ];
  return `<section class="meal-day-editor" data-meal-day="${index}" id="mealDayPanel${index}" role="tabpanel" aria-labelledby="mealDayTab${index}" ${index !== mealEditorDay ? "hidden" : ""}>
    <h4>${index + 1}일차 식단</h4><div class="meal-day-fields">
    ${fields
      .map(
        ([key, label, value]) => `<label><span>${label}</span><textarea rows="2" maxlength="500" data-meal-day-field="${key}" ${["breakfast", "lunch", "dinner"].includes(key) ? "required" : ""}>${escapeHtml(value || "")}</textarea></label>`,
      )
      .join("")}
  </div></section>`;
}

function fillMealDraftForm(draft) {
  const form = qs("mealDraftForm");
  const content = draft?.publicContent;
  setText("mealGenerationStatus", mealGenerationSummary(draft));
  setText("mealDraftProviderLabel", !draft ? "관리자 호출 대기" : draft.provider === "operator_assisted" ? "Codex 채팅 작성" : draft.provider === "operator" ? "관리자 직접 작성" : draft.provider === "gemini" ? "이전 Gemini 초안" : draft.provider?.startsWith("safe_") ? "이전 기본 초안" : "기존 초안");
  setText("mealDraftMeta", draft ? "저장된 초안" : "초안 없음");
  if (!form || !content) {
    if (form) form.hidden = true;
    return;
  }
  form.hidden = false;
  qs("mealTitle").value = content.title || "";
  qs("mealGoal").value = content.goal || "";
  qs("mealSummary").value = content.summary || "";
  qs("mealMetricsSummary").value = content.metricsSummary || "";
  qs("mealPrinciples").value = (content.principles || []).join("\n");
  qs("mealHydration").value = content.hydration || "";
  qs("mealExerciseNutrition").value = content.exerciseNutrition || "";
  qs("mealWeekendStrategy").value = content.weekendStrategy || "";
  qs("mealCaution").value = content.caution || "";
  qs("mealDaysEditor").innerHTML = Array.from({ length: 7 }, (_, index) => mealDayEditorHtml(content.days?.[index], index)).join("");
  qs("mealDayTabs").innerHTML = Array.from({ length: 7 }, (_, index) => `<button type="button" role="tab" id="mealDayTab${index}" aria-controls="mealDayPanel${index}" data-meal-editor-day="${index}">${index + 1}일</button>`).join("");
  selectMealEditorDay(mealEditorDay);
  const reasons = draft.reviewReasons || [];
  qs("mealReviewCheckWrap").hidden = !reasons.length;
  qs("mealReviewAcknowledged").checked = Boolean(draft.reviewAcknowledged);
  const published = mealReviewIsPublished();
  qs("mealDraftMeta").textContent = published
    ? `리포트 공개 · ${formatDate(state.recommendedMealReview.report.publishedAt || state.recommendedMealReview.report.sentAt)}`
    : ["저장된 초안", draft.model || "", draft.revision?.slice(0, 10) || ""].filter(Boolean).join(" · ");
}

function renderRecommendedMealReview(review) {
  state.recommendedMealReview = review;
  const body = qs("mealReviewBody");
  const empty = qs("mealReviewEmpty");
  if (!review) {
    mealReviewSequence += 1;
    mealReviewLoading = false;
    mealReviewStale = true;
    if (body) body.hidden = true;
    if (empty) empty.hidden = false;
    setText("mealReviewTitle", "요청 선택");
    setText("mealReviewMeta", "");
    setText("mealReviewStatus", "대기");
    syncMealReviewControls();
    return;
  }
  if (body) body.hidden = false;
  if (empty) empty.hidden = true;
  const published = mealReviewIsPublished();
  const readOnly = mealReviewIsReadOnly();
  const flow = published ? { label: "리포트 공개", tone: "success" }
    : readOnly ? { label: "읽기 전용", tone: "neutral" }
    : review.draft?.reviewReasons?.length && !review.draft.reviewAcknowledged ? { label: "주의 응답 확인", tone: "danger" }
    : review.draft ? { label: "초안 검토", tone: "warning" }
    : review.response ? { label: "관리자 호출 대기", tone: "active" }
    : { label: "설문 미제출", tone: "neutral" };
  setText("mealReviewTitle", `${review.request?.memberName || "회원"} 추천식단`);
  setText(
    "mealReviewMeta",
    [formatPhoneNumber(review.request?.memberPhone || ""), review.response ? `설문 제출 ${formatDate(review.response.submittedAt)}` : ({
      sent: "설문 요청 발송 기록 · 도달 별도 확인", queued: "설문 요청 발송 대기", template_pending: "설문 요청 템플릿 대기",
      failed: "설문 요청 발송 확인 필요", skipped: "설문 요청 제외", pending: "설문 요청 대기",
    }[review.request?.status] || "설문 미제출")]
      .filter(Boolean)
      .join(" · "),
  );
  const status = qs("mealReviewStatus");
  if (status) {
    status.textContent = flow.label;
    status.className = `pill ${flow.tone}`;
  }
  renderMealSource(review);
  fillMealDraftForm(review.draft);
  setText("mealPublicationState", published
    ? "회원 링크 공개됨 · 알림톡 발송·도달 여부는 별도 발송 기록에서 확인"
    : "회원 링크 미공개 · 초안 저장은 공개·알림톡 발송이 아닙니다.");
  if (published) mealReviewSetMessage("리포트가 공개되어 수정이 잠겼습니다. 회원은 최초 설문 링크에서 확인할 수 있습니다.", "good");
  else if (readOnly) mealReviewSetMessage("리포트 처리 이력이 있어 읽기 전용입니다. 기존 응답·초안·리포트를 유지합니다.");
  else if (!review.response) mealReviewSetMessage("회원 설문 제출을 기다리고 있습니다.", "warn");
  else if (!review.draft) mealReviewSetMessage("설문 제출 완료 · 관리자 호출 대기 · 새 AI API 호출이나 자동 초안 작성은 실행되지 않습니다.", "warn");
  else if ((review.draft.reviewReasons || []).length && !review.draft.reviewAcknowledged) {
    mealReviewSetMessage("주의 응답을 확인하고 체크한 뒤 저장해야 공개할 수 있습니다.", "warn");
  } else mealReviewSetMessage("내용을 수정·저장한 뒤 회원 확인 링크에 공개할 수 있습니다.");
  syncMealReviewControls();
}

async function loadRecommendedMealReview(requestId, { fromAction = false } = {}) {
  if (!requestId || mealActionPending && !fromAction) return false;
  if (mealDraftDirty && !fromAction) {
    mealReviewSetMessage("미저장 수정 내용이 있습니다. 먼저 수정 저장을 완료하세요.", "warn");
    return false;
  }
  const sequence = ++mealReviewSequence;
  if (selectedMealRequestId !== requestId) mealEditorDay = 0;
  selectedMealRequestId = requestId;
  mealReviewLoading = true;
  mealReviewStale = true;
  if (qs("mealOperatorRequestText")) {
    qs("mealOperatorRequestText").value = "";
    qs("mealOperatorRequestText").hidden = true;
  }
  setText("mealReviewTitle", "검토 자료 조회 중");
  setText("mealReviewMeta", "");
  setText("mealReviewStatus", "조회 중");
  qs("mealReviewStatus").className = "pill";
  renderRecommendedMealQueue();
  syncMealReviewControls();
  mealReviewSetMessage("설문, InBody, 식단 초안을 불러오고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const getReview = runtime.httpsCallable(runtime.functionsClient, "getRecommendedMealProgramReview");
    const result = await getReview({ requestId });
    if (sequence !== mealReviewSequence) return false;
    const review = result?.data;
    if (!review?.request || (review.request.requestId || review.request.id) !== requestId) {
      throw new Error("선택한 요청과 검토 자료가 일치하지 않습니다. 새로고침 후 확인하세요.");
    }
    mealReviewStale = false;
    mealDraftDirty = false;
    mealPublishNeedsReview = false;
    renderRecommendedMealReview(review);
    const queued = state.recommendedMealProgramRequests.find((item) => (item.requestId || item.id) === requestId);
    if (queued) {
      Object.assign(queued, review.request);
      if (mealReviewIsPublished()) queued.recommendationStatus = "published";
      renderRecommendedMealQueue();
    }
    qs("recommendedMealReviewPanel")?.querySelectorAll(".meal-source-card").forEach((element) => { element.open = false; });
    return true;
  } catch (error) {
    if (sequence === mealReviewSequence) {
      setText("mealReviewTitle", "검토 자료 확인 필요");
      setText("mealReviewStatus", "조회 실패");
      mealReviewSetMessage(error?.message || "추천식단 검토 자료를 불러오지 못했습니다. 요청을 다시 선택하세요.", "danger");
    }
    return false;
  } finally {
    if (sequence === mealReviewSequence) {
      mealReviewLoading = false;
      syncMealReviewControls();
    }
  }
}

async function handleMealGenerate() {
  if (!mealReviewCanAct("copy")) return;
  const requestId = state.recommendedMealReview?.request?.requestId;
  if (requestId !== selectedMealRequestId || !/^meal-[a-z0-9-]{16,96}$/i.test(requestId || "")) {
    mealReviewSetMessage("정식 요청 ID를 확인하지 못했습니다. 원본을 다시 조회하세요.", "warn");
    return;
  }
  requireCurrentMealRequest(requestId);
  const text = `추천식단 requestId: ${requestId}\n이 Codex 채팅에서 위 정식 요청의 최신 원본 응답과 기존 초안을 확인해 식단 초안(DRAFT)만 작성하고 저장해 주세요. 기존 응답은 보존하고, 저장 직전에 응답 sourceHash와 초안 revision을 재확인해 변경되었으면 중단해 주세요. 승인·공개·발송은 하지 마세요.`;
  const fallback = qs("mealOperatorRequestText");
  if (fallback) { fallback.hidden = true; fallback.value = ""; }
  mealActionPending = "copy";
  syncMealReviewControls();
  try {
    if (!navigator.clipboard?.writeText) throw new Error("clipboard-unavailable");
    await navigator.clipboard.writeText(text);
    mealReviewSetMessage("작성 요청 문구 복사 완료 · 관리자 호출 대기 · 복사만으로 자동 실행·공개·발송되지 않습니다.", "good");
  } catch {
    if (fallback) { fallback.value = text; fallback.hidden = false; fallback.focus(); fallback.select(); fallback.scrollTop = 0; }
    mealReviewSetMessage("자동 복사하지 못했습니다. 선택된 요청 문구를 직접 복사해 이 Codex 채팅에 전달해 주세요. 아직 실행되지 않았습니다.", "warn");
  } finally {
    mealActionPending = "";
    syncMealReviewControls();
  }
}

function collectMealPublicContent() {
  const days = [...document.querySelectorAll("[data-meal-day]")].map((fieldset, index) => {
    const value = (key) => fieldset.querySelector(`[data-meal-day-field="${key}"]`)?.value?.trim() || "";
    return {
      day: index + 1,
      label: `${index + 1}일차`,
      breakfast: value("breakfast"),
      lunch: value("lunch"),
      dinner: value("dinner"),
      snack: value("snack"),
      timingTip: value("timingTip"),
    };
  });
  return {
    title: qs("mealTitle")?.value?.trim() || "",
    summary: qs("mealSummary")?.value?.trim() || "",
    goal: qs("mealGoal")?.value?.trim() || "",
    metricsSummary: qs("mealMetricsSummary")?.value?.trim() || "",
    principles: (qs("mealPrinciples")?.value || "").split("\n").map((value) => value.trim()).filter(Boolean),
    days,
    hydration: qs("mealHydration")?.value?.trim() || "",
    exerciseNutrition: qs("mealExerciseNutrition")?.value?.trim() || "",
    weekendStrategy: qs("mealWeekendStrategy")?.value?.trim() || "",
    caution: qs("mealCaution")?.value?.trim() || "",
  };
}

async function saveMealDraft({ quiet = false, requestId = selectedMealRequestId } = {}) {
  if (!requestId || requestId !== selectedMealRequestId || mealReviewStale) throw new Error("검토할 추천식단 요청을 다시 선택하세요.");
  const review = state.recommendedMealReview;
  const expectedRevision = review?.draft ? review.draft.revision : "";
  const expectedResponseHash = review?.response?.sourceHash;
  if (typeof expectedRevision !== "string" || (review?.draft && !expectedRevision)
    || typeof expectedResponseHash !== "string" || !/^[a-f0-9]{64}$/i.test(expectedResponseHash)) {
    throw new Error("초안 revision 또는 응답 sourceHash를 확인하지 못했습니다. 원본을 다시 조회하세요. 입력 내용은 유지됩니다.");
  }
  const publicContent = collectMealPublicContent();
  const reviewAcknowledged = Boolean(qs("mealReviewAcknowledged")?.checked);
  const runtime = await initFirebase();
  requireCurrentMealRequest(requestId);
  if ((state.recommendedMealReview.draft?.revision ?? "") !== expectedRevision
    || state.recommendedMealReview.response?.sourceHash !== expectedResponseHash) {
    throw new Error("저장 준비 중 원본 응답 또는 초안이 변경되었습니다. 입력 내용을 유지하고 최신 원본과 비교하세요.");
  }
  const saveDraft = runtime.httpsCallable(runtime.functionsClient, "saveRecommendedMealProgramDraft");
  const result = await saveDraft({
    requestId,
    expectedRevision,
    expectedResponseHash,
    publicContent,
    reviewAcknowledged,
  });
  if (result?.data?.ok !== true || result.data.requestId !== requestId) {
    throw new Error("수정 저장 완료를 확인하지 못했습니다. 입력 내용은 유지됩니다. 저장 원본을 확인하세요.");
  }
  if (result.data.draft?.revision && state.recommendedMealReview === review) {
    state.recommendedMealReview.draft = result.data.draft;
  }
  mealDraftDirty = false;
  if (!quiet) mealReviewSetMessage("추천식단 수정 내용을 저장했습니다.", "good");
  return result?.data || {};
}

async function handleMealDraftSubmit(event) {
  event.preventDefault();
  if (!mealReviewCanAct("save") || !mealDraftFormValid()) return;
  const requestId = selectedMealRequestId;
  mealActionPending = "save";
  syncMealReviewControls();
  try {
    await saveMealDraft({ requestId });
    await loadRecommendedMealReview(requestId, { fromAction: true });
  } catch (error) {
    mealReviewSetMessage(error?.message || "추천식단 저장에 실패했습니다.", "danger");
  } finally {
    mealActionPending = "";
    syncMealReviewControls();
  }
}

async function handleMealApproveAndSend() {
  if (!mealReviewCanAct("publish") || !mealDraftFormValid()) return;
  if (!window.confirm("현재 식단을 최종 승인하고 최초 설문 링크에 공개할까요? 공개 후에는 수정할 수 없습니다.")) return;
  const requestId = selectedMealRequestId;
  let publicationAttempted = false;
  mealActionPending = "publish";
  syncMealReviewControls();
  mealReviewSetMessage("최종 수정 내용을 저장하고 승인 revision을 확인하고 있습니다.", "warn");
  try {
    await saveMealDraft({ quiet: true, requestId });
    const runtime = await initFirebase();
    requireCurrentMealRequest(requestId);
    const publish = runtime.httpsCallable(runtime.functionsClient, "operatorPublishRecommendedMealPlan");
    publicationAttempted = true;
    const result = await publish({ requestId, confirmPublish: true });
    const data = result?.data || {};
    const loaded = await loadRecommendedMealReview(requestId, { fromAction: true });
    if (!loaded) mealPublishNeedsReview = true;
    else if (data.status !== "published" || !mealReviewIsPublished()) {
      mealPublishNeedsReview = true;
      mealReviewSetMessage(data.message || "공개 요청 결과와 저장 상태를 함께 확인하지 못했습니다. 새로고침 후 확인하세요.", "danger");
    }
  } catch (error) {
    if (publicationAttempted) mealPublishNeedsReview = true;
    mealReviewSetMessage(error?.message || "추천식단 승인·공개에 실패했습니다.", "danger");
  } finally {
    mealActionPending = "";
    syncMealReviewControls();
  }
}

async function handleMealRefresh(event) {
  event?.preventDefault();
  event?.stopImmediatePropagation();
  if (mealActionPending) return;
  if (mealDraftDirty) {
    mealReviewSetMessage("미저장 수정 내용이 있습니다. 먼저 수정 저장을 완료하세요.", "warn");
    return;
  }
  const requestId = selectedMealRequestId;
  mealReviewSequence += 1;
  mealReviewLoading = false;
  mealReviewStale = true;
  mealActionPending = "refresh";
  syncMealReviewControls();
  try {
    await refresh();
    if (requestId && state.recommendedMealProgramRequests.some((item) => (item.requestId || item.id) === requestId)) {
      await loadRecommendedMealReview(requestId, { fromAction: true });
    } else if (requestId) {
      mealReviewSetMessage("현재 목록에서 요청을 확인하지 못했습니다. 목록과 연결 상태를 확인한 뒤 다시 선택하세요.", "warn");
    }
  } catch (error) {
    mealReviewSetMessage(error?.message || "추천식단 목록을 새로고침하지 못했습니다. 연결 상태를 확인하세요.", "danger");
  } finally {
    mealActionPending = "";
    syncMealReviewControls();
  }
}

function initMealReviewGuards() {
  const form = qs("mealDraftForm");
  if (!form) return;
  const markDirty = () => { mealDraftDirty = true; syncMealReviewControls(); };
  form.addEventListener("input", markDirty);
  form.addEventListener("change", markDirty);
  qs("mealDayTabs")?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-meal-editor-day]");
    if (tab && !tab.disabled) selectMealEditorDay(Number(tab.dataset.mealEditorDay));
  });
  qs("mealDayTabs")?.addEventListener("keydown", (event) => {
    if (!event.target.matches("[data-meal-editor-day]") || event.target.disabled) return;
    const next = { ArrowRight: (mealEditorDay + 1) % 7, ArrowLeft: (mealEditorDay + 6) % 7, Home: 0, End: 6 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectMealEditorDay(next, { focus: true });
  });
  qs("refreshButton")?.addEventListener("click", handleMealRefresh, true);
  window.addEventListener("beforeunload", (event) => {
    if (!mealDraftDirty && !mealActionPending) return;
    event.preventDefault();
    event.returnValue = "";
  });
  document.addEventListener("click", (event) => {
    if (!(mealDraftDirty || mealActionPending) || !event.target.closest("a[href]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    mealReviewSetMessage(mealActionPending ? "진행 중인 작업을 마친 뒤 이동하세요." : "미저장 수정 내용을 먼저 저장하세요.", "warn");
  }, true);
  syncMealReviewControls();
}

function handleMealQueueClick(event) {
  const button = event.target.closest("[data-meal-request-id]");
  if (button) loadRecommendedMealReview(button.dataset.mealRequestId || "");
}

function handleMealFilterClick(event) {
  if (mealActionPending) return;
  const button = event.target.closest("[data-meal-filter]");
  if (!button) return;
  mealQueueFilter = button.dataset.mealFilter || "active";
  document.querySelectorAll("[data-meal-filter]").forEach((item) => item.classList.toggle("is-active", item === button));
  renderRecommendedMealQueue();
  syncMealReviewControls();
}

function setParkingStatus(message, tone = "") {
  const element = qs("parkingStatus");
  if (!element) return;
  element.textContent = message;
  element.className = `form-status ${tone}`.trim();
}

function normalizeCarNumber(value) {
  return String(value || "").replace(/[\s-]/g, "").toUpperCase();
}

function parkingJobNeedsAttention(item) {
  return item.reason !== "no_entry" && !isResolvedOperationalItem(item) &&
    (["manual_review", "failed", "error", "blocked"].includes(item.status) || item.operatorAlertStatus === "failed");
}

function parkingJobStatusLabel(item) {
  if (item.reason === "no_entry") return "입차 미확인";
  return { applied: "할인 적용", already_applied: "적용 확인됨", manual_review: "확인 필요" }[item.reason] ||
    { completed: "완료", succeeded: "완료" }[item.status] || item.status || "pending";
}

function renderParkingDashboard() {
  const vehicleList = qs("parkingVehicleList");
  const jobList = qs("parkingJobList");
  const vehicleCount = qs("parkingVehicleCount");
  const jobCount = qs("parkingJobCount");
  if (!vehicleList && !jobList) return;
  if (readUnavailable("parkingDashboard")) {
    if (vehicleCount) vehicleCount.textContent = "확인 필요";
    if (jobCount) jobCount.textContent = "확인 필요";
    for (const element of [vehicleList, jobList]) if (element) element.innerHTML = '<div class="empty-state">주차 현황을 불러오지 못했습니다.</div>';
    return;
  }
  const vehicles = [...(state.parkingVehicles || [])].sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt));
  const jobs = [...(state.parkingJobs || [])].sort((a, b) => timestampMs(b.updatedAt || b.createdAt) - timestampMs(a.updatedAt || a.createdAt));
  if (vehicleCount) vehicleCount.textContent = `${vehicles.length}대`;
  const todayJobs = jobs.filter((item) => timestampMs(item.updatedAt || item.createdAt) >= todayStartMs(new Date()) || parkingJobNeedsAttention(item));
  const historyJobs = jobs.filter((item) => !todayJobs.includes(item));
  if (jobCount) jobCount.textContent = `오늘·확인 필요 ${todayJobs.length}건`;

  if (vehicleList) {
    vehicleList.innerHTML = vehicles.length
      ? vehicles
          .slice(0, 20)
          .map((item) => {
            const role = item.ownerType === "staff" ? "강사" : item.ownerType === "visitor" ? "방문" : "회원";
            const phone = formatPhoneNumber(item.ownerPhone || "");
            const validDate = item.ownerType === "visitor" && item.validDate ? ` · ${escapeHtml(item.validDate)}` : "";
            const contact = item.ownerType === "visitor" ? "일회성" : phone || "연락처 없음";
            return `
              <div class="status-row">
                <div>
                  <strong>${escapeHtml(item.ownerName || "이름 없음")} · ${escapeHtml(item.carNumber || item.label || "")}</strong>
                  <p>${escapeHtml(role)} · ${escapeHtml(contact)}${validDate} · ${escapeHtml(formatDate(item.updatedAt))}</p>
                </div>
                <div class="parking-row-actions">
                  ${pill(item.status || "active")}
                  <button
                    class="parking-delete-button"
                    type="button"
                    data-parking-vehicle-id="${escapeHtml(item.vehicleId || "")}"
                    aria-label="${escapeHtml(item.ownerName || "등록")} 차량 삭제"
                    title="등록 차량 삭제"
                  >삭제</button>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="empty-state">등록된 차량이 없습니다. 회원·강사는 이름 또는 연락처를, 방문 차량은 차량번호를 입력하세요.</div>`;
  }

  if (jobList) {
    const renderJob = (item) => {
            const name = item.memberName || item.staffName || item.ownerName || item.visitorName || "대상";
            const result = item.result || {};
            const hours =
              result.totalSatisfiedHours || result.appliedHours || item.requestedDiscountHours
                ? `${result.totalSatisfiedHours || result.appliedHours || 0}/${item.requestedDiscountHours || 4}시간`
                : "4시간 요청";
            const reason = item.reason === "no_entry" ? "입차 기록 없음" : item.lastError ||
              ({ applied: "", already_applied: "이미 할인 적용됨" }[item.reason] ?? item.reason ?? "");
            const alertFailure = item.operatorAlertStatus === "failed"
              ? ` · 확인메일 실패: ${item.operatorAlertLastError || "전송 결과 확인 필요"}`
              : "";
            return `
              <div class="status-row">
                <div>
                  <strong>${escapeHtml(name)} · 끝자리 ${escapeHtml(item.carNumberLast4 || "")}</strong>
                  <p>${escapeHtml(hours)} · ${escapeHtml(formatDate(item.updatedAt || item.createdAt))}${reason ? ` · ${escapeHtml(reason)}` : ""}${escapeHtml(alertFailure)}</p>
                </div>
                ${pill(parkingJobStatusLabel(item))}
              </div>
            `;
          };
    jobList.innerHTML = todayJobs.map(renderJob).join("") || `<div class="empty-state">오늘 주차 작업이 없습니다.</div>`;
    if (historyJobs.length) jobList.innerHTML += `<details><summary>이전 내역 ${historyJobs.length}건</summary>${historyJobs.map(renderJob).join("")}</details>`;
  }
}

async function loadParkingDashboard(runtime) {
  if (!qs("parkingRegistrationForm")) return;
  try {
    const getParkingDashboard = runtime.httpsCallable(runtime.functionsClient, "getParkingDashboard");
    const result = await getParkingDashboard({});
    const data = result?.data || {};
    state.parkingVehicles = Array.isArray(data.vehicles) ? data.vehicles : [];
    state.parkingJobs = Array.isArray(data.jobs) ? data.jobs : [];
    state.parkingConfig = data.config || null;
    setReadState("parkingDashboard", "success", { count: state.parkingVehicles.length + state.parkingJobs.length });
    const config = state.parkingConfig;
    if (config?.discountUnitHours && config?.maxAutoDiscountHours) {
      setText("parkingPolicyPill", `${config.discountUnitHours}시간 × ${Math.floor(config.maxAutoDiscountHours / config.discountUnitHours)}계정`);
    }
  } catch (error) {
    state.readWarnings.push({ label: "parkingDashboard", message: error?.message || String(error) });
    setReadState("parkingDashboard", "unavailable", { message: error?.message || String(error) });
    state.parkingVehicles = [];
    state.parkingJobs = [];
    setParkingStatus("주차등록 데이터를 불러오지 못했습니다. 운영자 권한 또는 Functions 배포 상태를 확인하세요.", "danger");
  }
  renderParkingDashboard();
}

function syncParkingVisitorFields() {
  const isVisitor = String(qs("parkingOwnerType")?.value || "member") === "visitor";
  const fields = [
    {
      field: qs("parkingOwnerNameField"),
      input: qs("parkingOwnerName"),
      placeholder: "회원명 또는 강사명",
    },
    {
      field: qs("parkingOwnerPhoneField"),
      input: qs("parkingOwnerPhone"),
      placeholder: "010-0000-0000",
    },
  ];

  fields.forEach(({ field, input, placeholder }) => {
    if (!input) return;
    if (isVisitor) input.value = "";
    input.disabled = isVisitor;
    input.placeholder = isVisitor ? "방문 차량은 입력하지 않음" : placeholder;
    field?.classList.toggle("is-disabled", isVisitor);
  });
}

async function handleParkingVehicleListClick(event) {
  const button = event.target?.closest?.("[data-parking-vehicle-id]");
  if (!button) return;
  const vehicleId = String(button.dataset.parkingVehicleId || "");
  const vehicle = (state.parkingVehicles || []).find((item) => item.vehicleId === vehicleId);
  if (!vehicle) {
    setParkingStatus("삭제할 차량을 목록에서 다시 확인하세요.", "danger");
    return;
  }
  const label = `${vehicle.ownerName || "이름 없음"} · ${vehicle.carNumber || vehicle.label || ""}`;
  if (!window.confirm(`${label} 차량을 삭제할까요?\n향후 자동 주차권 적용 대상에서 제외됩니다.`)) return;

  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "삭제 중";
  setParkingStatus(`${label} 차량을 삭제하고 회원/강사 카드 연결을 정리하고 있습니다.`, "warn");
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("등록 차량 삭제는 운영자 로그인이 필요합니다.");
      setParkingStatus("운영자 로그인 후 다시 시도하세요.", "danger");
      return;
    }
    const removeParkingVehicle = runtime.httpsCallable(runtime.functionsClient, "removeParkingVehicle");
    await removeParkingVehicle({ vehicleId });
    state.parkingVehicles = (state.parkingVehicles || []).filter((item) => item.vehicleId !== vehicleId);
    renderParkingDashboard();
    setParkingStatus(`${label} 차량을 삭제했습니다. 앞으로 자동 주차권을 적용하지 않습니다.`, "good");
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("등록 차량 삭제는 운영자 권한이 필요합니다.");
    setParkingStatus(error?.message || "등록 차량 삭제 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
}

async function handleParkingVehicleSubmit(event) {
  event.preventDefault();
  const ownerType = String(qs("parkingOwnerType")?.value || "member");
  const isVisitor = ownerType === "visitor";
  const ownerName = isVisitor ? "" : String(qs("parkingOwnerName")?.value || "").trim();
  const ownerPhone = isVisitor ? "" : normalizePhone(qs("parkingOwnerPhone")?.value || "");
  const carNumber = normalizeCarNumber(qs("parkingCarNumber")?.value || "");
  const note = String(qs("parkingNote")?.value || "").trim();
  const button = qs("parkingRegisterButton");
  if (ownerType !== "visitor" && !ownerName && !ownerPhone) {
    setParkingStatus("이름 또는 연락처를 입력하세요.", "danger");
    return;
  }
  if (!/\d{4}$/.test(carNumber) || carNumber.length < 6) {
    setParkingStatus("차량번호를 다시 확인하세요. 예: 241고2299", "danger");
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "등록 중";
  }
  setParkingStatus(
    ownerType === "visitor" ? "오늘 방문 차량으로 등록하고 있습니다." : "회원/강사 매칭 후 차량을 등록하고 있습니다.",
    "warn",
  );
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("주차등록은 운영자 로그인이 필요합니다.");
      setParkingStatus("운영자 로그인 후 다시 시도하세요.", "danger");
      return;
    }
    const registerParkingVehicle = runtime.httpsCallable(runtime.functionsClient, "registerParkingVehicle");
    const result = await registerParkingVehicle({ ownerType, ownerName, ownerPhone, carNumber, note });
    const data = result?.data || {};
    const vehicle = data.vehicle || {};
    const matchStatus = String(data.matchStatus || "");
    setParkingStatus(
      isVisitor
        ? `${vehicle.ownerName || ownerName || "방문객"} 방문 차량 등록 완료. 오늘 자동적용 실행을 누르면 주차권 작업이 생성됩니다.`
        : matchStatus === "matched"
        ? `${vehicle.ownerName || ownerName} 차량 등록 완료. 오늘 수업 10분 뒤 자동 적용 대상이 됩니다.`
        : "차량은 등록했지만 회원/강사 매칭은 확인 필요입니다. 이름/연락처를 다시 확인하세요.",
      isVisitor || matchStatus === "matched" ? "good" : "warn",
    );
    qs("parkingCarNumber").value = "";
    qs("parkingNote").value = "";
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("주차등록은 운영자 권한이 필요합니다.");
    setParkingStatus(error?.message || "차량 등록 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "차량 등록";
    }
  }
}

async function handleParkingAutoApplyClick() {
  const button = qs("parkingAutoApplyButton");
  if (button) {
    button.disabled = true;
    button.textContent = "작업 생성 중";
  }
  setParkingStatus("오늘 예약과 오늘 방문 차량을 비교해 주차권 작업을 만들고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("주차권 자동적용은 운영자 로그인이 필요합니다.");
      setParkingStatus("운영자 로그인 후 다시 시도하세요.", "danger");
      return;
    }
    const runParkingAutoApplyNow = runtime.httpsCallable(runtime.functionsClient, "runParkingAutoApplyNow");
    const result = await runParkingAutoApplyNow({});
    const data = result?.data || {};
    const visitorText = data.visitorCandidates ? `, 방문 ${data.visitorCandidates || 0}건` : "";
    setParkingStatus(
      `오늘 후보 ${data.candidates || 0}건${visitorText} 중 새 작업 ${data.created || 0}건, 기존 작업 ${data.existing || 0}건입니다.`,
      "good",
    );
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("주차권 자동적용은 운영자 권한이 필요합니다.");
    setParkingStatus(error?.message || "주차권 자동적용 작업 생성 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "오늘 자동적용 실행";
    }
  }
}

async function handlePricingInquiryAlimtalkSubmit(event) {
  event.preventDefault();
  const phone = normalizePhone(qs("pricingInquiryPhone")?.value || "");
  const memberName = String(qs("pricingInquiryName")?.value || "").trim();
  const note = String(qs("pricingInquiryNote")?.value || "").trim();
  const button = qs("pricingInquirySendButton");
  if (!/^010\d{8}$/.test(phone)) {
    setPricingInquiryStatus("휴대폰 번호를 010으로 시작하는 11자리로 입력하세요.", "danger");
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "발송 확인 중";
  }
  setPricingInquiryStatus("템플릿 승인, 중복 이력, 전화번호를 확인하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("수강료 안내 발송은 운영자 로그인이 필요합니다.");
      setPricingInquiryStatus("운영자 로그인 후 다시 시도하세요.", "danger");
      return;
    }
    const sendPricingInquiry = runtime.httpsCallable(runtime.functionsClient, "operatorSendPricingInquiryAlimtalk");
    const result = await sendPricingInquiry({ phone, memberName, note });
    const data = result?.data || {};
    const status = String(data.status || "");
    const message = String(data.message || "");
    if (status === "deferred") {
      setPricingInquiryStatus(message || "회원 발송 제한시간입니다. 오전 9시 이후 재확인 대기 중입니다.", "warn");
      await refresh();
      return;
    }
    if (status === "sent") {
      setPricingInquiryStatus("수강료 안내 알림톡 발송 완료.", "good");
      qs("pricingInquiryPhone").value = "";
      qs("pricingInquiryName").value = "";
      qs("pricingInquiryNote").value = "";
      await refresh();
      return;
    }
    if (status === "template_pending") {
      setPricingInquiryStatus(`SOLAPI 템플릿 승인 대기 상태입니다. 승인 후 다시 발송하세요. ${message}`, "warn");
      await refresh();
      return;
    }
    if (status === "skipped") {
      setPricingInquiryStatus(message || "중복 발송 차단으로 실제 발송하지 않았습니다.", "warn");
      await refresh();
      return;
    }
    setPricingInquiryStatus(message || "수강료 안내 발송을 완료하지 못했습니다.", "danger");
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("수강료 안내 발송은 운영자 권한이 필요합니다.");
    setPricingInquiryStatus(error?.message || "수강료 안내 발송 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "수강료 안내 발송";
    }
  }
}

async function handleRecommendedMealProgramSubmit(event) {
  event.preventDefault();
  const phone = normalizePhone(qs("recommendedMealPhone")?.value || "");
  const memberName = String(qs("recommendedMealName")?.value || "").trim();
  const note = String(qs("recommendedMealNote")?.value || "").trim();
  const button = qs("recommendedMealSendButton");
  if (!/^010\d{8}$/.test(phone)) {
    setRecommendedMealStatus("회원 휴대폰 번호를 010으로 시작하는 11자리로 입력하세요.", "danger");
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "회원·InBody 확인 중";
  }
  setRecommendedMealStatus("회원카드, 최신 InBody 기록, 템플릿 승인과 중복 이력을 확인하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("추천식단 설문 발송은 운영자 로그인이 필요합니다.");
      setRecommendedMealStatus("운영자 로그인 후 다시 시도하세요.", "danger");
      return;
    }
    const sendRecommendedMeal = runtime.httpsCallable(
      runtime.functionsClient,
      "operatorSendRecommendedMealProgramAlimtalk",
    );
    const result = await sendRecommendedMeal({ phone, memberName, note });
    const data = result?.data || {};
    const status = String(data.status || "");
    const detail = String(data.message || "");
    if (status === "deferred") {
      setRecommendedMealStatus(detail || "회원 발송 제한시간입니다. 오전 9시 이후 재확인 대기 중입니다.", "warn");
      await refresh();
      return;
    }
    if (status === "sent") {
      setRecommendedMealStatus("추천식단 프로그램 설문 알림톡을 발송했습니다.", "good");
      qs("recommendedMealPhone").value = "";
      qs("recommendedMealName").value = "";
      qs("recommendedMealNote").value = "";
      await refresh();
      return;
    }
    if (status === "template_pending") {
      setRecommendedMealStatus(
        "설문 링크 준비는 완료됐지만 SOLAPI 템플릿이 심사 중이라 실제 발송하지 않았습니다.",
        "warn",
      );
      await refresh();
      return;
    }
    if (status === "skipped") {
      setRecommendedMealStatus(detail || "최근 30일 동일 설문 발송 이력이 있어 중복 발송을 차단했습니다.", "warn");
      await refresh();
      return;
    }
    setRecommendedMealStatus(detail || "추천식단 설문 발송을 완료하지 못했습니다.", "danger");
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("추천식단 설문 발송은 운영자 권한이 필요합니다.");
    setRecommendedMealStatus(error?.message || "추천식단 설문 준비 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "추천식단 설문 발송";
    }
  }
}

function setRefundStatus(id, message, tone = "") {
  const element = qs(id);
  if (!element) return;
  element.textContent = message || "";
  element.className = `form-status${tone ? ` ${tone}` : ""}`;
}

function setRefundStep(step) {
  document.querySelectorAll("[data-refund-step]").forEach((item) => {
    const value = Number(item.dataset.refundStep || 0);
    item.classList.toggle("is-active", value === step);
    item.classList.toggle("is-complete", value < step);
  });
}

function refundRequestDate() {
  return qs("refundRequestedAt")?.value || new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function refundPayload() {
  const paidAmount = qs("refundPaidAmount")?.value;
  const money = (id) => {
    const value = qs(id)?.value;
    return value === "" || value == null ? null : Number(value);
  };
  return {
    memberId: refundFlow.member?.memberId || "",
    memberName: refundFlow.member?.memberName || String(qs("refundMemberName")?.value || "").trim(),
    memberPhone: refundFlow.member?.memberPhone || "",
    ticketKey: refundFlow.selectedTicket?.ticketKey || "",
    requestedAt: `${refundRequestDate()}T00:00:00+09:00`,
    paidAmount: paidAmount === "" ? null : Number(paidAmount),
    ticketKind: qs("refundTicketKind")?.value || "count",
    normalUnitAmount: money("refundNormalUnitAmount"),
    giftDeductionAmount: money("refundGiftDeductionAmount"),
    paymentSourceNote: String(qs("refundPaymentSourceNote")?.value || "").trim(),
  };
}

function updateRefundKindFields() {
  const kind = qs("refundTicketKind")?.value || "count";
  if (qs("refundCountFields")) qs("refundCountFields").hidden = kind !== "count";
  if (qs("refundPeriodFields")) qs("refundPeriodFields").hidden = kind !== "period";
  if (qs("refundNormalUnitAmount")) qs("refundNormalUnitAmount").required = kind === "count";
}

function resetRefundPreview() {
  refundFlow.preview = null;
  if (qs("refundUnified")) {
    qs("refundUnified").hidden = true;
    qs("refundUnified").open = false;
    setText("refundUnifiedBody", "");
    setText("refundDocumentFields", "");
  }
  if (qs("refundResult")) qs("refundResult").hidden = true;
  if (qs("refundSendPanel")) qs("refundSendPanel").hidden = true;
  if (qs("refundConfirmCheck")) qs("refundConfirmCheck").checked = false;
  if (qs("refundSendButton")) {
    qs("refundSendButton").disabled = true;
    qs("refundSendButton").textContent = "이폼싸인 환불동의서 발송 요청";
  }
  if (qs("refundSmsButton")) {
    qs("refundSmsButton").disabled = true;
    qs("refundSmsButton").textContent = "SOLAPI 문자 발송 요청";
  }
  setRefundStatus("refundCalculationStatus", "");
  setRefundStatus("refundSendStatus", "");
  setRefundStatus("refundSmsStatus", "");
}

function renderRefundTickets(tickets) {
  const list = qs("refundTicketList");
  if (!list) return;
  const legend = `<legend>환불할 수강권</legend>`;
  if (!tickets.length) {
    list.innerHTML = `${legend}<div class="empty-state">현재 환불 검토 가능한 수강권이 없습니다.</div>`;
    list.hidden = false;
    return;
  }
  list.innerHTML =
    legend +
    tickets
      .map((ticket, index) => {
        const countText = ticket.suggestedTicketKind === "period"
          ? `남은 기간 ${ticket.remainingDays ?? "-"}일 / 총 ${ticket.totalContractDays ?? "-"}일`
          : ticket.totalCount == null || ticket.remainingCount == null
            ? "StudioMate 횟수 원천 확인 필요"
            : `잔여 ${ticket.remainingCount} / 총 ${ticket.totalCount} · 사용 ${ticket.usedCount}`;
        const amountText = ticket.expiredNow
          ? "유효기간 만료"
          : ticket.paymentAmount
            ? formatWon(ticket.paymentAmount)
            : "결제금액 확인 필요";
        const eligibilityWarnings = Array.isArray(ticket.eligibilityWarnings) ? ticket.eligibilityWarnings : [];
        return `
          <label class="refund-ticket-option">
            <input type="radio" name="refundTicket" value="${escapeHtml(ticket.ticketKey)}" ${index === 0 ? "checked" : ""} />
            <span>
              <strong>${escapeHtml(ticket.ticketName)}</strong>
              <small>${escapeHtml(countText)} · ${escapeHtml(shortDate(ticket.expiresAt))}</small>
              ${eligibilityWarnings.length ? `<small class="refund-ticket-warning">${escapeHtml(eligibilityWarnings.join(" · "))}</small>` : ""}
            </span>
            <span class="pill ${ticket.expiredNow ? "danger" : ticket.calculationReady ? "success" : "warning"}">${escapeHtml(amountText)}</span>
          </label>
        `;
      })
      .join("");
  list.hidden = false;
  selectRefundTicket(tickets[0]?.ticketKey || "");
}

function renderRefundCandidates(candidates) {
  const list = qs("refundMemberCandidates");
  if (!list) return;
  const legend = `<legend>회원 후보를 선택하세요</legend>`;
  if (!candidates.length) {
    list.innerHTML = `${legend}<div class="empty-state">현재 유효회원 명단에서 일치하는 이름을 찾지 못했습니다.</div>`;
    list.hidden = false;
    return;
  }
  list.innerHTML = legend + candidates.map((candidate) => `
    <button class="refund-candidate-option" type="button" data-refund-member-id="${escapeHtml(candidate.memberId)}">
      <span>
        <strong>${escapeHtml(candidate.memberName || "이름 미상")}</strong>
        <small>${escapeHtml(candidate.maskedPhone || `010-****-${candidate.phoneLast4 || "----"}`)}</small>
      </span>
      <span>
        <small>활성 수강권 ${Number(candidate.activeTicketCount || 0).toLocaleString("ko-KR")}개</small>
        <small>원천 갱신 ${escapeHtml(formatDate(candidate.sourceUpdatedAt) || "확인 필요")}</small>
      </span>
      <span class="pill">회원 선택</span>
    </button>
  `).join("");
  list.hidden = false;
}

function formatRefundQuantity(value, suffix = "") {
  const numberValue = Number(value);
  return Number.isFinite(numberValue)
    ? `${numberValue.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}${suffix}`
    : "-";
}

function renderRefundUsage(ticket) {
  setText(
    "refundCountUsage",
    `사용 ${formatRefundQuantity(ticket.usedCount, "회")} · 잔여 ${formatRefundQuantity(ticket.remainingCount, "회")} / 총 ${formatRefundQuantity(ticket.totalCount, "회")}`,
  );
  setText(
    "refundPeriodRange",
    ticket.availableFrom && ticket.expiresAt
      ? `${shortDate(ticket.availableFrom)} - ${shortDate(ticket.expiresAt)}`
      : "원천 확인 필요",
  );
  setText("refundPeriodRemaining", formatRefundQuantity(ticket.remainingDays, "일"));
  setText(
    "refundPeriodUsage",
    `잔여 ${formatRefundQuantity(ticket.remainingContractWeeks, "주")} / 총 ${formatRefundQuantity(ticket.suggestedContractWeeks, "주")} · 사용 ${formatRefundQuantity(ticket.usedContractWeeks, "주")}`,
  );
}

function syncRefundPaymentOverride() {
  const paidInput = qs("refundPaidAmount");
  const sourceAmount = Number(refundFlow.selectedTicket?.paymentAmount);
  const currentAmount = Number(paidInput?.value);
  const override = !Number.isFinite(sourceAmount) || !Number.isFinite(currentAmount) || sourceAmount !== currentAmount;
  const note = qs("refundPaymentSourceNote");
  if (note) note.required = override;
  if (override && qs("refundOptionalDetails")) qs("refundOptionalDetails").open = true;
}

function selectRefundTicket(ticketKey) {
  const ticket = refundFlow.tickets.find((item) => item.ticketKey === ticketKey) || null;
  refundFlow.selectedTicket = ticket;
  resetRefundPreview();
  if (!ticket) {
    if (qs("refundCalculationPanel")) qs("refundCalculationPanel").hidden = true;
    return;
  }
  if (qs("refundCalculationPanel")) qs("refundCalculationPanel").hidden = false;
  if (qs("refundPaidAmount")) qs("refundPaidAmount").value = ticket.paymentAmount || "";
  if (qs("refundTicketKind")) qs("refundTicketKind").value = ticket.suggestedTicketKind || "count";
  if (qs("refundNormalUnitAmount")) qs("refundNormalUnitAmount").value = "";
  renderRefundUsage(ticket);
  if (qs("refundGiftDeductionAmount")) qs("refundGiftDeductionAmount").value = "0";
  if (qs("refundPaymentSourceNote")) qs("refundPaymentSourceNote").value = "";
  if (qs("refundOptionalDetails")) qs("refundOptionalDetails").open = !ticket.paymentAmount;
  syncRefundPaymentOverride();
  updateRefundKindFields();
  setRefundStep(2);
  setRefundStatus(
    "refundCalculationStatus",
    ticket.expiredNow
      ? "유효기간이 지난 수강권은 환불할 수 없습니다."
      : ticket.suggestedTicketKind === "count"
        ? "정상 1회 단가를 확인하면 바로 계산할 수 있습니다."
        : "StudioMate 남은 기간을 주 단위로 환산해 바로 계산할 수 있습니다.",
    ticket.expiredNow ? "danger" : "",
  );
}

async function loadRefundMember(memberId) {
  const button = qs("refundLookupButton");
  if (button) {
    button.disabled = true;
    button.textContent = "수강권 확인 중";
  }
  setRefundStatus("refundLookupStatus", "선택한 회원카드와 현재 수강권을 확인하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("환불 처리는 운영자 로그인이 필요합니다.");
      throw new Error("운영자 로그인 후 다시 시도하세요.");
    }
    const callable = runtime.httpsCallable(runtime.functionsClient, "getRefundMemberTickets");
    const result = await callable({ memberId });
    const data = result?.data || {};
    refundFlow = { candidates: [], member: data.member || null, tickets: data.tickets || [], selectedTicket: null, preview: null };
    if (qs("refundMemberCandidates")) qs("refundMemberCandidates").hidden = true;
    if (qs("refundMemberSummary")) {
      qs("refundMemberSummary").hidden = false;
      qs("refundMemberSummary").innerHTML = `
        <strong>${escapeHtml(data.member?.memberName || "회원")} · ${escapeHtml(data.member?.maskedPhone || "연락처 확인됨")}</strong>
        <span>보유 수강권 ${(data.tickets || []).length}개 · 원천 ${escapeHtml(formatDate(data.member?.sourceUpdatedAt) || "확인 필요")}</span>
      `;
    }
    renderRefundTickets(refundFlow.tickets);
    setRefundStatus("refundLookupStatus", "회원과 보유 수강권을 확인했습니다.", "good");
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("환불 처리는 운영자 권한이 필요합니다.");
    setRefundStatus("refundLookupStatus", error?.message || "회원 수강권 조회 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "회원 후보 찾기";
    }
  }
}

async function handleRefundLookup(event) {
  event.preventDefault();
  const memberName = String(qs("refundMemberName")?.value || "").trim();
  const button = qs("refundLookupButton");
  if (memberName.length < 2) {
    setRefundStatus("refundLookupStatus", "회원 이름을 두 글자 이상 입력하세요.", "danger");
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "후보 찾는 중";
  }
  refundFlow = { candidates: [], member: null, tickets: [], selectedTicket: null, preview: null };
  resetRefundPreview();
  if (qs("refundMemberCandidates")) {
    qs("refundMemberCandidates").hidden = true;
    qs("refundMemberCandidates").innerHTML = "<legend>회원 후보를 선택하세요</legend>";
  }
  if (qs("refundMemberSummary")) qs("refundMemberSummary").hidden = true;
  if (qs("refundTicketList")) qs("refundTicketList").hidden = true;
  if (qs("refundCalculationPanel")) qs("refundCalculationPanel").hidden = true;
  setRefundStatus("refundLookupStatus", "유효회원 후보를 확인하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("환불 처리는 운영자 로그인이 필요합니다.");
      throw new Error("운영자 로그인 후 다시 시도하세요.");
    }
    const callable = runtime.httpsCallable(runtime.functionsClient, "getRefundMemberTickets");
    const result = await callable({ memberName });
    const data = result?.data || {};
    refundFlow.candidates = Array.isArray(data.candidates) ? data.candidates : [];
    renderRefundCandidates(refundFlow.candidates);
    setRefundStatus("refundLookupStatus", `${refundFlow.candidates.length.toLocaleString("ko-KR")}명의 후보를 확인했습니다. 회원카드를 선택하세요.`, "good");
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("환불 처리는 운영자 권한이 필요합니다.");
    setRefundStatus("refundLookupStatus", error?.message || "회원 조회 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "회원 후보 찾기";
    }
  }
}

async function handleRefundPreview(event) {
  event.preventDefault();
  const button = qs("refundPreviewButton");
  resetRefundPreview();
  if (button) {
    button.disabled = true;
    button.textContent = "계산 중";
  }
  setRefundStatus("refundCalculationStatus", "서버에서 원천과 산식을 다시 확인하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const callable = runtime.httpsCallable(runtime.functionsClient, "previewRefund");
    const input = refundPayload();
    const result = await callable(input);
    const data = result?.data || {};
    const draft = refundNoticePreview(input, data);
    if (!draft || JSON.stringify(input) !== JSON.stringify(refundPayload())) {
      throw new Error("회원·수강권 또는 계산값이 달라졌습니다. 원본을 확인하고 다시 계산하세요.");
    }
    refundFlow.preview = { ...data, input, requested: new Set() };
    if (qs("refundUnified")) {
      setText("refundDocumentFields", `환불 요청일 ${draft.requestedOn} · 예상 환불금액 ${formatWon(draft.amount)}`);
      setText("refundUnifiedBody", draft.body);
      qs("refundUnified").hidden = false;
    }
    if (data.ticket) {
      refundFlow.selectedTicket = { ...refundFlow.selectedTicket, ...data.ticket };
      renderRefundUsage(refundFlow.selectedTicket);
    }
    const calculation = data.calculation || {};
    setText("refundResultPaid", formatWon(calculation.paidAmount));
    setText("refundResultBalance", formatWon(calculation.remainingBalanceAmount));
    setText("refundResultPenalty", formatWon(calculation.penaltyAmount));
    setText("refundResultUsed", formatWon(calculation.usedAmount));
    setText("refundResultGift", formatWon(calculation.giftDeductionAmount));
    setText("refundResultAmount", formatWon(calculation.refundAmount));
    setText("refundFormula", `산정식 · ${calculation.formula || "-"}`);
    if (qs("refundMessage")) qs("refundMessage").value = calculation.message || "";
    if (qs("refundResult")) qs("refundResult").hidden = false;
    if (qs("refundSendPanel")) qs("refundSendPanel").hidden = false;
    setRefundStep(3);
    setRefundStatus(
      "refundCalculationStatus",
      calculation.requiresReview ? "직접 확인 값이 포함되어 있습니다. 근거와 금액을 한 번 더 확인하세요." : "환불 예상액을 계산했습니다.",
      calculation.requiresReview ? "warn" : "good",
    );
  } catch (error) {
    setRefundStep(2);
    setRefundStatus("refundCalculationStatus", error?.message || "환불 계산 중 오류가 발생했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "환불금액 계산";
    }
  }
}

async function handleRefundSmsSend() {
  const button = qs("refundSmsButton");
  const confirmed = Boolean(qs("refundConfirmCheck")?.checked);
  const preview = refundFlow.preview;
  if (preview?.requested.has("sms")) return;
  const calculationHash = preview?.calculation?.calculationHash || "";
  if (!confirmed || !calculationHash || JSON.stringify(preview.input) !== JSON.stringify(refundPayload())) {
    setRefundStatus("refundSmsStatus", "환불금액을 계산하고 확인란을 선택하세요.", "danger");
    return;
  }
  preview.requested.add("sms");
  if (button) {
    button.disabled = true;
    button.textContent = "문자 발송 작업 등록 중";
  }
  setRefundStatus("refundSmsStatus", "현재 원천과 계산값을 다시 확인하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    if (preview !== refundFlow.preview || !qs("refundConfirmCheck")?.checked) {
      preview.requested.delete("sms");
      if (preview === refundFlow.preview) {
        button.textContent = "SOLAPI 문자 발송 요청";
        setRefundStatus("refundSmsStatus", "확인이 해제되어 요청을 중단했습니다.", "warn");
      }
      return;
    }
    const callable = runtime.httpsCallable(runtime.functionsClient, "queueRefundStudioMateSms");
    const result = await callable({ ...preview.input, calculationHash, confirmed: true });
    if (preview !== refundFlow.preview) return;
    const data = result?.data || {};
    const duplicate = ["sms_already_sent", "sms_duplicate_blocked"].includes(data.status);
    setRefundStatus(
      "refundSmsStatus",
      data.status === "sms_already_sent"
        ? "같은 계산값의 문자가 이미 발송되어 중복 요청을 차단했습니다."
        : data.status === "sms_duplicate_blocked"
          ? "같은 계산값의 문자 작업이 이미 진행 중입니다. 최근 처리 상태를 확인하세요."
          : data.status === "sms_queued"
            ? "SOLAPI 문자 발송 대기에 등록했습니다. 접수 여부는 처리 내역에서 확인하세요."
            : "문자 요청 결과가 불명확합니다. 재발송하지 말고 원본을 확인하세요.",
      duplicate || data.status !== "sms_queued" ? "warn" : "good",
    );
    if (button) button.textContent = data.status === "sms_queued" ? "문자 발송 대기" : "처리 내역 확인";
    await refresh();
  } catch (error) {
    if (preview !== refundFlow.preview) return;
    setText("refundSmsButton", "처리 내역 확인");
    setRefundStatus("refundSmsStatus", error?.message || "문자 요청 결과가 불명확합니다. 재발송하지 말고 원본을 확인하세요.", "danger");
  }
}

async function handleRefundCopy() {
  const text = qs("refundMessage")?.value || "";
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    setRefundStatus("refundCalculationStatus", "회원 안내 문구를 복사했습니다.", "good");
  } catch {
    qs("refundMessage")?.select();
    setRefundStatus("refundCalculationStatus", "안내 문구를 선택했습니다. 복사해 사용하세요.", "warn");
  }
}

async function handleRefundSend() {
  const button = qs("refundSendButton");
  const confirmed = Boolean(qs("refundConfirmCheck")?.checked);
  const preview = refundFlow.preview;
  if (preview?.requested.has("agreement")) return;
  const calculationHash = preview?.calculation?.calculationHash || "";
  if (!confirmed || !calculationHash || JSON.stringify(preview.input) !== JSON.stringify(refundPayload())) {
    setRefundStatus("refundSendStatus", "환불금액을 계산하고 확인란을 선택하세요.", "danger");
    return;
  }
  preview.requested.add("agreement");
  if (button) {
    button.disabled = true;
    button.textContent = "발송 작업 등록 중";
  }
  setRefundStatus("refundSendStatus", "이폼싸인 환불동의서 발송 작업을 등록하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    if (preview !== refundFlow.preview || !qs("refundConfirmCheck")?.checked) {
      preview.requested.delete("agreement");
      if (preview === refundFlow.preview) {
        button.textContent = "이폼싸인 환불동의서 발송 요청";
        setRefundStatus("refundSendStatus", "확인이 해제되어 요청을 중단했습니다.", "warn");
      }
      return;
    }
    const callable = runtime.httpsCallable(runtime.functionsClient, "sendRefundAgreement");
    const result = await callable({ ...preview.input, calculationHash, confirmed: true });
    if (preview !== refundFlow.preview) return;
    const data = result?.data || {};
    const duplicate = data.status === "duplicate_blocked";
    const queued = data.status === "agreement_queued";
    setRefundStatus(
      "refundSendStatus",
      duplicate
        ? "동일 계산값의 환불동의서 작업이 이미 있어 중복 등록을 차단했습니다."
        : queued
          ? "환불동의서 발송 대기에 등록했습니다. 발송 결과는 최근 처리에서 확인할 수 있습니다."
          : "서명 요청 결과가 불명확합니다. 재발송하지 말고 이폼싸인에서 확인하세요.",
      queued ? "good" : "warn",
    );
    setText("refundSendButton", queued ? "발송 대기" : "처리 내역 확인");
    await refresh();
  } catch (error) {
    if (preview !== refundFlow.preview) return;
    setText("refundSendButton", "처리 내역 확인");
    setRefundStatus("refundSendStatus", error?.message || "서명 요청 결과가 불명확합니다. 재발송하지 말고 원본을 확인하세요.", "danger");
  }
}

function renderRefundCases() {
  const list = qs("refundCaseList");
  if (!list) return;
  if (readUnavailable("refundCases")) {
    setText("refundCaseCount", "조회 실패");
    list.textContent = "처리 이력을 확인할 수 없습니다. 다시 요청하지 말고 원본 기록을 확인하세요.";
    return;
  }
  const cases = [...(state.refundCases || [])].sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt));
  setText("refundCaseCount", cases.length > 20 ? `20건 표시 / 조회 ${cases.length}건` : `${cases.length}건`);
  list.innerHTML = cases.length
    ? cases.slice(0, 20).map((item) => {
        const stages = refundProgress(item, timestampMs);
        const estimate = stages[0][1] === "예상액 산정" ? formatWon(item.calculation.refundAmount) : "확인 필요";
        const warning = stages.slice(0, 3).some(([, value]) => value.includes("확인 필요"));
        return `
          <div class="refund-record">
            <div>
              <strong>${escapeHtml(item.memberName || "회원")} · ${escapeHtml(item.ticketName || "수강권")}</strong>
              <p>끝자리 ${escapeHtml(item.memberPhoneLast4 || "-")} · 예상 환불 ${escapeHtml(estimate)} · ${escapeHtml(formatDate(item.updatedAt))}</p>
            </div>
            <dl class="refund-progress">${stages.map(([title, value]) =>
              `<div><dt>${title}</dt><dd${value.includes("확인 필요") ? " data-review" : ""}>${value}</dd></div>`
            ).join("")}</dl>
            ${warning ? "<p>재발송하지 말고 해당 문자 또는 서명 요청의 원본 기록을 확인하세요.</p>" : ""}
          </div>`;
      }).join("")
    : '<div class="empty-state">처리 이력이 없습니다.</div>';
}

function formatPhoneForDisplay(value) {
  return normalizePhone(value).replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3");
}

function lessonTypeLabel(value) {
  const type = String(value || "").toLowerCase();
  if (type.includes("semi")) return "세미";
  if (type.includes("private") || type.includes("개인") || type.includes("프라이빗")) return "프라이빗";
  if (type.includes("group") || type.includes("그룹")) return "그룹";
  return value || "수업";
}

function lessonStatusTone(item) {
  const count = toNumber(item.reservationCount);
  const capacity = toNumber(item.capacity);
  if (capacity && count >= capacity) return "success";
  if (capacity && count <= 1 && String(item.lessonType || "").toLowerCase().includes("group")) return "warning";
  return "active";
}

function activeBookingForLesson(item) {
  const status = String(item.appStatus || item.bookingStatus || item.status || "").toLowerCase();
  const sourceStatus = String(item.sourceStatus || item.reconcileStatus || "").toLowerCase();
  if (["cancel", "canceled", "cancelled", "deleted", "inactive", "wait", "waiting", "취소", "대기"].includes(status)) return false;
  if (
    [
      "missing_from_latest_reservation_import",
      "superseded_by_latest_reservation_import",
      "duplicate",
      "취소",
      "대기",
    ].includes(sourceStatus)
  ) {
    return false;
  }
  return item.active !== false;
}

function lessonBookingStart(item) {
  return item.lectureStartAt || item.startsAt || item.startAt || `${item.lectureDate || item.date || ""} ${item.startTime || "00:00"}`;
}

function lessonOccurrenceKey(item) {
  const lectureId = String(item.lectureId || "").trim();
  const lessonDate = dateKey(lessonBookingStart(item)) || item.lectureDate || item.date;
  const lessonTime = item.startTime || compactDateTime(lessonBookingStart(item));
  return [
    lectureId ? `lecture:${lectureId}` : "lecture:unknown",
    lessonDate,
    lessonTime,
    item.staffId || item.staffName || item.instructorName,
    item.lectureTitle || item.lessonTitle || item.title,
  ]
    .filter(Boolean)
    .join("|");
}

function deriveLessonOccurrencesFromBookings(bookings = []) {
  const grouped = new Map();
  for (const booking of studioItems(bookings).filter(activeBookingForLesson)) {
    const key = lessonOccurrenceKey(booking);
    if (!key) continue;
    const current = grouped.get(key) || {
      id: key,
      studioId: booking.studioId || STUDIO_ID,
      startsAt: lessonBookingStart(booking),
      lessonDate: booking.lectureDate || booking.lessonDate || booking.date,
      lessonTitle: booking.lectureTitle || booking.lessonTitle || booking.title || "수업명 없음",
      staffId: booking.staffId || "",
      staffName: booking.staffName || booking.instructorName || "강사 미지정",
      lessonType: booking.lessonType || booking.ticketClassType || normalizedLessonKind(booking),
      roomName: booking.roomName || booking.room || "",
      capacity: toNumber(booking.capacity || booking.maxCapacity || booking.lectureCapacity),
      reservationCount: 0,
      sourceKind: "bookings",
      sourceUpdatedAt: booking.sourceUpdatedAt || booking.syncedAt || booking.updatedAt,
    };
    current.reservationCount += 1;
    if (timestampMs(booking.sourceUpdatedAt || booking.syncedAt || booking.updatedAt) > timestampMs(current.sourceUpdatedAt)) {
      current.sourceUpdatedAt = booking.sourceUpdatedAt || booking.syncedAt || booking.updatedAt;
    }
    grouped.set(key, current);
  }
  return [...grouped.values()];
}

function normalizedLessonKind(item) {
  const text = [
    item?.lessonType,
    item?.ticketClassType,
    item?.ticketType,
    item?.lectureTitle,
    item?.lessonTitle,
    item?.title,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (["private", "semi", "프라이빗", "세미", "개인", "1:1"].some((token) => text.includes(token))) return "private";
  if (["group", "그룹"].some((token) => text.includes(token))) return "group";
  return "other";
}

function renderLessonRow(item) {
  const startsAt = item.startsAt || item.lessonDate || item.startAt;
  const title = item.lessonTitle || item.lectureTitle || item.title || "수업명 없음";
  const staff = item.staffName || item.instructorName || "강사 미지정";
  const count = toNumber(item.reservationCount);
  const capacity = toNumber(item.capacity);
  const room = item.roomName || item.room || "";
  const source = item.sourceKind || "source";
  return `
    <div class="status-row">
      <div>
        <strong>${escapeHtml(compactDateTime(startsAt))} · ${escapeHtml(title)}</strong>
        <p>${escapeHtml(staff)} · ${escapeHtml(lessonTypeLabel(item.lessonType))}${room ? ` · ${escapeHtml(room)}` : ""}</p>
        <p>예약 ${count.toLocaleString("ko-KR")}${capacity ? ` / 정원 ${capacity.toLocaleString("ko-KR")}` : ""} · ${escapeHtml(source)}</p>
      </div>
      ${pill(lessonStatusTone(item))}
    </div>
  `;
}

function renderLessons(lessons, reservations, deletedLogs) {
  if (!qs("lessonsTodayList")) return;
  const bookingsState = readState("bookings");
  if (readUnavailable("bookings")) {
    ["lessonsTodayCount", "lessonsWeekCount", "lessonsGroupCount", "lessonsPrivateCount"].forEach((id) => setText(id, "-"));
    setPillText("lessonsTodayStatus", "blocked");
    setPillText("lessonsInstructorStatus", "blocked");
    qs("lessonsTodayList").innerHTML = `<div class="empty-state error-state">예약 원본을 읽지 못했습니다. 0건으로 판단하지 말고 권한과 동기화 상태를 확인하세요.</div>`;
    qs("lessonsInstructorList").innerHTML = `<div class="empty-state error-state">예약 원본 연결 후 강사별 수업을 표시합니다.</div>`;
    qs("lessonsSourceList").innerHTML = `<div class="empty-state error-state">${escapeHtml(bookingsState.message || "bookings 읽기 실패")}</div>`;
    return;
  }
  const bookingLessons = deriveLessonOccurrencesFromBookings(reservations);
  const items = bookingLessons
    .filter((item) => timestampMs(item.startsAt || item.lessonDate || item.startAt))
    .sort((a, b) => timestampMs(a.startsAt || a.lessonDate || a.startAt) - timestampMs(b.startsAt || b.lessonDate || b.startAt));
  const now = new Date();
  const todayLessons = items.filter((item) => dateKey(item.startsAt || item.lessonDate || item.startAt) === dateKey(now));
  const weekLessons = items.filter((item) => isWithinDays(item.startsAt || item.lessonDate || item.startAt, now, 7));
  const groupLessons = todayLessons.filter((item) => normalizedLessonKind(item) === "group");
  const privateLessons = todayLessons.filter((item) => normalizedLessonKind(item) === "private");
  const reservationItems = studioItems(reservations);
  const deletedItems = studioItems(deletedLogs);

  setText("lessonsTodayCount", formatCount(todayLessons.length, "개"));
  setText("lessonsWeekCount", formatCount(weekLessons.length, "개"));
  setText("lessonsGroupCount", formatCount(groupLessons.length, "개"));
  setText("lessonsPrivateCount", formatCount(privateLessons.length, "개"));
  setPillText("lessonsTodayStatus", todayLessons.length ? "active" : "warning");
  setPillText("lessonsInstructorStatus", weekLessons.length ? "success" : "warning");
  setPillText("lessonsDeletedStatus", deletedItems.length ? "active" : "warning");

  const todayList = qs("lessonsTodayList");
  if (todayList) {
    todayList.innerHTML = todayLessons.length
      ? todayLessons.slice(0, 12).map(renderLessonRow).join("")
      : `<div class="empty-state">오늘 기준 수업이 없습니다. 가져온 데이터 기간 또는 처리 상태를 확인하세요.</div>`;
  }

  const byInstructor = new Map();
  weekLessons.forEach((item) => {
    const staff = item.staffName || item.instructorName || "강사 미지정";
    const current = byInstructor.get(staff) || { count: 0, reservations: 0, group: 0, private: 0 };
    current.count += 1;
    current.reservations += toNumber(item.reservationCount);
    const type = normalizedLessonKind(item);
    if (type === "private") current.private += 1;
    else if (type === "group") current.group += 1;
    byInstructor.set(staff, current);
  });
  const instructorList = qs("lessonsInstructorList");
  if (instructorList) {
    const rows = [...byInstructor.entries()].sort((a, b) => b[1].count - a[1].count);
    instructorList.innerHTML = rows.length
      ? rows
          .map(
            ([staff, row]) => `
              <div class="status-row">
                <div>
                  <strong>${escapeHtml(staff)}</strong>
                  <p>이번주 ${row.count.toLocaleString("ko-KR")}개 · 그룹 ${row.group.toLocaleString("ko-KR")} · 프라이빗 ${row.private.toLocaleString("ko-KR")}</p>
                  <p>예약 합계 ${row.reservations.toLocaleString("ko-KR")}명</p>
                </div>
                ${pill("success")}
              </div>
            `,
          )
          .join("")
      : `<div class="empty-state">이번주 강사별 수업 집계가 없습니다.</div>`;
  }

  const sourceList = qs("lessonsSourceList");
  if (sourceList) {
    const sourceKinds = [...new Set(weekLessons.map((item) => item.sourceKind).filter(Boolean))];
    const sourceUpdatedAt = Math.max(...items.map((item) => timestampMs(item.sourceUpdatedAt || item.updatedAt)), 0);
    sourceList.innerHTML = `
      <div class="status-row">
        <div>
          <strong>예약 원본에서 수업 ${items.length.toLocaleString("ko-KR")}개 구성</strong>
          <p>이번주 ${weekLessons.length.toLocaleString("ko-KR")}개 · 예약 행 ${reservationItems.length.toLocaleString("ko-KR")}개 · ${escapeHtml(sourceAgeText(sourceUpdatedAt))}</p>
          <p>${escapeHtml(sourceKinds.join(", ") || "bookings")}</p>
        </div>
        ${pill(items.length ? "success" : "warning")}
      </div>
    `;
  }

  const deletedList = qs("lessonsDeletedList");
  if (deletedList) {
    deletedList.innerHTML = deletedItems.length
      ? deletedItems.slice(0, 8).map(renderLessonRow).join("")
      : `
        <div class="status-row">
          <div>
            <strong>삭제 수업 로그 미수집</strong>
            <p>삭제 수업 로그가 비어 있어 인원미달 폐강과 시간표 조정을 자동 분류하지 않습니다.</p>
          </div>
          ${pill("warning")}
        </div>
      `;
  }
}

function renderMiniList(id, items, options = {}) {
  const list = qs(id);
  if (!list) return;
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">${escapeHtml(options.empty || "표시할 기록이 없습니다.")}</div>`;
    return;
  }
  list.innerHTML = items
    .map((item) => {
      const title = options.title?.(item) || item.name || item.title || item.ticketName || item.id;
      const detail = options.detail?.(item) || item.summary || item.status || item.memo || item.id;
      const status = options.status?.(item);
      return `
        <div class="status-row">
          <div>
            <strong>${escapeHtml(title)}</strong>
            <p>${escapeHtml(detail)}</p>
          </div>
          ${status ? pill(status) : ""}
        </div>
      `;
    })
    .join("");
}

async function renderMemberCareLink(container, id, name, qualityBlocked) {
  if (!container || document.documentElement.dataset.coreAccess !== "manager") return;
  const note = document.createElement("span");
  note.className = "member-care-note";
  container.replaceChildren(note);
  const blocked = "StudioMate 회원 원본 확인 필요";
  if (!id || qualityBlocked || !["success", "empty"].includes(readState("dataQualityIssues").status) ||
      !/^[1-9]\d{0,63}$/.test(id)) {
    note.textContent = blocked;
    return;
  }
  // The dashboard samples recent issues. Check just the selected member independently.
  note.textContent = "회원 원본 확인 중";
  try {
    const { db, or, where, collection, query, limit, getDocsFromServer } = state.firebaseRuntime;
    const matches = [where("memberId", "==", id), where("profileId", "==", id)];
    if (Number.isSafeInteger(Number(id))) {
      matches.push(where("memberId", "==", Number(id)), where("profileId", "==", Number(id)));
    }
    if (name) matches.push(where("memberName", "==", name), where("name", "==", name));
    const result = await getDocsFromServer(query(collection(db, "dataQualityIssues"), or(...matches), limit(1)));
    if (!result.empty || result.metadata.fromCache || result.metadata.hasPendingWrites) {
      note.textContent = blocked;
      return;
    }
  } catch {
    note.textContent = blocked;
    return;
  }
  if (!note.isConnected || document.documentElement.dataset.coreAccess !== "manager") return;
  container.innerHTML = `<div class="member-care">
    <a href="https://arcpilates.studiomate.kr/users/detail?id=${id}" target="_blank" rel="noopener noreferrer">StudioMate 회원 상세 열기 <span>(새 탭)</span></a>
    <span class="member-care-note">열린 화면에서 ‘AI 회원케어’ 탭 선택</span>
  </div>`;
}

function renderMemberDetail(detail) {
  if (!qs("memberDetailName")) return;
  const care = qs("memberDetailCare");
  care?.replaceChildren();
  const warnings = qs("memberDetailWarnings");
  if (warnings) warnings.hidden = true;
  if (detail?.missingId) {
    setText("memberDetailName", "회원 선택 필요");
    setText("memberDetailSubtitle", "Members 목록에서 회원을 선택하면 상세 정보를 표시합니다.");
    return;
  }
  if (detail?.missing) {
    setText("memberDetailName", "회원 문서 없음");
    setText("memberDetailSubtitle", `${detail.id} 회원 문서를 찾지 못했습니다.`);
    return;
  }

  const profile = detail?.profile || {};
  const member = { ...(detail?.card || {}), ...(detail?.member || {}), ...profile };
  const summary = detail?.summary || {};
  const merged = {
    ...detail?.card,
    ...(detail?.member || {}),
    ...summary,
    ...profile,
    currentTicketsSummary: hasProfileActiveTicketsField(profile)
      ? profileActiveTickets(profile)
      : summary.currentTicketsSummary || detail?.card?.currentTicketsSummary || detail?.member?.currentTicketsSummary || [],
  };
  const signals = merged.signals || detail?.card?.signals || [];
  const tickets = hasProfileActiveTicketsField(profile) ? profileActiveTickets(profile) : detail?.tickets?.length ? detail.tickets : merged.currentTicketsSummary || [];
  const activeTicketCount = hasProfileActiveTicketsField(profile) ? tickets.length : toNumber(member.activeTicketCount || tickets.length);
  const purchases = purchaseRowsWithProfileTickets(detail?.purchases?.length ? detail.purchases : merged.recentPurchases || [], profile);
  const bookings = detail?.bookings?.length ? detail.bookings : merged.recentBookings || [];
  const memos = detail?.memos?.length ? detail.memos : merged.recentMemos || [];
  const alimtalkLogs = detail?.alimtalkLogs?.length ? detail.alimtalkLogs : merged.recentAlimtalk || [];
  const tags = detail?.tags?.length ? detail.tags : merged.tags || [];
  const relatedIssues = state.qualityIssues.filter((item) => {
    const target = [item.memberId, item.memberName, item.name, item.profileId].filter(Boolean).join(" ");
    return target.includes(member.memberId || detail?.id || "") || target.includes(member.name || member.memberName || "");
  });
  const openSignals = signals.filter((signal) => {
    const level = typeof signal === "string" ? "" : signal.level || signal.severity;
    return ["critical", "danger", "error", "warning", "warn"].includes(String(level || "").toLowerCase());
  });

  setText("memberDetailName", member.name || member.memberName || detail?.id || "회원");
  setText(
    "memberDetailSubtitle",
    `${member.memberId || detail?.id || "-"} · ${member.phoneLast4 ? `끝자리 ${member.phoneLast4}` : "전화번호 요약 없음"} · ${statusLabel(member.status || "active")}`,
  );
  setText("memberDetailRevenue", formatManwon(toNumber(member.totalRevenue)));
  setText("memberDetailTickets", formatCount(activeTicketCount, "개"));
  setText("memberDetailBookings", formatCount(member.bookingCount || bookings.length));
  setText("memberDetailRecentVisit", compactDateTime(member.recentVisitAt));
  setText("memberDetailRegisteredAt", shortDate(member.registeredAt));
  setText("memberDetailUpdatedAt", formatDate(member.updatedAt || summary.updatedAt));
  setText("memberDetailMemoCount", formatCount(memos.length));
  setText("memberDetailAlimtalkCount", formatCount(alimtalkLogs.length));
  setText("memberDetailQualityCount", formatCount(relatedIssues.length));

  const qualityBlocked = relatedIssues.length > 0;
  if (care && detail?.id) {
    renderMemberCareLink(care, profile.careMemberId === detail.id ? detail.id : "", member.name || member.memberName, qualityBlocked);
  }
  const notes = [];
  if (!detail || readUnavailable("dataQualityIssues")) notes.push("회원 정보 또는 품질 이슈를 불러오지 못했습니다.");
  if (relatedIssues.length) notes.push("전화번호, 임시 ID, 중복 기록 여부를 확인하기 전에는 외부 실행으로 넘기지 않습니다.");
  if (openSignals.length) notes.push(`주의 신호 ${openSignals.length}개 · 수강권, 메모, 알림톡 상태를 확인하세요.`);
  if (detail && !activeTicketCount) notes.push("활성 수강권 요약 없음 · 상담, 미등록, 만료 여부를 확인하세요.");
  if (warnings && notes.length) {
    setPillText("memberDetailPrimaryActionTone", "warning");
    setText("memberDetailPrimaryAction", relatedIssues.length ? "품질 이슈 먼저 확인" : "확인 필요");
    setText("memberDetailPrimaryActionNote", notes.join(" "));
    warnings.hidden = false;
  }

  const signalList = qs("memberDetailSignals");
  if (signalList) {
    signalList.innerHTML = signals.length
      ? signals
          .map((signal) => {
            const label = typeof signal === "string" ? signal : signal.label || signal.type || "신호";
            const tone = signalTone(typeof signal === "string" ? "" : signal.level || signal.severity);
            return `<span class="pill ${tone}">${escapeHtml(label)}</span>`;
          })
          .join("")
      : `<span class="pill">신호 없음</span>`;
  }

  const nextList = qs("memberDetailNextList");
  if (nextList) {
    const id = member.memberId || detail?.id;
    const links = [
      { title: "알림톡 이력 확인", detail: "최근 후보/발송 로그와 템플릿 상태를 함께 봅니다.", href: "../../messages/", status: "active" },
      { title: "원본 품질 확인", detail: "중복, 임시 ID, name-only match 여부를 확인합니다.", href: "../../imports/", status: relatedIssues.length ? "warning" : "active" },
      { title: "경영 맥락 확인", detail: "매출 상위/ACM 후보/장기회원 판단 흐름과 연결합니다.", href: "../../business/", status: toNumber(member.totalRevenue) ? "success" : "active" },
      { title: "회원 목록으로 돌아가기", detail: id ? `${id} 기준 검색/비교를 이어갑니다.` : "다른 회원을 검색합니다.", href: "../", status: "active" },
    ];
    nextList.innerHTML = links
      .map(
        (row) => `
          <a class="status-row status-link" href="${row.href}">
            <div><strong>${escapeHtml(row.title)}</strong><p>${escapeHtml(row.detail)}</p></div>
            ${pill(row.status)}
          </a>
        `,
      )
      .join("");
  }

  renderMiniList("memberDetailTicketsList", tickets, {
    empty: "현재 수강권 요약이 없습니다.",
    title: (item) => item.ticketName || item.name || item.id,
    detail: (item) => {
      const remain = item.remainingCount ?? item.remaining ?? item.remainCount;
      const max = item.maxCount ?? item.totalCount ?? "";
      const expires = item.expiresAt || item.expireAt || item.endAt || item.expiryDate;
      return [
        `잔여 ${remain ?? "-"}${max ? ` / ${max}` : ""}`,
        expires ? `만료 ${shortDate(expires)}` : "",
        item.predictedDepletionDate ? `예상 소진 ${item.predictedDepletionDate}` : "",
        item.classType || item.status || "",
      ]
        .filter(Boolean)
        .join(" · ");
    },
    status: (item) => item.status || item.ticketStatus,
  });
  renderMiniList("memberDetailPurchasesList", purchases, {
    empty: "최근 구매/수강권 이력이 없습니다.",
    title: (item) => item.ticketName || item.productName || item.name || item.id,
    detail: (item) => {
      const amount = toNumber(item.amountTotal ?? item.price ?? item.amount ?? item.revenue);
      return [shortDate(item.paymentDate || item.purchasedAt || item.createdAt), amount ? formatManwon(amount) : ""].filter(Boolean).join(" · ");
    },
    status: (item) => item.status || item.ticketStatus || item.paymentMethod || item.category,
  });
  renderMiniList("memberDetailBookingsList", bookings, {
    empty: "최근 예약/출석 이력이 없습니다.",
    title: (item) => item.lessonTitle || item.lectureTitle || item.ticketName || item.id,
    detail: (item) =>
      [shortDate(item.lessonDate || item.startsAt || item.startAt), item.startTime, item.staffName || item.instructorName]
        .filter(Boolean)
        .join(" · "),
    status: (item) => item.attendanceStatus || item.status,
  });
  renderMiniList("memberDetailMemosList", memos, {
    empty: "최근 메모가 없습니다.",
    title: (item) => item.title || item.memoType || item.authorName || "메모",
    detail: (item) => item.memo || item.content || item.text || shortDate(item.createdAt),
    status: (item) => item.syncStatus || item.status,
  });
  renderMiniList("memberDetailAlimtalkList", alimtalkLogs, {
    empty: "최근 알림톡 기록이 없습니다.",
    title: (item) => alimtalkTemplateTitle(item),
    detail: (item) =>
      [shortDate(item.sentAt || item.createdAt), humanizeAlimtalkTemplateText(item.reason || item.message || item.managementNumber)]
        .filter(Boolean)
        .join(" · "),
    status: (item) => item.status || item.sendStatus,
  });

  const tagList = qs("memberDetailTagsList");
  if (tagList) {
    const values = tags
      .map((tag) => (typeof tag === "string" ? tag : tag.label || tag.name || tag.tag || tag.id))
      .filter(Boolean)
      .slice(0, 24);
    tagList.innerHTML = values.length
      ? values.map((tag) => `<span class="pill">${escapeHtml(tag)}</span>`).join("")
      : `<span class="pill">태그 없음</span>`;
  }

  renderMiniList("memberDetailQualityList", relatedIssues, {
    empty: readUnavailable("dataQualityIssues") ? "품질 이슈 조회 실패" : "이 회원과 직접 연결된 열린 품질 이슈가 없습니다.",
    title: (item) => item.title || item.issueType || item.id,
    detail: (item) => [item.summary || item.description || "상세 기록 없음", qualityActionText(item)].filter(Boolean).join(" · "),
    status: (item) => item.severity || item.status,
  });
}

function signalTone(value) {
  const level = String(value || "").toLowerCase();
  if (["critical", "danger", "error"].includes(level)) return "danger";
  if (["warning", "warn"].includes(level)) return "warn";
  if (["good", "success", "healthy"].includes(level)) return "good";
  return "";
}

function privateProgressStatus(value) {
  const status = String(value || "").toLowerCase();
  if (timestampMs(value) && status.includes("t")) return "success";
  if (["submitted", "done", "completed", "success", "draft_created"].includes(status)) return "success";
  if (["failed", "error", "blocked"].includes(status)) return "failed";
  if (["pending", "pre_submitted", "reviewing"].includes(status)) return "warning";
  return status || "pending";
}

function privateStepPill(label, value) {
  const status = privateProgressStatus(value);
  const tone = normalizeStatus(status);
  return `<span class="pill ${tone}">${escapeHtml(label)} ${escapeHtml(statusLabel(status))}</span>`;
}

function privateKeySet(item) {
  return [
    item.id,
    item.requestId,
    item.recordId,
    item.bookingId,
    item.candidateId,
    item.sendId,
    item.ledgerId,
    item.usageEventId,
    item.dedupeKey,
  ]
    .filter(Boolean)
    .map((value) => String(value));
}

function matchesPrivateProgress(source, target) {
  const keys = privateKeySet(source);
  const targetText = privateKeySet(target).join(" ");
  return keys.some((key) => targetText.includes(key));
}

function findPrivateReportSend(row, candidates, sends) {
  const related = [...candidates, ...sends].filter((item) => {
    const typeText = [item.type, item.title, item.templateCode, item.candidateId, item.dedupeKey, item.id].filter(Boolean).join(" ").toLowerCase();
    const looksLikeReport = typeText.includes("private_lesson_report") || typeText.includes("manual_private_chart") || typeText.includes("리포트");
    const looksLikeStaffInput = typeText.includes("staff_private_lesson_chart") || typeText.includes("instructor");
    return looksLikeReport && !looksLikeStaffInput && matchesPrivateProgress(row, item);
  });
  return related.sort((a, b) => timestampMs(b.updatedAt || b.createdAt) - timestampMs(a.updatedAt || a.createdAt))[0] || null;
}

function privateProgressRows(requests, records, ledgerEntries, candidates = [], sends = []) {
  const recordById = new Map(records.flatMap((record) => privateKeySet(record).map((key) => [key, record])));
  return requests
    .map((request) => {
      const record = privateKeySet(request).map((key) => recordById.get(key)).find(Boolean) || null;
      const merged = { ...record, ...request };
      const ledger =
        ledgerEntries.find((item) => {
          const sameMember = item.memberId && item.memberId === merged.memberId;
          const sameRound =
            Number(merged.sessionNumber) > 0 && Number(item.cumulativePrivateRound) === Number(merged.sessionNumber);
          const sameDate = dateKey(item.startsAt) && dateKey(item.startsAt) === dateKey(merged.lessonStartAt || merged.lessonDate);
          return sameMember && (sameRound || sameDate);
        }) || null;
      const send = findPrivateReportSend({ ...merged, ...record }, candidates, sends);
      return { request, record, ledger, send, merged };
    })
    .sort(
      (a, b) =>
        (privateProgressTimeMs(b) || timestampMs(b.merged.createdAt)) -
        (privateProgressTimeMs(a) || timestampMs(a.merged.createdAt)),
    );
}

function privateProgressTimeMs(row) {
  return [
    row.merged?.lessonStartAt,
    row.merged?.lessonDate,
    row.merged?.startsAt,
    row.merged?.startAt,
    row.merged?.scheduledAt,
    row.request?.lessonStartAt,
    row.request?.lessonDate,
    row.request?.startsAt,
    row.request?.startAt,
    row.request?.scheduledAt,
    row.ledger?.startsAt,
  ]
    .map(timestampMs)
    .find(Boolean) || 0;
}

function currentPrivateProgressRows(rows, referenceDate = new Date()) {
  const start = todayStartMs(referenceDate);
  const end = start + 24 * 60 * 60 * 1000;
  const overdueStart = start - 7 * 24 * 60 * 60 * 1000;
  return rows.filter((row) => {
    const ms = privateProgressTimeMs(row);
    if (!ms) return false;
    if (ms >= start && ms < end) return true;
    return ms >= overdueStart && ms < start && privateStage(row) !== "complete";
  });
}

function privateStage(row) {
  const postDone = privateProgressStatus(row.request.postStatus || row.record?.postSubmittedAt) === "success";
  const reportDone = privateReportReady(row);
  const sendDone = ["done", "sent", "success", "completed"].includes(String(row.send?.status || "").toLowerCase());
  if (!postDone) return "recording";
  if (!reportDone) return "preparing";
  if (!sendDone) return "review";
  return "complete";
}

function privateReportReady(row) {
  const record = row.record || {};
  const gptStatus = String(record.gptStatus || "").toLowerCase();
  return Boolean(
    record.postSubmittedAt &&
      ["draft_created", "approved", "published"].includes(gptStatus) &&
      (record.publicReportUrl || record.publicReportCanonicalUrl),
  );
}

function pendingPrivateProgressRows() {
  if ((state.privateSessions || []).length) {
    return currentPrivateSessionRows(state.privateSessions).filter(
      (session) => !["delivered", "cancelled"].includes(String(session.workflowStage || "")),
    );
  }
  const rows = privateProgressRows(
    state.privateRequests || [],
    state.privateRecords || [],
    state.privateLedgerEntries || [],
    state.alimtalkCandidates || [],
    state.alimtalkSends || [],
  );
  return currentPrivateProgressRows(rows).filter((row) => privateStage(row) !== "complete");
}

function currentPrivateSessionRows(sessions, referenceDate = new Date()) {
  const start = todayStartMs(referenceDate);
  const end = start + 24 * 60 * 60 * 1000;
  const overdueStart = start - 7 * 24 * 60 * 60 * 1000;
  return sessions.map(currentPrivateSessionState)
    .filter((session) => {
      const ms = timestampMs(session.lessonStartAt || session.lessonDate);
      if (!ms) return false;
      if (ms >= start && ms < end) return true;
      return ms >= overdueStart && ms < start && !["delivered", "cancelled"].includes(String(session.workflowStage || ""));
    })
    .sort((a, b) => timestampMs(a.lessonStartAt || a.lessonDate) - timestampMs(b.lessonStartAt || b.lessonDate));
}

function currentPrivateSessionState(session) {
  if (session.workflowStage !== "delivered") return session;
  const record = state.privateRecords.find((item) => [session.legacyRecordId, session.sessionId, session.id].includes(item.recordId || item.id));
  const sent = session.deliveryStatus === "sent" || session.sentRevision || record?.sentRevision ||
    record?.publicReportApproval?.status === "sent" || record?.publicReportApproval?.sentAt;
  return sent ? session : { ...session, workflowStage: session.postStatus === "submitted" ? "report_review" : "recording" };
}

function privateSessionAction(session) {
  if (session.workflowStage === "cancelled") return "수업 취소";
  if (session.workflowStage === "delivered") return "리포트 전달 완료";
  if (session.workflowStage === "needs_review") return "수업·회차 확인 필요";
  if (session.workflowStage === "report_review") return session.deliveryStatus === "failed" ? "발송 결과 확인" : "리포트 확인 후 발송";
  return timestampMs(session.lessonStartAt || session.lessonDate) > Date.now() ? "수업 후 기록 예정" : "수업 후 기록 작성";
}

function privateSessionHref(session) {
  const request = state.privateRequests.find((item) => [session.legacyRequestId, session.sessionId, session.id].includes(item.requestId || item.id));
  const raw = request?.postShortUrl || request?.postUrl;
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" && ["in.archivepilates.com", "archive-pilates.web.app"].includes(url.hostname)) return url.href;
    } catch { /* A malformed stored link must not bypass the existing authenticated detail view. */ }
  }
  return coreHref(`members/detail/?id=${encodeURIComponent(session.memberId || "")}`);
}

function privateRoundLabel(session, entries = state.privateLedgerEntries || []) {
  const cumulative = Number(session.sessionNumber);
  const fallback = Number.isSafeInteger(cumulative) && cumulative > 0 ? `누적 ${cumulative}회차` : "회차 확인";
  const matches = entries.filter(item => item.bookingId && item.bookingId === session.bookingId &&
    item.studioId && item.studioId === session.studioId && item.memberId && item.memberId === session.memberId &&
    timestampMs(item.startsAt) && timestampMs(item.startsAt) === timestampMs(session.lessonStartAt));
  if (matches.length !== 1) return fallback;
  const { privatePassKey, currentTicketRound: round, currentTicketTotalRounds: total, status } = matches[0];
  if (!/^[a-f0-9]{64}$/.test(privatePassKey || "") || !["attended", "reserved"].includes(status) ||
      !Number.isSafeInteger(round) || !Number.isSafeInteger(total) || round < 1 || round > total) return fallback;
  return `${total}회권 · ${round}회차${status === "reserved" ? " 예정" : ""}`;
}

function privateSessionLine(session) {
  const round = privateRoundLabel(session);
  const ms = timestampMs(session.lessonStartAt || session.lessonDate);
  const date = new Date(ms);
  const dateText = Number.isNaN(date.getTime())
    ? "-"
    : `${String(date.getFullYear()).slice(2)}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return `${session.memberName || session.memberId || session.sessionId} ${round} ${dateText} ${session.staffName || "강사 미지정"}`;
}

function renderPrivateSessionCard(session) {
  return `
    <div class="stage-card">
      <strong><a href="${escapeHtml(privateSessionHref(session))}">${escapeHtml(privateSessionLine(session))}</a></strong>
      <p>${escapeHtml(privateSessionAction(session))}</p>
      <div class="tag-row">
        <span class="pill ${session.roundVerified === true ? "good" : "warn"}">${session.roundVerified === true ? "누적 회차 확인됨" : "누적 회차 확인 필요"}</span>
        ${session.lastError ? `<span class="pill warn">오류 확인</span>` : ""}
      </div>
    </div>
  `;
}

function renderPrivateSessions(sessions) {
  const list = qs("privateProgressList");
  if (!list) return;
  const today = todayStartMs(new Date());
  const rows = currentPrivateSessionRows(sessions).filter((row) => privateScope === "overdue"
    ? timestampMs(row.lessonStartAt || row.lessonDate) < today
    : timestampMs(row.lessonStartAt || row.lessonDate) >= today);
  document.querySelectorAll("[data-private-scope]").forEach((button) => {
    const selected = button.dataset.privateScope === privateScope;
    button.setAttribute("aria-selected", String(selected));
    button.classList.toggle("is-active", selected);
    button.tabIndex = selected ? 0 : -1;
    if (selected && button.id) qs("privateScopePanel")?.setAttribute("aria-labelledby", button.id);
  });
  const activeRows = rows.filter((row) => row.workflowStage !== "cancelled");
  const groups = {
    recording: activeRows.filter((row) => ["preparation", "recording"].includes(row.workflowStage)),
    preparing: activeRows.filter((row) => row.workflowStage === "report_review" && ["pending", "processing", "approved"].includes(String(row.reportStatus || ""))),
    report_review: activeRows.filter((row) => row.workflowStage === "report_review" && !["pending", "processing", "approved"].includes(String(row.reportStatus || ""))),
    needs_review: activeRows.filter((row) => row.workflowStage === "needs_review"),
    delivered: activeRows.filter((row) => row.workflowStage === "delivered"),
  };
  const instructorActionRows = [...groups.recording, ...groups.report_review];
  const operatorActionRows = [...instructorActionRows, ...groups.needs_review];
  setText("privatePendingCount", formatCount(operatorActionRows.length));
  setText("privatePreStageCount", formatCount(groups.recording.length));
  setText("privatePostStageCount", formatCount(groups.report_review.length));
  setText("privateCompleteStageCount", formatCount(groups.delivered.length));
  setPillText("privateProgressStatus", operatorActionRows.length ? "warning" : "success");

  const byStaff = new Map();
  instructorActionRows.forEach((row) => {
    const staff = row.staffName || "강사 미지정";
    if (!byStaff.has(staff)) byStaff.set(staff, []);
    byStaff.get(staff).push(row);
  });
  setPillText("privateInstructorPendingStatus", instructorActionRows.length ? "warning" : "success");
  const staffList = qs("privateInstructorPendingList");
  if (staffList) {
    staffList.innerHTML = instructorActionRows.length
      ? [...byStaff.entries()]
          .sort((a, b) => b[1].length - a[1].length)
          .map(
            ([staff, staffRows]) => `
              <div class="status-row">
                <div><strong>${escapeHtml(staff)} · ${staffRows.length.toLocaleString("ko-KR")}건</strong><p>${escapeHtml(staffRows.slice(0, 4).map(privateSessionLine).join(" / "))}</p></div>
                ${pill("warning")}
              </div>
            `,
          )
          .join("")
      : `<div class="empty-state">선택한 기간에 남은 강사 작업이 없습니다.</div>`;
  }

  list.innerHTML = [
    ["recording", "기록 대기", groups.recording],
    ["preparing", "자동 처리 · 운영 확인", [...groups.preparing, ...groups.needs_review]],
    ["report_review", "확인 후 발송", groups.report_review],
    ["delivered", "전달 완료", groups.delivered],
  ]
    .map(
      ([key, title, stageRows]) => `
        <article class="stage-column stage-${key}">
          <div class="stage-column-header"><strong>${escapeHtml(title)}</strong><span>${stageRows.length.toLocaleString("ko-KR")}건</span></div>
          <div class="stage-card-list">
            ${stageRows.length ? stageRows.slice(0, 20).map(renderPrivateSessionCard).join("") : `<div class="empty-state">해당 단계 수업 없음</div>`}
            ${stageRows.length > 20 ? `<details><summary>나머지 ${stageRows.length - 20}건 보기</summary>${stageRows.slice(20).map(renderPrivateSessionCard).join("")}</details>` : ""}
          </div>
        </article>
      `,
    )
    .join("");
}

function privatePendingBreakdown(rows) {
  return rows.reduce(
    (acc, row) => {
      acc[privateStage(row)] += 1;
      return acc;
    },
    { recording: 0, preparing: 0, review: 0, complete: 0 },
  );
}

function formatPrivateClassLine(row) {
  const round = privateRoundLabel(row.merged);
  const date = new Date(privateProgressTimeMs(row));
  const dateText = Number.isNaN(date.getTime())
    ? "-"
    : `${String(date.getFullYear()).slice(2)}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return `${row.merged.memberName || row.merged.memberId || row.request.id} ${round} ${dateText} ${row.merged.staffName || "강사 미지정"}`;
}

function renderPrivateStageCard(row) {
  const stage = privateStage(row);
  const reportReady = privateReportReady(row);
  const sendStatus = row.send?.status || "pending";
  return `
    <div class="stage-card">
      <strong>${escapeHtml(formatPrivateClassLine(row))}</strong>
      <p>${escapeHtml(row.merged.bookingId || row.merged.requestId || row.request.id)}</p>
      <div class="tag-row">
        ${privateStepPill("오늘 기록", row.request.postStatus || row.record?.postSubmittedAt)}
        ${privateStepPill("리포트", reportReady ? "success" : row.record?.gptStatus || "pending")}
        ${privateStepPill("회원 전달", sendStatus)}
      </div>
      ${stage === "complete" ? `<p>완료</p>` : ""}
    </div>
  `;
}

function renderPrivateInstructorPending(rows) {
  const list = qs("privateInstructorPendingList");
  if (!list) return;
  const pendingRows = rows.filter((row) => ["recording", "review"].includes(privateStage(row)));
  const byStaff = new Map();
  pendingRows.forEach((row) => {
    const staff = row.merged.staffName || "강사 미지정";
    if (!byStaff.has(staff)) byStaff.set(staff, []);
    byStaff.get(staff).push(row);
  });
  setPillText("privateInstructorPendingStatus", pendingRows.length ? "warning" : "success");
  list.innerHTML = pendingRows.length
    ? [...byStaff.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(
          ([staff, staffRows]) => `
            <div class="status-row">
              <div>
                <strong>${escapeHtml(staff)} · ${staffRows.length.toLocaleString("ko-KR")}건</strong>
                <p>${escapeHtml(staffRows.slice(0, 4).map(formatPrivateClassLine).join(" / "))}</p>
              </div>
              ${pill("warning")}
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state">오늘 남은 강사 작업이 없습니다.</div>`;
}

function renderPrivateProgress(requests, records, ledgerEntries, candidates = [], sends = []) {
  const list = qs("privateProgressList");
  if (!list) return;
  const allRows = privateProgressRows(requests, records, ledgerEntries, candidates, sends);
  const rows = currentPrivateProgressRows(allRows);
  renderPrivateInstructorPending(rows);

  const groups = {
    recording: rows.filter((row) => privateStage(row) === "recording"),
    preparing: rows.filter((row) => privateStage(row) === "preparing"),
    review: rows.filter((row) => privateStage(row) === "review"),
    complete: rows.filter((row) => privateStage(row) === "complete"),
  };
  setText("privatePendingCount", formatCount(groups.recording.length + groups.review.length));
  setText("privatePreStageCount", formatCount(groups.recording.length));
  setText("privatePostStageCount", formatCount(groups.review.length));
  setText("privateCompleteStageCount", formatCount(groups.complete.length));
  setPillText("privateProgressStatus", groups.recording.length || groups.review.length ? "warning" : "success");

  list.innerHTML = rows.length
      ? [
        ["recording", "기록 대기", groups.recording],
        ["preparing", "자동 처리 중", groups.preparing],
        ["review", "확인 후 발송", groups.review],
        ["complete", "전달 완료", groups.complete],
      ]
        .map(
          ([key, title, stageRows]) => `
            <article class="stage-column stage-${key}">
              <div class="stage-column-header"><strong>${escapeHtml(title)}</strong><span>${stageRows.length.toLocaleString("ko-KR")}건</span></div>
              <div class="stage-card-list">
                ${stageRows.length ? stageRows.slice(0, 12).map(renderPrivateStageCard).join("") : `<div class="empty-state">해당 단계 수업 없음</div>`}
              </div>
            </article>
          `,
        )
        .join("")
    : `<div class="empty-state">오늘 처리할 프라이빗 기록이 없습니다.</div>`;
}

function renderPrivate(requests, records, ledgerEntries, candidates = [], sends = [], sessions = []) {
  if (!qs("privateProgressList")) return;
  if (readUnavailable("privateLessonSessions") || readUnavailable("privateLessonChartRecords")) {
    ["privatePendingCount", "privatePreStageCount", "privatePostStageCount", "privateCompleteStageCount"].forEach((id) => setText(id, "확인 필요"));
    ["privateProgressList", "privateInstructorPendingList"].forEach((id) => { if (qs(id)) qs(id).innerHTML = '<div class="empty-state">수업 진행 정보를 불러오지 못했습니다. 새로고침 후 확인해 주세요.</div>'; });
    return;
  }
  if (sessions.length || readState("privateLessonSessions").status !== "idle") {
    setText("privateRequestCount", String(sessions.length));
    setText("privateRecordCount", String(sessions.filter((item) => item.postStatus === "submitted").length));
    setText("privateUsageCount", String(sessions.filter((item) => item.bookingId).length));
    setText("privateLedgerCount", String(sessions.filter((item) => item.roundVerified).length));
    setText("privateRecordHealth", sessions.some((item) => item.lastError) ? "확인할 오류 있음" : "진행 데이터 정상");
    setText("privateSubmittedCount", formatCount(sessions.filter((item) => item.postStatus === "submitted").length));
    setText("privateCorrectionCount", formatCount(sessions.filter((item) => item.roundVerified === false).length));
    renderPrivateSessions(sessions);
    return;
  }
  setText("privateRequestCount", String(requests.length));
  setText("privateRecordCount", String(records.length));
  setText("privateUsageCount", String(requests.filter((item) => item.bookingId).length));
  setText("privateLedgerCount", String(ledgerEntries.length));
  const recordFailures = records.filter((item) =>
    ["failed", "error"].includes(String(item.gptStatus || item.status || "").toLowerCase()),
  ).length;
  const corrections = records.filter((item) => item.sessionNumberCorrection).length;
  const submitted = requests.filter((item) =>
    ["submitted", "post_submitted", "completed"].includes(
      String(item.postStatus || item.status || "").toLowerCase(),
    ),
  ).length;
  setText("privateRecordHealth", recordFailures ? `${recordFailures}건 오류 확인` : "차트 기록 읽기 정상");
  setText("privateSubmittedCount", formatCount(submitted));
  setText("privateCorrectionCount", formatCount(corrections));
  renderPrivateProgress(requests, records, ledgerEntries, candidates, sends);
}

function normalizeBusinessSnapshot(data) {
  const nullableMemberCount = (value) => {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const number = Number(String(value).replace(/,/g, ""));
    return Number.isInteger(number) && number >= 0 ? number : null;
  };
  const summary = (data?.summary || [])
    .map((row) => ({
      month: normMonth(row.월),
      totalRevenue: toNumber(row.총매출),
      lessonRevenue: toNumber(row.수업매출),
      marginRate: toNumber(row.마진률),
      groupSessions: toNumber(row.그룹세션),
      privateSessions: toNumber(row.프라이빗),
      reservationRate: toNumber(row.예약률),
      attendanceRate: toNumber(row.출석률),
    }))
    .filter((row) => row.month)
    .sort((a, b) => a.month.localeCompare(b.month));

  const instructorRevenue = (data?.강사별 || [])
    .map((row) => ({
      month: normMonth(row.월),
      name: String(row.강사 || ""),
      revenue: toNumber(row.총매출),
      pretaxAmount: toNumber(row.세전총액),
      payoutAmount: toNumber(row.실지급액),
    }))
    .filter((row) => row.month && row.name);

  const instructorStats = (data?.강사통계 || [])
    .map((row) => ({
      month: normMonth(row.월),
      name: String(row.강사 || ""),
      reservationRate: toNumber(row.그룹예약률),
      attendanceRate: toNumber(row.그룹출석률),
      averageGroupMembers: toNumber(row.그룹평균인원),
      groupLessonCount: (() => {
        const source = row.그룹수업수 ?? row.그룹수업 ?? row.그룹횟수 ?? row.월수업수 ?? row.수업수;
        return source === undefined || source === null || source === "" ? null : toNumber(source);
      })(),
    }))
    .filter((row) => row.month && row.name)
    .sort((a, b) => a.month.localeCompare(b.month));

  const ticketTop = (data?.수강권TOP5 || [])
    .map((row) => ({
      month: normMonth(row.월),
      label: String(row.라벨 || row.수강권명 || ""),
      value: toNumber(row.값),
      hiddenKinds: toNumber(row.종류수),
    }))
    .filter((row) => row.month && row.label);

  const memberMetrics = (data?.월별회원지표 || [])
    .map((row) => ({
      month: normMonth(row.월),
      ticketMembers: nullableMemberCount(row.수강권보유회원수),
      bookingMembers: nullableMemberCount(row.예약이용회원수),
      attendedMembers: nullableMemberCount(row.출석회원수),
      activeReservationRows: toNumber(row.유효예약행수),
      normalizedReservationRows: toNumber(row.정규화예약건수),
      source: String(row.산출원천 || "bookings"),
      rule: String(row.산출기준 || ""),
      collectedAt: row.집계시각 || null,
      ticketSource: String(row.수강권원천 || ""),
      aggregationStatus: String(row.집계상태 || ""),
    }))
    .filter((row) => row.month)
    .sort((a, b) => a.month.localeCompare(b.month));

  const dailyRevenue = (data?.매출일일누적 || [])
    .map((row) => ({
      month: normMonth(row.기준월 || row.월),
      date: String(row.기준일 || row.일자 || ""),
      totalRevenue: toNumber(row.월누적매출),
      previousTotalRevenue: toNumber(row.전월동일일누적),
      lessonRevenue: toNumber(row.월누적수업매출),
      previousLessonRevenue: toNumber(row.전월동일일수업누적),
      marginRate: toNumber(row.월누적수업마진률),
      previousMarginRate: toNumber(row.전월동일일수업마진률),
      attendanceRate: toNumber(row.월누적그룹출석률),
      previousAttendanceRate: toNumber(row.전월동일일그룹출석률),
    }))
    .filter((row) => row.month && row.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    summary,
    instructorRevenue,
    instructorStats,
    ticketTop,
    memberMetrics,
    dailyRevenue,
    updatedAt: data?.updatedAt || data?.syncedAt || null,
    memberMetricsUpdatedAt: data?.memberMetricsUpdatedAt || null,
  };
}

function latestDailyForMonth(snapshot, month) {
  return [...(snapshot?.dailyRevenue || [])].filter((row) => row.month === month).pop() || null;
}

function renderBusinessBars(summary, selectedMonth) {
  const container = qs("businessMonthlyBars");
  if (!container) return;
  const rows = summary.slice(-8);
  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">월별 요약 데이터가 없습니다.</div>`;
    return;
  }
  const maxRevenue = Math.max(...rows.map((row) => row.totalRevenue), 1);
  container.innerHTML = rows
    .map((row) => {
      const percent = Math.max(6, Math.round((row.totalRevenue / maxRevenue) * 100));
      const active = row.month === selectedMonth ? " active" : "";
      return `
        <button class="business-bar${active}" type="button" data-business-month="${escapeHtml(row.month)}">
          <span>${escapeHtml(formatMonth(row.month))}</span>
          <strong>${escapeHtml(formatManwon(row.totalRevenue))}</strong>
          <i style="--bar-width:${percent}%"></i>
        </button>
      `;
    })
    .join("");
}

function renderBusinessRanks(snapshot, month) {
  const container = qs("businessRankList");
  if (!container) return;
  const instructors = snapshot.instructorRevenue
    .filter((row) => row.month === month)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 4);
  const tickets = snapshot.ticketTop.filter((row) => row.month === month).slice(0, 4);

  if (!instructors.length && !tickets.length) {
    container.innerHTML = `<div class="empty-state">선택 월 TOP 데이터가 없습니다.</div>`;
    return;
  }

  const renderRows = (title, rows, valueKey) => `
    <div class="rank-section">
      <h3>${escapeHtml(title)}</h3>
      ${rows
        .map(
          (row, index) => `
            <div class="rank-row">
              <span>${index + 1}</span>
              <strong>${escapeHtml(row.name || row.label)}</strong>
              <em>${escapeHtml(formatManwon(row[valueKey]))}</em>
            </div>
          `,
        )
        .join("")}
    </div>
  `;

  container.innerHTML = [
    instructors.length ? renderRows("강사 수업매출", instructors, "revenue") : "",
    tickets.length ? renderRows("수강권 차감매출", tickets, "value") : "",
  ].join("");
}

function renderBusinessMonth(month) {
  const snapshot = state.businessSnapshot;
  if (!snapshot) return;
  const current = snapshot.summary.find((row) => row.month === month) || snapshot.summary.at(-1);
  if (!current) return;
  const previousIndex = snapshot.summary.findIndex((row) => row.month === current.month) - 1;
  const previous = previousIndex >= 0 ? snapshot.summary[previousIndex] : null;
  const currentMember = snapshot.memberMetrics.find((row) => row.month === current.month);
  const previousYearMonth = `${Number(current.month.slice(0, 4)) - 1}-${current.month.slice(5, 7)}`;
  const previousYearMember = snapshot.memberMetrics.find((row) => row.month === previousYearMonth);
  const daily = latestDailyForMonth(snapshot, current.month);

  setText("businessMonthLabel", `${formatMonth(current.month)} 기준`);
  setText("businessHeroValue", `${formatManwon(current.totalRevenue)} 총매출`);
  setText(
    "businessHeroNote",
    daily ? `${daily.date} 누적 기준` : "월 요약 기준",
  );
  setText("businessTotalRevenue", formatManwon(daily?.totalRevenue || current.totalRevenue));
  setText("businessLessonRevenue", formatManwon(daily?.lessonRevenue || current.lessonRevenue));
  setText("businessMarginRate", formatRate(daily?.marginRate || current.marginRate));
  setText("businessAttendanceRate", formatRate(daily?.attendanceRate || current.attendanceRate));
  setText(
    "businessTotalDelta",
    daily?.previousTotalRevenue ? deltaText(daily.totalRevenue, daily.previousTotalRevenue) : deltaText(current.totalRevenue, previous?.totalRevenue),
  );
  setText(
    "businessLessonDelta",
    daily?.previousLessonRevenue ? deltaText(daily.lessonRevenue, daily.previousLessonRevenue) : deltaText(current.lessonRevenue, previous?.lessonRevenue),
  );
  setText(
    "businessMarginDelta",
    daily?.previousMarginRate ? deltaText(daily.marginRate, daily.previousMarginRate, "%p") : deltaText(current.marginRate, previous?.marginRate, "%p"),
  );
  setText(
    "businessAttendanceDelta",
    daily?.previousAttendanceRate
      ? deltaText(daily.attendanceRate, daily.previousAttendanceRate, "%p")
      : deltaText(current.attendanceRate, previous?.attendanceRate, "%p"),
  );
  const bookingBasis = !currentMember?.source || currentMember.source === "bookings"
    ? "예약 원천 기준"
    : `${currentMember.source} 기준`;
  const memberCards = [
    ["businessTicketMembers", "ticketMembers", "정산 시트 기준"],
    ["businessBookingMembers", "bookingMembers", bookingBasis],
    ["businessAttendedMembers", "attendedMembers", `${bookingBasis} · 출석 완료`],
  ];
  const missingMemberMetrics = memberCards.some(([, key]) => !Number.isFinite(currentMember?.[key]));
  for (const [id, key, basis] of memberCards) {
    const value = currentMember?.[key];
    const available = Number.isFinite(value);
    setText(id, available ? formatCount(value, "명") : "집계 필요");
    setText(`${id}Note`, `${basis} · ${available ? memberCountDeltaText(value, previousYearMember?.[key], "전년동월") : "집계 필요"}`);
  }
  setText("businessSnapshotStatus", missingMemberMetrics ? "회원 집계 필요" : "연결됨");
  if (qs("businessSnapshotStatus")) {
    qs("businessSnapshotStatus").className = missingMemberMetrics ? "pill warn" : "pill good";
    qs("businessSnapshotStatus").title = currentMember?.collectedAt
      ? `회원 지표 집계: ${formatDate(currentMember.collectedAt)}`
      : "회원 지표 집계시각 미기록";
  }
  renderBusinessBars(snapshot.summary, current.month);
  renderBusinessRanks(snapshot, current.month);
}

function renderBusiness(snapshot) {
  const select = qs("businessMonthSelect");
  if (!select) return;
  state.businessSnapshot = snapshot;
  state.businessMonths = snapshot.summary.map((row) => row.month);
  if (!state.businessMonths.length) {
    qs("businessSnapshotStatus").textContent = "데이터 없음";
    qs("businessSnapshotStatus").className = "pill warn";
    return;
  }
  select.innerHTML = [...state.businessMonths]
    .reverse()
    .map((month) => `<option value="${escapeHtml(month)}">${escapeHtml(formatMonth(month))}</option>`)
    .join("");
  const latestMonth = state.businessMonths.at(-1);
  select.value = latestMonth;
  setText("businessUpdatedAt", snapshot.updatedAt ? formatDate(snapshot.updatedAt) : "업데이트 확인");
  renderBusinessMonth(latestMonth);
}

function formatWon(value) {
  const amount = toNumber(value);
  if (!Number.isFinite(amount)) return "-";
  return `${Math.round(amount).toLocaleString("ko-KR")}원`;
}

function ticketLiabilityMonths(items) {
  const byMonth = new Map();
  for (const item of items || []) {
    if (item.reportKind !== "studiomate_ticket_liability" || item.status !== "ready") continue;
    const month = normMonth(item.reportMonth || item.asOfDate);
    if (!month) continue;
    const existing = byMonth.get(month);
    if (!existing || (existing.id === "current" && item.id !== "current")) byMonth.set(month, item);
  }
  return [...byMonth.entries()]
    .map(([month, report]) => ({ month, report }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

function previousMonthKey(month) {
  const [year, monthNumber] = String(month || "").split("-").map(Number);
  if (!year || !monthNumber) return "";
  const previous = new Date(Date.UTC(year, monthNumber - 2, 1));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}`;
}

function renderTicketLiabilityMonth(month) {
  const reports = ticketLiabilityMonths(state.ticketLiabilityReports);
  const selected = reports.find((item) => item.month === month) || reports[0];
  const table = qs("ticketLiabilityTableBody");
  if (!selected || !table) return renderTicketLiabilityFallback();
  const report = selected.report;
  const totals = report.totals || {};
  const coverage = report.coverage || {};
  const unitPriceAverages = report.unitPriceAverages || {};
  const rows = Array.isArray(report.rows) ? report.rows : [];
  const previous = reports.find((item) => item.month === previousMonthKey(selected.month));
  const currentValue = toNumber(totals.estimatedResidualValue);
  const previousValue = toNumber(previous?.report?.totals?.estimatedResidualValue);

  setText("ticketLiabilityHolders", formatCount(totals.activeHolders, "명"));
  setText("ticketLiabilityRemaining", formatCount(toNumber(totals.remainingCountEquivalent).toFixed(1), "회"));
  setText("ticketLiabilityValue", formatWon(currentValue));
  if (previous && previousValue > 0) {
    const delta = currentValue - previousValue;
    const deltaRate = (delta / previousValue) * 100;
    const direction = delta > 0 ? "▲" : delta < 0 ? "▼" : "―";
    const sign = delta > 0 ? "+" : delta < 0 ? "-" : "";
    setText("ticketLiabilityDelta", `${direction} ${sign}${formatWon(Math.abs(delta))}`);
    setText("ticketLiabilityDeltaRate", `${deltaRate > 0 ? "+" : ""}${deltaRate.toFixed(1)}% · ${formatMonth(previous.month)} 대비`);
  } else {
    setText("ticketLiabilityDelta", "비교 대기");
    setText("ticketLiabilityDeltaRate", `${formatMonth(previousMonthKey(selected.month))} 스냅샷 없음`);
  }
  setText("ticketLiabilityCoverage", `${(toNumber(coverage.directPriceCoverage) * 100).toFixed(1)}%`);
  for (const [key, id, basisId] of [
    ["group", "ticketLiabilityGroupAverage", "ticketLiabilityGroupAverageBasis"],
    ["private", "ticketLiabilityPrivateAverage", "ticketLiabilityPrivateAverageBasis"],
    ["duet", "ticketLiabilityDuetAverage", "ticketLiabilityDuetAverageBasis"],
  ]) {
    const average = unitPriceAverages[key] || {};
    const value = Number(average.averageUnitPrice);
    const adjustedRows = toNumber(average.adjustedPriceRows);
    const estimatedRows = toNumber(average.estimatedPriceRows);
    const correctionParts = [];
    if (adjustedRows > 0) correctionParts.push(`보정 ${formatCount(adjustedRows, "건")}`);
    if (estimatedRows > 0) correctionParts.push(`기준가 ${formatCount(estimatedRows, "건")}`);
    const correctionText = correctionParts.length ? `${correctionParts.join(" · ")} · ` : "";
    setText(id, Number.isFinite(value) && value > 0 ? formatWon(value) : "산정 대기");
    setText(
      basisId,
      Number.isFinite(value) && value > 0
        ? `${correctionText}0원 제외 · ${formatCount(average.pricedTicketRows, "건")} / ${formatCount(average.purchasedSessionCount, "회")}`
        : "0원 제외 · 집계 없음",
    );
  }
  setText(
    "ticketLiabilityMeta",
    `${formatMonth(selected.month)} · ${formatDate(report.asOfDate)} 기준 · ${report.source?.sourceFileName || "StudioMate 회원목록"}`,
  );
  const status = qs("ticketLiabilityStatus");
  if (status) {
    status.textContent = report.id === "current" ? "최신" : "월말 확정";
    status.className = "pill good";
  }

  table.innerHTML = rows.length
    ? rows
        .map((row) => {
          const remaining = row.kind === "기간권"
            ? `${formatCount(row.remainingDays, "일")} / ${formatCount(toNumber(row.remainingCount).toFixed(1), "회 환산")}`
            : formatCount(row.remainingCount, "회");
          const share = Number.isFinite(Number(row.residualValueShare))
            ? Number(row.residualValueShare)
            : (toNumber(totals.estimatedResidualValue) > 0 ? toNumber(row.estimatedResidualValue) / toNumber(totals.estimatedResidualValue) : 0);
          return `
            <tr>
              <td><strong>${escapeHtml(row.name || "수강권")}</strong><span>${escapeHtml(row.kind || "-")} · ${escapeHtml((row.classTypes || []).join(", ") || "구분 없음")}</span></td>
              <td>${escapeHtml(formatCount(row.holderCount, "명"))}<span>${escapeHtml(formatCount(row.ticketCount, "개"))}</span></td>
              <td>${escapeHtml(remaining)}</td>
              <td>${escapeHtml(formatWon(row.unitPrice))}<span>${escapeHtml(row.representativePriceSource || "대표값")}</span></td>
              <td><strong>${escapeHtml(formatWon(row.estimatedResidualValue))}</strong></td>
              <td><strong>${escapeHtml(`${(share * 100).toFixed(1)}%`)}</strong></td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="6"><div class="empty-state">선택 월 수강권 집계가 없습니다.</div></td></tr>`;
}

function renderTicketLiabilityReports(items) {
  const select = qs("ticketLiabilityMonthSelect");
  if (!select) return;
  state.ticketLiabilityReports = studioItems(items || []);
  const reports = ticketLiabilityMonths(state.ticketLiabilityReports);
  if (!reports.length) return renderTicketLiabilityFallback();
  select.innerHTML = reports
    .map(({ month }) => `<option value="${escapeHtml(month)}">${escapeHtml(formatMonth(month))}</option>`)
    .join("");
  select.value = reports[0].month;
  renderTicketLiabilityMonth(reports[0].month);
}

function renderTicketLiabilityFallback(error) {
  const table = qs("ticketLiabilityTableBody");
  if (!table) return;
  const status = qs("ticketLiabilityStatus");
  if (status) {
    status.textContent = error ? "확인 필요" : "집계 대기";
    status.className = "pill warn";
  }
  setText("ticketLiabilityMeta", error?.message || "첫 월말 자동 집계 후 표시됩니다.");
  setText("ticketLiabilityGroupAverage", "산정 대기");
  setText("ticketLiabilityPrivateAverage", "산정 대기");
  setText("ticketLiabilityGroupAverageBasis", "0원 제외 · 집계 없음");
  setText("ticketLiabilityPrivateAverageBasis", "0원 제외 · 집계 없음");
  table.innerHTML = `<tr><td colspan="5"><div class="empty-state">월말 집계 데이터가 아직 없습니다.</div></td></tr>`;
}

function renderBusinessMemberInsights(items) {
  const list = qs("businessMemberInsightList");
  if (!list) return;
  setText("businessMemberSummary", items.length ? `${items.length}명` : "회원 지표 대기");
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">회원 누적 매출 요약을 읽지 못했습니다.</div>`;
    return;
  }
  list.innerHTML = items
    .map((item, index) => {
      const name = item.name || item.memberName || item.memberId || item.id;
      const id = item.memberId || item.id;
      const visits = item.attendedCount ? `출석 ${item.attendedCount}회` : "출석 요약 대기";
      const tickets = item.activeTicketCount ? `활성 ${item.activeTicketCount}개` : "활성 수강권 없음";
      return `
        <a class="rank-row rank-link" href="${memberDetailHref(id)}">
          <span>${index + 1}</span>
          <strong>${escapeHtml(name)}<small>${escapeHtml(visits)} · ${escapeHtml(tickets)}</small></strong>
          <em>${escapeHtml(formatManwon(toNumber(item.totalRevenue)))}</em>
        </a>
      `;
    })
    .join("");
}

function failedAutomationItems() {
  return uniqueOperatorItems(
    state.automationItems.filter((item) => ["failed", "blocked"].includes(operatorLifecycle(item))),
    "automation",
  );
}

function pendingAlimtalkCandidates() {
  return uniqueOperatorItems(
    communicationActionItems("alimtalkCandidates").filter((item) => isPendingStatus(item.status) && !isNonActionableCommunicationItem(item)),
    "alimtalk-candidate",
  );
}

function communicationProblemSummary() {
  const failedSends = failedAlimtalkSends();
  const failedSendCandidateIds = new Set(failedSends.map((item) => item.candidateId).filter(Boolean));
  const failedCandidates = failedAlimtalkCandidates().filter((item) => !failedSendCandidateIds.has(item.candidateId || item.id));
  const flowProblems = problemRequestRows();
  const pendingCandidates = pendingAlimtalkCandidates().filter((item) => !failedSendCandidateIds.has(item.candidateId || item.id));
  return { failedCandidates, failedSends, flowProblems, pendingCandidates };
}

function homeDeskDate(reference = new Date()) {
  const date = qs("homeDeskDate");
  if (!date) return;
  const options = { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" };
  date.dateTime = new Intl.DateTimeFormat("sv-SE", options).format(reference);
  date.textContent = new Intl.DateTimeFormat("ko-KR", {
    timeZone: options.timeZone, month: "2-digit", day: "2-digit", weekday: "short",
  }).format(reference);
}

function setHomeWorkFilter(value) {
  if (!["all", "messages", "inquiries", "contracts"].includes(value)) return;
  homeWorkFilter = value;
  for (const button of qs("homeDeskFilters").querySelectorAll("[data-home-work-filter]")) {
    button.setAttribute("aria-pressed", String(button.dataset.homeWorkFilter === value));
  }
  for (const row of qs("homeDecisionList").querySelectorAll("[data-home-work]")) {
    row.hidden = value !== "all" && row.dataset.homeWork !== value;
  }
}

function renderHomeDecisions({ readFailed = false } = {}) {
  const list = qs("homeDecisionList");
  if (!list) return;
  homeDeskDate();
  const { failedCandidates, failedSends, flowProblems, pendingCandidates } = communicationProblemSummary();
  const verified = !readFailed && ["actions:alimtalkCandidates", "actions:alimtalkSends"].every(label =>
    ["success", "empty"].includes(readState(label).status) && !state.readTruncated[label]);
  const failures = verified ? failedCandidates.length + failedSends.length : null;
  const rows = [
    { key: "messages", title: "알림톡 실패 점검", href: "./messages/",
      detail: failures === null ? "실패 원장 조회 범위 확인" : `후보 실패 ${failedCandidates.length}건 · 발송 기록 실패 ${failedSends.length}건`,
      badge: failures === null ? "확인 필요" : `미해결 ${failures}건`,
      tone: failures === null ? "warning" : failures ? "danger" : "neutral" },
    { key: "inquiries", title: "회원 문의함", href: "./inquiries/", detail: "미답변 문의와 처리 상태 확인" },
    { key: "contracts", title: "전자계약 상태", href: "./member-registration/", detail: "서명 대기와 완료 상태 확인" },
  ];
  list.innerHTML = rows.map((row, index) => `
    <li data-home-work="${row.key}"${homeWorkFilter === "all" || homeWorkFilter === row.key ? "" : " hidden"}>
      <a class="core-desk-row" href="${row.href}">
        <span class="core-desk-row-index" aria-hidden="true">0${index + 1}</span>
        <span class="core-desk-row-title"><strong>${escapeHtml(row.title)}</strong><small>${escapeHtml(row.detail)}</small></span>
        ${row.badge ? `<span class="core-desk-badge" data-tone="${row.tone}">${escapeHtml(row.badge)}</span>` : ""}
        <span class="core-desk-arrow" aria-hidden="true">→</span>
      </a>
    </li>`).join("");

  const notices = qs("homeOperationalNotices");
  if (!notices) return;
  const links = [];
  if (readFailed || homeActionReadsIncomplete()) links.push(["일부 업무를 확인하지 못했습니다", "#connectionDetail"]);
  if (!readFailed && flowProblems.length) links.push(["회원 응대 후속 처리", "./messages/"]);
  if (!readFailed && pendingCandidates.length) links.push(["알림톡 승인·대기", "./messages/"]);
  if (!readFailed && failedAutomationItems().length) links.push(["자동화 실패·중단", "./automation/"]);
  notices.hidden = !links.length;
  notices.innerHTML = links.map(([title, href]) =>
    `<a href="${href}">${escapeHtml(title)} <span aria-hidden="true">→</span></a>`).join("");
}

function renderRenewalCareLink(container, row) {
  // The list groups by phone, which can be shared by distinct members.
  const id = row.careMemberId;
  const consistent = id && readState("renewalMemberProfiles").status === "success" &&
    row.cases.every(item => item.sourceVerified && item.careMemberId === id);
  const blocked = state.qualityIssues.some(issue => [issue.memberId, issue.profileId].some(value => String(value) === id) ||
    [issue.memberName, issue.name].includes(row.name));
  renderMemberCareLink(container, consistent ? id : "", row.name, blocked);
}

function renderRenewalPipeline(rows = renewalCandidateRows()) {
  const list = qs("renewalPipelineList");
  if (!list) return;
  if (readUnavailable("renewalCases") || readUnavailable("renewalMemberProfiles")) {
    ["renewalUrgentCount", "renewalSoonCount", "renewalWaitingCount", "renewalPipelineCount"].forEach((id) => setText(id, "확인 필요"));
    list.innerHTML = `<div class="empty-state">재등록 원본을 불러오지 못했습니다. 새로고침 후 확인해 주세요.</div>`;
    return;
  }
  const active = groupRenewalRows(rows.filter((row) => row.view !== "history"));
  const history = groupRenewalRows(rows.filter((row) => row.view === "history"));
  const count = (view) => active.filter((row) => row.view === view).length;
  setText("renewalUrgentCount", formatCount(count("today"), "명"));
  setText("renewalSoonCount", formatCount(count("planned"), "명"));
  setText("renewalWaitingCount", formatCount(count("return"), "명"));
  setText("renewalPipelineCount", `${state.readTruncated.renewalCases ? "최소 " : ""}${formatCount(active.length, "명")}`);
  document.querySelectorAll("[data-renewal-view]").forEach((button) => {
    const selected = button.dataset.renewalView === renewalView;
    button.setAttribute("aria-selected", String(selected));
    button.classList.toggle("is-active", selected);
    button.tabIndex = selected ? 0 : -1;
    if (selected && button.id) list.setAttribute("aria-labelledby", button.id);
  });
  const visible = renewalView === "history" ? history : active.filter((row) => row.view === renewalView);
  list.innerHTML = visible.slice(0, renewalVisibleLimit).map((row) => `
    <details class="renewal-member-row">
      <summary><span><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.phone ? formatPhoneNumber(row.phone) : "연락처 확인 필요")}</small></span><span>${escapeHtml(row.reason)}${row.cases.length > 1 ? ` · 수강권 ${row.cases.length}건` : ""}</span>${pill(row.recovered ? "재등록 확인됨" : renewalWorkflowStatusLabel(row.workflowStatus))}</summary>
      <div class="renewal-member-body">
        <div class="renewal-member-links">
          <a class="renewal-member-link" href="${escapeHtml(row.href)}">회원 상세</a>
          <div class="renewal-care"></div>
        </div>
        ${row.cases.map(item => renderRenewalCaseDetail(item, row.cases.length > 1)).join("")}
      </div>
    </details>`).join("") || `<div class="empty-state">${renewalView === "today" ? "오늘 연락할 회원이 없습니다." : "이 분류에 해당하는 상담이 없습니다."}</div>`;
  if (visible.length > renewalVisibleLimit) list.innerHTML += `<button class="secondary-action" type="button" data-renewal-more>20명 더 보기 (${renewalVisibleLimit}/${visible.length})</button>`;
  document.querySelectorAll("#renewalPipelineList .renewal-member-row").forEach((details, index) => {
    const container = details.querySelector(".renewal-care");
    details.addEventListener("toggle", () => {
      if (details.open) renderRenewalCareLink(container, visible[index]);
      else container.replaceChildren();
    });
  });
}

function renderRenewalCaseDetail(row, multiple) {
  const parts = [row.ticketName];
  if (multiple) parts.push(row.reason);
  if (Number.isInteger(row.remainingCount) && !row.reason.includes(`잔여 ${row.remainingCount}회`)) parts.push(`잔여 ${row.remainingCount}회`);
  if (row.weeklyUsagePace) parts.push(`주 ${row.weeklyUsagePace}회`);
  if (row.predictedDepletionDate && !row.reason.includes(row.predictedDepletionDate)) parts.push(`예상 소진 ${row.predictedDepletionDate}`);
  if (row.nextBookingDate) parts.push(`다음 예약 ${row.nextBookingDate}`);
  if (row.member.recentVisitAt) parts.push(`최근 방문 ${compactDateTime(row.member.recentVisitAt)}`);
  if (row.nextActionAt) parts.push(`다시 연락 ${formatDate(row.nextActionAt)}`);
  const canEdit = row.renewalCaseId && row.view !== "history" && row.sourceVerified;
  return `<div class="renewal-case-detail"><p>${escapeHtml(parts.filter(Boolean).join(" · "))}</p>
    ${row.recovered ? "<p>새 수강권이 확인되어 진행 목록에서 제외했습니다.</p>" : !row.sourceVerified ? "<p>회원 원본 확인이 필요합니다.</p>" : ""}
    ${canEdit ? `<div class="renewal-actions"><select aria-label="${escapeHtml(row.name)} ${escapeHtml(row.ticketName)} 상담 상태">
      ${["contacted", "considering", "snoozed", "resolved", "excluded"].map((status) => `<option value="${status}"${row.workflowStatus === status ? " selected" : ""}>${status === "snoozed" ? "7일 후" : renewalWorkflowStatusLabel(status)}</option>`).join("")}
      </select><button type="button" data-renewal-action="selected" data-renewal-case-id="${escapeHtml(row.renewalCaseId)}">저장</button></div>` : ""}
  </div>`;
}

function renewalWorkflowStatusLabel(status) {
  return (
    {
      open: "확인",
      contacted: "연락완료",
      considering: "고민중",
      snoozed: "재확인예약",
      resolved: "재등록완료",
      excluded: "재등록 의사 없음",
    }[status] || "확인"
  );
}

async function handleRenewalActionClick(event) {
  if (event.target.closest("[data-renewal-more]")) {
    renewalVisibleLimit += 20;
    renderRenewalPipeline();
    return;
  }
  const button = event.target.closest("[data-renewal-action]");
  if (!button) return;
  const caseId = String(button.dataset.renewalCaseId || "");
  const workflowStatus = String(button.dataset.renewalAction === "selected" ? button.closest(".renewal-actions")?.querySelector("select")?.value : button.dataset.renewalAction || "");
  if (!caseId || !["contacted", "considering", "snoozed", "resolved", "excluded"].includes(workflowStatus)) return;
  if (workflowStatus === "excluded" && !window.confirm("재등록 의사 없음으로 처리할까요? 현재 재등록 목록에서 숨겨집니다.")) return;
  button.disabled = true;
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) throw new Error("운영자 로그인이 필요합니다.");
    const now = new Date();
    const update = {
      workflowStatus,
      operatorUpdatedAt: runtime.serverTimestamp(),
      operatorUpdatedByUid: user.uid,
      updatedAt: runtime.serverTimestamp(),
    };
    if (workflowStatus === "snoozed") {
      const next = new Date(now);
      next.setDate(next.getDate() + 7);
      update.nextActionAt = runtime.Timestamp.fromDate(next);
    } else {
      update.nextActionAt = null;
    }
    await runtime.updateDoc(runtime.doc(runtime.db, "renewalCases", caseId), update);
    await refresh();
  } catch (error) {
    window.alert(error?.message || "재등록 상태를 저장하지 못했습니다.");
  } finally {
    button.disabled = false;
  }
}

function renderBusinessFallback(error) {
  if (!qs("businessMonthSelect")) return;
  qs("businessSnapshotStatus").textContent = error ? "권한 확인" : "대기";
  qs("businessSnapshotStatus").className = "pill warn";
  setText("businessHeroValue", "데이터 연결 대기");
  setText("businessHeroNote", error?.message || "데이터 권한 또는 월별 요약 확인이 필요합니다.");
  renderBusinessMemberInsights([]);
}

function staffHrCardFor(staffId) {
  return (state.staffHrCards || []).find((card) => String(card.staffId || card.id) === String(staffId)) || null;
}

function staffLatestSubmission(staffId) {
  return (
    (state.staffEvaluationSubmissions || [])
      .filter((item) => String(item.staffId || "") === String(staffId))
      .sort((a, b) => timestampMs(b.submittedAt || b.updatedAt) - timestampMs(a.submittedAt || a.updatedAt))[0] || null
  );
}

function staffEvaluationIdentityPhone(item) {
  return normalizePhone(
    item?.applicantPhone || item?.staffPhone || item?.phone || item?.mobile || item?.phoneNumber || "",
  );
}

function promotedStaffEvaluationKey(rows, item) {
  const phone = staffEvaluationIdentityPhone(item);
  if (phone.length < 10) return "";
  const matches = [...rows.values()].filter(
    (row) => row.employmentSource === "staffs" && row.isCurrentStaff && row.identityPhone === phone,
  );
  return matches.length === 1 ? matches[0].key : "";
}

function staffEvaluationRows() {
  const rows = new Map();
  for (const staff of state.staffItems || []) {
    const key = String(staff.staffId || staff.id || staff.name || "");
    if (!key) continue;
    const applicantEvaluation = Boolean(staff.applicantEvaluation || staff.role === "applicant");
    const role = staff.role || "instructor";
    const isTeachingRole = ["instructor", "owner"].includes(String(role));
    const employed = ["current", "inactive"].includes(staff.employmentStatus)
      ? staff.employmentStatus === "current"
      : staff.active === true;
    const isCurrentStaff = employed && !applicantEvaluation && isTeachingRole;
    rows.set(key, {
      key,
      staffId: staff.staffId || staff.id || "",
      name: staff.name || "이름 없음",
      role,
      submissions: [],
      card: null,
      applicantEvaluation,
      staffActive: staff.active === true,
      isCurrentStaff,
      employmentSource: "staffs",
      employmentStatus: staff.employmentStatus,
      employmentSyncSource: staff.employmentSource,
      employmentSyncedAt: staff.employmentSyncedAt,
      identityPhone: staffEvaluationIdentityPhone(staff),
    });
  }

  for (const card of state.staffHrCards || []) {
    const sourceKey = String(card.staffId || card.id || card.staffName || "");
    const key = rows.has(sourceKey) ? sourceKey : promotedStaffEvaluationKey(rows, card) || sourceKey;
    if (!key) continue;
    const applicantEvaluation = Boolean(card.applicantEvaluation || card.staffRole === "applicant");
    if (!rows.has(key)) {
      rows.set(key, {
        key,
        staffId: card.staffId || card.id || "",
        name: card.staffName || "강사",
        role: card.staffRole || "instructor",
        submissions: [],
        card,
        applicantEvaluation,
        staffActive: false,
        isCurrentStaff: false,
        employmentSource: "hrCard",
        identityPhone: staffEvaluationIdentityPhone(card),
      });
    } else {
      const row = rows.get(key);
      row.card = card;
      const promotedToCurrentStaff = row.employmentSource === "staffs" && row.isCurrentStaff;
      row.applicantEvaluation = Boolean(row.applicantEvaluation || (applicantEvaluation && !promotedToCurrentStaff));
      if (applicantEvaluation && !promotedToCurrentStaff) {
        row.isCurrentStaff = false;
        row.role = "applicant";
      }
    }
  }

  for (const submission of state.staffEvaluationSubmissions || []) {
    const sourceKey = String(submission.staffId || submission.staffName || submission.id || "");
    const key = rows.has(sourceKey) ? sourceKey : promotedStaffEvaluationKey(rows, submission) || sourceKey;
    if (!key) continue;
    const applicantEvaluation = Boolean(submission.applicantEvaluation || submission.staffRole === "applicant");
    if (!rows.has(key)) {
      rows.set(key, {
        key,
        staffId: submission.staffId || "",
        name: submission.staffName || "강사",
        role: submission.staffRole || "instructor",
        submissions: [],
        card: null,
        applicantEvaluation,
        staffActive: false,
        isCurrentStaff: false,
        employmentSource: "submission",
        identityPhone: staffEvaluationIdentityPhone(submission),
      });
    }
    rows.get(key).submissions.push(submission);
    if (applicantEvaluation && !(rows.get(key).employmentSource === "staffs" && rows.get(key).isCurrentStaff)) {
      const row = rows.get(key);
      row.applicantEvaluation = true;
      row.isCurrentStaff = false;
      row.role = "applicant";
    }
  }

  return [...rows.values()].map((row) => {
    const cardLatest =
      row.card?.latestQuiz && Number.isFinite(Number(row.card.latestQuiz.scorePercent))
        ? {
            ...row.card.latestQuiz,
            staffId: row.staffId,
            staffName: row.name,
            staffRole: row.role,
          }
        : null;
    const candidates = cardLatest ? [...row.submissions, cardLatest] : row.submissions;
    const seen = new Set();
    const submissions = candidates
      .filter((item) => Number.isFinite(Number(item.scorePercent)))
      .filter((item) => {
        const key = String(item.submissionId || `${item.staffId || row.staffId}_${item.submittedAt || item.updatedAt || item.scorePercent}`);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => timestampMs(b.submittedAt || b.updatedAt) - timestampMs(a.submittedAt || a.updatedAt));
    const scores = submissions.map((item) => toNumber(item.scorePercent));
    const bestFromCard = Number(row.card?.quizSummary?.bestScorePercent);
    const latest = submissions[0] || null;
    return {
      ...row,
      submissions,
      latest,
      latestScore: latest ? Math.round(toNumber(latest.scorePercent)) : null,
      bestScore: scores.length || Number.isFinite(bestFromCard) ? Math.round(Math.max(...scores, Number.isFinite(bestFromCard) ? bestFromCard : 0)) : null,
      attempts: Math.max(submissions.length, toNumber(row.card?.quizSummary?.attempts)),
      status: latest?.status || "pending",
      employmentState: staffEmploymentState(row),
    };
  });
}

function staffEmploymentState(row) {
  if (row.applicantEvaluation || row.role === "applicant") return "applicant";
  if (row.isCurrentStaff) return "current";
  if (["manager", "viewer"].includes(String(row.role || ""))) return "operator";
  return "inactive";
}

function staffEmploymentLabel(row) {
  const state = row.employmentState || staffEmploymentState(row);
  if (state === "current") return "현재 근무중";
  if (state === "operator") return "운영자 계정";
  if (state === "applicant") return "지원자/시험 기록";
  return "비근무/퇴사 기록";
}

function staffEmploymentBasis(row) {
  if (row.employmentSource !== "staffs") return "기록 보존 기준";
  if (!["current", "inactive"].includes(row.employmentStatus)) return "기존 active 기준 · 근무 명단 동기화 대기";
  const source = row.employmentSyncSource === "studiomate_staff_tab_browser_scan" ? "StudioMate 근무 명단" : "근무 상태 기록";
  return source + (row.employmentSyncedAt ? " · 확인 " + formatDate(row.employmentSyncedAt) : " · 확인 시각 없음");
}

function staffEmploymentPill(row) {
  const state = row.employmentState || staffEmploymentState(row);
  const tone = state === "current" ? "good" : state === "applicant" ? "warn" : "muted";
  return `<span class="pill ${tone}">${escapeHtml(staffEmploymentLabel(row))}</span>`;
}

function normalizeStaffMatchName(value) {
  return String(value || "")
    .replace(/\s+/g, "")
    .trim();
}

function sameStaffName(left, right) {
  const a = normalizeStaffMatchName(left);
  const b = normalizeStaffMatchName(right);
  return Boolean(a && b && a === b);
}

function staffMonthlyMetrics(row) {
  const snapshot = state.businessSnapshot || {};
  const stats = (snapshot.instructorStats || []).filter((item) => sameStaffName(item.name, row.name));
  const sales = (snapshot.instructorRevenue || []).filter((item) => sameStaffName(item.name, row.name));
  const byMonth = new Map();
  for (const item of stats) {
    byMonth.set(item.month, {
      month: item.month,
      reservationRate: item.reservationRate,
      attendanceRate: item.attendanceRate,
      averageGroupMembers: item.averageGroupMembers,
      groupLessonCount: item.groupLessonCount,
    });
  }
  for (const item of sales) {
    const current = byMonth.get(item.month) || { month: item.month };
    byMonth.set(item.month, {
      ...current,
      revenue: item.revenue,
      pretaxAmount: item.pretaxAmount,
      payoutAmount: item.payoutAmount,
    });
  }
  return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
}

function metricMonthAge(value, referenceDate = new Date()) {
  const month = normMonth(value);
  if (!month) return Number.POSITIVE_INFINITY;
  const [year, monthNumber] = month.split("-").map(Number);
  return (referenceDate.getFullYear() - year) * 12 + (referenceDate.getMonth() + 1 - monthNumber);
}

function currentStaffMetric(metrics = []) {
  const latest = metrics.at(-1) || null;
  return latest && metricMonthAge(latest.month) <= 2 ? latest : null;
}

function validMetricRate(value) {
  if (!hasMetricValue(value)) return null;
  const numeric = toNumber(value);
  return numeric >= 0 && numeric <= 100 ? numeric : null;
}

function formatMetricRate(value) {
  const numeric = validMetricRate(value);
  return numeric === null ? (hasMetricValue(value) ? "원본 확인" : "자료 없음") : `${numeric.toFixed(1).replace(/\.0$/, "")}%`;
}

function hasMetricValue(value) {
  return value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value));
}

function formatMetricNumber(value, suffix = "") {
  return hasMetricValue(value) ? `${toNumber(value).toLocaleString("ko-KR")}${suffix}` : "자료 없음";
}

function scoreBand(score) {
  if (!hasMetricValue(score)) return { label: "평가 전", tone: "muted" };
  if (score >= 85) return { label: "우수", tone: "good" };
  if (score >= 75) return { label: "안정", tone: "good" };
  if (score >= 65) return { label: "관찰", tone: "warn" };
  return { label: "개선필요", tone: "danger" };
}

function normalizeGroupAverageScore(value) {
  if (!hasMetricValue(value)) return null;
  const targetAverage = 4.5;
  return Math.max(0, Math.min(100, Math.round((toNumber(value) / targetAverage) * 100)));
}

function staffCompositeScore(row, metrics, latestQuiz) {
  const latestMetric = currentStaffMetric(metrics);
  const definitions = [
    {
      key: "quiz",
      label: "평가 퀴즈",
      weight: 35,
      value: hasMetricValue(latestQuiz?.scorePercent) ? Math.max(0, Math.min(100, toNumber(latestQuiz.scorePercent))) : null,
      display: hasMetricValue(latestQuiz?.scorePercent) ? `${Math.round(toNumber(latestQuiz.scorePercent))}점` : "평가 전",
    },
    {
      key: "reservation",
      label: "그룹 예약률",
      weight: 30,
      value: latestMetric ? validMetricRate(latestMetric.reservationRate) : null,
      display: latestMetric ? formatMetricRate(latestMetric.reservationRate) : "연결 대기",
    },
    {
      key: "averageMembers",
      label: "그룹 평균인원",
      weight: 25,
      value: latestMetric ? normalizeGroupAverageScore(latestMetric.averageGroupMembers) : null,
      display: latestMetric ? formatMetricNumber(latestMetric.averageGroupMembers, "명") : "연결 대기",
    },
    {
      key: "attendance",
      label: "그룹 출석률",
      weight: 10,
      value: latestMetric ? validMetricRate(latestMetric.attendanceRate) : null,
      display: latestMetric ? formatMetricRate(latestMetric.attendanceRate) : "연결 대기",
    },
  ];
  const active = definitions.filter((item) => hasMetricValue(item.value));
  const totalWeight = active.reduce((sum, item) => sum + item.weight, 0);
  const score = hasMetricValue(latestQuiz?.scorePercent) && latestMetric && active.length >= 3 && totalWeight >= 65
    ? Math.round(active.reduce((sum, item) => sum + item.value * item.weight, 0) / totalWeight)
    : null;
  return {
    score,
    band: scoreBand(score),
    components: definitions,
    activeCount: active.length,
    totalCount: definitions.length,
    coverage: totalWeight,
    note:
      row.employmentState === "current"
        ? "현재 연결된 항목만 100점으로 환산합니다."
        : "비근무/지원자/운영자 기록은 참고 점수로만 표시합니다.",
  };
}

function renderStaffDetail(row) {
  const container = qs("staffDetailCard");
  if (!container) return;
  if (!row) {
    setText("staffDetailTitle", "강사 세부 지표");
    setText("staffDetailSubtitle", "강사 이름을 선택하면 퀴즈 답변과 월별 운영 지표가 표시됩니다.");
    container.innerHTML = `<div class="empty-state">강사 리스트에서 이름을 선택해 주세요.</div>`;
    return;
  }

  const metrics = staffMonthlyMetrics(row);
  const historicalLatestMetric = metrics.at(-1) || null;
  const latestMetric = currentStaffMetric(metrics);
  const latestQuiz = row.latest || row.card?.latestQuiz || null;
  const q19 = latestQuiz ? staffEssayScoreInfo(latestQuiz) : null;
  const recentSubmissions = row.submissions.slice(0, 5);
  const lastUpdated = latestMetric?.month
    ? `${formatMonth(latestMetric.month)} 운영 지표`
    : historicalLatestMetric?.month
      ? `${formatMonth(historicalLatestMetric.month)} 이후 지표 지연`
      : "운영 지표 연결 대기";
  const composite = staffCompositeScore(row, metrics, latestQuiz);

  setText("staffDetailTitle", `${row.name || "강사"} 세부 지표`);
  setText(
    "staffDetailSubtitle",
    [
      staffEmploymentLabel(row),
      { owner: "운영자", instructor: "강사", manager: "관리자" }[row.role] || "강사",
      latestQuiz ? `최근 평가 ${Math.round(toNumber(latestQuiz.scorePercent))}점` : "평가 기록 없음",
      lastUpdated,
    ]
      .filter(Boolean)
      .join(" · "),
  );

  const metricCards = [
    {
      label: "최근 평가 점수",
      value: latestQuiz ? `${Math.round(toNumber(latestQuiz.scorePercent))}점` : "미응시",
      note: latestQuiz?.submittedAt ? formatDate(latestQuiz.submittedAt) : "퀴즈 제출 대기",
    },
    {
      label: "월별 그룹 예약률",
      value: latestMetric ? formatMetricRate(latestMetric.reservationRate) : "연결 대기",
      note: latestMetric?.month ? formatMonth(latestMetric.month) : "월별 강사 지표",
    },
    {
      label: "월별 그룹 평균인원",
      value: latestMetric ? formatMetricNumber(latestMetric.averageGroupMembers, "명") : "연결 대기",
      note: latestMetric?.month ? "강사통계 기준" : "강사통계 연결 대기",
    },
    {
      label: "월 수업 개수",
      value: latestMetric?.groupLessonCount === null || latestMetric?.groupLessonCount === undefined ? "연결 대기" : formatMetricNumber(latestMetric.groupLessonCount, "개"),
      note: latestMetric?.groupLessonCount === null || latestMetric?.groupLessonCount === undefined ? "수업수 연결 필요" : "강사통계 기준",
    },
  ];

  const metricRows = metrics.slice(-6).reverse();
  container.innerHTML = `
    <div class="staff-composite-card">
      <div class="staff-composite-head">
        <div>
          <span>강사 평가 종합 점수</span>
          <strong>${composite.score === null ? "산출 대기" : `${composite.score}점`}</strong>
          <em>평가 자료 ${composite.activeCount}/${composite.totalCount}개</em>
        </div>
        <span class="pill ${escapeHtml(composite.band.tone)}">${escapeHtml(composite.band.label)}</span>
      </div>
      <p>${escapeHtml(composite.note)}</p>
      <div class="staff-score-rules">
        ${composite.components
          .map(
            (item) => `
              <div>
                <span>${escapeHtml(item.label)}</span>
                <strong>${escapeHtml(`${item.weight}%`)}</strong>
                <em>${escapeHtml(item.display)}</em>
              </div>
            `,
          )
          .join("")}
      </div>
      <p class="meta-line">추후 월 수업수, 회원만족도, 클레임 현황이 연결되면 산식 v2에 반영합니다.</p>
    </div>

    <div class="staff-detail-kpis">
      <div class="staff-detail-kpi staff-detail-kpi-status">
        <span>근무 상태</span>
        <strong>${escapeHtml(staffEmploymentLabel(row))}</strong>
        <em>${escapeHtml(staffEmploymentBasis(row))}</em>
      </div>
      ${metricCards
        .map(
          (item) => `
            <div class="staff-detail-kpi">
              <span>${escapeHtml(item.label)}</span>
              <strong>${escapeHtml(item.value)}</strong>
              <em>${escapeHtml(item.note)}</em>
            </div>
          `,
        )
        .join("")}
    </div>

    <div class="staff-detail-section">
      <h3>최근 퀴즈 답변</h3>
      ${
        latestQuiz
          ? `
            <div class="staff-detail-quiz">
              <div>
                <strong>${escapeHtml(`${Math.round(toNumber(latestQuiz.scorePercent))}점`)}</strong>
                <span>${escapeHtml(
                  [
                    latestQuiz.scoredPointTotal ? `${toNumber(latestQuiz.earnedPointTotal)}/${toNumber(latestQuiz.scoredPointTotal)}점` : "",
                    `${toNumber(latestQuiz.correctCount)}/${toNumber(latestQuiz.scoredQuestionCount)}문항`,
                    formatDate(latestQuiz.submittedAt || latestQuiz.updatedAt),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                )}</span>
              </div>
              ${pill(latestQuiz.status || "unknown")}
            </div>
            ${
              q19
                ? `<div class="essay-answer-preview staff-detail-answer"><strong>Q19 서술형</strong><br />${escapeHtml(q19.text || "답변 없음")}</div>`
                : ""
            }
          `
          : `<div class="empty-state">아직 퀴즈 제출 기록이 없습니다.</div>`
      }
    </div>

    <div class="staff-detail-section">
      <h3>월별 그룹 운영 지표</h3>
      ${
        metricRows.length
          ? `
            <div class="staff-metric-table" role="table" aria-label="${escapeHtml(row.name)} 월별 그룹 운영 지표">
              <div role="row">
                <span role="columnheader">월</span>
                <span role="columnheader">예약률</span>
                <span role="columnheader">출석률</span>
                <span role="columnheader">평균인원</span>
                <span role="columnheader">수업수</span>
              </div>
              ${metricRows
                .map(
                  (item) => `
                    <div role="row">
                      <strong role="cell">${escapeHtml(formatMonth(item.month))}</strong>
                      <span role="cell">${escapeHtml(formatMetricRate(item.reservationRate))}</span>
                      <span role="cell">${escapeHtml(formatMetricRate(item.attendanceRate))}</span>
                      <span role="cell">${escapeHtml(formatMetricNumber(item.averageGroupMembers, "명"))}</span>
                      <span role="cell">${escapeHtml(
                        item.groupLessonCount === null || item.groupLessonCount === undefined
                          ? "연결 대기"
                          : formatMetricNumber(item.groupLessonCount, "개"),
                      )}</span>
                    </div>
                  `,
                )
                .join("")}
            </div>
          `
          : `<div class="empty-state">이 강사의 월별 그룹 지표가 아직 연결되지 않았습니다.</div>`
      }
    </div>

    <div class="staff-detail-section">
      <h3>평가 제출 이력</h3>
      ${
        recentSubmissions.length
          ? recentSubmissions
              .map(
                (item) => `
                  <div class="staff-detail-history">
                    <strong>${escapeHtml(`${Math.round(toNumber(item.scorePercent))}점`)}</strong>
                    <span>${escapeHtml(formatDate(item.submittedAt || item.updatedAt))}</span>
                    ${pill(item.status || "unknown")}
                  </div>
                `,
              )
              .join("")
          : `<div class="empty-state">평가 제출 이력이 없습니다.</div>`
      }
    </div>

    <div class="staff-detail-section">
      <h3>만족도 · 클레임</h3>
      <div class="staff-signal-grid">
        <div><strong>회원만족도</strong><span>설문 연결 대기</span></div>
        <div><strong>클레임 현황</strong><span>클레임 기록 연결 대기</span></div>
      </div>
    </div>
  `;
}

function renderStaffEvaluationChart() {
  const chart = qs("staffEvaluationChart");
  if (!chart) return;
  const rows = staffEvaluationRows()
    .filter((row) => row.latest && row.employmentState === "current")
    .sort((a, b) => (b.latestScore || 0) - (a.latestScore || 0) || String(a.name).localeCompare(String(b.name), "ko"));

  if (!rows.length) {
    chart.innerHTML = `<div class="empty-state">현재 근무중 강사의 평가 제출 기록이 생기면 점수 차트가 표시됩니다.</div>`;
    return;
  }

  chart.innerHTML = rows
    .map((row) => {
      const latestScore = Math.max(0, Math.min(100, row.latestScore || 0));
      const bestScore = Math.max(0, Math.min(100, row.bestScore || 0));
      const points =
        row.latest?.scoredPointTotal && row.latest?.earnedPointTotal !== undefined
          ? `${toNumber(row.latest.earnedPointTotal)}/${toNumber(row.latest.scoredPointTotal)}점 자동채점`
          : `${row.latest?.correctCount || 0}/${row.latest?.scoredQuestionCount || 0}문항`;
      const note = [formatDate(row.latest.submittedAt || row.latest.updatedAt), `${row.attempts}회 제출`, points]
        .filter(Boolean)
        .join(" · ");
      return `
        <article class="staff-chart-row">
          <div class="staff-chart-copy">
            <strong>${escapeHtml(row.name)}</strong>
            <span>${escapeHtml(note)}</span>
          </div>
          <div class="staff-chart-bars" aria-label="${escapeHtml(row.name)} 평가 점수">
            <div class="staff-chart-track">
              <span class="staff-chart-fill" style="width: ${latestScore}%"></span>
            </div>
            <div class="staff-chart-best" style="left: ${bestScore}%"></div>
          </div>
          <div class="staff-chart-score">
            <strong>${latestScore}점</strong>
            <span>최고 ${bestScore}점</span>
          </div>
          ${pill(row.status)}
        </article>
      `;
    })
    .join("");
}

function renderStaffHr() {
  const list = qs("staffHrList");
  if (!list) return;
  if (readUnavailable("staffs")) {
    ["staffTotal", "staffPassedCount", "staffReviewCount", "staffLatestScore"].forEach((id) => setText(id, "-"));
    list.innerHTML = `<div class="empty-state error-state">강사 명단 원본을 읽지 못했습니다. 0명으로 판단하지 않습니다.</div>`;
    renderStaffDetail(null);
    renderStaffSubmissionHistory();
    renderStaffEvaluationChart();
    return;
  }
  const staffRows = staffEvaluationRows().sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ko"));
  const staffs = staffRows;
  state.staffEvaluationRows = staffRows;
  const submissions = state.staffEvaluationSubmissions || [];
  const reviewCount = submissions.filter((item) => item.status === "review_needed").length;
  const passedCount = submissions.filter((item) => item.status === "passed").length;
  const activeStaffCount = staffs.filter((item) => item.employmentState === "current").length;
  const latest = submissions
    .filter((item) => Number.isFinite(Number(item.scorePercent)))
    .sort((a, b) => timestampMs(b.submittedAt || b.updatedAt) - timestampMs(a.submittedAt || a.updatedAt))[0];

  setText("staffTotal", formatCount(activeStaffCount, "명"));
  setText("staffPassedCount", formatCount(passedCount, "건"));
  setText("staffReviewCount", formatCount(reviewCount, "건"));
  setText("staffLatestScore", latest ? `${Math.round(toNumber(latest.scorePercent))}점` : "-");

  if (!staffs.length) {
    list.innerHTML = `<div class="empty-state">강사 데이터를 불러오면 인사기록카드가 표시됩니다.</div>`;
    renderStaffDetail(null);
    renderStaffSubmissionHistory();
    renderStaffEvaluationChart();
    return;
  }

  const currentStaffs = staffs.filter((staff) => staff.employmentState === "current");
  const inactiveStaffs = staffs.filter((staff) => staff.employmentState !== "current");
  const defaultStaff = currentStaffs[0] || staffs[0];
  if (!selectedStaffKey || !staffs.some((staff) => staff.key === selectedStaffKey)) selectedStaffKey = defaultStaff.key;

  const renderStaffRows = (groupRows) =>
    groupRows
      .map((staff) => {
        const card = staff.card || staffHrCardFor(staff.staffId);
        const latestQuiz = card?.latestQuiz || staff.latest || staffLatestSubmission(staff.staffId) || null;
        const score = latestQuiz ? `${Math.round(toNumber(latestQuiz.scorePercent))}점` : "미응시";
        const bestScore = Number(card?.quizSummary?.bestScorePercent);
        const status = latestQuiz?.status || "pending";
        const roleLabel = staff.applicantEvaluation || staff.role === "applicant" ? "지원자" : staff.role || "instructor";
        const meta = [
          staffEmploymentLabel(staff),
          roleLabel,
          staff.phoneLast4 ? `끝자리 ${staff.phoneLast4}` : "",
          latestQuiz?.submittedAt ? `최근 ${formatDate(latestQuiz.submittedAt)}` : "퀴즈 기록 없음",
        ]
          .filter(Boolean)
          .join(" · ");
        const active = staff.key === selectedStaffKey ? " is-active" : "";
        return `
        <article class="status-row staff-card-row${active}">
          <button class="staff-card-button" type="button" data-staff-detail-key="${escapeHtml(staff.key)}" aria-label="${escapeHtml(staff.name || "강사")} 세부 지표 보기">
            <strong>${escapeHtml(staff.name || "이름 없음")}</strong>
            <p class="meta-line">${escapeHtml(meta)}</p>
            <p class="note-line">최근 평가: ${escapeHtml(score)} · 최고 ${Number.isFinite(bestScore) && bestScore > 0 ? Math.round(bestScore) : "-"}점</p>
          </button>
          <div class="staff-card-badges">
            ${staffEmploymentPill(staff)}
            ${pill(status)}
          </div>
        </article>
      `;
      })
      .join("");

  const renderStaffGroup = (title, description, groupRows, tone = "", open = false) => `
    <details class="staff-card-group ${tone}" ${open ? "open" : ""}>
      <summary class="staff-card-group-title">
        <strong>${escapeHtml(title)}</strong>
        <span>${escapeHtml(description)} · ${groupRows.length}명</span>
      </summary>
      <div class="staff-card-group-body">
        ${groupRows.length ? renderStaffRows(groupRows) : `<div class="empty-state">해당 기록이 없습니다.</div>`}
      </div>
    </details>
  `;

  const inactiveContainsSelected = inactiveStaffs.some((staff) => staff.key === selectedStaffKey);
  list.innerHTML = [
    renderStaffGroup("현재 근무중", "StudioMate 근무 명단", currentStaffs, "is-current", true),
    renderStaffGroup(
      "비근무 · 지원자 · 운영자 기록",
      "입사시험 제출자, 퇴사/비활성 강사, 운영자 계정, 기록만 남은 대상을 분리 보관합니다.",
      inactiveStaffs,
      "is-archived",
      inactiveContainsSelected,
    ),
  ].join("");
  renderStaffDetail(staffs.find((staff) => staff.key === selectedStaffKey) || staffs[0]);
  renderStaffSubmissionHistory();
  renderStaffEvaluationChart();
}

function staffEssayScoreInfo(item) {
  const answer = (item.answers || []).find((entry) => entry?.questionId === "q19_imprint_description");
  if (!answer) return null;
  const points = toNumber(answer.points || 10);
  const earnedPoints = Number.isFinite(Number(answer.earnedPoints)) ? toNumber(answer.earnedPoints) : 0;
  const manual = answer.manualOverride || item.manualScoreOverrides?.q19_imprint_description || null;
  const text = item.openResponses?.q19_imprint_description || answer.answerText || "";
  const feedback = answer.rubricScore?.feedback || "";
  return {
    questionId: "q19_imprint_description",
    points,
    earnedPoints,
    text,
    feedback,
    manual,
  };
}

function renderStaffSubmissionHistory() {
  const list = qs("staffEvaluationSubmissionList");
  if (!list) return;
  const items = [...(state.staffEvaluationSubmissions || [])]
    .sort((a, b) => timestampMs(b.submittedAt || b.updatedAt) - timestampMs(a.submittedAt || a.updatedAt))
    .slice(0, 20);
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">최근 강사 평가 퀴즈 제출 이력이 없습니다.</div>`;
    return;
  }
  list.innerHTML = items
    .map((item) => {
      const essay = staffEssayScoreInfo(item);
      const detail = [
        `${Math.round(toNumber(item.scorePercent))}점`,
        item.scoredPointTotal ? `${toNumber(item.earnedPointTotal)}/${toNumber(item.scoredPointTotal)}점 채점` : "",
        `${toNumber(item.correctCount)}/${toNumber(item.scoredQuestionCount)}문항`,
        formatDate(item.submittedAt || item.updatedAt),
        item.submittedByName ? `제출 ${item.submittedByName}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return `
        <div class="status-row">
          <div>
            <strong>${escapeHtml(item.staffName || "강사")}</strong>
            <p class="meta-line">${escapeHtml(detail)}</p>
            ${
              item.incorrectQuestionIds?.length
                ? `<p class="note-line">확인 문항: ${escapeHtml(item.incorrectQuestionIds.join(", "))}</p>`
                : `<p class="meta-line">확인 필요한 오답 없음</p>`
            }
            ${
              essay
                ? `
                  <form class="staff-score-adjust" data-staff-essay-score-form data-submission-id="${escapeHtml(item.submissionId || item.id || "")}" data-question-id="${escapeHtml(essay.questionId)}">
                    <div class="staff-score-adjust-copy">
                      <span>서술형 Q19</span>
                      <strong>${escapeHtml(`${essay.earnedPoints}/${essay.points}점`)}</strong>
                      ${essay.manual ? `<em>관리자 수정됨 · ${escapeHtml(essay.manual.adjustedByName || "")}</em>` : `<em>1차 자동채점</em>`}
                    </div>
                    ${essay.feedback ? `<p class="note-line">${escapeHtml(essay.feedback)}</p>` : ""}
                    ${essay.text ? `<p class="essay-answer-preview">${escapeHtml(essay.text)}</p>` : `<p class="meta-line">서술형 답변 없음</p>`}
                    <label>
                      <span>수정 점수</span>
                      <input type="number" name="earnedPoints" min="0" max="${escapeHtml(essay.points)}" step="0.5" value="${escapeHtml(essay.earnedPoints)}" />
                    </label>
                    <label>
                      <span>수정 메모</span>
                      <input type="text" name="note" maxlength="120" placeholder="예: 핵심 정의 보완 인정" />
                    </label>
                    <button class="secondary-action" type="submit">서술형 점수 저장</button>
                    <p class="form-status" data-staff-essay-score-status></p>
                  </form>
                `
                : ""
            }
          </div>
          ${pill(item.status || "unknown")}
        </div>
      `;
    })
    .join("");
}

async function handleStaffEssayScoreAdjustSubmit(event, form) {
  event.preventDefault();
  const button = form.querySelector("button[type='submit']");
  const status = form.querySelector("[data-staff-essay-score-status]");
  const submissionId = form.dataset.submissionId || "";
  const questionId = form.dataset.questionId || "q19_imprint_description";
  const earnedPoints = Number(form.elements.earnedPoints?.value || "");
  const note = String(form.elements.note?.value || "").trim();
  if (!submissionId || !Number.isFinite(earnedPoints)) {
    if (status) status.textContent = "제출 기록과 점수를 확인해 주세요.";
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "저장 중";
  }
  if (status) status.textContent = "서술형 점수를 저장하고 인사기록카드를 갱신합니다.";
  try {
    const runtime = await initFirebase();
    const adjustScore = runtime.httpsCallable(runtime.functionsClient, "adjustInstructorEvaluationEssayScore");
    const result = await adjustScore({ submissionId, questionId, earnedPoints, note });
    const data = result?.data || {};
    if (status) {
      status.textContent = `저장 완료 · 총점 ${Math.round(toNumber(data.scorePercent))}점 · ${statusLabel(data.status)}`;
      status.className = "form-status good";
    }
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("서술형 점수 수정은 운영자 권한이 필요합니다.");
    if (status) {
      status.textContent = error?.message || "서술형 점수를 저장하지 못했습니다.";
      status.className = "form-status danger";
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "서술형 점수 저장";
    }
  }
}

function setEvaluationQuizStatus(message, tone = "") {
  const element = qs("evaluationQuizStatus");
  if (!element) return;
  element.textContent = message;
  element.className = `form-status ${tone}`.trim();
}

function cssNameSelector(value) {
  const text = String(value || "");
  if (window.CSS?.escape) return CSS.escape(text);
  return text.replace(/["\\]/g, "\\$&");
}

async function loadInstructorEvaluationQuiz() {
  const form = qs("instructorEvaluationQuizForm");
  if (!form) return;
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("강사 평가 퀴즈는 로그인 후 작성할 수 있습니다.");
      return;
    }
    const getQuiz = runtime.httpsCallable(runtime.functionsClient, "getInstructorEvaluationQuiz");
    const result = await getQuiz({});
    const data = result?.data || {};
    state.instructorEvaluationQuiz = data.quiz || null;
    state.instructorEvaluationTargets = data.targetStaffs || [];
    renderInstructorEvaluationQuiz();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("강사 평가 퀴즈는 사용 가능한 강사 계정이 필요합니다.");
    setEvaluationQuizStatus(error?.message || "퀴즈를 불러오지 못했습니다.", "danger");
  }
}

function renderInstructorEvaluationQuiz() {
  const quiz = state.instructorEvaluationQuiz;
  const questionList = qs("evaluationQuizQuestions");
  const targetSelect = qs("evaluationTargetStaff");
  if (!quiz || !questionList) return;
  setText("evaluationQuizTitle", quiz.title || "강사 평가 퀴즈");
  setText("evaluationQuizDescription", quiz.description || "ARCHIVE PILATES 운영 기준을 확인합니다.");
  if (targetSelect) {
    targetSelect.innerHTML = (state.instructorEvaluationTargets || [])
      .map((staff) => `<option value="${escapeHtml(staff.staffId)}">${escapeHtml(staff.name)} · ${escapeHtml(staff.role || "instructor")}</option>`)
      .join("");
  }
  questionList.innerHTML = (quiz.questions || [])
    .map((question, index) => {
      const label = `${index + 1}. ${escapeHtml(question.title)}`;
      if (question.type === "short_text") {
        return `
          <fieldset class="quiz-question">
            <legend>${label}</legend>
            ${question.description ? `<p>${escapeHtml(question.description)}</p>` : ""}
            <textarea name="${escapeHtml(question.questionId)}" rows="4" placeholder="짧게 작성해 주세요."></textarea>
          </fieldset>
        `;
      }
      if (question.type === "fill_blank") {
        return `
          <fieldset class="quiz-question">
            <legend>${label}</legend>
            ${question.description ? `<p>${escapeHtml(question.description)}</p>` : ""}
            <input type="text" name="${escapeHtml(question.questionId)}" placeholder="정답을 입력해 주세요." ${question.required ? "required" : ""} />
          </fieldset>
        `;
      }
      return `
        <fieldset class="quiz-question">
          <legend>${label}</legend>
          ${question.description ? `<p>${escapeHtml(question.description)}</p>` : ""}
          <div class="quiz-options">
            ${(question.options || [])
              .map(
                (option) => `
                  <label>
                    <input type="radio" name="${escapeHtml(question.questionId)}" value="${escapeHtml(option.optionId)}" ${question.required ? "required" : ""} />
                    <span>${escapeHtml(option.label)}</span>
                  </label>
                `,
              )
              .join("")}
          </div>
        </fieldset>
      `;
    })
    .join("");
  setEvaluationQuizStatus(`합격 기준 ${toNumber(quiz.passScore)}점입니다. 제출 결과는 강사별 인사기록카드에 저장됩니다.`);
}

async function handleInstructorEvaluationQuizSubmit(event) {
  event.preventDefault();
  const quiz = state.instructorEvaluationQuiz;
  const button = qs("evaluationQuizSubmit");
  if (!quiz) {
    setEvaluationQuizStatus("퀴즈를 먼저 불러와 주세요.", "danger");
    return;
  }
  const form = qs("instructorEvaluationQuizForm");
  const answers = {};
  for (const question of quiz.questions || []) {
    if (question.type === "short_text" || question.type === "fill_blank") {
      answers[question.questionId] = String(form?.elements?.[question.questionId]?.value || "").trim();
    } else {
      const checked = document.querySelector(`input[name="${cssNameSelector(question.questionId)}"]:checked`);
      answers[question.questionId] = checked?.value || "";
    }
  }
  if (button) {
    button.disabled = true;
    button.textContent = "제출 중";
  }
  setEvaluationQuizStatus("정답 채점과 인사기록카드 반영을 진행합니다.", "warn");
  try {
    const runtime = await initFirebase();
    const submitQuiz = runtime.httpsCallable(runtime.functionsClient, "submitInstructorEvaluationQuiz");
    const result = await submitQuiz({
      staffId: qs("evaluationTargetStaff")?.value || "",
      answers,
    });
    const data = result?.data || {};
    const passed = Boolean(data.passed);
    setEvaluationQuizStatus(
      `${data.staffName || "강사"} 평가 퀴즈 저장 완료 · ${Math.round(toNumber(data.scorePercent))}점 · ${passed ? "합격" : "검토 필요"}`,
      passed ? "good" : "warn",
    );
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("강사 평가 퀴즈 제출 권한을 확인해 주세요.");
    setEvaluationQuizStatus(error?.message || "퀴즈 제출에 실패했습니다.", "danger");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "평가 퀴즈 제출";
    }
  }
}

const INSTAGRAM_CONTENT_TYPE_LABELS = {
  image: "이미지",
  carousel: "캐러셀",
  reel: "릴스",
};

const INSTAGRAM_PILLAR_LABELS = {
  brand_method: "브랜드·메소드",
  local_operations: "명지점·현장",
  promotion: "프로모션·전환",
  people_community: "사람·커뮤니티",
};

function instagramItemTime(item) {
  return item.publishedAt || item.publishAt || item.updatedAt || item.createdAt;
}

function instagramContentTypeLabel(value) {
  return INSTAGRAM_CONTENT_TYPE_LABELS[String(value || "")] || "게시물";
}

function instagramPillarLabel(value) {
  return INSTAGRAM_PILLAR_LABELS[String(value || "")] || "콘텐츠";
}

function instagramHttpsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function instagramMediaRowsFromForm() {
  const contentType = String(qs("instagramContentType")?.value || "image");
  const altText = String(qs("instagramAltText")?.value || "").trim();
  return String(qs("instagramMediaInput")?.value || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const explicitVideo = /^(video|영상)\s*[:|]\s*/i.test(line);
      const explicitImage = /^(image|이미지)\s*[:|]\s*/i.test(line);
      const url = line.replace(/^(video|영상|image|이미지)\s*[:|]\s*/i, "").trim();
      const path = url.split(/[?#]/)[0].toLowerCase();
      const inferredVideo = /\.(mp4|mov|m4v|webm)$/.test(path);
      return {
        type: contentType === "reel" || explicitVideo || (!explicitImage && inferredVideo) ? "video" : "image",
        url,
        altText: index === 0 ? altText : "",
      };
    });
}

function instagramDraftPayload(intent = "draft") {
  return {
    contentId: String(qs("instagramContentId")?.value || "").trim(),
    contentType: String(qs("instagramContentType")?.value || "image"),
    pillar: String(qs("instagramPillar")?.value || "brand_method"),
    publishAt: String(qs("instagramPublishAt")?.value || ""),
    location: String(qs("instagramLocation")?.value || "").trim(),
    media: instagramMediaRowsFromForm(),
    altText: String(qs("instagramAltText")?.value || "").trim(),
    caption: String(qs("instagramCaption")?.value || "").trim(),
    cta: String(qs("instagramCta")?.value || "").trim(),
    intent,
  };
}

function setInstagramFormStatus(message, tone = "") {
  const element = qs("instagramFormStatus");
  if (!element) return;
  element.textContent = message;
  element.className = `form-status ${tone}`.trim();
}

function setDefaultInstagramPublishAt() {
  const input = qs("instagramPublishAt");
  if (!input || input.value) return;
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(12, 0, 0, 0);
  input.value = localDateTimeInputValue(date);
}

function localDateTimeInputValue(value) {
  const date = value instanceof Date ? value : new Date(timestampMs(value));
  if (Number.isNaN(date.getTime())) return "";
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function instagramContentById(contentId) {
  return (state.instagramDashboard?.items || []).find((item) => item.contentId === contentId) || null;
}

function instagramMediaInputValue(item) {
  return (item.media || [])
    .map((asset) => `${asset.type === "video" ? "영상" : "이미지"}: ${asset.url || ""}`)
    .join("\n");
}

function editInstagramContent(item) {
  if (!item) return;
  const composer = qs("instagramComposer");
  if (composer) composer.open = true;
  if (qs("instagramContentId")) qs("instagramContentId").value = item.contentId || "";
  if (qs("instagramContentType")) qs("instagramContentType").value = item.contentType || "image";
  if (qs("instagramPillar")) qs("instagramPillar").value = item.pillar || "brand_method";
  if (qs("instagramPublishAt")) qs("instagramPublishAt").value = localDateTimeInputValue(item.publishAt);
  if (qs("instagramLocation")) qs("instagramLocation").value = item.location || "부산 명지";
  if (qs("instagramMediaInput")) qs("instagramMediaInput").value = instagramMediaInputValue(item);
  if (qs("instagramAltText")) qs("instagramAltText").value = item.media?.[0]?.altText || "";
  if (qs("instagramCaption")) qs("instagramCaption").value = item.caption || "";
  if (qs("instagramCta")) qs("instagramCta").value = item.cta || "";
  setInstagramFormStatus("내용을 수정한 뒤 초안 저장 또는 검토 요청을 선택하세요.", "warn");
  composer?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function instagramItemActions(item, connectionConfigured) {
  const actions = [];
  const permalink = instagramHttpsUrl(item.permalink);
  if (["draft", "review", "held", "failed"].includes(item.status)) {
    actions.push(
      `<button class="secondary-action" type="button" data-instagram-action="edit" data-content-id="${escapeHtml(item.contentId)}">수정</button>`,
    );
  }
  if (item.status === "review") {
    actions.push(
      `<button class="primary-action" type="button" data-instagram-action="approve" data-content-id="${escapeHtml(item.contentId)}" ${
        connectionConfigured ? "" : 'disabled aria-disabled="true" title="Meta 연결 후 승인할 수 있습니다."'
      }>승인·예약</button>`,
    );
  }
  if (["review", "queued"].includes(item.status)) {
    actions.push(
      `<button class="secondary-action" type="button" data-instagram-action="hold" data-content-id="${escapeHtml(item.contentId)}">보류</button>`,
    );
  }
  if (item.status === "published" && permalink) {
    actions.push(
      `<a class="secondary-action" href="${escapeHtml(permalink)}" target="_blank" rel="noopener noreferrer">Instagram 열기</a>`,
    );
  }
  return actions.join("");
}

function instagramItemMarkup(item, connectionConfigured, options = {}) {
  const media = item.media?.[0] || null;
  const mediaUrl = instagramHttpsUrl(media?.url);
  const description = item.caption || "캡션 없음";
  const error = item.lastError || item.holdReason || "";
  return `
    <article class="social-item">
      <div class="social-item-media" aria-hidden="true">
        ${
          mediaUrl
            ? media.type === "video"
              ? `<video src="${escapeHtml(mediaUrl)}" muted preload="metadata"></video>`
              : `<img src="${escapeHtml(mediaUrl)}" alt="" loading="lazy" />`
            : `<span>${escapeHtml(instagramContentTypeLabel(item.contentType))}</span>`
        }
      </div>
      <div class="social-item-main">
        <div class="social-item-meta">
          ${pill(item.status)}
          <span>${escapeHtml(instagramContentTypeLabel(item.contentType))}</span>
          <span>${escapeHtml(instagramPillarLabel(item.pillar))}</span>
        </div>
        <strong>${escapeHtml(formatDate(instagramItemTime(item)))}</strong>
        <p class="social-caption-clamp">${escapeHtml(description)}</p>
        ${error ? `<p class="social-item-error">${escapeHtml(error)}</p>` : ""}
      </div>
      ${
        options.showActions === false
          ? ""
          : `<div class="social-item-actions">${instagramItemActions(item, connectionConfigured)}</div>`
      }
    </article>
  `;
}

function renderInstagramApprovalList(items, connectionConfigured) {
  const list = qs("instagramApprovalList");
  if (!list) return;
  const reviewItems = items.filter((item) => item.status === "review");
  list.innerHTML = reviewItems.length
    ? reviewItems.map((item) => instagramItemMarkup(item, connectionConfigured)).join("")
    : `<div class="empty-state">지금 승인할 콘텐츠가 없습니다.</div>`;
}

function renderInstagramScheduleList(items, connectionConfigured) {
  const list = qs("instagramScheduleList");
  if (!list) return;
  const scheduledItems = items
    .filter((item) => ["queued", "publishing"].includes(item.status))
    .sort((a, b) => timestampMs(a.publishAt) - timestampMs(b.publishAt));
  list.innerHTML = scheduledItems.length
    ? scheduledItems.map((item) => instagramItemMarkup(item, connectionConfigured)).join("")
    : `<div class="empty-state">예약된 발행 일정이 없습니다.</div>`;
}

function renderInstagramHistoryList(items, connectionConfigured) {
  const list = qs("instagramHistoryList");
  if (!list) return;
  const filter = String(qs("instagramStatusFilter")?.value || "all");
  const visible = items
    .filter((item) => filter === "all" || item.status === filter)
    .sort((a, b) => timestampMs(instagramItemTime(b)) - timestampMs(instagramItemTime(a)));
  list.innerHTML = visible.length
    ? visible.map((item) => instagramItemMarkup(item, connectionConfigured)).join("")
    : `<div class="empty-state">선택한 상태의 발행 기록이 없습니다.</div>`;
}

function renderInstagramContentDashboard(dashboard) {
  const items = Array.isArray(dashboard?.items) ? dashboard.items : [];
  const counts = dashboard?.counts || {};
  const connection = dashboard?.connection || {};
  const configured = Boolean(connection.configured);
  setText("instagramApprovalCount", `${toNumber(counts.review)}건`);
  setText("instagramScheduledCount", `${toNumber(counts.scheduled)}건`);
  setText("instagramPublishedCount", `${toNumber(counts.published)}건`);
  setText("instagramAttentionCount", `${toNumber(counts.attention)}건`);
  setText(
    "instagramConnectionTitle",
    !dashboard
      ? "콘텐츠 API 연결을 확인하세요."
      : configured
      ? `@${connection.username || connection.accountHandle || "archivepilates_official"} 연결됨`
      : connection.message || "Meta 연결이 필요합니다.",
  );
  setPillText("instagramConnectionPill", configured ? "active" : "blocked_config");
  renderInstagramApprovalList(items, configured);
  renderInstagramScheduleList(items, configured);
  renderInstagramHistoryList(items, configured);
  setDefaultInstagramPublishAt();
}

async function loadInstagramContentDashboard(runtime, verifyConnection = false) {
  const getDashboard = runtime.httpsCallable(runtime.functionsClient, "getInstagramContentDashboard");
  const response = await getDashboard({ limit: 120, verifyConnection });
  return response?.data || null;
}

async function handleInstagramDraftSubmit(event) {
  event.preventDefault();
  const submitter = event.submitter;
  const intent = submitter?.dataset?.socialIntent === "review" ? "review" : "draft";
  const buttons = [qs("instagramSaveButton"), qs("instagramReviewButton")].filter(Boolean);
  buttons.forEach((button) => {
    button.disabled = true;
  });
  setInstagramFormStatus(intent === "review" ? "검토 요청을 저장하고 있습니다." : "초안을 저장하고 있습니다.", "warn");
  try {
    const runtime = await initFirebase();
    const user = await waitForAuth(runtime);
    if (!user) {
      showLoginGate("Instagram 콘텐츠를 저장하려면 운영자 로그인이 필요합니다.");
      throw new Error("운영자 로그인이 필요합니다.");
    }
    const saveDraft = runtime.httpsCallable(runtime.functionsClient, "saveInstagramContentDraft");
    const response = await saveDraft(instagramDraftPayload(intent));
    const item = response?.data?.item || null;
    setInstagramFormStatus(intent === "review" ? "검토 요청으로 저장했습니다." : "초안을 저장했습니다.", "good");
    if (qs("instagramContentId") && item?.contentId) qs("instagramContentId").value = item.contentId;
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("Instagram 콘텐츠 운영 권한을 확인해 주세요.");
    setInstagramFormStatus(error?.message || "콘텐츠 저장에 실패했습니다.", "danger");
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
    });
  }
}

function openInstagramPreview() {
  const payload = instagramDraftPayload("draft");
  const media = payload.media[0];
  const mediaUrl = instagramHttpsUrl(media?.url);
  const mediaContainer = qs("instagramPreviewMedia");
  if (mediaContainer) {
    mediaContainer.innerHTML = mediaUrl
      ? media.type === "video"
        ? `<video src="${escapeHtml(mediaUrl)}" controls playsinline preload="metadata"></video>`
        : `<img src="${escapeHtml(mediaUrl)}" alt="${escapeHtml(media.altText || "")}" />`
      : `<div class="empty-state">미디어 URL을 입력하세요.</div>`;
  }
  setText("instagramPreviewCaption", [payload.caption, payload.cta].filter(Boolean).join("\n\n"));
  const dialog = qs("instagramPreviewDialog");
  if (dialog?.showModal) dialog.showModal();
}

function closeInstagramPreview() {
  qs("instagramPreviewDialog")?.close?.();
}

async function loadVideoWatchDashboard(runtime) {
  const callable = runtime.httpsCallable(runtime.functionsClient, "getVideoWatchDashboard");
  const response = await callable({ rangeDays: videoWatchRangeDays });
  return response?.data || null;
}

function formatVideoWatchTime(value) {
  const seconds = Math.max(0, Math.round(toNumber(value)));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours && minutes) return `${hours}시간 ${minutes}분`;
  if (hours) return `${hours}시간`;
  if (minutes) return `${minutes}분`;
  return seconds ? `${seconds}초` : "0분";
}

function syncVideoWatchRangeButtons() {
  document.querySelectorAll("[data-video-range]").forEach((button) => {
    const active = Number(button.dataset.videoRange) === videoWatchRangeDays;
    button.setAttribute("aria-pressed", String(active));
  });
}

function syncVideoWatchContentTypeButtons() {
  document.querySelectorAll("[data-video-content-type]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.videoContentType === videoWatchContentType));
  });
  setText("videoWatchViewTitle", videoWatchContentType === "student_share" ? "수강생 공유영상 조회" : "판매영상 조회");
}

function emptyVideoWatchSegment() {
  return {
    totals: {},
    recentMembers: [],
    recentSessions: [],
  };
}

function selectedVideoWatchSegment(dashboard) {
  if (!dashboard) return null;
  if (videoWatchContentType === "student_share") {
    return dashboard.segments?.studentShare || emptyVideoWatchSegment();
  }
  return dashboard.segments?.paid || dashboard;
}

function renderVideoWatchDashboard(dashboard) {
  syncVideoWatchRangeButtons();
  syncVideoWatchContentTypeButtons();
  if (!dashboard && readUnavailable("videoWatchDashboard")) {
    ["videoWatchActiveBuyers", "videoWatchVideoCount", "videoWatchTime"].forEach((id) => setText(id, "-"));
    setText("videoWatchBuyerNote", "조회 상태 확인 필요");
    setText("videoWatchBuyerCount", "-");
    setText("videoWatchUpdatedAt", "영상 시청 기록의 조회 권한 또는 연결 상태를 확인하세요.");
    const emptyMessage = '<div class="empty-state">영상 시청 기록의 조회 권한 또는 연결 상태를 확인하세요.</div>';
    const memberList = qs("videoWatchBuyerList");
    const memberHistory = qs("videoWatchMemberHistory");
    if (memberList) memberList.innerHTML = emptyMessage;
    if (memberHistory) memberHistory.innerHTML = emptyMessage;
    setText("videoWatchMemberDetailTitle", "조회 실패");
    setText("videoWatchMemberDetailMeta", "영상 시청 기록 연결 상태를 확인하세요.");
    videoWatchMembers = [];
    selectedVideoWatchMemberId = "";
    return;
  }
  const selectedDashboard = selectedVideoWatchSegment(dashboard) || emptyVideoWatchSegment();
  const totals = selectedDashboard.totals || {};
  videoWatchMembers = normalizeVideoWatchMembers(selectedDashboard);
  const hasData = toNumber(totals.watchSessions) > 0;

  setText("videoWatchActiveBuyers", hasData ? `${toNumber(totals.activeBuyers).toLocaleString("ko-KR")}명` : "0명");
  setText("videoWatchTime", formatVideoWatchTime(totals.totalWatchSeconds));
  setText("videoWatchBuyerNote", `${videoWatchRangeDays}일 기준`);
  setText("videoWatchVideoCount", `${toNumber(totals.watchedVideos).toLocaleString("ko-KR")}편`);
  setText("videoWatchBuyerCount", `${videoWatchMembers.length.toLocaleString("ko-KR")}명`);
  const generatedAt = dashboard?.generatedAt ? compactDateTime(dashboard.generatedAt) : "-";
  setText(
    "videoWatchUpdatedAt",
    dashboard
      ? `${generatedAt} 갱신 · 적용 이후 기록만 표시${dashboard.truncated ? " · 최근 2,000세션까지만 표시" : ""}`
      : "추적 기능을 적용한 시점 이후의 기록만 표시됩니다.",
  );

  if (!videoWatchMembers.some((member) => member.buyerId === selectedVideoWatchMemberId)) {
    selectedVideoWatchMemberId = videoWatchMembers[0]?.buyerId || "";
  }
  renderVideoWatchMemberList(videoWatchMembers);
  renderVideoWatchMemberDetail(videoWatchMembers.find((member) => member.buyerId === selectedVideoWatchMemberId));
}

function normalizeVideoWatchMembers(dashboard) {
  const currentRows = Array.isArray(dashboard?.recentMembers) ? dashboard.recentMembers : [];
  if (currentRows.length) return currentRows.slice(0, 10);

  const sessionRows = Array.isArray(dashboard?.recentSessions) ? dashboard.recentSessions : [];
  const members = new Map();
  sessionRows.forEach((session) => {
    const buyerId = String(session.buyerId || "").trim();
    if (!buyerId) return;
    const member = members.get(buyerId) || {
      buyerId,
      buyerName: String(session.buyerName || "").trim(),
      sessions: 0,
      completions: 0,
      totalWatchSeconds: 0,
      watchedVideos: 0,
      lastWatchedAt: String(session.lastWatchedAt || ""),
      history: [],
    };
    member.sessions += 1;
    member.completions += session.completed ? 1 : 0;
    member.totalWatchSeconds += toNumber(session.activeWatchSeconds);
    if (String(session.lastWatchedAt || "") > member.lastWatchedAt) member.lastWatchedAt = session.lastWatchedAt;
    member.history.push({
      videoCode: session.videoCode,
      videoTitle: session.videoTitle,
      sessions: 1,
      completions: session.completed ? 1 : 0,
      totalWatchSeconds: toNumber(session.activeWatchSeconds),
      maxProgressPercent: toNumber(session.maxProgressPercent),
      lastWatchedAt: session.lastWatchedAt,
    });
    member.watchedVideos = new Set(member.history.map((item) => item.videoCode)).size;
    members.set(buyerId, member);
  });
  return [...members.values()]
    .sort((a, b) => String(b.lastWatchedAt || "").localeCompare(String(a.lastWatchedAt || "")))
    .slice(0, 10);
}

function renderVideoWatchMemberList(rows) {
  const container = qs("videoWatchBuyerList");
  if (!container) return;
  if (!rows.length) {
    container.innerHTML = '<div class="empty-state">선택한 기간의 회원 시청 기록이 없습니다.</div>';
    return;
  }
  container.innerHTML = rows
    .slice(0, 10)
    .map((row) => {
      const memberName = String(row.buyerName || "").trim();
      return `
        <button type="button" class="video-watch-member-button${row.buyerId === selectedVideoWatchMemberId ? " is-selected" : ""}${memberName ? "" : " is-unknown"}" data-video-member-id="${escapeHtml(row.buyerId || "")}" aria-pressed="${row.buyerId === selectedVideoWatchMemberId}">
          <strong>${escapeHtml(memberName || "회원명 확인 필요")}</strong>
        </button>
      `;
    })
    .join("");
}

function renderVideoWatchMemberDetail(member) {
  const container = qs("videoWatchMemberHistory");
  if (!container) return;
  if (!member) {
    setText("videoWatchMemberDetailTitle", "회원 선택");
    setText("videoWatchMemberDetailMeta", "최근 시청 회원을 선택하세요.");
    container.innerHTML = '<div class="empty-state">선택한 회원의 시청 이력이 표시됩니다.</div>';
    return;
  }
  const memberName = String(member.buyerName || "").trim() || "회원명 확인 필요";
  const history = Array.isArray(member.history) ? member.history : [];
  setText("videoWatchMemberDetailTitle", memberName);
  setText(
    "videoWatchMemberDetailMeta",
    `영상 ${toNumber(member.watchedVideos || history.length).toLocaleString("ko-KR")}편 · 시청 ${toNumber(member.sessions).toLocaleString("ko-KR")}회 · 최근 ${compactDateTime(member.lastWatchedAt)}`,
  );
  if (!history.length) {
    container.innerHTML = '<div class="empty-state">이 회원의 영상별 시청 이력이 없습니다.</div>';
    return;
  }
  container.innerHTML = history
    .map(
      (row) => `
        <article class="video-watch-history-row">
          <div class="video-watch-history-main">
            <strong>${escapeHtml(row.videoTitle || row.videoCode || "영상")}</strong>
            <small>${escapeHtml(row.videoCode || "-")} · ${compactDateTime(row.lastWatchedAt)}</small>
            <div class="video-watch-progress" aria-label="최대 도달 ${toNumber(row.maxProgressPercent).toFixed(0)}%"><span style="width:${Math.min(100, toNumber(row.maxProgressPercent))}%"></span></div>
          </div>
          <dl>
            <div><dt>시청시간</dt><dd>${formatVideoWatchTime(row.totalWatchSeconds)}</dd></div>
            <div><dt>최대 도달</dt><dd>${toNumber(row.maxProgressPercent).toFixed(0)}%</dd></div>
            <div><dt>90% 도달</dt><dd>${toNumber(row.completions) > 0 ? `${toNumber(row.completions).toLocaleString("ko-KR")}회` : "미도달"}</dd></div>
          </dl>
        </article>
      `,
    )
    .join("");
}

function handleVideoWatchMemberClick(event) {
  const button = event.target.closest?.("[data-video-member-id]");
  if (!button) return;
  selectedVideoWatchMemberId = button.getAttribute("data-video-member-id") || "";
  renderVideoWatchMemberList(videoWatchMembers);
  renderVideoWatchMemberDetail(videoWatchMembers.find((member) => member.buyerId === selectedVideoWatchMemberId));
  if (window.matchMedia("(max-width: 860px)").matches) {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    qs("videoWatchMemberHistory")?.closest(".video-watch-member-detail")?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }
}

function handleVideoWatchRangeClick(event) {
  const button = event.target.closest?.("[data-video-range]");
  if (!button) return;
  const nextRange = Number(button.dataset.videoRange);
  if (![7, 30, 90].includes(nextRange) || nextRange === videoWatchRangeDays) return;
  videoWatchRangeDays = nextRange;
  syncVideoWatchRangeButtons();
  refresh();
}

function handleVideoWatchContentTypeClick(event) {
  const button = event.target.closest?.("[data-video-content-type]");
  if (!button) return;
  const nextContentType = button.dataset.videoContentType;
  if (!["paid", "student_share"].includes(nextContentType) || nextContentType === videoWatchContentType) return;
  videoWatchContentType = nextContentType;
  selectedVideoWatchMemberId = "";
  renderVideoWatchDashboard(state.videoWatchDashboard);
}

async function handleInstagramListAction(event) {
  const button = event.target.closest?.("[data-instagram-action]");
  if (!button || button.disabled) return;
  const contentId = button.getAttribute("data-content-id") || "";
  const item = instagramContentById(contentId);
  const action = button.getAttribute("data-instagram-action");
  if (action === "edit") {
    editInstagramContent(item);
    return;
  }
  if (!item || !["approve", "hold"].includes(action)) return;
  button.disabled = true;
  try {
    const runtime = await initFirebase();
    const callableName = action === "approve" ? "approveInstagramContent" : "holdInstagramContent";
    const callable = runtime.httpsCallable(runtime.functionsClient, callableName);
    await callable(
      action === "approve"
        ? { contentId }
        : { contentId, reason: "운영자 보류" },
    );
    setInstagramFormStatus(action === "approve" ? "발행 예약을 승인했습니다." : "콘텐츠를 보류했습니다.", "good");
    await refresh();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("Instagram 콘텐츠 승인 권한을 확인해 주세요.");
    setInstagramFormStatus(error?.message || "콘텐츠 상태 변경에 실패했습니다.", "danger");
  } finally {
    button.disabled = false;
  }
}

const INSTRUCTOR_LESSON_STEP_KEYS = ["member", "ticket", "confirmation", "eformsign", "memo", "bookings"];
const INSTRUCTOR_LESSON_STEP_LABELS = ["회원", "수강권", "안내", "가입서", "메모", "예약"];
const INSTRUCTOR_TEAM_STEP_KEYS = ["member", "ticket", "eformsign", "memo", "confirmation"];
const INSTRUCTOR_TEAM_STEP_LABELS = ["회원", "수강권", "가입서", "메모", "안내"];
const INSTRUCTOR_TEAM_STEP_STATUS_LABELS = Object.assign(Object.create(null), {
  pending: "대기", queued: "대기열", processing: "처리중", sent: "발송됨",
  waiting_external: "외부 확인 대기", waiting_completion: "작성 대기",
  verified: "완료", not_required: "해당 없음", review_required: "확인필요", failed: "실패",
});
const INSTRUCTOR_LESSON_ACTIVE_STATUSES = new Set([
  "queued",
  "processing",
  "retry",
  "waiting_signature",
  "memo_pending",
  "booking_pending",
  "confirmation_pending",
  "cancellation_pending",
]);
const INSTRUCTOR_LESSON_REVIEW_STATUSES = new Set(["action_required", "review_required", "failed", "cancellation_review"]);
const INSTRUCTOR_LESSON_CANCELLATION_STATUSES = new Set(["cancellation_pending", "cancellation_review", "cancelled"]);

function instructorLessonStatusLabel(value) {
  return {
    queued: "접수",
    processing: "자동 처리중",
    retry: "재시도 대기",
    waiting_signature: "가입서 작성대기",
    memo_pending: "메모 반영대기",
    booking_pending: "예약 대기",
    confirmation_pending: "안내 발송대기",
    action_required: "확인필요",
    review_required: "확인필요",
    failed: "실패",
    completed: "완료",
    cancellation_pending: "취소 처리중",
    cancellation_review: "취소 확인필요",
    cancelled: "취소 완료",
    waitlisted: "수강대기",
  }[String(value || "")] || "확인";
}

function instructorLessonStatusTone(value) {
  const status = String(value || "");
  if (status === "completed") return "good";
  if (INSTRUCTOR_LESSON_REVIEW_STATUSES.has(status)) return "danger";
  if (["waiting_signature", "memo_pending", "booking_pending", "confirmation_pending", "cancellation_pending"].includes(status)) return "warn";
  return "";
}

function instructorLessonModeLabel(value) {
  return {
    new_member: "신규 강사회원",
    returning_member: "재수강 강사회원",
    unresolved: "회원 확인 전",
  }[String(value || "")] || "회원 확인 중";
}

function instructorLessonPaymentLabel(value) {
  return { card: "카드", cash: "현금", wiretransfer: "계좌이체" }[String(value || "")] || "-";
}

function instructorLessonStepClass(value) {
  const status = String(value || "pending");
  if (["verified", "not_required"].includes(status)) return "is-done";
  if (["processing", "queued", "sent", "waiting_external"].includes(status)) return "is-active";
  if (["review_required", "failed"].includes(status)) return "is-error";
  return "is-pending";
}

function instructorLessonStepStatusLabel(value) {
  const status = String(value || "pending");
  if (status === "verified") return "완료";
  if (status === "not_required") return "해당 없음";
  if (["processing", "queued"].includes(status)) return "진행중";
  if (["sent", "waiting_external"].includes(status)) return "대기";
  if (["review_required", "failed"].includes(status)) return "확인필요";
  return "대기";
}

function instructorLessonRegistrationMatchesFilter(item, historical = false) {
  const status = String(item?.status || "");
  if (status === "waitlisted" || item?.waitlistOnly === true || item?.courseKind === "waitlist") {
    return ["waitlisted", "all"].includes(instructorLessonRegistrationFilter);
  }
  if (instructorLessonRegistrationFilter === "waitlisted") return false;
  if (instructorLessonRegistrationFilter === "active") return INSTRUCTOR_LESSON_ACTIVE_STATUSES.has(status);
  if (instructorLessonRegistrationFilter === "review") return !historical && INSTRUCTOR_LESSON_REVIEW_STATUSES.has(status);
  if (instructorLessonRegistrationFilter === "completed") return historical || status === "completed";
  return true;
}

function instructorLessonScheduleSourceLabel(value, pendingCount = 0) {
  if (Number(pendingCount) > 0 && value === "tickets") return "수강권·결제확인 접수 합산 (중복 제외)";
  if (Number(pendingCount) > 0 && value === "bookings") return "예약·결제확인 접수 합산 (중복 제외)";
  return {
    bookings: "예약 반영",
    tickets: "수강권 발급 기준",
    registrations: "접수 기준",
    none: "접수 전",
  }[String(value || "none")] || "확인 필요";
}

function instructorLessonScheduleDateLabel(value) {
  const date = new Date(`${String(value || "").slice(0, 10)}T12:00:00+09:00`);
  if (Number.isNaN(date.getTime())) return value || "일정 확인 필요";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(date);
}

function instructorLessonScheduleTimeLabel(startAt, endAt) {
  if (!startAt) return "반배정 전";
  const formatter = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const start = new Date(startAt);
  const end = endAt ? new Date(endAt) : null;
  if (Number.isNaN(start.getTime())) return "시간 확인 필요";
  return end && !Number.isNaN(end.getTime())
    ? `${formatter.format(start)}–${formatter.format(end)}`
    : formatter.format(start);
}

function instructorLessonMethodTitle(value) {
  const metadata = value && typeof value === "object"
    && ["date", "lessonDate", "lessonTopic", "metadataSource"].some((key) => key in value) ? value : null;
  if (metadata?.metadataSource === "conflict") return "";
  const topic = typeof metadata?.lessonTopic === "string" ? metadata.lessonTopic.trim() : "";
  if (topic) return topic;
  const date = String(metadata ? metadata.date || metadata.lessonDate || "" : value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  return {
    "2026-11-21": "ARCHIVE METHOD #9 외부피드백2",
    "2026-11-28": "ARCHIVE METHOD #10 전신 통합 움직임",
    "2026-11-29": "ARCHIVE METHOD #10 전신 통합 움직임",
  }[date] || "";
}

function instructorLessonSchedulePresentation(item = {}) {
  const date = String(item.date || item.lessonDate || "").slice(0, 10);
  const isTeam = item.courseKind === "team" || ["2026-11-20", "2026-11-21"].includes(date);
  let timeLabel = instructorLessonScheduleTimeLabel(item.startAt, item.endAt);
  // Approved display metadata does not change source classification, capacity or actions.
  if (date === "2026-11-20" && item.metadataSource !== "conflict") {
    const start = item.startAt ? instructorLessonScheduleTimeLabel(item.startAt) : item.lessonTime || "14:00";
    const end = item.endAt ? instructorLessonScheduleTimeLabel(item.endAt) : "15:50";
    timeLabel = start === "14:00" && end === "15:50" ? "14:00~15:50" : "시간 확인 필요";
  }
  return { isTeam, timeLabel };
}

function renderInstructorLessonSchedule(schedule = state.instructorLessonRegistrationDashboard?.schedule) {
  const container = qs("instructorLessonScheduleList");
  if (!container) return;
  // Keep the single detail region and its cancellation/promotion listeners across list refreshes.
  const detail = qs("instructorLessonScheduleDetail");
  if (detail && container.contains?.(detail)) container.after(detail);
  if (readUnavailable("instructorLessonRegistrations")) {
    selectedInstructorLessonDate = "";
    setText("instructorLessonScheduleSummary", "확인 필요");
    container.innerHTML = '<div class="empty-state danger">일정과 예약 원본을 읽지 못했습니다.</div>';
    renderInstructorLessonRoster(null);
    return;
  }
  const items = Array.isArray(schedule?.items) ? schedule.items : [];
  const projected = items.map((item) => {
    const occupied = Math.max(0, toNumber(item.occupiedCount));
    const internal = Math.max(0, toNumber(item.internalStaffCount));
    const external = internal ? Math.max(0, toNumber(item.externalRosterCount)) : occupied;
    const waiting = Math.max(0, toNumber(item.waitlistCount), Array.isArray(item.waitlist) ? item.waitlist.length : 0);
    return { item, ...instructorLessonSchedulePresentation(item), occupied, internal, external, waiting };
  });
  const cards = projected.filter(({ external }) => external > 0);
  const waitlistOnly = projected.filter(({ external, waiting }) => external === 0 && waiting > 0);
  const selected = projected.find(({ item, external, waiting }) =>
    item.date === selectedInstructorLessonDate && (external > 0 || waiting > 0));
  if (!selected) selectedInstructorLessonDate = "";
  const standardCards = cards.filter((card) => !card.isTeam);
  const teamCards = cards.filter((card) => card.isTeam);
  const summary = cards.length ? [`${cards.length.toLocaleString("ko-KR")}개 일정`] : ["외부 예약·접수 없음"];
  if (standardCards.length) {
    const remainingSeats = standardCards.reduce((sum, { item }) => sum + toNumber(item.remainingSeats), 0);
    summary.push(`${teamCards.length ? "정규 " : ""}잔여 ${remainingSeats.toLocaleString("ko-KR")}석`);
  }
  if (schedule?.internalRosterStatus === "identity_unverified") summary.push("내부 수강 확인 필요");
  if (teamCards.length) {
    const confirmedCount = teamCards.reduce((sum, { item }) => sum + Math.max(0, toNumber(item.occupiedCount)), 0);
    summary.push(`팀레슨 확정 ${confirmedCount.toLocaleString("ko-KR")}명`);
  }
  setText("instructorLessonScheduleSummary", summary.join(" · "));
  const reservedCards = cards.map(({ item, isTeam, timeLabel, occupied, internal, external, waiting }) => {
    const metadataConflict = item.metadataSource === "conflict";
    const capacity = Math.max(1, toNumber(item.capacity));
    const remaining = toNumber(item.remainingSeats);
    const overbooked = toNumber(item.overbookedCount);
    const percentage = Math.min(100, Math.round((occupied / capacity) * 100));
    const tone = isTeam ? (metadataConflict ? "warn" : occupied ? "good" : "")
      : overbooked ? "danger" : remaining === 0 ? "good" : remaining <= 2 ? "warn" : "";
    const seatLabel = isTeam ? `확정 ${occupied.toLocaleString("ko-KR")}명`
      : overbooked ? `정원 초과 ${overbooked}명` : remaining === 0 ? "마감" : `잔여 ${remaining}석`;
    const methodTitle = instructorLessonMethodTitle(item);
    return `
      <article class="instructor-seat-item ${isTeam ? "is-team" : "is-standard"}">
        <div class="instructor-seat-item-head">
          <div>
            <strong>${isTeam ? "팀레슨 · " : "정규레슨 · "}${escapeHtml(instructorLessonScheduleDateLabel(item.date))}</strong>
            <span>${metadataConflict ? "접수 시간 확인필요" : escapeHtml(timeLabel)}${item.metadataSource === "registration" ? " · 접수 기준" : ""}</span>
          </div>
          <span class="pill ${tone}">${escapeHtml(seatLabel)}</span>
        </div>
        ${metadataConflict ? '<p class="instructor-seat-method">접수 정보 확인필요 · 팀레슨 시간·주제 불일치</p>' : methodTitle ? `<p class="instructor-seat-method">${escapeHtml(methodTitle)}</p>` : ""}
        ${isTeam ? "" : `<div class="instructor-seat-counts">
          <span><small>${internal ? "외부 예약·접수" : "예약·접수"}</small><strong>${external.toLocaleString("ko-KR")}</strong></span>
          <span><small>정원</small><strong>${capacity.toLocaleString("ko-KR")}</strong></span>
          <span><small>남은 좌석</small><strong>${remaining.toLocaleString("ko-KR")}</strong></span>
        </div>`}
        ${internal ? `<small class="instructor-seat-source">내부 수강 ${internal.toLocaleString("ko-KR")}명</small>` : ""}
        <small class="instructor-seat-waitlist-count">대기 ${waiting.toLocaleString("ko-KR")}명</small>
        ${isTeam ? "" : `<div class="instructor-seat-progress" role="img" aria-label="${internal ? `외부 ${external}명, 내부 수강 ${internal}명` : `${occupied}명 접수`}, 정원 ${capacity}명">
          <span style="width:${percentage}%"></span>
        </div>`}
        <small class="instructor-seat-source">${escapeHtml(instructorLessonScheduleSourceLabel(item.countSource, item.confirmedPendingRegistrationCount))}</small>
        <button type="button" class="secondary-action" data-instructor-schedule-date="${escapeHtml(item.date)}" aria-controls="instructorLessonScheduleDetail" aria-expanded="${selectedInstructorLessonDate === item.date}">${selectedInstructorLessonDate === item.date ? "수강 명단 접기" : "수강 명단 보기"}</button>
      </article>
    `;
  }).join("");
  const waitingDates = waitlistOnly.length ? `
    <section class="instructor-seat-waitlist-only" aria-labelledby="instructorWaitlistOnlyHeading">
      <h3 id="instructorWaitlistOnlyHeading">대기만 있는 일정</h3>
      <ul>${waitlistOnly.map(({ item, waiting }) => `
        <li><button type="button" class="secondary-action" data-instructor-schedule-date="${escapeHtml(item.date)}" aria-controls="instructorLessonScheduleDetail" aria-expanded="${selectedInstructorLessonDate === item.date}">
          ${escapeHtml(instructorLessonScheduleDateLabel(item.date))} · 대기 ${waiting.toLocaleString("ko-KR")}명
        </button></li>
      `).join("")}</ul>
    </section>` : "";
  container.innerHTML = (reservedCards || '<div class="empty-state">외부 예약·접수가 있는 일정이 없습니다.</div>') + waitingDates;
  if (selected && detail) {
    container.querySelector?.('[data-instructor-schedule-date][aria-expanded="true"]')?.after(detail);
  }
  renderInstructorLessonRoster(selected?.item, {
    waitlistOnly: selected?.external === 0,
    externalCount: selected?.internal ? selected.external : null,
  });
}

function renderInstructorLessonRoster(schedule, { waitlistOnly = false, externalCount = null } = {}) {
  const container = qs("instructorLessonScheduleDetail");
  if (!container) return;
  if (!schedule) { container.innerHTML = ""; return; }
  const registrations = state.instructorLessonRegistrationDashboard?.items || [];
  const roster = !waitlistOnly && Array.isArray(schedule.roster) ? schedule.roster.filter((member) => {
    const registration = registrations.find((item) => member.registrationId && item.registrationId === member.registrationId);
    return ![member, registration].some((item) => item?.courseKind === "waitlist" || item?.waitlistOnly === true || item?.status === "waitlisted");
  }) : [];
  const methodTitle = instructorLessonMethodTitle(schedule);
  const metadataConflict = schedule.metadataSource === "conflict";
  const presentation = instructorLessonSchedulePresentation(schedule);
  const headcount = waitlistOnly ? "수강대기" : externalCount === null ? `${roster.length}명` : `외부 ${externalCount.toLocaleString("ko-KR")}명`;
  container.innerHTML = `<h3>${presentation.isTeam ? "팀레슨 · " : ""}${escapeHtml(instructorLessonScheduleDateLabel(schedule.date))}${!metadataConflict && presentation.isTeam && presentation.timeLabel !== "반배정 전" ? ` · ${escapeHtml(presentation.timeLabel)}` : ""} · ${headcount}</h3>`
    + (metadataConflict ? '<p class="instructor-roster-method">접수 정보 확인필요 · 팀레슨 시간·주제 불일치</p>' : methodTitle ? `<p class="instructor-roster-method">${escapeHtml(methodTitle)}</p>` : "") + roster.map((member, index) => {
    if (member.internalStaff === true) {
      return `<div class="status-row instructor-lesson-roster-row"><div><strong>${escapeHtml(member.memberName)}</strong></div><div class="instructor-lesson-roster-actions"><span class="pill">내부 수강</span></div></div>`;
    }
    const registration = registrations.find((item) => member.registrationId && item.registrationId === member.registrationId);
    const steps = registration?.steps || {};
    const intakeOnly = registration?.courseKind === "team" || registration?.intakeOnly === true || schedule.courseKind === "team";
    const teamFulfillment = intakeOnly && registration?.teamFulfillmentStarted === true;
    const bookingLabel = registration?.pairedBookingRequired
      ? registration.pairedBookingGroup ? `${registration.pairedBookingGroup}반 · 두 세션 예약 완료`
        : ["review_required", "failed"].includes(steps.bookings?.status) ? "StudioMate 예약 확인필요" : "StudioMate 반배정·예약 처리 대기"
      : "";
    const details = teamFulfillment
      ? INSTRUCTOR_TEAM_STEP_KEYS.map((key, index) => `${INSTRUCTOR_TEAM_STEP_LABELS[index]} ${INSTRUCTOR_TEAM_STEP_STATUS_LABELS[steps[key]?.status || "pending"] || "상태 확인필요"}`)
        .concat(`다음 단계: ${registration.nextAction || "다음 단계 확인필요"}`, registration.lastError || []).join(" · ")
      : intakeOnly ? "팀레슨 접수 · 수강권/가입서/안내 확인 대기"
        : registration?.nativeRosterSynchronized ? "StudioMate 예약 확인 · 기존 처리 내역 유지" : registration
      ? [bookingLabel, `가입서 ${instructorLessonStepStatusLabel(steps.eformsign?.status || "pending")}`, `안내 ${instructorLessonStepStatusLabel(steps.confirmation?.status || "pending")}`].filter(Boolean).join(" · ")
      : "가입서·안내 기록 연결 전";
    const name = member.memberId ? `<a href="${escapeHtml(coreHref(`members/detail/?id=${encodeURIComponent(member.memberId)}`))}">${escapeHtml(member.memberName)}</a>` : escapeHtml(member.memberName);
    const cancellation = member.cancellation || instructorLessonCancellationReceipts.get(instructorLessonCancellationKey(schedule.date, member));
    const cancellationLabel = instructorLessonCancellationStatusLabel(cancellation?.status);
    const statusId = `instructorLessonCancellationRowStatus-${index}`;
    const action = !intakeOnly && canCancelInstructorLesson(schedule.date, member)
      ? `<button type="button" class="secondary-action instructor-lesson-cancel-button" data-instructor-cancel-key="${escapeHtml(member.memberKey)}" data-instructor-cancel-date="${escapeHtml(schedule.date)}" aria-label="${escapeHtml(member.memberName)} · ${escapeHtml(schedule.date)} 예약 취소" aria-describedby="${statusId}"${instructorLessonCancellationBusy ? " disabled" : ""}>예약 취소</button>`
      : "";
    return `<div class="status-row instructor-lesson-roster-row"><div><strong>${name}</strong><p>${escapeHtml(details)}</p><p id="${statusId}" class="instructor-lesson-cancellation-status" role="status" aria-label="${escapeHtml(member.memberName)} 취소 상태">${escapeHtml(cancellationLabel)}${cancellation?.lastError ? ` · ${escapeHtml(cancellation.lastError)}` : ""}</p></div><div class="instructor-lesson-roster-actions"><span class="pill">${escapeHtml(instructorLessonScheduleSourceLabel(schedule.countSource, schedule.confirmedPendingRegistrationCount))}</span>${action}</div></div>`;
  }).join("");
  if (!waitlistOnly && !Array.isArray(schedule.roster)) {
    container.innerHTML += '<div class="empty-state">명단 연결 확인이 필요합니다. 접수 건수와 수강권 보유 인원은 다를 수 있습니다.</div>';
  }
  const waitlist = Array.isArray(schedule.waitlist) ? [...schedule.waitlist].sort((a, b) => Number(a.position) - Number(b.position)) : [];
  container.innerHTML += `<section class="instructor-waitlist" aria-label="수강대기"><h4>수강대기 · ${Math.max(0, Number(schedule.waitlistCount) || 0).toLocaleString("ko-KR")}명</h4>`
    + (waitlist.length ? `<ol class="instructor-waitlist-list">${waitlist.map((member) => {
      const phone = document.documentElement.dataset.coreAccess === "manager" && member.memberPhone
        ? member.memberPhone : `***-****-${member.phoneLast4 || "----"}`;
      const action = canPromoteInstructorWaitlist(schedule, member)
        ? `<button type="button" class="secondary-action instructor-waitlist-promote-button" data-instructor-promote-id="${escapeHtml(member.registrationId)}" data-instructor-promote-date="${escapeHtml(schedule.date)}" aria-label="${escapeHtml(member.memberName)} · ${escapeHtml(schedule.date)} 예약 확정">예약 확정</button>`
        : "";
      return `<li class="instructor-waitlist-row"><span>${escapeHtml(member.position)}번</span><div><strong>${escapeHtml(member.memberName || "이름 확인 필요")}</strong><span>${escapeHtml(phone)}</span><small>접수 ${escapeHtml(compactDateTime(member.waitlistedAt))}</small></div>${action}</li>`;
    }).join("")}</ol>` : '<p class="instructor-waitlist-empty">대기자 없음</p>') + "</section>";
}

function canPromoteInstructorWaitlist(schedule, member) {
  return document.documentElement.dataset.coreAccess === "manager"
    && !!schedule && !instructorLessonSchedulePresentation(schedule).isTeam && Number(schedule.waitlistPromotionCapacity) > 0
    && Date.parse(schedule.startAt) > Date.now() && member?.alreadyOnRoster === false
    && /^ilr_[a-f0-9]{24}$/.test(member.registrationId) && !!member.memberName
    && !instructorWaitlistPromotionAttempts.has(member.registrationId);
}

function findInstructorWaitlistPromotion({ lessonDate, registrationId }) {
  const schedule = state.instructorLessonRegistrationDashboard?.schedule?.items?.find((item) => item.date === lessonDate);
  const matches = schedule?.waitlist?.filter((row) => row.registrationId === registrationId);
  const member = matches?.length === 1 ? matches[0] : null;
  return canPromoteInstructorWaitlist(schedule, member) ? member : null;
}

function handleInstructorWaitlistPromotionOpen(event) {
  const button = event.target.closest?.("[data-instructor-promote-id]");
  const dialog = qs("instructorWaitlistPromotionDialog");
  if (!button || button.disabled || instructorWaitlistPromotionBusy || !dialog?.showModal || dialog.open) return;
  const target = { lessonDate: button.dataset.instructorPromoteDate, registrationId: button.dataset.instructorPromoteId };
  const member = findInstructorWaitlistPromotion(target);
  if (!member) return;
  instructorWaitlistPromotionTarget = { ...target, memberName: member.memberName };
  qs("instructorWaitlistPromotionForm").reset();
  qs("instructorWaitlistPromotionSubmit").disabled = false;
  setText("instructorWaitlistPromotionMember", member.memberName);
  setText("instructorWaitlistPromotionDate", instructorLessonScheduleDateLabel(target.lessonDate));
  setText("instructorWaitlistPromotionError", "");
  setText("instructorWaitlistPromotionStatus", "");
  dialog.showModal();
}

function handleInstructorWaitlistPromotionClose() {
  const target = instructorWaitlistPromotionTarget;
  instructorWaitlistPromotionTarget = null;
  const button = [...document.querySelectorAll("[data-instructor-promote-id]")].find((item) =>
    item.dataset.instructorPromoteId === target?.registrationId && item.dataset.instructorPromoteDate === target?.lessonDate);
  const dateButton = [...document.querySelectorAll("[data-instructor-schedule-date]")].find((item) =>
    item.dataset.instructorScheduleDate === target?.lessonDate);
  (button || dateButton || qs("refreshButton"))?.focus();
}

async function handleInstructorWaitlistPromotionSubmit(event) {
  event.preventDefault();
  const target = instructorWaitlistPromotionTarget;
  const dialog = qs("instructorWaitlistPromotionDialog");
  const submit = qs("instructorWaitlistPromotionSubmit");
  const close = qs("instructorWaitlistPromotionClose");
  const payment = qs("instructorWaitlistPromotionPayment");
  const paid = qs("instructorWaitlistPromotionPaid");
  const dailyLimit = qs("instructorWaitlistDailyLimit");
  if (!target || instructorWaitlistPromotionBusy || submit.disabled || !event.currentTarget.reportValidity()) return;
  const paymentMethod = payment.value;
  const bookingDailyLimitAcknowledged = dailyLimit.checked;
  instructorWaitlistPromotionBusy = true;
  submit.disabled = close.disabled = payment.disabled = paid.disabled = dailyLimit.disabled = true;
  dialog.setAttribute("aria-busy", "true");
  setText("instructorWaitlistPromotionError", "");
  setText("instructorWaitlistPromotionStatus", "잔여석과 대기 상태를 확인하고 있습니다.");
  let attempted = false;
  try {
    const runtime = await initFirebase();
    await refreshInstructorLessonCancellationDashboard(runtime);
    if (findInstructorWaitlistPromotion(target)?.memberName !== target.memberName) {
      setText("instructorWaitlistPromotionError", "잔여석 또는 대기자 상태가 변경됐습니다. 현재 명단을 확인하세요.");
      return;
    }
    const callable = runtime.httpsCallable(runtime.functionsClient, "operatorCreateInstructorLessonRegistration");
    instructorWaitlistPromotionAttempts.add(target.registrationId);
    attempted = true;
    const { data } = await callable({ waitlistRegistrationId: target.registrationId, lessonDate: target.lessonDate,
      paymentMethod, paymentConfirmed: true, seatConfirmed: true, bookingPolicy: "same_group_pair_v1", bookingDailyLimitAcknowledged });
    if (data?.ok !== true || data.registrationId !== target.registrationId || !data.status || data.status === "waitlisted") {
      throw new Error("waitlist-promotion-outcome-unknown");
    }
    setText("instructorWaitlistPromotionStatus", "반배정·예약 요청 접수 · 명단에서 처리 결과를 확인하세요.");
    try {
      await refreshInstructorLessonCancellationDashboard(runtime);
    } catch {
      setText("instructorWaitlistPromotionError", "접수는 됐지만 명단을 새로 읽지 못했습니다. 다시 요청하지 말고 새로고침해 주세요.");
    }
  } catch (error) {
    const rejected = error?.code === "functions/invalid-argument";
    if (rejected) instructorWaitlistPromotionAttempts.delete(target.registrationId);
    setText("instructorWaitlistPromotionError", rejected
      ? "서버에서 확정을 차단했습니다. 현재 잔여석과 결제·대기 상태를 다시 확인하세요."
      : attempted ? "확정 결과를 받지 못했습니다. 다시 요청하지 말고 현재 명단을 확인하세요."
        : "명단을 읽지 못해 확정을 요청하지 않았습니다.");
  } finally {
    instructorWaitlistPromotionBusy = false;
    close.disabled = payment.disabled = paid.disabled = dailyLimit.disabled = false;
    dialog.removeAttribute("aria-busy");
    if (qs("instructorWaitlistPromotionError").textContent) setText("instructorWaitlistPromotionStatus", "");
    renderInstructorLessonRegistrationDashboard();
    close.focus();
  }
}

function instructorLessonCancellationKey(lessonDate, member) {
  return JSON.stringify([lessonDate, member.memberKey, member.memberId, member.registrationId || ""]);
}

function instructorLessonCancellationStatusLabel(status) {
  if (!status) return "";
  if (["pending", "queued", "processing"].includes(status)) return "취소 처리중";
  if (["completed", "cancelled"].includes(status)) return "취소 완료";
  return status === "unknown" ? "취소 접수 확인필요 · 재요청하지 말고 새로고침해 주세요." : "취소 확인필요";
}

function canCancelInstructorLesson(lessonDate, member) {
  return document.documentElement.dataset.coreAccess === "manager"
    && member?.courseKind !== "waitlist" && member?.waitlistOnly !== true && member?.status !== "waitlisted"
    && !readUnavailable("instructorLessonRegistrations")
    && member?.canCancel === true && Boolean(member.memberId) && Boolean(member.memberKey)
    && !member.cancellation
    && !instructorLessonCancellationReceipts.has(instructorLessonCancellationKey(lessonDate, member));
}

function findInstructorLessonCancellationTarget(target) {
  const schedules = state.instructorLessonRegistrationDashboard?.schedule?.items || [];
  const roster = schedules.find((item) => item.date === target.lessonDate)?.roster;
  const matches = Array.isArray(roster) ? roster.filter((member) => member.memberKey === target.memberKey
    && member.memberId === target.memberId && (member.registrationId || "") === target.registrationId) : [];
  return matches.length === 1 ? matches[0] : null;
}

function setInstructorLessonCancellationMessage(message, error = false) {
  const element = qs("instructorLessonCancellationError");
  if (element) element.textContent = error ? message : "";
  setText("instructorLessonCancellationStatus", error ? "" : message);
}

function handleInstructorLessonCancellationOpen(event) {
  const button = event.target.closest?.("[data-instructor-cancel-key]");
  const dialog = qs("instructorLessonCancellationDialog");
  if (!button || button.disabled || instructorLessonCancellationBusy || !dialog?.showModal || dialog.open) return;
  const lessonDate = button.dataset.instructorCancelDate;
  const roster = state.instructorLessonRegistrationDashboard?.schedule?.items?.find((item) => item.date === lessonDate)?.roster;
  const matches = Array.isArray(roster) ? roster.filter((item) => item.memberKey === button.dataset.instructorCancelKey) : [];
  const member = matches.length === 1 ? matches[0] : null;
  if (!canCancelInstructorLesson(lessonDate, member)) return;
  instructorLessonCancellationTarget = Object.freeze({
    lessonDate, memberKey: member.memberKey, memberId: member.memberId,
    registrationId: member.registrationId || "", memberName: member.memberName,
  });
  qs("instructorLessonCancellationForm")?.reset();
  qs("instructorLessonCancellationReason")?.setAttribute("aria-invalid", "false");
  qs("instructorLessonCancellationSubmit").disabled = false;
  setText("instructorLessonCancellationMember", member.memberName);
  setText("instructorLessonCancellationDate", `${lessonDate} · ${instructorLessonScheduleDateLabel(lessonDate)}`);
  setInstructorLessonCancellationMessage("");
  dialog.showModal();
}

function closeInstructorLessonCancellation() {
  if (!instructorLessonCancellationBusy) qs("instructorLessonCancellationDialog")?.close();
}

function handleInstructorLessonCancellationClose() {
  const target = instructorLessonCancellationTarget;
  instructorLessonCancellationTarget = null;
  const button = [...document.querySelectorAll("[data-instructor-cancel-key]")].find((item) =>
    item.dataset.instructorCancelDate === target?.lessonDate && item.dataset.instructorCancelKey === target?.memberKey);
  (button || qs("refreshButton"))?.focus();
}

async function refreshInstructorLessonCancellationDashboard(runtime) {
  state.instructorLessonRegistrationDashboard = await loadInstructorLessonRegistrationDashboard(runtime);
  setReadState("instructorLessonRegistrations", "success", {
    count: state.instructorLessonRegistrationDashboard?.items?.length || 0,
  });
  renderInstructorLessonRegistrationDashboard();
}

async function handleInstructorLessonCancellationSubmit(event) {
  event.preventDefault();
  const target = instructorLessonCancellationTarget;
  if (!target || instructorLessonCancellationBusy || qs("instructorLessonCancellationSubmit")?.disabled) return;
  const reasonInput = qs("instructorLessonCancellationReason");
  const reason = String(reasonInput?.value || "").trim();
  if (reason.length < 2 || reason.length > 200) {
    reasonInput?.setAttribute("aria-invalid", "true");
    setInstructorLessonCancellationMessage("취소 사유를 2~200자로 입력하세요.", true);
    reasonInput?.focus();
    return;
  }
  reasonInput?.setAttribute("aria-invalid", "false");
  if (!event.currentTarget.reportValidity()) return;
  const submit = qs("instructorLessonCancellationSubmit");
  const close = qs("instructorLessonCancellationClose");
  const dialog = qs("instructorLessonCancellationDialog");
  const receiptKey = instructorLessonCancellationKey(target.lessonDate, target);
  let attempted = false;
  instructorLessonCancellationBusy = true;
  submit.disabled = true;
  close.disabled = true;
  reasonInput.disabled = true;
  dialog.setAttribute("aria-busy", "true");
  setInstructorLessonCancellationMessage("현재 명단을 확인하고 있습니다.");
  try {
    const runtime = await initFirebase();
    await refreshInstructorLessonCancellationDashboard(runtime);
    const current = findInstructorLessonCancellationTarget(target);
    if (!canCancelInstructorLesson(target.lessonDate, current) || current.memberName !== target.memberName) {
      setInstructorLessonCancellationMessage("명단 또는 취소 가능 상태가 변경됐습니다. 창을 닫고 현재 명단을 확인하세요.", true);
      return;
    }
    const callable = runtime.httpsCallable(runtime.functionsClient, "operatorQueueInstructorLessonCancellation");
    attempted = true;
    setInstructorLessonCancellationMessage("취소 요청을 접수하고 있습니다.");
    const result = await callable({
      memberId: target.memberId, lessonDate: target.lessonDate,
      ...(target.registrationId ? { registrationId: target.registrationId } : {}),
      reason, confirmed: true,
    });
    const receipt = result?.data;
    if (receipt?.ok !== true || !receipt.jobId || !receipt.status) throw new Error("cancellation-outcome-unknown");
    instructorLessonCancellationReceipts.set(receiptKey, { jobId: receipt.jobId, status: receipt.status });
    setInstructorLessonCancellationMessage(`${receipt.duplicate ? "기존 취소 요청" : "취소 요청 접수"} · ${instructorLessonCancellationStatusLabel(receipt.status)}`);
    try {
      await refreshInstructorLessonCancellationDashboard(runtime);
      const latest = findInstructorLessonCancellationTarget(target)?.cancellation;
      if (latest) {
        instructorLessonCancellationReceipts.set(receiptKey, latest);
        renderInstructorLessonRegistrationDashboard();
        setInstructorLessonCancellationMessage(instructorLessonCancellationStatusLabel(latest.status));
      }
    } catch {
      setInstructorLessonCancellationMessage("취소 요청은 접수됐지만 명단을 새로 읽지 못했습니다. 재요청하지 말고 새로고침해 주세요.", true);
    }
  } catch (error) {
    const rejected = attempted && ["functions/invalid-argument", "functions/permission-denied", "functions/unauthenticated"]
      .includes(error?.code);
    if (attempted && !rejected) instructorLessonCancellationReceipts.set(receiptKey, { status: "unknown" });
    setInstructorLessonCancellationMessage(rejected
      ? error.code === "functions/invalid-argument"
        ? `취소 미접수 · ${String(error.message || "회원·회차·발급 내역을 확인하세요.").slice(0, 180)}`
        : "취소 미접수 · 관리자 로그인과 취소 권한을 확인하세요."
      : attempted
        ? "취소 요청 결과를 확인하지 못했습니다. 재요청하지 말고 새로고침해 접수 상태를 확인하세요."
        : "현재 명단을 확인하지 못해 취소를 요청하지 않았습니다. 새로고침 후 확인하세요.", true);
  } finally {
    instructorLessonCancellationBusy = false;
    close.disabled = false;
    reasonInput.disabled = false;
    dialog.setAttribute("aria-busy", "false");
    // An attempted write stays locked even when its response is lost.
    submit.disabled = true;
    renderInstructorLessonRegistrationDashboard();
    close.focus();
  }
}

const MEMBER_REGISTRATION_REASONS = Object.freeze({
  fresh_native_issuance_not_found: "새로 발급된 수강권이 없어 처리 대상에서 제외됐습니다.",
  no_fresh_native_issuance: "새로 발급된 수강권이 없어 처리 대상에서 제외됐습니다.",
  invalid_payment_transaction: "결제와 수강권 발급 시각 검증에서 중단됐습니다.",
  prior_purchase_without_signed_contract: "기존 회원이지만 적용 가능한 과거 서명계약 원본을 확인해야 합니다.",
  legacy_member_before_contract_cutover: "계약 자동화 적용 전 가입한 기존 회원으로 처리 대상에서 제외됐습니다.",
  unverified_payment: "결제 완료 여부를 확인해야 합니다.",
  missing_payment_transactions: "결제 상세내역을 확인해야 합니다.",
  unsettled_or_zero_payment: "결제 잔액 또는 결제금액을 확인해야 합니다.",
  unknown_member_grade: "회원구분을 확인해야 합니다.",
  inactive_member: "비활성 회원으로 확인됐습니다.",
  native_member_signature_required: "회원 서명을 기다리고 있습니다.",
  native_contract_read_failed: "StudioMate 계약서 상태를 다시 확인해야 합니다.",
  reconciliation_failed: "웰컴 안내 준비 중 오류가 발생했습니다.",
  current_canonical_member_mismatch: "회원 원천정보 연결을 확인해야 합니다.",
  staff_or_instructor_excluded: "강사·스텝은 일반회원 자동화에서 제외됩니다.",
  one_off_product_excluded: "야외·체험·1회권은 일반회원 계약·웰컴 대상에서 제외됩니다.",
  welcome_already_sent_pending_or_ambiguous: "기존 웰컴 발송 이력을 확인해야 합니다.",
  membership_activation_scope_blocked: "회원가입 자동화 적용 범위를 확인해야 합니다.",
  contract_outside_cutover_or_stale: "계약서 최신 상태를 다시 확인해야 합니다.",
  canonical_contract_not_verified: "계약서 원천 검증이 완료되지 않았습니다.",
  history_time_limit: "웰컴 발송 이력 조회가 제한시간을 초과했습니다. 실제 발송 여부를 확인하세요.",
  membership_welcome_preflight_state_conflict: "웰컴 발송 전 상태 검증이 일치하지 않습니다. 원본 상태와 발송 이력을 확인하세요.",
  unknown_welcome_template: "기존 알림톡 중 분류되지 않은 양식이 있습니다. 웰컴 중복 여부를 확인하세요.",
  welcome_preflight_unavailable: "웰컴 발송 전 검증을 완료하지 못했습니다. 원본 상태와 발송 이력을 다시 확인하세요.",
  invalid_or_stale_signature_time: "계약서 서명 시각이 유효하지 않거나 오래된 정보입니다. 서명 원본과 발송 이력을 확인하세요.",
  previous_welcome_attempt_requires_review: "이전 웰컴 처리 이력의 확인이 필요합니다. 실제 발송 여부를 확인하고 중복 발송하지 마세요.",
  late_signature_welcome_review_required: "계약서 서명은 완료됐습니다. 늦게 확인된 서명의 웰컴 안내는 별도 확인이 필요합니다.",
  operator_recovery_claimed_no_retry: "승인된 웰컴 복구가 선점됐습니다. 접수 결과를 확인하며 중복 발송하지 않습니다.",
  operator_recovery_reconciliation_required: "웰컴 복구 접수 결과 확인이 필요합니다. 원장을 대조하기 전에는 다시 발송하지 않습니다.",
  provider_terminal_failure: "알림톡 전달에 실패했습니다. 제공사 결과를 확인하고 별도 승인 없이 재발송하지 않습니다.",
  member_identity_is_incomplete: "StudioMate 회원 필수정보가 누락돼 계약서를 작성하지 못했습니다. 원본 기본정보를 확인하세요.",
  "member identity is incomplete": "StudioMate 회원 필수정보가 누락돼 계약서를 작성하지 못했습니다. 원본 기본정보를 확인하세요.",
});

function memberRegistrationReason(value, fallback = "자동화 상태를 확인해야 합니다.") {
  const reason = String(value || "").trim();
  if (!reason) return fallback;
  return MEMBER_REGISTRATION_REASONS[reason] || reason.replaceAll("_", " ");
}

async function membershipPhoneFingerprint(value) {
  const phone = normalizePhone(value);
  if (!/^01[016789]\d{7,8}$/.test(phone) || !globalThis.crypto?.subtle) return "";
  const input = new TextEncoder().encode(JSON.stringify(phone));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", input);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function memberRegistrationItemTime(item) {
  return Math.max(
    timestampMs(item?.updatedAt),
    timestampMs(item?.createdAt),
    timestampMs(item?.discoveredAt),
    timestampMs(item?.sourceDownloadedAt),
    timestampMs(item?.sentAt),
    timestampMs(item?.completion?.checkedAt),
  );
}

function memberRegistrationLatest(items = []) {
  return [...items].sort((a, b) => memberRegistrationItemTime(b) - memberRegistrationItemTime(a))[0] || null;
}

function memberRegistrationReviewClosed(source) {
  const disposition = source?.operatorReviewDisposition;
  const binding = source?.binding;
  const closedAt = timestampMs(disposition?.closedAt);
  return source?.schemaVersion === 1 && source.source === "studiomate_native_contract" &&
    source.studioId === "5330" && source.bindingVerified === true && binding?.verified === true &&
    source.status === "excluded" && source.observationStatus === "excluded" && source.observationHold === true &&
    /^[a-f0-9]{64}$/.test(source.contractId || "") && binding.contractId === source.contractId &&
    binding.studioId === source.studioId &&
    [binding.memberId, binding.userTicketId].every(value => typeof value === "string" && /^[1-9]\d{0,63}$/.test(value)) &&
    disposition?.schemaVersion === 1 && disposition.policy === "operator_contract_review_closed_v1" &&
    disposition.status === "excluded" && disposition.contractId === source.contractId &&
    disposition.memberId === binding.memberId && disposition.userTicketId === binding.userTicketId &&
    disposition.noReplay === true && disposition.sendAllowed === false &&
    typeof disposition.approvalReference === "string" && disposition.approvalReference.trim().length > 0 &&
    closedAt > 0 && closedAt <= Date.now();
}

function memberRegistrationOpenEntry(entry) {
  const closed = entry.contracts.filter(memberRegistrationReviewClosed);
  if (!closed.length) return entry;
  const contracts = entry.contracts.filter(contract => !memberRegistrationReviewClosed(contract));
  if (contracts.length) return { ...entry, contracts };
  const remainsOpen = record => !closed.some(contract => {
    if (record.ambiguousNames === true ||
      memberRegistrationItemTime(record) > timestampMs(contract.operatorReviewDisposition.closedAt)) return false;
    const binding = contract.binding;
    const memberId = record.memberId || record.binding?.memberId || record.completion?.memberId;
    const ticketId = record.userTicketId || record.binding?.userTicketId;
    if ((memberId && memberId !== binding.memberId) || (ticketId && ticketId !== binding.userTicketId)) return false;
    const contractId = record.contractId || record.binding?.contractId || record.sourceContractId;
    if (contractId) return contractId === contract.contractId;
    const jobKey = record.jobKey || record.selectionJobKey;
    if (jobKey) return jobKey === binding.selectionJobKey;
    const recovery = record.signatureMaintenanceRecoveryClosure;
    if (recovery?.type === "dispatch_accepted_not_all_signed" && recovery.signatureCompletion === "not_asserted" &&
      recovery.contractId === contract.contractId && recovery.memberId === binding.memberId &&
      recovery.userTicketId === binding.userTicketId && recovery.jobId === binding.selectionJobKey) return true;
    return memberId === binding.memberId;
  });
  return { ...entry, contracts, hints: entry.hints.filter(remainsOpen),
    candidates: entry.candidates.filter(remainsOpen), sends: entry.sends.filter(remainsOpen) };
}

function memberRegistrationExcludedProductTitle(value) {
  const title = typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, "").toLowerCase() : "";
  return /야외|outdoor|체험|(?:^|[^\d주])1회권/.test(title);
}

function memberRegistrationTicketHint(hint) {
  const rows = Array.isArray(hint?.hints) ? hint.hints : [];
  return [...rows]
    .filter((item) => {
      const name = String(item?.productName || "");
      const amount = Number(String(item?.paymentAmountText || "").replace(/[^0-9.-]/g, "")) || 0;
      return amount > 0 && !memberRegistrationExcludedProductTitle(item?.productName) && !/(체험|1회|상품권|쿠폰)/.test(name);
    })
    .sort((a, b) => {
      const bTime = timestampMs(b.issuedAtText || b.paymentAtText);
      const aTime = timestampMs(a.issuedAtText || a.paymentAtText);
      return bTime - aTime;
    })[0] || null;
}

function verifiedLegacyMembershipWelcomeDisposition(source, nowMs = Date.now()) {
  const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const nativeId = value => typeof value === "string" && /^[1-9]\d{0,63}$/.test(value);
  const instant = value => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return NaN;
    const at = Date.parse(value);
    return Number.isFinite(at) && new Date(at).toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value) ? at : NaN;
  };
  const disposition = source?.welcomeDisposition;
  const binding = source?.binding;
  if (!record(source) || source.schemaVersion !== 1 || source.source !== "studiomate_native_contract" ||
      source.studioId !== "5330" || source.bindingVerified !== true || source.welcomeStatus !== "not_required" ||
      typeof source.contractId !== "string" || !/^[a-f0-9]{64}$/.test(source.contractId) ||
      (source.id !== undefined && source.id !== source.contractId) || !record(binding) ||
      binding.contractId !== source.contractId || binding.studioId !== source.studioId || !nativeId(binding.memberId) ||
      !record(disposition) || disposition.reason !== "legacy_member_before_contract_cutover" ||
      disposition.verified !== true || disposition.source !== "studiomate_native_member_ticket" ||
      disposition.memberId !== binding.memberId || disposition.contractId !== source.contractId) return false;
  for (const identity of [source.completion, source.signatureReceipt]) {
    if (identity != null && (!record(identity) || identity.memberId !== binding.memberId ||
        identity.contractId !== source.contractId || identity.studioId !== source.studioId)) return false;
  }
  const checkedAt = instant(disposition.checkedAt);
  const registeredAt = instant(disposition.registeredAt);
  const cutoverAt = instant(disposition.cutoverAt);
  const prior = disposition.priorRegularIssuanceIds;
  return Number.isFinite(nowMs) && Number.isFinite(checkedAt) && Number.isFinite(registeredAt) && Number.isFinite(cutoverAt) &&
    registeredAt <= cutoverAt && cutoverAt <= checkedAt && checkedAt <= nowMs &&
    Array.isArray(prior) && prior.length > 0 && prior.every(nativeId) && new Set(prior).size === prior.length &&
    !prior.includes(binding.userTicketId) &&
    (!source.selection?.member?.registeredAt || source.selection.member.registeredAt === disposition.registeredAt) &&
    (!source.selection?.policy?.cutoverAt || source.selection.policy.cutoverAt === disposition.cutoverAt);
}

function memberRegistrationHistoricalContractReview(contract) {
  if (!verifiedLegacyMembershipWelcomeDisposition(contract) || contract.status !== "signed") return false;
  const reason = contract.observationReason;
  if (["stale_first_signed_observation", "invalid_or_stale_signature_time", "late_signature_welcome_review_required"].includes(reason)) return true;
  // The same native-binding error can mean age or an identity conflict; age alone is not enough.
  const selectedAt = timestampMs(contract.binding?.selectedAt);
  const receipt = contract.signatureReceipt;
  return reason === "invalid_native_binding" && selectedAt > 0 && Date.now() - selectedAt > 7 * 86400_000 &&
    receipt?.authoritative === true && receipt.source === "studiomate_native_contract" &&
    receipt.status === "signed" && receipt.memberSigned === true && receipt.centerSigned === true &&
    timestampMs(receipt.signedAt) >= selectedAt && timestampMs(receipt.signedAt) <= Date.now();
}

function memberRegistrationWelcomeState(contract, candidate, send) {
  const sendStatus = String(send?.status || "").toLowerCase();
  const candidateStatus = String(candidate?.status || "").toLowerCase();
  const contractStatus = String(contract?.welcomeStatus || "").toLowerCase();
  if (contractStatus === "not_required") {
    const deliveryFailure = [candidate, send].some(item =>
      [item?.sendStatus, item?.deliveryStatus, item?.resultStatus, item?.solapiStatus, item?.alimtalkStatus, item?.providerStatus].some(isFailureStatus));
    if (deliveryFailure) return { status: "error", label: "확인필요", reason: "provider_terminal_failure" };
    if (!verifiedLegacyMembershipWelcomeDisposition(contract) ||
        (send && !["done", "sent", "accepted", "delivered"].includes(sendStatus)) ||
        (candidate && !["sent", "accepted", "delivered"].includes(candidateStatus)) || candidate?.lastError || send?.lastError)
      return { status: "error", label: "확인필요" };
    return { status: "not_required", label: "기존 회원 · 대상 제외" };
  }
  if (["done", "sent", "accepted", "delivered"].includes(sendStatus) || candidateStatus === "sent" || contractStatus === "accepted") {
    return { status: "done", label: "발송완료" };
  }
  if (["failed", "skipped"].includes(sendStatus) || ["failed", "skipped"].includes(candidateStatus) || contractStatus === "review") {
    return { status: "error", label: "확인필요" };
  }
  if (["queued", "processing", "sending"].includes(candidateStatus) || contractStatus === "queued") {
    return { status: "active", label: "발송대기" };
  }
  return { status: "pending", label: "대기" };
}

const MEMBER_REGISTRATION_TYPES = { first: "신규회원", renewal: "재등록", unclassified: "미분류" };

function memberRegistrationType(contract) {
  const binding = contract?.binding;
  const action = binding?.contractAction;
  if (contract?.schemaVersion !== 1 || contract.source !== "studiomate_native_contract" ||
      contract.studioId !== STUDIO_ID || contract.bindingVerified !== true || binding?.verified !== true ||
      binding.studioId !== STUDIO_ID || !/^[a-f0-9]{64}$/.test(contract.contractId || "") ||
      contract.id !== contract.contractId || binding.contractId !== contract.contractId ||
      ![binding.memberId, binding.userTicketId].every(id => typeof id === "string" && /^[1-9]\d{0,63}$/.test(id)) ||
      (contract.selection?.action && contract.selection.action !== action)) return "unclassified";
  for (const proof of [contract.completion, contract.signatureReceipt]) {
    if (proof && ["contractId", "studioId", "memberId", "userTicketId", "contractAction"]
      .some(key => proof[key] != null && proof[key] !== binding[key])) return "unclassified";
  }
  if (action === "first_purchase_contract") {
    return verifiedLegacyMembershipWelcomeDisposition(contract) ? "unclassified" : "first";
  }
  return action === "renewal_purchase_confirmation" ? "renewal" : "unclassified";
}

function memberRegistrationRenewalWelcomeConflict(contract, reference) {
  return Boolean(contract.welcomeCandidateId || reference?.candidate || reference?.send || reference?.sendReadError ||
    ["queued", "processing", "sending", "sent", "accepted", "delivered"].includes(contract.welcomeStatus) ||
    ["provider_terminal_failure", "operator_recovery_claimed_no_retry", "operator_recovery_reconciliation_required"].includes(contract.welcomeReason));
}

function memberRegistrationProfilePreference(item) {
  const id = String(item?.memberId || item?.id || "");
  const temporary = /^(reservation_phone_|excel_|usage_)/.test(id) ? 1 : 0;
  const merged = item?.status === "merged" || item?.canonicalMemberId ? 1 : 0;
  return [temporary, merged, -memberRegistrationItemTime(item)];
}

function preferredMemberRegistrationProfile(items = []) {
  return [...items].sort((a, b) => {
    const left = memberRegistrationProfilePreference(a);
    const right = memberRegistrationProfilePreference(b);
    return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
  })[0] || null;
}

async function memberRegistrationWelcomeReference(contract) {
  const id = contract?.welcomeCandidateId;
  const memberId = contract?.completion?.memberId || contract?.binding?.memberId;
  const phone = normalizePhone(contract?.completion?.memberPhone || contract?.binding?.memberPhone);
  if (typeof id !== "string" || !/^membership_welcome_[a-f0-9]{64}$/.test(id) ||
      contract.studioId !== STUDIO_ID || typeof memberId !== "string" || !memberId ||
      !/^01[016789]\d{7,8}$/.test(phone) || !globalThis.crypto?.subtle) return null;
  for (const identity of [contract.binding, contract.completion]) {
    if (identity?.memberId && identity.memberId !== memberId) return null;
    if (identity?.memberPhone && normalizePhone(identity.memberPhone) !== phone) return null;
    if (identity?.studioId && identity.studioId !== STUDIO_ID) return null;
  }
  // Match the permanent, phone-scoped membershipWelcomeKey; never read an arbitrary reference path.
  const digest = await globalThis.crypto.subtle.digest("SHA-256",
    new TextEncoder().encode(JSON.stringify([STUDIO_ID, "new_member_welcome", phone])));
  const expected = `membership_welcome_${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  return id === expected ? { id, memberId, phone } : null;
}

function memberRegistrationWelcomeRecordMatches(item, reference, collectionName) {
  return Boolean(item && reference && item.id === reference.id && item.candidateId === reference.id &&
    item.studioId === STUDIO_ID && item.memberId === reference.memberId &&
    normalizePhone(item.memberPhone) === reference.phone &&
    (collectionName === "alimtalkCandidates" ? item.type === "membership_welcome" :
      (!item.sendId || item.sendId === reference.id)));
}

async function loadMemberRegistrationWelcomeReferences(runtime, contracts, candidates, sends) {
  const references = new Map();
  const reads = new Map();
  const recent = { alimtalkCandidates: new Map(candidates.map((item) => [item.id, item])),
    alimtalkSends: new Map(sends.map((item) => [item.id, item])) };
  const read = (collectionName, id) => {
    const key = `${collectionName}/${id}`;
    if (!reads.has(key)) reads.set(key, (async () => {
      const item = recent[collectionName].get(id);
      if (item) return { item };
      try {
        const snapshot = await runtime.getDoc(runtime.doc(runtime.db, collectionName, id));
        return { item: snapshot.exists() ? { ...snapshot.data(), id: snapshot.id } : null };
      } catch (error) { return { item: null, error }; }
    })());
    return reads.get(key);
  };
  // At most 100 contract references / 200 exact reads, with at most eight reads in flight.
  const bounded = contracts.slice(0, 100);
  for (let index = 0; index < bounded.length; index += 4) {
    await Promise.all(bounded.slice(index, index + 4).map(async (contract) => {
      const reference = await memberRegistrationWelcomeReference(contract);
      let candidate = null, send = null, sendReadError = false;
      if (reference) {
        const [candidateResult, sendResult] = await Promise.all([
          read("alimtalkCandidates", reference.id), read("alimtalkSends", reference.id),
        ]);
        if (memberRegistrationWelcomeRecordMatches(candidateResult.item, reference, "alimtalkCandidates")) candidate = candidateResult.item;
        if (memberRegistrationWelcomeRecordMatches(sendResult.item, reference, "alimtalkSends")) send = sendResult.item;
        // Missing candidates may be permission-denied under resource-based rules; still use a verified send.
        if (!candidate && !send && (candidateResult.error || sendResult.error)) throw candidateResult.error || sendResult.error;
        sendReadError = Boolean(sendResult.error);
      }
      references.set(contract, { candidate, send, ...(sendReadError ? { sendReadError: true } : {}) });
    }));
  }
  return references;
}

async function loadMemberRegistrationDashboard(runtime) {
  const { db } = runtime;
  const hintPath = "workLanes/studiomate-membership-contract-automation/purchaseHints";
  const [profiles, hintsSnapshot, contracts, candidates, sends] = await Promise.all([
    getCollectionBy(db, runtime, "memberProfiles", "updatedAt", 2000),
    runtime.getDocs(
      runtime.query(runtime.collection(db, hintPath), runtime.orderBy("discoveredAt", "desc"), runtime.limit(100)),
    ),
    getRecentStudioCollectionBy(db, runtime, "studiomateMembershipContracts", "updatedAt", 100),
    getRecentStudioCollectionBy(db, runtime, "alimtalkCandidates", "updatedAt", 250),
    getRecentStudioCollectionBy(db, runtime, "alimtalkSends", "updatedAt", 250),
  ]);
  const hints = hintsSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
  const welcomeReferences = await loadMemberRegistrationWelcomeReferences(runtime, contracts, candidates, sends);
  const welcomeCandidates = candidates.filter((item) => item.type === "membership_welcome");
  const welcomeSends = sends.filter((item) => welcomeCandidates.some((candidate) =>
    /^membership_welcome_[a-f0-9]{64}$/.test(candidate.id) &&
    memberRegistrationWelcomeRecordMatches(item, {
      id: candidate.id, memberId: candidate.memberId, phone: normalizePhone(candidate.memberPhone),
    }, "alimtalkSends")));
  const groups = new Map();
  const group = (fingerprint) => {
    if (!groups.has(fingerprint)) groups.set(fingerprint, { fingerprint, profiles: [], hints: [], contracts: [], candidates: [], sends: [] });
    return groups.get(fingerprint);
  };
  const attachWithPhone = async (items, field, key) => {
    const pairs = await Promise.all(items.map(async (item) => [await membershipPhoneFingerprint(field(item)), item]));
    pairs.forEach(([fingerprint, item]) => { if (fingerprint) group(fingerprint)[key].push(item); });
  };
  hints.forEach((hint) => { if (/^[a-f0-9]{64}$/.test(String(hint.phoneFingerprint || ""))) group(hint.phoneFingerprint).hints.push(hint); });
  await Promise.all([
    attachWithPhone(profiles, (item) => item.phone || item.phoneNormalized || item.normalizedPhone || item.mobile || item.phoneNumber, "profiles"),
    attachWithPhone(contracts, (item) => item.binding?.memberPhone || item.completion?.memberPhone, "contracts"),
    attachWithPhone(welcomeCandidates, (item) => item.memberPhone, "candidates"),
    attachWithPhone(welcomeSends, (item) => item.memberPhone, "sends"),
  ]);
  for (const send of welcomeSends) {
    if (normalizePhone(send.memberPhone)) continue;
    const candidate = welcomeCandidates.find((item) => String(item.candidateId || item.id || "") === String(send.candidateId || send.id || ""));
    const fingerprint = await membershipPhoneFingerprint(candidate?.memberPhone);
    if (fingerprint) group(fingerprint).sends.push(send);
  }

  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const items = [...groups.values()].map((storedEntry) => {
    const entry = memberRegistrationOpenEntry(storedEntry);
    const profile = preferredMemberRegistrationProfile(entry.profiles);
    const hint = memberRegistrationLatest(entry.hints);
    const contract = memberRegistrationLatest(entry.contracts);
    const reference = welcomeReferences.get(contract);
    const candidate = contract ? reference?.candidate : memberRegistrationLatest(entry.candidates);
    const send = contract ? reference?.send : memberRegistrationLatest(entry.sends);
    const hintStatus = String(hint?.status || "").toLowerCase();
    const noActionHint =
      ["ignored", "excluded"].includes(hintStatus) ||
      (hintStatus === "review" && hint?.reason === "fresh_native_issuance_not_found");
    if (noActionHint && !contract && !candidate && !send) return null;
    const hasCanonicalRecords = Boolean(entry.contracts.length || entry.candidates.length || entry.sends.length);
    const reviewHint = hintStatus === "review" ? hint : memberRegistrationLatest(entry.hints.filter((item) =>
      String(item.status || "").toLowerCase() === "review" && item.reason !== "fresh_native_issuance_not_found"));
    const hintReview = Boolean(reviewHint);
    const memberGrade = String(profile?.memberGrade || profile?.grade || "일반회원");
    const excludedGrade = /^(강사회원|강사|스텝|직원|체험회원|상담회원)$/.test(memberGrade.replace(/\s/g, ""));
    const hintProducts = entry.hints.flatMap((item) => Array.isArray(item.hints) && item.hints.length ? item.hints : [{}]);
    const excludedProducts = hintProducts.length > 0 && hintProducts.every((item) =>
      memberRegistrationExcludedProductTitle(item?.productName));
    // Hint exclusions never suppress canonical work or an existing review.
    if (!hasCanonicalRecords && !hintReview && (excludedGrade || excludedProducts)) return null;
    const observation = !hasCanonicalRecords && !hintReview;
    const matchedHint = contract ? memberRegistrationLatest(entry.hints.filter((item) =>
      item.contractId ? (contract.contractId || contract.id) === item.contractId :
        (contract.binding?.selectionJobKey && contract.binding.selectionJobKey === item.jobKey))) : hint;
    const ticketHint = memberRegistrationTicketHint(matchedHint);
    const latestAt = Math.max(
      memberRegistrationItemTime(hint), memberRegistrationItemTime(contract),
      memberRegistrationItemTime(candidate), memberRegistrationItemTime(send),
    );
    if (!latestAt || latestAt < cutoff) return null;
    const memberName = String(profile?.name || contract?.memberName || candidate?.memberName || "회원명 확인필요").trim();
    const phone = normalizePhone(profile?.phone || contract?.binding?.memberPhone || contract?.completion?.memberPhone || candidate?.memberPhone || send?.memberPhone);
    const memberId = String(contract?.binding?.memberId || contract?.completion?.memberId || candidate?.memberId || profile?.memberId || profile?.id || "").trim();
    const studioMateMemberId = String(
      contract?.binding?.memberId ||
      contract?.completion?.memberId ||
      candidate?.memberId ||
      profile?.studiomateMemberId ||
      (/^[1-9]\d{0,63}$/.test(String(profile?.memberId || "")) ? profile.memberId : "") ||
      (/^[1-9]\d{0,63}$/.test(String(profile?.id || "")) ? profile.id : ""),
    ).trim();
    const contractStatus = String(contract?.status || contract?.observationStatus || "").toLowerCase();
    const signed = contractStatus === "signed" || Boolean(contract?.completion);
    const contractCreated = Boolean(contract?.contractId || contract?.id);
    const ticketConfirmed = Boolean(contract && (ticketHint || contract.binding?.userTicketId || contract.selection?.userTicketId));
    const identityConfirmed = Boolean(profile || contract?.binding?.memberId || contract?.completion?.memberId || candidate?.memberId);
    const registrationType = memberRegistrationType(contract);
    const renewalWelcomeConflict = registrationType === "renewal" && memberRegistrationRenewalWelcomeConflict(contract, reference);
    const welcome = registrationType === "renewal" ? { status: "not_required", label: "대상 아님" } :
      reference?.sendReadError
      ? { status: "error", label: "확인필요", reason: "웰컴 발송 원장을 읽지 못했습니다. 실제 발송 여부를 확인하세요." }
      : memberRegistrationWelcomeState(contract, candidate, send);
    const contractReview = [contract?.status, contract?.observationStatus]
      .some(value => ["review", "failed", "error"].includes(String(value || "").toLowerCase())) &&
      !memberRegistrationHistoricalContractReview(contract);
    const welcomeReview = welcome.status === "error" || renewalWelcomeConflict;
    const reminder = contract?.signatureReminder;
    const reminderReview = ["review", "attempting"].includes(reminder?.status);
    const review = !identityConfirmed || (hintReview && !contractCreated) || contractReview || welcomeReview || reminderReview;
    const completed = signed && ["done", "not_required"].includes(welcome.status);
    const status = observation ? "observation" : review ? "review" : completed ? "completed" : "active";
    const reason = observation
      ? "Excel 감지 기록입니다. 새 정규 수강권 발급·계약 대상 여부는 원천 미확인입니다."
      : review
      ? memberRegistrationReason(
          !identityConfirmed
            ? "회원 원천정보를 연결하지 못했습니다."
            : reminderReview
              ? "서명 요청 문자의 발송 결과 확인이 필요합니다. 중복 발송하지 않습니다."
            : welcomeReview
              ? renewalWelcomeConflict ? "재등록은 웰컴 대상이 아닙니다. 연결된 웰컴 기록을 확인하세요." :
                welcome.reason || send?.lastError || candidate?.lastError || contract?.welcomeReason
              : contractReview
                ? contract?.observationReason
                : reviewHint?.reason || hint?.reason,
        )
      : !contractCreated
        ? "수강권 원천 확인 후 계약서를 생성합니다."
        : !signed
          ? "회원의 계약서 서명을 기다리고 있습니다."
          : welcome.status === "active"
            ? "웰컴 알림톡 발송을 준비하고 있습니다."
            : completed
              ? registrationType === "renewal" ? "재등록 서명이 완료됐습니다." :
                welcome.status === "not_required" ? "기존 회원 · 대상 제외" : "회원등록 후속 절차가 완료됐습니다."
              : "서명 완료 후 웰컴 알림톡을 준비합니다.";
    const studioMateMemberHref = /^[1-9]\d{0,63}$/.test(studioMateMemberId)
      ? `https://arcpilates.studiomate.kr/users/detail?id=${encodeURIComponent(studioMateMemberId)}`
      : "";
    return {
      key: entry.fingerprint,
      memberName,
      phoneLast4: phone.slice(-4),
      memberId,
      memberDetailHref: studioMateMemberHref,
      memberGrade,
      registrationType,
      ticketName: String(contract?.binding?.ticketName || contract?.selection?.ticket?.title ||
        contract?.selection?.productName || (hasCanonicalRecords ? ticketHint?.productName : "") ||
        (hasCanonicalRecords ? "수강권 확인" : "수강권 원천 미확인")),
      latestAt,
      status,
      reason,
      signatureReminderLabel: reminder?.status === "accepted"
        ? `서명 요청 문자 접수 · ${formatDate(reminder.acceptedAt)} · 전달 여부 별도 확인`
        : reminderReview ? "서명 요청 문자 확인필요" : "",
      steps: [
        { name: "회원", status: identityConfirmed ? "done" : "error", statusLabel: identityConfirmed ? "확인" : "확인필요" },
        { name: "수강권", status: observation ? "pending" : ticketConfirmed ? "done" : review ? "error" : "active", statusLabel: observation ? "미확인" : ticketConfirmed ? "확인" : review ? "확인필요" : "확인중" },
        { name: "계약서", status: contractCreated ? "done" : observation ? "pending" : review ? "error" : "pending", statusLabel: contractCreated ? "발송" : observation ? "미생성" : review ? "확인필요" : "대기" },
        { name: "서명", status: signed ? "done" : contractCreated ? "active" : "pending", statusLabel: observation ? "미확인" : signed ? "완료" : "대기" },
        { name: "웰컴", status: observation ? "pending" : welcome.status, statusLabel: observation ? "미확인" : welcome.label },
      ],
    };
  }).filter(Boolean).sort((a, b) => {
    const priority = { review: 0, active: 1, completed: 2, observation: 3 };
    return priority[a.status] - priority[b.status] || b.latestAt - a.latestAt;
  });
  return {
    items,
    counts: {
      recent: items.length,
      active: items.filter((item) => item.status === "active").length,
      review: items.filter((item) => item.status === "review").length,
      completed: items.filter((item) => item.status === "completed").length,
      observation: items.filter((item) => item.status === "observation").length,
    },
  };
}

function memberRegistrationMatchesFilter(item) {
  if (memberRegistrationFilter === "all") return true;
  return item.status === memberRegistrationFilter;
}

function renderMemberRegistrationDashboard(data = state.memberRegistrationDashboard) {
  const container = qs("memberRegistrationList");
  if (!container) return;
  const typeCountIds = ["memberRegistrationFirstCount", "memberRegistrationRenewalCount", "memberRegistrationUnclassifiedCount"];
  if (readUnavailable("memberRegistrationDashboard")) {
    [...typeCountIds, "memberRegistrationRecentCount", "memberRegistrationActiveCount", "memberRegistrationReviewCount", "memberRegistrationCompletedCount", "memberRegistrationObservationCount"]
      .forEach((id) => setText(id, "확인 필요"));
    container.innerHTML = '<div class="empty-state danger">회원등록 원장을 읽지 못했습니다. 연결 상태를 확인하세요.</div>';
    return;
  }
  const items = Array.isArray(data?.items) ? data.items : [];
  const counts = data?.counts || {};
  const typeOf = (item) => item.registrationType || "unclassified";
  const scopedItems = memberRegistrationTypeFilter === "all" ? items :
    items.filter((item) => typeOf(item) === memberRegistrationTypeFilter);
  ["first", "renewal", "unclassified"].forEach((type, index) =>
    setText(typeCountIds[index], `${items.filter((item) => typeOf(item) === type).length.toLocaleString("ko-KR")}명`));
  document.querySelectorAll("[data-member-registration-type]").forEach((button) => {
    const selected = button.dataset.memberRegistrationType === memberRegistrationTypeFilter;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  setText("memberRegistrationRecentLabel", "최근 기록");
  setText("memberRegistrationHistoryTitle", "최근 기록");
  setText("memberRegistrationRecentCount", `${Number(counts.recent || 0).toLocaleString("ko-KR")}명`);
  setText("memberRegistrationActiveCount", `${Number(counts.active || 0).toLocaleString("ko-KR")}명`);
  setText("memberRegistrationReviewCount", `${Number(counts.review || 0).toLocaleString("ko-KR")}명`);
  setText("memberRegistrationCompletedCount", `${Number(counts.completed || 0).toLocaleString("ko-KR")}명`);
  setText("memberRegistrationObservationCount", `감지보류 ${Number(counts.observation || 0).toLocaleString("ko-KR")}명`);
  document.querySelectorAll("[data-member-registration-filter]").forEach((button) => {
    const selected = button.dataset.memberRegistrationFilter === memberRegistrationFilter;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  const visibleItems = scopedItems.filter(memberRegistrationMatchesFilter);
  if (!visibleItems.length) {
    container.innerHTML = '<div class="empty-state">선택한 구분과 상태에 해당하는 기록이 없습니다.</div>';
    return;
  }
  container.innerHTML = visibleItems.map((item) => {
    const statusLabel = item.status === "observation" ? "감지보류" : item.status === "review" ? "확인필요" : item.status === "completed" ? "완료" : "진행중";
    const tone = item.status === "observation" ? "" : item.status === "review" ? "danger" : item.status === "completed" ? "good" : "warn";
    const name = item.memberDetailHref
      ? `<a href="${escapeHtml(item.memberDetailHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.memberName)}</a>`
      : escapeHtml(item.memberName);
    return `
      <article class="instructor-registration-item member-registration-item">
        <div class="instructor-registration-item-head">
          <div><strong>${name}</strong><span>010-****-${escapeHtml(item.phoneLast4 || "----")} · ${escapeHtml(formatDate(item.latestAt))}</span></div>
          <span class="pill ${tone}">${statusLabel}</span>
        </div>
        <div class="instructor-registration-meta"><span>${escapeHtml(MEMBER_REGISTRATION_TYPES[typeOf(item)])}</span><span>${escapeHtml(item.memberGrade)}</span><span>${escapeHtml(item.ticketName)}</span></div>
        <ol class="instructor-registration-progress member-registration-progress" aria-label="회원등록 진행 단계">
          ${item.steps.map((step, index) => `<li class="is-${escapeHtml(step.status)}"><span>${index + 1}</span><small>${escapeHtml(step.name)}</small><em>${escapeHtml(step.statusLabel)}</em></li>`).join("")}
        </ol>
        ${item.signatureReminderLabel ? `<p>${escapeHtml(item.signatureReminderLabel)}</p>` : ""}
        <div class="instructor-registration-next ${item.status === "review" ? "is-error" : ""}"><strong>${item.status === "observation" ? "감지 상태" : item.status === "review" ? "확인할 내용" : "다음 단계"}</strong><span>${escapeHtml(item.reason)}</span></div>
      </article>`;
  }).join("");
}

function renderInstructorLessonRegistrationDashboard(data = state.instructorLessonRegistrationDashboard) {
  if (!qs("instructorLessonRegistrationList")) return;
  const container = qs("instructorLessonRegistrationList");
  const historicalSummary = qs("instructorLessonHistoricalHoldCount");
  if (container.historicalHoldTimer) {
    window.clearTimeout(container.historicalHoldTimer);
    container.historicalHoldTimer = null;
  }
  if (historicalSummary) historicalSummary.hidden = true;
  renderInstructorLessonSchedule(data?.schedule);
  if (readUnavailable("instructorLessonRegistrations")) {
    setText("instructorLessonActiveCount", "확인 필요");
    setText("instructorLessonSignatureCount", "확인 필요");
    setText("instructorLessonReviewCount", "확인 필요");
    setText("instructorLessonCompletedCount", "확인 필요");
    container.innerHTML = '<div class="empty-state danger">강사레슨 등록 내역을 읽지 못했습니다. 0건으로 판단하지 말고 연결 상태를 확인하세요.</div>';
    return;
  }
  const items = Array.isArray(data?.items) ? data.items : [];
  const counts = data?.counts && typeof data.counts === "object" ? data.counts : {};
  const statusCount = (status) => Number(counts[status] || 0);
  const active = [...INSTRUCTOR_LESSON_ACTIVE_STATUSES].reduce((sum, status) => sum + statusCount(status), 0);
  const signatures = statusCount("waiting_signature");
  const validUntil = Date.parse(data?.historicalHoldDisplay?.validUntil || "");
  const historicalCount = data?.historicalHoldDisplay?.count;
  const timestamp = Date.now();
  const historicalActive = Number.isSafeInteger(historicalCount) && historicalCount > 0
    && historicalCount <= statusCount("action_required") && validUntil > timestamp && validUntil - timestamp <= 12 * 60_000;
  const isHistorical = (item) => historicalActive && item?.status === "action_required" && item.displayStatus === "historical_hold_completed";
  const review = [...INSTRUCTOR_LESSON_REVIEW_STATUSES].reduce((sum, status) => sum + statusCount(status), 0)
    - (historicalActive ? historicalCount : 0);
  if (historicalActive) {
    if (historicalSummary) {
      historicalSummary.textContent = `처리 완료 · 과거 보류 ${historicalCount}건`;
      historicalSummary.hidden = false;
    }
    container.historicalHoldTimer = window.setTimeout(() => renderInstructorLessonRegistrationDashboard(data), validUntil - timestamp + 1);
  }
  const completed = statusCount("completed");
  setText("instructorLessonActiveCount", `${active.toLocaleString("ko-KR")}건`);
  setText("instructorLessonSignatureCount", `${signatures.toLocaleString("ko-KR")}건`);
  setText("instructorLessonReviewCount", `${review.toLocaleString("ko-KR")}건`);
  setText("instructorLessonCompletedCount", `${completed.toLocaleString("ko-KR")}건`);

  document.querySelectorAll("[data-instructor-registration-filter]").forEach((button) => {
    const activeFilter = button.dataset.instructorRegistrationFilter === instructorLessonRegistrationFilter;
    button.classList.toggle("active", activeFilter);
    button.setAttribute("aria-pressed", String(activeFilter));
  });

  // Display only: preserve source records, operational counts and the dated roster.
  const visibleItems = items.filter((item) => !/^2026-\d{2}-\d{2}$/.test(String(item?.lessonDate || "").trim())
    && instructorLessonRegistrationMatchesFilter(item, isHistorical(item)));
  if (!visibleItems.length) {
    container.innerHTML = '<div class="empty-state">이 상태의 강사레슨 등록 내역이 없습니다.</div>';
    return;
  }
  container.innerHTML = visibleItems.map((item) => {
    const status = String(item.status || "");
    const historical = isHistorical(item);
    const needsReview = !historical && INSTRUCTOR_LESSON_REVIEW_STATUSES.has(status);
    if (status === "waitlisted" || item.waitlistOnly === true || item.courseKind === "waitlist") {
      return `<article class="instructor-registration-item instructor-waitlist-registration">
        <div class="instructor-registration-item-head"><div><strong>${escapeHtml(item.memberName || "이름 확인 필요")}</strong><span>${escapeHtml(item.lessonDate || "수강일 확인 필요")} · ***-****-${escapeHtml(item.phoneLast4 || "----")}</span></div><span class="pill">수강대기</span></div>
        <div class="instructor-registration-meta"><span>미결제</span><span>접수 ${escapeHtml(compactDateTime(item.waitlistedAt))}</span></div>
      </article>`;
    }
    const steps = item.steps && typeof item.steps === "object" ? item.steps : {};
    const intakeOnly = item.courseKind === "team" || item.intakeOnly === true;
    const teamFulfillment = intakeOnly && item.teamFulfillmentStarted === true;
    const stepKeys = teamFulfillment ? INSTRUCTOR_TEAM_STEP_KEYS : INSTRUCTOR_LESSON_STEP_KEYS;
    const stepLabels = teamFulfillment ? INSTRUCTOR_TEAM_STEP_LABELS : INSTRUCTOR_LESSON_STEP_LABELS;
    const methodTitle = instructorLessonMethodTitle(item);
    return `
      <article class="instructor-registration-item">
        <div class="instructor-registration-item-head">
          <div>
            <strong>${escapeHtml(item.memberName || "이름 확인 필요")}</strong>
            <span>${intakeOnly ? "팀레슨 · " : ""}${escapeHtml(item.lessonDate || "수강일 확인 필요")}${intakeOnly && item.lessonTime ? ` · ${escapeHtml(item.lessonTime)}` : ""} · ***-****-${escapeHtml(item.phoneLast4 || "----")}</span>
            ${methodTitle ? `<span class="instructor-registration-method">${escapeHtml(methodTitle)}</span>` : ""}
          </div>
          <span class="pill ${historical ? "good" : instructorLessonStatusTone(status)}">${historical ? "처리 완료 · 과거 보류" : escapeHtml(instructorLessonStatusLabel(status))}</span>
        </div>
        <div class="instructor-registration-meta">
          <span>${teamFulfillment ? "팀레슨 진행" : intakeOnly ? "내부 접수" : escapeHtml(instructorLessonModeLabel(item.mode))}</span>
          <span>${teamFulfillment ? escapeHtml(item.ticketName || "Team 강사레슨") : intakeOnly ? "수강권 확인 대기" : escapeHtml(item.ticketName || "강사레슨 (2T)")}</span>
          <span>${escapeHtml(instructorLessonPaymentLabel(item.paymentMethod))}</span>
          ${intakeOnly && Number.isSafeInteger(item.paymentAmount) && item.paymentAmount > 0 ? `<span>${escapeHtml(item.paymentAmount.toLocaleString("ko-KR"))}원</span>` : ""}
          <span>최근 ${escapeHtml(compactDateTime(item.updatedAt))}</span>
        </div>
        ${intakeOnly && !teamFulfillment ? '<p class="instructor-registration-note">팀레슨 접수 완료 · 수강권/가입서/안내 확인 대기</p>' : `<ol class="instructor-registration-progress" aria-label="${escapeHtml(item.memberName || "강사")} 등록 진행 단계">
          ${stepKeys.map((key, index) => {
            const step = steps[key] || {};
            const stepStatus = String(step.status || "pending");
            const statusLabel = teamFulfillment
              ? INSTRUCTOR_TEAM_STEP_STATUS_LABELS[stepStatus] || "상태 확인필요"
              : instructorLessonStepStatusLabel(stepStatus);
            return `<li class="${instructorLessonStepClass(stepStatus)}" title="${escapeHtml(step.detail || step.label || "")}"><span>${index + 1}</span><small>${escapeHtml(step.label || stepLabels[index])}</small><em>${escapeHtml(statusLabel)}</em></li>`;
          }).join("")}
        </ol>`}
        <div class="instructor-registration-next ${needsReview ? "is-error" : ""}">
          <strong>${historical ? "원장 상태" : needsReview ? "확인할 내용" : "다음 단계"}</strong>
          <span>${historical ? "과거 공동 보류 유지" : escapeHtml(teamFulfillment ? item.nextAction || "다음 단계 확인필요" : item.lastError || item.nextAction || (intakeOnly ? "수강권/가입서/안내 확인 대기" : "없음"))}</span>
          ${teamFulfillment && item.lastError ? `<span>${escapeHtml(item.lastError)}</span>` : ""}
        </div>
        ${historical ? "" : instructorLessonConfirmationAction(item)}
      </article>
    `;
  }).join("");
}

function instructorLessonConfirmationAction(item) {
  if (item?.courseKind === "waitlist" || item?.waitlistOnly === true || item?.status === "waitlisted") return "";
  if (item?.courseKind === "team" || item?.intakeOnly === true) return "";
  if (INSTRUCTOR_LESSON_CANCELLATION_STATUSES.has(String(item?.status || ""))) return "";
  const steps = item?.steps && typeof item.steps === "object" ? item.steps : {};
  const memberReady = steps.member?.status === "verified";
  const ticketReady = steps.ticket?.status === "verified";
  const confirmationStatus = String(steps.confirmation?.status || "pending");
  if (!memberReady || !ticketReady || !["review_required", "failed"].includes(confirmationStatus)) return "";
  return `
    <div class="instructor-registration-actions">
      <button
        type="button"
        class="secondary-action instructor-confirmation-action"
        data-confirm-instructor-lesson="${escapeHtml(item.registrationId || "")}"
      >안내 재처리</button>
      <small>수강권 발급 증거와 캘린더를 다시 확인한 뒤 발송 대기열에 등록합니다.</small>
    </div>
  `;
}

async function loadInstructorLessonRegistrationDashboard(runtime) {
  const callable = runtime.httpsCallable(runtime.functionsClient, "getInstructorLessonRegistrationDashboard");
  const result = await callable({ limit: 100 });
  return result?.data || { counts: {}, items: [], schedule: { items: [] } };
}

function setInstructorLessonRegistrationStatus(message, tone = "") {
  const element = qs("instructorLessonRegistrationStatus");
  if (!element) return;
  element.textContent = message;
  element.className = `form-status ${tone}`.trim();
}

function handleInstructorLessonCourseKindChange() {
  const isTeam = qs("instructorLessonCourseKind")?.value === "team";
  const isWaitlist = qs("instructorLessonCourseKind")?.value === "waitlist";
  ["instructorLessonPaymentMethod", "instructorLessonPaymentConfirmed", "instructorLessonSeatConfirmed"].forEach((id) => {
    const input = qs(id);
    if (!input) return;
    input.disabled = isWaitlist;
    input.required = !isWaitlist;
  });
  const paymentLabel = qs("instructorLessonPaymentMethod")?.closest?.("label");
  const paymentChecks = qs("instructorLessonPaymentConfirmed")?.closest?.(".instructor-registration-checks");
  if (paymentLabel) paymentLabel.hidden = isWaitlist;
  if (paymentChecks) paymentChecks.hidden = isWaitlist;
  if (isWaitlist) {
    qs("instructorLessonPaymentConfirmed").checked = false;
    qs("instructorLessonSeatConfirmed").checked = false;
  }
  const fields = qs("instructorLessonTeamFields");
  if (fields) fields.hidden = !isTeam;
  ["instructorLessonTime", "instructorLessonTopic", "instructorLessonPaymentAmount"].forEach((id) => {
    const input = qs(id);
    if (!input) return;
    input.disabled = !isTeam;
    input.required = isTeam;
  });
  const regularFlow = qs("instructorLessonRegularFlow");
  const teamFlow = qs("instructorLessonTeamFlow");
  if (regularFlow) regularFlow.hidden = isTeam || isWaitlist;
  if (teamFlow) teamFlow.hidden = !isTeam;
  const waitlistFlow = qs("instructorLessonWaitlistFlow");
  if (waitlistFlow) waitlistFlow.hidden = !isWaitlist;
  setText("instructorLessonFlowSummary", isWaitlist ? "수강대기 · 미결제" : isTeam ? "내부 접수 · 수강권/가입서/안내 확인 대기" : "자동 안내·가입서, 직접 반배정·예약");
  setText("instructorLessonRegistrationNote", isWaitlist ? "수강대기 · 미결제" : isTeam
    ? "팀레슨은 내부 접수만 완료됩니다. 수강권/가입서/안내 확인 대기이며 자동 발급·발송은 진행하지 않습니다."
    : "수업 생성 전에도 접수할 수 있습니다. 수강권 발급 뒤 안내는 자동 발송되며, 반배정·예약은 직접 처리합니다.");
  setText("instructorLessonRegistrationSubmit", isWaitlist ? "수강대기 등록" : isTeam ? "팀레슨 접수 확정" : "등록 확정");
}

async function handleInstructorLessonRegistrationSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = qs("instructorLessonRegistrationSubmit");
  if (submit?.disabled) return;
  const courseKindInput = qs("instructorLessonCourseKind");
  const isTeam = courseKindInput?.value === "team";
  const isWaitlist = courseKindInput?.value === "waitlist";
  const memberName = String(qs("instructorLessonMemberName")?.value || "").replace(/\s+/g, " ").trim();
  const memberPhone = normalizePhone(qs("instructorLessonMemberPhone")?.value || "");
  const lessonDate = String(qs("instructorLessonDate")?.value || "").trim();
  const paymentMethod = isWaitlist ? "none" : String(qs("instructorLessonPaymentMethod")?.value || "").trim();
  const paymentConfirmed = !isWaitlist && Boolean(qs("instructorLessonPaymentConfirmed")?.checked);
  const seatConfirmed = !isWaitlist && Boolean(qs("instructorLessonSeatConfirmed")?.checked);
  const waitlistKey = JSON.stringify([memberPhone, lessonDate]);
  if (isWaitlist && submit?.instructorWaitlistBlockedKeys?.has(waitlistKey)) {
    setInstructorLessonRegistrationStatus("이미 요청한 수강대기입니다. 중복 등록하지 말고 새로고침해 등록 내역을 확인하세요.", "warn");
    return;
  }
  const teamParams = {};
  if (!form.reportValidity()) return;
  if (!/^010\d{8}$/.test(memberPhone)) {
    setInstructorLessonRegistrationStatus("010 휴대폰번호 11자리를 확인하세요.", "danger");
    qs("instructorLessonMemberPhone")?.focus();
    return;
  }

  if (isTeam) {
    const lessonTime = String(qs("instructorLessonTime")?.value || "").trim();
    const lessonTopic = String(qs("instructorLessonTopic")?.value || "").trim();
    const amountText = String(qs("instructorLessonPaymentAmount")?.value || "").trim();
    const paymentAmount = Number(amountText);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(lessonTime)) {
      setInstructorLessonRegistrationStatus("팀레슨 수업 시간을 HH:mm 형식으로 확인하세요.", "danger");
      qs("instructorLessonTime")?.focus();
      return;
    }
    if (!lessonTopic || lessonTopic.length > 100) {
      setInstructorLessonRegistrationStatus("팀레슨 수업 주제를 1~100자로 입력하세요.", "danger");
      qs("instructorLessonTopic")?.focus();
      return;
    }
    if (!/^\d+$/.test(amountText) || !Number.isSafeInteger(paymentAmount) || paymentAmount <= 0 || paymentAmount > 10_000_000) {
      setInstructorLessonRegistrationStatus("결제금액은 1~10,000,000원 사이의 정수로 입력하세요.", "danger");
      qs("instructorLessonPaymentAmount")?.focus();
      return;
    }
    Object.assign(teamParams, { courseKind: "team", lessonTime, lessonTopic, paymentAmount });
  }

  if (submit) submit.disabled = true;
  if (courseKindInput) courseKindInput.disabled = true;
  let waitlistAttempted = false;
  setInstructorLessonRegistrationStatus(isWaitlist ? "수강대기를 저장하고 있습니다." : isTeam ? "팀레슨 접수를 저장하고 있습니다." : "등록 작업을 만들고 있습니다.");
  try {
    const runtime = await initFirebase();
    const callable = runtime.httpsCallable(runtime.functionsClient, "operatorCreateInstructorLessonRegistration");
    if (isWaitlist) {
      // Retain an attempted key even if the transport loses its response. Paid conversion is a separate action.
      if (submit) (submit.instructorWaitlistBlockedKeys ||= new Set()).add(waitlistKey);
      waitlistAttempted = true;
    }
    const result = await callable({ memberName, memberPhone, lessonDate, paymentMethod, paymentConfirmed, seatConfirmed, ...teamParams, ...(isWaitlist ? { courseKind: "waitlist" } : {}) });
    const duplicate = Boolean(result?.data?.duplicate);
    const teamIntakeConfirmed = result?.data?.intakeOnly === true;
    const waitlistConfirmed = result?.data?.waitlistOnly === true && result?.data?.status === "waitlisted";
    if (isWaitlist) instructorLessonRegistrationFilter = "waitlisted";
    if (isTeam) instructorLessonRegistrationFilter = "review";
    setInstructorLessonRegistrationStatus(
      isWaitlist
        ? waitlistConfirmed
          ? duplicate ? "기존 수강대기를 확인했습니다." : "수강대기를 등록했습니다."
          : "수강대기 접수 상태 확인필요 · 중복 등록하지 말고 등록 내역을 확인하세요."
        : isTeam
        ? teamIntakeConfirmed
          ? `${duplicate ? "기존 팀레슨 접수 확인 · " : ""}팀레슨 접수 완료 · 수강권/가입서/안내 확인 대기`
          : "팀레슨 접수 상태 확인필요 · 중복 등록하지 말고 등록 내역을 확인하세요."
        : duplicate ? "같은 강사·수강일의 기존 등록 건을 열었습니다." : "등록했습니다. StudioMate 자동 처리를 시작합니다.",
      isWaitlist ? waitlistConfirmed ? "good" : "warn" : isTeam ? "warn" : "good",
    );
    if (!duplicate && (!isWaitlist || waitlistConfirmed)) {
      qs("instructorLessonMemberName").value = "";
      qs("instructorLessonMemberPhone").value = "";
      qs("instructorLessonPaymentConfirmed").checked = false;
      qs("instructorLessonSeatConfirmed").checked = false;
    }
    try {
      state.instructorLessonRegistrationDashboard = await loadInstructorLessonRegistrationDashboard(runtime);
      setReadState("instructorLessonRegistrations", "success", {
        count: Array.isArray(state.instructorLessonRegistrationDashboard?.items)
          ? state.instructorLessonRegistrationDashboard.items.length
          : 0,
      });
      renderInstructorLessonRegistrationDashboard();
    } catch (refreshError) {
      setReadState("instructorLessonRegistrations", isPermissionDenied(refreshError) ? "permission-denied" : "unavailable", {
        message: refreshError?.message || String(refreshError),
      });
      renderInstructorLessonRegistrationDashboard(null);
      setInstructorLessonRegistrationStatus(isWaitlist
        ? `${waitlistConfirmed ? "수강대기 등록 확인" : "수강대기 접수 상태 확인필요"} · 목록 새로고침에 실패했습니다. 중복 등록하지 말고 연결 상태를 확인하세요.`
        : isTeam
        ? `${teamIntakeConfirmed ? "팀레슨 접수 완료 · 수강권/가입서/안내 확인 대기" : "팀레슨 접수 상태 확인필요"} · 목록 새로고침에 실패했습니다. 중복 등록하지 말고 연결 상태를 확인하세요.`
        : "등록은 완료됐지만 목록 새로고침에 실패했습니다. 중복 등록하지 말고 연결 상태를 확인하세요.", "warn");
    }
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("강사레슨 등록 권한을 확인해 주세요.");
    setInstructorLessonRegistrationStatus(isWaitlist && waitlistAttempted
      ? "수강대기 요청 결과를 확인하지 못했습니다. 중복 등록하지 말고 새로고침해 접수 상태를 확인하세요."
      : error?.message || "강사레슨 등록에 실패했습니다.", isWaitlist && waitlistAttempted ? "warn" : "danger");
  } finally {
    if (submit) submit.disabled = false;
    if (courseKindInput) courseKindInput.disabled = false;
  }
}

function handleInstructorLessonRegistrationFilter(event) {
  const button = event.target.closest?.("[data-instructor-registration-filter]");
  if (!button) return;
  instructorLessonRegistrationFilter = button.dataset.instructorRegistrationFilter || "active";
  renderInstructorLessonRegistrationDashboard();
}

async function handleInstructorLessonConfirmation(event) {
  const button = event.target.closest?.("[data-confirm-instructor-lesson]");
  if (!button || button.disabled) return;
  const registrationId = String(button.dataset.confirmInstructorLesson || "").trim();
  if (!registrationId) return;
  const registration = state.instructorLessonRegistrationDashboard?.items?.find((item) => item.registrationId === registrationId);
  if (!registration || registration.courseKind === "team" || registration.intakeOnly === true
    || registration.courseKind === "waitlist" || registration.waitlistOnly === true || registration.status === "waitlisted"
    || INSTRUCTOR_LESSON_CANCELLATION_STATUSES.has(String(registration.status || ""))) return;
  button.disabled = true;
  setInstructorLessonRegistrationStatus("수강권 발급 증거와 캘린더 설정을 확인하고 있습니다.");
  try {
    const runtime = await initFirebase();
    const callable = runtime.httpsCallable(runtime.functionsClient, "confirmInstructorLessonBookingAndQueueAlimtalk");
    const result = await callable({ registrationId });
    const duplicate = Boolean(result?.data?.duplicate);
    const requeued = Boolean(result?.data?.requeued);
    setInstructorLessonRegistrationStatus(
      requeued
        ? "수강권 발급 상태를 다시 확인해 예약확정 안내를 재등록했습니다."
        : duplicate
          ? "기존 예약확정 안내 이력을 확인했습니다."
          : "수강권 발급을 확인했습니다. 예약확정 안내 발송을 대기열에 등록했습니다.",
      "good",
    );
    state.instructorLessonRegistrationDashboard = await loadInstructorLessonRegistrationDashboard(runtime);
    renderInstructorLessonRegistrationDashboard();
  } catch (error) {
    if (isPermissionDenied(error)) showLoginGate("강사레슨 안내 재처리 권한을 확인해 주세요.");
    setInstructorLessonRegistrationStatus(error?.message || "예약확정 안내 재처리에 실패했습니다.", "danger");
  } finally {
    button.disabled = false;
  }
}

function renderFallback(error, options = {}) {
  const reason = isPermissionDenied(error)
    ? options.requireLogin
      ? "로그인 권한 필요"
      : "데이터 권한 확인 필요"
    : "데이터 읽기 실패";
  setConnection(reason, error?.message || "정적 화면으로 표시합니다.");
  renderLane({ status: "active" });
  renderAutomation([]);
  renderImports([]);
  renderQualityIssues([]);
  renderMembers([]);
  state.alimtalkCandidates = [];
  state.alimtalkSends = [];
  state.onsiteWelcomeRequests = [];
  state.memberSignupContracts = [];
  state.pricingInquiryAlimtalkRequests = [];
  state.recommendedMealProgramRequests = [];
  state.recommendedMealReview = null;
  state.refundCases = [];
  state.parkingVehicles = [];
  state.parkingJobs = [];
  state.parkingConfig = null;
  state.staffItems = [];
  state.staffHrCards = [];
  state.staffEvaluationSubmissions = [];
  state.instagramDashboard = null;
  state.videoWatchDashboard = null;
  state.instructorLessonRegistrationDashboard = null;
  state.memberRegistrationDashboard = null;
  renderPricingInquiryRecentList();
  renderRecommendedMealRecentList();
  renderRecommendedMealQueue();
  renderRecommendedMealReview(null);
  renderRefundCases();
  renderMessages([], []);
  renderStaffHr();
  renderLessons([], [], []);
  renderRenewalPipeline();
  renderHomeDecisions({ readFailed: true });
  renderParkingDashboard();
  renderInstagramContentDashboard(null);
  renderVideoWatchDashboard(null);
  renderInstructorLessonRegistrationDashboard(null);
  renderMemberRegistrationDashboard(null);
  renderMemberDetail(null);
  renderPrivate([], [], [], []);
  renderBusinessFallback(error);
  document.querySelectorAll(".metric-value").forEach((element) => {
    element.textContent = "-";
  });
  document.querySelectorAll(".empty-state").forEach((element) => {
    if (!element.textContent.includes("로그인")) {
      element.classList.add("error-state");
    }
  });
  if (options.requireLogin) showLoginGate();
}

async function refresh() {
  let navigationAccess = null;
  let navigationError = null;
  let navigationPublished = false;
  const publishNavigation = async () => {
    navigationPublished = true;
    await finishCoreNavigation(state.firebaseRuntime, navigationAccess);
  };
  const refreshButton = qs("refreshButton");
  if (refreshButton) {
    refreshButton.disabled = true;
    refreshButton.setAttribute("aria-busy", "true");
    refreshButton.setAttribute("title", "새로고침 중");
  }
  delete document.body.dataset.sourceHealth;
  setConnection("연결 중", "데이터 읽기 확인 중");

  try {
    const runtime = await initFirebase();
    state.readWarnings = [];
    state.readStates = {};
    const user = await waitForAuth(runtime);
    if (!user) {
      const error = new Error("운영자 로그인이 필요합니다.");
      error.code = "permission-denied";
      throw error;
    }
    hideLoginGate();
    const access = await prepareCoreAccess(runtime, user);
    navigationAccess = access;
    if (!access) {
      showLoginGate(qs("coreLoginError")?.textContent || "");
      return;
    }
    if (access.role === "instructor" && await renderInstructorCore(runtime, access, { onReady: publishNavigation })) return;
    const cleaning = document.querySelector("[data-cleaning-checklist]");
    if (cleaning) {
      const { mountCleaningChecklist } = await import("./cleaning-checklist.js");
      if (runtime.authClient.currentUser?.uid !== user.uid) return;
      mountCleaningChecklist(cleaning, runtime, access);
      await publishNavigation();
      return;
    }
    const referralHost = document.querySelector("[data-studiomate-referral-intake]");
    if (referralHost) {
      const { mountStudioMateReferralIntake } = await import("./studiomate-referral-intake.js");
      await mountStudioMateReferralIntake(runtime, referralHost);
    }
    const climateRoot = document.querySelector("[data-climate-dashboard]");
    if (climateRoot) {
      const { mountClimate } = await import("./climate.js");
      await mountClimate(climateRoot, () => runtime);
      setConnection("연결됨", "에어컨 상태 조회");
      return;
    }
    if (!document.querySelector("[data-firestore-dashboard]")) return;
    if (document.querySelector("[data-auth-only-dashboard]")) {
      const sequenceStudio = document.querySelector("[data-sequence-studio]");
      if (sequenceStudio) {
        const { createSequenceStore } = await import("./sequence-store.js");
        if (window.archiveSequenceStore?.uid !== user.uid) sequenceStudio.removeAttribute("src");
        window.archiveSequenceStore = createSequenceStore(runtime, user, access);
        if (!state.sequenceAuthUnsubscribe) {
          state.sequenceAuthUnsubscribe = runtime.auth.onAuthStateChanged(runtime.authClient, (currentUser) => {
            if (currentUser?.uid === window.archiveSequenceStore?.uid) return;
            sequenceStudio.removeAttribute("src");
            sequenceStudio.hidden = true;
            delete window.archiveSequenceStore;
            showLoginGate("시퀀스 노트를 열려면 운영자 로그인이 필요합니다.");
          });
          window.addEventListener("pagehide", () => state.sequenceAuthUnsubscribe?.(), { once: true });
        }
        sequenceStudio.dataset.authReady = "true";
        if (!sequenceStudio.hasAttribute("src")) sequenceStudio.src = sequenceStudio.dataset.src;
        sequenceStudio.hidden = false;
      }
      setConnection("연결됨", "운영 도구 준비 완료");
      return;
    }
    // Fresh access and page setup are complete; data readiness is shown inside the destination.
    await publishNavigation();
    const { db, doc, getDoc } = runtime;
    const operationalReads = operationalReadPlan(document);
    const shouldLoadBusiness = Boolean(qs("businessMonthSelect"));
    const shouldLoadTicketLiability = Boolean(qs("ticketLiabilityTableBody"));
    const shouldLoadHome = Boolean(qs("homeDecisionList"));
    const shouldLoadRecommendedMeals = Boolean(qs("recommendedMealQueue"));
    const shouldLoadRefunds = Boolean(qs("refundCaseList"));
    const shouldLoadMembers = Boolean(qs("membersTable"));
    const shouldLoadMessages = Boolean(qs("messagesCandidateList"));
    const shouldLoadParking = Boolean(qs("parkingRegistrationForm"));
    const shouldLoadMemberDetail = Boolean(qs("memberDetailName"));
    const shouldLoadPrivate = Boolean(qs("privateProgressList"));
    const shouldLoadLessons = Boolean(qs("lessonsTodayList"));
    const shouldLoadStaffDashboard = Boolean(qs("staffHrList"));
    const shouldLoadInstagram = Boolean(qs("instagramApprovalList"));
    const shouldLoadVideoWatch = Boolean(qs("videoWatchBuyerList"));
    const shouldLoadInstructorLessons = Boolean(qs("instructorLessonRegistrationList"));
    const shouldLoadMemberRegistration = Boolean(qs("memberRegistrationList"));
    const shouldLoadBusinessSnapshot = shouldLoadBusiness || shouldLoadStaffDashboard;
    const [
      laneSnapshot,
      automationItems,
      sourceImports,
      qualityIssues,
      dashboardSnapshot,
      members,
      memberProfiles,
      renewalCases,
      alimtalkCandidates,
      alimtalkSends,
      onsiteWelcomeRequests,
      memberSignupContracts,
      pricingInquiryAlimtalkRequests,
      recommendedMealProgramRequests,
      memberDetail,
      businessMembers,
      ticketLiabilityReports,
      privateSessions,
      privateRequests,
      privateRecords,
      privateLedgerEntries,
      lessonOccurrences,
      bookings,
      deletedClassLogs,
      deletedLessons,
      staffItems,
      staffHrCards,
      staffEvaluationSubmissions,
    ] = await Promise.all([
      operationalReads.lane
        ? safeRead("workLanes", () => getDoc(doc(db, "workLanes", WORK_LANE_ID)), null) : Promise.resolve(null),
      operationalReads.automation
        ? safeRead("automationStatus", () => getRecentCollection(db, runtime, "automationStatus"), []) : Promise.resolve([]),
      operationalReads.imports
        ? safeRead("sourceImports", () => getCollectionBy(db, runtime, "sourceImports", "updatedAt", 50), []) : Promise.resolve([]),
      operationalReads.quality
        ? safeRead("dataQualityIssues", () => getCollectionBy(db, runtime, "dataQualityIssues", "updatedAt", 100), []) : Promise.resolve([]),
      shouldLoadBusinessSnapshot
        ? safeRead("dashboardSnapshots/current", () => getDoc(doc(db, "dashboardSnapshots", "current")), null)
        : Promise.resolve(null),
      shouldLoadMembers
        ? safeRead("member360Cards", () => getCollectionBy(db, runtime, "member360Cards", "totalRevenue", 2000), [])
        : Promise.resolve([]),
      shouldLoadMembers
        ? safeRead("memberProfiles", () => getCollectionBy(db, runtime, "memberProfiles", "updatedAt", 2000), [])
        : Promise.resolve([]),
      shouldLoadHome
        ? safeRead("renewalCases", () => getOptionalCollectionBy(db, runtime, "renewalCases", "updatedAt", 1000), [])
        : Promise.resolve([]),
      shouldLoadMessages || shouldLoadHome || shouldLoadPrivate
        ? safeRead(
            "alimtalkCandidates",
            () => getRecentCollectionBy(db, runtime, "alimtalkCandidates", "updatedAt", shouldLoadPrivate ? 500 : 12),
            [],
          )
        : Promise.resolve([]),
      shouldLoadMessages || shouldLoadHome || shouldLoadPrivate
        ? safeRead(
            "alimtalkSends",
            () => getRecentCollectionBy(db, runtime, "alimtalkSends", "updatedAt", shouldLoadPrivate ? 500 : 12),
            [],
          )
        : Promise.resolve([]),
      shouldLoadMessages || shouldLoadHome
        ? safeRead(
            "onsiteWelcomeRequests",
            () => getOptionalCollectionBy(db, runtime, "onsiteWelcomeRequests", "updatedAt", 20),
            [],
          )
        : Promise.resolve([]),
      shouldLoadMessages || shouldLoadHome
        ? safeRead(
            "memberSignupContracts",
            () => getOptionalCollectionBy(db, runtime, "memberSignupContracts", "updatedAt", 20),
            [],
          )
        : Promise.resolve([]),
      shouldLoadMessages || shouldLoadHome
        ? safeRead(
            "pricingInquiryAlimtalkRequests",
            () => getOptionalCollectionBy(db, runtime, "pricingInquiryAlimtalkRequests", "updatedAt", 20),
            [],
          )
        : Promise.resolve([]),
      shouldLoadHome || shouldLoadRecommendedMeals
        ? safeRead(
            "recommendedMealProgramRequests",
            () => getOptionalCollectionBy(db, runtime, "recommendedMealProgramRequests", "updatedAt", shouldLoadRecommendedMeals ? 100 : 20),
            [],
          )
        : Promise.resolve([]),
      shouldLoadMemberDetail ? safeRead("memberDetail", () => loadMemberDetail(runtime, memberDetailId()), null) : Promise.resolve(null),
      shouldLoadBusiness
        ? safeRead("businessMembers", () => getRecentCollectionBy(db, runtime, "member360Cards", "totalRevenue", 8), [])
        : Promise.resolve([]),
      shouldLoadTicketLiability
        ? safeRead("ticketLiabilityReports", () => getStudioCollectionBy(db, runtime, "ticketLiabilityReports", "asOfDate", 24), [])
        : Promise.resolve([]),
      shouldLoadPrivate
        ? safeRead(
            "privateLessonSessions",
            () => getCurrentPrivateLessonSessions(db, runtime, 500),
            [],
          )
        : Promise.resolve([]),
      shouldLoadPrivate
        ? safeRead(
            "privateLessonChartRequests",
            () => getRecentCollectionBy(db, runtime, "privateLessonChartRequests", "createdAt", 100),
            [],
          )
        : Promise.resolve([]),
      shouldLoadPrivate
        ? safeRead(
            "privateLessonChartRecords",
            () => getRecentCollectionBy(db, runtime, "privateLessonChartRecords", "createdAt", 100),
            [],
          )
        : Promise.resolve([]),
      shouldLoadPrivate
        ? safeRead("privateSessionLedger", () => getRecentCollectionBy(db, runtime, "privateSessionLedger", "updatedAt", 8), [])
        : Promise.resolve([]),
      shouldLoadLessons
        ? safeRead("lessonOccurrences", () => getOptionalCollectionBy(db, runtime, "lessonOccurrences", "startsAt", 1000), [])
        : Promise.resolve([]),
      shouldLoadLessons ? safeRead("bookings", () => getBookingsForLessonWindow(db, runtime), []) : Promise.resolve([]),
      shouldLoadLessons
        ? safeRead("deletedClassLogs", () => getOptionalCollectionBy(db, runtime, "deletedClassLogs", "updatedAt", 100), [])
        : Promise.resolve([]),
      shouldLoadLessons
        ? safeRead("deletedLessons", () => getOptionalCollectionBy(db, runtime, "deletedLessons", "updatedAt", 100), [])
        : Promise.resolve([]),
      shouldLoadStaffDashboard ? safeRead("staffs", () => getCollectionBy(db, runtime, "staffs", "updatedAt", 200), []) : Promise.resolve([]),
      shouldLoadStaffDashboard
        ? safeRead("staffHrCards", () => getOptionalCollectionBy(db, runtime, "staffHrCards", "updatedAt", 200), [])
        : Promise.resolve([]),
      shouldLoadStaffDashboard
        ? safeRead("staffEvaluationSubmissions", () => getOptionalCollectionBy(db, runtime, "staffEvaluationSubmissions", "submittedAt", 100), [])
        : Promise.resolve([]),
    ]);

    const renewalCaseItems = studioItems(renewalCases);
    state.readTruncated.renewalCases = renewalCaseItems.length >= 1000;
    const renewalMemberIds = renewalCaseItems
      .filter((item) => item.active !== false && !["resolved", "excluded"].includes(item.workflowStatus))
      .filter((item) => isRenewalManagedTicket({ name: item.ticketName || "" }))
      .map((item) => item.memberId);
    const renewalMembers =
      shouldLoadHome && renewalMemberIds.length
        ? await safeRead(
            "renewalMemberProfiles",
            () => getCollectionDocumentsByIds(db, runtime, "memberProfiles", renewalMemberIds, 1000),
            [],
          )
        : await safeRead("renewalMemberProfiles", async () => [], []);

    if (shouldLoadHome || shouldLoadMessages) {
      state.communicationActions = Object.fromEntries(await Promise.all(
        Object.keys(COMMUNICATION_ACTION_FIELDS).map(async (name) => [name,
          await safeRead(`actions:${name}`, () => getCommunicationActions(db, runtime, name), []),
        ]),
      ));
    }

    state.lane = laneSnapshot?.exists?.() ? laneSnapshot.data() : { status: "active" };
    state.automationItems = automationItems;
    state.sourceImports = studioItems(sourceImports);
    state.qualityIssues = studioItems(qualityIssues);
    if (shouldLoadMembers) {
      state.memberCards = studioItems(members);
      state.memberProfiles = studioItems(memberProfiles);
      state.members = mergeMemberCardsWithProfiles(state.memberCards, state.memberProfiles);
      state.memberDirectoryLoadStatus = "success";
    }
    state.renewalCases = renewalCaseItems;
    state.renewalMembers = studioItems(renewalMembers);
    state.alimtalkCandidates = alimtalkCandidates;
    state.alimtalkSends = alimtalkSends;
    state.onsiteWelcomeRequests = studioItems(onsiteWelcomeRequests);
    state.memberSignupContracts = studioItems(memberSignupContracts);
    state.pricingInquiryAlimtalkRequests = studioItems(pricingInquiryAlimtalkRequests);
    state.recommendedMealProgramRequests = studioItems(recommendedMealProgramRequests);
    state.memberDetail = memberDetail;
    state.businessMembers = businessMembers;
    state.ticketLiabilityReports = studioItems(ticketLiabilityReports);
    state.privateSessions = privateSessions;
    state.privateRequests = privateRequests;
    state.privateRecords = privateRecords;
    state.privateLedgerEntries = privateLedgerEntries;
    state.lessonOccurrences = lessonOccurrences;
    state.bookings = bookings;
    state.reservations = bookings;
    state.deletedClassLogs = deletedClassLogs;
    state.deletedLessons = deletedLessons;
    state.staffItems = studioItems(staffItems);
    state.staffHrCards = studioItems(staffHrCards);
    state.staffEvaluationSubmissions = studioItems(staffEvaluationSubmissions);
    state.businessSnapshot = dashboardSnapshot?.exists?.() ? normalizeBusinessSnapshot(dashboardSnapshot.data()) : null;
    state.refundCases = shouldLoadRefunds
      ? studioItems(
          await safeRead(
            "refundCases",
            () => getStudioCollectionBy(db, runtime, "refundCases", "updatedAt", 50),
            [],
          ),
        )
      : [];
    if (shouldLoadParking) await loadParkingDashboard(runtime);
    if (shouldLoadInstagram) {
      state.instagramDashboard = await safeRead(
        "socialContent",
        () => loadInstagramContentDashboard(runtime, true),
        null,
      );
    }
    if (shouldLoadVideoWatch) {
      state.videoWatchDashboard = await safeRead(
        "videoWatchDashboard",
        () => loadVideoWatchDashboard(runtime),
        null,
      );
    }
    if (shouldLoadInstructorLessons) {
      state.instructorLessonRegistrationDashboard = await safeRead(
        "instructorLessonRegistrations",
        () => loadInstructorLessonRegistrationDashboard(runtime),
        null,
      );
      if (!readUnavailable("instructorLessonRegistrations")) {
        const registrations = Array.isArray(state.instructorLessonRegistrationDashboard?.items)
          ? state.instructorLessonRegistrationDashboard.items
          : [];
        setReadState("instructorLessonRegistrations", registrations.length ? "success" : "empty", {
          count: registrations.length,
          sourceUpdatedAtMs: latestReadSourceMs(registrations),
        });
      }
    }
    if (shouldLoadMemberRegistration) {
      state.memberRegistrationDashboard = await safeRead(
        "memberRegistrationDashboard",
        () => loadMemberRegistrationDashboard(runtime),
        null,
      );
    }
    renderLane(state.lane);
    renderAutomation(automationItems);
    renderImports(state.sourceImports);
    renderQualityIssues(state.qualityIssues);
    renderMembers(state.members);
    renderMessages(alimtalkCandidates, alimtalkSends);
    renderStaffHr();
    renderRenewalPipeline();
    renderHomeDecisions();
    renderParkingDashboard();
    renderInstagramContentDashboard(state.instagramDashboard);
    renderVideoWatchDashboard(state.videoWatchDashboard);
    renderInstructorLessonRegistrationDashboard(state.instructorLessonRegistrationDashboard);
    renderMemberRegistrationDashboard(state.memberRegistrationDashboard);
    renderPricingInquiryRecentList();
    renderRecommendedMealRecentList();
    renderRecommendedMealQueue();
    renderRefundCases();
    renderMemberDetail(memberDetail);
    renderPrivate(
      privateRequests,
      privateRecords,
      privateLedgerEntries,
      alimtalkCandidates,
      alimtalkSends,
      privateSessions,
    );
    renderLessons(lessonOccurrences, bookings, [...deletedClassLogs, ...deletedLessons]);
    if (shouldLoadBusiness) {
      if (state.businessSnapshot) renderBusiness(state.businessSnapshot);
      else renderBusinessFallback(new Error("월별 요약 데이터가 없습니다."));
      renderBusinessMemberInsights(businessMembers);
      renderTicketLiabilityReports(state.ticketLiabilityReports);
    }
    if (qs("instructorEvaluationQuizForm")) await loadInstructorEvaluationQuiz();
    renderReadHealth();
  } catch (error) {
    navigationError = error?.code === "core/access-unavailable" ? error.code : null;
    renderFallback(error, { requireLogin: !state.firebaseRuntime?.authClient?.currentUser });
  } finally {
    if (refreshButton) {
      refreshButton.disabled = false;
      refreshButton.removeAttribute("aria-busy");
      refreshButton.setAttribute("title", "새로고침");
    }
    if (!navigationPublished) await finishCoreNavigation(state.firebaseRuntime, navigationAccess, navigationError);
  }
}

enhanceNav();
initCoreNavigationDocument();
activateNav();
enhanceRuleSections();
revealHashTarget();
window.addEventListener("hashchange", revealHashTarget);
qs("refreshButton")?.addEventListener("click", refresh);
qs("homeDeskFilters")?.addEventListener("click", event => {
  const button = event.target.closest("[data-home-work-filter]");
  if (button) setHomeWorkFilter(button.dataset.homeWorkFilter);
});
if (qs("homeDeskDate")) document.addEventListener("visibilitychange", () => {
  if (!document.hidden) homeDeskDate();
});
qs("pricingInquiryForm")?.addEventListener("submit", handlePricingInquiryAlimtalkSubmit);
qs("pricingInquiryHistoryToggle")?.addEventListener("click", togglePricingInquiryHistory);
qs("recommendedMealProgramForm")?.addEventListener("submit", handleRecommendedMealProgramSubmit);
qs("recommendedMealHistoryToggle")?.addEventListener("click", toggleRecommendedMealHistory);
qs("recommendedMealQueue")?.addEventListener("click", handleMealQueueClick);
qs("refundLookupForm")?.addEventListener("submit", handleRefundLookup);
qs("refundMemberCandidates")?.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-refund-member-id]");
  if (!button) return;
  const memberId = String(button.dataset.refundMemberId || "").trim();
  if (memberId) loadRefundMember(memberId);
});
qs("refundCalculationForm")?.addEventListener("submit", handleRefundPreview);
qs("refundTicketList")?.addEventListener("change", (event) => {
  const input = event.target.closest?.('input[name="refundTicket"]');
  if (input) selectRefundTicket(input.value);
});
qs("refundCalculationForm")?.addEventListener("input", (event) => {
  if (event.target?.id === "refundPaidAmount") syncRefundPaymentOverride();
  if (refundFlow.preview) {
    resetRefundPreview();
    setRefundStep(2);
    setRefundStatus("refundCalculationStatus", "입력값이 변경되었습니다. 환불금액을 다시 계산하세요.", "warn");
  }
});
qs("refundTicketKind")?.addEventListener("change", updateRefundKindFields);
qs("refundCopyButton")?.addEventListener("click", handleRefundCopy);
qs("refundConfirmCheck")?.addEventListener("change", (event) => {
  const preview = refundFlow.preview;
  const locked = !event.target.checked || !preview;
  if (qs("refundSendButton")) qs("refundSendButton").disabled = locked || preview.requested.has("agreement");
  if (qs("refundSmsButton")) qs("refundSmsButton").disabled = locked || preview.requested.has("sms");
});
qs("refundSendButton")?.addEventListener("click", handleRefundSend);
qs("refundSmsButton")?.addEventListener("click", handleRefundSmsSend);
qs("mealFilterBar")?.addEventListener("click", handleMealFilterClick);
qs("mealGenerateButton")?.addEventListener("click", handleMealGenerate);
qs("mealDraftForm")?.addEventListener("submit", handleMealDraftSubmit);
qs("mealSendButton")?.addEventListener("click", handleMealApproveAndSend);
initMealReviewGuards();
qs("parkingRegistrationForm")?.addEventListener("submit", handleParkingVehicleSubmit);
qs("parkingOwnerType")?.addEventListener("change", syncParkingVisitorFields);
qs("parkingAutoApplyButton")?.addEventListener("click", handleParkingAutoApplyClick);
qs("parkingVehicleList")?.addEventListener("click", handleParkingVehicleListClick);
qs("renewalPipelineList")?.addEventListener("click", handleRenewalActionClick);
qs("renewalViewTabs")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-renewal-view]");
  if (!button) return;
  renewalView = button.dataset.renewalView;
  renewalVisibleLimit = 20;
  renderRenewalPipeline();
});
qs("privateScopeTabs")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-private-scope]");
  if (!button) return;
  privateScope = button.dataset.privateScope;
  renderPrivate(state.privateRequests, state.privateRecords, state.privateLedgerEntries, state.alimtalkCandidates, state.alimtalkSends, state.privateSessions);
});
qs("commandPaletteOpen")?.addEventListener("click", openCommandPalette);
qs("commandPaletteInput")?.addEventListener("input", handleCommandPaletteInput);
qs("commandPalette")?.addEventListener("click", (event) => {
  if (event.target === qs("commandPalette")) closeCommandPalette();
  if (event.target.closest?.(".command-palette-results a")) closeCommandPalette();
});
qs("instructorEvaluationQuizForm")?.addEventListener("submit", handleInstructorEvaluationQuizSubmit);
qs("instagramDraftForm")?.addEventListener("submit", handleInstagramDraftSubmit);
qs("instagramPreviewButton")?.addEventListener("click", openInstagramPreview);
qs("instagramPreviewClose")?.addEventListener("click", closeInstagramPreview);
qs("instagramPreviewDialog")?.addEventListener("click", (event) => {
  if (event.target === qs("instagramPreviewDialog")) closeInstagramPreview();
});
qs("instagramApprovalList")?.addEventListener("click", handleInstagramListAction);
qs("instagramScheduleList")?.addEventListener("click", handleInstagramListAction);
qs("instagramHistoryList")?.addEventListener("click", handleInstagramListAction);
qs("videoWatchRange")?.addEventListener("click", handleVideoWatchRangeClick);
qs("videoWatchContentType")?.addEventListener("click", handleVideoWatchContentTypeClick);
qs("videoWatchBuyerList")?.addEventListener("click", handleVideoWatchMemberClick);
qs("instructorLessonRegistrationForm")?.addEventListener("submit", handleInstructorLessonRegistrationSubmit);
qs("instructorLessonCourseKind")?.addEventListener("change", handleInstructorLessonCourseKindChange);
if (qs("instructorLessonCourseKind")) handleInstructorLessonCourseKindChange();
qs("instructorLessonRegistrationFilters")?.addEventListener("click", handleInstructorLessonRegistrationFilter);
qs("instructorLessonRegistrationList")?.addEventListener("click", handleInstructorLessonConfirmation);
qs("instructorLessonScheduleDetail")?.addEventListener("click", handleInstructorLessonCancellationOpen);
qs("instructorLessonScheduleDetail")?.addEventListener("click", handleInstructorWaitlistPromotionOpen);
qs("instructorWaitlistPromotionForm")?.addEventListener("submit", handleInstructorWaitlistPromotionSubmit);
qs("instructorWaitlistPromotionClose")?.addEventListener("click", () => qs("instructorWaitlistPromotionDialog")?.close());
qs("instructorWaitlistPromotionDialog")?.addEventListener("close", handleInstructorWaitlistPromotionClose);
qs("instructorWaitlistPromotionDialog")?.addEventListener("cancel", (event) => {
  if (instructorWaitlistPromotionBusy) event.preventDefault();
});
qs("instructorLessonCancellationForm")?.addEventListener("submit", handleInstructorLessonCancellationSubmit);
qs("instructorLessonCancellationClose")?.addEventListener("click", closeInstructorLessonCancellation);
qs("instructorLessonCancellationDialog")?.addEventListener("close", handleInstructorLessonCancellationClose);
qs("instructorLessonCancellationDialog")?.addEventListener("cancel", (event) => {
  if (instructorLessonCancellationBusy) event.preventDefault();
});
qs("memberRegistrationFilters")?.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-member-registration-filter]");
  if (!button) return;
  memberRegistrationFilter = button.dataset.memberRegistrationFilter || "active";
  renderMemberRegistrationDashboard();
});
qs("memberRegistrationTypeFilters")?.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-member-registration-type]");
  const type = button?.dataset.memberRegistrationType;
  if (!type || (type !== "all" && !Object.hasOwn(MEMBER_REGISTRATION_TYPES, type))) return;
  memberRegistrationTypeFilter = type;
  memberRegistrationFilter = "all";
  renderMemberRegistrationDashboard();
});
qs("instructorLessonScheduleList")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-instructor-schedule-date]");
  if (!button) return;
  const restoreFocus = document.activeElement === button;
  selectedInstructorLessonDate = selectedInstructorLessonDate === button.dataset.instructorScheduleDate ? "" : button.dataset.instructorScheduleDate;
  renderInstructorLessonSchedule();
  const current = [...event.currentTarget.querySelectorAll("[data-instructor-schedule-date]")]
    .find((item) => item.dataset.instructorScheduleDate === button.dataset.instructorScheduleDate);
  if (restoreFocus) current?.focus({ preventScroll: true });
  if (selectedInstructorLessonDate) current?.scrollIntoView({ block: "nearest", inline: "nearest" });
});
qs("instagramStatusFilter")?.addEventListener("change", () =>
  renderInstagramHistoryList(
    state.instagramDashboard?.items || [],
    Boolean(state.instagramDashboard?.connection?.configured),
  ),
);
qs("businessMonthSelect")?.addEventListener("change", (event) => renderBusinessMonth(event.target.value));
qs("ticketLiabilityMonthSelect")?.addEventListener("change", (event) => renderTicketLiabilityMonth(event.target.value));
document.addEventListener("submit", (event) => {
  const form = event.target.closest?.("[data-staff-essay-score-form]");
  if (!form) return;
  handleStaffEssayScoreAdjustSubmit(event, form);
});
document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-staff-detail-key]");
  if (!button) return;
  selectedStaffKey = button.getAttribute("data-staff-detail-key") || "";
  renderStaffHr();
});
window.addEventListener("keydown", (event) => {
  const tab = event.target.closest?.('.workflow-tabs [role="tab"]');
  if (tab && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
    const current = tabs.indexOf(tab);
    const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    tabs[index].click();
    tabs[index].focus();
  }
  const palette = qs("commandPalette");
  if (event.key === "Tab" && palette && !palette.hidden) {
    const focusable = [...palette.querySelectorAll('button, input, a[href]')].filter((item) => !item.disabled);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  const isCommandSearch = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
  if (isCommandSearch) {
    event.preventDefault();
    openCommandPalette();
    return;
  }
  if (event.key === "Escape") closeCommandPalette();
});
qs("memberSearchInput")?.addEventListener("input", (event) => {
  memberSearchTerm = event.target.value.trim();
  memberPage = 1;
  renderMembers(state.members);
});
document.querySelectorAll("[data-member-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    memberFilter = button.dataset.memberFilter || "all";
    memberPage = 1;
    renderMembers(state.members);
  });
});
qs("memberPagination")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-member-page]");
  if (!button) return;
  const action = button.dataset.memberPage;
  memberPage += action === "next" ? 1 : -1;
  renderMembers(state.members);
});
document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-business-month]");
  if (!target) return;
  const month = target.getAttribute("data-business-month");
  const select = qs("businessMonthSelect");
  if (select) select.value = month;
  renderBusinessMonth(month);
});
syncParkingVisitorFields();
if (qs("refundRequestedAt") && !qs("refundRequestedAt").value) {
  qs("refundRequestedAt").value = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
}
document.addEventListener("core-password-changed", () => showLoginGate("비밀번호가 변경되었습니다. 새 비밀번호로 로그인하세요."));
document.addEventListener("core-instructor-signed-out", () => showLoginGate());
refresh();
