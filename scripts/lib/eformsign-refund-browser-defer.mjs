export const REFUND_BROWSER_BUSY = "REFUND_STUDIOMATE_BROWSER_BUSY";

export function isRefundBrowserBusyBeforeSend(error, finalSendClicked) {
  return !finalSendClicked && error instanceof Error && error.code === REFUND_BROWSER_BUSY;
}

/**
 * Give back an untouched claim so normal polling can pick it up again.
 * The provider hasn't been called: the native lookup is performed before markSending.
 */
export async function deferRefundBrowserClaim({ db, ref, job, nowIso, updatedAt }) {
  const caseRef = db.collection("refundCases").doc(String(job.caseId || ref.id));
  return db.runTransaction(async (tx) => {
    const jobSnap = await tx.get(ref);
    const caseSnap = await tx.get(caseRef);
    const current = jobSnap.data();
    const currentCase = caseSnap.data();
    if (!current || !currentCase || !job.dispatchToken ||
      current.dispatchToken !== job.dispatchToken || current.status !== "processing" ||
      currentCase.status !== "sending" || current.sendClickedAt || currentCase.sendClickedAt ||
      current.externalEffectStarted || currentCase.externalEffectStarted ||
      current.documentId || currentCase.eformsignDocumentId || current.sentAt ||
      current.retiredAt || currentCase.agreementSentAt || currentCase.agreementCompletion ||
      current.attempts !== job.attempts ||
      ["caseId", "memberId", "ticketKey", "studioId", "calculationHash"].some(key =>
        !job[key] || job[key] !== current[key] || job[key] !== currentCase[key]) ||
      !job.dispatchUndo?.job || !job.dispatchUndo?.case) {
      throw new Error("refund_browser_busy_claim_changed");
    }
    const priorJob = job.dispatchUndo.job;
    if (!["pending", "retry"].includes(priorJob.status) ||
        !["agreement_queued", "retry"].includes(job.dispatchUndo.case.status) ||
        priorJob.attempts + 1 !== job.attempts) {
      throw new Error("refund_browser_busy_previous_state_invalid");
    }
    tx.update(ref, {
      ...priorJob,
      updatedAt,
      // Keep only the latest deferral, not an unbounded history on the job.
      lastBrowserDeferral: { reason: REFUND_BROWSER_BUSY, at: nowIso, providerPostCount: 0 },
    });
    tx.update(caseRef, { ...job.dispatchUndo.case, updatedAt });
  });
}
