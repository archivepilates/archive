#!/usr/bin/env node
import { archiveAutomationPath } from "./lib/archive-automation-paths.mjs";
import { passRounds, verifiedPass } from "./lib/private-pass-progress.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  inactivePrivateBookingReason,
  isPrivateBooking,
} from "./lib/private-session-order-policy.mjs";
import {
  isAutoPrivateChartCancellationReason,
  isAutoPrivateChartReviewReason,
  privateChartRequestStatusFromSubmissions,
  reactivatedPrivateChartAlimtalk,
} from "./lib/private-chart-consistency.mjs";

const require = createRequire(import.meta.url);
const admin = require("../firebase/kangsain-functions/functions/node_modules/firebase-admin");

const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "archive-pilates";
const STUDIO_ID = process.env.STUDIOMATE_STUDIO_ID || process.env.MANAGER_STUDIO_ID || "5330";
const DEFAULT_OUT_DIR = archiveAutomationPath("automation/reports/private-session-ledger");

const args = parseArgs(process.argv.slice(2));
const memberIds = cleanString(args["member-ids"] || "")
  .split(",")
  .map(cleanString)
  .filter(Boolean);
const config = {
  apply: Boolean(args.apply),
  pruneStale: Boolean(args["prune-stale"]),
  all: Boolean(args.all),
  memberId: cleanString(args["member-id"] || args.member || ""),
  memberIds: [...new Set(memberIds)],
  memberName: cleanString(args.name || ""),
  memberPhone: normalizePhone(args.phone || ""),
  outDir: expandHome(cleanString(args["out-dir"] || DEFAULT_OUT_DIR)),
  writeLimit: numberValue(args["write-limit"] || "5000"),
};

if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exitCode = 1;
});

async function main() {
  if (args["pass-display-only"]) {
    if (!config.memberIds.length || config.all || config.pruneStale ||
        config.memberIds.some(id => !/^[1-9]\d*$/.test(id))) throw Error("invalid private display scope");
    let writes = 0;
    for (const id of config.memberIds) {
      writes += await db.runTransaction(async tx => {
        const bookings = await tx.get(db.collection("bookings").where("memberId", "==", id));
        const ledger = await tx.get(db.collection("privateSessionLedger").where("memberId", "==", id));
        const updates = displayUpdates(id, bookings.docs, ledger.docs);
        if (writes + updates.length > config.writeLimit || updates.length > 400) throw Error("private display write limit");
        if (config.apply) for (const { ref, patch } of updates) tx.update(ref, patch);
        return updates.length;
      });
    }
    console.log(JSON.stringify({ ok: true, mode: config.apply ? "apply" : "dry-run", displayWrites: writes }));
    return;
  }
  if (!config.all && !config.memberId && !config.memberIds.length && !config.memberName && !config.memberPhone) {
    throw new Error("Set --member-id, --member-ids, --name, --phone, or --all.");
  }
  const members = await loadMembers();
  if (!members.length) throw new Error("No members matched.");
  const rows = [];
  let plannedWrites = 0;
  for (const member of members) {
    const result = await recomputeMember(member);
    rows.push(result);
    plannedWrites += result.plannedWrites;
  }
  if (plannedWrites > config.writeLimit) {
    throw new Error(`Planned writes ${plannedWrites} exceed --write-limit=${config.writeLimit}.`);
  }
  // Include all pass projections in the budget before the first member is written.
  if (config.apply) {
    for (const [index, row] of rows.entries()) {
      await applyMemberPlan({
        member: members[index],
        ledgerEntries: row.ledgerUpserts,
        totalLedgerEntries: row.ledgerEntries.length,
        staleLedgerDeletes: row.staleLedgerDeletes,
        bookingPatches: row.bookingPatches,
        requestPatches: row.requestPatches,
        versions: row.versions,
      });
      row.applied = true;
    }
  }
  const summary = {
    ok: true,
    mode: config.apply ? "apply" : "dry-run",
    projectId: PROJECT_ID,
    studioId: STUDIO_ID,
    generatedAt: new Date().toISOString(),
    selectedMembers: members.length,
    plannedWrites,
    affectedBookings: rows.reduce((sum, row) => sum + row.bookingPatches.length, 0),
    affectedRequests: rows.reduce((sum, row) => sum + row.requestPatches.length, 0),
    ledgerEntries: rows.reduce((sum, row) => sum + row.ledgerEntries.length, 0),
    ledgerUpserts: rows.reduce((sum, row) => sum + row.ledgerUpserts.length, 0),
    staleLedgerDeletes: rows.reduce((sum, row) => sum + row.staleLedgerDeletes.length, 0),
  };
  mkdirSync(config.outDir, { recursive: true });
  const reportPath = path.join(
    config.outDir,
    `${new Date().toISOString().replace(/[:.]/g, "-")}-private-session-ledger-${config.apply ? "apply" : "dry-run"}.json`,
  );
  writeFileSync(reportPath, `${JSON.stringify({ summary, rows: rows.map(redactForReport) }, null, 2)}\n`);
  console.log(JSON.stringify({ summary, reportPath }, null, 2));
}

async function loadMembers() {
  if (config.memberIds.length) {
    const snaps = await db.getAll(...config.memberIds.map((memberId) => db.collection("memberProfiles").doc(memberId)));
    return snaps.map((snap, index) =>
      snap.exists
        ? { memberId: snap.id, ...(snap.data() || {}) }
        : { memberId: config.memberIds[index], name: "", phone: "" },
    );
  }
  if (config.memberId) {
    const snap = await db.collection("memberProfiles").doc(config.memberId).get();
    if (snap.exists) return [{ memberId: snap.id, ...(snap.data() || {}) }];
    return [{ memberId: config.memberId, name: "", phone: "" }];
  }
  let snap;
  if (config.memberPhone) {
    snap = await db.collection("memberProfiles").where("phone", "==", config.memberPhone).get();
  } else if (config.memberName) {
    snap = await db.collection("memberProfiles").where("name", "==", config.memberName).get();
  } else {
    snap = await db.collection("memberProfiles").where("studioId", "==", STUDIO_ID).get();
  }
  return snap.docs.map((doc) => ({ memberId: doc.id, ...(doc.data() || {}) }));
}

// No request/record reads, status changes, ledger creation or notification
// paths are allowed when an otherwise unchanged row gains display evidence.
function displayUpdates(memberId, bookingDocs, ledgerDocs) {
  const bookings = new Map();
  const timeline = new Map();
  for (const doc of bookingDocs) {
    const booking = doc.data();
    if (booking.memberId !== memberId || booking.studioId !== STUDIO_ID || !isCountablePrivateBooking(booking)) continue;
    if (doc.id === booking.bookingId) bookings.set(doc.id, doc);
    mergeTimelineRow(timeline, timelineRowFromBooking(booking));
  }
  const rows = [...timeline.values()].sort(compareTimelineRows);
  const rounds = passRounds(rows);
  const updates = [];
  for (const doc of ledgerDocs) {
    const entry = doc.data();
    const source = bookings.get(entry.bookingId);
    if (!source || entry.studioId !== STUDIO_ID || entry.memberId !== memberId) continue;
    const booking = source.data();
    const row = timeline.get(occurrenceKey(timelineRowFromBooking(booking)));
    if (!row || row.bookingId !== entry.bookingId || row.status !== entry.status ||
        row.startsAt !== timestampMillisFromValue(entry.startsAt) || row.staffName !== entry.staffName ||
        booking.sessionOrder?.counted !== true || (!row.pass && !entry.privatePassKey && !booking.privatePassPending)) continue;
    const round = rounds.get(entry.bookingId) ?? null;
    const patch = passFields(row, round);
    if (Object.keys(patch).some(key => entry[key] !== patch[key])) updates.push({ ref: doc.ref, patch });
    if (booking.privatePassPending || round !== (booking.privatePassRound?.round ?? null) ||
        (round && booking.privatePassRound?.source !== booking.emergencyImportHash)) {
      updates.push({ ref: source.ref, patch: { privatePassPending: false, privatePassRound: round ? { round, source: booking.emergencyImportHash } : null } });
    }
  }
  return updates;
}

async function recomputeMember(member) {
  const [bookingSnap, ledgerSnap, requestSnap] = await Promise.all([
    db.collection("bookings").where("memberId", "==", member.memberId).get(),
    db.collection("privateSessionLedger").where("memberId", "==", member.memberId).get(),
    db.collection("privateLessonChartRequests").where("memberId", "==", member.memberId).get(),
  ]);
  const bookings = bookingSnap.docs.map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
  const timeline = new Map();
  for (const booking of bookings) {
    if (!isCountablePrivateBooking(booking)) continue;
    mergeTimelineRow(timeline, timelineRowFromBooking(booking));
  }

  const ordered = [...timeline.values()].sort(compareTimelineRows);
  const rounds = passRounds(ordered);
  const ledgerEntries = ordered.map((row, index) => ledgerEntryFromTimeline(member, row, index + 1, rounds.get(row.bookingId)));
  const currentLedgerById = new Map(
    ledgerSnap.docs.map((doc) => [doc.id, { ledgerId: doc.id, ...(doc.data() || {}) }]),
  );
  const ledgerUpserts = ledgerEntries.filter((entry) => ledgerNeedsUpsert(entry, currentLedgerById.get(entry.ledgerId)));
  const ledgerByKey = new Map(ledgerEntries.map((entry) => [entry.occurrenceKey, entry]));
  const ledgerByBookingId = new Map(ledgerEntries.filter((entry) => entry.bookingId).map((entry) => [entry.bookingId, entry]));
  const bookingPatches = buildBookingPatches(bookings, ledgerByKey, ledgerByBookingId);
  const versions = new Map([...bookingSnap.docs, ...ledgerSnap.docs, ...requestSnap.docs]
    .map(doc => [doc.ref.path, doc.updateTime]));
  const recordsById = await loadChartRecordsByRequestId(requestSnap.docs, versions);
  const requestPatches = await buildRequestPatches(requestSnap.docs, recordsById, bookings, ledgerByKey, ledgerByBookingId);
  const expectedLedgerIds = new Set(ledgerEntries.map((entry) => entry.ledgerId));
  const staleLedgerDeletes = config.pruneStale
    ? ledgerSnap.docs.filter((doc) => !expectedLedgerIds.has(doc.id)).map((doc) => doc.id)
    : [];
  const plannedWrites = ledgerUpserts.length + staleLedgerDeletes.length + bookingPatches.length * 2 + requestPatches.length * 2 + 1;

  return {
    versions,
    memberId: member.memberId,
    memberName: member.name || ordered[0]?.memberName || "",
    sourceCounts: {
      bookings: bookingSnap.size,
      previousLedger: ledgerSnap.size,
      chartRequests: requestSnap.size,
      chartRecords: recordsById.size,
    },
    ledgerEntries,
    ledgerUpserts,
    staleLedgerDeletes,
    bookingPatches,
    requestPatches,
    plannedWrites,
    applied: false,
  };
}

function buildBookingPatches(bookings, ledgerByKey, ledgerByBookingId) {
  const now = admin.firestore.Timestamp.now();
  const patches = [];
  for (const booking of bookings) {
    const bookingId = String(booking.bookingId || booking.id || "");
    const key = occurrenceKey(timelineRowFromBooking(booking));
    const expectedByBooking = ledgerByBookingId.get(bookingId);
    const expectedByKey = ledgerByKey.get(key);
    const duplicateOfLedger = Boolean(expectedByKey?.bookingId && expectedByKey.bookingId !== bookingId);
    const expected = expectedByBooking || (duplicateOfLedger ? null : expectedByKey);
    const displayRound = expectedByBooking?.currentTicketRound ?? null;
    const displayChanged = displayRound !== (booking.privatePassRound?.round ?? null) ||
      (displayRound && booking.privatePassRound?.source !== booking.emergencyImportHash);
    const displayPatch = displayRound ? { round: displayRound, source: booking.emergencyImportHash } : null;
    const displayOnly = { bookingId, reason: "private_pass_display_only",
      before: { round: booking.privatePassRound?.round ?? null }, patch: { privatePassRound: displayPatch } };
    if (expected) {
      const currentRound = positiveNumber(booking.sessionOrder?.privateCumulativeRound);
      const currentCounted = booking.sessionOrder?.counted;
      if (currentRound !== expected.cumulativePrivateRound || currentCounted !== true) {
        patches.push({
          bookingId: booking.bookingId || booking.id,
          reason: "sync_private_session_order_from_ledger",
          before: sessionOrderSnapshot(booking),
          patch: {
            ...(displayChanged ? displayOnly.patch : {}),
            sessionOrder: {
              ...(booking.sessionOrder || {}),
              category: "private",
              cumulativeRound: expected.cumulativePrivateRound,
              privateCumulativeRound: expected.cumulativePrivateRound,
              counted: true,
              excludedReason: null,
              computedFrom: "privateSessionLedger",
              computedAt: now,
            },
            sessionOrderCorrection: {
              fromPrivateCumulativeRound: currentRound,
              toPrivateCumulativeRound: expected.cumulativePrivateRound,
              fromCounted: currentCounted ?? null,
              toCounted: true,
              reason: "private session ledger recompute",
              correctedAt: now,
            },
            updatedAt: now,
          },
        });
      } else if (displayChanged) patches.push(displayOnly);
      continue;
    }
    if (booking.sessionOrder?.counted === true || positiveNumber(booking.sessionOrder?.privateCumulativeRound)) {
      const reason = duplicateOfLedger ? "duplicate_source" : inactivePrivateBookingReason(booking) || "not_in_private_session_ledger";
      patches.push({
        bookingId: booking.bookingId || booking.id,
        reason,
        before: sessionOrderSnapshot(booking),
        patch: {
          ...(displayChanged ? displayOnly.patch : {}),
          sessionOrder: {
            ...(booking.sessionOrder || {}),
            category: isPrivateBooking(booking) ? "private" : "group",
            cumulativeRound: null,
            privateCumulativeRound: null,
            counted: false,
            excludedReason: reason,
            computedFrom: "privateSessionLedger",
            computedAt: now,
          },
          sessionOrderCorrection: {
            fromPrivateCumulativeRound: positiveNumber(booking.sessionOrder?.privateCumulativeRound),
            toPrivateCumulativeRound: null,
            fromCounted: booking.sessionOrder?.counted ?? null,
            toCounted: false,
            reason,
            correctedAt: now,
          },
          updatedAt: now,
        },
      });
    } else if (displayChanged) patches.push(displayOnly);
  }
  return patches;
}

async function buildRequestPatches(requestDocs, recordsById, bookings, ledgerByKey, ledgerByBookingId) {
  const now = admin.firestore.Timestamp.now();
  const patches = [];
  for (const doc of requestDocs) {
    const request = { requestId: doc.id, ...(doc.data() || {}) };
    const record = recordsById.get(request.requestId) || {};
    const key = occurrenceKey(timelineRowFromRequest(request));
    const ledger = ledgerByBookingId.get(String(request.bookingId || "")) || ledgerByKey.get(key);
    const requestCancelled = String(request.status || "") === "cancelled";
    const autoCancelled = requestCancelled &&
      isAutoPrivateChartCancellationReason(request.cancellationReason, request.cancellationSource);
    if (requestCancelled && !autoCancelled) continue;
    if (!ledger) {
      const replacement = replacementBookingForRequest(request, bookings, ledgerByKey, ledgerByBookingId);
      if (replacement) {
        const replacementKey = occurrenceKey(timelineRowFromBooking(replacement));
        const replacementLedger =
          ledgerByBookingId.get(String(replacement.bookingId || replacement.id || "")) ||
          ledgerByKey.get(replacementKey);
        const sessionNumber =
          replacementLedger?.cumulativePrivateRound || positiveNumber(replacement.sessionOrder?.privateCumulativeRound) || 1;
        patches.push({
          requestId: request.requestId,
          recordId: request.requestId,
          reason: "migrate_chart_request_to_rescheduled_booking",
          before: {
            sessionNumber: request.sessionNumber,
            status: request.status,
            bookingId: request.bookingId,
            lessonStartAt: request.lessonStartAt?.toDate?.()?.toISOString?.() || request.lessonStartAt || null,
          },
          requestPatch: {
            bookingId: replacement.bookingId || replacement.id,
            lectureId: replacement.lectureId || "",
            staffId: replacement.staffId || request.staffId || "",
            staffName: replacement.staffName || request.staffName || "",
            lessonDate: replacement.lectureDate || "",
            lessonStartAt: replacement.lectureStartAt || null,
            lessonEndAt: replacement.lectureEndAt || null,
            sessionNumber,
            sessionNumberCorrection: {
              from: positiveNumber(request.sessionNumber),
              to: sessionNumber,
              reason: "privateSessionLedger canonical round",
              correctedAt: now,
            },
            rescheduleCorrection: {
              fromBookingId: request.bookingId || null,
              toBookingId: replacement.bookingId || replacement.id || null,
              fromLessonStartAt: request.lessonStartAt || null,
              toLessonStartAt: replacement.lectureStartAt || null,
              fromSessionNumber: positiveNumber(request.sessionNumber),
              toSessionNumber: sessionNumber,
              reason: "rescheduled booking matched during privateSessionLedger recompute",
              correctedAt: now,
            },
            cancellationReason: null,
            cancellationSource: null,
            cancelledAt: null,
            ...(autoCancelled ? {
              status: privateChartRequestStatusFromSubmissions(request),
              alimtalk: reactivatedPrivateChartAlimtalk(request.alimtalk, { scheduleChanged: true }),
            } : {}),
            updatedAt: now,
          },
          recordPatch: {
            bookingId: replacement.bookingId || replacement.id,
            lectureId: replacement.lectureId || "",
            staffId: replacement.staffId || request.staffId || "",
            staffName: replacement.staffName || request.staffName || "",
            lessonDate: replacement.lectureDate || "",
            lessonStartAt: replacement.lectureStartAt || null,
            sessionNumber,
            sessionNumberCorrection: {
              from: positiveNumber(request.sessionNumber),
              to: sessionNumber,
              reason: "privateSessionLedger canonical round",
              correctedAt: now,
            },
            rescheduleCorrection: {
              fromBookingId: request.bookingId || null,
              toBookingId: replacement.bookingId || replacement.id || null,
              fromLessonStartAt: request.lessonStartAt || null,
              toLessonStartAt: replacement.lectureStartAt || null,
              fromSessionNumber: positiveNumber(request.sessionNumber),
              toSessionNumber: sessionNumber,
              reason: "rescheduled booking matched during privateSessionLedger recompute",
              correctedAt: now,
            },
            cancellationReason: null,
            cancellationSource: null,
            cancelledAt: null,
            notionSync: pendingNotionSync(record),
            updatedAt: now,
          },
          recordDeleteFields: autoCancelled ? staleRecordDeleteFields(record) : [],
        });
        continue;
      }
      // An automatic cancellation is already the canonical state while the
      // booking is absent from the ledger. Rewriting it would churn timestamps
      // and repeatedly enqueue the same Notion projection.
      if (requestCancelled && autoCancelled) continue;
      patches.push({
        requestId: request.requestId,
        recordId: request.requestId,
        reason: "chart_request_not_in_private_session_ledger",
        before: { sessionNumber: request.sessionNumber, status: request.status, bookingId: request.bookingId },
        requestPatch: {
          status: "cancelled",
          cancellationReason: "booking_not_in_private_session_ledger",
          cancellationSource: "system_booking_reconcile",
          cancelledAt: now,
          updatedAt: now,
          alimtalk: {
            ...(request.alimtalk || {}),
            status: request.alimtalk?.status === "sent" ? "sent" : "skipped",
            lastError: "booking_not_in_private_session_ledger",
          },
        },
        recordPatch: {
          sessionStatus: "cancelled",
          cancellationReason: "booking_not_in_private_session_ledger",
          cancellationSource: "system_booking_reconcile",
          cancelledAt: now,
          notionSync: pendingNotionSync(record),
          updatedAt: now,
        },
      });
      continue;
    }
    const roundChanged = positiveNumber(request.sessionNumber) !== ledger.cumulativePrivateRound;
    const staleRequestState = Boolean(
      autoCancelled ||
      (String(request.status || "") !== "cancelled" &&
        (request.cancelledAt || isAutoPrivateChartCancellationReason(request.cancellationReason, request.cancellationSource))),
    );
    const staleRecordState = Boolean(
      isAutoPrivateChartCancellationReason(record.cancellationReason, record.cancellationSource) ||
      (String(request.status || "") !== "cancelled" && (record.cancelledAt || record.sessionStatus === "cancelled")) ||
      (String(request.status || "") !== "cancelled" && isAutoPrivateChartReviewReason(record.notionProjectionControl?.reviewReason)),
    );
    if (roundChanged || staleRequestState || staleRecordState) {
      const reason = staleRequestState || staleRecordState
        ? "reactivate_chart_request_from_canonical_ledger"
        : "sync_chart_request_round_from_ledger";
      patches.push({
        requestId: request.requestId,
        recordId: request.requestId,
        reason,
        before: { sessionNumber: request.sessionNumber, status: request.status, bookingId: request.bookingId },
        requestPatch: {
          ...(roundChanged ? {
            sessionNumber: ledger.cumulativePrivateRound,
            sessionNumberCorrection: {
              from: positiveNumber(request.sessionNumber),
              to: ledger.cumulativePrivateRound,
              reason: "privateSessionLedger canonical round",
              correctedAt: now,
            },
          } : {}),
          ...(staleRequestState ? {
            status: privateChartRequestStatusFromSubmissions(request),
            cancellationReason: null,
            cancellationSource: null,
            cancelledAt: null,
            alimtalk: reactivatedPrivateChartAlimtalk(request.alimtalk),
          } : {}),
          updatedAt: now,
        },
        recordPatch: {
          ...(roundChanged ? {
            sessionNumber: ledger.cumulativePrivateRound,
            sessionNumberCorrection: {
              from: positiveNumber(request.sessionNumber),
              to: ledger.cumulativePrivateRound,
              reason: "privateSessionLedger canonical round",
              correctedAt: now,
            },
          } : {}),
          ...(staleRequestState || staleRecordState ? {
            cancellationReason: null,
            cancellationSource: null,
            cancelledAt: null,
          } : {}),
          notionSync: pendingNotionSync(record),
          updatedAt: now,
        },
        recordDeleteFields: staleRequestState || staleRecordState ? staleRecordDeleteFields(record) : [],
      });
    }
  }
  return patches;
}

async function loadChartRecordsByRequestId(requestDocs, versions) {
  const records = new Map();
  for (let offset = 0; offset < requestDocs.length; offset += 100) {
    const refs = requestDocs.slice(offset, offset + 100)
      .map((doc) => db.collection("privateLessonChartRecords").doc(doc.id));
    const snapshots = refs.length ? await db.getAll(...refs) : [];
    for (const snap of snapshots) {
      if (snap.exists) versions.set(snap.ref.path, snap.updateTime);
      if (snap.exists) records.set(snap.id, { recordId: snap.id, ...(snap.data() || {}) });
    }
  }
  return records;
}

function replacementBookingForRequest(request, bookings, ledgerByKey, ledgerByBookingId) {
  const linkedBooking = bookings.find(
    (booking) => String(booking.bookingId || booking.id || "") === String(request.bookingId || ""),
  );
  const explicitReplacementId = String(
    linkedBooking?.supersededByBookingId || linkedBooking?.sessionOrder?.supersededByBookingId || "",
  );
  if (explicitReplacementId) {
    const explicitReplacement = bookings.find(
      (booking) => String(booking.bookingId || booking.id || "") === explicitReplacementId,
    );
    if (explicitReplacement && isCountablePrivateBooking(explicitReplacement)) return explicitReplacement;
  }
  const requestStaff = staffOccurrenceIdentity(request.staffId, request.staffName);
  const requestStart = timestampMillisFromValue(request.lessonStartAt);
  const candidates = bookings
    .filter((booking) => String(booking.bookingId || booking.id || "") !== String(request.bookingId || ""))
    .filter((booking) => String(booking.lectureDate || "") === String(request.lessonDate || ""))
    .filter((booking) => staffOccurrenceIdentity(booking.staffId, booking.staffName) === requestStaff)
    .filter((booking) => isCountablePrivateBooking(booking))
    .filter((booking) => {
      const key = occurrenceKey(timelineRowFromBooking(booking));
      return Boolean(ledgerByBookingId.get(String(booking.bookingId || booking.id || "")) || ledgerByKey.get(key));
    })
    .sort((a, b) => {
      const aDistance = Math.abs(timestampMillisFromValue(a.lectureStartAt) - requestStart);
      const bDistance = Math.abs(timestampMillisFromValue(b.lectureStartAt) - requestStart);
      return aDistance - bDistance || bookingSourcePriority(String(a.bookingId || a.id || "")) - bookingSourcePriority(String(b.bookingId || b.id || ""));
    });
  return candidates.length === 1 ? candidates[0] : null;
}

// update() supports version preconditions. Keep set(..., {merge:true})
// semantics for nested maps without expanding timestamps or FieldValues.
function mergePaths(data, prefix = "", fields = {}) {
  for (const [key, value] of Object.entries(data)) {
    const field = prefix + key;
    if (value && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).length) {
      mergePaths(value, field + ".", fields);
    } else fields[field] = value;
  }
  return fields;
}

async function applyMemberPlan({
  versions,
  member,
  ledgerEntries,
  totalLedgerEntries,
  staleLedgerDeletes,
  bookingPatches,
  requestPatches,
}) {
  const guarded = (batch, ref, patch, create = false) => {
    const lastUpdateTime = versions.get(ref.path);
    if (!lastUpdateTime && create) return batch.create(ref, patch);
    if (!lastUpdateTime) throw Error("private session source changed");
    batch.update(ref, mergePaths(patch), { lastUpdateTime });
  };
  const chunks = [];
  const ledgerBatch = [];
  for (const id of staleLedgerDeletes) {
    const ref = db.collection("privateSessionLedger").doc(id);
    ledgerBatch.push((batch) => batch.delete(ref, { lastUpdateTime: versions.get(ref.path) }));
  }
  for (const entry of ledgerEntries) {
    const { occurrenceKey: _occurrenceKey, ...data } = entry;
    ledgerBatch.push((batch) => guarded(batch, db.collection("privateSessionLedger").doc(entry.ledgerId), removeUndefined(data), true));
  }
  chunks.push(...ledgerBatch);
  for (const item of bookingPatches) {
    chunks.push((batch) => guarded(batch, db.collection("bookings").doc(item.bookingId), item.patch));
  }
  for (const item of requestPatches) {
    chunks.push((batch) => guarded(batch, db.collection("privateLessonChartRequests").doc(item.requestId), item.requestPatch));
    chunks.push((batch) => {
      const recordRef = db.collection("privateLessonChartRecords").doc(item.recordId);
      const deletePatch = Object.fromEntries((item.recordDeleteFields || []).map((field) => [field, admin.firestore.FieldValue.delete()]));
      guarded(batch, recordRef, { ...item.recordPatch, ...deletePatch }, !Object.keys(deletePatch).length);
    });
  }
  for (let index = 0; index < chunks.length; index += 400) {
    const batch = db.batch();
    for (const applyToBatch of chunks.slice(index, index + 400)) applyToBatch(batch);
    await batch.commit();
  }
  await db.collection("opsState").doc(`privateSessionLedger_${member.memberId}`).set(
    {
      studioId: STUDIO_ID,
      memberId: member.memberId,
      memberName: member.name || "",
      ledgerEntries: totalLedgerEntries,
      ledgerUpserts: ledgerEntries.length,
      staleLedgerDeletes: staleLedgerDeletes.length,
      bookingPatches: bookingPatches.length,
      requestPatches: requestPatches.length,
      updatedAt: admin.firestore.Timestamp.now(),
    },
    { merge: true },
  );
}

function staleRecordDeleteFields(record) {
  const fields = [];
  if (record.sessionStatus === "cancelled") fields.push("sessionStatus");
  if (isAutoPrivateChartReviewReason(record.notionProjectionControl?.reviewReason)) {
    fields.push("notionProjectionControl.reviewReason");
  }
  return fields;
}

function pendingNotionSync(record) {
  return {
    ...(record.notionSync || {}),
    status: "pending",
    error: "",
  };
}

function passFields(row, passRound) {
  return {
    currentTicketRound: passRound ?? null,
    currentTicketTotalRounds: row.pass?.total ?? null,
    currentTicketRemaining: row.pass?.remaining ?? null,
    privatePassKey: row.pass?.key ?? null,
  };
}

function ledgerEntryFromTimeline(member, row, round, passRound) {
  const ledgerId = `private_ledger_${hash(`${row.memberId}|${row.startsAt}|${row.staffName}|${row.bookingId || row.usageEventId || ""}`).slice(0, 24)}`;
  const occurrence = occurrenceKey(row);
  return removeUndefined({
    ledgerId,
    occurrenceKey: occurrence,
    studioId: STUDIO_ID,
    memberId: row.memberId || member.memberId,
    memberName: row.memberName || member.name || "",
    bookingId: row.bookingId || "",
    usageEventId: row.usageEventId || "",
    canonicalUsageKey: row.canonicalUsageKey || occurrence,
    startsAt: admin.firestore.Timestamp.fromMillis(row.startsAt),
    staffName: row.staffName || "",
    ticketName: row.ticketName || "",
    cumulativePrivateRound: round,
    ...passFields(row, passRound),
    status: row.status || "reserved",
    computation: {
      computedAt: new Date().toISOString(),
      computedFrom: ["bookings"],
      policy: "bookings_single_reservation_snapshot_attended_or_today_future",
    },
    createdAt: admin.firestore.Timestamp.now(),
    updatedAt: admin.firestore.Timestamp.now(),
  });
}

function mergeTimelineRow(timeline, next) {
  const key = occurrenceKey(next);
  if (!key) return;
  const current = timeline.get(key);
  if (!current) {
    timeline.set(key, next);
    return;
  }
  const preferred = preferredTimelineSource(current, next);
  const fallback = preferred === current ? next : current;
  timeline.set(key, {
    ...current,
    ...next,
    pass: preferred.pass,
    syncedAt: preferred.syncedAt,
    passConflict: current.passConflict || next.passConflict ||
      (current.pass && next.pass && current.pass.key !== next.pass.key) ||
      (preferred.status !== betterStatus(current.status, next.status)),
    status: betterStatus(current.status, next.status),
    bookingId: preferred.bookingId || fallback.bookingId || "",
    usageEventId: current.usageEventId || next.usageEventId,
    canonicalUsageKey: current.canonicalUsageKey || next.canonicalUsageKey,
    ticketName: preferred.ticketName || fallback.ticketName,
    memberName: preferred.memberName || fallback.memberName,
    sourcePriority: Math.min(current.sourcePriority, next.sourcePriority),
  });
}

function preferredTimelineSource(a, b) {
  if ((b.sourcePriority ?? 9) !== (a.sourcePriority ?? 9)) return (b.sourcePriority ?? 9) < (a.sourcePriority ?? 9) ? b : a;
  if (b.status !== a.status) return betterStatus(a.status, b.status) === b.status ? b : a;
  return String(b.bookingId || "").localeCompare(String(a.bookingId || "")) < 0 ? b : a;
}

function timelineRowFromBooking(booking) {
  return {
    pass: verifiedPass(booking),
    syncedAt: timestampMillisFromValue(booking.privatePassObservedAt || booking.syncedAt),
    memberId: String(booking.memberId || ""),
    memberName: String(booking.memberName || ""),
    bookingId: String(booking.bookingId || booking.id || ""),
    startsAt: timestampMillisFromValue(booking.lectureStartAt),
    staffName: String(booking.staffName || ""),
    ticketName: String(booking.ticketName || ""),
    status: booking.attendanceStatus === "attended" ? "attended" : "reserved",
    sourcePriority: bookingSourcePriority(String(booking.bookingId || booking.id || "")),
  };
}

function timelineRowFromRequest(request) {
  return {
    memberId: String(request.memberId || ""),
    memberName: String(request.memberName || ""),
    bookingId: String(request.bookingId || ""),
    startsAt: timestampMillisFromValue(request.lessonStartAt),
    staffName: String(request.staffName || ""),
    ticketName: "",
    status: "reserved",
    sourcePriority: bookingSourcePriority(String(request.bookingId || "")),
  };
}

function isCountablePrivateBooking(booking) {
  const bookingId = String(booking?.bookingId || booking?.id || "");
  if (bookingId.startsWith("usage_booking_")) return false;
  if (inactivePrivateBookingReason(booking)) return false;
  return true;
}

function ledgerNeedsUpsert(next, current) {
  if (!current) return true;
  return [
    ...(next.privatePassKey || current.privatePassKey ?
      ["privatePassKey", "currentTicketRound", "currentTicketTotalRounds", "currentTicketRemaining"] : []),
    "bookingId",
    "memberId",
    "staffName",
    "status",
    "cumulativePrivateRound",
    "ticketName",
  ].some((key) => String(next[key] ?? "") !== String(current[key] ?? "")) ||
    timestampMillisFromValue(next.startsAt) !== timestampMillisFromValue(current.startsAt);
}

function occurrenceKey(row) {
  if (!row.memberId || !row.startsAt) return "";
  return [row.memberId, normalizeName(row.staffName), row.startsAt].join("|");
}

function compareTimelineRows(a, b) {
  return a.startsAt - b.startsAt || String(a.bookingId || a.usageEventId || "").localeCompare(String(b.bookingId || b.usageEventId || ""));
}

function betterStatus(a, b) {
  const priority = { attended: 3, reserved: 2 };
  return (priority[b] || 0) > (priority[a] || 0) ? b : a;
}

function sessionOrderSnapshot(booking) {
  return {
    privateCumulativeRound: booking.sessionOrder?.privateCumulativeRound ?? null,
    counted: booking.sessionOrder?.counted ?? null,
    excludedReason: booking.sessionOrder?.excludedReason ?? null,
  };
}

function bookingSourcePriority(bookingId) {
  const id = String(bookingId || "");
  if (!id) return 9;
  if (id.startsWith("usage_booking_")) return 1;
  if (id.startsWith("excel_booking_")) return 2;
  if (id.startsWith("excel_") || id.startsWith("usage_")) return 3;
  return 0;
}

function timestampMillisFromValue(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (typeof value === "number") return value;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function positiveNumber(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function staffOccurrenceIdentity(staffId, staffName) {
  return normalizeName(staffName || "") || String(staffId || "");
}

function normalizeName(value) {
  return String(value || "").replace(/\s+/g, "").replace(/님$/g, "").replace(/\d+$/g, "").trim();
}

function normalizePhone(value) {
  return String(value || "").replace(/\D/g, "");
}

function cleanString(value) {
  return String(value || "").trim();
}

function numberValue(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith("--")) continue;
    const key = value.slice(2);
    const next = values[index + 1];
    if (!next || next.startsWith("--")) parsed[key] = true;
    else {
      parsed[key] = next;
      index += 1;
    }
  }
  return parsed;
}

function expandHome(value) {
  if (!value.startsWith("~")) return value;
  return path.join(os.homedir(), value.slice(1));
}

function removeUndefined(value) {
  if (Array.isArray(value)) return value.map(removeUndefined);
  if (!value || typeof value !== "object") return value;
  if (typeof value.toDate === "function" || typeof value.toMillis === "function") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, removeUndefined(item)]),
  );
}

function redactForReport(row) {
  const redactLedgerEntry = (entry) => ({
    ledgerId: entry.ledgerId,
    bookingId: entry.bookingId,
    usageEventId: entry.usageEventId,
    startsAt: entry.startsAt?.toDate?.()?.toISOString?.() || entry.startsAt,
    staffName: entry.staffName,
    ticketName: entry.ticketName,
    cumulativePrivateRound: entry.cumulativePrivateRound,
    status: entry.status,
  });
  return {
    ...row,
    ledgerEntries: row.ledgerEntries.map(redactLedgerEntry),
    ledgerUpserts: row.ledgerUpserts.map(redactLedgerEntry),
  };
}

function hash(value) {
  return createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
}
