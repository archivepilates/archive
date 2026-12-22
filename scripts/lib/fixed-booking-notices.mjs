import { createHash } from "node:crypto";
import { fixedTemplates } from "./fixed-booking-templates.mjs";
import { memberDispatchWindow } from "./member-dispatch-window.mjs";

const hash = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const id = value => typeof value === "string" && /^[1-9]\d*$/.test(value);
const key = value => typeof value === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(value);
const whole = value => Number.isSafeInteger(value) && value >= 0;
const day = value => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const clock = value => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const same = (a, b, keys) => keys.every(k => a[k] != null && b?.[k] === a[k]);
const slotFields = ["registrationId", "lectureId", "date", "time", "staffId"];
const validSlot = row => key(row.registrationId) && id(row.lectureId) && id(row.staffId) &&
  day(row.date) && clock(row.time) && row.lessonType === "regular_group";
const at = value => typeof value === "string" && value.length === 24 && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value ? Date.parse(value) : NaN;
const timeLabel = row => row.date.replaceAll("-", ".") + " " + row.time;
const check = (condition, reason) => { if (!condition) throw Error("fixed_" + reason); };
const reasons = new Map([["pass_expired", "수강권 이용기간 종료"], ["count_exhausted", "수강권 잔여 횟수 부족"]]);

function deduction(row, connectedAt, observed) {
  const { booking, cancellation, receipt } = row;
  check(booking?.source === "fixed_booking_receipt" && validSlot(booking) && id(booking.bookingId) &&
    id(booking.userTicketId) && same(row, booking, ["studioId", "memberId"]), "booking_unverified");
  const fields = ["studioId", "memberId", "bookingId", "userTicketId", "lectureId"];
  const when = at(cancellation?.cancelledAt);
  check(cancellation?.source === "studiomate_past_history" && same(booking, cancellation, fields) &&
    cancellation.actor === "member" && cancellation.status === "cancelled" &&
    cancellation.reason === "member_self_cancel" && cancellation.rebooked === false &&
    cancellation.holding === false && cancellation.classDeleted === false &&
    at(booking.bookedAt) < when && when > connectedAt && when < Date.parse(booking.date + "T" + booking.time + ":00+09:00"),
  "self_cancel_unverified");
  check(receipt?.source === "studiomate_deduction_readback" && same(booking, receipt, fields) &&
    receipt.cancelledAt === cancellation.cancelledAt && id(receipt.receiptId) && receipt.status === "confirmed" &&
    receipt.ticketKind === booking.ticketKind && receipt.matchCount === 1 && receipt.reversed === false &&
    receipt.otherReservationsUnchanged === true && receipt.fixedScheduleUnchanged === true &&
    when <= at(receipt.appliedAt) && at(receipt.appliedAt) <= observed, "deduction_unverified");
  let amount, after;
  if (receipt.ticketKind === "count") {
    check(whole(receipt.before) && whole(receipt.after) && receipt.before - receipt.after === 1 &&
      receipt.countDeducted === 1 && receipt.daysDeducted === 0, "count_delta");
    amount = "횟수권 1회"; after = "잔여 " + receipt.after + "회";
  } else {
    check(receipt.ticketKind === "period" && day(receipt.before) && day(receipt.after) &&
      Date.parse(receipt.before) - Date.parse(receipt.after) === 3 * 86400000 &&
      receipt.daysDeducted === 3 && receipt.countDeducted === 0, "period_delta");
    amount = "기간권 3일"; after = "만료일 " + receipt.after.replaceAll("-", ".");
  }
  return { event: booking.bookingId, variables: {
    "#{수업일시}": timeLabel(booking), "#{차감내역}": amount, "#{차감후정보}": after,
  } };
}

function monthly(row, connectedAt, observed) {
  const { month, slots, run, exportProof } = row;
  const first = month + "-01";
  check(day(first) && at(run?.startedAt) > connectedAt && at(run.startedAt) <= at(run.closedAt) &&
    at(run.closedAt) <= observed && observed < Date.parse(first + "T00:00:00+09:00") &&
    run.month === month && run.status === "final" && run.retriesComplete === true &&
    run.pending === 0 && run.review === 0 && key(run.runId), "month_not_final");
  const last = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).toISOString().slice(0, 10);
  check(exportProof?.source === "studiomate_reservation_excel" && exportProof.from === first && exportProof.to === last &&
    exportProof.runId === run.runId && exportProof.memberId === row.memberId && exportProof.studioId === row.studioId &&
    at(exportProof.downloadedAt) >= at(run.closedAt) && at(exportProof.downloadedAt) <= observed &&
    whole(exportProof.total) && exportProof.total === exportProof.readCount &&
    exportProof.duplicates === 0 && exportProof.unexpected === 0 && exportProof.missing === 0 &&
    exportProof.baselineIntact === true && Array.isArray(exportProof.bookings) &&
    exportProof.bookings.length <= exportProof.total, "month_export_unverified");
  check(Array.isArray(slots) && slots.length > 0 && slots.length === run.requestCount &&
    run.requestDigest === hash(slots.map(s => slotFields.map(k => s[k]))), "request_mismatch");
  const classes = new Set(), times = new Set(), failed = [], booked = new Set();
  for (const slot of slots) {
    const start = timeLabel(slot);
    check(validSlot(slot) && slot.date.startsWith(month + "-") && !classes.has(slot.lectureId) &&
      !times.has(start) && same(row, slot, ["memberId", "studioId"]) && slot.runId === run.runId, "slot_mismatch");
    classes.add(slot.lectureId); times.add(start);
    const matches = exportProof.bookings.filter(b => b.lectureId === slot.lectureId ||
      (b.date === slot.date && b.time === slot.time));
    if (slot.status === "booked") {
      check(matches.length === 1 && id(slot.bookingId) && !booked.has(slot.bookingId) &&
        same(slot, matches[0], ["memberId", "studioId", "staffId", "lectureId", "date", "time", "bookingId", "status"]),
      "reservation_mismatch");
      booked.add(slot.bookingId);
      continue;
    }
    const attempt = slot.finalAttempt;
    check(!matches.length && slot.status === "failed" && reasons.has(slot.reason) &&
      attempt?.source === "studiomate_registration_result" && attempt.status === "failed" &&
      id(attempt.userTicketId) && key(attempt.attemptId) &&
      same(slot, attempt, [...slotFields, "memberId", "studioId", "runId", "reason"]) &&
      at(run.startedAt) <= at(attempt.at) && at(attempt.at) <= at(run.closedAt), "failure_unverified");
    failed.push(slot);
  }
  check(failed.length > 0 && run.failureCount === failed.length && run.completedCount === booked.size, "totals_mismatch");
  failed.sort((a, b) => timeLabel(a).localeCompare(timeLabel(b)));
  return { event: [row.memberId, month], variables: {
    "#{대상월}": month.slice(0, 4) + "년 " + Number(month.slice(5)) + "월",
    "#{미등록수업}": failed.map(timeLabel).join("\n"),
    "#{미등록사유}": [...new Set(failed.map(s => reasons.get(s.reason)))].join("\n"),
    "#{예약완료횟수}": String(booked.size),
  } };
}

// Review only. A file or Excel omission cannot issue a ticket change, claim or member message.
export function previewFixedNotice(row, { now, connectedAt, priorKeys }) {
  const blocked = reason => ({ status: "held", reason, sendAllowed: false });
  try {
    check(Number.isSafeInteger(now) && Number.isSafeInteger(connectedAt) && connectedAt > 0 && now > connectedAt &&
      row.studioId === "5330" && id(row.memberId) && row.deskException === false && row.identityVerified === true &&
      row.recipientEligible === true && row.coverage === "complete", "source_incomplete");
    const observed = at(row.observedAt);
    check(observed <= now && now - observed <= 5 * 60_000 && observed > connectedAt, "source_stale");
    check(["deduction", "unbooked"].includes(row.kind), "unknown_type");
    const { event, variables } = (row.kind === "deduction" ? deduction : monthly)(row, connectedAt, observed);
    const actionKey = "fixed_" + hash([row.studioId, row.kind, event]);
    check(priorKeys instanceof Set && !priorKeys.has(actionKey), "prior_or_unknown");
    const spec = fixedTemplates[row.kind];
    const rendered = spec.content.replace(/#\{[^}]+\}/g, token => variables[token]);
    check(!rendered.includes("undefined") && rendered.length <= 1000, "message_length");
    return { status: memberDispatchWindow(now).allowed ? "review_only" : "deferred", actionKey, sendAllowed: false,
      kakaoOptions: { pfId: spec.channelId, templateId: spec.templateId, variables, disableSms: true } };
  } catch (error) {
    return blocked(/^fixed_[a-z_]+$/.test(error.message) ? error.message : "fixed_invalid_evidence");
  }
}
