import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// This is one signed-off review, not a general facility for muting alerts.
export function loadHealthReview(root, expectedDigest, kind = "original") {
  let fd;
  try {
    let dir = root;
    for (const part of ["automation", "state", "system-health-check", "operator-decisions"]) {
      dir = path.join(dir, part);
      const stat = lstatSync(dir);
      const denied = part === "operator-decisions" ? 0o077 : 0o022;
      if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & denied)) return null;
    }
    const file = kind === "retryClocks" ? "2026-12-16-reviewed-chart-retry-clocks.json"
      : "2026-12-13-historical-chart-and-release.json";
    fd = openSync(path.join(dir, file),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 ||
        (stat.mode & 0o077) || stat.size > 16384) return null;
    const { planDigest, evidence } = JSON.parse(readFileSync(fd, "utf8"));
    if (planDigest !== expectedDigest || digest(evidence) !== expectedDigest ||
        evidence.schemaVersion !== 1 || evidence.scope !== "internal_review_only") return null;
    return evidence;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function version(snapshot) {
  if (!snapshot?.exists || !snapshot.updateTime) throw new Error("Missing review source");
  return [snapshot.ref.path, snapshot.updateTime.seconds, snapshot.updateTime.nanoseconds];
}

// Bind the original review to the full chart except the two retry clocks.
// The request and booking still require the exact original Firestore revisions.
export function chartRetryProof(sourceVersionDigest, chart, snapshots) {
  const { attemptedAt, failedAt, ...sync } = chart.notionSync || {};
  const times = [attemptedAt, failedAt].map(t => typeof t === "string" ? Date.parse(t) : NaN);
  if (sync.status !== "failed" || !times.every(Number.isFinite) || times[0] > times[1] ||
      times[1] > Date.now() || snapshots.length !== 3) return null;
  const sorted = (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
  const content = JSON.stringify({ ...chart, notionSync: sync }, sorted);
  return { sourceVersionDigest, attemptedAt, failedAt, binding: digest([
    sourceVersionDigest, snapshots[0].ref.path, content, ...snapshots.slice(1).map(version),
  ]) };
}

function onlyRetryClocksChanged(pin, prior, chart, group) {
  const matches = pin?.charts?.filter(item => item.sourceVersionDigest === prior);
  if (matches?.length !== 1) return false;
  const proof = chartRetryProof(prior, chart, group);
  return proof && proof.binding === matches[0].binding &&
    Date.parse(proof.attemptedAt) > Date.parse(matches[0].attemptedAt) &&
    Date.parse(proof.failedAt) > Date.parse(matches[0].failedAt);
}

export async function reviewedChartIds(db, decisions, states, retryPin) {
  const candidates = new Map(states.filter(row => row.state === "overdue_failed" && row.needsAttention)
    .map(({ doc }) => [doc.id, doc]));
  const checks = (decisions || []).filter(row =>
    row.disposition === "closed_without_submission" && row.sourceState === "attended_unsubmitted_identity_held" &&
    row.notionProjectionChanged === false && candidates.has(row.recordId));
  if (!checks.length) return new Set();
  try {
    return await db.runTransaction(async tx => {
      const refs = [];
      for (const { recordId } of checks) {
        const { bookingId } = candidates.get(recordId).data;
        if (!/^[\w-]{1,160}$/.test(bookingId || "")) return new Set();
        refs.push(db.doc(`privateLessonChartRecords/${recordId}`), db.doc(`privateLessonChartRequests/${recordId}`),
          db.doc(`bookings/${bookingId}`));
      }
      const snapshots = await tx.getAll(...refs, { fieldMask: ["studioId"] });
      const matched = new Set();
      checks.forEach(({ recordId, sourceVersionDigest }, i) => {
        const group = snapshots.slice(i * 3, i * 3 + 3);
        const current = candidates.get(recordId).updateTime;
        if (group.length === 3 && group.every(s => s.exists && s.get("studioId") === "5330") &&
            group[0].updateTime.isEqual(current) && (digest(group.map(version)) === sourceVersionDigest ||
              onlyRetryClocksChanged(retryPin, sourceVersionDigest, candidates.get(recordId).data, group)))
          matched.add(recordId);
      });
      return matched;
    }, { readOnly: true });
  } catch {
    return new Set();
  }
}

// This is a diagnostic hint, never authorization to clear a coverage hold.
export async function hasIncompleteIdentityReview(db, report, issues) {
  if (issues?.length !== 1 || issues[0].name !== "membershipContractDiscovery" ||
      issues[0].reason.trim() !== "member_coverage_review_1") return false;
  try {
    const steps = report.steps.filter(step => step.name === issues[0].name);
    const observation = steps[0]?.stdout;
    if (steps.length !== 1 || observation?.coverageLossIds?.length !== 1) return false;
    const id = observation.coverageLossIds[0];
    if (!/^[a-f0-9]{64}$/.test(id)) return false;
    const lane = db.doc("workLanes/studiomate-membership-contract-automation");
    return await db.runTransaction(async tx => {
      const state = (await tx.get(lane.collection("state").doc("excelBaseline"))).data();
      const evidence = state.coverageDiagnostics?.[digest(["coverage-diagnostic", id])];
      const { baseline, latest } = evidence || {};
      if (state.coverageLossIds?.length !== 1 || state.coverageLossIds[0] !== id ||
          !baseline?.rowDigest || baseline.rowDigest !== state.fingerprints?.[id] ||
          !(baseline.rowCount > latest?.rowCount) || !latest.sourceImportId ||
          !report.sourceImportIds.includes(latest.sourceImportId) ||
          latest.asOf !== observation.sourceDownloadedAt) return false;
      const hints = await tx.get(lane.collection("purchaseHints").where("phoneFingerprint", "==", id)
        .select("fingerprint", "status", "reason").limit(20));
      const matching = hints.docs.filter(doc => doc.get("fingerprint") === baseline.rowDigest);
      return hints.size < 20 && matching.length === 1 && matching[0].get("status") === "review" &&
        matching[0].get("reason") === "member_identity_is_incomplete";
    }, { readOnly: true });
  } catch {
    return false;
  }
}

export function isReviewedMacRelease(run, release) {
  return release?.officialRoute === "mac_mini" && release.gitHubResult === "failed_before_deploy" &&
    release.disposition === "contents_verified_in_later_mac_release" &&
    run.headBranch === "main" && run.event === "workflow_dispatch" && run.conclusion === "failure" &&
    run.status === "completed" && run.databaseId === release.gitHubRun && run.attempt === release.attempt &&
    run.workflowDatabaseId === release.workflowId && run.headSha === release.failedSha;
}
