import type { InstructorLessonScheduleSummary } from "./instructorLessonSchedule";
import { isInstructorLesson } from "./instructorLessonSchedule";
import { isProgramSaturday, phoneDigits, rosterKey, type InternalIdentity } from "./instructorLessonInternalPolicy";
export { INTERNAL_ROSTER_POLICY, internalStaffIdentity, isProgramSaturday, officialStaffRoundDates } from "./instructorLessonInternalPolicy";

type Source = Record<string, any>;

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
