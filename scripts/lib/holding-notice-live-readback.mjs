import { calculateHoldingAllowance } from "./holding-allowance-notice.mjs";
import { holdingHistoryOperation, normalizeHoldingObservation, sourceDate, sourceInstant } from "./studiomate-holding-source.mjs";
import { holdingOperatorNoticeId, holdingPeriodChangeFingerprint } from "./holding-notice-identity.mjs";

const requireEvidence = (ok, reason) => { if (!ok) throw new Error(reason); };
const kstDay = at => new Date(Date.parse(at) + 9 * 3600000).toISOString().slice(0, 10);

// Only a strictly ordered, unused cancellation can be removed from a same-start collision.
// The clicked detail and the independently verified ticket list must name the same hold.
function resolveReplacement(events, range, observation, binding, lastChangeId, today) {
  const pair = events.filter(event => event.start === range.start);
  const [old, next] = pair;
  requireEvidence(pair.length === 2 && old.cancelledAt && !next.cancelledAt &&
    old.cancelledAt < next.registeredAt && kstDay(old.cancelledAt) < old.start &&
    kstDay(next.registeredAt) < next.start && next.end === range.end &&
    !lastChangeId.has(old.id) && !lastChangeId.has(next.id), "ambiguous_live_hold_identity");
  // A fully ended range contributes used days only. Its old ID cannot bind a later hold.
  if (range.end < today) return old;
  requireEvidence(binding?.memberId === observation.memberId && binding.studioId === observation.studioId &&
    binding.ticketName === observation.ticketName && binding.nativeName === observation.memberName &&
    /^[1-9]\d*$/.test(binding.userTicketId) && /^[1-9]\d*$/.test(binding.holdId) &&
    binding.detailHoldId === binding.holdId && binding.start === range.start && binding.end === range.end,
  "ambiguous_live_hold_identity");
  next.replacesCancelled = true;
  return old;
}

/** Recalculate from the current rendered ticket, never a prior balance or persisted hold ledger. */
export function calculateLiveHolding(raw, { creationEvidenceFingerprint, now = new Date() } = {}) {
  const observation = normalizeHoldingObservation(raw);
  const age = now.getTime() - Date.parse(observation.observedAt);
  requireEvidence(Number.isFinite(age) && age >= 0 && age <= 120000, "fresh_live_ticket_required");
  const events = [], periodChanges = [], lastHistoryAt = new Map(), lastChangeId = new Map();
  const createdStart = new Map();
  const history = observation.history.filter(row => /정지|홀딩/.test(row.type) || row.changes.some(c => /정지|홀딩/.test(c.field)))
    .sort((a, b) => sourceInstant(a.at).localeCompare(sourceInstant(b.at)));
  for (const row of history) {
    const operation = holdingHistoryOperation(row), at = sourceInstant(row.at);
    if (operation === "create") {
      const start = row.changes.find(c => c.field === "정지시작일"), end = row.changes.find(c => c.field === "정지종료일");
      requireEvidence(start?.before === "내역없음" && end?.before === "내역없음", "live_hold_creation_required");
      events.push({ id: row.fingerprint, creationEvidenceFingerprint: row.fingerprint, registeredAt: at,
        start: sourceDate(start.after), end: sourceDate(end.after), cancelledAt: null });
      createdStart.set(row.fingerprint, sourceDate(start.after));
      lastHistoryAt.set(row.fingerprint, at);
      continue;
    }
    const changes = row.changes.filter(c => /정지|홀딩/.test(c.field));
    requireEvidence(changes.every(c => ["정지시작일", "정지종료일"].includes(c.field)), "unsupported_live_hold_field");
    const candidates = events.filter(event => !event.cancelledAt && event.registeredAt < at &&
      (changes.length ? changes.every(c => sourceDate(c.before) === event[c.field === "정지시작일" ? "start" : "end"])
        : event.end >= kstDay(at)));
    requireEvidence(candidates.length === 1, "ambiguous_live_hold_change");
    const event = candidates[0];
    requireEvidence(lastHistoryAt.get(event.id) < at, "ambiguous_live_hold_change_order");
    if (operation === "cancel") {
      event.cancelledAt = at;
    } else {
      requireEvidence(changes.length > 0, "live_hold_edit_dates_required");
      const change = { creationEvidenceFingerprint: event.id, previousChangeId: lastChangeId.get(event.id) || event.id,
        changedAt: at, beforeStart: event.start, beforeEnd: event.end };
      for (const c of changes) event[c.field === "정지시작일" ? "start" : "end"] = sourceDate(c.after);
      change.start = event.start;
      change.end = event.end;
      change.id = holdingPeriodChangeFingerprint(change);
      periodChanges.push(change);
      lastChangeId.set(event.id, change.id);
    }
    requireEvidence(event.start <= event.end, "invalid_live_hold_range");
    lastHistoryAt.set(event.id, at);
  }
  const unmatched = new Set(observation.activeHolds.map((_, index) => index)), holds = [];
  const replaced = new Set();
  for (const range of observation.activeHolds) {
    // A longer replacement or a subsequent edit must not bypass the original collision.
    const sameStart = events.filter(event => event.start === range.start);
    if (sameStart.length > 1) {
      requireEvidence(observation.activeHolds.filter(h => h.start === range.start).length === 1, "ambiguous_live_hold_range");
      replaced.add(resolveReplacement(events, range, observation, raw.nativeBinding, lastChangeId, kstDay(now.toISOString())));
    } else if (sameStart.length === 1) {
      const [only] = sameStart;
      requireEvidence(!events.some(other => other !== only && createdStart.get(other.id) === createdStart.get(only.id)),
        "ambiguous_live_hold_identity");
    }
  }
  for (const event of events) {
    if (replaced.has(event)) continue;
    const indexes = [...unmatched].filter(index => {
      const range = observation.activeHolds[index];
      return range.start === event.start && range.end <= event.end;
    });
    requireEvidence(indexes.length <= 1, "ambiguous_live_hold_range");
    const index = indexes[0], range = index === undefined ? null : observation.activeHolds[index];
    if (!range) {
      // A cancellation after the start is NOT proof that all consumed days were refunded.
      requireEvidence(event.cancelledAt && kstDay(event.cancelledAt) < event.start, "early_release_actual_period_required");
      continue;
    }
    requireEvidence(events.filter(other => !replaced.has(other) && other.start === range.start && range.end <= other.end).length === 1,
      "ambiguous_live_hold_identity");
    if (range.end < event.end || event.cancelledAt)
      requireEvidence(range.end <= kstDay(event.cancelledAt || observation.observedAt), "early_release_range_not_effective");
    unmatched.delete(index);
    holds.push({ ...event, ...range, status: "registered", kind: "member",
      evidenceRef: `${raw.memberUrl}#live-hold-${event.id}` });
  }
  requireEvidence(unmatched.size === 0, "live_hold_without_creation_evidence");
  const summary = calculateHoldingAllowance({ originalPeriod: observation.originalPeriod, holds, holdsComplete: true });
  requireEvidence(summary.ok, summary.reason);
  const currentHold = raw.currentHold ? { start: sourceDate(raw.currentHold.start), end: sourceDate(raw.currentHold.end) } : null;
  const selected = creationEvidenceFingerprint ? holds.find(hold => hold.id === creationEvidenceFingerprint) : null;
  if (creationEvidenceFingerprint) {
    const today = kstDay(now.toISOString());
    const savedCurrent = currentHold && selected?.start === currentHold.start && selected?.end === currentHold.end &&
      currentHold.start <= today && today <= currentHold.end;
    const savedFuture = !currentHold && selected?.start > kstDay(now.toISOString()) &&
      observation.activeHolds.some(range => range.start === selected.start && range.end === selected.end);
    requireEvidence(selected && !selected.cancelledAt && (savedCurrent || savedFuture),
      "selected_hold_not_current_saved_controls");
    // The accepted-message memo must be reproducible before we can send.
    const sorted = [...holds].sort((a, b) => a.start.localeCompare(b.start));
    requireEvidence(sorted.length <= 100, "holding_memo_range_limit");
    requireEvidence(!sorted.some((hold, i) => i && hold.start <= sorted[i - 1].end), "overlapping_live_hold_identity");
  }
  return { observation, summary, holds, selected, currentHold, periodChanges, calculationMode: "live_studiomate_readback" };
}

// A new policy must never promote a previously blocked registration on a refreshed import.
export const HOLDING_EXPANDED_FROM = "2026-12-15T15:00:00.000Z"; // Dec 16, 00:00 KST
const REPLACEMENT_EARLIEST = "2026-12-21T11:54:00.000Z"; // Approval floor, not an activation.
export function assertHoldingExpansionEligible(raw, proof, config) {
  const exclusions = config?.replacementExclusions;
  if (exclusions) {
    const original = holdingOperatorNoticeId({ studioId: raw.studioId, memberId: raw.memberId,
      issuanceFingerprint: proof.live.observation.issuanceFingerprint, creationEvidenceFingerprint: proof.selected.id });
    requireEvidence(!exclusions.some(item => item.original === original ||
      item.nativeIdentity === raw.holdingDetailIdentity), "holding_prior_review_no_backfill");
  }
  // Readback is allowed before activation. Never turn a previously held registration into a new send.
  // Both grade paths roll out together. A later period edit cannot renew eligibility.
  if (raw.blueGradeVerified || raw.gradeProductHash) {
    const from = config?.blueNoticeFrom;
    requireEvidence(typeof from === "string" && from.length === 24 && Number.isFinite(Date.parse(from)) &&
      new Date(from).toISOString() === from && from >= "2026-12-21T15:00:00.000Z",
    raw.blueGradeVerified ? "holding_blue_activation_required" : "holding_unassigned_activation_required");
    requireEvidence(proof.selected.registeredAt > from, "holding_prior_review_no_backfill");
  }
  if (proof.selected.replacesCancelled) {
    const from = config?.replacementNoticeFrom;
    requireEvidence(proof.selected.registeredAt >= REPLACEMENT_EARLIEST, "holding_prior_review_no_backfill");
    requireEvidence(typeof from === "string" && from.length === 24 && Number.isFinite(Date.parse(from)) &&
      new Date(from).toISOString() === from && from >= REPLACEMENT_EARLIEST,
    "holding_replacement_activation_required");
    requireEvidence(proof.selected.registeredAt > from, "holding_prior_review_no_backfill");
  }
  if (!proof.live.summary.overageDays && !raw.nativeBinding) return;
  const at = proof.change ? proof.change.changedAt : proof.selected.registeredAt;
  requireEvidence(Date.parse(at) >= Date.parse(HOLDING_EXPANDED_FROM), "holding_prior_review_no_backfill");
  requireEvidence(raw.nativeBinding, "holding_native_binding_required");
}

export async function verifyHoldingAtDispatch(plan, readLatest, calculatePlan, now = () => new Date()) {
  requireEvidence(typeof readLatest === "function", "live_ticket_reader_required_at_dispatch");
  const started = now().getTime();
  const raw = await readLatest({ memberId: plan.memberId, ticketName: plan.sourceEvidence.ticketName,
    ...(plan.bindingHash ? { requireBinding: true } : {}) });
  requireEvidence(Date.parse(raw.observedAt) >= started, "post_request_live_readback_required");
  const fresh = calculatePlan(raw, { memberId: plan.memberId, name: plan.memberName, phone: plan.memberPhone, studioId: plan.studioId }, plan.approval, now());
  requireEvidence(fresh.sourceEvidence.holdingDetailIdentity === plan.sourceEvidence.holdingDetailIdentity &&
    fresh.sourceEvidence.blueGradeVerified === plan.sourceEvidence.blueGradeVerified &&
    fresh.sourceEvidence.gradeProductHash === plan.sourceEvidence.gradeProductHash,
    "live_ticket_changed_reapproval_required");
  requireEvidence(fresh.id === plan.id && fresh.bindingHash === plan.bindingHash && fresh.observationFingerprint === plan.observationFingerprint &&
    JSON.stringify(fresh.variables) === JSON.stringify(plan.variables), "live_ticket_changed_reapproval_required");
  return structuredClone(fresh);
}
