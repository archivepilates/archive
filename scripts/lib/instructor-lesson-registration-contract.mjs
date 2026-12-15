import { createHash } from "node:crypto";
import { sameVerifiedMember } from "./member-display-name.mjs";

export const INSTRUCTOR_LESSON_TICKET_NAME = "강사레슨 (2T)";
export const INSTRUCTOR_LESSON_TICKET_PRICE = 70_000;
export const INSTRUCTOR_LESSON_NEW_MEMBER_TEST_PHONE = "01086488585";
export const INSTRUCTOR_MEMBER_EFORMSIGN_OPERATOR_FIELD_IDS = Object.freeze({
  ticketName: "ozinput_33",
  paymentAmount: "ozinput_34",
});
export const INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID = "a5b5ea6b85ec44c8bcb4af1e980e94eb";
export const INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_URL =
  `https://www.eformsign.com/eform/document/view_service.html?form_id=${INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID}`;
export const EFORMSIGN_PROGRESS_DOCUMENTS_URL =
  "https://www.eformsign.com/eform/document/document_list.html?mode=ip";
export const EFORMSIGN_COMPLETED_DOCUMENTS_URL =
  "https://www.eformsign.com/eform/document/document_list.html?mode=ai";

export function normalizeInstructorLessonPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return /^8210\d{8}$/.test(digits) ? `0${digits.slice(2)}` : digits;
}

export function isInstructorLessonWaitlist(value) {
  return value?.waitlistOnly === true || value?.courseKind === "waitlist"
    || value?.mode === "waitlist" || value?.status === "waitlisted";
}

export function normalizeInstructorLessonName(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 40);
}

// Search must already be unique by full phone in both the screen and the native result.
export function matchesReturningInstructor(job, lookup, detailId) {
  const selected = lookup.matches[0];
  const actualName = normalizeInstructorLessonName(selected?.name);
  if (lookup.matches.length !== 1 || !actualName || actualName !== lookup.apiMemberName ||
      lookup.apiMemberId !== detailId || (job.studiomateMemberId && job.studiomateMemberId !== detailId)) return false;
  if (actualName === normalizeInstructorLessonName(job.memberName)) return true;
  const owner = lookup.verifiedOwner;
  return job.studioId === "5330" && owner?.status === "verified" && owner.reason === "exact_phone_match" &&
    owner.matchCount === 1 && owner.member?.inactive === false && owner.member.memberId === detailId &&
    owner.member.name === actualName && owner.member.phone === normalizeInstructorLessonPhone(selected.phone) &&
    sameVerifiedMember({
    memberId: job.studiomateMemberId, name: job.memberName, phone: normalizeInstructorLessonPhone(job.memberPhone),
  }, { memberId: detailId, name: actualName, phone: normalizeInstructorLessonPhone(selected.phone) }, lookup.apiPhoneMatchCount);
}

export function instructorLessonRegistrationId(studioId, phone, lessonDate) {
  return `ilr_${createHash("sha256")
    .update(`${String(studioId || "").trim()}|${normalizeInstructorLessonPhone(phone)}|${String(lessonDate || "").trim()}`)
    .digest("hex")
    .slice(0, 24)}`;
}

export function exactMemberCandidates(candidates, { phone }) {
  const normalizedPhone = normalizeInstructorLessonPhone(phone);
  return (Array.isArray(candidates) ? candidates : []).filter((candidate) => {
    const candidatePhone = normalizeInstructorLessonPhone(candidate.phone || candidate.text);
    return candidatePhone === normalizedPhone;
  });
}

export function paymentMethodLabel(value) {
  return {
    card: "카드",
    cash: "현금",
    wiretransfer: "계좌이체",
  }[String(value || "")] || "";
}

export function assertInstructorWebsitePaymentForm(fields, paidAmount) {
  if (!Number.isSafeInteger(paidAmount) || paidAmount <= 0) {
    throw new Error("홈페이지 결제금액 확인 필요: 발급 중단");
  }
  const allocation = [
    [["판매가"], paidAmount],
    [["결제금액", "결제 금액"], paidAmount],
    [["카드"], paidAmount],
    [["현금"], 0],
    [["계좌이체"], 0],
    [["포인트", "포인트 사용"], 0],
    [["미수금"], 0],
    [["할인금액", "할인 금액"], 0],
  ];
  for (const [labels, amount] of allocation) {
    const matches = fields.filter(field => labels.includes(field.label));
    const value = String(matches[0]?.value ?? "").trim();
    if (matches.length !== 1 || matches[0].inputCount !== 1 || matches[0].visible !== true
      || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value) || Number(value.replaceAll(",", "")) !== amount) {
      throw new Error(`홈페이지 결제와 StudioMate ${labels[0]} 불일치: 발급 중단`);
    }
  }
}

export function isInstructorMemberGrade(value) {
  return /(^|\s)강사회원($|\s)|강사\s*회원/i.test(String(value || ""));
}

export function isInstructorLessonNewMemberTestRecipient(job) {
  return normalizeInstructorLessonName(job?.memberName) === "김기효"
    && normalizeInstructorLessonPhone(job?.memberPhone) === INSTRUCTOR_LESSON_NEW_MEMBER_TEST_PHONE;
}

export function isInstructorMemberEformOrphan(registration, hasJob = false) {
  const steps = registration?.steps || {};
  const registrationStatus = String(registration?.status || "").toLowerCase();
  const eformStatus = String(steps?.eformsign?.status || "pending").toLowerCase();
  if (hasJob || String(registration?.mode || "") !== "new_member") return false;
  if (registration?.cancellation?.jobId || ["cancelled", "canceled", "rejected", "completed"].includes(registrationStatus)) return false;
  if (String(steps?.member?.status || "") !== "verified") return false;
  if (String(steps?.ticket?.status || "") !== "verified") return false;
  return ["pending", "queued", "sent", "waiting_external"].includes(eformStatus);
}

export function selectInstructorMemberEformDocument(rows, memberName) {
  const expectedName = normalizeInstructorLessonName(memberName);
  const matches = (Array.isArray(rows) ? rows : [])
    .filter((row) => {
      const text = String(row?.text || "").replace(/\s+/g, " ").trim();
      const href = String(row?.href || "");
      return Boolean(row?.documentId)
        && text.includes(expectedName)
        && text.includes("강사회원가입서")
        && href.includes(`form_id=${INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID}`);
    });
  const unique = [...new Map(matches.map((row) => [String(row.documentId), row])).values()];
  if (unique.length === 1) return { status: "found", evidence: unique[0], matchCount: 1 };
  return {
    status: unique.length ? "ambiguous" : "missing",
    evidence: null,
    matchCount: unique.length,
  };
}

export function selectExactInstructorLessonTicket(tickets, ticketName = INSTRUCTOR_LESSON_TICKET_NAME) {
  const expected = normalizeComparable(ticketName);
  const matches = (Array.isArray(tickets) ? tickets : []).filter(
    (ticket) => normalizeComparable(ticket.title || ticket.name || ticket.text) === expected,
  );
  if (matches.length !== 1) {
    throw new Error(`StudioMate ${ticketName} 수강권이 ${matches.length}건입니다. 정확히 1건이어야 합니다.`);
  }
  return matches[0];
}

export function deriveInstructorLessonRegistrationState({ mode, steps = {}, bookingAutomation }) {
  if (mode === "waitlist") return { status: "waitlisted", nextAction: "결원 확인 후 운영자 확정 접수" };
  const status = (key) => String(steps?.[key]?.status || "pending");
  const normalizedMode = String(mode || "");
  const requiresSignup = ["new_member", "team_intake"].includes(normalizedMode);
  const requiredSteps = ["member", "ticket", "confirmation"];
  if (requiresSignup) requiredSteps.push("eformsign", "memo");
  if (requiredSteps.some((key) => ["review_required", "failed"].includes(status(key)))) {
    return { status: "action_required", nextAction: "확인필요 항목 검토" };
  }
  if (!["new_member", "returning_member", "team_intake"].includes(normalizedMode)) {
    return { status: "processing", nextAction: "StudioMate 회원 유형 확인" };
  }
  if (status("member") !== "verified" || status("ticket") !== "verified") {
    return { status: "processing", nextAction: "회원·수강권 검증 중" };
  }
  if (bookingAutomation === "same_group_pair_v1" && status("bookings") !== "verified") {
    return ["review_required", "failed"].includes(status("bookings"))
      ? { status: "action_required", nextAction: "StudioMate 예약 원본 확인" }
      : { status: "booking_pending", nextAction: "StudioMate 두 세션 예약 대기" };
  }

  if (requiresSignup) {
    if (status("eformsign") !== "verified") {
      return { status: "waiting_signature", nextAction: "강사회원 가입서 발송·작성 대기" };
    }
    if (status("memo") !== "verified") {
      return { status: "memo_pending", nextAction: "StudioMate 가입서 완료 메모 반영 대기" };
    }
  }
  if (status("confirmation") === "verified" || (normalizedMode !== "team_intake" && status("confirmation") === "not_required")) {
    return { status: "completed", nextAction: "없음" };
  }
  return { status: "confirmation_pending", nextAction: normalizedMode === "team_intake"
    ? "팀레슨 예약확정 안내 확인 대기" : "수강권 발급 후 예약확정 알림톡 자동 발송 대기" };
}

export function buildInstructorMemberDocumentName(job, date = new Date()) {
  const dateText = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  const suffix = String(job.registrationId || job.jobId || "").replace(/[^a-zA-Z0-9]/g, "").slice(-8);
  return `${dateText}_강사회원가입서_${normalizeInstructorLessonName(job.memberName)}_${suffix || "member"}`;
}

export function buildInstructorMemberRecipientMessage() {
  return "ARCHIVE PILATES 강사레슨 참여를 위한 강사회원 가입서를 작성해 주세요.";
}

export function staleExternalActionStatus(job, reviewStatus = "review_required") {
  if (job?.externalEffectStarted || job?.effectStartedAt || /^(sending|writing)$/i.test(String(job?.status || ""))) {
    return reviewStatus;
  }
  return Number(job?.attempts || 0) >= Number(job?.maxAttempts || 3) ? "failed" : "retry";
}

export function formatInstructorLessonPhone(phone) {
  return normalizeInstructorLessonPhone(phone).replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3");
}

function normalizeComparable(value) {
  return String(value || "").replace(/\s+/g, "").trim().toLowerCase();
}
