import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { db } from "../firebase/kangsain-functions/functions/src/config/firebase";
import { processLongAbsenceWithNativeHolding } from "../firebase/kangsain-functions/functions/src/alimtalk/processAlimtalkQueue";
import { ALIMTALK_TEMPLATES } from "../firebase/kangsain-functions/functions/src/alimtalk/templates";
import { memberDispatchWindow } from "../firebase/kangsain-functions/functions/src/memberSignup/memberDispatchWindow";
import { todayKst } from "../firebase/kangsain-functions/functions/src/utils/date";
import { createStudioMateBrowserSession } from "./lib/studiomate-browser-session.mjs";
import { readLongAbsenceNativeHolding } from "./lib/long-absence-native-holding.mjs";
import { candidateCreatedAfterLongAbsenceCutover, longAbsenceHoldingCutover } from "./lib/long-absence-holding-activation.mjs";

const ACCOUNT = "archive-codex-operator@archive-pilates.iam.gserviceaccount.com";
const PROJECT = "archive-pilates";
const BATCH_LIMIT = 4;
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
  const cutover = args.length === 1 && args[0] === "--scheduled-apply" ? longAbsenceHoldingCutover() : null;
  if (!inspect && cutover == null) throw new Error("explicit_scoped_read_or_enabled_schedule_required");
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
  try {
    if (inspect) {
      const row = (await candidates.doc(args[1]).get()).data();
      if (!row || row.type !== "long_absence" || row.templateCode !== ALIMTALK_TEMPLATES.long_absence.code
        || row.studioId !== "5330" || row.candidateId !== args[1]
        || row.candidateId !== `long_absence_${row.memberId}_${row.sourceDate}`) throw new Error("exact_candidate_not_verified");
      const result = await readNative({ memberId: row.memberId, memberName: row.memberName,
        memberPhone: row.memberPhone, studioId: row.studioId });
      console.log(JSON.stringify({ ok: result.status !== "unverified", mode: "inspect", ...result, dispatches: 0 }));
      return;
    }
    if (!memberDispatchWindow().allowed) {
      console.log(JSON.stringify({ ok: true, status: "outside_dispatch_window" }));
      return;
    }
    const queued = await candidates.where("sourceDate", "==", todayKst()).where("type", "==", "long_absence")
      .where("status", "==", "queued").limit(25).get();
    const eligible = queued.docs.filter(row => candidateCreatedAfterLongAbsenceCutover(row.data(), cutover));
    if (!eligible.length) {
      console.log(JSON.stringify({ ok: true, processed: 0, nativeChecks, sent: 0,
        excludedBeforeCutover: queued.size, coverageLimited: queued.size === 25 }));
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
    try {
      for (const [name, value] of secrets) process.env[name] = value;
      for (const row of eligible.slice(0, BATCH_LIMIT)) {
        if (lifetime.signal.aborted || !memberDispatchWindow().allowed || longAbsenceHoldingCutover() !== cutover) break;
        if (!candidateCreatedAfterLongAbsenceCutover((await row.ref.get()).data(), cutover)) continue;
        const result = await processLongAbsenceWithNativeHolding(row.id, readNative);
        totals[result.status] = (totals[result.status] || 0) + 1;
      }
    } finally {
      for (const [name, value] of prior) {
        if (value == null) delete process.env[name];
        else process.env[name] = value;
      }
    }
    console.log(JSON.stringify({ ok: !totals.failed, totals, nativeChecks, backlog: eligible.length > BATCH_LIMIT || queued.size === 25,
      excludedBeforeCutover: queued.size - eligible.length, deadlineReached: lifetime.signal.aborted }));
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
