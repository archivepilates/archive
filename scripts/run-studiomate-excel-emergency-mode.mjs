#!/usr/bin/env node
import { archiveAutomationPath } from "./lib/archive-automation-paths.mjs";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { recordAutomationStatus } from "./lib/archive-core-ops-logging.mjs";
import { cleanupImportedSourceFiles } from "./lib/imported-source-retention.mjs";
import { gapReadbackStatus, pendingGapReadback } from "./lib/notification-gap-readback.mjs";
import { membershipContractDiscoveryWarning } from "./lib/studiomate-membership-contract-observer.mjs";
import { acquireStudioMateSyncRun } from "./lib/studiomate-sync-run-lock.mjs";
import { shouldRunClassCorrection } from "./run-class-cancellation-correction.mjs";
import { shouldPublishHelpCurrentPasses } from "../services/archive-help-member-access/current-pass-snapshot.mjs";
import { helpMemberSyncEnabled, helpMemberAttendanceSyncEnabled } from "./lib/help-member-sync-activation.mjs";
import { longAbsenceHoldingCutover, ticketNoticeNativeCutover } from "./lib/long-absence-holding-activation.mjs";
import { shouldCheckFixedBookings } from "./lib/fixed-booking-watch.mjs";
import {
  isExcludedPrivateBooking,
  isPrivateBooking,
} from "./lib/private-session-order-policy.mjs";
import {
  loadSyncRunEvidence,
  studioMateReservationSyncWindow,
} from "./lib/system-health-current-state.mjs";

const require = createRequire(import.meta.url);
const admin = require("../firebase/kangsain-functions/functions/node_modules/firebase-admin");

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const download = args.has("--download");
const scheduledRun = args.has("--scheduled-run");
const notificationRefresh = args.has("--notification-refresh");
const reservationFile = valueArg("--reservation-file");
const memberFile = valueArg("--member-file");
const requestedStartDate = valueArg("--start-date");
const requestedEndDate = valueArg("--end-date");
const normalReportDir = archiveAutomationPath("automation/reports/excel-emergency-mode");
const reportDir = notificationRefresh ? archiveAutomationPath("automation/reports/notification-refresh") : normalReportDir;
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "archive-pilates";
const STUDIO_ID = process.env.STUDIOMATE_STUDIO_ID || "5330";

if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const steps = [];
const syncRun = apply && download ? await acquireStudioMateSyncRun({ waitMs: scheduledRun ? 10 * 60_000 : 0 }) : null;
if (syncRun && !syncRun.acquired) {
  console.log(JSON.stringify({ ok: true, status: 'deferred', skipped: 'excel_sync_already_running', finishedAt: new Date().toISOString() }));
  process.exit(0);
}
let attendanceScratch;
try {
const shouldCollectAttendance=helpMemberAttendanceSyncEnabled()&&helpMemberSyncEnabled()
  &&apply&&download&&scheduledRun&&!notificationRefresh&&!memberFile&&!reservationFile&&!requestedStartDate&&!requestedEndDate;
let attendanceFile;
if(shouldCollectAttendance){
  process.env.HELP_MEMBER_ATTENDANCE_SYNC="enabled";
  try{attendanceScratch=mkdtempSync(path.join(tmpdir(),"archive-help-attendance-"));attendanceFile=path.join(attendanceScratch,"source.json");}
  catch{/* Skip optional attendance without interrupting the normal sync. */}
}
let downloadedMemberFile = "";
let downloadedReservationFile = "";
let downloadedDeletedClassFile = "";
let downloadedReservationRange = null;
let contractSourceDownloadedAt = "";
const previousSyncEvidence = download ? loadSyncRunEvidence(normalReportDir, { maxAgeMinutes: 95 }) : {};
const reservationWindow = download
  ? studioMateReservationSyncWindow({
      requestedStartDate,
      requestedEndDate,
      evidence: previousSyncEvidence,
    })
  : null;

let downloadFailedWithoutMember = false;
const gapReadback = apply && scheduledRun && download && !notificationRefresh &&
  !memberFile && !reservationFile && !requestedStartDate && !requestedEndDate &&
  PROJECT_ID === "archive-pilates" && STUDIO_ID === "5330" ? pendingGapReadback(normalReportDir) : null;
const verifyGap = gapReadback ? ["--verify-notification-gap"] : [];
const readPrivatePasses = apply && download && scheduledRun && !notificationRefresh && !memberFile &&
  !reservationFile && !requestedStartDate && !requestedEndDate && PROJECT_ID === "archive-pilates" && STUDIO_ID === "5330";
if (download) {
  // Conservative freshness: the member export is fetched before the other files.
  const downloadStartedAt = new Date().toISOString();
  const downloadStep = runStep("download", [
    "scripts/emergency-download-studiomate-excels.mjs",
    "--kind",
    "all",
    "--start-date",
    reservationWindow.startDate,
    "--end-date",
    reservationWindow.endDate,
    ...(apply ? ["--apply"] : ["--dry-run"]),
    ...(readPrivatePasses ? ["--private-pass-readback"] : []),
    ...(attendanceFile?["--help-attendance-out",attendanceFile]:[]),
  ]);
  steps.push(downloadStep);
  downloadedMemberFile = downloadStep.stdout?.downloads?.member?.archivePath || downloadStep.stdout?.downloads?.member?.stagingPath || "";
  downloadedReservationFile =
    downloadStep.stdout?.downloads?.reservation?.archivePath || downloadStep.stdout?.downloads?.reservation?.stagingPath || "";
  downloadedReservationRange = downloadStep.stdout?.downloads?.reservation?.range || null;
  downloadedDeletedClassFile =
    downloadStep.stdout?.downloads?.deletedClass?.archivePath || downloadStep.stdout?.downloads?.deletedClass?.stagingPath || "";
  downloadFailedWithoutMember = apply && (downloadStep.exitCode !== 0 || downloadStep.stdout?.ok !== true
    || !downloadedMemberFile || !downloadedReservationFile);
  if (downloadFailedWithoutMember && downloadStep.exitCode === 0) {
    downloadStep.exitCode = 1;
    downloadStep.stderr = 'download_evidence_incomplete';
  }
  if (apply && downloadStep.exitCode === 0 && downloadedMemberFile && !memberFile) {
    contractSourceDownloadedAt = downloadStartedAt;
  }
}

if (!downloadFailedWithoutMember) {
  steps.push(
    runStep("memberProfiles", [
      "scripts/emergency-import-studiomate-member-excel.mjs",
      ...verifyGap,
      ...(memberFile || downloadedMemberFile ? ["--file", memberFile || downloadedMemberFile] : []),
      "--allow-new-excel-profiles",
      ...(!notificationRefresh ? ["--queue-contact-sync"] : []),
      ...(notificationRefresh ? ['--preserve-contact-sync'] : []),
      ...(contractSourceDownloadedAt && !notificationRefresh ? ["--contract-source-downloaded-at", contractSourceDownloadedAt] : []),
      ...(contractSourceDownloadedAt && !notificationRefresh ? ["--holding-source-downloaded-at", contractSourceDownloadedAt] : []),
      ...(apply ? ["--apply"] : []),
    ]),
  );
  const memberImportStep = steps.at(-1);
  const memberImportSucceeded = memberImportStep?.exitCode === 0 && memberImportStep?.stdoutOk !== false;
  const holdingRosterDiscovery = memberImportStep?.stdout?.holdingRosterDiscovery;
  if (holdingRosterDiscovery?.ok === false) steps.push({ name: "holdingRosterDiscovery", exitCode: 0,
    stdoutOk: false, stdout: holdingRosterDiscovery, stderr: "Holding roster retained; source readback requires review" });
  const contractDiscoveryWarning = membershipContractDiscoveryWarning(memberImportStep?.stdout);
  if (contractDiscoveryWarning) steps.push(contractDiscoveryWarning);
  if (!notificationRefresh && apply && download && contractSourceDownloadedAt && memberImportSucceeded
    && process.env.STUDIOMATE_MEMBERSHIP_CONTRACT_COMPLETION === "enabled") {
    steps.push(runStep("membershipContractCompletion", ["scripts/process-studiomate-membership-contract-completions.mjs", "--apply",
      ...(scheduledRun ? ["--send-signature-reminders"] : [])]));
  }

  steps.push(
    runStep("memberPhoneDedupe", [
      "scripts/reconcile-member-phone-duplicates.mjs",
      ...(apply ? ["--apply"] : []),
    ]),
  );

  steps.push(
    runStep("reservations", [
      "scripts/emergency-import-studiomate-reservation-excel.mjs",
      ...(readPrivatePasses && downloadedReservationFile ? ["--private-pass-readback"] : []),
      ...verifyGap,
      ...(reservationFile || downloadedReservationFile ? ["--file", reservationFile || downloadedReservationFile] : []),
      ...(downloadedReservationRange?.startDate ? ["--start-date", downloadedReservationRange.startDate] : []),
      ...(downloadedReservationRange?.endDate ? ["--end-date", downloadedReservationRange.endDate] : []),
      ...(apply ? ["--apply"] : []),
    ]),
  );

  if (downloadedDeletedClassFile) {
    steps.push(
      runStep("deletedClassLogs", [
        "scripts/emergency-import-studiomate-deleted-class-excel.mjs",
        ...verifyGap,
        "--file",
        downloadedDeletedClassFile,
        ...(apply ? ["--apply"] : []),
      ]),
    );
  }

  if (apply) {
    const reservationStep = steps.find((step) => step.name === "reservations");
    const affectedPrivateMemberIds = stringArray(reservationStep?.stdout?.affectedPrivateMemberIds);
    if (affectedPrivateMemberIds.length) {
      const delta = runStep("privateSessionLedgerDelta", [
        "scripts/recompute-private-session-ledger.mjs",
        "--member-ids",
        affectedPrivateMemberIds.join(","),
        "--apply",
      ]);
      steps.push(delta);
      if (delta.exitCode === 0) {
        steps.push(await verifyPrivateSessionOrderDelta(affectedPrivateMemberIds));
      }
    } else {
      steps.push(skippedStep("privateSessionLedgerDelta", "no changed private bookings"));
    }
    const displayIds = stringArray(reservationStep?.stdout?.displayOnlyPrivateMemberIds);
    if (displayIds.length) {
      steps.push(runStep("privatePassDisplay", ["scripts/recompute-private-session-ledger.mjs",
        "--member-ids", displayIds.join(","), "--pass-display-only", "--apply"]));
    }
  }
}

if (apply && download && !downloadFailedWithoutMember && !notificationRefresh) {
  steps.push(runStep("staffEmployment", ["scripts/sync-studiomate-staffs-from-browser.mjs", "--apply", "--if-due"]));
  if (process.env.STUDIOMATE_HOLDING_SOURCE_SCAN === "enabled") {
    if (holdingRosterReady(steps))
      steps.push(runStep("holdingSource", ["scripts/run-studiomate-holding-sync.mjs", "--from-roster", "--apply"]));
    else steps.push(skippedStep("holdingSource", "fresh successful holding roster discovery required"));
  }
}

if (shouldRunClassCorrection({apply, download, scheduledRun, notificationRefresh, steps})) {
  steps.push(runStep("classCancellationCorrection", ["scripts/run-class-cancellation-correction.mjs", "--apply", "--scheduled-run"]));
}

// Sidecars are not evidence of member/reservation import success.
const sidecars = new Set(["staffEmployment", "holdingSource", "classCancellationCorrection"]);
if (apply && download && scheduledRun
  && !notificationRefresh && !memberFile && !reservationFile && !requestedStartDate && !requestedEndDate
  && longAbsenceHoldingCutover() != null
  && !downloadFailedWithoutMember && ["memberProfiles", "reservations"].every(name =>
    steps.some(step => step.name === name && step.exitCode === 0 && step.stdoutOk !== false))) {
  sidecars.add("longAbsenceHolding");
  steps.push(runStep("longAbsenceHolding", ["firebase/kangsain-functions/functions/node_modules/tsx/dist/cli.mjs",
    "scripts/run-long-absence-native-holding.ts", "--scheduled-apply"]));
}
if (apply && download && scheduledRun && !notificationRefresh && !memberFile && !reservationFile
  && !requestedStartDate && !requestedEndDate && ticketNoticeNativeCutover() != null
  && !downloadFailedWithoutMember && ["memberProfiles", "reservations"].every(name =>
    steps.some(step => step.name === name && step.exitCode === 0 && step.stdoutOk !== false))) {
  sidecars.add("ticketNoticeNative");
  steps.push(runStep("ticketNoticeNative", ["firebase/kangsain-functions/functions/node_modules/tsx/dist/cli.mjs",
    "scripts/run-ticket-notice-native-source.ts", "--scheduled-apply"]));
}
const memberDownload=steps.find(step=>step.name==="download")?.stdout?.downloads?.member;
if (shouldPublishHelpCurrentPasses({enabled:helpMemberSyncEnabled(),
  apply,download,scheduledRun,notificationRefresh,steps,memberDownload,
  manualSources:Boolean(memberFile||reservationFile||requestedStartDate||requestedEndDate)})) {
  sidecars.add("helpMemberRoster");
  steps.push(runStep("helpMemberRoster",["scripts/publish-help-current-passes.mjs",
    "--general-scheduled-run","--source-sha256",memberDownload.sha256,
    ...(attendanceFile?["--attendance-file",attendanceFile]:[])]));
}
if (PROJECT_ID === "archive-pilates" && STUDIO_ID === "5330" && shouldCheckFixedBookings({
  apply, download, scheduledRun, notificationRefresh, steps,
  manual: Boolean(memberFile || reservationFile || requestedStartDate || requestedEndDate),
})) {
  sidecars.add("fixedBookingNoticeCheck");
  steps.push(runStep("fixedBookingNoticeCheck", ["scripts/connect-fixed-booking-templates.mjs", "--check"]));
}
const failed = steps.filter((step) => !sidecars.has(step.name) && step.exitCode && step.exitCode !== 0);
const warnings = steps.filter((step) => step.stdoutOk === false || step.requiredFailed ||
  (sidecars.has(step.name) && step.exitCode !== 0));
if (gapReadback && !downloadFailedWithoutMember) {
  gapReadback.status = gapReadbackStatus(steps);
  if (gapReadback.status !== "planned_rows_matched") warnings.push({ name: "notificationGapReadback" });
}
const sourceImportIds = steps
  .map((step) => (step.stdout && typeof step.stdout === "object" ? step.stdout.sourceImportId : ""))
  .filter(Boolean);
const sourceFileCleanup = await cleanupDownloadedCounterparts();
const summary = {
  ok: failed.length === 0,
  ...(gapReadback && !downloadFailedWithoutMember ? { gapReadback } : {}),
  status: failed.length ? "failed" : warnings.length ? "partial" : "success",
  mode: apply ? "apply" : "dry-run",
  download,
  notificationRefresh,
  source: notificationRefresh ? "studiomate_notification_refresh" : "studiomate_excel_emergency_mode",
  skippedImports: downloadFailedWithoutMember ? "download failed or produced no member Excel file" : "",
  sourceImportIds,
  sourceFileCleanup,
  reservationWindow,
  previousSyncEvidence: download
    ? {
        latestAttemptSucceeded: previousSyncEvidence.latestAttemptSucceeded,
        lastSuccessAt: previousSyncEvidence.lastSuccessAt,
        consecutiveFailures: previousSyncEvidence.consecutiveFailures,
        reservationRange: previousSyncEvidence.reservationRange,
      }
    : null,
  steps,
  finishedAt: new Date().toISOString(),
};

mkdirSync(reportDir, { recursive: true });
const reportPath = path.join(reportDir, `${new Date().toISOString().replace(/[:.]/g, "-")}-run-${apply ? "apply" : "dry-run"}.json`);
writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
await recordAutomationStatus(db, {
  automationId: notificationRefresh ? "studiomate-notification-refresh" : "studiomate-excel-sync",
  title: notificationRefresh ? "StudioMate 알림 원본 갱신" : "StudioMate Excel sync",
  ownerArea: "studiomate",
  status: failed.length ? "failed" : warnings.length ? "warning" : "healthy",
  lastResult: failed.length
    ? `${failed.length}개 단계 실패: ${failed.map((step) => step.name).join(", ")}`
    : warnings.length
      ? `${warnings.length}개 단계 확인 필요: ${warnings.map((step) => step.name).join(", ")}`
    : `${apply ? "apply" : "dry-run"} 완료 · ${steps.length}단계`,
  sourceImportIds,
  runId: path.basename(reportPath, ".json"),
  warnings: [
    downloadFailedWithoutMember ? "download failed or produced no member Excel file" : "",
    ...warnings.map((step) => `${step.name}: ok=false`),
    ...steps.filter((step) => step.stderr).map((step) => `${step.name}: ${step.stderr.slice(0, 180)}`),
  ].filter(Boolean),
});
console.log(JSON.stringify({ ...summary, reportPath }, null, 2));
if (failed.length) process.exitCode = 1;
} finally {
  try{if(attendanceScratch)rmSync(attendanceScratch,{recursive:true,force:true});}finally{await syncRun?.release();}
}

function runStep(name, command) {
  return runCommandStep(name, [process.execPath, ...command]);
}

function holdingRosterReady(runSteps) {
  const member = runSteps.find(step => step.name === "memberProfiles");
  return member?.exitCode === 0 && member.stdoutOk !== false && member.stdout?.holdingRosterDiscovery?.ok === true;
}

function runCommandStep(name, command) {
  const result = spawnSync(command[0], command.slice(1), {
    ...(name === "fixedBookingNoticeCheck" ? { timeout: 20_000 } : {}),
    cwd: process.cwd(),
    encoding: "utf8",
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    name,
    command,
    exitCode: result.error || result.signal ? 1 : result.status ?? 1,
    stdout: parseJsonOrText(result.stdout),
    stderr: String(result.error?.message || result.stderr || "").trim(),
    stdoutOk: parsedOk(result.stdout),
    requiredFailed: name === "memberProfiles" && parsedOk(result.stdout) === false,
  };
}

async function verifyPrivateSessionOrderDelta(memberIds) {
  const result = await inspectPrivateSessionOrders(memberIds);
  return {
    name: "privateSessionLedgerDeltaVerify",
    command: ["firestore", "bookings", "sessionOrder", ...memberIds],
    exitCode: result.ok ? 0 : 1,
    stdout: result,
    stderr: result.ok ? "" : "private session order delta verification failed",
    stdoutOk: result.ok,
    requiredFailed: !result.ok,
  };
}

async function inspectPrivateSessionOrders(memberIds) {
  const docs = [];
  for (const memberId of memberIds) {
    const snap = await db
      .collection("bookings")
      .where("studioId", "==", STUDIO_ID)
      .where("memberId", "==", memberId)
      .get();
    docs.push(...snap.docs.map((doc) => ({ id: doc.id, data: doc.data() })));
  }
  const privateDocs = docs.filter((doc) => isPrivateBooking(doc.data));
  const countable = privateDocs.filter((doc) => !isExcludedPrivateBooking(doc.data));
  const excluded = privateDocs.filter((doc) => isExcludedPrivateBooking(doc.data));
  const missingOrder = countable.filter((doc) => !positiveNumber(doc.data?.sessionOrder?.privateCumulativeRound));
  const excludedWithOrder = excluded.filter((doc) => positiveNumber(doc.data?.sessionOrder?.privateCumulativeRound));
  const duplicateRounds = duplicatePrivateRounds(countable);
  return {
    ok: missingOrder.length === 0 && excludedWithOrder.length === 0 && duplicateRounds.length === 0,
    memberIds,
    privateBookings: privateDocs.length,
    missingOrder: missingOrder.length,
    excludedWithOrder: excludedWithOrder.length,
    duplicateRounds: duplicateRounds.length,
    sourceRefs: [
      ...missingOrder.slice(0, 5).map((doc) => `bookings/${doc.id}`),
      ...excludedWithOrder.slice(0, 5).map((doc) => `bookings/${doc.id}`),
      ...duplicateRounds.slice(0, 5).map((doc) => `bookings/${doc.id}`),
    ],
  };
}

function duplicatePrivateRounds(bookings) {
  const byKey = new Map();
  for (const doc of bookings) {
    const round = positiveNumber(doc.data?.sessionOrder?.privateCumulativeRound);
    if (!round) continue;
    const key = `${doc.data.memberId || doc.data.memberPhone || doc.data.memberName}|${round}`;
    byKey.set(key, [...(byKey.get(key) || []), doc]);
  }
  return [...byKey.values()].filter((items) => items.length > 1).flat();
}

function positiveNumber(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function valueArg(name) {
  const prefix = `${name}=`;
  const inline = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}

function stringArray(value) {
  return Array.isArray(value) ? [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))] : [];
}

function skippedStep(name, reason) {
  return {
    name,
    command: [],
    exitCode: 0,
    stdout: { ok: true, skipped: reason },
    stderr: "",
    stdoutOk: true,
    requiredFailed: false,
  };
}

function parseJsonOrText(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function parsedOk(value) {
  const parsed = parseJsonOrText(value);
  return parsed && typeof parsed === "object" && "ok" in parsed ? parsed.ok : undefined;
}

async function cleanupDownloadedCounterparts() {
  if (!download || !apply) return [];
  const downloadStep = steps.find((step) => step.name === "download");
  const downloads = downloadStep?.stdout?.downloads || {};
  const cleanupTargets = [
    {
      importStep: "memberProfiles",
      kind: "memberProfiles_download_counterparts",
      paths: [downloads.member?.stagingPath, downloads.member?.archivePath],
    },
    {
      importStep: "reservations",
      kind: "bookings_download_counterparts",
      paths: [downloads.reservation?.stagingPath, downloads.reservation?.archivePath],
    },
  ];
  const results = [];
  for (const target of cleanupTargets) {
    const step = steps.find((item) => item.name === target.importStep);
    if (!step || step.exitCode !== 0 || step.stdoutOk === false) continue;
    results.push(
      await cleanupImportedSourceFiles({
        apply,
        db,
        importId: "",
        kind: target.kind,
        paths: target.paths,
      }),
    );
  }
  return results;
}
