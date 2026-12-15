// The Mac worker and deployed Functions execute the same comparison policy.
import { sameMemberDisplayName } from "../../firebase/kangsain-functions/functions/src/utils/memberDisplayName.ts";
export { memberNameForComparison, sameMemberDisplayName, sameVerifiedMember } from "../../firebase/kangsain-functions/functions/src/utils/memberDisplayName.ts";

// A contract audit can compare aliases, but cannot amend its signer, recipient or payment record.
export function matchesWelcomeAuditProfile(profile, record) {
  const source = record?.completion;
  const binding = record?.binding;
  const digits = value => String(value ?? "").replace(/\D/g, "");
  if (!profile || record?.studioId !== "5330" || profile.studioId !== record.studioId ||
      !/^01[016789]\d{7,8}$/.test(digits(source?.memberPhone)) ||
      digits(profile.phone) !== digits(source.memberPhone)) return false;
  if (profile.name === record.memberName && profile.name) return true;
  return record.bindingVerified === true && binding?.studioId === record.studioId && source.studioId === record.studioId &&
    /^[a-f0-9]{64}$/.test(record.contractId) && binding.contractId === record.contractId && source.contractId === record.contractId &&
    /^[1-9]\d*$/.test(source.memberId) && profile.memberId === source.memberId &&
    binding.memberId === profile.memberId && digits(binding.memberPhone) === digits(profile.phone) &&
    /^[1-9]\d*$/.test(binding.userTicketId) && binding.userTicketId === source.userTicketId &&
    profile.status !== "merged" && profile.externalActionEligible !== false && !profile.mergedInto &&
    (!profile.canonicalMemberId || profile.canonicalMemberId === profile.memberId) &&
    sameMemberDisplayName(profile.name, record.memberName);
}
