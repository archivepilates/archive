// Comparison only, after identity resolution. Never derive a search key, recipient or stored name from this.
export function memberNameForComparison(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || /[\x00-\x1F\x7F]/.test(value)) return "";
  const name = value.trim();
  if (/^[0-9０-９]+$/u.test(name)) return "";
  // Limited to Korean personal names. Do not strip account names or digits inside a name.
  return /^([가-힣]{2,5}) *[0-9０-９]+$/u.exec(name)?.[1] ?? name;
}

export function sameMemberDisplayName(left: unknown, right: unknown): boolean {
  if (typeof left !== "string" || typeof right !== "string" || left !== left.trim() || right !== right.trim()) return false;
  const base = memberNameForComparison(left);
  return !!base && base === memberNameForComparison(right);
}

type MemberIdentity = { memberId: unknown; phone: unknown; name: unknown };

// Both inputs must come from the same studio. Never filter a phone search by name before counting it.
export function sameVerifiedMember(
  expected: MemberIdentity, current: MemberIdentity, fullPhoneMatches: number,
): boolean {
  return fullPhoneMatches === 1 &&
    typeof expected.memberId === "string" && /^[1-9]\d{0,63}$/.test(expected.memberId) &&
    current.memberId === expected.memberId &&
    typeof expected.phone === "string" && /^01(?:0\d{8}|[16789]\d{7,8})$/.test(expected.phone) &&
    current.phone === expected.phone &&
    sameMemberDisplayName(expected.name, current.name);
}

type ProfileDocument = { id: string; data(): Record<string, any> | undefined };

export function storedPhoneVariants(phone: string): string[] {
  return [phone, phone.replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3"), "+82" + phone.slice(1), "82" + phone.slice(1)];
}

// Cross-check the normalized last-four index maintained by both native and Excel imports.
// Last four alone are never proof. An incomplete index or truncated cohort blocks a new alias.
export function corroboratedOwners(
  exact: readonly ProfileDocument[], cohort: readonly ProfileDocument[], phone: string,
): readonly ProfileDocument[] {
  if (exact.length !== 1 || cohort.length >= 21 || !/^010\d{8}$/.test(phone)) return [];
  const owners = cohort.filter(doc => {
    const raw = doc.data()?.phone;
    if (typeof raw !== "string") return true;
    const normalized = raw.replace(/[()\s.-]/g, "").replace(/^\+?82/, "0");
    return !/^01\d{8,9}$/.test(normalized) || normalized === phone;
  });
  const current = owners[0]?.data();
  return owners.length === 1 && owners[0].id === exact[0].id && current?.phoneLast4 === phone.slice(-4)
    && current.phone === exact[0].data()?.phone && current.name === exact[0].data()?.name ? owners : [];
}

// Read-only or preflight comparison. Count the complete phone query, not just matching names.
export function matchesSoleStoredProfile(
  docs: readonly ProfileDocument[], expected: MemberIdentity & { studioId: string },
): boolean {
  if (docs.length !== 1 || docs[0].id !== expected.memberId || expected.studioId !== "5330") return false;
  const profile = docs[0].data();
  if (!profile || profile.studioId !== expected.studioId || profile.memberId !== docs[0].id ||
      profile.status === "merged" || profile.mergedInto || profile.supersededByMemberId ||
      profile.externalActionEligible === false || (profile.canonicalMemberId && profile.canonicalMemberId !== docs[0].id) ||
      (profile.studiomateMemberId != null && String(profile.studiomateMemberId) !== docs[0].id)) return false;
  return sameVerifiedMember(expected, {
    memberId: profile.memberId, name: profile.name, phone: typeof profile.phone === "string" &&
      typeof expected.phone === "string" && storedPhoneVariants(expected.phone).includes(profile.phone) ? expected.phone : "",
  }, docs.length);
}
