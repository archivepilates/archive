import type { AlimtalkCandidateDoc, MemberProfileDoc } from "../types/models";
import { normalizeRecipientPhone } from "./testRecipients";

export const RESERVATION_DUPLICATE_CANCELLATION = "reservation_open_duplicate_recipients";

type ReservationProfile = MemberProfileDoc & {
  status?: string;
  externalActionEligible?: boolean;
  profileKind?: string;
  sourcePolicy?: string;
  canonicalMemberId?: string;
  mergedInto?: string;
  mergedMemberIds?: string[];
  memberMerge?: { canonicalMemberId?: string; mergedMemberIds?: string[]; strategy?: string };
};

export function isReservationOnlyProfile(profile: ReservationProfile | undefined): boolean {
  return profile?.externalActionEligible === false && profile.status === "reservation_only"
    && profile.profileKind === "reservation_only" && profile.sourcePolicy === "booking_history_reference_only";
}

export function verifiedReservationOpenProfileAliases(
  documents: { id: string; profile: ReservationProfile }[], candidates: AlimtalkCandidateDoc[],
): Map<string, string> {
  const profiles = new Map(documents.map(({ id, profile }) => [id, profile]));
  const eligible = new Set(candidates.map(row => row.memberId));
  const result = new Map<string, string>();
  for (const row of candidates) {
    const profile = profiles.get(row.memberId);
    if (profile?.memberId !== row.memberId) throw new Error("reservation_open_profile_identity_review");
    if (!profile.mergedInto && !profile.canonicalMemberId && profile.status !== "merged"
      && profile.externalActionEligible !== false) continue;
    const keeperId = profile.canonicalMemberId;
    const keeper = keeperId ? profiles.get(keeperId) : undefined;
    // An existing merge must be confirmed on both profiles. Shared names/phones alone
    // are not identity evidence, and an excluded alias can never be the only recipient.
    if (!keeperId || !profile.memberId.startsWith("excel_") || profile.mergedInto !== keeperId
      || profile.memberMerge?.canonicalMemberId !== keeperId || profile.memberMerge.strategy !== "phone_canonical"
      || profile.status !== "merged" || profile.externalActionEligible !== false
      || keeper?.memberId !== keeperId || keeper.studioId !== profile.studioId || keeper.name !== profile.name
      || keeper.canonicalMemberId || keeper.mergedInto || keeper.status === "merged" || keeper.externalActionEligible === false
      || !eligible.has(keeperId) || normalizeRecipientPhone(keeper.phone || "") !== normalizeRecipientPhone(profile.phone || "")
      || !(keeper.mergedMemberIds?.includes(row.memberId) || keeper.memberMerge?.mergedMemberIds?.includes(row.memberId))) {
      throw new Error("reservation_open_member_merge_review");
    }
    result.set(row.memberId, keeperId);
  }
  return result;
}

export function selectReservationOpenRecipients(
  rows: AlimtalkCandidateDoc[],
  studioId: string,
  sourceDate: string,
  verifiedMemberIds: ReadonlyMap<string, string> = new Map(),
): AlimtalkCandidateDoc[] {
  const byPhone = new Map<string, { memberId: string; fingerprint: string; candidate: AlimtalkCandidateDoc }>();
  const byMember = new Map<string, string>();
  let week = "";
  for (const row of rows) {
    const phone = normalizeRecipientPhone(row.memberPhone);
    const memberId = verifiedMemberIds.get(row.memberId) || row.memberId;
    const payload = row.payload || {};
    const start = payload.reservationStartDate;
    const end = payload.reservationEndDate;
    const dates = `${start}/${end}`;
    if (row.studioId !== studioId || row.sourceDate !== sourceDate || row.type !== "reservation_open"
      || !/^010\d{8}$/.test(phone) || !memberId || !row.candidateId || !row.memberName || !row.templateCode
      || !/^\d{4}-\d{2}-\d{2}$/.test(String(start)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(end))
      || !payload.reservationWeek || payload.reservationWeek !== payload.weekLabel || (week && week !== dates)) {
      throw new Error("reservation_open_recipient_scope_review");
    }
    week = dates;
    const fingerprint = JSON.stringify([
      row.memberName, row.templateCode, row.sourceActionKey || "",
      Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)),
    ]);
    const previous = byPhone.get(phone);
    if ((previous && previous.memberId !== memberId) || (byMember.has(memberId) && byMember.get(memberId) !== phone)) {
      throw new Error("reservation_open_member_phone_conflict");
    }
    if (previous && previous.fingerprint !== fingerprint) throw new Error("reservation_open_content_conflict");
    byMember.set(memberId, phone);
    if (!previous) byPhone.set(phone, { memberId, fingerprint, candidate: row });
    else if (previous.candidate.candidateId !== row.candidateId) {
      const canonicalId = `reservation_open_${memberId}_${start}`;
      if (row.candidateId === canonicalId) byPhone.set(phone, { memberId, fingerprint, candidate: row });
      else if (previous.candidate.candidateId !== canonicalId) throw new Error("reservation_open_canonical_candidate_review");
    }
  }
  return [...byPhone.values()].map(entry => entry.candidate);
}
