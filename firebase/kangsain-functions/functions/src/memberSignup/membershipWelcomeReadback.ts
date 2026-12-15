import { normalizeMembershipPhone, isExcludedMembershipContractProductTitle } from "./membershipContractPolicy";
import { sameVerifiedMember } from "../utils/memberDisplayName";

type Data = Record<string, any>;

// Called only after membershipWelcomeReadbackIssue validates fresh ticket, payment and signature evidence.
export function matchesCurrentWelcomeProfile(profile: Data | undefined, source: Data): boolean {
  const completed = source.completion, binding = source.binding, read = source.nativeReadback?.member;
  const phone = normalizeMembershipPhone(completed?.memberPhone);
  if (!profile || !phone || profile.studioId !== source.studioId || normalizeMembershipPhone(profile.phone) !== phone)
    return false;
  if (profile.name === source.memberName) return true;
  return source.bindingVerified === true && source.studioId === "5330" && binding?.studioId === source.studioId &&
    binding.verified === true && /^[a-f0-9]{64}$/.test(source.contractId) &&
    binding.contractId === source.contractId && completed.contractId === source.contractId &&
    binding.productId === completed.productId &&
    binding.memberId === completed.memberId && binding.userTicketId === completed.userTicketId &&
    /^[1-9]\d*$/.test(binding.userTicketId) && normalizeMembershipPhone(binding.memberPhone) === phone &&
    read?.verified === true && read.memberId === completed.memberId && normalizeMembershipPhone(read.phone) === phone &&
    profile.status !== "merged" && !profile.mergedInto && profile.externalActionEligible !== false &&
    (!profile.canonicalMemberId || profile.canonicalMemberId === profile.memberId) &&
    (profile.studiomateMemberId == null || String(profile.studiomateMemberId) === completed.memberId) &&
    sameVerifiedMember({ memberId: completed.memberId, name: source.memberName, phone },
      { memberId: profile.memberId, name: profile.name, phone: normalizeMembershipPhone(profile.phone) }, read.phoneMatchCount);
}
// The native StudioMate refresh request is handled by the Mac mini and the
// Alimtalk queue runs every 10 minutes. Keep one cadence plus a small margin.
const MAX_AGE_MS = 12 * 60_000;
const record = (value: any): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
const utcMillis = (value: any) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return NaN;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value ? millis : NaN;
};

/** A signed contract's copied fields are not current ticket/refund evidence; settlement is not an eligibility gate. */
export function membershipWelcomeReadbackIssue(source: Data, now: Date, candidate?: Data) {
  if (!record(source) || !(now instanceof Date) || !Number.isFinite(now.getTime()))
    return "native_readback_clock_unverified";
  const completion = source.completion;
  const readback = source.nativeReadback;
  if (!record(completion) || !record(readback)) return "current_native_readback_required";
  if (isExcludedMembershipContractProductTitle(readback.ticket?.title)) return "one_off_product_excluded";
  const completionAt = utcMillis(completion.checkedAt);
  const created = candidate?.createdAt;
  let candidateAt = completionAt;
  if (candidate) {
    try {
      candidateAt =
        typeof created?.toMillis === "function"
          ? created.toMillis()
          : Number.isSafeInteger(created?.seconds) &&
              Number.isInteger(created?.nanoseconds) &&
              created.nanoseconds >= 0 &&
              created.nanoseconds < 1e9
            ? created.seconds * 1000 + created.nanoseconds / 1e6
            : NaN;
    } catch {
      return "native_readback_clock_unverified";
    }
  }
  if (!Number.isFinite(completionAt) || !Number.isFinite(candidateAt)) return "native_readback_clock_unverified";
  const sources = ["studiomate_native_member", "studiomate_native_ticket", "studiomate_native_payment"];
  const reads = [readback.member, readback.ticket, readback.payment];
  for (const [index, read] of reads.entries()) {
    if (
      !record(read) ||
      read.source !== sources[index] ||
      read.verified !== true ||
      read.complete !== true ||
      read.studioId !== source.studioId ||
      read.memberId !== completion.memberId ||
      (index > 0 && (read.userTicketId !== completion.userTicketId || read.productId !== completion.productId))
    ) {
      return "current_native_readback_identity_mismatch";
    }
    const at = utcMillis(read.checkedAt);
    if (
      !Number.isFinite(at) ||
      at > now.getTime() ||
      now.getTime() - at > MAX_AGE_MS ||
      at < completionAt ||
      at < candidateAt
    )
      return "fresh_native_readback_required";
  }
  const providerSignature = readback.providerSignature;
  if (
    !record(providerSignature) ||
    providerSignature.source !== "studiomate_native_contract" ||
    providerSignature.verified !== true ||
    providerSignature.complete !== true ||
    providerSignature.studioId !== source.studioId ||
    providerSignature.memberId !== completion.memberId ||
    providerSignature.userTicketId !== completion.userTicketId ||
    providerSignature.productId !== completion.productId ||
    providerSignature.contractId !== source.contractId ||
    providerSignature.contractId !== completion.contractId
  )
    return "current_native_readback_identity_mismatch";
  const providerCheckedAt = utcMillis(providerSignature.checkedAt);
  if (
    !Number.isFinite(providerCheckedAt) ||
    providerCheckedAt > now.getTime() ||
    now.getTime() - providerCheckedAt > MAX_AGE_MS ||
    providerCheckedAt < completionAt ||
    providerCheckedAt < candidateAt
  )
    return "fresh_native_readback_required";
  const providerSignedAt = utcMillis(providerSignature.signedAt);
  const completionSignedAt = utcMillis(completion.signedAt);
  if (
    !Number.isFinite(providerSignedAt) ||
    !Number.isFinite(completionSignedAt) ||
    providerSignature.signedAt !== completion.signedAt ||
    providerSignedAt > providerCheckedAt
  )
    return "current_native_signature_mismatch";
  const [member, ticket] = reads;
  if (
    member.phoneMatchCount !== 1 ||
    !normalizeMembershipPhone(completion.memberPhone) ||
    normalizeMembershipPhone(member.phone) !== normalizeMembershipPhone(completion.memberPhone) ||
    member.classification !== "member" ||
    member.currentRecipientEligible !== true
  )
    return "current_native_member_ineligible";
  if (
    ticket.classification !== "regular" ||
    ticket.refunded !== false ||
    ticket.cancelled !== false ||
    !["active", "scheduled"].includes(ticket.status)
  )
    return "current_native_ticket_ineligible";
  return "";
}
