import test from "node:test";
import { receiptKey } from "../lib/manual-alimtalk-receipt.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fixedTemplates, auditFixedTemplates, connectFixedTemplates } from "../lib/fixed-booking-templates.mjs";
import { previewFixedNotice } from "../lib/fixed-booking-notices.mjs";
import { inspectFixedBookings, shouldCheckFixedBookings } from "../lib/fixed-booking-watch.mjs";

const connectedAt = Date.parse("2026-12-22T01:00:00.000Z");
const now = connectedAt + 3600000;
const iso = offset => new Date(now + offset * 1000).toISOString();
const base = { studioId: "5330", memberId: "1001", identityVerified: true, recipientEligible: true,
  deskException: false, coverage: "complete", observedAt: iso(-5) };
const lesson = { memberId: "1001", studioId: "5330", registrationId: "fr_synthetic_01", lectureId: "201",
  date: "2027-01-05", time: "09:30", staffId: "11", lessonType: "regular_group" };
const options = { now, connectedAt, priorKeys: new Set() };
const preview = row => previewFixedNotice(row, options);
function deduction(period = false) {
  const identity = { ...lesson, userTicketId: "301", bookingId: "401", ticketKind: period ? "period" : "count" };
  return { ...base, kind: "deduction",
    booking: { ...identity, source: "fixed_booking_receipt", bookedAt: iso(-800) },
    cancellation: { ...identity, source: "studiomate_past_history", actor: "member", cancelledAt: iso(-180),
      status: "cancelled", reason: "member_self_cancel", rebooked: false, holding: false, classDeleted: false },
    receipt: { ...identity, source: "studiomate_deduction_readback", status: "confirmed", receiptId: "701",
      cancelledAt: iso(-180), appliedAt: iso(-15), matchCount: 1, reversed: false,
      otherReservationsUnchanged: true, fixedScheduleUnchanged: true, ...(period
        ? { daysDeducted: 3, countDeducted: 0, before: "2027-02-02", after: "2027-01-30" }
        : { countDeducted: 1, daysDeducted: 0, before: 1, after: 0 }) } };
}
function monthly() {
  const runId = "synthetic_run";
  const booked = { ...lesson, runId, bookingId: "401", status: "booked" };
  const failed = { ...lesson, runId, status: "failed", reason: "pass_expired", date: "2027-01-12", lectureId: "202" };
  const request = [booked, failed].map(s => [s.registrationId, s.lectureId, s.date, s.time, s.staffId]);
  return { ...base, kind: "unbooked", month: "2027-01",
    run: { month: "2027-01", runId, status: "final", retriesComplete: true, pending: 0, review: 0,
      requestCount: 2, completedCount: 1, failureCount: 1, startedAt: iso(-550), closedAt: iso(-30),
      requestDigest: createHash("sha256").update(JSON.stringify(request)).digest("hex") },
    slots: [booked, { ...failed, finalAttempt: { ...failed, source: "studiomate_registration_result",
      userTicketId: "301", attemptId: "synthetic_attempt", at: iso(-40) } }],
    exportProof: { memberId: "1001", studioId: "5330", runId, source: "studiomate_reservation_excel",
      from: "2027-01-01", to: "2027-01-31", total: 1, readCount: 1, duplicates: 0, missing: 0, unexpected: 0,
      baselineIntact: true, bookings: [{ ...booked }], downloadedAt: iso(-15) } };
}
function remote(id) {
  return { ...Object.values(fixedTemplates).find(t => t.templateId === id), status: "APPROVED",
    messageType: "BA", emphasizeType: "IMAGE", buttons: [], quickReplies: [] };
}
function store() {
  const docs = new Map();
  const getAll = async (...refs) => refs.map(ref => ({ exists: docs.has(ref), data: () => docs.get(ref) }));
  const db = { doc: p => p, getAll, runTransaction: fn => fn({ getAll, create: (ref, data) => {
    assert.match(ref, /^alimtalkTemplateStates\//); assert.equal(docs.has(ref), false); docs.set(ref, data);
  } }) };
  const requests = [];
  const request = async (url, method) => {
    assert.equal(method, "GET");
    assert.match(url, /^\/kakao\/v2\/templates\/KA01TP/);
    requests.push(url);
    return remote(url.split("/").at(-1));
  };
  return { db, request, docs, requests, serverTimestamp: () => ({ toMillis: () => connectedAt }) };
}
test("only the approved pair, readback and idempotent install with no transport", async () => {
  const context = store();
  assert.equal((await connectFixedTemplates(context)).result, "connected");
  assert.equal((await connectFixedTemplates(context)).result, "already_connected");
  assert.equal(context.docs.size, 2);
  assert.equal(context.requests.length, 4);
  context.docs.delete([...context.docs.keys()][0]);
  await assert.rejects(connectFixedTemplates(context));
  assert.equal(context.docs.size, 1);
});
for (const [field, value] of Object.entries({ status: "INSPECTING", name: "old", imageId: "other",
  content: "changed", messageType: "AD", emphasizeType: "TEXT", channelId: "other", templateId: "other",
  extra: "extra", buttons: [{}], quickReplies: [{}] })) {
  test("template drift blocks " + field, async () => {
    const ctx = store();
    await assert.rejects(auditFixedTemplates(async (...args) => ({ ...await ctx.request(...args), [field]: value })));
  });
}
test("approved variables match delivered facts, including zero and month rollover, with no recipient", () => {
  const count = preview(deduction()), period = preview(deduction(true)), month = preview(monthly());
  for (const p of [count, period, month]) {
    assert.equal(p.status, "review_only");
    assert.equal(p.sendAllowed, false);
    assert.equal(p.kakaoOptions.disableSms, true);
    assert.equal("to" in p, false);
  }
  assert.deepEqual(count.kakaoOptions.variables, { "#{수업일시}": "2027.01.05 09:30",
    "#{차감내역}": "횟수권 1회", "#{차감후정보}": "잔여 0회" });
  assert.equal(period.kakaoOptions.variables["#{차감후정보}"], "만료일 2027.01.30");
  assert.deepEqual(month.kakaoOptions.variables, { "#{대상월}": "2027년 1월", "#{미등록수업}": "2027.01.12 09:30",
    "#{미등록사유}": "수강권 이용기간 종료", "#{예약완료횟수}": "1" });
});
for (const [name, edit] of Object.entries({
  staff: r => r.cancellation.actor = "staff", reason: r => r.cancellation.reason = "desk",
  exception: r => r.deskException = true, unverified: r => r.identityVerified = false,
  excluded: r => r.recipientEligible = false, stale: r => r.observedAt = iso(-301),
  historical: r => r.cancellation.cancelledAt = r.receipt.cancelledAt = iso(-3600),
  holding: r => r.cancellation.holding = true, deletion: r => r.cancellation.classDeleted = true,
  rebook: r => r.cancellation.rebooked = true, other: r => r.receipt.otherReservationsUnchanged = false,
  schedule: r => r.receipt.fixedScheduleUnchanged = false, conflict: r => r.receipt.matchCount = 2,
  unrelated: r => r.receipt.bookingId = "402", member: r => r.receipt.memberId = "9001",
  pass: r => r.receipt.userTicketId = "302", missing: r => delete r.receipt,
  ambiguous: r => r.receipt.status = "submitted", undone: r => r.receipt.reversed = true,
  delta: r => r.receipt.after = r.receipt.before, unknown: r => delete r.receipt.after,
  event: r => r.receipt.cancelledAt = iso(-181),
})) test("deduction blocked: " + name, () => {
  for (const period of [true, false]) {
    const row = deduction(period); edit(row);
    assert.equal(preview(row).status, "held");
  }
});
for (const [name, edit] of Object.entries({
  old: r => r.run.startedAt = iso(-3600), pending: r => r.run.pending++, noRetry: r => r.run.retriesComplete = false,
  partial: r => r.exportProof.to = "2027-01-29", prior: r => r.exportProof.downloadedAt = iso(-45),
  review: r => r.run.review++, baseline: r => r.exportProof.baselineIntact = false,
  resolved: r => { r.exportProof.bookings.push({ ...r.slots[1], status: "booked" }); r.exportProof.total = r.exportProof.readCount = 2; },
  missing: r => r.exportProof.bookings.pop(), duplicate: r => r.exportProof.duplicates++,
  other: r => r.slots[1].finalAttempt.runId = "another", holiday: r => r.slots[1].reason = "closed",
  hold: r => r.slots[1].status = "hold", unproven: r => delete r.slots[1].finalAttempt,
  manifest: r => r.run.requestDigest = "invalid", mismatched: r => r.run.completedCount = 2,
  wrongMember: r => r.exportProof.memberId = "1002", wrongStaff: r => r.exportProof.bookings[0].staffId = "12",
})) test("monthly blocked: " + name, () => {
  const row = monthly(); edit(row);
  assert.equal(preview(row).status, "held");
});
test("same month and booking survive retries and attempted/unknown claims never become ready", () => {
  for (const row of [deduction(), monthly()]) {
    const actionKey = preview(row).actionKey;
    if (row.receipt) row.receipt.receiptId = "902";
    else row.slots[1].finalAttempt.attemptId = "new_attempt";
    assert.equal(preview(row).actionKey, actionKey);
    assert.equal(previewFixedNotice(row, { ...options, priorKeys: new Set([actionKey]) }).status, "held");
    assert.equal(previewFixedNotice(row, { now, connectedAt }).status, "held");
  }
  const night = Date.parse("2026-12-22T14:00:00.000Z");
  assert.equal(previewFixedNotice({ ...deduction(), observedAt: new Date(night).toISOString() },
    { ...options, now: night }).status, "deferred");
});
test("only successful ordinary scheduled imports run the check", () => {
  const mode = { apply: true, scheduledRun: true, download: true, notificationRefresh: false, manual: false,
    steps: ["memberProfiles", "reservations"].map(name => ({
      name, exitCode: 0, stdoutOk: true, stdout: { sourceImportId: "fixture-" + name },
    })) };
  assert.equal(shouldCheckFixedBookings(mode), true);
  for (const f of ["apply", "scheduledRun", "download", "notificationRefresh", "manual"])
    assert.equal(shouldCheckFixedBookings({ ...mode, [f]: !mode[f] }), false);
  for (const patch of [{ exitCode: 1 }, { stdout: {} }, { stdoutOk: false }]) {
    const changed = structuredClone(mode);
    Object.assign(changed.steps[1], patch);
    assert.equal(shouldCheckFixedBookings(changed), false);
  }
  assert.equal(shouldCheckFixedBookings({ ...mode, steps: [...mode.steps, mode.steps[0]] }), false);
});
test("scheduled readback: ignore old reports, require final evidence, no replay, no identifiers in output", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fixed-notices-")));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const dir = path.join(root, "2027-01-fixed-booking"), watch = path.join(root, "fixed-cancel-watch");
  for (const p of [dir, watch]) fs.mkdirSync(p, { mode: 0o700 });
  const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  const ctx = store();
  await connectFixedTemplates(ctx);
  const inspect = () => inspectFixedBookings({ db: ctx.db, now, root });
  fs.symlinkSync("missing", path.join(dir, "verified-" + (connectedAt - 1) + ".json"));
  assert.equal((await inspect()).unbooked, "awaiting_final_export");
  write(path.join(dir, "verified-" + (now - 10) + ".json"), { hits: [], verified: 0 });
  assert.equal((await inspect()).held.fixed_final_results_required, 1);
  const row = monthly();
  write(path.join(dir, "verified-extra-" + now + ".json"), { month: row.month, status: "final", runId: row.run.runId,
    retriesComplete: true, verified: 1, hits: [{ ...lesson, timeValid: true, count: 1 }], total: 1,
    baselineIntact: true, missing: 0, unexpected: 0, duplicates: 0, finalResults: [row] });
  write(path.join(watch, "deduction-confirmed-" + now + ".json"), deduction());
  const result = await inspect();
  assert.equal(result.review, 2);
  assert.equal(result.sendAllowed, false);
  assert.doesNotMatch(JSON.stringify(result), /synthetic|수업일시|1001|2027-01-05/);
  const priorManual = "alimtalkManualReceiptKeys/" + receiptKey(preview(deduction()).actionKey);
  ctx.docs.set(priorManual, {state: "claimed_no_retry"});
  assert.equal((await inspect()).priorOrDuplicate, 1);
  ctx.docs.delete(priorManual);
  write(path.join(watch, "deduction-confirmed-" + (now - 1) + ".json"), deduction());
  ctx.docs.set("alimtalkSends/" + preview(row).actionKey, { status: "unknown" });
  assert.equal((await inspect()).priorOrDuplicate, 3);
  assert.equal(ctx.docs.size, 3);
  ctx.docs.get([...ctx.docs.keys()][0]).imageId = "other";
  await assert.rejects(inspect());
});
