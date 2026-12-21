import { calculateLiveHolding } from "./holding-notice-live-readback.mjs";
import { holdingFingerprint } from "./studiomate-holding-source.mjs";

const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const ALERTS = "workLanes/holding-allowance-notice/reviewAlerts";
const STATES = "workLanes/holding-allowance-notice/reviewStates";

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
