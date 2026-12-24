import { createStudioMateBrowserSession } from "./studiomate-browser-session.mjs";
import { ensureStudioMateLoggedIn } from "./studiomate-login.mjs";
import { readOpenHoldingTicket } from "./studiomate-holding-reader.mjs";
import { captureStudioMateNativeApiClient } from "./studiomate-native-contract-source.mjs";
import { holdingDetailEvidence, readHoldingBinding } from "./holding-native-binding.mjs";
import { calculateLiveHolding } from "./holding-notice-live-readback.mjs";
import { historicalReviewEvidence } from "./holding-review-notifications.mjs";

export async function readHoldingTicketPage(page, { memberId, ticketName, profile, requireBinding = false, onReviewEvidence, readRegularProducts }) {
  if (!/^[1-9]\d*$/.test(memberId) || typeof ticketName !== "string" || !ticketName.trim())
    throw new Error("holding_readback_scope_required");
  await page.goto(`https://arcpilates.studiomate.kr/users/detail?id=${memberId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await ensureStudioMateLoggedIn(page, { headless: process.env.HEADLESS !== "false", waitForLogin: false });
  await page.getByRole("heading", { name: ticketName, exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  const headings = await page.getByRole("heading", { level: 3 }).allTextContents();
  const memberName = headings[0]?.trim();
  if (!memberName || headings.filter(h => h.trim() === ticketName).length !== 1)
    throw new Error("ambiguous_ticket_selection_review_required");
  const card = page.locator(".userticket-card__meta").filter({ has: page.getByRole("heading", { name: ticketName, exact: true }) });
  if (await card.count() !== 1) throw new Error("single_current_ticket_card_required");
  const clickTarget = card.locator("..").locator(".userticket-card__click-listener");
  if (await clickTarget.count() !== 1) throw new Error("single_ticket_click_target_required");
  // Capture only the detail opened by this click. A title alone is not an issuance ID.
  const detail = profile && page.waitForResponse(response => response.request().method() === "GET" &&
    /^https:\/\/api\.studiomate\.kr\/v2\/staff\/userTickets\/[1-9]\d*(?:\?|$)/.test(response.url()),
  { timeout: 12000 }).catch(() => null);
  await clickTarget.click();
  const raw = await readOpenHoldingTicket(page, { studioId: "5330", memberId, memberName });
  if (raw.memberId !== memberId || raw.ticketName !== ticketName || raw.studioId !== "5330")
    throw new Error("automatic_live_readback_scope_mismatch");
  if (!profile) return raw;
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  let ambiguous = false, live;
  try { live = calculateLiveHolding(raw); }
  catch (error) {
    if (error.message !== "ambiguous_live_hold_identity") throw error;
    ambiguous = true;
  }
  const bind = ambiguous || requireBinding || memberName !== profile.name || live.summary.overageDays > 0;
  if (bind || live.holds.some(hold => !hold.cancelledAt && hold.end >= today)) {
    const response = await detail;
    if (!response?.ok()) throw new Error("holding_native_detail_missing");
    const body = await response.json(), ticket = body.data ?? body;
    const evidence = holdingDetailEvidence(raw, ticket, new URL(response.url()).pathname, today);
    if (evidence) onReviewEvidence?.(evidence.incident, evidence.nativeIdentity);
    const client = await captureStudioMateNativeApiClient(page);
    const { gradeProductHash, blueGradeVerified, ...proof } = await readHoldingBinding(client, profile, ticketName, today, {
      requireBinding: bind, detail: ticket, evidence, readRegularProducts, observedName: memberName,
    }).catch(error => {
      // Never return a usable binding on failure, including on the last pre-send read.
      if (onReviewEvidence && evidence && !ambiguous) {
        const review = historicalReviewEvidence(error, raw, evidence);
        if (review) Object.defineProperty(error, "holdingReview", { value: review });
      }
      throw error;
    });
    // Compare this transient proof at dispatch without changing existing claim keys or binding hashes.
    if (gradeProductHash) raw.gradeProductHash = gradeProductHash;
    if (blueGradeVerified) raw.blueGradeVerified = true;
    if (!bind) {
      // Retain legacy claim keys for ordinary sends, but never skip the live grade check.
      if (!evidence) throw new Error("holding_native_period_ambiguous");
      if (proof.nativeName !== memberName) throw new Error("holding_native_member_mismatch");
      raw.holdingDetailIdentity = evidence.nativeIdentity;
      return raw;
    }
    if (new URL(response.url()).pathname !== "/v2/staff/userTickets/" + proof.userTicketId ||
      String(ticket.id) !== proof.userTicketId || String(ticket.member?.id) !== memberId ||
      String(ticket.studio_id) !== "5330" || ticket.deleted_at || proof.nativeName !== memberName)
      throw new Error("holding_native_detail_mismatch");
    if (ambiguous || proof.holdId) {
      if (!evidence || evidence.holdId !== proof.holdId || evidence.start !== proof.start || evidence.end !== proof.end)
        throw new Error(ambiguous ? "ambiguous_live_hold_identity" : "holding_native_detail_mismatch");
      if (ambiguous) proof.detailHoldId = evidence.holdId;
      raw.holdingDetailIdentity = evidence.nativeIdentity;
    }
    raw.nativeBinding = proof;
  }
  return raw;
}

export function createHoldingReadbackSession(options = {}) {
  const { readRegularProducts, ...browserOptions } = options;
  const session = options.session || createStudioMateBrowserSession(browserOptions);
  return {
    readLatest: (target, input) => session.run(page => readHoldingTicketPage(page, { ...target, readRegularProducts }), input),
    close: () => session.close(),
  };
}
