// Comparison only, after identity resolution. Never derive a search key, recipient or stored name from this.
export function memberNameForComparison(value) {
  if (typeof value !== "string" || !value.trim() || /[\x00-\x1F\x7F]/.test(value)) return "";
  const name = value.trim();
  if (/^[0-9０-９]+$/u.test(name)) return "";
  // Limited to Korean personal names. Do not strip account names or digits inside a name.
  return /^([가-힣]{2,5}) *[0-9０-９]+$/u.exec(name)?.[1] ?? name;
}

export function sameMemberDisplayName(left, right) {
  const base = memberNameForComparison(left);
  return !!base && base === memberNameForComparison(right);
}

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
