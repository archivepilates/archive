import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { db } from "../firebase/kangsain-functions/functions/src/config/firebase";
import { closeStaleLongAbsenceCandidate, processLongAbsenceWithNativeHolding } from "../firebase/kangsain-functions/functions/src/alimtalk/processAlimtalkQueue";
import { LONG_ABSENCE_APPROVAL_EVIDENCE, longAbsenceApprovalEvidenceKey } from "../firebase/kangsain-functions/functions/src/alimtalk/longAbsenceApprovalEvidence";
import { longAbsenceApprovalIssue } from "../firebase/kangsain-functions/functions/src/alimtalk/longAbsenceApprovalGuard";
import type { AlimtalkCandidateDoc } from "../firebase/kangsain-functions/functions/src/types/models";
import { longAbsenceQueuePreflight } from "../firebase/kangsain-functions/functions/src/alimtalk/longAbsenceLifecycle";
import { ALIMTALK_TEMPLATES } from "../firebase/kangsain-functions/functions/src/alimtalk/templates";
import { memberDispatchWindow } from "../firebase/kangsain-functions/functions/src/memberSignup/memberDispatchWindow";
import { todayKst } from "../firebase/kangsain-functions/functions/src/utils/date";
import { createStudioMateBrowserSession } from "./lib/studiomate-browser-session.mjs";
import { readLongAbsenceNativeHolding } from "./lib/long-absence-native-holding.mjs";
import { candidateCreatedAfterLongAbsenceCutover, longAbsenceHoldingCutover, longAbsenceMaintenanceCutover,
  selectLongAbsenceAfterCutover } from "./lib/long-absence-holding-activation.mjs";

const ACCOUNT = "archive-codex-operator@archive-pilates.iam.gserviceaccount.com";
const PROJECT = "archive-pilates";
const BATCH_LIMIT = 4;
const MAINTENANCE_LIMIT = 25;
const candidateKey = /^long_absence_[1-9]\d{0,15}_\d{4}-\d{2}-\d{2}$/;

async function assertOperator() {
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS || "";
  const stat = await lstat(file);
  if (process.env.FIRESTORE_EMULATOR_HOST || !stat.isFile() || stat.isSymbolicLink()
    || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) throw new Error("operator_credential_unverified");
  const credential = JSON.parse(await readFile(file, "utf8"));
  if (credential.project_id !== PROJECT || credential.client_email !== ACCOUNT
    || (process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT) !== PROJECT) throw new Error("operator_account_unverified");
}

async function main() {
  const args = process.argv.slice(2);
  const inspect = args.length === 2 && args[0] === "--inspect-candidate" && candidateKey.test(args[1]);
  const prepare = args.length === 2 && args[0] === "--prepare-approval" && candidateKey.test(args[1]);
  const cutover = args.length === 1 && args[0] === "--scheduled-apply" ? longAbsenceHoldingCutover() : null;
  if (!inspect && !prepare && cutover == null) throw new Error("explicit_scoped_read_or_enabled_schedule_required");
  await assertOperator();
  const lifetime = new AbortController();
  const timer = setTimeout(() => lifetime.abort(), 240_000);
  const stop = () => lifetime.abort();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  const session = createStudioMateBrowserSession({
    signal: lifetime.signal, waitMs: 6000, headless: true,
    launch: async (directory: string, options: Parameters<typeof chromium.launchPersistentContext>[1]) => {
      const context = await chromium.launchPersistentContext(directory, {
        ...options, timeout: 25_000, serviceWorkers: "block", acceptDownloads: false,
      });
      try {
        await context.route("**/*", route => ["GET", "HEAD", "OPTIONS"].includes(route.request().method())
          ? route.continue() : route.abort());
        return context;
      } catch (error) {
        await context.close();
        throw error;
      }
    },
  });
  const nativeChecks: Record<string, number> = { clear: 0, holding: 0, unverified: 0 };
  const readNative = async (target: Parameters<typeof readLongAbsenceNativeHolding>[1]) => {
    const started = Date.now();
    try {
      const result = await session.run(page => readLongAbsenceNativeHolding(page, target), {
        signal: AbortSignal.timeout(65_000),
      });
      nativeChecks[result.status] += 1;
      return result;
    } catch {
      nativeChecks.unverified += 1;
      return { status: "unverified" as const, observedAt: new Date(Math.max(started, Date.now())).toISOString() };
    }
  };
  const candidates = db.collection("alimtalkCandidates");
  async function prepareEvidence(row: AlimtalkCandidateDoc) {
    const id = row.candidateId;
    if (row.studioId !== "5330" || row.type !== "long_absence"
      || row.templateCode !== ALIMTALK_TEMPLATES.long_absence.code
      || !candidateKey.test(id) || row.sourceDate !== todayKst()
      || !["candidate", "reviewed", "failed"].includes(row.status)
      || await longAbsenceApprovalIssue(row)) return "not_eligible";
    const result = await readNative({ memberId: row.memberId, memberName: row.memberName,
      memberPhone: row.memberPhone, studioId: row.studioId });
    const binding = longAbsenceApprovalEvidenceKey(row);
    const saved = await db.runTransaction(async tx => {
      const current = (await tx.get(candidates.doc(id))).data() as AlimtalkCandidateDoc | undefined;
      const ref = db.collection(LONG_ABSENCE_APPROVAL_EVIDENCE).doc(id);
      const previous = (await tx.get(ref)).data();
      if (!current || current.sourceDate !== todayKst() || current.templateCode !== row.templateCode
        || !["candidate", "reviewed", "failed"].includes(current.status)
        || binding !== longAbsenceApprovalEvidenceKey(current)
        || Date.parse(String(previous?.observedAt || "")) >= Date.parse(result.observedAt)) return false;
      tx.set(ref, { version: 1, binding, status: result.status, observedAt: result.observedAt });
      return true;
    });
    return saved ? result.status : "not_saved";
  }
  try {
    if (inspect || prepare) {
      const row = (await candidates.doc(args[1]).get()).data();
      if (!row || row.type !== "long_absence" || row.templateCode !== ALIMTALK_TEMPLATES.long_absence.code
        || row.studioId !== "5330" || row.candidateId !== args[1]
        || row.candidateId !== `long_absence_${row.memberId}_${row.sourceDate}`) throw new Error("exact_candidate_not_verified");
      if (prepare) {
        const status = await prepareEvidence(row as AlimtalkCandidateDoc);
        console.log(JSON.stringify({ ok: status === "clear", mode: "prepare_approval", status, dispatches: 0 }));
        return;
      }
      const result = await readNative({ memberId: row.memberId, memberName: row.memberName,
        memberPhone: row.memberPhone, studioId: row.studioId });
      console.log(JSON.stringify({ ok: result.status !== "unverified", mode: "inspect", ...result, dispatches: 0 }));
      return;
    }
    // Existing studio/status/type/date index. Maintenance has its own budget and never selects a row to send.
    const today = todayKst();
    const maintenanceCutover = longAbsenceMaintenanceCutover();
    const maintenance: Record<string, number> = {};
    const maintenanceMode = maintenanceCutover == null ? "shadow" : "apply";
    try {
      const stale = await candidates.where("studioId", "==", "5330").where("type", "==", "long_absence")
        .where("status", "in", ["queued", "processing"]).where("sourceDate", "<", today)
        .orderBy("sourceDate", "desc").limit(MAINTENANCE_LIMIT).get();
      for (const row of stale.docs) {
        if (lifetime.signal.aborted || longAbsenceHoldingCutover() !== cutover
          || longAbsenceMaintenanceCutover() !== maintenanceCutover) break;
        const outcome = await closeStaleLongAbsenceCandidate(row.id, { preview: maintenanceMode === "shadow" });
        if (outcome) maintenance[outcome] = (maintenance[outcome] || 0) + 1;
      }
    } catch {
      // Observability or an unavailable maintenance index must not starve a separate confirmed same-day send.
      maintenance.scan_failed = 1;
    }
    if (!memberDispatchWindow().allowed) {
      console.log(JSON.stringify({ ok: true, status: "outside_dispatch_window", maintenanceMode, maintenance }));
      return;
    }
    // Best-effort trusted observations only; never enqueue before approved cloud selection.
    // Do not spend transport time on unrelated rows when the shared reader is busy.
    const approvalPreparation: Record<string, number> = {};
    const prepareScheduledEvidence = async () => {
      try {
        const drafts = await candidates.where("sourceDate", "==", today).where("type", "==", "long_absence")
          .where("status", "==", "candidate").limit(41).get();
        if (drafts.size > 40) throw new Error("long_absence_approval_roster_limit");
        const valid = drafts.docs.filter(doc => candidateKey.test(doc.id) && doc.id === doc.get("candidateId"));
        if (!valid.length) return;
        const receipts = await db.getAll(...valid.map(doc => db.collection(LONG_ABSENCE_APPROVAL_EVIDENCE).doc(doc.id)));
        const last = new Map(receipts.map(doc => [doc.id, Date.parse(String(doc.get("observedAt") || "")) || 0]));
        const order = valid.slice().sort((a, b) => (last.get(a.id) || 0) - (last.get(b.id) || 0) || a.id.localeCompare(b.id));
        let observations = 0;
        for (const doc of order) {
          if (observations >= BATCH_LIMIT) break;
          if (lifetime.signal.aborted || longAbsenceHoldingCutover() !== cutover) break;
          const row = doc.data() as AlimtalkCandidateDoc;
          if (doc.id !== row.candidateId) continue;
          const status = await prepareEvidence(row);
          if (status !== "not_eligible") observations++;
          approvalPreparation[status] = (approvalPreparation[status] || 0) + 1;
        }
      } catch {
        approvalPreparation.scan_failed = 1;
      }
    };
    const pending = candidates.where("sourceDate", "==", today).where("type", "==", "long_absence")
      .where("status", "==", "queued");
    const { picked, excludedBeforeCutover, preflight, backlog } = await selectLongAbsenceAfterCutover(pending, {
      cutover, limit: BATCH_LIMIT, signal: lifetime.signal,
      eligibilityIssue(row, id) {
        if (!row || row.studioId !== "5330" || row.templateCode !== ALIMTALK_TEMPLATES.long_absence.code
          || row.candidateId !== id || id !== `long_absence_${row.memberId}_${today}` || !candidateKey.test(id))
          return "invalid_target";
        return longAbsenceQueuePreflight(row);
      },
    });
    if (!picked.length || lifetime.signal.aborted) {
      if (!lifetime.signal.aborted) await prepareScheduledEvidence();
      console.log(JSON.stringify({ ok: true, processed: 0, maintenanceMode, maintenance, approvalPreparation, preflight, nativeChecks, sent: 0, excludedBeforeCutover, backlog,
        deadlineReached: lifetime.signal.aborted }));
      return;
    }
    const readSecret = promisify(execFile);
    const secrets = await Promise.all(["SOLAPI_API_KEY", "SOLAPI_API_SECRET", "SOLAPI_PFID"].map(async name => {
      const result = await readSecret("/opt/homebrew/bin/gcloud", ["secrets", "versions", "access", "latest",
        `--secret=${name}`, `--project=${PROJECT}`, `--account=${ACCOUNT}`], { encoding: "utf8", timeout: 20_000 });
      if (!result.stdout.trim()) throw new Error("provider_configuration_unverified");
      return [name, result.stdout.trim()] as const;
    }));
    const prior = secrets.map(([name]) => [name, process.env[name]] as const);
    const totals: Record<string, number> = {};
    const notClaimedReasons: Record<string, number> = {};
    try {
      for (const [name, value] of secrets) process.env[name] = value;
      for (const row of picked) {
        if (lifetime.signal.aborted || !memberDispatchWindow().allowed || longAbsenceHoldingCutover() !== cutover) break;
        if (!candidateCreatedAfterLongAbsenceCutover((await row.ref.get()).data(), cutover)) continue;
        const result = await processLongAbsenceWithNativeHolding(row.id, readNative);
        if (result.status === "not_claimed") {
          const latest = (await row.ref.get()).data();
          const code = String(latest?.reasonCode || "");
          const reason = /^approval_[a-z_]+$/.test(code) ? code :
            !latest ? "missing" : longAbsenceQueuePreflight(latest) || "claim_state_or_existing_receipt";
          notClaimedReasons[reason] = (notClaimedReasons[reason] || 0) + 1;
        }
        totals[result.status] = (totals[result.status] || 0) + 1;
      }
    } finally {
      for (const [name, value] of prior) {
        if (value == null) delete process.env[name];
        else process.env[name] = value;
      }
    }
    if (!lifetime.signal.aborted) await prepareScheduledEvidence();
    console.log(JSON.stringify({ ok: !totals.failed, maintenanceMode, maintenance, approvalPreparation, preflight, notClaimedReasons, totals, nativeChecks, backlog, excludedBeforeCutover,
      deadlineReached: lifetime.signal.aborted }));
  } finally {
    clearTimeout(timer);
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
    await session.close();
  }
}

main().catch(() => {
  console.error("long_absence_native_worker_stopped");
  process.exitCode = 1;
}).finally(() => db.terminate());
