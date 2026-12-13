import { createHash } from "node:crypto";

// Exact bookable dates from the approved iCloud calendar and Imweb product #1 options.
const PROGRAM_2027_DATES = [
  "2027-01-09", "2027-01-10", "2027-02-28", "2027-03-27", "2027-03-28",
  "2027-04-24", "2027-04-25", "2027-05-29", "2027-05-30", "2027-06-26",
  "2027-06-27", "2027-07-24", "2027-07-25", "2027-08-28", "2027-08-29",
  "2027-09-25", "2027-09-26", "2027-11-27", "2027-11-28",
] as const;

export function officialInstructorProgramDates(): readonly string[] {
  return [...PROGRAM_2027_DATES];
}

// Approved Myongji instructor and the matching existing StudioMate participant. No outbound worker uses this policy.
export const INTERNAL_ROSTER_POLICY = { studioId: "5330", staffId: "4817346", memberId: "4818049" } as const;

type Source = Record<string, any>;
export type InternalIdentity = { memberId: string; memberName: string; memberKey: string };
export const rosterKey = (value: string) => `member:${createHash("sha256").update(value).digest("hex")}`;
export const phoneDigits = (value: unknown) => String(value || "").replace(/\D/g, "").replace(/^8210(\d{8})$/, "010$1");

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
