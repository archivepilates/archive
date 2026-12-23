import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Timestamp } from "firebase-admin/firestore";
import { db } from "../src/config/firebase";
import { IparkingClient, iparkingAccountPoolJson } from "../src/parking/iparkingClient";
import { createDueParkingDiscountJobs, getParkingDashboardHandler, runParkingAutoApplyNowHandler } from "../src/parking/parkingOperations";
import { processParkingDiscountJobSnapshot } from "../src/parking/processParkingDiscountJob";
import { confirmedParkingAbsence } from "../src/parking/parkingRecheck";

const date = "2030-01-15";
const ms = (time: string) => Date.parse(date + "T" + time + ":00+09:00");
const at = (time: string) => Timestamp.fromMillis(ms(time));
const studioId = "fixture";
const manager = { auth: { uid: "manager", token: {} }, data: { date } } as any;
const plate = "11가1234";
const options = { studioId, date };
type Row = Record<string, any>;

// Exercise both production entry points and creation events without a network.
function fixture(t: TestContext, ownerType = "staff") {
  t.mock.timers.enable({ apis: ["Date"], now: ms("09:30") });
  const jobs: Row = {};
  const vehicle: Row = { studioId, vehicleId: "car", status: "active", carNumber: plate,
    ownerType, carNumberLast4: "1234", [ownerType + "Id"]: "owner" };
  const booking = (time: string) => ({
    bookingId: "b" + time, staffId: "owner", staffName: "fixture", memberId: "owner", memberName: "fixture",
    lectureId: "lesson" + time, studioId, appStatus: "reserved", lectureStartAt: at(time), lectureDate: date, syncedAt: at("09:00"),
  });
  const bookings: Row = { first: booking("09:00"), next: booking("10:00"), later: booking("11:00") };
  const data: Row = { parkingDiscountJobs: jobs, parkingVehicles: { car: vehicle },
    bookings: Object.fromEntries(Object.values(bookings).map(row => [row.bookingId, row])),
    staffs: { manager: { uid: "manager", active: true, studioId, role: "manager" } } };
  function collection(name: string): any {
    const rows = data[name];
    let entries = Object.entries<Row>(rows);
    return {
      withConverter() { return this; },
      doc(id: string) {
        return { id, get parent() { return collection(name); },
          async get() {
            const value = rows[id];
            return { id, ref: this, exists: !!value, data: () => value, get: (field: string) => value?.[field] };
          },
          set(patch: Row) { rows[id] = { ...rows[id], ...patch }; },
          create(row: Row) { assert.ok(!rows[id]); rows[id] = row; },
        };
      },
      where(field: string, op: string, value: any) {
        entries = entries.filter(([, row]) => op === "==" ? row[field] === value :
          op === "<=" ? row[field] <= value : row[field] >= value);
        return this;
      },
      orderBy(field: string, dir: string) {
        assert.equal(dir, "desc");
        entries.sort(([, a], [, b]) => b[field].toMillis() - a[field].toMillis());
        return this;
      },
      limit(n: number) { entries = entries.slice(0, n); return this; },
      async get() { return { empty: !entries.length, docs: await Promise.all(entries.map(([id]) => this.doc(id).get())) }; },
    };
  }
  t.mock.method(db, "collection", collection);
  let tail = Promise.resolve();
  t.mock.method(db, "runTransaction", (fn: Function) => {
    const result = tail.then(() => fn({ get: (ref: any) => ref.get(), create: (ref: any, row: Row) => ref.create(row),
      set: (ref: any, row: Row) => ref.set(row), update: (ref: any, row: Row) => ref.set(row) }));
    tail = result.then(() => undefined);
    return result;
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("network forbidden"));
  t.mock.method(iparkingAccountPoolJson, "value", () => JSON.stringify([1, 2].map(storeSeq =>
    ({ label: String(storeSeq), role: "main", loginId: "fixture" + storeSeq, loginPassword: "fixture", storeSeq }))));
  const api = IparkingClient.prototype;
  const applied = new Set<number>();
  t.mock.method(api, "login", async () => ({}));
  const search = t.mock.method(api, "searchCars", async () => [{ car_number: plate, park_seq: 1, inot_seq: 1 }]);
  t.mock.method(api, "listProducts", async () => [{ disc_name: "2시간 할인", discount_key: 1 }]);
  t.mock.method(api, "listAppliedDiscounts", async ({ storSeq }: Row) => applied.has(storSeq) ? [{ discount_key: 1 }] : []);
  const apply = t.mock.method(api, "applyDiscount", async ({ storSeq }: Row) => { applied.add(storSeq); });
  return { jobs, bookings, vehicle, search, apply, snapshot: (id: string) => collection("parkingDiscountJobs").doc(id).get() };
}

async function missed(t: TestContext, type = "staff") {
  const f = fixture(t, type);
  assert.equal((await createDueParkingDiscountJobs(options)).created, 1);
  const rootId = Object.keys(f.jobs)[0];
  const root = f.jobs[rootId];
  Object.assign(root, { attempts: 1, status: "manual_review", reason: type + "_vehicle_not_in_parking",
    completedAt: at("09:31"), result: { carNumberLast4: "1234", candidates: [{ carNumber: "22나1234" }],
      metrics: [{ name: "car_search", count: 1 }] } });
  assert.equal(confirmedParkingAbsence(root), true);
  return { ...f, root };
}

for (const type of ["member", "staff"]) {
  test(type + ": only next lesson at +30; scheduled/manual race and duplicate event apply once", async t => {
    const { jobs, root, snapshot, search, apply } = await missed(t, type);
    t.mock.timers.setTime(ms("10:29"));
    assert.equal((await runParkingAutoApplyNowHandler(manager)).created, 0);
    t.mock.timers.setTime(ms("10:30"));
    const pair = await Promise.all([createDueParkingDiscountJobs(options), runParkingAutoApplyNowHandler(manager)]);
    assert.equal(pair[0].created + pair[1].created, 1);
    assert.equal(Object.keys(jobs).length, 2);
    const id = jobs[root.jobId].latestRecheckId;
    assert.equal(jobs[id].bookingId, "b10:00");
    const event = await snapshot(id);
    await Promise.all([processParkingDiscountJobSnapshot(event), processParkingDiscountJobSnapshot(event)]);
    assert.equal(search.mock.callCount(), 1);
    assert.equal(apply.mock.callCount(), 2);
    assert.equal(jobs[id].status, "success");
    assert.equal(jobs[id].result.totalSatisfiedHours, 4);
    t.mock.timers.setTime(ms("11:30"));
    assert.equal((await createDueParkingDiscountJobs(options)).created, 0);
  });
}

test("repeated no-entry preserves one alert; another distinct lesson can check", async t => {
  const { root, jobs, snapshot, search, apply } = await missed(t);
  Object.assign(root, { reason: "no_entry", operatorAlertStatus: "sent",
    result: { carNumberLast4: "1234", metrics: [{ name: "car_search", count: 0 }] } });
  t.mock.timers.setTime(ms("10:30"));
  assert.equal((await createDueParkingDiscountJobs(options)).created, 1);
  const id = jobs[root.jobId].latestRecheckId;
  search.mock.mockImplementation(async () => []);
  await processParkingDiscountJobSnapshot(await snapshot(id));
  assert.equal(jobs[id].reason, "no_entry", jobs[id].lastError);
  assert.equal(jobs[id].priorNoEntryAlert, true);
  assert.equal(jobs[id].operatorAlertStatus, undefined);
  assert.equal(apply.mock.callCount(), 0);
  Object.assign(jobs[id], { attempts: 1, completedAt: at("10:31") });
  t.mock.timers.setTime(ms("11:31"));
  assert.equal((await createDueParkingDiscountJobs(options)).created, 1);
  assert.equal(jobs[jobs[root.jobId].latestRecheckId].previousParkingJobId, id);
});

test("same lesson, missing evidence, changed owner, prior application and old dates stay closed", async t => {
  const { root, jobs } = await missed(t);
  t.mock.timers.setTime(ms("10:30"));
  for (const patch of [
    { status: "success" }, { status: "error" }, { status: "running" }, { status: "pending" },
    { reason: "partial_discount_applied" }, { reason: "discount_apply_failed" }, { manualParkingRecovery: {} },
    { result: {} }, { result: { ...root.result, appliedHours: 2 } }, { result: { ...root.result, candidates: [{ carNumber: plate }] } },
    { result: { ...root.result, metrics: [{ name: "account_error" }, ...root.result.metrics] } },
    { staffId: "" }, { staffId: "other" }, { lectureId: "lesson10:00" }, { completedAt: at("10:30") },
  ]) {
    jobs[root.jobId] = { ...root, ...patch };
    assert.equal((await createDueParkingDiscountJobs(options)).created, 0, JSON.stringify(patch));
  }
  jobs[root.jobId] = root;
  t.mock.timers.setTime(ms("23:59") + 60000);
  assert.equal((await runParkingAutoApplyNowHandler(manager)).created, 0);
});

for (const issue of ["cancel", "stale", "reassigned", "archived", "changed-plate", "kiosk", "manual"]) {
  test("claim stops before iParking: " + issue, async t => {
    const { root, jobs, bookings, vehicle, snapshot, search, apply } = await missed(t);
    t.mock.timers.setTime(ms("10:30"));
    assert.equal((await createDueParkingDiscountJobs(options)).created, 1);
    const event = await snapshot(jobs[root.jobId].latestRecheckId);
    if (issue === "cancel") bookings.next.appStatus = "cancelled";
    if (issue === "stale") bookings.next.syncedAt = Timestamp.fromMillis(1000);
    if (issue === "reassigned") bookings.next.staffId = "changed";
    if (issue === "archived") vehicle.status = "archived";
    if (issue === "changed-plate") vehicle.carNumber = "22나1234";
    if (issue === "kiosk") jobs.other = { lessonDate: date, carNumber: plate, source: "core_checkin", status: "pending" };
    if (issue === "manual") jobs[root.jobId].manualParkingRecovery = {};
    await processParkingDiscountJobSnapshot(event);
    assert.equal(jobs[event.id].status, "manual_review", jobs[event.id].lastError);
    assert.equal(search.mock.callCount() + apply.mock.callCount(), 0);
  });
}

test("two later classes due in one scan use the first distinct due slot", async t => {
  const { jobs, root, bookings } = await missed(t);
  bookings.next.lectureId = "same-group";
  t.mock.timers.setTime(ms("11:31"));
  assert.equal((await createDueParkingDiscountJobs(options)).created, 1);
  assert.equal(jobs[jobs[root.jobId].latestRecheckId].bookingId, "b10:00");
});

test("kiosk arriving after a recheck claim cannot consume another coupon", async t => {
  const { jobs, root, snapshot, search, apply } = await missed(t);
  t.mock.timers.setTime(ms("10:30"));
  await createDueParkingDiscountJobs(options);
  const id = jobs[root.jobId].latestRecheckId;
  jobs[id].status = "running";
  jobs.kiosk = { jobId: "kiosk", status: "pending", lessonDate: date, carNumber: plate,
    carNumberLast4: "1234", source: "core_checkin", dryRun: false };
  await processParkingDiscountJobSnapshot(await snapshot("kiosk"));
  assert.equal(jobs.kiosk.status, "manual_review");
  assert.equal(search.mock.callCount() + apply.mock.callCount(), 0);
});

test("indeterminate provider receipt never falls through to a second account or another lesson", async t => {
  const { jobs, root, snapshot, apply } = await missed(t);
  t.mock.timers.setTime(ms("10:30"));
  await createDueParkingDiscountJobs(options);
  const id = jobs[root.jobId].latestRecheckId;
  apply.mock.mockImplementation(async () => { throw new Error("synthetic timeout"); });
  await processParkingDiscountJobSnapshot(await snapshot(id));
  assert.equal(jobs[id].reason, "discount_receipt_unverified");
  assert.equal(jobs[id].retryable, false);
  assert.equal(apply.mock.callCount(), 1);
  t.mock.timers.setTime(ms("11:30"));
  assert.equal((await createDueParkingDiscountJobs(options)).created, 0);
});

test("dashboard queries the latest 40 in the manager studio, not an arbitrary 200", async t => {
  const { jobs } = fixture(t);
  for (let n = 0; n < 263; n++) jobs[n] = { studioId, updatedAt: Timestamp.fromMillis(n * 1000) };
  jobs.unrelated = { studioId: "other", updatedAt: at("09:30") };
  const result = await getParkingDashboardHandler(manager);
  assert.deepEqual(result.jobs.map(row => row.id), Array.from({ length: 40 }, (_, i) => String(262 - i)));
});
