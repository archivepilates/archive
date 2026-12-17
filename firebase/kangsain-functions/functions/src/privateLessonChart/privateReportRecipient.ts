import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import type { AlimtalkCandidateDoc, MemberProfileDoc } from "../types/models";
import { normalizePhone } from "../alimtalk/dedupe";
import { automaticMemberExclusionReason, loadActiveStaffPhones } from "../alimtalk/recipientExclusion";
import { corroboratedOwners, matchesSoleStoredProfile, sameMemberDisplayName, storedPhoneVariants } from "../utils/memberDisplayName";

export const privateReportIdentityReview = "리포트 수신자 원본 또는 연락처 중복 확인 필요";

function resolvedAt(value: unknown): number {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(value)) return Date.parse(value);
  return (value as FirebaseFirestore.Timestamp | undefined)?.toMillis?.() ?? NaN;
}

type ReportProfile = MemberProfileDoc & {
  studiomateMemberId?: string; studiomateMemberIdResolvedAt?: unknown;
  canonicalMemberId?: string; mergedInto?: string; supersededByMemberId?: string;
  externalActionEligible?: boolean; mergedMemberIds?: string[]; status?: string;
  memberMerge?: { strategy?: string; role?: string; phone?: string; canonicalMemberId?: string; mergedMemberIds?: string[] };
};

async function verifiedLookup(tx: FirebaseFirestore.Transaction, profile: ReportProfile, native: string) {
  const time = resolvedAt(profile.studiomateMemberIdResolvedAt);
  if (profile.studiomateMemberId !== native || !Number.isSafeInteger(time) || time <= 0) return false;
  const proof = await tx.get(db.doc(`studiomateMemberIdLookupJobs/studiomate_member_id_lookup_${profile.memberId}`));
  const lookup = proof.data();
  return lookup?.status === "done" && lookup.studioId === profile.studioId && lookup.memberId === profile.memberId &&
    lookup.studiomateMemberId === native && lookup.memberName === profile.name && lookup.memberPhone === profile.phone &&
    resolvedAt(lookup.resolvedAt) === time;
}

// The recipient stays the native booking owner. Never promote an alias to a recipient.
async function verifiedMergedImport(tx: FirebaseFirestore.Transaction, id: string, alias: ReportProfile,
  keeper: ReportProfile, phone: string, staff: ReadonlySet<string>) {
  const source = alias.memberMerge;
  const target = keeper.memberMerge;
  if (!/^excel_[a-z0-9_]+$/.test(id) || alias.memberId !== id || alias.studioId !== keeper.studioId ||
      alias.status !== "merged" || alias.externalActionEligible !== false || alias.supersededByMemberId ||
      alias.canonicalMemberId !== keeper.memberId || alias.mergedInto !== keeper.memberId ||
      source?.strategy !== "phone_canonical" || source.role !== "merged" || source.canonicalMemberId !== keeper.memberId ||
      target?.strategy !== "phone_canonical" || target.role !== "keeper" ||
      !Array.isArray(keeper.mergedMemberIds) || !keeper.mergedMemberIds.includes(id) ||
      !Array.isArray(target.mergedMemberIds) || !target.mergedMemberIds.includes(id) ||
      source.phone !== phone || target.phone !== phone || normalizePhone(alias.phone || "") !== phone ||
      !sameMemberDisplayName(alias.name, keeper.name) || automaticMemberExclusionReason(alias, staff)) return false;
  return verifiedLookup(tx, alias, keeper.memberId);
}

export async function privateReportRecipientIssue(tx: FirebaseFirestore.Transaction, row: AlimtalkCandidateDoc) {
  const review = privateReportIdentityReview;
  const phone = normalizePhone(row.memberPhone);
  if (row.studioId !== "5330" || !/^010\d{8}$/.test(phone)) return review;
  const [matches, bySuffix, staff] = await Promise.all([
    tx.get(refs.memberProfiles().where("phone", "in", storedPhoneVariants(phone)).limit(11)),
    tx.get(refs.memberProfiles().where("phoneLast4", "==", phone.slice(-4)).select("phone")),
    loadActiveStaffPhones(row.studioId),
  ]);
  const owner = matches.docs.find(doc => doc.id === row.memberId);
  if (!owner || matches.docs.length > 10 || bySuffix.docs.some(doc =>
    normalizePhone(doc.data().phone || "") === phone && !matches.docs.some(match => match.id === doc.id))) return review;
  const profile = owner.data() as ReportProfile;
  if (profile.memberId !== row.memberId || profile.studioId !== row.studioId) return review;
  const excluded = automaticMemberExclusionReason(profile, staff);
  if (excluded) return excluded;
  const expected = { studioId: row.studioId, memberId: row.memberId, name: row.memberName, phone };
  if (!/^excel_[a-z0-9_]+$/.test(row.memberId)) {
    if (!matchesSoleStoredProfile([owner], expected)) return review;
    for (const doc of matches.docs) {
      if (doc.id !== owner.id && !await verifiedMergedImport(tx, doc.id, doc.data() as ReportProfile, profile, phone, staff))
        return review;
    }
    if (matches.docs.length > 1) {
      // Legacy cards can lack phoneLast4. Only subtract aliases proven in this transaction.
      const aliases = new Set(matches.docs.filter(doc => doc.id !== owner.id).map(doc => doc.id));
      const cohort = await tx.get(refs.memberProfiles().where("studioId", "==", row.studioId).select("phone"));
      if (!corroboratedOwners([owner], cohort.docs.filter(doc => !aliases.has(doc.id)), phone).length) return review;
    }
    return "";
  }

  // A linked import is usable only with the original lookup receipt and no competing native profile.
  const native = profile.studiomateMemberId;
  if (matches.docs.length !== 1 || typeof native !== "string" || !/^[1-9]\d{0,63}$/.test(native) ||
      profile.canonicalMemberId || !await verifiedLookup(tx, profile, native)) return review;
  const [direct, links] = await Promise.all([
    tx.get(refs.memberProfile(native)),
    tx.get(refs.memberProfiles().where("studiomateMemberId", "==", native).limit(2)),
  ]);
  if (direct.exists || links.docs.length !== 1 || links.docs[0].id !== row.memberId) return review;
  const linked = { ...profile, memberId: native };
  if (!matchesSoleStoredProfile([{ id: native, data: () => linked }], { ...expected, memberId: native })) return review;
  return automaticMemberExclusionReason(linked, staff);
}
