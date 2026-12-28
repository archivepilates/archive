import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { db } from "../firebase/kangsain-functions/functions/src/config/firebase";
import { nowTimestamp } from "../firebase/kangsain-functions/functions/src/utils/date";
import { automaticMemberExclusionReason } from "../firebase/kangsain-functions/functions/src/alimtalk/recipientExclusion";
import { normalizeRecipientPhone } from "../firebase/kangsain-functions/functions/src/alimtalk/testRecipients";
import { HOLDING_NOTICE_TEMPLATE_ID, holdingTemplateIssue } from "./lib/holding-allowance-notice.mjs";
import { readHoldingMemberProfile } from "./lib/holding-member-identity.mjs";
import { holdingFingerprint, normalizeHoldingObservation } from "./lib/studiomate-holding-source.mjs";
import { finishedHoldingDiscovery, reportHoldingReviewOnce, resolveHoldingReview, holdingDiscoveryReviewWarnings } from "./lib/holding-review-notifications.mjs";
import { HOLDING_ROSTER_JOBS, HOLDING_ROSTER_STATE, duplicateHoldingReadAllowed, holdingRosterReadbackIssue, holdingRosterReadbackIsCurrent } from "./lib/studiomate-holding-roster.mjs";
import { HOLDING_AUTO_EVENTS, holdingAutomaticConfigIssue, automaticHoldingSourceReadback, automaticHoldingEvidence, automaticHoldingEvent } from "./lib/holding-notice-automatic.mjs";
import { dispatchVerifiedOperatorHolding, reconcileVerifiedOperatorHolding, reconcileExistingHoldingAttempt, verifiedOperatorHoldingPlan } from "./lib/holding-notice-operator-dispatch.mjs";
import { recordAutomationStatus } from "./lib/archive-core-ops-logging.mjs";
import { createHoldingReadbackSession } from "./lib/studiomate-holding-session.mjs";
import { holdingBrowserBusyState } from "./lib/holding-browser-retry.mjs";
import { createHoldingWorkerDeadline, selectHoldingWorkerJobs, loadHoldingReceiptCandidates,
  recordHoldingReceiptCheck, transitionHoldingWorkerEvent, runHoldingWorkerChild, holdingReadbackFailure } from "./lib/holding-automatic-worker-state.mjs";
import { selectHoldingWorkerNoticePlan } from "./lib/holding-worker-notice-plan.mjs";
import { followUpHoldingReceipts } from "./lib/holding-receipt-followup.mjs";

const apply = process.argv.includes("--apply");
const settingsRef = db.doc("settings/holdingNotice");
async function main() {
  const deadline = createHoldingWorkerDeadline();
  const readback = createHoldingReadbackSession({
    signal: deadline.signal,
    readRegularProducts: async () => {
      const catalog = (await db.doc("systemSettings/membershipContractAutomation").get()).data();
      return { studioId: catalog?.studioId, regularProductIds: catalog?.regularProductIds };
    },
  });
  const stop = () => deadline.stop(new Error("holding_worker_stopped"));
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try { await run(deadline, readback); }
  finally {
    try { await readback.close(); }
    finally {
      deadline.dispose();
      process.removeListener("SIGTERM", stop);
      process.removeListener("SIGINT", stop);
      try { await db.terminate(); }
      catch {
        console.error("holding_worker_firestore_termination_failed");
        process.exitCode = 1;
      }
    }
  }
}
async function run(deadline: ReturnType<typeof createHoldingWorkerDeadline>, readback: ReturnType<typeof createHoldingReadbackSession>) {
  if (process.argv.slice(2).some(arg => arg !== "--apply")) throw new Error("Unknown argument");
  const credential = JSON.parse(await readFile(process.env.GOOGLE_APPLICATION_CREDENTIALS || "", "utf8"));
  if (credential.project_id !== "archive-pilates" || credential.client_email !== "archive-codex-operator@archive-pilates.iam.gserviceaccount.com" ||
      (process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT) !== "archive-pilates") throw new Error("Expected archive-pilates operator account");
  const config = (await settingsRef.get()).data();
  const issue = holdingAutomaticConfigIssue(config);
  if (issue) {
    console.log(JSON.stringify({ ok: true, mode: "automatic-live-readback", skipped: issue, sendAllowed: false }));
    return;
  }
  const baselineRef = db.doc(HOLDING_ROSTER_STATE);
  const baseline = (await baselineRef.get()).data();
  const age = Date.now() - Date.parse(baseline?.downloadedAt);
  if (baseline?.schemaVersion !== 2 || baseline.mode !== "discovery_only" || baseline.initializedAt !== config!.baselineInitializedAt ||
      !Number.isFinite(age) || age < 0 || age > 90 * 60_000) throw new Error("fresh_automatic_holding_roster_required");
  const pending = await db.collection(HOLDING_ROSTER_JOBS).where("status", "==", "pending").limit(401).get();
  if (pending.size > 400) throw new Error("holding_readback_backlog_review_required");
  const jobs = selectHoldingWorkerJobs(pending.docs.map(doc => ({ ...doc.data(), jobId: doc.id })));
  const child = (command: string, args: string[], maxMs: number, env = process.env) => runHoldingWorkerChild(command, args,
    { deadline, maxMs, env, onCleanupSlow: () => console.error("holding_worker_child_cleanup_pending; waiting without SIGKILL") }) as Promise<string>;
  const secret = async (name: string) => (await child("gcloud", ["secrets", "versions", "access", "latest", `--secret=${name}`,
    "--project=archive-pilates", "--account=archive-codex-operator@archive-pilates.iam.gserviceaccount.com"],
    20000)).trim();
  let credentials: { key: string; secret: string } | undefined;
  const request = async (url: string, method = "GET", body?: unknown) => {
    if (method === "POST" && !apply) throw new Error("dry_run_cannot_send");
    deadline.timeout(20000);
    credentials ||= { key: await secret("SOLAPI_API_KEY"), secret: await secret("SOLAPI_API_SECRET") };
    const date = new Date().toISOString(), salt = randomBytes(16).toString("hex");
    const signature = createHmac("sha256", credentials.secret).update(date + salt).digest("hex");
    const response = await fetch(`https://api.solapi.com${url}`, { method,
      headers: { Authorization: `HMAC-SHA256 apiKey=${credentials.key}, date=${date}, salt=${salt}, signature=${signature}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.any([deadline.signal, AbortSignal.timeout(deadline.timeout(20_000))]) });
    if (!response.ok) throw new Error(`holding_provider_http_${response.status}`);
    return response.json();
  };
  const readLatest = async ({ memberId, ticketName, requireBinding = false, onReviewEvidence }: {
    memberId: string; ticketName: string; requireBinding?: boolean; onReviewEvidence?: (incident: string, nativeIdentity: string) => void;
  }) => {
    const signal = AbortSignal.any([deadline.signal,
      AbortSignal.timeout(deadline.timeout(Math.min(120_000, deadline.remaining() - 30_000)))]);
    const profile = await readHoldingMemberProfile({ db, memberId });
    try { return await readback.readLatest({ memberId, ticketName, profile, requireBinding, onReviewEvidence }, { signal }); }
    catch (error) { throw holdingReadbackFailure(error, signal); }
  };
  const discoveryReviews = await db.collection(HOLDING_ROSTER_JOBS)
    .where("downloadedAt", "==", baseline.downloadedAt).where("status", "==", "review").limit(401).get();
  const reviewJobs: any[] = discoveryReviews.docs.map(doc => ({ ...doc.data(), jobId: doc.id }));
  const results: any[] = holdingDiscoveryReviewWarnings(reviewJobs, baseline);
  const freshAttempts: Awaited<ReturnType<typeof dispatchVerifiedOperatorHolding>>[] = [];
  // A duplicate name cannot displace a pending read or bypass the 10-job batch limit.
  if (discoveryReviews.size < 401) {
    const candidates = reviewJobs.filter(job => duplicateHoldingReadAllowed(job) &&
      job.sourceImportId === baseline.sourceImportId && !pending.docs.some(doc => doc.id === job.jobId));
    jobs.push(...selectHoldingWorkerJobs(candidates, Math.max(0, 10 - jobs.length))
      .map(job => ({ ...job, requireBinding: true })));
  }
  if (discoveryReviews.size === 401) results.push({
    status: "review", reason: "holding_discovery_review_list_truncated", discoveryOnly: true,
  });
  const eventStatus = (id: string, status: string, promoted = true) => transitionHoldingWorkerEvent({ db,
    eventsCollection: HOLDING_AUTO_EVENTS, id, status, promoted });
  // Receipts may complete after the browser run exits. This pass is GET-only, never a send retry.
  if (apply) {
    const open = await loadHoldingReceiptCandidates({ db, eventsCollection: HOLDING_AUTO_EVENTS, deadline,
      onUnresolved: (row: any) => results.push({ ...row, status: "review" }) });
    for (const event of open) {
      if (deadline.remaining() < 30_000) break;
      await recordHoldingReceiptCheck({ db, id: event.id });
      try {
        const checked = await reconcileVerifiedOperatorHolding({ db, stamp: nowTimestamp, id: event.id, request });
        if (checked.deliveryComplete) {
          await eventStatus(event.id, "delivered");
          results.push({ id: event.id, status: "delivered", receiptOnly: true });
        }
        else if (["FAILED", "DELETED", "REJECTED"].includes(checked.providerStatus) ||
            checked.providerStatus === "COMPLETE" && String(checked.providerStatusCode) !== "4000")
          throw new Error(`holding_receipt_terminal_failure:${checked.providerStatusCode}`);
        else if (checked.receiptPending && Date.now() - Date.parse(checked.receiptObservedAt || "") >= 15 * 60_000)
          throw new Error("holding_receipt_pending_over_15_minutes");
        else if (checked.receiptPending)
          results.push({ id: event.id, status: "receipt_pending", receiptOnly: true });
      } catch (error: any) {
        await recordHoldingReceiptCheck({ db, id: event.id, error: error.message });
        results.push({ id: event.id, status: "review", reason: error.message });
      }
    }
  }
  const mark = async (job: any, status: string, reason: string, retryPatch: any = {}, incident = "") => {
    if (!apply) return;
    // A deferral must not downgrade a mandatory issuance recheck to an ordinary pending read.
    if (job.requireBinding && status === "pending") {
      status = "review";
      reason = job.reason;
    }
    await db.runTransaction(async tx => {
      const ref = db.doc(`${HOLDING_ROSTER_JOBS}/${job.jobId}`), current = (await tx.get(ref)).data();
      if (holdingRosterReadbackIsCurrent(current, job)) {
        if (status === "observed" && incident) await resolveHoldingReview(tx, db, incident);
        tx.update(ref, { status, reason, lastCheckedAt: new Date().toISOString(), sendAllowed: false,
          browserBusySince: null, browserBusyCount: 0, browserBusyAlertedAt: null, nextAttemptAt: null, ...retryPatch });
      }
    });
  };
  for (const job of jobs) {
    if (deadline.remaining() < 60_000) break;
    if (job.requireBinding) {
      const hint = results.findIndex(row => row.discoveryOnly && row.id === job.jobId);
      if (hint < 0) continue;
      results.splice(hint, 1);
    }
    let eventId: string | undefined;
    let promoted = false;
    let observationFingerprint = "";
    let incident = "";
    try {
      const profile = await readHoldingMemberProfile({ db, memberId: job.memberId });
      const invalid = holdingRosterReadbackIssue(job, profile);
      if (invalid) throw new Error(invalid);
      if (job.sourceImportId !== baseline.sourceImportId || job.downloadedAt !== baseline.downloadedAt)
        throw new Error("holding_orphan_discovery_hint_excluded");
      if (job.transition === "left" || job.baselineOnly === true) {
        await mark(job, "observed", "holding_baseline_or_absent_no_send");
        results.push({ memberId: job.memberId, status: "excluded", reason: "baseline_or_absent" }); continue;
      }
      const staff = await db.collection("staffs").where("studioId", "==", "5330").where("active", "==", true).get();
      const exclusion = automaticMemberExclusionReason(profile as any,
        new Set(staff.docs.map(doc => normalizeRecipientPhone(doc.data().phone || ""))));
      if (exclusion) {
        await mark(job, "observed", exclusion);
        results.push({ memberId: job.memberId, status: "excluded", reason: exclusion }); continue;
      }
      const requireBinding = job.requireBinding === true || job.nativeReview === true;
      const raw = await readLatest({ ...job, requireBinding, onReviewEvidence: (key: string, nativeIdentity: string) => {
        incident = key;
        if (config!.replacementExclusions?.some((item: { nativeIdentity: string }) => item.nativeIdentity === nativeIdentity))
          throw new Error("holding_prior_review_no_backfill");
      } });
      if (requireBinding && !raw.nativeBinding) throw new Error("holding_native_binding_required");
      observationFingerprint = normalizeHoldingObservation(raw).observationFingerprint;
      if (finishedHoldingDiscovery(raw, job)) {
        await mark(job, "observed", "holding_finished_no_current_or_future_no_send");
        results.push({ memberId: job.memberId, status: "excluded", reason: "holding_finished_no_current_or_future_no_send" });
        continue;
      }
      const proof = automaticHoldingSourceReadback(raw, config);
      const approval = { ...proof.approval, memberPhone: profile!.phone };
      let plan = verifiedOperatorHoldingPlan(raw, profile, approval);
      eventId = plan.id;
      const receiptRequest = apply ? request : async () => { throw new Error("dry_run_receipt_reconciliation_required"); };
      const prior = await reconcileExistingHoldingAttempt({ db, stamp: nowTimestamp, plan,
        request: receiptRequest });
      const selection = await selectHoldingWorkerNoticePlan({ db, raw, config, member: profile,
        originalPlan: plan, originalProof: proof, originalPrior: prior, stamp: nowTimestamp, request: receiptRequest,
        onPlanSelected: (selectedPlan: { id: string }) => { eventId = selectedPlan.id; } });
      plan = selection.plan;
      {
        const prior = selection.prior;
        if (prior) {
          if (apply) {
            if (prior.deliveryComplete) await eventStatus(plan.id, "delivered");
            await mark(job, prior.deliveryComplete ? "observed" : "pending",
              prior.deliveryComplete ? "holding_prior_attempt_no_resend" : "holding_prior_receipt_pending", {}, incident);
          }
          results.push({ memberId: job.memberId, status: prior.deliveryComplete ? "duplicate_blocked" : "receipt_pending", id: plan.id });
          continue;
        }
      }
      // Only the separate edit policy may replace the original registration age gate.
      if (!selection.isPeriodChange) automaticHoldingEvidence(raw, config);
      const event = automaticHoldingEvent(plan, selection.proof.selected, config);
      if (!apply) { results.push({ memberId: job.memberId, status: "verified_no_send", id: plan.id }); continue; }
      const eventRef = db.doc(`${HOLDING_AUTO_EVENTS}/${plan.id}`);
      await db.runTransaction(async tx => {
        deadline.timeout(1);
        const currentConfig = (await tx.get(settingsRef)).data();
        const currentBaseline = (await tx.get(baselineRef)).data();
        const currentJob = (await tx.get(db.doc(`${HOLDING_ROSTER_JOBS}/${job.jobId}`))).data();
        const currentEvent = await tx.get(eventRef);
        if (holdingFingerprint(currentConfig) !== holdingFingerprint(config) || holdingAutomaticConfigIssue(currentConfig) ||
            currentBaseline?.sourceImportId !== job.sourceImportId || currentBaseline.downloadedAt !== job.downloadedAt ||
            !holdingRosterReadbackIsCurrent(currentJob, job)) throw new Error("holding_promotion_source_changed");
        if (!currentEvent.exists) tx.create(eventRef, event);
        // Even if an edit later removes an overage, compare against the same native issuance again.
        if (plan.bindingHash && currentJob?.nativeReview !== true)
          tx.update(db.doc(`${HOLDING_ROSTER_JOBS}/${job.jobId}`), { nativeReview: true });
      });
      if (plan.bindingHash) job.nativeReview = true;
      promoted = true;
      // From this point the canonical event, not the provisional hint, authorizes a send.
      const promotedPrior = await reconcileExistingHoldingAttempt({ db, stamp: nowTimestamp, plan, request });
      if (promotedPrior) {
        if (promotedPrior.deliveryComplete) await eventStatus(plan.id, "delivered");
        await mark(job, promotedPrior.deliveryComplete ? "observed" : "pending",
          promotedPrior.deliveryComplete ? "holding_prior_attempt_no_resend" : "holding_prior_receipt_pending");
        results.push({ memberId: job.memberId, status: promotedPrior.deliveryComplete ? "duplicate_blocked" : "receipt_pending", id: plan.id }); continue;
      }
      const template = await request(`/kakao/v2/templates/${HOLDING_NOTICE_TEMPLATE_ID}`);
      const templateIssue = holdingTemplateIssue(template);
      if (templateIssue) throw new Error(templateIssue);
      const result = await dispatchVerifiedOperatorHolding({ db, stamp: nowTimestamp, plan, template, request, readLatest, automatic: true,
        recipientIssue: async (tx: FirebaseFirestore.Transaction, member: any) => {
          const staff = await tx.get(db.collection("staffs").where("studioId", "==", "5330").where("active", "==", true));
          return automaticMemberExclusionReason(member, new Set(staff.docs.map(doc => normalizeRecipientPhone(doc.data().phone || ""))));
        } });
      if (result.status === "deferred") {
        await mark(job, "pending", "holding_dispatch_quiet_hours_deferred");
        results.push({ memberId: job.memberId, status: "deferred", id: plan.id, providerPostCount: 0 });
        continue;
      }
      if (result.deliveryComplete) await eventStatus(plan.id, "delivered");
      await mark(job, "observed", result.deliveryComplete ? "holding_delivered" :
        result.receiptPending ? "holding_pending_check_receipt_only" : "holding_accepted_check_receipt_only", {}, incident);
      const followUp = result.providerPostCount === 1 && result.deliveryComplete === false && !!result.solapiMessageId;
      results.push({ memberId: job.memberId, status: result.deliveryComplete ? "delivered" :
        result.duplicateBlocked ? "duplicate_blocked" : result.receiptPending ? "receipt_pending" : "accepted", id: result.id,
        ...(followUp ? { freshReceipt: true } : {}) });
      if (followUp) freshAttempts.push(result);
    } catch (error: any) {
      const reason = error.message || "holding_automatic_failed";
      if (error.code === "STUDIOMATE_BROWSER_BUSY" && !eventId) {
        const busy = holdingBrowserBusyState(job);
        await mark(job, "pending", "holding_browser_busy_deferred", { ...busy.patch,
          browserBusyAlertedAt: busy.shouldAlert ? null : busy.patch.browserBusyAlertedAt });
        results.push({ memberId: job.memberId, status: "deferred", reason: "holding_browser_busy_deferred",
          nextAttemptAt: busy.patch.nextAttemptAt });
        if (!busy.shouldAlert || !apply) break;
        // Escalation is internal only; the normal error-report path below must not overwrite pending.
        await child(process.execPath, ["firebase/kangsain-functions/macmini-studiomate/send-automation-report.mjs"], 45000,
          { ...process.env, AUTOMATION_REPORT_FROM: "home@archivepilates.com", AUTOMATION_REPORT_TO: "home@archivepilates.com",
            AUTOMATION_REPORT_EVENT_ID: holdingFingerprint(["holding_browser_busy", job.jobId, busy.patch.browserBusySince]),
            AUTOMATION_REPORT_SUBJECT: "[홀딩 안내][확인필요] 브라우저 조회 대기 지연",
            AUTOMATION_REPORT_LABEL: "자동화 확인필요",
            AUTOMATION_REPORT_BODY: ["주체: ARCHIVE CORE / 홀딩 신규 자동발송", "결론: 원본 조회가 브라우저 경합으로 2시간 이상 지연됐습니다.",
              "현재: 발송 시도 없이 기존 정기 실행 대기열을 유지합니다. 재발송하지 않습니다.",
              `원천: 회원 ${job.memberId} / 작업 ${job.jobId}`, `대기 시작: ${busy.patch.browserBusySince}`,
              "다음: 공유 브라우저 잠금 소유 작업의 진행·종료 상태를 확인하세요. 살아 있는 작업의 잠금은 삭제하지 마세요."].join("\n") })
          .then(() => mark(job, "pending", "holding_browser_busy_deferred", busy.patch))
          .catch(() => results.push({ memberId: job.memberId, status: "review", reason: "holding_browser_busy_email_unconfirmed" }));
        break;
      }
      if (deadline.signal.aborted || reason === "holding_worker_readback_deadline_reached" || reason === "holding_worker_deadline_reached" || reason === "holding_worker_child_timeout") {
        if (apply && eventId && await eventStatus(eventId, "reconciliation_required", promoted))
          results.push({ id: eventId, status: "review", reason: "holding_worker_stopped_after_claim_reconciliation_required" });
        await mark(job, "pending", "holding_worker_deadline_deferred");
        break;
      }
      const historical = reason === "holding_historical_registration_excluded";
      await mark(job, historical ? "observed" : "review", reason);
      results.push({ memberId: job.memberId, status: historical ? "excluded" : "review", reason, ...(eventId ? { id: eventId } : {}) });
      if (apply && !historical && reason !== "holding_prior_review_no_backfill") {
        if (eventId) await eventStatus(eventId, "reconciliation_required", promoted);
        const body = [`주체: ARCHIVE CORE / 홀딩 신규 자동발송`, `결론: 회원 ${job.memberId} 홀딩 안내를 보류했습니다.`,
          `발생: ${new Date().toISOString()}`, `원인: ${reason}`, `현재: 후보·접수 여부 확인 필요. 자동 재발송하지 않습니다.`,
          `원천: 회원 ${job.memberId} / ${job.sourceImportId}${eventId ? ` / ${eventId}` : ""}`,
          `상세: https://arcpilates.studiomate.kr/users/detail?id=${job.memberId}`,
          "다음: 최초 발급·실제 정지기간과 발송 원장을 확인하세요."].join("\n");
        try {
          await reportHoldingReviewOnce({ db, job, reason, observationFingerprint, incident, send: async (fingerprint: string) => JSON.parse(
            await child(process.execPath, ["firebase/kangsain-functions/macmini-studiomate/send-automation-report.mjs"], 45000, { ...process.env,
              AUTOMATION_REPORT_FROM: "home@archivepilates.com", AUTOMATION_REPORT_TO: "home@archivepilates.com",
              AUTOMATION_REPORT_EVENT_ID: fingerprint,
              AUTOMATION_REPORT_SUBJECT: "[홀딩 안내][확인필요] 원본·발송 원장 확인 필요",
              AUTOMATION_REPORT_LABEL: "자동화 확인필요", AUTOMATION_REPORT_BODY: body })) });
        } catch { results.push({ memberId: job.memberId, status: "review", reason: "holding_review_email_unconfirmed" }); }
      }
    }
  }
  if (apply && freshAttempts.length) {
    await readback.close();
    const updates = await followUpHoldingReceipts({ attempts: freshAttempts, db, stamp: nowTimestamp, request, deadline });
    for (const [id, update] of updates) {
      const row = results.find(item => item.id === id && item.freshReceipt);
      if (row) Object.assign(row, update);
    }
  }
  const receiptReviews = results.filter(row => row.status === "review" && (!row.memberId || row.freshReceipt) && !row.discoveryOnly);
  if (apply && receiptReviews.length && deadline.remaining() > 5_000) {
    try {
      await child(process.execPath, ["firebase/kangsain-functions/macmini-studiomate/send-automation-report.mjs"], 45000, { ...process.env,
        AUTOMATION_REPORT_FROM: "home@archivepilates.com", AUTOMATION_REPORT_TO: "home@archivepilates.com",
        AUTOMATION_REPORT_EVENT_ID: holdingFingerprint(['holding_receipt_review', receiptReviews.map(row => [row.id, row.reason]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]),
        AUTOMATION_REPORT_SUBJECT: "[홀딩 안내][확인필요] 접수 원장 확인 필요",
        AUTOMATION_REPORT_LABEL: "자동화 확인필요",
        AUTOMATION_REPORT_BODY: ["주체: ARCHIVE CORE / 홀딩 신규 자동발송", "결론: 접수 결과 대조를 완료하지 못했습니다. 재발송하지 않습니다.",
          `확인필요: ${receiptReviews.length}건`, ...receiptReviews.slice(0, 10).map(row => `원천: ${row.id} / 원인: ${row.reason}`),
          "현재: 기존 발송·클레임 유지. 원장 대조만 재확인합니다.",
          "상세: https://console.firebase.google.com/project/archive-pilates/firestore/databases/-default-/data/~2FholdingNoticeEvents",
          "다음: 해당 발송 원장과 접수 결과를 확인하세요."].join("\n") });
    } catch { results.push({ status: "review", reason: "holding_receipt_review_email_unconfirmed" }); }
  }
  const review = results.filter(row => row.status === "review");
  const deferred = Math.max(0, jobs.filter(job => job.requireBinding).length + pending.size - results.filter(row => row.memberId && !row.discoveryOnly && row.status !== "deferred" &&
    !["holding_review_email_unconfirmed", "holding_browser_busy_email_unconfirmed"].includes(row.reason)).length);
  if (apply) await recordAutomationStatus(db, { automationId: "holding-notice-automatic", title: "수강권 홀딩 자동 안내",
    ownerArea: "alimtalk", status: review.length ? "warning" : "healthy",
    lastResult: `전달 ${results.filter(row => row.status === "delivered").length} · 접수 ${results.filter(row => row.status === "accepted").length} · 접수 확인 대기 ${results.filter(row => row.status === "receipt_pending").length} · 작업 대기 ${deferred} · 확인필요 ${review.length}`,
    warnings: review.map(row => `${row.memberId || row.id || "worker"}: ${row.reason}`) });
  console.log(JSON.stringify({ ok: true, mode: apply ? "automatic-live-readback" : "dry-run-no-send", results,
    reviewRequired: review.length, deferred,
    deadlineReached: deadline.remaining() === 0, sendAllowed: apply && !deadline.signal.aborted }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
