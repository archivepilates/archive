import { captureStudioMateNativeApiClient, readExactStudioMateMember, readStudioMateUserTickets, STUDIOMATE_ORIGIN } from "./studiomate-native-contract-source.mjs";
import { normalizeMembershipPhone } from "./studiomate-membership-contract-policy.mjs";
import { sameMemberDisplayName } from "./member-display-name.mjs";

const apiOrigin = "https://api.studiomate.kr";
const nativeId = value => /^[1-9]\d{0,63}$/.test(String(value ?? ""));
const record = v => !!v && typeof v === "object" && !Array.isArray(v);
const requireProof = (ok, code) => { if (!ok) throw new Error(code); };

// Only this exact read-only phone lookup, detail and complete issued-ticket list.
export async function readNativeTicketNotice(page, target, factsAgree, fetchImpl = fetch) {
  try {
    const phone = normalizeMembershipPhone(target.memberPhone);
    requireProof(target.studioId === "5330" && phone && target.memberName && typeof factsAgree === "function", "invalid_scope");
    const search = `/v2/staff/contract/member-list?search_word=${encodeURIComponent(phone)}`;
    let memberId = "";
    const client = await captureStudioMateNativeApiClient({
      goto: (...args) => page.goto(...args),
      waitForRequest(predicate, options) {
        const pending = page.waitForRequest(request => new URL(request.url()).origin === apiOrigin && predicate(request), options);
        pending.catch(() => {}); return pending;
      },
    }, {
      timeoutMs: 12_000, apiTimeoutMs: 12_000,
      fetchImpl: async (url, options) => {
        const allowed = [search, ...(memberId ? [`/staff/member/${memberId}`, `/v2/staff/userTickets?is_all=1&member_id=${memberId}`] : [])];
        requireProof(url.origin === apiOrigin && options.method === "GET" && allowed.includes(url.pathname + url.search), "scope_mismatch");
        const response = await fetchImpl(url, { ...options, redirect: "error", cache: "no-store" });
        requireProof(response.status === 200, "native_response_unverified");
        return response;
      },
    });
    requireProof(page.url() === STUDIOMATE_ORIGIN + "/users/contract", "native_session_unverified");
    const readMember = async () => readExactStudioMateMember({ async get(pathname) {
      const body = await client.get(pathname);
      if (pathname === search) {
        requireProof(record(body) && Object.keys(body).length === 3 && body.can_view_members === true && body.can_view_phone === true
          && Array.isArray(body.members) && body.members.every(row => nativeId(row?.id) && normalizeMembershipPhone(row.mobile)
            && (row.studio_id == null || String(row.studio_id) === target.studioId)), "member_search_incomplete");
        const matches = body.members.filter(row => normalizeMembershipPhone(row.mobile) === phone);
        requireProof(matches.length === 1 && (!nativeId(target.memberId) || String(matches[0].id) === target.memberId)
          && matches[0].inactiveMember !== true, "member_identity_unverified");
        requireProof(!memberId || memberId === String(matches[0].id), "member_identity_changed");
        memberId = String(matches[0].id);
      } else {
        const m = body?.member;
        requireProof(pathname === `/staff/member/${memberId}` && record(m) && String(m.studio_id) === target.studioId
          && Object.hasOwn(m,"deleted_at") && m.deleted_at === null && m.inactiveMember !== true, "member_detail_unverified");
      }
      return body;
    } }, phone);
    const readTickets = async () => {
      let raw;
      const result = await readStudioMateUserTickets({ async get(pathname) {
        raw = await client.get(pathname);
        requireProof(Array.isArray(raw), "ticket_list_incomplete"); return raw;
      } }, memberId);
      requireProof(result.status === "verified" && result.tickets.length === raw.length, "ticket_list_incomplete");
      return result.tickets.map((ticket, i) => {
        const row = raw[i];
        requireProof(ticket.studioId === target.studioId && ticket.memberId === memberId && ticket.title
          && typeof row.active === "boolean" && typeof row.ticket_usable === "boolean"
          && (row.now_holding == null || typeof row.now_holding === "boolean")
          && (row.is_holding == null || typeof row.is_holding === "boolean")
          && (!row.ticket?.id || String(row.ticket.id) === ticket.productId), "ticket_scope_unverified");
        const { payment, issuedAt, updatedAt, ...facts } = ticket;
        const held = row.now_holding === true || /holding|held|paused|suspended/i.test(String(row.status || ""));
        return { ...facts, active: ticket.active && !held, usable: ticket.usable && !held,
          cancelled: ticket.cancelled || /cancel/i.test(String(row.inactive_reason || "")),
          refunded: ticket.refunded || /refund|return/i.test(String(row.inactive_reason || "")),
          remainingCoupon: row.remaining_coupon == null ? null : Number.isSafeInteger(Number(row.remaining_coupon)) ? Number(row.remaining_coupon) : null };
      }).sort((a,b) => a.userTicketId.localeCompare(b.userTicketId));
    };
    const memberMatches = member => member.status === "verified" && member.matchCount === 1 && member.member.memberId === memberId
      && !member.member.inactive && member.member.phone === phone
      && (nativeId(target.memberId) ? sameMemberDisplayName(member.member.name, target.memberName) : member.member.name === target.memberName)
      && !/스텝|직원|staff|강사레슨/i.test(member.member.memberGrade || "");
    requireProof(memberMatches(await readMember()), "member_identity_unverified");
    const first = await readTickets();
    requireProof(memberMatches(await readMember()), "member_identity_unverified");
    const second = await readTickets();
    requireProof(JSON.stringify(first) === JSON.stringify(second), "native_ticket_changed");
    // Missing issuance IDs: resolve only a unique active/usable same-product candidate.
    // Do not pick one based on desired expiry/count when there are parallel issuances.
    const possible = second.filter(t => t.active && t.usable && !t.cancelled && !t.refunded
      && t.availabilityStartAt <= target.sourceDate && t.expireAt >= target.sourceDate
      && (target.payload.userTicketId ? t.userTicketId === target.payload.userTicketId : t.title === target.payload.ticketName)
      && (!target.payload.ticketId || t.productId === target.payload.ticketId));
    const ticket = possible.length === 1 ? possible[0] : undefined;
    if (!ticket || !factsAgree(target, ticket)) return { status: "mismatch", observedAt: new Date().toISOString() };
    return {status:"verified", observedAt:new Date().toISOString(),nativeMemberId:memberId,userTicketId:ticket.userTicketId,productId:ticket.productId};
  } catch {
    return { status:"unverified",observedAt:new Date().toISOString() };
  }
}
