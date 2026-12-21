import { sameMemberDisplayName } from "./member-display-name.mjs";
import { holdingFingerprint, normalizeHoldingObservation } from "./studiomate-holding-source.mjs";
import { readExactStudioMateMember, readStudioMateUserTickets } from "./studiomate-native-contract-source.mjs";

const id = value => (typeof value === "string" || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(String(value));
const check = (ok, reason) => { if (!ok) throw new Error(reason); };

// This evidence identifies an operator incident, never a recipient or permission to send.
export function holdingDetailEvidence(raw, ticket, path, today) {
  if (!id(ticket?.id) || path !== "/v2/staff/userTickets/" + ticket.id || ticket.deleted_at ||
    String(ticket.member?.id) !== raw.memberId || String(ticket.studio_id) !== raw.studioId ||
    !Array.isArray(ticket.holdings)) return null;
  const obs = normalizeHoldingObservation(raw);
  const live = obs.activeHolds.filter(h => h.end >= today);
  const ranges = ticket.holdings.filter(h => h?.end_on >= today);
  if (live.length !== 1 || ranges.length !== 1) return null;
  const [hold] = ranges;
  if (!id(hold.id) || hold.deleted_at || hold.start_on !== live[0].start || hold.end_on !== live[0].end ||
    ticket.holdings.filter(h => String(h?.id) === String(hold.id)).length !== 1) return null;
  const history = obs.history.filter(row => /정지|홀딩/.test(row.type) ||
    row.changes.some(c => /정지|홀딩/.test(c.field))).map(row => row.fingerprint).sort();
  const incident = holdingFingerprint(["holding_review_v2", obs.studioId, obs.memberId, String(ticket.id),
    String(hold.id), hold.start_on, hold.end_on, obs.issuanceFingerprint, history]);
  const nativeIdentity = holdingNativeIdentity({ studioId: obs.studioId, memberId: obs.memberId,
    userTicketId: String(ticket.id), holdId: String(hold.id) });
  return { incident, nativeIdentity, holdId: String(hold.id), start: hold.start_on, end: hold.end_on };
}

// Only the existing authenticated, read-only member search, detail and full ticket list.
export async function readEligibleHoldingMember(api, profile) {
  const { memberId, studioId, phone, name } = profile;
  check(studioId === "5330" && id(memberId) && /^01[016789]\d{7,8}$/.test(phone) &&
    profile.externalActionEligible !== false && profile.status !== "merged" &&
    (!profile.canonicalMemberId || profile.canonicalMemberId === memberId) &&
    (!profile.mergedInto || profile.mergedInto === memberId), "holding_native_profile_ineligible");
  const match = await readExactStudioMateMember({ async get(path) {
    if (path === "/staff/member/" + memberId) {
      const body = await api.get(path);
      check(body.member && (body.member.studio_id == null || String(body.member.studio_id) === studioId),
        "holding_native_member_mismatch");
      return body;
    }
    check(path === "/v2/staff/contract/member-list?search_word=" + phone, "holding_native_member_mismatch");
    const body = await api.get(path);
    check(body.can_view_members === true && body.can_view_phone === true && Object.keys(body).length === 3 &&
      Array.isArray(body.members) && body.members.every(row => (row.studio_id == null || String(row.studio_id) === studioId) &&
        /^01[016789]\d{7,8}$/.test(String(row.mobile).replace(/[ .-]/g, ""))),
    "holding_native_phone_incomplete");
    return body.members;
  } }, phone);
  const native = match.member;
  check(match.status === "verified" && match.matchCount === 1 && !native.inactive &&
    native.memberId === memberId && native.phone === phone && sameMemberDisplayName(native.name, name),
  "holding_native_member_mismatch");
  check(!/체험/.test(profile.memberGrade || "") && native.memberGradeReadback?.status !== "unverified" &&
    (native.memberGrade === "일반회원" || (!native.memberGrade && native.memberGradeReadback?.status === "unassigned")),
  "holding_native_grade_unverified");
  return native;
}

export async function readHoldingBinding(api, profile, ticketName, today) {
  const { memberId, studioId, phone, name } = profile;
  const native = await readEligibleHoldingMember(api, profile);
  let source;
  const list = await readStudioMateUserTickets({ async get(path) {
    source = await api.get(path);
    check(Array.isArray(source), "holding_native_ticket_list_incomplete");
    return source;
  } }, memberId);
  check(list.status === "verified" && list.tickets.every(t => t.studioId === studioId && t.memberId === memberId &&
    t.title && t.complete && t.verified), "holding_native_ticket_list_incomplete");
  const candidates = [];
  for (const [i, ticket] of list.tickets.entries()) {
    if (ticket.title !== ticketName) continue;
    const row = source[i];
    check(Array.isArray(row.holdings) && row.holdings.every(h => id(h.id) &&
      /^\d{4}-\d\d-\d\d$/.test(h.start_on) && /^\d{4}-\d\d-\d\d$/.test(h.end_on) && h.start_on <= h.end_on),
    "holding_native_period_incomplete");
    const ranges = row.holdings.filter(h => h.end_on >= today);
    if (!ranges.length && !row.now_holding && !row.is_holding && ticket.expireAt && ticket.expireAt < today) continue;
    check(!ticket.cancelled && !ticket.refunded && ticket.active && ticket.usable && !ticket.isShared,
      "holding_native_ticket_inactive");
    if (!ranges.length && !row.now_holding && row.is_holding === false) {
      candidates.push({ memberId, studioId, nativeName: native.name, userTicketId: ticket.userTicketId,
        ticketName, noCurrentOrFuture: true });
      continue;
    }
    check(ranges.length === 1, "holding_native_period_ambiguous");
    const [hold] = ranges;
    check(hold.start_on <= today ? row.now_holding && String(row.now_holding.id) === String(hold.id) &&
      row.now_holding.start_on === hold.start_on && row.now_holding.end_on === hold.end_on : !row.now_holding,
    "holding_native_period_mismatch");
    candidates.push({ memberId, studioId, nativeName: native.name, userTicketId: ticket.userTicketId,
      ticketName, holdId: String(hold.id), start: hold.start_on, end: hold.end_on,
      profileHash: holdingFingerprint([memberId, name, phone]) });
  }
  check(candidates.length === 1, "holding_native_issuance_ambiguous");
  return candidates[0];
}

export function holdingNativeIdentity(proof) {
  return holdingFingerprint(["holding_native_v1", proof.studioId, proof.memberId, proof.userTicketId, proof.holdId]);
}

export function verifyHoldingBinding(raw, profile, selected) {
  const proof = raw.nativeBinding;
  check(proof && proof.studioId === "5330" && proof.memberId === profile.memberId && raw.memberId === proof.memberId &&
    raw.studioId === proof.studioId && proof.nativeName === raw.memberName && sameMemberDisplayName(profile.name, raw.memberName) &&
    proof.profileHash === holdingFingerprint([profile.memberId, profile.name, profile.phone]) &&
    proof.ticketName === raw.ticketName && id(proof.userTicketId) && id(proof.holdId) &&
    proof.start === selected.start && proof.end === selected.end, "holding_native_binding_mismatch");
  return holdingFingerprint(proof);
}
