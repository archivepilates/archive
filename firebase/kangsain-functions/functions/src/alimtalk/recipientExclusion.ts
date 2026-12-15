import type { AlimtalkCandidateDoc, AlimtalkCandidateType, BookingDoc, MemberProfileDoc } from "../types/models";
import { refs } from "../firestore/refs";
import { corroboratedOwners, matchesSoleStoredProfile, sameMemberDisplayName, storedPhoneVariants } from "../utils/memberDisplayName";
import { ALIMTALK_MEMBER_EXCLUSION_REASONS } from "./templates";
import { normalizeRecipientPhone } from "./testRecipients";
import { isOutdoorGroupSurveyBooking, OUTDOOR_GROUP_SURVEY_EXCLUSION_REASON } from "../privateSurvey/groupSurveyBookingPolicy";

const AUTOMATIC_MEMBER_TYPES = new Set<AlimtalkCandidateType>([
  "reservation_open",
  "new_member",
  "membership_welcome",
  "private_survey",
  "group_survey",
  "ticket_expiring",
  "remaining_low",
  "private_count_low",
  "private_ticket_expiring",
  "long_absence",
]);

const STAFF_MEMBER_GRADES = new Set(["스텝", "직원", "staff"]);
const ACTIVE_STAFF_CACHE_MS = 30 * 1000;

let activeStaffCache:
  | {
      studioId: string;
      expiresAtMs: number;
      phones: Set<string>;
    }
  | undefined;

export function isAutomaticMemberAlimtalkType(type: AlimtalkCandidateType): boolean {
  return AUTOMATIC_MEMBER_TYPES.has(type);
}

export function automaticMemberExclusionReason(
  profile: Pick<MemberProfileDoc, "memberId" | "phone" | "memberGrade">,
  activeStaffPhones: ReadonlySet<string>,
): string {
  const configuredReason = ALIMTALK_MEMBER_EXCLUSION_REASONS[profile.memberId];
  if (configuredReason) return configuredReason;
  const memberGrade = String(profile.memberGrade || "").replace(/\s+/g, "").toLowerCase();
  if (STAFF_MEMBER_GRADES.has(memberGrade)) return "스텝 계정 알림톡 제외";
  const phone = normalizeRecipientPhone(profile.phone || "");
  if (phone && activeStaffPhones.has(phone)) return "현재 근무 스텝 계정 알림톡 제외";
  return "";
}

export async function loadActiveStaffPhones(studioId: string): Promise<Set<string>> {
  if (activeStaffCache?.studioId === studioId && activeStaffCache.expiresAtMs > Date.now()) {
    return new Set(activeStaffCache.phones);
  }
  const snap = await refs.staffs().where("studioId", "==", studioId).where("active", "==", true).get();
  const phones = new Set(
    snap.docs
      .map((doc) => normalizeRecipientPhone(doc.data().phone || ""))
      .filter(Boolean),
  );
  activeStaffCache = {
    studioId,
    expiresAtMs: Date.now() + ACTIVE_STAFF_CACHE_MS,
    phones,
  };
  return new Set(phones);
}

export async function currentAutomaticMemberExclusionReason(candidate: AlimtalkCandidateDoc): Promise<string> {
  if (!isAutomaticMemberAlimtalkType(candidate.type)) return "";
  const [profileSnap, activeStaffPhones] = await Promise.all([
    candidate.memberId ? refs.memberProfile(candidate.memberId).get() : Promise.resolve(null),
    loadActiveStaffPhones(candidate.studioId),
  ]);
  const profile = profileSnap?.data();
  if (candidate.type === "reservation_open" && (
    !profile || profile.studioId !== candidate.studioId || profile.memberId !== candidate.memberId
    || normalizeRecipientPhone(profile.phone || "") !== normalizeRecipientPhone(candidate.memberPhone)
    || (profile.name !== candidate.memberName && !await verifiedReservationDisplayChange(candidate, profile))
    || (profile as MemberProfileDoc & { externalActionEligible?: boolean }).externalActionEligible === false
  )) return "예약 오픈 수신자 원본 변경 확인 필요";
  const staffIssue = automaticMemberExclusionReason(
    {
      memberId: candidate.memberId,
      phone: profile?.phone || candidate.memberPhone,
      memberGrade: profile?.memberGrade || "",
    },
    activeStaffPhones,
  );
  if (staffIssue) return staffIssue;
  const bookingId = candidate.type === "group_survey" ? String(candidate.payload?.bookingId || "") : "";
  const booking = bookingId ? (await refs.booking(bookingId).get()).data() : undefined;
  return automaticMemberProductIssue(candidate, profile, booking);
}

async function verifiedReservationDisplayChange(candidate: AlimtalkCandidateDoc, profile: MemberProfileDoc): Promise<boolean> {
  const phone = normalizeRecipientPhone(candidate.memberPhone);
  if (!/^010\d{8}$/.test(phone) || !storedPhoneVariants(phone).includes(candidate.memberPhone) ||
      !sameMemberDisplayName(profile.name, candidate.memberName)) return false;
  const exact = await refs.memberProfiles().where("phone", "in", storedPhoneVariants(phone)).limit(2).get();
  if (exact.docs.length !== 1 || exact.docs[0].id !== candidate.memberId) return false;
  const cohort = await refs.memberProfiles().where("studioId", "==", candidate.studioId).select("phone").get();
  const owners = corroboratedOwners(exact.docs, cohort.docs, phone);
  return owners[0]?.data()?.name === profile.name &&
    matchesSoleStoredProfile(owners, { studioId: candidate.studioId, memberId: candidate.memberId, name: candidate.memberName, phone });
}

export async function currentOutdoorGroupSurveyExclusionReason(candidate: AlimtalkCandidateDoc): Promise<string> {
  if (candidate.type !== "group_survey") return "";
  const bookingId = String(candidate.payload?.bookingId || "");
  const booking = bookingId ? (await refs.booking(bookingId).get()).data() : undefined;
  return booking?.memberId === candidate.memberId && isOutdoorGroupSurveyBooking(booking)
    ? OUTDOOR_GROUP_SURVEY_EXCLUSION_REASON : "";
}

export function automaticMemberProductIssue(
  candidate: AlimtalkCandidateDoc,
  profile: MemberProfileDoc | undefined,
  booking?: BookingDoc,
): string {
  if (candidate.type === "group_survey") {
    if (!booking || booking.memberId !== candidate.memberId) return "그룹 설문 예약 원천 확인 필요";
    if (isOutdoorGroupSurveyBooking(booking)) return OUTDOOR_GROUP_SURVEY_EXCLUSION_REASON;
    if (instructorLessonSource(booking.ticketName, booking.ticketClassType, booking.ticketType)) {
      return "강사레슨 예약 일반 설문 제외";
    }
  }
  if (candidate.type === "reservation_open" || candidate.type === "new_member") {
    if (!profile?.activeTickets?.length) return "일반 안내 수강권 원천 확인 필요";
    if (profile.activeTickets.every((ticket) => instructorLessonSource(ticket.name, ticket.classType))) {
      return "강사레슨 수강권 일반 안내 제외";
    }
  }
  return "";
}

function instructorLessonSource(name: unknown, ...codes: unknown[]): boolean {
  return /강사레슨/i.test(String(name || "")) || codes.some((code) =>
    /^(I|INSTRUCTOR)$/i.test(String(code || "").trim()) || /강사레슨/i.test(String(code || "")),
  );
}
