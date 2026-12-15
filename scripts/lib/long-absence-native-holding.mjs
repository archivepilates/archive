import { sameMemberDisplayName } from "./member-display-name.mjs";
import { calculateLiveHolding } from "./holding-notice-live-readback.mjs";
import { readOpenHoldingTicket } from "./studiomate-holding-reader.mjs";
import { normalizeMembershipPhone } from "./studiomate-membership-contract-policy.mjs";
import {
  captureStudioMateNativeApiClient, readExactStudioMateMember, readStudioMateUserTickets, STUDIOMATE_ORIGIN,
} from "./studiomate-native-contract-source.mjs";

const API_ORIGIN = "https://api.studiomate.kr";
const STUDIO_ID = "5330";
const TIMEOUT_MS = 12_000;
const MAX_AGE_MS = 120_000;
const TICKETS_PATH = "/v2/staff/userTickets";
const DETAIL_PATH = /^\/v2\/staff\/userTickets\/([1-9]\d{0,63})$/;
const inUse = new WeakSet();
const nativeId = value => (typeof value === "string" || Number.isSafeInteger(value)) && /^[1-9]\d{0,63}$/.test(String(value));
const kstDay = value => new Date(value.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const readMethod = method => ["GET", "HEAD", "OPTIONS"].includes(method);
const record = value => value && typeof value === "object" && !Array.isArray(value);
const excludedTitle = /강사레슨|강사용|스텝|교육용|직원|상담|체험|락커|양말|토삭스|삭스|상품권|쿠폰|보상권|기간연장/;
const regularClass = /^(G|GROUP|P|PRIVATE|D|DUET)$/i;
const terminalState = /^(cancel|canceled|cancelled|refund|refunded|return|returned)$/i;
const holdState = /^(holding|held|paused|suspended)$/i;
const knownState = /^(|purchase|active|inactive|scheduled|expired|holding|held|paused|suspended)$/i;

class Unverified extends Error {}
const requireProof = (ok, reason) => { if (!ok) throw new Unverified(reason); };

function scope(input) {
  const memberPhone = normalizeMembershipPhone(input?.memberPhone);
  const memberName = typeof input?.memberName === "string" ? input.memberName.trim() : "";
  requireProof(nativeId(input?.memberId) && String(input?.studioId) === STUDIO_ID && memberPhone && memberName, "invalid_scope");
  return { memberId: String(input.memberId), studioId: STUDIO_ID, memberName, memberPhone };
}

function planTicket(ticket, { state, inactiveReason, flagsKnown, holdingHint, currentlyHeld }, today) {
  if (/^(I|INSTRUCTOR)$/i.test(ticket.availableClassType) || excludedTitle.test(ticket.title.replace(/\s+/g, ""))) return null;
  const { availabilityStartAt: start, expireAt: end } = ticket;
  const dated = Boolean(start && end && start <= end);
  const current = dated && start <= today && today <= end;
  const terminal = [state, inactiveReason].some(value => terminalState.test(value));
  if (terminal && flagsKnown && !ticket.active && !ticket.usable && !holdingHint) return null;
  if (dated && !current && flagsKnown && knownState.test(state) && !holdingHint && !terminal &&
    !ticket.cancelled && !ticket.refunded) return null;

  return {
    ticket,
    currentlyHeld,
    uncertain: !dated || !flagsKnown || !regularClass.test(ticket.availableClassType) ||
      !knownState.test(state) || terminal || ticket.cancelled || ticket.refunded ||
      (state === "expired" && current),
    applicableIfClear: current && ticket.active && ticket.usable,
    inactiveWhileCurrent: current && (!ticket.active || !ticket.usable),
  };
}

function allowBrowserReads(route) {
  const request = route.request();
  const origin = new URL(request.url()).origin;
  return readMethod(request.method()) && [STUDIOMATE_ORIGIN, API_ORIGIN].includes(origin)
    ? route.continue() : route.abort("blockedbyclient");
}

async function captureReadClient(page, target, fetchImpl) {
  const memberSearch = `/v2/staff/contract/member-list?search_word=${encodeURIComponent(target.memberPhone)}`;
  const memberDetail = `/staff/member/${target.memberId}`;
  const allTickets = `${TICKETS_PATH}?is_all=1&member_id=${target.memberId}`;
  const client = await captureStudioMateNativeApiClient({
    goto: (url, options) => page.goto(url, options),
    waitForRequest(predicate, options) {
      const pending = page.waitForRequest(request => new URL(request.url()).origin === API_ORIGIN && predicate(request), options);
      // The shared capture helper may fail navigation before it awaits this listener.
      pending.catch(() => {});
      return pending;
    },
  }, {
    timeoutMs: TIMEOUT_MS, apiTimeoutMs: TIMEOUT_MS,
    fetchImpl: async (url, options) => {
      requireProof(url.origin === API_ORIGIN && options.method === "GET" &&
        [memberSearch, memberDetail, allTickets].includes(`${url.pathname}${url.search}`), "source_scope_mismatch");
      const response = await fetchImpl(url, { ...options, redirect: "error", cache: "no-store" });
      requireProof(response.status === 200, "native_read_unverified");
      return response;
    },
  });
  requireProof(page.url() === `${STUDIOMATE_ORIGIN}/users/contract`, "native_session_unverified");
  return { get: pathname => client.get(pathname) };
}

async function verifyMember(api, target) {
  const verifyStudio = row => row.studio_id == null || String(row.studio_id) === target.studioId;
  const memberRead = await readExactStudioMateMember({ async get(pathname) {
    if (pathname === `/staff/member/${target.memberId}`) {
      const body = await api.get(pathname);
      requireProof(record(body?.member) && verifyStudio(body.member), "member_scope_unverified");
      return body;
    }
    requireProof(pathname.startsWith("/v2/staff/contract/member-list?"), "member_scope_unverified");
    const body = await api.get(pathname);
    // This endpoint's observed non-paginated envelope also carries the two read permissions.
    requireProof(record(body) && Object.keys(body).length === 3 && body.can_view_members === true &&
      body.can_view_phone === true, "member_search_incomplete");
    const rows = body.members;
    requireProof(Array.isArray(rows) && rows.every(row => record(row) && normalizeMembershipPhone(row.mobile)), "member_search_incomplete");
    requireProof(rows.filter(row => normalizeMembershipPhone(row.mobile) === target.memberPhone)
      .every(row => nativeId(row.id) && String(row.id) === target.memberId && verifyStudio(row)), "member_scope_unverified");
    return rows;
  } }, target.memberPhone);
  requireProof(memberRead.status === "verified" && memberRead.matchCount === 1 && !memberRead.member.inactive &&
    memberRead.member.memberId === target.memberId && memberRead.member.name &&
    memberRead.member.phone === target.memberPhone, "member_scope_unverified");
  return memberRead.member.name;
}

async function ticketSnapshot(api, target) {
  let rawRows;
  const read = await readStudioMateUserTickets({ async get(pathname) {
    rawRows = await api.get(pathname);
    requireProof(Array.isArray(rawRows), "ticket_list_incomplete");
    return rawRows;
  } }, target.memberId);
  requireProof(read.status === "verified", "ticket_list_incomplete");
  return read.tickets.map((ticket, index) => {
    const raw = rawRows[index];
    requireProof(ticket.studioId === target.studioId && nativeId(raw.id) && nativeId(raw.member?.id) &&
      nativeId(raw.ticket_id ?? raw.ticket?.id) && (!raw.ticket?.id || String(raw.ticket.id) === ticket.productId) &&
      ticket.title && Date.parse(ticket.updatedAt) >= Date.parse(ticket.issuedAt), "ticket_scope_unverified");
    const { payment, ...identity } = ticket;
    const state = typeof raw.status === "string" ? raw.status.trim().toLowerCase() : "";
    const inactiveReason = typeof raw.inactive_reason === "string" ? raw.inactive_reason.trim() : "";
    const currentlyHeld = raw.now_holding === true || holdState.test(state);
    return {
      ticket: identity, state, inactiveReason, currentlyHeld,
      flagsKnown: [raw.active, raw.ticket_usable].every(value => typeof value === "boolean") &&
        [raw.is_holding, raw.now_holding].every(value => value == null || typeof value === "boolean") &&
        [raw.status, raw.inactive_reason].every(value => value == null || typeof value === "string"),
      holdingHint: currentlyHeld || raw.is_holding === true || (raw.now_holding != null && raw.now_holding !== false),
    };
  }).sort((a, b) => a.ticket.userTicketId.localeCompare(b.ticket.userTicketId));
}

function nativeResponse(page, matches) {
  return page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === API_ORIGIN && response.request().method() === "GET" && matches(url);
  }, { timeout: TIMEOUT_MS }).catch(() => null);
}

async function responseJson(response, reason) {
  requireProof(response && response.status() === 200 && !(await response.finished()), reason);
  return response.json();
}

async function openMember(page, target, memberUrl) {
  const pending = nativeResponse(page, url => url.pathname === TICKETS_PATH &&
    url.searchParams.getAll("member_id").join() === target.memberId &&
    /^(1|true)$/.test(url.searchParams.getAll("is_all").join()));
  await page.goto(memberUrl, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
  requireProof(page.url() === memberUrl, "native_session_unverified");
  const raw = await responseJson(await pending, "ticket_list_incomplete");
  const header = page.locator(".member-detail__header");
  await header.waitFor({ state: "visible", timeout: TIMEOUT_MS });
  const phones = (await header.innerText()).match(/(?<!\d)01[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g) || [];
  requireProof(await header.getByRole("heading", { name: target.memberName, exact: true }).count() === 1 &&
    new Set(phones.map(normalizeMembershipPhone)).size === 1 && phones.some(phone => normalizeMembershipPhone(phone) === target.memberPhone),
  "member_scope_unverified");
  return ticketSnapshot({ get: async () => raw }, target);
}

async function readTicketHolding(page, target, ticket, memberUrl) {
  const heading = page.getByRole("heading", { name: ticket.title, exact: true });
  let cards = page.locator(".member-basic__user-tickets .userticket-card:visible").filter({ has: heading });
  if (await cards.count() === 0) {
    const previous = page.getByRole("button", { name: "이전 수강권 보기", exact: true });
    requireProof(await previous.count() === 1, "ticket_card_unverified");
    await previous.click({ timeout: TIMEOUT_MS });
    cards = page.locator(".ticket-expired-modal__product-list .userticket-card:visible").filter({ has: heading });
  } else if (await cards.count() > 1 && ticket.availabilityStartAt) {
    // The rendered date narrows the locator; only the resulting native ID proves the selection.
    cards = cards.filter({ hasText: ticket.availabilityStartAt.replaceAll("-", ".") });
  }
  requireProof(await cards.count() === 1, "ticket_card_unverified");
  const click = cards.locator(".userticket-card__click-listener");
  requireProof(await click.count() === 1, "ticket_card_unverified");
  const pending = nativeResponse(page, url => DETAIL_PATH.test(url.pathname));
  await click.click({ timeout: TIMEOUT_MS });
  const response = await pending;
  requireProof(response && new URL(response.url()).pathname === `${TICKETS_PATH}/${ticket.userTicketId}`, "ticket_binding_unverified");
  const body = await responseJson(response, "ticket_binding_unverified");
  const detail = body?.data ?? body;
  requireProof(nativeId(detail?.id) && String(detail.id) === ticket.userTicketId &&
    String(detail.member?.id) === target.memberId && String(detail.studio_id) === target.studioId &&
    (detail.ticket_id == null || String(detail.ticket_id) === ticket.productId) &&
    (detail.ticket?.id == null || String(detail.ticket.id) === ticket.productId) &&
    (detail.ticket?.title == null || typeof detail.ticket.title === "string" && detail.ticket.title.trim() === ticket.title) &&
    !detail.deleted_at &&
    page.url() === memberUrl, "ticket_binding_unverified");
  const raw = await readOpenHoldingTicket(page, target);
  requireProof(raw.ticketName === ticket.title && page.url() === memberUrl, "ticket_binding_unverified");
  const live = calculateLiveHolding(raw);
  requireProof(!live.currentHold || live.holds.some(hold => hold.start === live.currentHold.start && hold.end === live.currentHold.end),
    "holding_evidence_unverified");
  return live.holds;
}

/** Caller owns the already-locked Mac session and page. This reader never signs in or submits changes. */
export async function readLongAbsenceNativeHolding(page, input, { now = () => new Date(), fetchImpl = globalThis.fetch } = {}) {
  let observedAt = new Date().toISOString();
  const unverified = reason => ({ status: "unverified", observedAt, reason });
  let acquired = false, routed = false, result;
  try {
    const clock = typeof now === "function" ? now : () => now;
    const started = clock();
    requireProof(started instanceof Date && Number.isFinite(started.getTime()), "invalid_clock");
    observedAt = started.toISOString();
    const today = kstDay(started), startedTick = performance.now();
    const fresh = () => {
      const current = clock();
      requireProof(performance.now() - startedTick <= MAX_AGE_MS && current.getTime() >= started.getTime() &&
        current.getTime() - started.getTime() <= MAX_AGE_MS && kstDay(current) === today, "observation_stale");
    };
    const requested = scope(input);
    requireProof(page && typeof page.route === "function" && typeof page.unroute === "function" && !page.isClosed?.(), "native_session_unverified");
    requireProof(!inUse.has(page), "source_busy");
    inUse.add(page);
    acquired = true;
    await page.route("**/*", allowBrowserReads);
    routed = true;
    const api = await captureReadClient(page, requested, fetchImpl);
    const target = { ...requested, memberName: await verifyMember(api, requested) };
    const memberUrl = `${STUDIOMATE_ORIGIN}/users/detail?id=${target.memberId}`;
    const initial = await openMember(page, target, memberUrl);
    const sameSnapshot = rows => JSON.stringify(rows) === JSON.stringify(initial);
    const plan = initial.map(row => planTicket(row.ticket, row, today)).filter(Boolean);
    requireProof(plan.length, "no_applicable_tickets");
    let held = false, applicable = false, uncertain = false;
    for (const [index, item] of plan.entries()) {
      fresh();
      if (index > 0) requireProof(sameSnapshot(await openMember(page, target, memberUrl)), "ticket_list_changed");
      const ranges = await readTicketHolding(page, target, item.ticket, memberUrl);
      const activeHold = ranges.some(range => range.start <= today && today <= range.end);
      held ||= activeHold;
      applicable ||= item.applicableIfClear;
      uncertain ||= item.uncertain || (!activeHold && (item.currentlyHeld || item.inactiveWhileCurrent));
    }
    requireProof(await verifyMember(api, target) === target.memberName, "member_scope_unverified");
    requireProof(sameSnapshot(await ticketSnapshot(api, target)), "ticket_list_changed");
    fresh();
    requireProof(held || !uncertain, "ticket_state_unverified");
    // The two native reads above must still agree exactly. Only compare the candidate label here.
    requireProof(held || sameMemberDisplayName(target.memberName, requested.memberName), "member_scope_unverified");
    requireProof(held || applicable, "no_applicable_tickets");
    result = { status: held ? "holding" : "clear", observedAt };
  } catch (error) {
    result = unverified(error instanceof Unverified ? error.message : "native_read_unverified");
  } finally {
    if (routed) {
      try { await page.unroute("**/*", allowBrowserReads); }
      catch { result = unverified("native_session_unverified"); }
    }
    if (acquired) inUse.delete(page);
  }
  return result;
}
