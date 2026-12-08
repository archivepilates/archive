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

export function projectInstructorInternalRoster(input: {
  items: InstructorLessonScheduleSummary[];
  staff: InternalIdentity | null;
  lectures: Source[];
  officialDates: readonly string[];
}): InstructorLessonScheduleSummary[] {
  const staff = input.staff;
  if (!staff) return input.items;
  const official = new Set(input.officialDates);
  const native = new Map<string, { open: boolean; team: boolean }>();
  for (const row of input.lectures) {
    if (!isProgramSaturday(row.date) || !isInstructorLesson(row)) continue;
    const state = native.get(row.date) || { open: false, team: false };
    state.open ||= row.status === "open" && row.active !== false
      && /강사\s*레슨/i.test([row.title, row.lessonTitle, row.lectureTitle, row.ticketName, row.divisionName].join(" "));
    state.team ||= /team|팀/i.test([row.title, row.lessonTitle, row.lectureTitle, row.ticketName].join(" "));
    native.set(row.date, state);
  }
  return input.items.map(source => {
    const { promotionIncludesInternalStaff, ...summary } = source;
    const item = promotionIncludesInternalStaff === undefined ? source : summary;
    if (item.internalStaffCount === 1) return item;
    const session = native.get(item.date);
    if (!isProgramSaturday(item.date) || item.courseKind === "team" || item.metadataSource === "conflict" || session?.team
      || (!official.has(item.date) && !session?.open) || !Array.isArray(item.roster)) return item;
    const matches = (row: NonNullable<typeof item.roster>[number]) => row.memberId === staff.memberId || row.memberKey === staff.memberKey;
    if (item.roster.some(row => matches(row) && ((row.memberId && row.memberId !== staff.memberId) || row.memberName !== staff.memberName))
      || item.roster.some(row => !matches(row) && !row.memberId && row.memberName === staff.memberName)) return item;
    const external = item.roster.filter(row => !matches(row));
    const issuedTicketVerified = item.roster.some(row => matches(row) && row.issuedTicketVerified);
    const roster = [...external, { memberKey: rosterKey(`internal-staff:${staff.memberId}`), memberId: staff.memberId,
      memberName: staff.memberName, issuedTicketVerified, internalStaff: true as const, canCancel: false }];
    const remainingSeats = Math.max(0, item.capacity - roster.length);
    const promotionCapacity = Math.max(0, item.waitlistPromotionCapacity
      - (promotionIncludesInternalStaff ? 0 : 1));
    return { ...item, roster, occupiedCount: roster.length, remainingSeats,
      overbookedCount: Math.max(0, roster.length - item.capacity), internalStaffCount: 1, externalRosterCount: external.length,
      waitlistPromotionCapacity: Math.min(promotionCapacity, remainingSeats) };
  });
}
