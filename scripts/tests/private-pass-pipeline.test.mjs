import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as hints from "../lib/private-pass-progress.mjs";
import * as policy from "../lib/private-session-order-policy.mjs";

// Exercise the CLI functions without running their entry points or loading credentials.
const Timestamp = {
  fromDate: date => ({ toMillis: () => date.getTime(), toDate: () => date }),
  fromMillis: ms => Timestamp.fromDate(new Date(ms)),
  now: () => Timestamp.fromDate(new Date("2026-12-22T01:00:00Z")),
};
function fixture(path, methods) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const functions = [...source.matchAll(/^(?:async )?function (\w+)\([^]*?^\}/gm)].filter(m => methods.includes(m[1]));
  assert.equal(functions.length, methods.length);
  const sandbox = { ...hints, ...policy, STUDIO_ID: "5330", sourceFile: "fixture", createHash,
    FALLBACK_STAFF_BY_NAME: new Map(), admin: { firestore: { Timestamp } }, timestampMs: ts => ts?.toMillis() };
  return vm.runInNewContext(functions.map(m => m[0]).join("\n") + "\n({" + methods.join(",") + "})", sandbox);
}

const exporter = fixture("../emergency-download-studiomate-excels.mjs",
  ["reservationRow", "bookingStatusText", "datePart", "timePart"]);
const importer = fixture("../emergency-import-studiomate-reservation-excel.mjs",
  ["normalizeReservationRow", "normalizeTime", "normalizeDate", "normalizeName", "normalizePhone", "normalizeHeader",
    "cleanText", "pick", "pickExact", "parseTimestamp", "nullableNumber", "attendanceStatus", "appStatus", "lessonType",
    "staffIdFor", "matchedLectureDoc", "matchedActiveTicketClassType", "buildPlans", "matchMember", "hash", "stableStringify",
    "buildCanonicalBookingKey", "ticketExpiryLevel", "bookingImportHash", "lectureImportHash", "timestampMillis", "privateDisplayUpdates", "applyDisplayPatches"]);
const ledger = fixture("../recompute-private-session-ledger.mjs",
  ["timelineRowFromBooking", "ledgerEntryFromTimeline", "occurrenceKey", "normalizeName", "timestampMillisFromValue",
    "bookingSourcePriority", "removeUndefined", "hash", "buildBookingPatches", "positiveNumber", "sessionOrderSnapshot",
    "passFields", "displayUpdates", "mergeTimelineRow", "compareTimelineRows", "staffOccurrenceIdentity"]);
const core = fixture("../../core/assets/app.js", ["privateRoundLabel"]);

function reservation(id, issue, day, remaining, course = "P") {
  const raw = exporter.reservationRow({
    studio_id: 5330, id, member: { id: 1, profile: { name: "예시" } }, status: "attendance",
    lecture: { course: { type: course }, title: course === "P" ? "개인" : "그룹",
      start_on: day + " 09:00:00", end_on: day + " 10:00:00", staff: { profile: { name: "강사" } } },
    user_ticket_id: issue, ticket_id: 9,
    user_ticket: { id: issue, member_id: 1, is_shared: 0, ticket_id: 9, max_coupon: 10, remaining_coupon: remaining, ticket: { id: 9, type: "T", title: "10회권", available_class_type: "P" } },
  });
  return Object.fromEntries(Object.entries(raw).map(([k,v]) => [k, String(v)]));
}

const parse = rows => importer.buildPlans(rows.map(importer.normalizeReservationRow), [],
  { byName: new Map([["예시", [{ id: "1", data: { name: "예시" } }]]]) }, { byName: new Map() });

test("reservation export → import → cumulative and pass ledgers → CORE, with no cross-pass fallback", () => {
  const { bookings } = parse([reservation(11, 41, "2026-12-18", 8), reservation(12, 42, "2026-12-20", 9),
    reservation(13, 41, "2026-12-22", 8)]);
  assert.equal(bookings.length, 3);
  const rows = bookings.map(ledger.timelineRowFromBooking);
  const rounds = hints.passRounds(rows);
  const entries = rows.map((r, i) => ledger.ledgerEntryFromTimeline({}, r, i + 1, rounds.get(r.bookingId)));
  const patches = items => ledger.buildBookingPatches(items, new Map(), new Map(entries.map(e => [e.bookingId, e])));
  const applied = bookings.map((b, i) => ({ ...b, ...patches(bookings)[i].patch }));
  assert.deepEqual(Array.from(applied, b => b.sessionOrder.privateCumulativeRound), [1, 2, 3]);
  assert.deepEqual(Array.from(applied, b => b.privatePassRound.round), [1, 1, 2]);
  assert.equal(patches(applied).length, 0);
  const session = { ...bookings[2], sessionNumber: 3, lessonStartAt: bookings[2].lectureStartAt };
  assert.equal(core.privateRoundLabel(session, entries), "10회권 · 2회차");
  assert.equal(core.privateRoundLabel({ ...session, bookingId: "14" }, entries), "누적 3회차");
  assert.equal(core.privateRoundLabel(session, [...entries, entries[2]]), "누적 3회차");
  assert.equal(core.privateRoundLabel(session, [{ ...entries[2], privatePassKey: null }]), "누적 3회차");
  entries[2].currentTicketRound = null;
  const cleared = patches(applied);
  assert.equal(cleared.length, 1);
  assert.deepEqual(Object.keys(cleared[0].patch), ["privatePassRound"]);
  assert.equal(cleared[0].patch.privatePassRound, null);
});

test("display-only migration does not reactivate requests, create ledger rows or update business fields", () => {
  const next = parse([reservation(11, 41, "2026-12-18", 9)]).bookings[0];
  const old = { ...next, privatePass: null, sessionOrder: { counted: true } };
  const existing = data => new Map([["11", { id: "11", data, updateTime: 105 }]]);
  const patches = importer.privateDisplayUpdates([next], existing(old));
  assert.equal(patches.length, 1);
  assert.equal(patches[0].updateTime, 105);
  assert.deepEqual(Object.keys(patches[0].patch).sort(), ["privatePass", "privatePassObservedAt", "privatePassPending", "privatePassRound"]);
  for (const change of [{ memberId: "3" }, { appStatus: "cancel" }, { attendanceStatus: "absent" }, next]) {
    assert.equal(importer.privateDisplayUpdates([next], existing({ ...old, ...change })).length, 0);
  }
  const withPass = { ...old, ...patches[0].patch };
  const entry = ledger.ledgerEntryFromTimeline({}, ledger.timelineRowFromBooking(old), 32);
  const doc = (data, id) => ({ data: () => data, id, ref: id });
  const updates = ledger.displayUpdates("1", [doc(withPass, "11")], [doc(entry, "ledger")]);
  assert.equal(updates.length, 2);
  assert.deepEqual(Object.keys(updates[0].patch).sort(), ["currentTicketRemaining", "currentTicketRound", "currentTicketTotalRounds", "privatePassKey"]);
  assert.deepEqual(Object.keys(updates[1].patch), ["privatePassPending", "privatePassRound"]);
  assert.equal(importer.privateDisplayUpdates([next], existing(withPass))[0].memberId, "1");
  assert.equal(importer.privateDisplayUpdates([next], existing({ ...withPass, ...updates[1].patch })).length, 0);
  assert.equal(updates[1].patch.privatePassRound.round, 1);
  assert.equal(ledger.displayUpdates("1", [doc(withPass, "11")], []).length, 0);
  assert.equal(ledger.displayUpdates("1", [doc(withPass, "11")], [doc({ ...entry, status: "cancel" }, "ledger")]).length, 0);
});

test("display-only version collision or small budget defers without failing the reservation import", async () => {
  const rows = [{bookingId: "11", patch: { privatePassPending: true }, updateTime: 18}];
  let version, calls = 0;
  const store = { collection: () => ({ doc: id => id }), batch: () => ({
    update: (ref, patch, guard) => { version = guard.lastUpdateTime; },
    commit: async () => { calls++; throw Error("concurrent modification"); },
  }) };
  assert.equal((await importer.applyDisplayPatches(store, rows, 0)).reason, "display_limit");
  assert.equal((await importer.applyDisplayPatches(store, rows, 1)).reason, "display_readback_required");
  assert.equal(version, 18);
  assert.equal(calls, 1);
});

test("legacy sheet remains unverified, but blank columns do not rewrite unrelated group bookings", () => {
  for (const course of ["P", "G"]) {
    const raw = reservation(14, 43, "2026-12-22", 9, course);
    const { 프라이빗발급키: _ignored, ...legacy } = raw;
    const original = parse([legacy]), next = parse([raw]);
    assert.equal(original.bookings[0].privatePass ?? null, null);
    assert.equal(original.lectures[0].emergencyImportHash, next.lectures[0].emergencyImportHash);
    assert.equal(original.bookings[0].emergencyImportHash, next.bookings[0].emergencyImportHash);
  }
});
