import assert from "node:assert/strict";
import test from "node:test";
import { passRounds, privatePassColumn, privatePassOwners, readPrivatePass, trackPrivatePassUse, verifiedPass } from "../lib/private-pass-progress.mjs";
import { isCountablePrivateBooking } from "../lib/private-session-order-policy.mjs";

const native = (id, issue, total, remaining) => ({
  id, studio_id: 5330, member: { id: 1 }, member_id: 1,
  lecture: { course: { type: "P" } },
  user_ticket_id: issue, ticket_id: 800,
  user_ticket: { id: issue, member_id: 1, ticket_id: 800, ticket: { type: "T", available_class_type: "P", id: 800, title: "테스트 10회" },
    max_coupon: total, remaining_coupon: remaining, is_shared: 0 },
});
function source(input) {
  return { 예약ID: String(input.id), 수강권전체횟수: input.user_ticket.max_coupon,
    수강권잔여횟수: input.user_ticket.remaining_coupon, 프라이빗발급키: privatePassColumn(input) };
}
function booking(id, issue, total, remaining) {
  const item = { bookingId: String(id), sourceBookingId: String(id), memberId: "1", studioId: "5330",
    lessonType: "private", emergencySource: "studiomate_reservation_excel", emergencyImportHash: "test",
    appStatus: "reserved", attendanceStatus: "attended" };
  item.privatePass = readPrivatePass(source(native(id, issue, total, remaining)), item);
  return item;
}
function row(id, issue, total, remaining, status = "attended") {
  const item = booking(id, issue, total, remaining);
  return { bookingId: item.bookingId, memberId: "1", startsAt: id, syncedAt: 100, pass: verifiedPass(item), status };
}

test("exact binding survives spreadsheet numbers and recomputation; neither product nor display name is a pass", () => {
  const input = native(11, 77, 10, 0);
  const item = booking(11, 77, 10, 0);
  const imported = readPrivatePass({ ...source(input), 수강권전체횟수: "10.0", 수강권잔여횟수: "0.0" }, item);
  assert.equal(imported.remaining, 0);
  assert.deepEqual(imported, verifiedPass(item));
  assert.equal(imported.key, row(12, 77, 10, 0).pass.key);
  assert.notEqual(imported.key, row(12, 78, 10, 0).pass.key);
  for (const patch of [{ memberId: "2" }, { bookingId: "12" }, { studioId: "2" }, { lessonType: "group" },
    { memberId: "excel_1" }, { bookingId: "usage_booking_11" }]) {
    assert.equal(readPrivatePass(source(input), { ...item, ...patch }), null);
    assert.equal(verifiedPass({ ...item, ...patch }), null);
  }
  for (const patch of [{ 프라이빗발급키: "" }, { 수강권전체횟수: 0 }, { 수강권잔여횟수: "" },
    { 수강권잔여횟수: 4 }, { 예약ID: "" }]) assert.equal(readPrivatePass({ ...source(input), ...patch }, item), null);
});

test("missing, conflicting, shared, period, or incomplete pass evidence cannot become a count pass", () => {
  const original = native(11, 77, 10, 4);
  for (const patch of [{ member_id: 7 }, { user_ticket_id: 4 }, { deleted_at: "removed" },
    { user_ticket: { ...original.user_ticket, member_id: 5 } },
    { ticket_id: 999 }, { user_ticket_id: undefined },
    { user_ticket: { ...original.user_ticket, is_shared: 1 } },
    { user_ticket: { ...original.user_ticket, ticket: { type: "period" } } },
    { lecture: { course: { type: "G" } } }]) {
    assert.equal(privatePassColumn({ ...original, ...patch }), "");
  }
  for (const balance of [null, "", -1, 11, 2.5, "nan"]) assert.equal(booking(11, 77, 10, balance).privatePass, null);
});

test("native list has no owner fields: a pass used by another member on any page invalidates the whole group", () => {
  const index = new Map();
  const rows = [1, 1, 2, 1].map((member, i) => {
    const b = native(11 + i, 88, 10, 7);
    b.member.id = member;
    delete b.member_id;
    delete b.user_ticket.is_shared;
    delete b.user_ticket.member_id;
    assert.equal(privatePassColumn(b), "");
    const row = { 프라이빗발급키: privatePassColumn(b, new Map([[88, { member, studio: 5330, product: 800, remaining: 7 }]])) };
    assert.ok(row.프라이빗발급키);
    trackPrivatePassUse(index, b, row);
    return row;
  });
  assert.ok(rows.every(row => !row.프라이빗발급키));
});

test("private owner requires complete roster, unique nonshared issue, class and balance", () => {
  const b = native(11, 88, 10, 7);
  delete b.user_ticket.member_id;
  delete b.user_ticket.is_shared;
  delete b.user_ticket.ticket.available_class_type;
  const pass = { userTicketId: "88", productId: "800", sourceClass: "P", type: "T",
    shared: false, ownerVerified: true, remainingCount: 7 };
  const lookup = (...items) => privatePassOwners({ coverage: { complete: true, stabilityCheck: "all_pages_rechecked" },
    profiles: [{ studioId: "5330", memberId: "1", activeTickets: items }] });
  assert.ok(privatePassColumn(b, lookup(pass)));
  assert.equal(privatePassColumn(b, lookup(pass, pass)), "");
  assert.equal(privatePassColumn(b, privatePassOwners({})), "");
  for (const change of [{ shared: true }, { ownerVerified: false }, { sourceClass: "G" }, { remainingCount: 6 },
    { type: "P" }, { productId: "3" }]) assert.equal(privatePassColumn(b, lookup({ ...pass, ...change })), "");
  b.user_ticket.ticket.available_class_type = "G";
  assert.equal(privatePassColumn(b, lookup(pass)), "");
});

test("two inconsistent balances in a single traversal invalidate every row before Excel", () => {
  const index = new Map();
  const rows = [7, 8, 7].map((remaining, i) => {
    const b = native(11 + i, 88, 10, remaining);
    const row = source(b);
    trackPrivatePassUse(index, b, row);
    return row;
  });
  assert.ok(rows.every(r => !r.프라이빗발급키));
});

test("renewal, alternating passes and a change from 10 to 20 each have separate round sequences", () => {
  const rows = [row(1, 21, 10, 8), row(2, 22, 10, 9), row(3, 21, 10, 8),
    row(4, 23, 20, 19), row(5, 23, 20, 19, "reserved"), row(6, 21, 10, 8, "reserved")];
  const result = passRounds(rows);
  assert.deepEqual(rows.map(r => result.get(r.bookingId)), [1, 1, 2, 1, 2, 3]);
  assert.equal(rows[4].pass.remaining, 19);
});

test("a pending reservation with no pass only blocks later projections of its own member", () => {
  const attended = row(1, 21, 10, 9);
  const earlier = row(2, 21, 10, 9, "reserved");
  const uncertain = { ...row(3, 21, 10, 9, "reserved"), pass: null };
  const later = row(4, 21, 10, 9, "reserved");
  assert.deepEqual([...passRounds([attended, earlier, uncertain, later])], [["1", 1], ["2", 2]]);
  assert.equal(passRounds([attended, earlier, { ...uncertain, memberId: "2" }, later]).get("4"), 3);
});

test("older balance does not override a newer one; an exhausted pass has no next round", () => {
  const first = { ...row(1, 21, 2, 1), syncedAt: 1 };
  const next = row(2, 21, 2, 0);
  assert.deepEqual([...passRounds([first, next, row(3, 21, 2, 0, "reserved")])], [["1", 1], ["2", 2]]);
});

test("an uncovered prefix, conflicts, or duplicate occurrences never produce a guessed first round", () => {
  const first = row(1, 21, 10, 8);
  const second = row(2, 21, 10, 8);
  for (const rows of [[first], [first, row(2, 21, 10, 7)], [first, row(2, 21, 20, 18)],
    [first, { ...second, passConflict: true }], [first, { ...second, startsAt: 1 }],
    [first, { ...second, bookingId: "1" }], [first, { ...second, pass: null }]]) {
    assert.equal(passRounds(rows).size, 0);
  }
});

test("a cancellation, absence, superseded or unchecked historical class stays outside private attendance", () => {
  for (const patch of [{ appStatus: "cancel" }, { attendanceStatus: "absent" },
    { attendanceStatus: "late_cancel" }, { appStatus: "superseded" },
    { lectureDate: "2026-01-01", attendanceStatus: "unchecked" }]) {
    assert.equal(isCountablePrivateBooking({ ...booking(1, 21, 10, 9), ...patch }, { todayKst: "2026-01-02" }), false);
  }
});
