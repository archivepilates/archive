import assert from "node:assert/strict";
import test from "node:test";
import "./instructor-lesson-internal-roster.test";
import { hasInstructorRoundCorrectionClaim } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonRoundCorrection";
import {
  buildInstructorLessonScheduleSummaries,
  type InstructorLessonScheduleSummary,
} from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonSchedule";

const date = "2026-09-19";
const range = { startDate: date, endDate: "2026-09-20" };

function holder(index: number, lessonDate = date) {
  return {
    id: `profile-${index}`,
    memberId: `member-${index}`,
    name: `Member ${index}`,
    phone: `0102345${String(index).padStart(4, "0")}`,
    activeTicketNames: ["강사레슨 (2T)"],
    activeTickets: [{ name: "강사레슨 (2T)", availableFrom: lessonDate }],
  };
}

function registration(index: number, status = "completed", lessonDate = date) {
  const member = holder(index);
  return {
    id: `registration-${index}`,
    memberName: member.name,
    memberPhone: member.phone,
    lessonDate,
    status,
    operatorChecks: { paymentConfirmed: true, seatConfirmed: true },
  };
}

function booking(index: number, startTime = "13:00") {
  const member = holder(index);
  return {
    id: `booking-${index}-${startTime}`,
    memberId: member.memberId,
    memberName: member.name,
    memberPhone: member.phone,
    lectureDate: date,
    startTime,
    staffId: "staff-a",
    ticketName: "강사레슨 (2T)",
    appStatus: "reserved",
  };
}

function rosterOf(summary: InstructorLessonScheduleSummary) {
  assert.ok(summary.roster);
  assert.equal(summary.roster.length, summary.occupiedCount);
  assert.equal(new Set(summary.roster.map((row) => row.memberKey)).size, summary.occupiedCount);
  for (const row of summary.roster) {
    assert.ok(row.memberName.trim());
    assert.deepEqual(
      Object.keys(row).sort(),
      ["memberId", "memberKey", "memberName", "issuedTicketVerified", ...(row.registrationId ? ["registrationId"] : [])].sort(),
    );
  }
  return summary.roster;
}

const correctionNow = Date.parse("2026-09-18T00:10:00.000Z");
function correctionRow(to = range.endDate) {
  const registrationId = "ilr_0123456789abcdef01234567";
  const orderNo = "209901010000001";
  const itemNo = orderNo + "-001";
  const memberId = "123";
  const ticketId = "456";
  return { ...registration(1, "action_required"), id: registrationId, registrationId, studioId: "5330",
    externalOrderReviewRequired: true, source: { type: "imweb_paid_order", sourceId: orderNo, itemNo },
    externalOrder: { orderNo, itemNo, lessonDate: date, registrationId },
    evidence: { studiomateMemberId: memberId, ticketId },
    steps: { member: { status: "verified" }, ticket: { status: "verified" }, confirmation: { status: "verified" } },
    roundCorrection: { policy: "imweb_instructor_round_correction_v1", status: "verified", registrationId,
      studioId: "5330", orderNo, itemNo, fromLessonDate: date, toLessonDate: to,
      sourceFingerprint: "a".repeat(64), memberId, ticketId, verifiedAt: "2026-09-18T00:00:00.000Z" } };
}

test("only fresh exchange evidence excludes the old registration, never an independent booking or holder", () => {
  const to = range.endDate;
  const oldRow = correctionRow();
  const { memberId } = oldRow.roundCorrection;
  function read(row = oldRow, bookings: ReturnType<typeof booking>[] = [], now = correctionNow) {
    return buildInstructorLessonScheduleSummaries({ ...range, studioId: "5330", now, officialDates: [date, to],
      lectures: [{ id: "old-slot", date, title: "강사레슨", startAt: date + "T13:00:00+09:00" }],
      registrations: [row], bookings, ticketHolders: [{ ...holder(1, to), memberId }] });
  }
  const [before, after] = read();
  assert.equal(before.occupiedCount, 0);
  assert.equal(before.verifiedRegistrationCount, 0);
  assert.equal(before.waitlistPromotionCapacity, 10);
  assert.equal(after.occupiedCount, 1);
  assert.equal(after.roster?.[0]?.memberId, memberId);
  assert.equal(after.roster?.[0]?.canCancel, false);
  assert.equal(after.roster?.[0]?.issuedTicketVerified, true);
  assert.equal(after.roster?.[0]?.registrationId, undefined);
  assert.equal(read(oldRow, [booking(1)])[0].occupiedCount, 1);
  assert.equal(read(oldRow, [], correctionNow + 46 * 60_000)[0].occupiedCount, 1);
  const [oldWithNative] = buildInstructorLessonScheduleSummaries({ ...range, studioId: "5330", now: correctionNow,
    registrations: [oldRow], bookings: [{ ...booking(1), memberId }], ticketHolders: [holder(2)] });
  assert.equal(oldWithNative.occupiedCount, 2);
  assert.ok(oldWithNative.roster?.some(row => row.memberId === memberId));
  const [oldWithHolder] = buildInstructorLessonScheduleSummaries({ ...range, studioId: "5330", now: correctionNow,
    registrations: [oldRow], ticketHolders: [{ ...holder(1), memberId }] });
  assert.equal(oldWithHolder.ticketHolderCount, 1);
  assert.equal(oldWithHolder.occupiedCount, 1);
  for (const patch of [{ ticketId: "678" }, { status: "source_changed" }, { registrationId: "wrong" },
    { toLessonDate: "2026-02-31" }, { fromLessonDate: to }, { sourceFingerprint: "unverified" }]) {
    const stale = { ...oldRow, roundCorrection: { ...oldRow.roundCorrection, ...patch } };
    assert.equal(read(stale)[0].occupiedCount, 1);
  }
  const customer = { studioId: "5330", lessonDate: to, memberPhone: oldRow.memberPhone };
  const normalize = (value: unknown) => String(value).replace(/\D/g, "");
  assert.equal(hasInstructorRoundCorrectionClaim([oldRow], customer, normalize), true);
  assert.equal(hasInstructorRoundCorrectionClaim([oldRow], { ...customer, memberPhone: "01011112222" }, normalize), false);
  assert.equal(hasInstructorRoundCorrectionClaim([oldRow], { ...customer, lessonDate: date }, normalize), false);
  assert.equal(hasInstructorRoundCorrectionClaim([{ ...oldRow, roundCorrection: { ...oldRow.roundCorrection, status: "source_changed" } }], customer, normalize), true);
});

test("a destination-only correction takes the last seat before and after its native mirror arrives", () => {
  const to = range.endDate;
  const oldRow = correctionRow();
  const { memberId } = oldRow.roundCorrection;
  const bookings = Array.from({ length: 9 }, (_, i) => ({ ...booking(i + 2), lectureDate: to }));
  const input = { startDate: to, endDate: to, studioId: "5330", now: correctionNow,
    lectures: [{ date: to, title: "강사레슨", startAt: to + "T13:00:00+09:00" }],
    registrations: [], correctionRegistrations: [oldRow, oldRow], bookings };
  const [pending] = buildInstructorLessonScheduleSummaries(input);
  assert.equal(pending.countSource, "bookings");
  assert.equal(pending.occupiedCount, 10);
  assert.equal(pending.waitlistPromotionCapacity, 0);
  assert.equal(pending.registrationCount, 0);
  assert.equal(pending.ticketHolderCount, 0);
  assert.equal(pending.roster?.length, 10);
  const unmirrored = pending.roster?.find(row => row.memberId === memberId);
  assert.equal(unmirrored?.issuedTicketVerified, false);
  assert.equal(unmirrored?.canCancel, false);
  assert.equal(unmirrored?.registrationId, undefined);

  const [mirrored] = buildInstructorLessonScheduleSummaries({ ...input,
    bookings: [...bookings, { ...booking(1), lectureDate: to, memberId, memberPhone: "" }],
    ticketHolders: [{ ...holder(1, to), memberId, phone: "" }] });
  assert.equal(mirrored.countSource, "bookings");
  assert.equal(mirrored.occupiedCount, 10);
  assert.equal(mirrored.waitlistPromotionCapacity, 0);
  assert.equal(mirrored.roster?.length, 10);
  const confirmed = mirrored.roster?.find(row => row.memberId === memberId);
  assert.equal(confirmed?.memberKey, unmirrored?.memberKey);
  assert.equal(confirmed?.issuedTicketVerified, true);
  assert.equal(confirmed?.canCancel, false);
  assert.equal(confirmed?.registrationId, undefined);

  const [stale] = buildInstructorLessonScheduleSummaries({ ...input, now: correctionNow + 46 * 60_000 });
  assert.equal(stale.waitlistPromotionCapacity, 0);
  const [changed] = buildInstructorLessonScheduleSummaries({ ...input,
    correctionRegistrations: [{ ...oldRow, roundCorrection: { ...oldRow.roundCorrection, status: "source_changed" } }] });
  assert.equal(changed.waitlistPromotionCapacity, 0);
  assert.equal(changed.roster?.find(row => row.memberId === memberId)?.canCancel, false);
  const [differentStudio] = buildInstructorLessonScheduleSummaries({ ...input, studioId: "another-studio" });
  assert.equal(differentStudio.waitlistPromotionCapacity, 1);
  assert.equal(differentStudio.roster?.some(row => row.memberId === memberId), false);
});

test("ten ticket holders produce ten roster rows even with nine registrations and eleven bookings", () => {
  const ticketHolders = Array.from({ length: 10 }, (_, index) => holder(index));
  ticketHolders[9].name = "";
  const [summary] = buildInstructorLessonScheduleSummaries({
    ...range,
    ticketHolders: [...ticketHolders, holder(0)],
    bookings: Array.from({ length: 11 }, (_, index) => booking(index)),
    registrations: Array.from({ length: 9 }, (_, index) => registration(index)),
  });
  const roster = rosterOf(summary);

  assert.equal(summary.countSource, "tickets");
  assert.equal(summary.occupiedCount, 10);
  assert.equal(summary.ticketHolderCount, 10);
  assert.equal(summary.bookingMemberCount, 11);
  assert.equal(summary.registrationCount, 9);
  assert.deepEqual(
    roster.map((row) => row.memberId),
    ticketHolders.map((row) => row.memberId),
  );
  assert.equal(roster[9].memberName, "이름 미확인");
  assert.equal(roster[9].registrationId, undefined);
  assert.deepEqual(
    roster.slice(0, 9).map((row) => row.registrationId),
    Array.from({ length: 9 }, (_, index) => `registration-${index}`),
  );
});

test("booking roster uses canonical occurrences, dedupes sessions, and preserves inactive exclusions", () => {
  const real = booking(0);
  const fallback = { ...real, id: "excel_booking_duplicate", memberId: "excel_0", memberName: "Fallback" };
  const excluded = [
    { ...booking(1), appStatus: "cancelled" },
    { ...booking(2), active: false },
    { ...booking(3), archiveBooking: { isCanonical: false } },
    { ...booking(4), supersededByBookingId: "replacement" },
    { ...booking(5), sourceStatus: "missing_from_latest_reservation_import" },
    { ...booking(6), reconcileStatus: "stale" },
    { ...booking(7), sourceStatus: "duplicate" },
    { ...booking(8), sourceStatus: "lecture_deleted" },
    { ...booking(9), sourceStatus: "cancelled" },
    { ...booking(10), ticketName: "Other lesson" },
    { ...booking(11), lectureDate: "2026-10-01" },
  ];
  const [summary] = buildInstructorLessonScheduleSummaries({
    ...range,
    bookings: [fallback, real, booking(0, "14:10"), ...excluded],
    registrations: [registration(0, "processing"), registration(12)],
  });
  const roster = rosterOf(summary);

  assert.equal(summary.countSource, "bookings");
  assert.equal(summary.bookingMemberCount, 1);
  assert.equal(summary.registrationCount, 2);
  assert.equal(roster[0].memberId, real.memberId);
  assert.equal(roster[0].memberName, real.memberName);
  assert.equal(roster[0].registrationId, "registration-0");
});

test("ticket roster excludes date-matched synthetic members and uses only current ticket dates", () => {
  const summaries = buildInstructorLessonScheduleSummaries({
    ...range,
    ticketHolders: [
      holder(0),
      holder(0, "2026-09-20"),
      holder(1),
      holder(2),
      { ...holder(2), activeTickets: [...holder(2).activeTickets, ...holder(2).activeTickets] },
      { ...holder(3), activeTickets: [] },
      { ...holder(4), activeTicketNames: ["Other lesson"] },
      { ...holder(5, "2026-10-01"), instructorLessonDates: [date] },
    ],
    registrations: [
      { ...registration(0), newMemberSimulation: true },
      { ...registration(1), evidence: { newMemberSimulation: true } },
      registration(2, "cancelled"),
    ],
  });

  assert.deepEqual(
    summaries.map((summary) => summary.date),
    [date, "2026-09-20"],
  );
  assert.deepEqual(
    rosterOf(summaries[0]).map((row) => row.memberId),
    ["member-2"],
  );
  assert.equal(summaries[0].registrationCount, 0);
  assert.equal(summaries[0].roster?.[0].registrationId, undefined);
  assert.deepEqual(
    rosterOf(summaries[1]).map((row) => row.memberId),
    ["member-0"],
  );
});

test("registration fallback retains existing eligible statuses and excludes cancelled and synthetic rows", () => {
  const statuses = ["queued", "processing", "completed", "failed", "needs_review"];
  const [summary] = buildInstructorLessonScheduleSummaries({
    ...range,
    registrations: [
      ...statuses.map((status, index) => registration(index, status)),
      registration(0, "queued"),
      registration(5, " CANCELLED "),
      registration(6, "canceled"),
      registration(7, "rejected"),
      { ...registration(8), newMemberSimulation: true },
      { ...registration(9), evidence: { newMemberSimulation: true } },
      registration(10, "completed", "2026-10-01"),
      { registrationId: "registration-anonymous", lessonDate: date, status: "queued",
        operatorChecks: { paymentConfirmed: true, seatConfirmed: true } },
    ],
  });
  const roster = rosterOf(summary);

  assert.equal(summary.countSource, "registrations");
  assert.equal(summary.registrationCount, 6);
  assert.deepEqual(
    roster.map((row) => row.registrationId),
    [...statuses.map((_, index) => `registration-${index}`), "registration-anonymous"],
  );
  assert.ok(roster.every((row) => row.memberId === null));
  assert.equal(roster[5].memberName, "이름 미확인");
});

test("registration correlation uses normalized identity and date, not a shared name", () => {
  const [summary] = buildInstructorLessonScheduleSummaries({
    ...range,
    ticketHolders: [holder(0), holder(1), holder(2), holder(3)],
    registrations: [
      { ...registration(0, "failed"), memberPhone: "+82 10-2345-0000" },
      { ...registration(4), memberName: holder(1).name },
      registration(2, "completed", "2026-09-20"),
      registration(3, "rejected"),
    ],
  });
  const roster = rosterOf(summary);

  assert.equal(roster[0].registrationId, "registration-0");
  assert.ok(roster.slice(1, 4).every((row) => row.registrationId === undefined));
  assert.equal(roster[4].registrationId, "registration-4");
  assert.equal(summary.occupiedCount, 5);
});

test("ambiguous registration ids do not select an arbitrary registration", () => {
  const [summary] = buildInstructorLessonScheduleSummaries({
    ...range,
    ticketHolders: [holder(0)],
    registrations: [registration(0), { ...registration(0), id: "registration-other" }],
  });

  assert.equal(summary.registrationCount, 1);
  assert.equal(rosterOf(summary)[0].registrationId, undefined);
});

test("roster exposes only display fields and an opaque stable key, never phone or raw evidence", () => {
  const input = {
    ...range,
    ticketHolders: [{ ...holder(0), email: "private@example.invalid", memo: "PRIVATE_MEMO" }],
    registrations: [{ ...registration(0), evidence: { privateAnswer: "PRIVATE_ANSWER" } }],
  };
  const before = JSON.stringify(input);
  const [summary] = buildInstructorLessonScheduleSummaries(input);
  const roster = rosterOf(summary);
  const json = JSON.stringify(roster);

  assert.match(roster[0].memberKey, /^member:[a-f0-9]{64}$/);
  assert.ok(!json.includes(holder(0).phone));
  assert.doesNotMatch(json, /phone|email|memo|evidence|PRIVATE_|example\.invalid/i);
  assert.equal(JSON.stringify(input), before);
  const [normalized] = buildInstructorLessonScheduleSummaries({
    ...range,
    ticketHolders: [{ ...holder(0), phone: "+82 10-2345-0000" }],
  });
  assert.equal(rosterOf(normalized)[0].memberKey, roster[0].memberKey);
});

test("member ids come from real profile or resolved member identifiers, not booking or registration ids", () => {
  const [tickets] = buildInstructorLessonScheduleSummaries({
    ...range,
    ticketHolders: [
      { ...holder(0), memberId: "", id: "real-profile" },
      { ...holder(1), memberId: "excel_member", id: "excel_profile", name: "" },
      { ...holder(2), memberId: "", id: "excel_anonymous" },
      { ...holder(3), memberId: "alphabetic-id", phone: "" },
    ],
    registrations: [{ ...registration(1), evidence: { studiomateMemberId: "resolved-member" } }],
  });
  const ticketRoster = rosterOf(tickets);
  assert.deepEqual(
    ticketRoster.map((row) => row.memberId),
    ["real-profile", "resolved-member", null, "alphabetic-id"],
  );
  assert.equal(ticketRoster[1].memberName, "Member 1");

  const [bookings] = buildInstructorLessonScheduleSummaries({
    ...range,
    bookings: [{ ...booking(0), memberId: "" }],
  });
  assert.equal(rosterOf(bookings)[0].memberId, null);
  const [registrations] = buildInstructorLessonScheduleSummaries({
    ...range,
    registrations: [registration(0), { ...registration(1), studiomateMemberId: "resolved-top-level" }],
  });
  assert.deepEqual(
    rosterOf(registrations).map((row) => row.memberId),
    [null, "resolved-top-level"],
  );
});

test("empty lecture schedules include an empty roster", () => {
  const [summary] = buildInstructorLessonScheduleSummaries({
    ...range,
    lectures: [{ date, title: "ARCHIVE METHOD" }],
  });

  assert.equal(summary.countSource, "none");
  assert.deepEqual(rosterOf(summary), []);
});

test("two seats from a joint paid order move once each; native discrepancies are still visible", () => {
  const to = range.endDate;
  const key = "b".repeat(64);
  const base = correctionRow();
  const rows = [1, 2].map(index => {
    const registrationId = "ilr_" + String(index).repeat(24);
    const memberId = String(220 + index), ticketId = String(880 + index);
    return { ...base, ...registration(index, "action_required"), id: registrationId, registrationId, ticketPrice: 80_000,
      orderAllocation: { resolutionKey: key },
      externalOrder: { ...base.externalOrder, registrationId, attendeeResolutionKey: key, quantity: 2,
        paidAmount: 80_000, totalPaidAmount: 160_000 },
      evidence: { studiomateMemberId: memberId, ticketId },
      roundCorrection: { ...base.roundCorrection, registrationId, memberId, ticketId, attendeeResolutionKey: key } };
  });
  const input = { ...range, studioId: "5330", now: correctionNow, officialDates: [date, to], registrations: rows,
    lectures: [{ id: "destination", date: to, title: "강사레슨", startAt: to + "T13:00:00+09:00" }] };
  const [origin, destination] = buildInstructorLessonScheduleSummaries(input);
  assert.equal(origin.occupiedCount, 0);
  assert.equal(destination.occupiedCount, 2);
  assert.equal(destination.waitlistPromotionCapacity, 8);
  assert.deepEqual(destination.roster?.map(seat => seat.memberId).sort(), rows.map(row => row.evidence.studiomateMemberId));
  assert.ok(destination.roster?.every(seat => seat.canCancel === false && seat.registrationId === undefined));
  const [withOldBooking, withDuplicateDestination] = buildInstructorLessonScheduleSummaries({ ...input,
    bookings: [{ ...booking(1), memberId: rows[0].evidence.studiomateMemberId },
      { ...booking(2), lectureDate: to, memberId: rows[1].evidence.studiomateMemberId }],
    ticketHolders: [{ ...holder(2, to), memberId: rows[1].evidence.studiomateMemberId }],
  });
  assert.equal(withOldBooking.occupiedCount, 1);
  assert.equal(withDuplicateDestination.occupiedCount, 2);
  const [staleOrigin, staleDestination] = buildInstructorLessonScheduleSummaries({ ...input, now: correctionNow + 46 * 60_000 });
  assert.equal(staleOrigin.occupiedCount, 2);
  assert.equal(staleDestination.occupiedCount, 2);
  const invalid = { ...rows[0], externalOrder: { ...rows[0].externalOrder, totalPaidAmount: 80_000 } };
  assert.equal(buildInstructorLessonScheduleSummaries({ ...input, registrations: [invalid] })[0].occupiedCount, 1);
});

test("a verified CORE-only manual change retains the paid origin but maps the existing native pass to one new seat", () => {
  const to = range.endDate, row = correctionRow();
  const manual = { ...row, status: "completed", mode: "returning_member", lastError: null,
    operatorChecks: { paymentConfirmed: true, seatConfirmed: true }, externalOrderReviewRequired: false,
    ticketPrice: 80000, externalOrder: { ...row.externalOrder, paidAmount: 80000 },
    evidence: { ...row.evidence, ticketPaymentAmount: 80000 },
    roundCorrection: { ...row.roundCorrection, basis: "manual_native_date_with_original_paid_order_v1",
      approvalDigest: "c".repeat(64) },
  };
  const { memberId } = manual.roundCorrection;
  const ticketHolder = { ...holder(1, to), memberId };
  const roster = (record: Record<string, any>, bookings: ReturnType<typeof booking>[] = [], now = correctionNow) =>
    buildInstructorLessonScheduleSummaries({ ...range, studioId: "5330", now, officialDates: [date, to],
      lectures: [{ id: "target", date: to, title: "강사레슨", startAt: to + "T13:00:00+09:00" }],
      registrations: [record], bookings, ticketHolders: [ticketHolder] });
  const [origin, destination] = roster(manual);
  assert.equal(origin.occupiedCount, 0);
  assert.equal(destination.occupiedCount, 1);
  assert.equal(destination.roster?.[0].memberId, memberId);
  assert.equal(destination.roster?.[0].issuedTicketVerified, true);
  assert.equal(destination.roster?.[0].canCancel, false);
  assert.equal(destination.roster?.[0].registrationId, undefined);
  assert.equal(manual.lessonDate, date);
  assert.equal(roster(manual, [booking(1)])[0].occupiedCount, 1, "independent older booking is not hidden");
  assert.equal(roster(manual, [], correctionNow + 46 * 60_000)[0].occupiedCount, 1, "stale evidence is not enough");
  assert.equal(roster({ ...manual, roundCorrection: { ...manual.roundCorrection, approvalDigest: "" } })[0].occupiedCount, 1);
  assert.equal(roster({ ...manual, operatorChecks: { paymentConfirmed: false, seatConfirmed: true } })[0].occupiedCount, 1);
});
