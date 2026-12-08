import assert from "node:assert/strict";
import test from "node:test";
import { INTERNAL_ROSTER_POLICY as policy, internalStaffIdentity, isProgramSaturday, officialStaffRoundDates,
  projectInstructorInternalRoster } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonInternalRoster";
import { buildInstructorLessonScheduleSummaries } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonSchedule";

const saturday = "2027-01-09";
const sunday = "2027-01-10";
const futureNew = "2027-02-20";
const endDate = "2027-11-30";
const staffDoc = { studioId: policy.studioId, active: true, role: "instructor",
  studiomateStaffId: policy.staffId, name: "Test instructor", phone: "01000000001" };
const profile = { studioId: policy.studioId, memberId: policy.memberId, name: staffDoc.name, phone: "01000000001" };
const staff = internalStaffIdentity(policy.studioId, staffDoc, profile);
const officialDates = officialStaffRoundDates("2026-12-08");
const holder = (row: typeof profile, date: string) => ({ ...row, activeTicketNames: ["강사레슨 (2T)"],
  activeTickets: [{ name: "강사레슨 (2T)", availableFrom: date }] });

test("only the nine confirmed 2027 Saturdays are seeded, excluding past rounds and invalid dates", () => {
  assert.deepEqual(officialDates, ["2027-01-09", "2027-03-27", "2027-04-24", "2027-05-29", "2027-06-26",
    "2027-07-24", "2027-08-28", "2027-09-25", "2027-11-27"]);
  assert.equal(officialStaffRoundDates("2027-01-10").length, 8);
  assert.equal(isProgramSaturday(sunday), false);
  assert.equal(isProgramSaturday("2027-02-30"), false);
  assert.equal(isProgramSaturday("2026-11-28"), false);
});

test("only an active staff record bound to the exact matching profile produces an identity", () => {
  assert.ok(staff);
  assert.equal(internalStaffIdentity(policy.studioId, { ...staffDoc, active: false }, profile), null);
  assert.equal(internalStaffIdentity(policy.studioId, { ...staffDoc, phone: "01000000002" }, profile), null);
  assert.equal(internalStaffIdentity(policy.studioId, staffDoc, { ...profile, memberId: "another" }), null);
  const linked = { ...profile, memberId: "excel_fixture", studiomateMemberId: policy.memberId };
  assert.deepEqual(internalStaffIdentity(policy.studioId, staffDoc, linked), staff);
  assert.equal(internalStaffIdentity(policy.studioId, staffDoc, { ...linked, studiomateMemberId: "another" }), null);
  assert.equal(internalStaffIdentity(policy.studioId, staffDoc, { ...profile, name: "Another" }), null);
  assert.equal(internalStaffIdentity("other-studio", staffDoc, profile), null);
});

test("existing issued seat stays one, outside members and source counts stay intact, and future dates need no booking", () => {
  const external = { ...profile, phone: "01000000002", memberId: "99999" }; // Same name, different member.
  const items = buildInstructorLessonScheduleSummaries({ startDate: saturday, endDate, officialDates,
    ticketHolders: [holder(profile, saturday), holder(external, saturday), holder(external, sunday)] });
  const projected = projectInstructorInternalRoster({ items, staff, lectures: [], officialDates });
  const saturdayResult = projected.find(row => row.date === saturday)!;
  assert.equal(saturdayResult.occupiedCount, 2);
  assert.equal(saturdayResult.externalRosterCount, 1);
  assert.equal(saturdayResult.ticketHolderCount, 2);
  assert.equal(saturdayResult.remainingSeats, 8);
  assert.deepEqual(saturdayResult.roster?.map(r => [r.memberId, r.internalStaff, r.issuedTicketVerified, r.canCancel]),
    [[external.memberId, undefined, true, undefined], [profile.memberId, true, true, false]]);
  assert.deepEqual(projected.find(row => row.date === sunday), items.find(row => row.date === sunday));
  assert.equal(projected.filter(row => row.internalStaffCount === 1).length, 9);
  const later = projected.at(-1)!;
  assert.equal(later.startAt, null);
  assert.equal(later.remainingSeats, 9);
  assert.equal(later.waitlistPromotionCapacity, 0);
  assert.equal(later.roster?.[0].issuedTicketVerified, false);
  assert.equal(JSON.stringify(projected).includes(profile.phone), false);
  assert.deepEqual(projectInstructorInternalRoster({ items: projected, staff, lectures: [], officialDates }), projected);
});

test("new verified regular Saturday is included; teams, out-of-scope dates and missing identity are unchanged", () => {
  const regular = { id: "a", date: futureNew, title: "강사레슨 (2T)", status: "open" };
  const team = { id: "b", date: saturday, title: "Team 강사레슨", status: "open" };
  const inactive = { ...regular, id: "c", date: "2027-02-27", active: false };
  const lectures = [regular, team, inactive];
  const items = buildInstructorLessonScheduleSummaries({ startDate: saturday, endDate, lectures, officialDates });
  const projected = projectInstructorInternalRoster({ items, staff, lectures, officialDates });
  assert.equal(projected.find(row => row.date === futureNew)?.internalStaffCount, 1);
  assert.deepEqual(projected.find(row => row.date === saturday), items.find(row => row.date === saturday));
  assert.deepEqual(projected.find(row => row.date === inactive.date), items.find(row => row.date === inactive.date));
  assert.equal(projectInstructorInternalRoster({ items, staff: null, lectures, officialDates }), items);
});

test("phone matches with a conflicting native ID and unverified same-name rows fail closed", () => {
  const [item] = buildInstructorLessonScheduleSummaries({ startDate: saturday, endDate,
    ticketHolders: [holder({ ...profile, memberId: "99111" }, saturday)] });
  assert.equal(projectInstructorInternalRoster({ items: [item], staff, lectures: [], officialDates })[0], item);
  const missingId = { ...item, roster: [{ memberId: null, memberKey: "no-proof", memberName: profile.name, issuedTicketVerified: false }] };
  assert.equal(projectInstructorInternalRoster({ items: [missingId], staff, lectures: [], officialDates })[0], missingId);
});
