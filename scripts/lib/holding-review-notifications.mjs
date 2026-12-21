import { calculateLiveHolding } from "./holding-notice-live-readback.mjs";
import { holdingFingerprint, sourceInstant } from "./studiomate-holding-source.mjs";
import { holdingOperatorNoticeId } from "./holding-notice-identity.mjs";
import { holdingRosterMemberKey } from "./studiomate-holding-roster.mjs";
import { HOLDING_AUTO_CUTOVER } from "./holding-notice-automatic.mjs";
import { HOLDING_NOTICE_TEMPLATE_ID } from "./holding-allowance-notice.mjs";

const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const instant = value => typeof value === "string" && value.length === 24 &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const ALERTS = "workLanes/holding-allowance-notice/reviewAlerts";
const STATES = "workLanes/holding-allowance-notice/reviewStates";

// Diagnostics only: a later native change or uncertain registration must keep its warning.
export function historicalReviewEvidence(error, raw, evidence, now = new Date()) {
  if (!(error.message === "holding_native_ticket_inactive" && error.cause === "verified_shared_ticket") &&
      !(error.message === "holding_native_regular_ticket_unverified" && error.cause === "unlisted_regular_product")) return null;
  try {
    const live = calculateLiveHolding(raw, { now });
    const matches = live.holds.filter(h => h.start === evidence.start && h.end === evidence.end);
    const [hold] = matches;
    if (matches.length !== 1 || hold.cancelledAt || hold.replacesCancelled ||
        live.currentHold?.start !== hold.start || live.currentHold.end !== hold.end ||
        live.observation.history.some(row => sourceInstant(row.at) > hold.registeredAt &&
          (/정지|홀딩/.test(row.type) || row.changes.some(c => /정지|홀딩/.test(c.field))))) return null;
    calculateLiveHolding(raw, { now, creationEvidenceFingerprint: hold.id });
    return { incident: evidence.incident, nativeIdentity: evidence.nativeIdentity, registeredAt: hold.registeredAt,
      start: hold.start, end: hold.end, studioId: raw.studioId, memberId: raw.memberId,
      issuanceFingerprint: live.observation.issuanceFingerprint, creationEvidenceFingerprint: hold.id };
  } catch { return null; }
}

// No claim, reconciliation or transport here. Require the same confirmed operator warning and
// either a complete original receipt chain or no trace at all before the first automatic policy.
export async function previousHoldingReview({ db, job, error, incident, config, now = new Date() }) {
  const proof = error.holdingReview, from = config?.blueNoticeFrom;
  if (!proof || job.transition !== "continued" || job.nativeReview !== true || job.status !== "pending" ||
      !digest(incident) || proof.incident !== incident || !digest(proof.nativeIdentity) ||
      proof.studioId !== "5330" || proof.memberId !== job.memberId || config.cutoverAt !== HOLDING_AUTO_CUTOVER ||
      !instant(from) || !instant(proof.registeredAt) || from > now.toISOString() ||
      from < "2026-12-21T15:00:00.000Z" || proof.registeredAt > from) return null;
  const state = (await db.doc(`${STATES}/${incident}`).get()).data();
  if (state?.reason !== error.message || !Number.isSafeInteger(state.sequence) || state.sequence < 1) return null;
  const key = holdingFingerprint(["holding_review_alert_v2", incident, state.sequence, state.reason]);
  const id = holdingOperatorNoticeId(proof);
  const [alert, event, send, claim, candidate] = (await db.getAll(db.doc(`${ALERTS}/${key}`),
    db.doc(`holdingNoticeEvents/${id}`), db.doc(`alimtalkSends/${id}`), db.doc(`holdingNoticeClaims/${id}`),
    db.doc(`alimtalkCandidates/${id}`))).map(doc => doc.data());
  if (alert?.status !== "sent" || !alert.messageId || alert.incident !== incident || alert.fingerprint !== key ||
      alert.reason !== state.reason || alert.sequence !== state.sequence || alert.jobId !== job.jobId ||
      alert.memberId !== job.memberId) return null;
  const chain = [event, send, claim, candidate];
  if (proof.registeredAt < HOLDING_AUTO_CUTOVER)
    return chain.every(row => row === undefined) ? "holding_historical_registration_excluded" : null;
  if (!chain.every(row => row && row.memberId === job.memberId && holdingRosterMemberKey(row.memberPhone) === job.memberKey &&
      row.issuanceFingerprint === proof.issuanceFingerprint && row.creationEvidenceFingerprint === proof.creationEvidenceFingerprint &&
      !row.noticePurpose && !row.changeFingerprint && (!row.nativeIdentity || row.nativeIdentity === proof.nativeIdentity))) return null;
  if (event.status !== "delivered" || event.id !== id || event.registeredAt !== proof.registeredAt ||
      event.canonical !== true || event.ticketName !== job.ticketName || event.studioId !== proof.studioId ||
      event.source !== "studiomate_live_ticket_readback" || event.cutoverAt !== HOLDING_AUTO_CUTOVER ||
      ![send, candidate].every(row => row.id === id && row.studioId === proof.studioId && row.isTest === false &&
        row.payload?.deliveryMode === "automatic_live_readback" && row.payload.holdingEventId === id) ||
      ![send, claim, candidate].every(row => row.candidateId === id && row.bindingHash === event.bindingHash &&
        (event.bindingHash === undefined ? row.nativeIdentity === undefined :
          digest(event.bindingHash) && row.nativeIdentity === proof.nativeIdentity)) ||
      send.sendId !== id || send.holdingMemoStatus === "waiting_acceptance" ||
      send.status !== "done" || send.templateCode !== HOLDING_NOTICE_TEMPLATE_ID ||
      send.providerStatus !== "COMPLETE" || send.providerStatusCode !== "4000" ||
      !send.solapiMessageId || claim.solapiMessageId !== send.solapiMessageId ||
      !send.solapiGroupId || claim.solapiGroupId !== send.solapiGroupId ||
      claim.status !== "delivered" || candidate.status !== "sent" ||
      send.variables?.["#{홀딩시작일}"] !== proof.start || send.variables?.["#{홀딩종료일}"] !== proof.end) return null;
  return "holding_prior_attempt_no_resend";
}

// Called inside the successful readback transaction; never resolve on a pending retry.
export async function resolveHoldingReview(tx, db, incident) {
  if (!digest(incident)) return;
  const ref = db.doc(`${STATES}/${incident}`);
  const state = (await tx.get(ref)).data();
  if (state?.reason) tx.update(ref, { reason: null });
}

/** A ticket edit is only a discovery hint; a fully reconciled, finished hold is not a send failure. */
export function finishedHoldingDiscovery(raw, job, now = new Date()) {
  if (job.transition !== "ticket_changed") return false;
  if (raw.memberId !== job.memberId || raw.ticketName !== job.ticketName) throw new Error("holding_discovery_scope_mismatch");
  const live = calculateLiveHolding(raw, { now });
  const today = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const finished = !live.currentHold && live.holds.every(hold => hold.cancelledAt || hold.end < today);
  if (raw.nativeBinding && finished !== (raw.nativeBinding.noCurrentOrFuture === true))
    throw new Error("holding_native_period_mismatch");
  return finished;
}

/** Internal reporting only. An ambiguous mail attempt remains claimed and is never blindly replayed. */
export async function reportHoldingReviewOnce({ db, job, reason, observationFingerprint = "", incident = "", send, now = () => new Date() }) {
  if (!digest(job.jobId) || typeof reason !== "string" || !reason ||
      incident && !digest(incident) ||
      observationFingerprint && !digest(observationFingerprint)) throw new Error("holding_review_identity_required");
  const legacy = holdingFingerprint(["holding_review_alert_v1", job.jobId, reason,
    observationFingerprint || job.ticketRevision || "source_unavailable"]);
  const fingerprint = await db.runTransaction(async tx => {
    // Missing native IDs keep the conservative, observation-specific claim path.
    const stateRef = incident && db.doc(`${STATES}/${incident}`);
    const state = stateRef && (await tx.get(stateRef)).data();
    if (state && (!Number.isSafeInteger(state.sequence) || state.sequence < 1))
      throw new Error("holding_review_state_invalid");
    if (state?.reason === reason) return null;
    const sequence = (state?.sequence ?? 0) + 1;
    const key = incident ? holdingFingerprint(["holding_review_alert_v2", incident, sequence, reason]) : legacy;
    const ref = db.doc(`${ALERTS}/${key}`);
    if ((await tx.get(ref)).exists) return null;
    // Only an exact prior observation can seed a native state, never a date-only Excel hint.
    const prior = incident && !state && observationFingerprint && (await tx.get(db.doc(`${ALERTS}/${legacy}`))).data();
    if (stateRef) {
      if (state) tx.update(stateRef, { reason, sequence });
      else tx.create(stateRef, { reason, sequence });
    }
    if (prior && prior.memberId === job.memberId && prior.reason === reason &&
      prior.observationFingerprint === observationFingerprint) return null;
    tx.create(ref, { schemaVersion: incident ? 2 : 1, fingerprint: key, jobId: job.jobId, memberId: job.memberId || null,
      ...(incident ? { incident, sequence } : {}),
      reason, observationFingerprint, status: "claimed_no_retry", claimedAt: now().toISOString() });
    return key;
  });
  if (!fingerprint) return { duplicateBlocked: true };
  const ref = db.doc(`${ALERTS}/${fingerprint}`);
  try {
    const result = await send(fingerprint);
    if (result?.ok !== true || typeof result.messageId !== "string" || !result.messageId)
      throw new Error("holding_review_email_unconfirmed");
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (current?.fingerprint !== fingerprint || current.status !== "claimed_no_retry")
        throw new Error("holding_review_claim_changed");
      tx.update(ref, { status: "sent", messageId: result.messageId, confirmedAt: now().toISOString() });
    });
    return { duplicateBlocked: false, messageId: result.messageId };
  } catch (error) {
    // Keep the pre-send claim even when the child or the acknowledgement fails after transport.
    throw error;
  }
}

// Only surface bounded reason codes from this import. This is not a send queue.
export function holdingDiscoveryReviewWarnings(jobs, baseline) {
  return jobs.filter(row => row.status === "review" &&
    row.transition !== "left" && row.baselineOnly !== true && row.sourceImportId === baseline.sourceImportId &&
    row.downloadedAt === baseline.downloadedAt).map(row => ({
      status: "review", id: row.jobId, memberId: row.memberId || undefined, discoveryOnly: true,
      reason: /^[a-z_]{1,100}$/.test(row.reason || "") ? row.reason : "holding_readback_review_required",
    }));
}
