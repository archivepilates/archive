import { setTimeout as sleep } from "node:timers/promises";
import { HOLDING_AUTO_EVENTS } from "./holding-notice-automatic.mjs";
import { reconcileVerifiedOperatorHolding } from "./holding-notice-operator-dispatch.mjs";
import { transitionHoldingWorkerEvent } from "./holding-automatic-worker-state.mjs";

// Share two waits across the whole batch after releasing StudioMate. The regular
// receipt sweep still owns unresolved attempts, including interrupted runs.
export async function followUpHoldingReceipts({ attempts, db, stamp, request, deadline, wait = sleep }) {
  const pending = new Map(), outcomes = new Map();
  for (const attempt of attempts) {
    if (attempt.ok && attempt.providerPostCount === 1 && !attempt.duplicateBlocked &&
        attempt.deliveryComplete === false && attempt.id && attempt.solapiMessageId)
      pending.set(attempt.id, attempt);
  }
  const lookup = (url, method = "GET", body) => {
    if (method !== "GET" || body !== undefined || !url.startsWith("/messages/v4/list?"))
      throw new Error("holding_receipt_lookup_only");
    return request(url, "GET");
  };
  const canCheck = (delay = 0) => !deadline.signal.aborted && deadline.remaining() >= delay + 30_000;
  const delays = [8_000, 12_000];
  for (const [round, delay] of delays.entries()) {
    if (!pending.size || !canCheck(delay)) break;
    try { await wait(delay, undefined, { signal: deadline.signal }); }
    catch (error) {
      if (deadline.signal.aborted) break;
      throw error;
    }
    for (const [id, freshAttempt] of pending) {
      if (!canCheck()) return outcomes;
      try {
        const checked = await reconcileVerifiedOperatorHolding({ db, stamp, id, request: lookup, freshAttempt });
        if (checked.deliveryComplete) {
          const changed = await transitionHoldingWorkerEvent({ db, eventsCollection: HOLDING_AUTO_EVENTS, id, status: "delivered" });
          if (!changed && (await db.doc(`${HOLDING_AUTO_EVENTS}/${id}`).get()).data()?.status !== "delivered")
            throw new Error("holding_receipt_event_unverified");
          outcomes.set(id, { status: "delivered" });
          pending.delete(id);
        } else if (checked.providerStatus === "SENDING" && /^[23]\d{3}$/.test(String(checked.providerStatusCode))) {
          outcomes.set(id, { status: "accepted" });
        } else if (!checked.receiptPending) {
          if (["COMPLETE", "FAILED", "DELETED", "REJECTED"].includes(checked.providerStatus))
            throw new Error(`holding_receipt_terminal_failure:${checked.providerStatusCode}`);
          throw new Error("holding_receipt_unverified");
        }
      } catch (error) {
        if (deadline.signal.aborted) return outcomes;
        const transient = error.name === "TimeoutError" || error.message === "fetch failed" ||
          /^holding_provider_http_(408|5\d\d)$/.test(error.message);
        if (transient && round + 1 < delays.length) continue;
        const reason = /^(holding_|operator_)[a-z_0-9]+(:\d{4})?$/.test(error.message) ? error.message : "holding_receipt_check_failed";
        outcomes.set(id, { status: "review", reason });
        pending.delete(id);
      }
    }
  }
  return outcomes;
}
