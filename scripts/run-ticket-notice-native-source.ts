import { lstat, readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { db } from "../firebase/kangsain-functions/functions/src/config/firebase";
import { TICKET_NOTICE_NATIVE_EVIDENCE, ticketNoticeNativeFactsAgree, ticketNoticeNativeBinding } from "../firebase/kangsain-functions/functions/src/alimtalk/ticketNoticeNativeEvidence";
import { isTicketFactNotice } from "../firebase/kangsain-functions/functions/src/alimtalk/ticketNoticePolicy";
import { processAlimtalkCandidate } from "../firebase/kangsain-functions/functions/src/alimtalk/processAlimtalkQueue";
import { todayKst } from "../firebase/kangsain-functions/functions/src/utils/date";
import { memberDispatchWindow } from "../firebase/kangsain-functions/functions/src/memberSignup/memberDispatchWindow";
import type { AlimtalkCandidateDoc } from "../firebase/kangsain-functions/functions/src/types/models";
import { createStudioMateBrowserSession } from "./lib/studiomate-browser-session.mjs";
import { readNativeTicketNotice } from "./lib/ticket-notice-native-reader.mjs";
import { ticketNoticeNativeCutover } from "./lib/long-absence-holding-activation.mjs";

const ACCOUNT = "archive-codex-operator@archive-pilates.iam.gserviceaccount.com";
const PROJECT = "archive-pilates";
const id = /^ticket_[a-f0-9]{24}$/;
async function assertOperator() {
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS || "";
  const stat = await lstat(file);
  if (process.env.FIRESTORE_EMULATOR_HOST || !stat.isFile() || stat.isSymbolicLink()
    || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) throw new Error("operator_credential_unverified");
  const credential = JSON.parse(await readFile(file,"utf8"));
  if (credential.project_id !== PROJECT || credential.client_email !== ACCOUNT
    || (process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT) !== PROJECT) throw new Error("operator_account_unverified");
}
async function main() {
  const args = process.argv.slice(2);
  const inspect = args[0] === "--inspect-candidates" && args.length >= 2 && args.length <= 11 && args.slice(1).every(v => id.test(v));
  const cutover = args.length === 1 && args[0] === "--scheduled-apply" ? ticketNoticeNativeCutover() : null;
  if (!inspect && cutover == null) throw new Error("explicit_read_or_enabled_schedule_required");
  await assertOperator();
  const lifetime = new AbortController();
  const timer = setTimeout(() => lifetime.abort(), 240_000);
  const session = createStudioMateBrowserSession({
    signal: lifetime.signal, waitMs: 6000, headless: true,
    launch: async (directory: string, options: Parameters<typeof chromium.launchPersistentContext>[1]) => {
      const context = await chromium.launchPersistentContext(directory,{...options, timeout:25_000,serviceWorkers:"block",acceptDownloads:false});
      try { await context.route("**/*",route=>["GET","HEAD","OPTIONS"].includes(route.request().method()) ? route.continue() : route.abort()); return context; }
      catch(error) { await context.close(); throw error; }
    },
  });
  const candidates = db.collection("alimtalkCandidates");
  const evidence = db.collection(TICKET_NOTICE_NATIVE_EVIDENCE);
  const read = async (row: AlimtalkCandidateDoc) => {
    try { return await session.run(page => readNativeTicketNotice(page,row,ticketNoticeNativeFactsAgree),{signal:AbortSignal.timeout(65_000)}); }
    catch { return {status:"unverified", observedAt:new Date().toISOString()}; }
  };
  const totals:Record<string,number> = {};
  try {
    if (!inspect && !memberDispatchWindow().allowed) return;
    const docs = inspect ? await db.getAll(...args.slice(1).map(v=>candidates.doc(v))) : (await candidates.where("sourceDate","==",todayKst())
      .where("type","in",["ticket_expiring","remaining_low","private_count_low","private_ticket_expiring"])
      .where("status","in",["candidate","reviewed","queued"]).limit(81).get()).docs;
    if (docs.length > 80) throw new Error("native_ticket_notice_roster_limit");
    const rows = docs.filter(doc => {
      const row = doc.data();
      return row?.studioId === "5330" && row.candidateId === doc.id && id.test(doc.id) && isTicketFactNotice(row.type)
        && row.sourceDate === todayKst() && ["candidate","reviewed","queued"].includes(row.status)
        && !row.attempts && !row.sentAt && (inspect || row.createdAt?.toMillis?.() >= cutover!);
    });
    // Oldest receipts first, bounded per run, queued attempts have priority.
    const observed = inspect || !rows.length ? [] : await db.getAll(...rows.map(doc=>evidence.doc(doc.id)));
    const timestamps = new Map(observed.map(doc=>[doc.id,Date.parse(String(doc.get("observedAt") || ""))||0]));
    rows.sort((a,b)=>Number(b.get("status")==="queued")-Number(a.get("status")==="queued")
      || (timestamps.get(a.id)||0)-(timestamps.get(b.id)||0)||a.id.localeCompare(b.id));
    let worked=0;
    for (const doc of rows) {
      if (lifetime.signal.aborted || (!inspect && (worked >= 8 || ticketNoticeNativeCutover() !== cutover || !memberDispatchWindow().allowed))) break;
      const row=doc.data() as AlimtalkCandidateDoc, proof=await read(row), binding=ticketNoticeNativeBinding(row);
      worked++; totals[proof.status]=(totals[proof.status]||0)+1;
      if (inspect) { console.log(JSON.stringify({suffix:doc.id.slice(-6),status:proof.status,dispatches:0})); continue; }
      if (ticketNoticeNativeCutover() !== cutover) break;
      const saved=await db.runTransaction(async tx=>{
        const current=(await tx.get(doc.ref)).data() as AlimtalkCandidateDoc | undefined;
        const ref=evidence.doc(doc.id), prior=(await tx.get(ref)).data();
        if (!current || !["candidate","reviewed","queued"].includes(current.status) || current.attempts || current.sentAt
          || current.createdAt?.toMillis?.() < cutover! || ticketNoticeNativeBinding(current)!==binding
          || Date.parse(String(prior?.observedAt||""))>=Date.parse(proof.observedAt)) return false;
        tx.set(ref,{version:1,binding,...proof}); return true;
      });
      if (!saved || proof.status!=="verified" || row.status!=="queued") continue;
      // No new send authorization: reuse the cloud queue's exact approval, prior receipt and transport claims.
      const secrets = await Promise.all(["SOLAPI_API_KEY","SOLAPI_API_SECRET","SOLAPI_PFID"].map(async name=>{
        const result=await promisify(execFile)("/opt/homebrew/bin/gcloud",["secrets","versions","access","latest",`--secret=${name}`,`--project=${PROJECT}`,`--account=${ACCOUNT}`],{encoding:"utf8",timeout:20_000});
        if (!result.stdout.trim()) throw new Error("provider_configuration_unverified");
        return [name,result.stdout.trim()] as const;
      }));
      const before = secrets.map(([name])=>[name,process.env[name]] as const);
      try {
        if (ticketNoticeNativeCutover() !== cutover || !memberDispatchWindow().allowed) break;
        for (const [name,value] of secrets) process.env[name]=value;
        const outcome=await processAlimtalkCandidate(doc.id);
        totals[outcome.status]=(totals[outcome.status]||0)+1;
      } finally { for(const [name,value] of before) if(value==null) delete process.env[name];else process.env[name]=value; }
    }
    console.log(JSON.stringify({mode:inspect?"inspect":"scheduled",totals,worked,backlog:worked<rows.length}));
  } finally { clearTimeout(timer); await session.close(); }
}
main().catch(()=>{console.error("ticket_notice_native_worker_stopped");process.exitCode=1;}).finally(()=>db.terminate());
