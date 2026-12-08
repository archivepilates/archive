import { createHash } from "node:crypto";
import type { InstructorLessonScheduleSummary } from "./instructorLessonSchedule";
import { isInstructorLesson } from "./instructorLessonSchedule";
import { officialInstructorProgramDates } from "./instructorLessonNotionSchedule";

// Approved Myongji instructor and the matching existing StudioMate participant. No outbound worker uses this policy.
export const INTERNAL_ROSTER_POLICY = { studioId: "5330", staffId: "4817346", memberId: "4818049" } as const;

type Source = Record<string, any>;
type InternalIdentity = { memberId: string; memberName: string; memberKey: string };
const rosterKey = (value: string) => `member:${createHash("sha256").update(value).digest("hex")}`;
const phoneDigits = (value: unknown) => String(value || "").replace(/\D/g, "").replace(/^8210(\d{8})$/, "010$1");

export function internalStaffIdentity(studioId: string, staff: Source | undefined, member: Source | undefined): InternalIdentity | null {
  const p = INTERNAL_ROSTER_POLICY;
  const name = String(staff?.name || "").trim();
  const phone = phoneDigits(member?.phone);
  const staffPhone = phoneDigits(staff?.phone);
  const nativeMemberId = String(member?.studiomateMemberId || member?.memberId || "");
  if (studioId !== p.studioId || staff?.studioId !== studioId || staff.active !== true || staff.role !== "instructor"
    || String(staff.studiomateStaffId) !== p.staffId || member?.studioId !== studioId || nativeMemberId !== p.memberId
    || !name || String(member.name || "").trim() !== name || !/^010\d{8}$/.test(phone) || staffPhone !== phone) return null;
  return { memberId: p.memberId, memberName: name, memberKey: rosterKey(`phone:${phone}`) };
}

export function isProgramSaturday(key: string): boolean {
  if (!/^2027-\d{2}-\d{2}$/.test(key)) return false;
  const date = new Date(`${key}T12:00:00+09:00`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key && date.getUTCDay() === 6;
}

export function officialStaffRoundDates(today: string): string[] {
  return officialInstructorProgramDates().filter(date => date >= today && isProgramSaturday(date));
}

export function isInternalStaffRound(
  item: Pick<InstructorLessonScheduleSummary, "date" | "courseKind" | "metadataSource">,
  lectures: Source[],
  officialDates: readonly string[],
): boolean {
  if (!isProgramSaturday(item.date) || item.courseKind === "team" || item.metadataSource === "conflict") return false;
  const sessions = lectures.filter(row => row.date === item.date && isInstructorLesson(row));
  if (sessions.some(row => /team|팀/i.test([row.title, row.lessonTitle, row.lectureTitle, row.ticketName].join(" ")))) return false;
  return officialDates.includes(item.date) || sessions.some(row => row.status === "open" && row.active !== false
    && /강사\s*레슨/i.test([row.title, row.lessonTitle, row.lectureTitle, row.ticketName, row.divisionName].join(" ")));
}

export function projectInstructorInternalRoster(input: {
  items: InstructorLessonScheduleSummary[];
  staff: InternalIdentity | null;
  lectures: Source[];
  officialDates: readonly string[];
}): InstructorLessonScheduleSummary[] {
  const staff = input.staff;
  const lecturesByDate = new Map<string, Source[]>();
  for (const row of input.lectures) if (isProgramSaturday(row.date) && isInstructorLesson(row)) {
    const items = lecturesByDate.get(row.date) || [];
    items.push(row);
    lecturesByDate.set(row.date, items);
  }
  return input.items.map(source => {
    const { promotionIncludesInternalStaff, promotionOccupancy, ...summary } = source;
    const item = promotionIncludesInternalStaff === undefined && promotionOccupancy === undefined ? source : summary;
    if (item.internalStaffCount === 1) return item;
    if (!isInternalStaffRound(item, lecturesByDate.get(item.date) || [], input.officialDates)) return item;
    const holdPromotion = () => ({ ...item, waitlistPromotionCapacity: 0 });
    if (!staff || !Array.isArray(item.roster)) return holdPromotion();
    const matches = (row: NonNullable<typeof item.roster>[number]) => row.memberId === staff.memberId || row.memberKey === staff.memberKey;
    if (item.roster.some(row => matches(row) && ((row.memberId && row.memberId !== staff.memberId) || row.memberName !== staff.memberName))
      || item.roster.some(row => !matches(row) && !row.memberId && row.memberName === staff.memberName)) return holdPromotion();
    const external = item.roster.filter(row => !matches(row));
    const issuedTicketVerified = item.roster.some(row => matches(row) && row.issuedTicketVerified);
    const roster = [...external, { memberKey: rosterKey(`internal-staff:${staff.memberId}`), memberId: staff.memberId,
      memberName: staff.memberName, issuedTicketVerified, internalStaff: true as const, canCancel: false }];
    const externalRosterCount = Math.max(external.length, (promotionOccupancy ?? 0) - (promotionIncludesInternalStaff ? 1 : 0));
    const occupiedCount = externalRosterCount + 1;
    const remainingSeats = Math.max(0, item.capacity - occupiedCount);
    const promotionCapacity = Math.max(0, item.waitlistPromotionCapacity
      - (promotionIncludesInternalStaff ? 0 : 1));
    const waitlist = item.waitlist.map(row => rosterKey(`phone:${phoneDigits(row.memberPhone)}`) === staff.memberKey
      ? { ...row, alreadyOnRoster: true } : row);
    return { ...item, roster, occupiedCount, remainingSeats, waitlist,
      overbookedCount: Math.max(0, occupiedCount - item.capacity), internalStaffCount: 1, externalRosterCount,
      waitlistPromotionCapacity: Math.min(promotionCapacity, remainingSeats) };
  });
}
