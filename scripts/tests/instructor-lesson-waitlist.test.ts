import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { parseRegistrationInput, instructorLessonRegistrationId } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonRegistration";
import { sameInstructorCourse, teamIntakeFields } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonTeamIntake";
import { instructorLessonWaitlistFields, isInstructorLessonWaitlist } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonWaitlist";
import { buildInstructorLessonScheduleSummaries, INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonSchedule";
import { hasInstructorRoundCorrectionClaim, instructorRoundCorrectionSeatClaim, ROUND_CORRECTION_POLICY } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonRoundCorrection";
import { INTERNAL_ROSTER_POLICY, internalStaffIdentity, isInternalStaffRound, isProgramSaturday,
  officialStaffRoundDates, projectInstructorInternalRoster } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonInternalRoster";
import { cancellationBlocksRegistration, INSTRUCTOR_CANCELLATIONS, instructorCancellationId,
  parseInstructorCancellation } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonCancellationPolicy";
import { instructorLessonTicketConfirmationIssue, queueInstructorLessonConfirmationOnTicketVerifiedHandler } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonConfirmation";
import { deriveInstructorLessonRegistrationState, hasVerifiedPairedInstructorBooking } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonRegistrationState";
import { isInstructorLessonWaitlist as runtimeWaitlist, deriveInstructorLessonRegistrationState as runtimeState }
  from "../lib/instructor-lesson-registration-contract.mjs";
import { activeIdentities } from "../lib/imweb-instructor-orders.mjs";

const requireFunctions = createRequire(path.resolve("firebase/kangsain-functions/functions/package.json"));
const ts = requireFunctions("typescript");
const source = fs.readFileSync("firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonRegistration.ts", "utf8");
const tree = ts.createSourceFile("registration.ts", source, ts.ScriptTarget.ES2022, true);
const names = new Set(["operatorCreateInstructorLessonRegistrationHandler", "loadInternalRosterStaff",
  "operatorQueueInstructorLessonCancellationHandler", "assertSameRegistration", "cleanText", "normalizePhone", "step"]);
const declarations = tree.statements.filter((node: any) => ts.isFunctionDeclaration(node) && names.has(node.name?.text));
assert.equal(declarations.length, names.size);
const compiled = ts.transpileModule(declarations.map((d: any) => d.getText(tree)).join("\n"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const input = { courseKind: "waitlist", memberName: "Fake Member", memberPhone: "01000000001", lessonDate: "2099-11-29",
  paymentMethod: "none", paymentConfirmed: false, seatConfirmed: false };
const paid = { ...input, courseKind: "standard", paymentMethod: "card", paymentConfirmed: true, seatConfirmed: true };

function correctedRegistration(toLessonDate = input.lessonDate) {
  const studioId = "5330", fromLessonDate = "2099-11-01", memberPhone = "01000000003", memberId = "501";
  const registrationId = instructorLessonRegistrationId(studioId, memberPhone, fromLessonDate);
  const orderNo = "209901010000001", itemNo = orderNo + "-001", ticketId = "601";
  return { registrationId, studioId, memberPhone, memberName: "Corrected attendee",
    lessonDate: fromLessonDate, status: "action_required", externalOrderReviewRequired: true,
    source: { type: "imweb_paid_order", sourceId: orderNo, itemNo },
    externalOrder: { orderNo, itemNo, lessonDate: fromLessonDate, registrationId },
    evidence: { studiomateMemberId: memberId, ticketId },
    steps: { member: { status: "verified" }, ticket: { status: "verified" }, confirmation: { status: "verified" } },
    roundCorrection: { policy: ROUND_CORRECTION_POLICY, status: "verified", registrationId, studioId, orderNo, itemNo,
      fromLessonDate, toLessonDate, sourceFingerprint: "a".repeat(64), memberId, ticketId, verifiedAt: "2026-12-08T06:50:00.000Z" } };
}

function fixture(lessonDate = input.lessonDate) {
  const rows = new Map<string, any>(), writes: string[] = [];
  let beforeTransaction: (() => void) | undefined;
  let chain = Promise.resolve();
  const snapshot = (key: string) => ({ exists: rows.has(key), data: () => rows.has(key) ? structuredClone(rows.get(key)) : undefined });
  const query = (name: string, filters: any[] = [], cap = Infinity): any => ({ collection: name, filters, cap,
    where: (...filter: any[]) => query(name, [...filters, filter], cap),
    select: () => query(name, filters, cap), limit: (n: number) => query(name, filters, n) });
  const doc = (path: string) => ({ path, get: async () => snapshot(path) });
  const db = {
    collection: (name: string) => ({ ...query(name), doc: (id: string) => doc(`${name}/${id}`) }),
    doc,
    runTransaction: (fn: any) => {
      const run = chain.then(async () => {
        if (beforeTransaction) { const hook = beforeTransaction; beforeTransaction = undefined; hook(); }
        const staged = new Map<string, any>();
        const result = await fn({ get: async (r: any) => {
          if (r.path) return snapshot(r.path);
          const docs = [...rows].filter(([key, data]) => key.startsWith(`${r.collection}/`)
            && r.filters.every(([field, op, value]: any[]) => {
              const actual = field.split(".").reduce((parent: any, key: string) => parent?.[key], data);
              return op === "==" ? actual === value : op === "in" ? value.includes(actual) : actual?.includes(value);
            })).slice(0, r.cap)
            .map(([key, data]) => ({ id: key.split("/").pop(), data: () => structuredClone(data) }));
          return { docs, size: docs.length };
        },
        getAll: async (...refs: any[]) => refs.filter(ref => ref.path).map(ref => snapshot(ref.path)),
        set: (r: any, value: any) => staged.set(r.path, structuredClone(value)),
        create: (r: any, value: any) => staged.set(r.path, structuredClone(value)) });
        for (const [key, value] of staged) { rows.set(key, value); writes.push(key); }
        return result;
      });
      chain = run.then(() => undefined, () => undefined); return run;
    },
  };
  class FakeError extends Error { constructor(code: string, message: string) { super(message || code); } }
  class FixtureDate extends Date { static now() { return Date.parse("2026-12-08T07:00:00Z"); } }
  const [handler, cancel] = vm.runInNewContext(`${compiled}\n[operatorCreateInstructorLessonRegistrationHandler, operatorQueueInstructorLessonCancellationHandler]`, {
    exports: {}, db, instructorLessonRegistrationId, sameInstructorCourse, teamIntakeFields,
    parseRegistrationInput: (data: any) => lessonDate !== input.lessonDate && data.lessonDate === lessonDate
      ? { ...parseRegistrationInput({ ...data, lessonDate: input.lessonDate }), lessonDate }
      : parseRegistrationInput(data),
    Date: FixtureDate,
    instructorLessonWaitlistFields, isInstructorLessonWaitlist, cancellationBlocksRegistration,
    buildInstructorLessonScheduleSummaries, hasInstructorRoundCorrectionClaim, instructorRoundCorrectionSeatClaim,
    INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT, INSTRUCTOR_CANCELLATIONS, instructorCancellationId,
    parseInstructorCancellation, todayKst: () => "2026-12-08",
    loadInstructorLessonSchedule: async () => ({ items: [{ date: lessonDate, roster: [{
      memberId: "501", memberName: "Corrected attendee", canCancel: true,
    }] }] }),
    INTERNAL_ROSTER_POLICY, internalStaffIdentity, isInternalStaffRound, isProgramSaturday, officialStaffRoundDates,
    projectInstructorInternalRoster,
    manager: async (r: any) => { if (r.role !== "manager") throw Error("fake permission denied");
      return { studioId: "5330", staffId: "fake-manager", name: "Fake Manager" }; },
    nowTimestamp: () => "2099-10-01T00:00:00.000Z", AppError: FakeError,
    REGISTRATIONS: "instructorLessonRegistrations", STUDIOMATE_JOBS: "studiomateInstructorLessonJobs",
    TICKET_NAME: "강사레슨 (2T)", isInstructorLesson: () => false,
  });
  const call = (data: any, role = "manager") => handler({ data, role });
  const addLesson = (patch = {}) => rows.set("lectures/lesson-a", { studioId: "5330", date: lessonDate,
    title: "강사레슨", startAt: `${lessonDate}T13:00:00+09:00`, capacity: 1, ...patch });
  return { rows, writes, call, addLesson, beforeTransaction: (hook: () => void) => { beforeTransaction = hook; },
    cancel: (role = "manager") => cancel({ role, data: { memberId: "501", lessonDate, confirmed: true, reason: "Synthetic request" } }) };
}

test("waitlist parse requires no payment and retains false checks", () => {
  assert.deepEqual(parseRegistrationInput(input), input);
  for (const patch of [{ paymentMethod: "card" }, { paymentConfirmed: true }, { seatConfirmed: true },
    { paymentAmount: 0 }, { lessonTopic: "fake" }, { lessonTime: "14:00" }, { lessonDate: "2099-02-30" },
    { lessonDate: "2000-01-01" }, { memberPhone: "bad" }]) {
    assert.throws(() => parseRegistrationInput({ ...input, ...patch }));
  }
  assert.throws(() => parseRegistrationInput({ ...paid, paymentConfirmed: false }));
});

test("real handler writes one canonical waitlist and no downstream job", async () => {
  const f = fixture(); const result = await f.call(input);
  assert.equal(result.waitlistOnly, true); assert.equal(result.status, "waitlisted");
  assert.equal(f.rows.size, 1); assert.ok([...f.rows.keys()][0].startsWith("instructorLessonRegistrations/"));
  const row = [...f.rows.values()][0]; assert.equal(row.paymentMethod, "none"); assert.equal(row.waitlistOnly, true);
  assert.deepEqual(row.operatorChecks, { paymentConfirmed: false, seatConfirmed: false });
  assert.ok(Object.values(row.steps).every((s: any) => s.status === "not_required"));
  assert.equal(row.ticketName, "");
});

test("real paid intake cannot reuse an already corrected destination for the same member", async () => {
  const f = fixture();
  f.rows.set("instructorLessonRegistrations/prior", { studioId: "5330", memberPhone: input.memberPhone,
    roundCorrection: { policy: ROUND_CORRECTION_POLICY, status: "verified", toLessonDate: input.lessonDate } });
  await assert.rejects(f.call(paid), /회차를 정정한 수강권/);
  assert.equal(f.writes.length, 0);
  const other = await f.call({ ...paid, memberPhone: "01000000002" });
  assert.equal(other.status, "queued");
});

test("promotion cannot take the tenth seat reserved by a source registration for a different date", async () => {
  const f = fixture(), correction = correctedRegistration();
  const waiter = await f.call(input);
  f.addLesson({ capacity: 10 });
  for (let i = 0; i < 9; i++) f.rows.set(`bookings/other-${i}`, {
    studioId: "5330", lectureDate: input.lessonDate, lectureId: "lesson-a", startTime: "13:00",
    appStatus: "reserved", ticketName: "강사레슨 (2T)", memberId: `${5000 + i}`,
  });
  f.rows.set(`instructorLessonRegistrations/${correction.registrationId}`, correction);
  const request = { waitlistRegistrationId: waiter.registrationId, lessonDate: input.lessonDate,
    paymentMethod: "card", paymentConfirmed: true, seatConfirmed: true, bookingPolicy: "same_group_pair_v1",
    bookingDailyLimitAcknowledged: false };
  await assert.rejects(f.call(request), /잔여석/);
  assert.equal(f.writes.length, 1);
  f.rows.set("memberProfiles/501", { studioId: "5330", memberId: "501", name: correction.memberName,
    activeTicketNames: ["강사레슨 (2T)"], activeTickets: [{ name: "강사레슨 (2T)", availableFrom: input.lessonDate }] });
  await assert.rejects(f.call(request), /잔여석/);
  f.rows.delete("bookings/other-8");
  assert.equal((await f.call(request)).status, "queued");
});

test("cancellation rejects destination corrections added after roster read, including source_changed, without writes", async () => {
  for (const status of ["verified", "source_changed"]) {
    const f = fixture(), correction = correctedRegistration();
    correction.roundCorrection.status = status;
    f.rows.set("memberProfiles/501", { studioId: "5330", phone: correction.memberPhone, name: correction.memberName });
    await assert.rejects(f.cancel("instructor"), /permission denied/);
    f.beforeTransaction(() => f.rows.set(`instructorLessonRegistrations/${correction.registrationId}`, correction));
    await assert.rejects(f.cancel(), /회차를 정정한 수강권/);
    assert.equal(f.writes.length, 0);
    assert.deepEqual(f.rows.get(`instructorLessonRegistrations/${correction.registrationId}`), correction);
  }
});

test("concurrent normalized-phone duplicates do not change the original position", async () => {
  const f = fixture(); const r = await Promise.all([f.call(input), f.call({ ...input, memberPhone: "+82 10-0000-0001" })]);
  assert.equal(r.filter(v => v.duplicate === false).length, 1); assert.equal(r.filter(v => v.duplicate === true).length, 1);
  assert.equal(f.rows.size, 1); assert.equal(f.writes.length, 1);
});

test("only an explicit paid intake converts a waitlist; no automatic promotion", async () => {
  const f = fixture(); await f.call(input);
  await assert.rejects(f.call({ ...paid, paymentConfirmed: false })); assert.equal(f.rows.size, 1);
  f.addLesson();
  const result = await f.call(paid); assert.equal(result.status, "queued"); assert.equal(f.rows.size, 3);
  const row = f.rows.get(`instructorLessonRegistrations/${result.registrationId}`);
  assert.equal(row.waitlistOnly, false); assert.equal(row.courseKind, "standard");
  assert.equal(row.waitlistHistory.registeredAt, "2099-10-01T00:00:00.000Z");
  const duplicate = await f.call(paid); assert.equal(duplicate.duplicate, true); assert.equal(f.rows.size, 3);
  await assert.rejects(f.call(input)); assert.equal(row.status, "queued");
});

test("roster promotion consumes the last seat once, requires the same row and never creates a fresh intake", async () => {
  const f = fixture();
  const create = (memberPhone: string) => f.call({ ...input, memberPhone });
  const [a, b] = await Promise.all([create("01000000001"), create("01000000002")]);
  const promote = (id: string, patch = {}) => f.call({ waitlistRegistrationId: id, lessonDate: input.lessonDate,
    paymentMethod: "cash", paymentConfirmed: true, seatConfirmed: true, bookingPolicy: "same_group_pair_v1",
    bookingDailyLimitAcknowledged: true, ...patch });
  await assert.rejects(promote(a.registrationId)); // Missing actual lesson.
  f.addLesson();
  await assert.rejects(promote(a.registrationId, { lessonDate: "2099-11-30" }));
  await assert.rejects(promote(a.registrationId, { paymentConfirmed: false }));
  await assert.rejects(promote(a.registrationId, { bookingDailyLimitAcknowledged: undefined }));
  await assert.rejects(promote(a.registrationId, { bookingPolicy: "unknown" }));
  await assert.rejects(promote("ilr_" + "0".repeat(24)));
  const outcomes = await Promise.allSettled([promote(a.registrationId), promote(b.registrationId)]);
  assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(f.rows.get(`instructorLessonRegistrations/${b.registrationId}`).status, "waitlisted");
  assert.equal((await promote(a.registrationId)).duplicate, true);
  assert.equal(f.writes.filter(key => key.startsWith("studiomateInstructorLessonJobs/")).length, 1);
  const row = f.rows.get(`instructorLessonRegistrations/${a.registrationId}`);
  const job = f.rows.get(`studiomateInstructorLessonJobs/${a.registrationId}`);
  assert.equal(row.bookingAutomation, "same_group_pair_v1");
  assert.equal(row.bookingDailyLimitAcknowledged, true);
  assert.equal(job.bookingDailyLimitAcknowledged, true);
  assert.equal(row.steps.bookings.status, "pending");
});

test("existing booked waiters and team lessons cannot take the standard reservation path", async () => {
  const f = fixture(); const waiter = await f.call(input); f.addLesson({ capacity: null });
  const row = { studioId: "5330", lectureDate: input.lessonDate, lectureId: "lesson-a", startTime: "13:00",
    appStatus: "reserved", ticketName: "강사레슨 (2T)", memberPhone: input.memberPhone };
  f.rows.set("bookings/booked", row);
  const request = { waitlistRegistrationId: waiter.registrationId, lessonDate: input.lessonDate,
    paymentMethod: "cash", paymentConfirmed: true, seatConfirmed: true, bookingPolicy: "same_group_pair_v1",
    bookingDailyLimitAcknowledged: false };
  await assert.rejects(f.call(request));
  f.rows.delete("bookings/booked");
  f.addLesson({ title: "Team 강사레슨", capacity: 2 });
  await assert.rejects(f.call(request));
  assert.equal(f.writes.length, 1);
});

test("server reserves the verified internal Saturday seat inside the same promotion transaction", async () => {
  const lessonDate = "2027-01-09", f = fixture(lessonDate);
  const { staffId, memberId, studioId } = INTERNAL_ROSTER_POLICY;
  const staffPhone = "01000000333", staffName = "Synthetic instructor";
  const addWaiter = (memberPhone: string) => f.call({ ...input, lessonDate, memberPhone });
  const [a, b, staffWaiter] = await Promise.all([addWaiter("01000000001"), addWaiter("01000000002"), addWaiter(staffPhone)]);
  const promote = (id: string) => f.call({ waitlistRegistrationId: id, lessonDate, paymentMethod: "card",
    paymentConfirmed: true, seatConfirmed: true, bookingPolicy: "same_group_pair_v1", bookingDailyLimitAcknowledged: false });
  f.addLesson({ status: "open", capacity: 10 });
  for (let i = 0; i < 9; i++) f.rows.set(`bookings/outside-${i}`, {
    studioId, lectureDate: lessonDate, lectureId: "lesson-a", startTime: "13:00",
    appStatus: "reserved", ticketName: "강사레슨 (2T)", memberId: `${50000 + i}`,
    memberPhone: `0100000040${i}`, memberName: `Outside ${i}`,
  });
  await assert.rejects(promote(a.registrationId), /잔여석/); // Missing internal proof.
  f.rows.set(`staffs/${staffId}`, { studioId, studiomateStaffId: staffId, role: "instructor", active: true, name: staffName, phone: staffPhone });
  f.rows.set("memberProfiles/excel_staff_fixture", {
    studioId, memberId: "excel_staff_fixture", studiomateMemberId: memberId, name: staffName, phone: staffPhone,
  });
  const before = f.writes.length;
  await assert.rejects(promote(a.registrationId), /잔여석/);
  assert.equal(f.writes.length, before);
  f.rows.delete("bookings/outside-8");
  await assert.rejects(promote(staffWaiter.registrationId), /잔여석/); // Staff cannot take a second seat from the waitlist.
  const results = await Promise.allSettled([promote(a.registrationId), promote(b.registrationId)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1,
    results.map(result => result.status === "rejected" ? String(result.reason) : "accepted").join(", "));
  assert.equal(f.writes.filter(key => key.startsWith("studiomateInstructorLessonJobs/")).length, 1);
});

test("a stray issuance job or insufficient permission blocks waitlist writes", async () => {
  const f = fixture(); await assert.rejects(f.call(input, "instructor")); assert.equal(f.rows.size, 0);
  const id = instructorLessonRegistrationId("5330", input.memberPhone, input.lessonDate);
  f.rows.set(`studiomateInstructorLessonJobs/${id}`, { status: "pending" });
  await assert.rejects(f.call(input)); assert.equal(f.rows.size, 1);
});

test("schedule separates unpaid FIFO waitlist without changing occupied seats or metadata", () => {
  const registrations = [
    { ...input, ...instructorLessonWaitlistFields("2099-10-02T00:00:00Z"), registrationId: "wait-b", memberPhone: "01000000002" },
    { ...input, ...instructorLessonWaitlistFields("2099-10-01T00:00:00Z"), registrationId: "wait-a" },
    { ...paid, memberPhone: "01000000003", registrationId: "paid", status: "queued", operatorChecks: { paymentConfirmed: true, seatConfirmed: true } },
  ];
  const build = (rows: any[]) => buildInstructorLessonScheduleSummaries({ startDate: "2099-11-01", endDate: "2099-11-30", registrations: rows })[0];
  const summary = build(registrations), baseline = build(registrations.slice(2));
  for (const key of ["occupiedCount", "remainingSeats", "capacity", "confirmedPendingRegistrationCount", "registrationCount", "courseKind"] as const) {
    assert.equal(summary[key], baseline[key]);
  }
  assert.equal(summary.waitlistCount, 2); assert.equal(summary.roster?.length, 1);
  assert.deepEqual(summary.waitlist.map(w => w.registrationId), ["wait-a", "wait-b"]);
  assert.deepEqual(summary.waitlist.map(w => w.position), [1, 2]);
  assert.equal(summary.waitlist[0].memberPhone, input.memberPhone);
  assert.equal(build(registrations.slice(0, 2)).occupiedCount, 0);
  assert.equal(build(registrations.slice(0, 2)).waitlistCount, 2);
});

test("waitlist cannot trigger confirmation or completion even with forged verified steps", async () => {
  const record = { ...instructorLessonWaitlistFields("2099-01-01"), intakeOnly: false,
    steps: { ticket: { status: "verified" }, member: { status: "verified" } } };
  assert.match(instructorLessonTicketConfirmationIssue(record), /수강대기/);
  assert.equal((await queueInstructorLessonConfirmationOnTicketVerifiedHandler({ registrationId: "fake", after: record })).skipped, "waitlist_only");
  assert.equal(deriveInstructorLessonRegistrationState(record).status, "waitlisted");
});

test("reconciling already confirmed native bookings is not a new confirmation trigger", async () => {
  const record = { nativeRosterReconciliation: { status: "confirmed_existing" },
    steps: { ticket: { status: "verified" }, member: { status: "verified" } } };
  assert.match(instructorLessonTicketConfirmationIssue(record), /자동 확정 안내 대상 아님/);
  assert.equal((await queueInstructorLessonConfirmationOnTicketVerifiedHandler({
    registrationId: "synthetic-reconcile", after: record,
  })).skipped, "native_roster_reconciled_no_dispatch");
});

test("automatic promotion is not confirmed from pass issuance, one booking or mismatched ticket proof", async () => {
  const base = { bookingAutomation: "same_group_pair_v1", status: "processing", mode: "returning_member", lessonDate: input.lessonDate,
    operatorChecks: { paymentConfirmed: true, seatConfirmed: true }, ticketName: "강사레슨 (2T)",
    evidence: { studiomateMemberId: "101", ticketId: "102" },
    steps: { member: { status: "verified" }, ticket: { status: "verified" }, bookings: { status: "pending" },
      confirmation: { status: "verified" } } };
  const proof = { status: "verified", group: "B", lessonDate: input.lessonDate, memberId: "101", userTicketId: "102",
    bookingIds: ["21", "22"], lectureIds: ["1", "2"] };
  assert.equal(deriveInstructorLessonRegistrationState(base).status, "booking_pending");
  assert.equal(runtimeState(base).status, "booking_pending");
  assert.match(instructorLessonTicketConfirmationIssue(base), /두 세션/);
  for (const nativeBooking of [{ ...proof, bookingIds: ["21"] }, { ...proof, userTicketId: "103" }, { ...proof, lectureIds: ["1", "1"] }]) {
    const row = { ...base, nativeBooking, steps: { ...base.steps, bookings: { status: "verified" } } };
    assert.equal(hasVerifiedPairedInstructorBooking(row), false);
    assert.match(instructorLessonTicketConfirmationIssue(row), /두 세션/);
    assert.equal((await queueInstructorLessonConfirmationOnTicketVerifiedHandler({ registrationId: "fake", after: row })).skipped,
      "paired_booking_not_verified");
  }
  const confirmed = { ...base, nativeBooking: proof, steps: { ...base.steps, bookings: { status: "verified" } } };
  assert.equal(hasVerifiedPairedInstructorBooking(confirmed), true);
  assert.equal(instructorLessonTicketConfirmationIssue(confirmed), "");
  assert.equal((await queueInstructorLessonConfirmationOnTicketVerifiedHandler({ registrationId: "fake", before: confirmed, after: confirmed })).skipped,
    "paired_booking_already_verified");
});

for (const field of ["waitlistOnly", "courseKind", "mode", "status"]) {
  test(`independent ${field} marker excludes downstream sends in both runtimes`, () => {
    const value = { [field]: field === "waitlistOnly" ? true : field === "status" ? "waitlisted" : "waitlist" };
    assert.equal(isInstructorLessonWaitlist(value), true); assert.equal(runtimeWaitlist(value), true);
    assert.match(instructorLessonTicketConfirmationIssue({ ...value, operatorChecks: { paymentConfirmed: true, seatConfirmed: true },
      steps: { member: { status: "verified" }, ticket: { status: "verified" } } }), /수강대기/);
  });
}

test("waiters do not consume homepage paid-order capacity", () => {
  const registrations = { docs: [
    { id: "wait", data: () => ({ ...input, ...instructorLessonWaitlistFields("2099-10-01"), studioId: "5330" }) },
    { id: "paid", data: () => ({ ...paid, status: "queued", memberPhone: "01000000002", studioId: "5330" }) },
  ] };
  const people = activeIdentities(registrations, { docs: [] }, input.lessonDate, { docs: [] }, []);
  assert.equal(people.size, 1); assert.equal(people.has(input.memberPhone), false);
  assert.equal(runtimeState({ mode: "waitlist", steps: {} }).status, "waitlisted");
});

test("real Mac worker quarantines a stray job without mutating a waiter or starving paid jobs", async () => {
  const worker = fs.readFileSync("scripts/process-instructor-lesson-registration-jobs.mjs", "utf8");
  const ast = ts.createSourceFile("worker.mjs", worker, ts.ScriptTarget.ES2022, true);
  const claim = ast.statements.find((n: any) => ts.isFunctionDeclaration(n) && n.name?.text === "claimJob");
  assert.ok(claim);
  let reads = 0;
  const jobs = new Map<string, any>([["fake-job", { status: "pending", attempts: 0 }], ["paid-job", { status: "pending" }]]);
  const writes: string[] = [];
  const run = vm.runInNewContext(`${claim.getText(ast)}\nclaimJob`, {
    isInstructorLessonWaitlist: runtimeWaitlist, registration: () => ({ kind: "registration" }),
    FieldValue: { serverTimestamp: () => "synthetic-now" },
    db: { runTransaction: (fn: any) => fn({
      get: async (ref: any) => { reads++; return { exists: true, data: () => ref.kind === "registration"
        ? instructorLessonWaitlistFields("2099-10-01") : jobs.get(ref.id) }; },
      set: (ref: any, patch: any) => { assert.notEqual(ref.kind, "registration");
        jobs.set(ref.id, { ...jobs.get(ref.id), ...patch }); writes.push(ref.id); },
      update: () => { throw Error("Unexpected waitlist mutation"); },
    }) },
  });
  assert.equal(await run({ id: "fake-job" }), null); assert.equal(reads, 2);
  assert.equal(jobs.get("fake-job").status, "review_required");
  assert.equal(jobs.get("fake-job").attempts, 0);
  assert.deepEqual([...jobs].filter(([, row]) => ["pending", "retry"].includes(row.status)).map(([id]) => id), ["paid-job"]);
  await run({ id: "fake-job" }); assert.deepEqual(writes, ["fake-job"]);
});

test("explicit team conversion preserves waitlist history and duplicate replay creates no job", async () => {
  const f = fixture(); await f.call(input);
  const team = { ...paid, courseKind: "team", lessonTime: "14:00", lessonTopic: "Synthetic team", paymentAmount: 80000 };
  const result = await f.call(team); assert.equal(result.intakeOnly, true);
  const row = f.rows.get(`instructorLessonRegistrations/${result.registrationId}`);
  assert.equal(row.courseKind, "team"); assert.equal(row.waitlistOnly, false);
  assert.equal(row.waitlistHistory.registeredAt, "2099-10-01T00:00:00.000Z");
  assert.equal(f.rows.size, 1); assert.equal((await f.call(team)).duplicate, true);
  assert.equal(f.rows.size, 1); await assert.rejects(f.call(input));
});

test("waitlist duplicates are de-duplicated per date without hiding distinct contacts", () => {
  const row = { ...input, ...instructorLessonWaitlistFields("2099-10-01"), registrationId: "first" };
  const day = buildInstructorLessonScheduleSummaries({ startDate: "2099-11-01", endDate: "2099-11-30", registrations: [row,
    { ...row, registrationId: "duplicate", memberPhone: "+82 10-0000-0001", waitlistedAt: "2099-10-02" },
    { ...row, registrationId: "namesake", memberPhone: "01000000002" },
    { ...row, registrationId: "cancelled", memberPhone: "01000000003", status: "cancelled" },
    { ...row, registrationId: "synthetic", memberPhone: "01000000004", newMemberSimulation: true },
  ] })[0];
  assert.equal(day.waitlistCount, 2); assert.equal(day.occupiedCount, 0);
  assert.equal(day.waitlist[0].registrationId, "first");
});
