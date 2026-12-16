import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import type { AlimtalkCandidateDoc, MemberProfileDoc } from "../types/models";
import { normalizePhone } from "../alimtalk/dedupe";
import { automaticMemberExclusionReason, loadActiveStaffPhones } from "../alimtalk/recipientExclusion";
import { matchesSoleStoredProfile, storedPhoneVariants } from "../utils/memberDisplayName";

const review = "리포트 수신자 원본 또는 연락처 중복 확인 필요";

function resolvedAt(value: unknown): number {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(value)) return Date.parse(value);
  return (value as FirebaseFirestore.Timestamp | undefined)?.toMillis?.() ?? NaN;
}

export async function privateReportRecipientIssue(tx: FirebaseFirestore.Transaction, row: AlimtalkCandidateDoc) {
  const phone = normalizePhone(row.memberPhone);
  if (row.studioId !== "5330" || !/^010\d{8}$/.test(phone)) return review;
  const [matches, bySuffix, staff] = await Promise.all([
    tx.get(refs.memberProfiles().where("phone", "in", storedPhoneVariants(phone)).limit(2)),
    tx.get(refs.memberProfiles().where("phoneLast4", "==", phone.slice(-4)).select("phone")),
    loadActiveStaffPhones(row.studioId),
  ]);
  if (matches.docs.length !== 1 || matches.docs[0].id !== row.memberId ||
      bySuffix.docs.some(doc => doc.id !== row.memberId && normalizePhone(doc.data().phone || "") === phone)) return review;
  const profile = matches.docs[0].data() as MemberProfileDoc & {
    studiomateMemberId?: string; studiomateMemberIdResolvedAt?: unknown; canonicalMemberId?: string;
  };
  if (profile.memberId !== row.memberId) return review;
  const excluded = automaticMemberExclusionReason(profile, staff);
  if (excluded) return excluded;
  const expected = { studioId: row.studioId, memberId: row.memberId, name: row.memberName, phone };
  if (!/^excel_[a-z0-9_]+$/.test(row.memberId)) return matchesSoleStoredProfile(matches.docs, expected) ? "" : review;

  // A linked import is usable only with the original lookup receipt and no competing native profile.
  const native = profile.studiomateMemberId;
  const time = resolvedAt(profile.studiomateMemberIdResolvedAt);
  if (typeof native !== "string" || !/^[1-9]\d{0,63}$/.test(native) || profile.canonicalMemberId ||
      !Number.isSafeInteger(time) || time <= 0) return review;
  const [direct, links, proof] = await Promise.all([
    tx.get(refs.memberProfile(native)),
    tx.get(refs.memberProfiles().where("studiomateMemberId", "==", native).limit(2)),
    tx.get(db.doc(`studiomateMemberIdLookupJobs/studiomate_member_id_lookup_${row.memberId}`)),
  ]);
  const lookup = proof.data();
  if (direct.exists || links.docs.length !== 1 || links.docs[0].id !== row.memberId ||
      lookup?.status !== "done" || lookup.studioId !== row.studioId || lookup.memberId !== row.memberId ||
      lookup.studiomateMemberId !== native || lookup.memberName !== profile.name || lookup.memberPhone !== profile.phone ||
      resolvedAt(lookup.resolvedAt) !== time) return review;
  const linked = { ...profile, memberId: native };
  if (!matchesSoleStoredProfile([{ id: native, data: () => linked }], { ...expected, memberId: native })) return review;
  return automaticMemberExclusionReason(linked, staff);
}
