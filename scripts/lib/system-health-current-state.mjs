import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { inactivePrivateBookingReason, isPrivateBooking } from "./private-session-order-policy.mjs";

const STUDIO_MATE_SYNC_SOURCE = "studiomate_excel_emergency_mode";
const HELP_ROSTER_STEP = "helpMemberRoster";
const RECEIPT_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const HELP_ROSTER_FAILURE_CODES = new Set([
  "roster_catalog_unverified", "roster_generation_unverified", "roster_product_review_unverified", "writer_config_invalid",
  "writer_config_missing", "writer_readback_invalid", "scheduled_apply_required", "snapshot_not_verified",
  "native_roster_unverified", "LIVE_BUSY", "LIVE_CHANGED", "LIVE_IDENTITY_MISMATCH", "LIVE_TIMEOUT",
  "LIVE_LOGIN_REQUIRED", "LIVE_CLEANUP_REQUIRED", "LIVE_UNAVAILABLE", "LIVE_INCOMPLETE",
]);

function syncStepSucceeded(step) {
  if (!step || step.exitCode !== 0 || step.requiredFailed || step.stdoutOk === false || step.stdout?.ok === false) return false;
  if (step.name === "syncArchiveDashboardDbFromExcels") return step.stdout?.firebaseSync?.ok === true && step.stdout?.firebaseSync?.firestorePatch?.ok === true;
  if (step.name === "syncArchiveDashboardDbFromExport") return step.stdout?.firestorePatch?.ok === true;
  return true;
}

function isMonitoredSidecar(step, monitorHelpRoster) {
  return step?.name?.startsWith("membershipContract") || step?.name === "staffEmployment" ||
    (monitorHelpRoster && step?.name === HELP_ROSTER_STEP);
}

export function successfulSyncReport(report, { monitorHelpRoster = false } = {}) {
  if (!(
    report?.mode === "apply" && report.ok === true &&
    report.download !== false && report.dbSyncSucceeded !== false &&
    !report.skippedImports && !report.skippedDbSync &&
    Number.isFinite(Date.parse(report.finishedAt)) &&
    Array.isArray(report.steps) && report.steps.length &&
    [STUDIO_MATE_SYNC_SOURCE, "archive_dashboard_sales_daily"].includes(report.source)
  )) return false;
  if (report.source === "archive_dashboard_sales_daily") {
    return syncStepSucceeded(report.steps.find((step) => step.name === "downloadSalesExcels")) &&
      report.steps.some((step) => step.name.startsWith("syncArchiveDashboardDb") && syncStepSucceeded(step));
  }
  return ["download", "memberProfiles", "memberPhoneDedupe", "reservations", "deletedClassLogs"]
    .every((name) => report.steps.some((step) => step.name === name && syncStepSucceeded(step))) &&
    report.steps.filter((step) => !isMonitoredSidecar(step, monitorHelpRoster)).every(syncStepSucceeded);
}

function helpRosterAttempt(report, nowMs) {
  if (report?.source !== STUDIO_MATE_SYNC_SOURCE || report.mode !== "apply" || report.download !== true ||
      report.notificationRefresh || !Array.isArray(report.steps)) return { state: "not_run" };
  const steps = report.steps.filter((step) => step?.name === HELP_ROSTER_STEP);
  if (!steps.length) return { state: "not_run" };
  if (steps.length !== 1) return { state: "unverified", reason: "publish_receipt_unverified" };
  const [step] = steps;
  const receipt = step.stdout;
  if (!syncStepSucceeded(step)) {
    const code = receipt?.reason;
    return { state: "failed", reason: HELP_ROSTER_FAILURE_CODES.has(code) ? code : "publish_step_failed" };
  }
  if (step.skipped || receipt?.skipped || receipt?.status === "skipped") return { state: "skipped" };

  const timestamp = (value) => typeof value === "string" && RECEIPT_TIMESTAMP.test(value) ? Date.parse(value) : NaN;
  const finishedAt = timestamp(report.finishedAt);
  const observedAt = timestamp(receipt?.observedAt);
  if (receipt?.ok !== true || receipt.status !== "general_published" ||
      !Number.isFinite(finishedAt) || finishedAt > nowMs || !Number.isFinite(observedAt) || observedAt > finishedAt) {
    return { state: "unverified", reason: "publish_receipt_unverified" };
  }
  // The receipt's observedAt dates the source snapshot; the parent completion bounds when readback was verified.
  const { unreviewedProducts, heldProductMembers } = receipt;
  const review = Number.isSafeInteger(unreviewedProducts) && unreviewedProducts >= 0 &&
    Number.isSafeInteger(heldProductMembers) && heldProductMembers >= 0 &&
    (unreviewedProducts > 0) === (heldProductMembers > 0) ? { unreviewedProducts, heldProductMembers } : null;
  return { state: "verified", verifiedBy: new Date(finishedAt).toISOString(), sourceObservedAt: new Date(observedAt).toISOString(), review };
}

export function summarizeSyncReports(entries, { nowMs = Date.now(), maxAgeMinutes, monitorHelpRoster = false, onSeatProofs } = {}) {
  const runs = entries.filter(({ file }) => /-run-apply\.json$/.test(file))
    .sort((a, b) => b.file.localeCompare(a.file));
  const latest = runs[0] || null;
  const lastSuccessIndex = runs.findIndex(({ report }) => successfulSyncReport(report, { monitorHelpRoster }));
  const lastSuccess = runs[lastSuccessIndex] || null;
  const successReport = lastSuccess?.report;
  const download = successReport?.steps?.find((step) => ["download", "downloadSalesExcels"].includes(step.name));
  const lastSuccessAt = successReport?.finishedAt || "";
  const sourceObservedAt = download?.stdout?.startedAt || lastSuccessAt;
  const sourceTime = Date.parse(sourceObservedAt);
  const successAgeMinutes = Number.isFinite(sourceTime) ? Math.max(0, (nowMs - sourceTime) / 60000) : null;
  const latestSteps = Array.isArray(latest?.report?.steps) ? latest.report.steps : [];
  if (onSeatProofs && lastSuccessIndex === 0 && successReport.source === STUDIO_MATE_SYNC_SOURCE &&
      successReport.download === true && !successReport.notificationRefresh &&
      download?.stdout?.startedAt && sourceTime <= Date.parse(lastSuccessAt) && Date.parse(lastSuccessAt) <= nowMs &&
      successAgeMinutes !== null && successAgeMinutes <= maxAgeMinutes) {
    const imports = latestSteps.filter(step => step.name === "memberProfiles");
    const proofs = imports.length === 1 && imports[0].stdout?.internalSeatProofs;
    if (Array.isArray(proofs)) onSeatProofs(proofs);
  }
  const monitorLatestHelp = monitorHelpRoster && latest?.report?.source === STUDIO_MATE_SYNC_SOURCE;
  const failedStep = latest && lastSuccessIndex !== 0 ? latestSteps.find((step) =>
    !syncStepSucceeded(step) && !(monitorLatestHelp && isMonitoredSidecar(step, true))) : null;
  const patch = failedStep?.stdout?.firebaseSync?.firestorePatch || failedStep?.stdout?.firestorePatch;
  const error = String(failedStep?.stdout?.error || failedStep?.stderr || latest?.report?.error ||
    (failedStep ? `${failedStep.name} 정상 완료 증거 없음${patch?.status ? ` · Firestore HTTP ${patch.status}` : ""}` : ""))
    .split("\n")[0].slice(0, 600);
  let helpRoster;
  if (monitorHelpRoster) {
    const latestAttempt = helpRosterAttempt(latest?.report, nowMs);
    const lastPublish = latestAttempt.state === "verified" ? latestAttempt : runs.slice(1)
      .map(({ report }) => helpRosterAttempt(report, nowMs)).find(({ state }) => state === "verified");
    helpRoster = {
      state: latestAttempt.state,
      reason: latestAttempt.reason || "",
      ...(latestAttempt.review ? { productReview: latestAttempt.review } : {}),
      lastVerifiedPublishAt: lastPublish?.verifiedBy || "",
      lastPublishedSourceObservedAt: lastPublish?.sourceObservedAt || "",
    };
  }
  return {
    latestPath: latest?.file || "",
    latestAttemptAt: latest?.report?.finishedAt || "",
    latestAttemptSucceeded: lastSuccessIndex === 0,
    contractIssues: latestSteps
      .filter((step) => step.name?.startsWith("membershipContract") && !syncStepSucceeded(step))
      .map((step) => ({ name: step.name, reason: String(step.stderr || step.stdout?.reason || "contract_stage_incomplete").slice(0, 180) })),
    staffEmploymentIssues: latestSteps
      .filter((step) => step.name === "staffEmployment" && !syncStepSucceeded(step))
      .map((step) => ({ name: step.name, reason: String(step.stderr || step.stdout?.error || "staff_scan_incomplete").slice(0, 180) })),
    staffEmploymentChecked: latestSteps.some((step) => step.name === "staffEmployment" && syncStepSucceeded(step)),
    ...(helpRoster ? { helpRoster } : {}),
    lastSuccessPath: lastSuccess?.file || "",
    lastSuccessAt,
    sourceObservedAt,
    successAgeMinutes,
    stale: successAgeMinutes === null || successAgeMinutes > maxAgeMinutes,
    consecutiveFailures: lastSuccessIndex < 0 ? runs.length : lastSuccessIndex,
    failureCountIsLowerBound: lastSuccessIndex < 0,
    failedStep: failedStep?.name || "",
    error,
    missingBrowserExecutable: /Executable doesn't exist/.test(error),
    reservationRange: download?.stdout?.downloads?.reservation?.range || null,
  };
}

export function loadSyncRunEvidence(dir, options = {}) {
  // Keep reading until both the primary sync and, when monitored, a verified Help publish are evidenced.
  const { monitorHelpRoster = false, nowMs = Date.now() } = options;
  let names;
  try {
    names = readdirSync(dir).filter((name) => /-run-apply\.json$/.test(name)).sort().reverse();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return summarizeSyncReports([], options);
  }
  const entries = [];
  let foundSuccess = false;
  let foundPublish = !monitorHelpRoster;
  for (const name of names.slice(0, 240)) {
    const file = path.join(dir, name);
    let report;
    try {
      report = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      report = { error: "실행 결과 JSON을 읽을 수 없습니다." };
    }
    entries.push({ file, report });
    foundSuccess ||= successfulSyncReport(report, { monitorHelpRoster });
    foundPublish ||= helpRosterAttempt(report, nowMs).state === "verified";
    if (foundSuccess && foundPublish) break;
  }
  return summarizeSyncReports(entries, options);
}

export function studioMateReservationSyncWindow({
  now = new Date(),
  requestedStartDate = "",
  requestedEndDate = "",
  evidence = {},
  maxCatchupDays = 7,
} = {}) {
  const today = kstDate(now);
  const explicitStart = validIsoDate(requestedStartDate);
  const explicitEnd = validIsoDate(requestedEndDate);
  if ((requestedStartDate && !explicitStart) || (requestedEndDate && !explicitEnd)) {
    throw new Error("StudioMate reservation range must use YYYY-MM-DD dates.");
  }

  let startDate = explicitStart || today;
  let reason = explicitStart ? "explicit_range" : "current_day";
  if (!explicitStart && evidence.lastSuccessAt) {
    const lastSuccess = new Date(evidence.lastSuccessAt);
    const lastSuccessDate = Number.isFinite(lastSuccess.getTime()) ? kstDate(lastSuccess) : "";
    const needsCatchup = evidence.latestAttemptSucceeded === false || (lastSuccessDate && lastSuccessDate < today);
    if (needsCatchup) {
      const previousRangeStart = validIsoDate(evidence.reservationRange?.startDate);
      const candidate = previousRangeStart || lastSuccessDate;
      if (candidate && candidate < today) {
        startDate = maxIsoDate(candidate, addIsoDays(today, -Math.max(1, Number(maxCatchupDays) || 7)));
        reason = "recover_gap_since_last_success";
      }
    }
  }

  const endDate = explicitEnd || reservationOpenEndDate(today);
  if (endDate < startDate) throw new Error("StudioMate reservation end date cannot be before the start date.");
  return {
    startDate,
    endDate,
    catchup: !explicitStart && startDate < today,
    reason,
    today,
  };
}

function reservationOpenEndDate(baseDate) {
  const date = isoDateValue(baseDate);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return addIsoDays(baseDate, 13 - daysSinceMonday);
}

function addIsoDays(value, days) {
  const date = isoDateValue(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function maxIsoDate(...values) {
  return values.filter(Boolean).sort().at(-1) || "";
}

function validIsoDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  return isoDateValue(text).toISOString().slice(0, 10) === text ? text : "";
}

function isoDateValue(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid ISO date: ${value}`);
  return date;
}

function kstDate(value) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

export function inspectHeadlessRuntime(require) {
  try {
    const root = path.dirname(require.resolve("playwright-core/package.json"));
    // Use the installed Playwright registry so an upgrade cannot leave a hard-coded revision behind.
    const { registry } = require(path.join(root, "lib/server/registry/index.js"));
    const executable = registry.findExecutable("chromium-headless-shell")?.executablePath();
    if (!executable) throw new Error("Playwright headless executable path unavailable");
    return { ok: existsSync(executable), executable, error: "" };
  } catch (error) {
    return { ok: false, executable: "", error: String(error?.message || error).slice(0, 300) };
  }
}

export function unresolvedMainWorkflowFailures(runs) {
  const ordered = runs.filter((run) => run.headBranch === "main")
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || Number(b.databaseId) - Number(a.databaseId));
  const result = [];
  const seen = new Set();
  for (const run of ordered) {
    if (run.status !== "completed" || !["success", "failure", "timed_out", "startup_failure"].includes(run.conclusion)) continue;
    const key = String(run.workflowDatabaseId || run.workflowName);
    if (seen.has(key)) continue;
    seen.add(key);
    if (run.conclusion !== "success") result.push(run);
  }
  return result;
}

export function recoveredMainFailureIds(runs) {
  const unresolved = new Set(unresolvedMainWorkflowFailures(runs).map((run) => String(run.workflowDatabaseId || run.workflowName)));
  return runs.filter((run) => run.headBranch === "main" && run.status === "completed" &&
    ["failure", "timed_out", "startup_failure"].includes(run.conclusion) &&
    !unresolved.has(String(run.workflowDatabaseId || run.workflowName)) &&
    runs.some((later) => later.headBranch === "main" && later.status === "completed" && later.conclusion === "success" &&
      String(later.workflowDatabaseId || later.workflowName) === String(run.workflowDatabaseId || run.workflowName) &&
      Date.parse(later.createdAt) > Date.parse(run.createdAt)))
    .map((run) => String(run.databaseId));
}

export function classifyPrivateRoundIssues(bookings, options = {}) {
  const groups = { privateBookings: [], countable: [], missingOrder: [], cancelledWithOrder: [], excludedWithOrder: [], pastUnchecked: [], pastUncheckedWithOrder: [] };
  for (const doc of bookings) {
    if (!isPrivateBooking(doc.data)) continue;
    groups.privateBookings.push(doc);
    const reason = inactivePrivateBookingReason(doc.data, options);
    const round = Number(doc.data?.sessionOrder?.privateCumulativeRound || 0);
    const hasRound = Number.isFinite(round) && round > 0;
    const explicitCancellation = /cancel|deleted/i.test(String(doc.data?.sourceStatus || "")) ||
      [doc.data?.appStatus, doc.data?.status].some((status) => ["cancel", "cancelled", "canceled"].includes(String(status || "").toLowerCase()));
    if (reason === "past_unchecked_attendance" && !explicitCancellation) groups.pastUnchecked.push(doc);
    if (!reason && !String(doc.id).startsWith("usage_booking_")) {
      groups.countable.push(doc);
      if (!hasRound) groups.missingOrder.push(doc);
    } else if (hasRound) {
      // Actual cancellation wins even if an old unchecked date also matches the countability policy.
      if (explicitCancellation) groups.cancelledWithOrder.push(doc);
      else if (reason === "past_unchecked_attendance") groups.pastUncheckedWithOrder.push(doc);
      else groups.excludedWithOrder.push(doc);
    }
  }
  return groups;
}

export function managedHealthCheckKey(finding) {
  if (finding.checkKey) return finding.checkKey;
  const title = String(finding.title || "");
  if (title.startsWith("StudioMate Excel sync ")) return "sync:studiomate-excel-sync";
  if (title.startsWith("ARCHIVE dashboard DB sync ")) return "sync:archive-dashboard-db-sync";
  if (finding.area === "settlement" && title === "Monthly settlement statements 실행 결과 최신성 확인 필요")
    return "settlement:monthly-statements";
  if (finding.area === "private" && title === "프라이빗 회차/취소 정합성 확인 필요") return "private-session-order";
  if (finding.area === "private" && title === "프라이빗 차트 자동 취소 복구 필요") return "private-chart-state";
  if (finding.area === "github" && /^GitHub Actions 최근 실패 \d+건$/.test(title)) return "github-ci";
  return "";
}

export function canResolveHealthFinding(finding, activeIds, completedChecks) {
  const key = managedHealthCheckKey(finding);
  if (key === "settlement:monthly-statements" && (!(finding.sourceRefs || []).length ||
      !finding.sourceRefs.every(ref => completedChecks.has(String(ref))))) return false;
  if (key === "github-ci" && !(finding.sourceRefs || []).every((ref) => completedChecks.has(`github-run:${String(ref).split(":").at(-1)}`))) return false;
  if (["private-session-order", "private-attendance", "private-chart-state"].includes(key) &&
      !(finding.sourceRefs || []).every((ref) => completedChecks.has(String(ref)))) return false;
  return Boolean(key && completedChecks.has(key) && !activeIds.has(finding.findingId || finding.queueId));
}
