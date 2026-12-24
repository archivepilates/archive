// Keep the same definitions as the historical monthly export and manual backfill.
type Row = FirebaseFirestore.DocumentData;
export function monthKey(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = googleSerialDateKey(value);
    return date ? date.slice(0, 7) : "";
  }
  const text = String(value || "").trim();
  const monthOnly = text.match(/^(20\d{2})[-./년\s]+(\d{1,2})\s*월?$/);
  if (monthOnly) return `${monthOnly[1]}-${monthOnly[2].padStart(2, "0")}`;
  const date = dateKey(text);
  return date ? date.slice(0, 7) : text;
}

export function dateKey(value: unknown) {
  if (value == null || value === "") return "";
  if (typeof value === "number" && Number.isFinite(value)) return googleSerialDateKey(value);
  const text = String(value).trim();
  const matched = text.match(/(20\d{2})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/);
  return matched ? `${matched[1]}-${matched[2].padStart(2, "0")}-${matched[3].padStart(2, "0")}` : "";
}

function googleSerialDateKey(value: number) {
  if (value < 20000 || value > 90000) return "";
  const date = new Date(Math.round((value - 25569) * 86400 * 1000));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function stringValue(value: unknown) {
  return value == null ? "" : String(value).trim();
}

export function summarizeBookingMemberMetric(month: string, bookings: Row[], ticketMemberCount: number) {
  const deduped = dedupeBookings(bookings);
  const activeMembers = new Set();
  const attendedMembers = new Set();
  let excludedCancelOrSupersededRows = 0;
  let nonReservationRows = 0;
  let instructorLessonRows = 0;
  let activeReservationRows = 0;
  let attendedRows = 0;
  let absentRows = 0;

  for (const booking of deduped) {
    if (isCancelledOrSupersededBooking(booking)) {
      excludedCancelOrSupersededRows += 1;
      continue;
    }
    if (isInstructorLessonBooking(booking)) {
      instructorLessonRows += 1;
      continue;
    }
    if (!isActiveReservationBooking(booking)) {
      nonReservationRows += 1;
      continue;
    }
    const memberKey = bookingMemberKey(booking);
    if (!memberKey) continue;
    activeReservationRows += 1;
    activeMembers.add(memberKey);
    if (String(booking.attendanceStatus || "").toLowerCase() === "attended") {
      attendedRows += 1;
      attendedMembers.add(memberKey);
    }
    if (["absent", "no_show"].includes(String(booking.attendanceStatus || "").toLowerCase())) absentRows += 1;
  }

  return {
    월: month,
    수강권보유회원수: Number.isInteger(ticketMemberCount) && ticketMemberCount >= 0 ? ticketMemberCount : null,
    예약이용회원수: activeMembers.size,
    출석회원수: attendedMembers.size,
    원본예약행수: bookings.length,
    정규화예약건수: deduped.length,
    중복정리행수: Math.max(0, bookings.length - deduped.length),
    취소제외행수: excludedCancelOrSupersededRows,
    비예약제외행수: nonReservationRows,
    강사레슨제외행수: instructorLessonRows,
    유효예약행수: activeReservationRows,
    출석예약행수: attendedRows,
    결석예약행수: absentRows,
    산출원천: "bookings",
    산출기준: "전화번호 우선 고유회원, 취소/시간변경 중복/강사레슨 제외",
  };
}

function dedupeBookings(bookings: Row[]) {
  const byKey = new Map<string, Row>();
  for (const booking of bookings) {
    const key = bookingCanonicalKey(booking);
    const previous = byKey.get(key);
    if (!previous || bookingPriority(booking) > bookingPriority(previous)) byKey.set(key, booking);
  }
  return [...byKey.values()];
}

function bookingCanonicalKey(booking: Row) {
  return [
    stringValue(booking.canonicalBookingKey || booking.bookingCanonicalKey),
    stringValue(booking.memberId || booking.studioMateMemberId),
    normalizePhone(booking.memberPhone || booking.phone),
    normalizeName(booking.memberName || booking.name),
    stringValue(booking.lectureDate),
    startTimeText(booking),
    normalizeName(booking.staffId || booking.staffName),
    normalizeName(booking.title || booking.lessonTitle || booking.ticketName),
  ]
    .filter(Boolean)
    .join("|");
}

function bookingPriority(booking: Row) {
  const status = String(booking.appStatus || "").toLowerCase();
  const attendance = String(booking.attendanceStatus || "").toLowerCase();
  let score = 0;
  if (status === "reserved") score += 80;
  if (attendance === "attended") score += 40;
  if (attendance === "absent") score += 20;
  if (!isGeneratedFallbackId(booking.id || booking.bookingId)) score += 8;
  if (!isCancelledOrSupersededBooking(booking)) score += 8;
  score += Math.min(7, Math.floor(timestampMs(booking.updatedAt || booking.importedAt || booking.syncedAt) / 10 ** 12));
  return score;
}

function isCancelledOrSupersededBooking(booking: Row) {
  const text = [
    booking.appStatus,
    booking.attendanceStatus,
    booking.status,
    booking.sourceStatus,
    booking.importStatus,
    booking.syncStatus,
    booking.excludedReason,
    booking.supersededBy,
    booking.canonicalStatus,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return /cancel|cancelled|canceled|deleted|removed|superseded|duplicate|rescheduled_duplicate|취소|삭제|제외|중복/.test(text) || text.includes("late_cancel");
}

function isActiveReservationBooking(booking: Row) {
  const appStatus = String(booking.appStatus || "").toLowerCase();
  const attendanceStatus = String(booking.attendanceStatus || "").toLowerCase();
  if (appStatus === "reserved") return true;
  if (!appStatus && ["attended", "absent"].includes(attendanceStatus)) return true;
  return false;
}

function isInstructorLessonBooking(booking: Row) {
  const text = [
    booking.title,
    booking.lessonTitle,
    booking.ticketName,
    booking.lessonType,
    booking.classType,
    booking.ticketClassType,
    booking.memo,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return /강사\s*레슨|강사레슨|staff\s*lesson|instructor\s*lesson/.test(text);
}

function bookingMemberKey(booking: Row) {
  const phone = normalizePhone(booking.memberPhone || booking.phone);
  if (phone) return `phone:${phone}`;
  const memberId = stringValue(booking.memberId || booking.studioMateMemberId);
  if (memberId) return `member:${memberId}`;
  const name = normalizeName(booking.memberName || booking.name);
  return name ? `name:${name}` : "";
}

function isGeneratedFallbackId(value: unknown) {
  return /^(excel_|excel_booking_|usage_booking_|booking_fallback_)/.test(String(value || ""));
}

function startTimeText(booking: Row) {
  const direct = stringValue(booking.startTime || booking.lectureStartTime || booking.time);
  if (direct) return direct.replace(/\s+/g, "");
  const timestamp = stringValue(booking.lectureStartAt || booking.startsAt || booking.startAt);
  const matched = timestamp.match(/T(\d{2}):(\d{2})/);
  return matched ? `${matched[1]}:${matched[2]}` : "";
}

function normalizePhone(value: unknown) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 9 && digits.startsWith("10")) return `0${digits}`;
  if (digits.length === 10 && digits.startsWith("10")) return `0${digits}`;
  if (digits.length === 11 && digits.startsWith("010")) return digits;
  if (digits.length > 11 && digits.endsWith("10")) return digits;
  return digits;
}

function normalizeName(value: unknown) {
  return String(value || "").trim().replace(/\s+/g, "").toLowerCase();
}

export function nextMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthNumber, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function timestampMs(value: unknown) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value === 'object' && '_seconds' in value) return Number(value._seconds) * 1000;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : 0;
}

const METRIC_FIELDS = ["수강권보유회원수", "예약이용회원수", "출석회원수"];

export function metricMonths(snapshot: {월별회원지표?: Row[]; summary?: Row[]}, currentMonth: string, requested: string[] = []) {
  const valid = (month: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(month) && month >= "2025-01" && month <= currentMonth;
  if (requested.length) {
    if (requested.some((month) => !valid(month))) throw new Error("Invalid or future metric month");
    return [...new Set(requested)].sort();
  }
  const [year, number] = currentMonth.split("-").map(Number);
  const previousMonth = new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
  const existing = new Map((snapshot.월별회원지표 || []).map((row) => [monthKey(row.월), row]));
  return [...new Set([currentMonth, previousMonth, ...(snapshot.summary || []).map((row) => monthKey(row.월 || row.기준월))])]
    .filter(valid)
    .filter((month) => month >= previousMonth || !METRIC_FIELDS.every((field) => Number.isInteger(existing.get(month)?.[field]) && existing.get(month)?.[field] >= 0))
    .sort();
}

export function ticketMemberCounts(values: unknown[][], months: string[]) {
  const [headers, ...rows] = values || [];
  const monthIndex = headers?.indexOf("기준월");
  const countIndex = headers?.indexOf("회원수");
  const listIndex = headers?.indexOf("회원목록");
  if ([monthIndex, countIndex, listIndex].some((index) => index == null || index < 0)) throw new Error("Ticket-member sheet required columns missing");
  const wanted = new Set(months);
  const result = new Map<string, number>();
  for (const row of rows) {
    const month = monthKey(row[monthIndex]);
    if (!wanted.has(month)) continue;
    if (result.has(month)) throw new Error(`Duplicate ticket-member month: ${month}`);
    const raw = row[countIndex];
    const count = raw === "" || raw == null ? null : Number(raw);
    const members = String(row[listIndex] || "").split(/\s*,\s*/).map((item) => item.trim()).filter(Boolean);
    const phones = members.map((item) => item.match(/01\d[-\d\s)]{7,}/)?.[0]?.replace(/\D/g, "") || "");
    if (count == null || !Number.isInteger(count) || count < 0 || phones.some((phone) => !/^01\d{8,9}$/.test(phone)) || new Set(phones).size !== count || members.length !== count) {
      throw new Error(`Ticket-member count/list mismatch: ${month}`);
    }
    result.set(month, count);
  }
  for (const month of months) if (!result.has(month)) throw new Error(`Ticket-member source month missing: ${month}`);
  return result;
}

export function mergeMetricRows(currentRows: Row[] | undefined, rows: Row[]) {
  const replacements = new Map(rows.map((row) => [row.월, row]));
  const merged = new Map((currentRows || []).map((row) => [monthKey(row.월), row]));
  for (const [month, row] of replacements) merged.set(month, row);
  return [...merged.values()].sort((a, b) => monthKey(a.월).localeCompare(monthKey(b.월)));
}

export function freshMetricRows(currentRows: Row[] | undefined, rows: Row[]) {
  const existing = new Map((currentRows || []).map((row) => [monthKey(row.월), row]));
  return rows.filter((row) => {
    const previous = Date.parse(existing.get(row.월)?.집계시각 || "");
    const incoming = Date.parse(row.집계시각 || "");
    return !Number.isFinite(previous) || !Number.isFinite(incoming) || previous <= incoming;
  });
}
