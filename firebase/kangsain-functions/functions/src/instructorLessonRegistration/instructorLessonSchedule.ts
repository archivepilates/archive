import { createHash } from "node:crypto";
import { teamScheduleMetadata } from "./instructorLessonTeamIntake";
import { isInstructorLessonWaitlist } from "./instructorLessonWaitlist";
import { freshInstructorRoundCorrection, instructorRoundCorrectionSeatClaim } from "./instructorLessonRoundCorrection";

export const INSTRUCTOR_LESSON_DEFAULT_CAPACITY = 10;
export const INSTRUCTOR_LESSON_SCHEDULE_WINDOW_DAYS = 120;
export const INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT = 101;

type SourceRecord = Record<string, any>;
type ScheduleMembers = Map<string, Map<string, SourceRecord[]>>;

export type InstructorLessonScheduleRosterRow = {
  memberKey: string;
  memberId: string | null;
  memberName: string;
  registrationId?: string;
  issuedTicketVerified: boolean;
  internalStaff?: true;
  canCancel?: boolean;
};

export type InstructorLessonScheduleSummary = {
  date: string;
  startAt: string | null;
  endAt: string | null;
  sessionCount: number;
  capacity: number;
  capacitySource: "lecture" | "default";
  occupiedCount: number;
  remainingSeats: number;
  overbookedCount: number;
  countSource: "bookings" | "tickets" | "registrations" | "none";
  bookingMemberCount: number;
  ticketHolderCount: number;
  verifiedRegistrationCount: number;
  registrationCount: number;
  confirmedPendingRegistrationCount: number;
  roster?: InstructorLessonScheduleRosterRow[];
  waitlistCount: number;
  waitlistPromotionCapacity: number;
  waitlist: { registrationId: string; memberName: string; memberPhone: string; phoneLast4: string;
    waitlistedAt: string | null; position: number; alreadyOnRoster: boolean }[];
  courseKind?: string;
  lessonTime?: string;
  lessonTopic?: string;
  metadataSource?: string;
  internalStaffCount?: number;
  externalRosterCount?: number;
  promotionIncludesInternalStaff?: boolean;
  promotionOccupancy?: number;
};

export function isInstructorLessonSyntheticTest(item: SourceRecord): boolean {
  return item?.newMemberSimulation === true || item?.evidence?.newMemberSimulation === true;
}

export function buildInstructorLessonRegistrationCounts(
  registrations: SourceRecord[],
  statuses: readonly string[],
): Record<string, number> {
  const counts = Object.fromEntries(statuses.map((status) => [status, 0]));
  for (const registration of registrations) {
    if (isInstructorLessonSyntheticTest(registration)) continue;
    const status = cleanText(registration.status).toLowerCase();
    if (Object.prototype.hasOwnProperty.call(counts, status)) counts[status] += 1;
  }
  return counts;
}

export function buildInstructorLessonScheduleSummaries(input: {
  startDate: string;
  endDate: string;
  lectures?: SourceRecord[];
  bookings?: SourceRecord[];
  ticketHolders?: SourceRecord[];
  registrations?: SourceRecord[];
  correctionRegistrations?: SourceRecord[];
  studioId?: string;
  now?: number;
  defaultCapacity?: number;
  officialDates?: readonly string[];
  promotionStaffIdentity?: { memberId: string; memberName: string; memberKey: string };
}): InstructorLessonScheduleSummary[] {
  const startDate = dateKey(input.startDate);
  const endDate = dateKey(input.endDate);
  const now = input.now ?? Date.now();
  const cancelled = (input.registrations || []).filter(row => row.status === "cancelled"
    && row.cancellation?.status === "completed" && row.cancellation?.nativeVerified === true);
  const isCancelled = (date: string, row: SourceRecord, isProfile = false) => cancelled.some(c => {
    if (dateKey(c.lessonDate) !== date) return false;
    const native = cleanText(c.cancellation?.memberId || rosterMemberId(c));
    const target = rosterMemberId(row, isProfile) || "";
    if (/^[1-9]\d+$/.test(native) && /^[1-9]\d+$/.test(target)) return native === target;
    return Boolean(memberIdentity(c) && memberIdentity(c) === memberIdentity(row));
  });
  const defaultCapacity = positiveInteger(input.defaultCapacity) || INSTRUCTOR_LESSON_DEFAULT_CAPACITY;
  const lectures = (input.lectures || []).filter(
    (item) => inRange(item.date, startDate, endDate) && isInstructorLesson(item),
  );
  const lectureIds = new Set(lectures.map((item) => cleanText(item.lectureId || item.id)).filter(Boolean));
  const dates = new Set(lectures.map((item) => dateKey(item.date)).filter(Boolean));
  for (const date of input.officialDates || []) if (inRange(date, startDate, endDate)) dates.add(date);
  const correctionTargets: ScheduleMembers = new Map();
  const correctionOrigins: ScheduleMembers = new Map();
  for (const row of [...(input.registrations || []), ...(input.correctionRegistrations || [])]) {
    const claim = instructorRoundCorrectionSeatClaim(row);
    if (!claim || (input.studioId !== undefined && claim.studioId !== input.studioId)) continue;
    if (inRange(claim.fromLessonDate, startDate, endDate)) {
      addScheduleMember(correctionOrigins, claim.fromLessonDate, claim.memberId, row);
    }
    if (inRange(claim.toLessonDate, startDate, endDate)) {
      addScheduleMember(correctionTargets, claim.toLessonDate, claim.memberId, row);
      dates.add(claim.toLessonDate);
    }
  }

  const bookingMembers: ScheduleMembers = new Map();
  const canonicalOccurrences = new Map<string, SourceRecord>();
  for (const booking of input.bookings || []) {
    if (isCancelled(dateKey(booking.lectureDate), booking)) continue;
    if (!activeBooking(booking) || !inRange(booking.lectureDate, startDate, endDate)) continue;
    if (!isInstructorLesson(booking) && !lectureIds.has(cleanText(booking.lectureId))) continue;
    const occurrenceKey = bookingOccurrenceKey(booking);
    if (!occurrenceKey) continue;
    const current = canonicalOccurrences.get(occurrenceKey);
    if (!current || bookingSourcePriority(booking) < bookingSourcePriority(current)) {
      canonicalOccurrences.set(occurrenceKey, booking);
    }
  }
  for (const booking of canonicalOccurrences.values()) {
    const date = dateKey(booking.lectureDate);
    const memberKey = memberIdentity(booking);
    if (!date || !memberKey) continue;
    addScheduleMember(bookingMembers, date, memberKey, booking);
    dates.add(date);
  }

  const syntheticMembers = new Map<string, Set<string>>();
  for (const registration of input.registrations || []) {
    if (!isInstructorLessonSyntheticTest(registration)) continue;
    const date = dateKey(registration.lessonDate);
    const memberKey = memberIdentity(registration);
    if (inRange(date, startDate, endDate) && memberKey) addSetValue(syntheticMembers, date, memberKey);
  }

  const ticketMembers: ScheduleMembers = new Map();
  for (const holder of input.ticketHolders || []) {
    if (!hasInstructorLessonTicket(holder)) continue;
    const memberKey = memberIdentity(holder);
    if (!memberKey) continue;
    for (const rawDate of currentInstructorLessonTicketDates(holder)) {
      const date = dateKey(rawDate);
      if (isCancelled(date, holder, true)) continue;
      if (!inRange(date, startDate, endDate)) continue;
      if (syntheticMembers.get(date)?.has(memberKey)) continue;
      addScheduleMember(ticketMembers, date, memberKey, holder);
      dates.add(date);
    }
  }

  const registrationMembers: ScheduleMembers = new Map();
  const waitingMembers: ScheduleMembers = new Map();
  const verifiedRegistrationMembers: ScheduleMembers = new Map();
  const confirmedPendingMembers: ScheduleMembers = new Map();
  for (const registration of input.registrations || []) {
    if (isInstructorLessonSyntheticTest(registration)) continue;
    if ((input.studioId === undefined || registration.studioId === input.studioId)
      && freshInstructorRoundCorrection(registration, now)) continue;
    const date = dateKey(registration.lessonDate);
    const status = cleanText(registration.status).toLowerCase();
    if (!inRange(date, startDate, endDate) || ["cancelled", "canceled", "rejected"].includes(status)) continue;
    const memberKey = memberIdentity(registration) || cleanText(registration.registrationId || registration.id);
    if (!memberKey) continue;
    if (isInstructorLessonWaitlist(registration)) {
      addScheduleMember(waitingMembers, date, memberKey, registration);
      dates.add(date);
      continue;
    }
    addScheduleMember(registrationMembers, date, memberKey, registration);
    if (cleanText(registration.steps?.ticket?.status).toLowerCase() === "verified") {
      addScheduleMember(verifiedRegistrationMembers, date, memberKey, registration);
    } else if (registration.operatorChecks?.paymentConfirmed === true && registration.operatorChecks?.seatConfirmed === true
      && registration.source?.type !== "imweb_order_review" && !registration.externalOrderReviewRequired
      && !registration.cancellation && !["cancellation_pending", "cancellation_review"].includes(status)) {
      addScheduleMember(confirmedPendingMembers, date, memberKey, registration);
    }
    dates.add(date);
  }

  return [...dates].sort().map((date) => {
    const dateLectures = lectures.filter((lecture) => dateKey(lecture.date) === date);
    const bookingMemberCount = bookingMembers.get(date)?.size || 0;
    const ticketHolderCount = ticketMembers.get(date)?.size || 0;
    const verifiedRegistrationCount = verifiedRegistrationMembers.get(date)?.size || 0;
    const registrationCount = registrationMembers.get(date)?.size || 0;
    const confirmedPendingRegistrationCount = confirmedPendingMembers.get(date)?.size || 0;
    const effectiveTicketMembers = mergeScheduleMembers(
      ticketMembers.get(date),
      verifiedRegistrationMembers.get(date),
    );
    const corrections = correctionTargets.get(date);
    // Use the ordinary seat sources first. A corrected attendee's lone imported pass
    // must not switch a booking-based roster to tickets and hide the other bookings.
    const bookingSeats = splitCorrectionSeats(bookingMembers.get(date), corrections);
    const holderSeats = splitCorrectionSeats(ticketMembers.get(date), corrections, true);
    const verifiedSeats = splitCorrectionSeats(verifiedRegistrationMembers.get(date), corrections);
    const pendingSeats = splitCorrectionSeats(confirmedPendingMembers.get(date), corrections);
    const ordinaryTickets = mergeScheduleMembers(holderSeats.ordinary, verifiedSeats.ordinary);
    const countSource = ordinaryTickets.size
      ? "tickets"
      : bookingSeats.ordinary.size
        ? "bookings"
        : pendingSeats.ordinary.size
          ? "registrations"
          : holderSeats.corrected.size ? "tickets" : bookingSeats.corrected.size ? "bookings" : "none";
    const oldNativeBookings = splitCorrectionSeats(bookingSeats.ordinary, correctionOrigins.get(date));
    const retainedOldBookings = new Map([...bookingSeats.ordinary].filter(([key]) => !oldNativeBookings.ordinary.has(key)));
    // Confirmed intake reserves a seat immediately; ticket issuance and notice delivery are later stages.
    const occupiedMembers = mergeScheduleMembers(
      countSource === "bookings"
        ? bookingSeats.ordinary
        : countSource === "tickets"
          ? ordinaryTickets
          : undefined,
      pendingSeats.ordinary,
      retainedOldBookings,
    );
    const occupiedCount = occupiedMembers.size + (corrections?.size || 0);
    const promotionMembers = mergeScheduleMembers(bookingSeats.ordinary, ordinaryTickets, pendingSeats.ordinary);
    const promotionOccupancy = promotionMembers.size + (corrections?.size || 0);
    const staff = input.promotionStaffIdentity;
    const promotionIncludesInternalStaff = staff && (corrections?.has(staff.memberId) || [...promotionMembers].some(([key, rows]) => {
      const phoneKey = `member:${createHash("sha256").update(key).digest("hex")}`;
      return rows.some(row => {
        const id = rosterMemberId(row);
        return cleanText(row.memberName || row.name) === staff.memberName
          && (id ? id === staff.memberId : phoneKey === staff.memberKey);
      });
    }));
    const waitlist = [...(waitingMembers.get(date)?.entries() || [])]
      .map(([, rows]) => [...rows].sort((a, b) => millis(a.waitlistedAt || a.createdAt) - millis(b.waitlistedAt || b.createdAt)
        || cleanText(a.registrationId || a.id).localeCompare(cleanText(b.registrationId || b.id)))[0])
      .sort((a, b) => millis(a.waitlistedAt || a.createdAt) - millis(b.waitlistedAt || b.createdAt)
        || cleanText(a.registrationId || a.id).localeCompare(cleanText(b.registrationId || b.id)))
      .map((row, index) => {
        const phone = normalizePhone(row.memberPhone);
        const stamp = millis(row.waitlistedAt || row.createdAt);
        return { registrationId: cleanText(row.registrationId || row.id), memberName: cleanText(row.memberName),
          memberPhone: phone, phoneLast4: phone.slice(-4), waitlistedAt: stamp ? new Date(stamp).toISOString() : null,
          position: index + 1, alreadyOnRoster: promotionMembers.has(memberIdentity(row))
            || Boolean(correctionMemberId([row], corrections)) };
      });
    const roster: InstructorLessonScheduleRosterRow[] = [...occupiedMembers].map(([memberKey, members]) => {
      const sources =
        countSource === "bookings"
          ? [...members].sort((a, b) => bookingSourcePriority(a) - bookingSourcePriority(b))
          : members;
      const registrations = registrationMembers.get(date)?.get(memberKey) || [];
      const registrationIds = new Set(
        registrations.map((item) => cleanText(item.registrationId || item.id)).filter(Boolean),
      );
      // Link only an unambiguous, eligible registration with the same date and identity.
      const registrationId = registrationIds.size === 1 ? [...registrationIds][0] : undefined;
      const registration = registrationId
        ? registrations.find((item) => cleanText(item.registrationId || item.id) === registrationId)
        : undefined;
      const memberId = sources
        .map(item => rosterMemberId(item, countSource === "tickets" && !cleanText(item.registrationId || item.lessonDate)))
        .find(Boolean) || (registration ? rosterMemberId(registration) : null);
      return {
        // The internal identity may contain a full phone number; keep it out of the response.
        memberKey: `member:${createHash("sha256").update(memberKey).digest("hex")}`,
        memberId,
        memberName:
          sources.map((item) => cleanText(item.memberName || item.name)).find(Boolean) ||
          cleanText(registration?.memberName || registration?.name) ||
          "이름 미확인",
        ...(registrationId ? { registrationId } : {}),
        issuedTicketVerified: effectiveTicketMembers.has(memberKey),
        ...(memberId && corrections?.has(memberId) ? { canCancel: false } : {}),
      } satisfies InstructorLessonScheduleRosterRow;
    });
    for (const [memberId, claims] of corrections || []) {
      // The source registration belongs to a different round. Never link it as an
      // actionable registration or label a claim as an imported ticket or booking.
      const holder = holderSeats.corrected.get(memberId)?.find(row => rosterMemberId(row, true) === memberId
        && Array.isArray(row.activeTickets));
      const booking = bookingSeats.corrected.get(memberId)?.find(row => rosterMemberId(row) === memberId);
      const memberName = cleanText(holder?.name || holder?.memberName || booking?.memberName || booking?.name)
        || cleanText(claims[0].memberName);
      if (!memberName) continue;
      roster.push({
        memberKey: `member:${createHash("sha256").update(`round-correction:${memberId}`).digest("hex")}`,
        memberId, memberName, issuedTicketVerified: Boolean(holder), canCancel: false,
      });
    }
    let metadata = teamScheduleMetadata([...(registrationMembers.get(date)?.values() || [])].flat());
    const expectedTeamStart = metadata.lessonTime ? Date.parse(`${date}T${metadata.lessonTime}:00+09:00`) : 0;
    const isTeam = metadata.courseKind === "team" || (dateLectures.length > 0 && dateLectures.every(isTeamLecture));
    if (isTeam && dateLectures.length && !validTeamSequence(dateLectures, expectedTeamStart)) {
      metadata = { courseKind: "team", metadataSource: "conflict" };
    }
    const lectureCapacity = metadata.metadataSource === "conflict" ? 0 : concurrentLectureCapacity(dateLectures, isTeam);
    const capacity = lectureCapacity || defaultCapacity;
    const timestamps = dateLectures
      .flatMap((lecture) => [millis(lecture.startAt), millis(lecture.endAt)])
      .filter(Boolean);
    const starts = dateLectures.map((lecture) => millis(lecture.startAt)).filter(Boolean);
    const ends = dateLectures.map((lecture) => millis(lecture.endAt)).filter(Boolean);
    const intakeStart = !dateLectures.length && metadata.metadataSource === "registration"
      ? new Date(`${date}T${metadata.lessonTime}:00+09:00`).toISOString() : null;
    return {
      date,
      ...metadata,
      ...(isTeam ? { courseKind: "team" } : {}),
      startAt: metadata.metadataSource === "conflict" ? null : starts.length ? new Date(Math.min(...starts)).toISOString() : intakeStart,
      endAt: metadata.metadataSource === "conflict" ? null : ends.length
        ? new Date(Math.max(...ends)).toISOString()
        : timestamps.length
          ? new Date(Math.max(...timestamps)).toISOString()
          : null,
      sessionCount: dateLectures.length,
      capacity,
      capacitySource: lectureCapacity ? "lecture" : "default",
      occupiedCount,
      remainingSeats: Math.max(0, capacity - occupiedCount),
      overbookedCount: Math.max(0, occupiedCount - capacity),
      countSource,
      bookingMemberCount,
      ticketHolderCount,
      verifiedRegistrationCount,
      registrationCount,
      confirmedPendingRegistrationCount,
      roster,
      waitlistCount: waitlist.length,
      waitlistPromotionCapacity: !isTeam && metadata.metadataSource !== "conflict"
        ? Math.max(0, standardPromotionCapacity(dateLectures, defaultCapacity) - promotionOccupancy) : 0,
      ...(staff ? { promotionIncludesInternalStaff, promotionOccupancy } : {}),
      waitlist,
    } satisfies InstructorLessonScheduleSummary;
  });
}

export function instructorLessonScheduleDateRange(now = new Date()): { startDate: string; endDate: string } {
  const startDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const base = new Date(`${startDate}T12:00:00+09:00`);
  base.setUTCDate(base.getUTCDate() + INSTRUCTOR_LESSON_SCHEDULE_WINDOW_DAYS);
  const endDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(base);
  return { startDate, endDate };
}

function activeBooking(booking: SourceRecord): boolean {
  if (cleanText(booking.appStatus).toLowerCase() !== "reserved") return false;
  if (booking.active === false || booking.archiveBooking?.isCanonical === false) return false;
  if (cleanText(booking.supersededByBookingId)) return false;
  return !/(missing_from_latest_reservation_import|superseded|duplicate|stale|lecture_deleted|deleted|cancel)/i.test(
    cleanText(booking.sourceStatus || booking.reconcileStatus),
  );
}

export function isInstructorLesson(item: SourceRecord): boolean {
  return /강사\s*레슨|archive\s*method|아카이브\s*메소드/i.test(
    [item.title, item.lectureTitle, item.lessonTitle, item.ticketName, item.divisionName].filter(Boolean).join(" "),
  );
}

function hasInstructorLessonTicket(holder: SourceRecord): boolean {
  const names = Array.isArray(holder.activeTicketNames)
    ? holder.activeTicketNames
    : Array.isArray(holder.activeTickets)
      ? holder.activeTickets.map((ticket: SourceRecord) => ticket?.name)
      : [];
  return names.some((name: unknown) => /강사\s*레슨/i.test(cleanText(name)));
}

function currentInstructorLessonTicketDates(holder: SourceRecord): unknown[] {
  if (Array.isArray(holder.activeTickets)) {
    return holder.activeTickets
      .filter((ticket: SourceRecord) => /강사\s*레슨/i.test(cleanText(ticket?.name || ticket?.ticketName)))
      .map((ticket: SourceRecord) => ticket?.availableFrom || ticket?.startAt || ticket?.startDate)
      .filter(Boolean);
  }
  return Array.isArray(holder.instructorLessonDates) ? holder.instructorLessonDates : [];
}

function isTeamLecture(lecture: SourceRecord): boolean {
  return /team|팀/i.test([lecture.title, lecture.lessonTitle, lecture.lectureTitle, lecture.ticketName].filter(Boolean).join(" "));
}

function validTeamSequence(lectures: SourceRecord[], expectedStart: number): boolean {
  const slots = new Map<number, number>();
  for (const lecture of lectures) {
    const start = millis(lecture.startAt), end = millis(lecture.endAt);
    if (!isTeamLecture(lecture) || !Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start) return false;
    slots.set(start, Math.max(slots.get(start) || 0, end));
  }
  const ordered = [...slots].sort(([a], [b]) => a - b);
  if (expectedStart && ordered[0]?.[0] !== expectedStart) return false;
  // Same-start rooms are parallel; distinct slots must not overlap the preceding slot.
  return ordered.every(([start], index) => index === 0 || start >= ordered[index - 1][1]);
}

function standardPromotionCapacity(lectures: SourceRecord[], defaultCapacity: number): number {
  if (!lectures.length || lectures.some(lecture => !millis(lecture.startAt))) return 0;
  // Excel-only standard rounds use the CORE default; partial native evidence must not override it.
  if (lectures.every(lecture => !verifiedLectureCapacity(lecture, true))) return defaultCapacity;
  return concurrentLectureCapacity(lectures, true);
}

function concurrentLectureCapacity(lectures: SourceRecord[], requireEverySlot = false): number {
  const slots = new Map<string, SourceRecord[]>();
  for (const lecture of lectures) {
    const start = millis(lecture.startAt);
    if (!start) continue;
    const key = String(start);
    const rows = slots.get(key) || [];
    rows.push(lecture);
    slots.set(key, rows);
  }
  const capacities = [...slots.values()]
    .filter((rows) => rows.length > 0 && rows.every((row) => verifiedLectureCapacity(row, requireEverySlot) > 0))
    .map((rows) => rows.reduce((sum, row) => sum + verifiedLectureCapacity(row, requireEverySlot), 0));
  if (requireEverySlot && capacities.length !== slots.size) return 0;
  return capacities.length ? (requireEverySlot ? Math.min(...capacities) : Math.max(...capacities)) : 0;
}

function verifiedLectureCapacity(lecture: SourceRecord, strict = false): number {
  const evidence = lecture.capacityEvidence;
  const nativeListEvidence = evidence?.source === "studiomate_lecture_list_readback"
    && evidence.complete === true && /^[a-f0-9]{64}$/.test(cleanText(evidence.proofHash))
    && evidence.sourcePath === `/v2/staff/lectures?start_date=${lecture.date}&end_date=${lecture.date}&limit=100&page=1&sort_by_name=start_on&sort_by_type=asc&with=room%3Bdivision%3Bstaff.profile`;
  // Excel does not export group capacity. Keep native evidence separate from its nullable field.
  if (
    (evidence?.source === "studiomate_lecture_detail" || nativeListEvidence) &&
    /^\d+$/.test(cleanText(evidence.nativeLectureId)) &&
    evidence.sourceUrl === `https://arcpilates.studiomate.kr/lecture/detail?id=${evidence.nativeLectureId}` &&
    Number.isInteger(evidence.capacity) && evidence.capacity > 0 &&
    millis(evidence.capturedAt) > 0 &&
    millis(lecture.startAt) > 0 && millis(lecture.endAt) > 0 &&
    millis(evidence.startAt) === millis(lecture.startAt) &&
    millis(evidence.endAt) === millis(lecture.endAt) &&
    ["studioId", "date", "title", "staffName", "roomName"].every(
      (key) => cleanText(lecture[key]) && cleanText(evidence[key]) === cleanText(lecture[key]),
    )
  ) return evidence.capacity;
  if (strict) return Number.isInteger(lecture.capacity) && lecture.capacity > 0 ? lecture.capacity : 0;
  return positiveInteger(lecture.capacity);
}

function bookingOccurrenceKey(booking: SourceRecord): string {
  const date = dateKey(booking.lectureDate);
  const start = millis(booking.lectureStartAt) || cleanText(booking.startTime);
  const staff = cleanText(booking.staffId || booking.staffName).replace(/\s+/g, "");
  const member = memberIdentity(booking);
  return date && start && member ? [date, start, staff, member].join("|") : "";
}

function bookingSourcePriority(booking: SourceRecord): number {
  const id = cleanText(booking.bookingId || booking.id);
  if (id.startsWith("usage_booking_")) return 1;
  if (id.startsWith("excel_booking_")) return 2;
  if (id.startsWith("excel_") || id.startsWith("usage_")) return 3;
  return 0;
}

function memberIdentity(item: SourceRecord): string {
  const phone = normalizePhone(item.memberPhone || item.phone);
  if (phone) return `phone:${phone}`;
  const memberId = cleanText(item.memberId || item.id);
  if (memberId) return `member:${memberId}`;
  const name = cleanText(item.memberName || item.name).replace(/\s+/g, "");
  return name ? `name:${name}` : "";
}

function addSetValue(map: Map<string, Set<string>>, key: string, value: string): void {
  const rows = map.get(key) || new Set<string>();
  rows.add(value);
  map.set(key, rows);
}

function addScheduleMember(map: ScheduleMembers, date: string, memberKey: string, item: SourceRecord): void {
  const members = map.get(date) || new Map<string, SourceRecord[]>();
  const records = members.get(memberKey) || [];
  records.push(item);
  members.set(memberKey, records);
  map.set(date, members);
}

function mergeScheduleMembers(
  ...sources: Array<Map<string, SourceRecord[]> | undefined>
): Map<string, SourceRecord[]> {
  const merged = new Map<string, SourceRecord[]>();
  for (const source of sources) {
    for (const [memberKey, records] of source || []) {
      merged.set(memberKey, [...(merged.get(memberKey) || []), ...records]);
    }
  }
  return merged;
}

function correctionMemberId(rows: SourceRecord[], corrections?: Map<string, SourceRecord[]>, isProfile = false) {
  if (!corrections?.size) return null;
  const nativeIds = new Set(rows.map(row => rosterMemberId(row, isProfile))
    .filter((id): id is string => Boolean(id && /^[1-9]\d{0,15}$/.test(id))));
  if (nativeIds.size) {
    const [id] = nativeIds;
    return nativeIds.size === 1 && corrections.has(id) ? id : null;
  }
  const phones = new Set(rows.map(row => normalizePhone(row.memberPhone || row.phone)).filter(phone => /^010\d{8}$/.test(phone)));
  if (phones.size !== 1) return null;
  const matches = [...corrections].filter(([, claims]) => claims.some(row => phones.has(normalizePhone(row.memberPhone))));
  return matches.length === 1 ? matches[0][0] : null;
}

function splitCorrectionSeats(source: Map<string, SourceRecord[]> | undefined,
  corrections?: Map<string, SourceRecord[]>, isProfile = false) {
  const ordinary = new Map<string, SourceRecord[]>();
  const corrected = new Map<string, SourceRecord[]>();
  for (const [key, rows] of source || []) {
    const id = correctionMemberId(rows, corrections, isProfile);
    if (id) corrected.set(id, [...(corrected.get(id) || []), ...rows]);
    else ordinary.set(key, rows);
  }
  return { ordinary, corrected };
}

function rosterMemberId(item: SourceRecord, isProfile = false): string | null {
  const phone = normalizePhone(item.memberPhone || item.phone);
  return (
    [item.studiomateMemberId, item.evidence?.studiomateMemberId, item.memberId, isProfile ? item.id : null]
      .map(cleanText)
      .find((id) => id && !/^(excel_|usage_)/i.test(id) && (!phone || normalizePhone(id) !== phone)) || null
  );
}

function inRange(value: unknown, startDate: string, endDate: string): boolean {
  const date = dateKey(value);
  return Boolean(date && date >= startDate && date <= endDate);
}

function dateKey(value: unknown): string {
  const text = typeof value === "string" ? cleanText(value) : "";
  const match = text.match(/^(20\d{2})[-./]?(\d{2})[-./]?(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const timestamp = millis(value);
  return timestamp
    ? new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(timestamp))
    : "";
}

function normalizePhone(value: unknown): string {
  const digits = cleanText(value).replace(/\D/g, "");
  return /^8210\d{8}$/.test(digits) ? `0${digits.slice(2)}` : digits;
}

function positiveInteger(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function millis(value: unknown): number {
  if (!value) return 0;
  if (typeof (value as SourceRecord).toMillis === "function") return Number((value as SourceRecord).toMillis()) || 0;
  if (typeof (value as SourceRecord).toDate === "function")
    return Number((value as SourceRecord).toDate()?.getTime?.()) || 0;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function cleanText(value: unknown): string {
  return String(value || "").trim();
}
