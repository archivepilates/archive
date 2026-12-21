import { sameMemberDisplayName } from "./member-display-name.mjs";
import { holdingFingerprint, normalizeHoldingObservation } from "./studiomate-holding-source.mjs";
import { readExactStudioMateMember, readStudioMateUserTickets } from "./studiomate-native-contract-source.mjs";
import { isExcludedMembershipContractProductTitle } from "./studiomate-membership-contract-policy.mjs";

const id = value => (typeof value === "string" || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(String(value));
const check = (ok, reason) => { if (!ok) throw new Error(reason); };
const gradeAliases = ["grade", "member_grade", "memberGrade", "member_type", "memberType", "등급", "회원구분"];
const noGradeConflict = row => row && row.user_grade == null && row.user_grade_id == null &&
  gradeAliases.every(key => row[key] == null || row[key] === "");

// A search row can omit the grade. Only the native member detail establishes Blue.
function matchesBlue(row, gradeId) {
  const grade = row?.user_grade;
  return id(gradeId) && grade?.name === "Blue" && id(grade.id) && String(grade.id) === gradeId &&
    !grade.deleted_at && (grade.studio_id == null || String(grade.studio_id) === "5330") &&
    (row.user_grade_id == null || String(row.user_grade_id) === gradeId) &&
    gradeAliases.every(key => row[key] == null || row[key] === "" || row[key] === "Blue");
}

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
async function readHoldingMember(api, profile) {
  const { memberId, studioId, phone, name } = profile;
  check(studioId === "5330" && id(memberId) && /^01[016789]\d{7,8}$/.test(phone) &&
    profile.externalActionEligible !== false && profile.status !== "merged" &&
    (!profile.canonicalMemberId || profile.canonicalMemberId === memberId) &&
    (!profile.mergedInto || profile.mergedInto === memberId), "holding_native_profile_ineligible");
  let searchMember, blueId;
  const match = await readExactStudioMateMember({ async get(path) {
    if (path === "/staff/member/" + memberId) {
      const body = await api.get(path);
      check(body.member && (body.member.studio_id == null || String(body.member.studio_id) === studioId),
        "holding_native_member_mismatch");
      const grade = body.member.user_grade;
      if (id(body.member.user_grade_id) && String(body.member.studio_id) === studioId &&
          String(grade?.studio_id) === studioId && grade.deleted_at === null &&
          matchesBlue(body.member, String(body.member.user_grade_id))) {
        blueId = String(body.member.user_grade_id);
      }
      return body;
    }
    check(path === "/v2/staff/contract/member-list?search_word=" + phone, "holding_native_member_mismatch");
    const body = await api.get(path);
    check(body.can_view_members === true && body.can_view_phone === true && Object.keys(body).length === 3 &&
      Array.isArray(body.members) && body.members.every(row => (row.studio_id == null || String(row.studio_id) === studioId) &&
        /^01[016789]\d{7,8}$/.test(String(row.mobile).replace(/[ .-]/g, ""))),
    "holding_native_phone_incomplete");
    const exact = body.members.filter(row => String(row.id) === memberId);
    if (exact.length === 1) searchMember = exact[0];
    return body.members;
  } }, phone);
  const native = match.member;
  check(match.status === "verified" && match.matchCount === 1 && !native.inactive &&
    native.memberId === memberId && native.phone === phone && sameMemberDisplayName(native.name, name),
  "holding_native_member_mismatch");
  const ordinaryProfile = !profile.memberGrade || ["일반회원", "선택안함"].includes(profile.memberGrade);
  const unassigned = !native.memberGrade && native.memberGradeReadback?.source === "native_member_detail_user_grade_v1" &&
    native.memberGradeReadback.status === "unassigned" && noGradeConflict(searchMember) && ordinaryProfile;
  const blue = native.memberGrade === "Blue" && blueId && (ordinaryProfile || profile.memberGrade === "Blue") &&
    (noGradeConflict(searchMember) || matchesBlue(searchMember, blueId));
  check(!/체험/.test(profile.memberGrade || "") && native.memberGradeReadback?.status !== "unverified" &&
    (native.memberGrade === "일반회원" || blue || unassigned), "holding_native_grade_unverified");
  return { native, blueId };
}

// A G/T code can also be an instructor lesson. Never infer the grade from a
// different pass, a historical purchase or the absence of a blocked keyword.
async function regularProductEvidence(ticket, row, proof, today, { detail, evidence, readRegularProducts, observedName }, blueId) {
  const reason = "holding_native_regular_ticket_unverified";
  check(proof.holdId && evidence?.holdId === proof.holdId && evidence.start === proof.start &&
    evidence.end === proof.end && String(detail?.id) === proof.userTicketId, reason);
  const title = ticket.title.normalize("NFKC").replace(/\s+/g, "");
  check(!isExcludedMembershipContractProductTitle(title) &&
    !/강사|체험|직원|스텝|스태프|테스트|무료|증정|상품권|쿠폰|보상|워크[숍샵]|오티|instructor|trial|staff|test|(?:^|[^a-z])OT(?:$|[^a-z])/i.test(title) &&
    ["G", "P"].includes(ticket.availableClassType) && ["T", "P"].includes(ticket.type) &&
    ticket.payment.verified && ticket.payment.paidAmount > 0, reason);
  const exactHold = hold => hold && !hold.deleted_at && String(hold.id) === proof.holdId &&
    hold.start_on === proof.start && hold.end_on === proof.end;
  for (const entry of [row, detail]) {
    const product = entry.ticket;
    const matches = entry.holdings?.filter(h => h.end_on >= today);
    check(matches?.length === 1 && exactHold(matches[0]) &&
      (proof.start <= today ? entry.is_holding === true && exactHold(entry.now_holding) :
        entry.is_holding === false && !entry.now_holding), reason);
    check(entry.active === true && entry.ticket_usable === true && !entry.deleted_at &&
      (entry.is_shared === false || entry.is_shared === 0) &&
      !/cancel|refund|return/i.test([entry.status, entry.inactive_reason].join(" ")) &&
      String(entry.member?.id) === proof.memberId && String(entry.studio_id) === proof.studioId &&
      (blueId ? matchesBlue(entry.member, blueId) : noGradeConflict(entry.member)) &&
      String(entry.ticket_id) === ticket.productId && String(product?.id) === ticket.productId &&
      !product.deleted_at && product.title === ticket.title && product.type === ticket.type &&
      product.available_class_type === ticket.availableClassType &&
      (ticket.type !== "T" || (Number.isSafeInteger(entry.max_coupon) && entry.max_coupon > 1 &&
        entry.max_coupon === product.max_coupon && entry.max_coupon === ticket.maxCoupon)), reason);
  }
  if (!blueId) {
    check(typeof readRegularProducts === "function", reason);
    const catalog = await readRegularProducts();
    const products = catalog?.regularProductIds;
    check(catalog?.studioId === proof.studioId && Array.isArray(products) && products.length > 0 &&
      products.every(value => typeof value === "string" && id(value)) &&
      new Set(products).size === products.length, reason);
    if (!products.includes(ticket.productId))
      throw new Error(reason, { cause: observedName === proof.nativeName ? "unlisted_regular_product" : undefined });
  }
  return holdingFingerprint([blueId ? "blue_regular_v1:" + blueId : "unassigned_regular_v1", ticket.userTicketId, ticket.productId,
    ticket.title, ticket.availableClassType, ticket.type, proof.holdId]);
}

export async function readHoldingBinding(api, profile, ticketName, today, options = {}) {
  const { memberId, studioId, phone, name } = profile;
  const { native, blueId } = await readHoldingMember(api, profile);
  if (native.memberGrade === "일반회원" && options.requireBinding === false) return { nativeName: native.name };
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
    // A shared ticket still fails verification. Distinguish it from an inactive ticket only for review.
    if (ticket.isShared && options.observedName === native.name && !native.memberGrade && ticket.active && ticket.usable && !ticket.cancelled && !ticket.refunded &&
        list.tickets.filter(t => t.title === ticketName).length === 1 && ranges.length === 1 &&
        ticket.userTicketId === String(options.detail?.id) && [row, options.detail].every(entry =>
          [true, 1].includes(entry.is_shared) && entry.active === true && entry.ticket_usable === true &&
          !entry.deleted_at && !/cancel|refund|return/i.test([entry.status, entry.inactive_reason].join(" ")) &&
          String(entry.member?.id) === memberId && noGradeConflict(entry.member) && String(entry.studio_id) === studioId &&
          String(entry.ticket_id) === ticket.productId && String(entry.ticket?.id) === ticket.productId &&
          entry.ticket.title === ticketName && !entry.ticket.deleted_at && entry.is_holding === true &&
          [ranges[0], entry.now_holding].every(h => h && !h.deleted_at && String(h.id) === options.evidence?.holdId &&
            h.start_on === options.evidence.start && h.end_on === options.evidence.end))) {
      throw new Error("holding_native_ticket_inactive", { cause: "verified_shared_ticket" });
    }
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
  const [proof] = candidates;
  if (proof.noCurrentOrFuture) {
    check(!options.evidence && options.requireBinding !== false, "holding_native_period_mismatch");
  } else if (!native.memberGrade || blueId) {
    const index = list.tickets.findIndex(ticket => ticket.userTicketId === proof.userTicketId);
    proof.gradeProductHash = await regularProductEvidence(list.tickets[index], source[index], proof, today, options, blueId);
    if (blueId) proof.blueGradeVerified = true;
  }
  return proof;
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
