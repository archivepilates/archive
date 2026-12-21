import { sameVerifiedMember } from "./member-display-name.mjs";
import { captureStudioMateNativeApiClient, readExactStudioMateMember } from "./studiomate-native-contract-source.mjs";

// No name search. The native reader requires the list and detail IDs, names and full phones to agree.
export async function verifiedMemoMember(page, job, baseUrl, read = async phone => {
  const api = await captureStudioMateNativeApiClient(page);
  return readExactStudioMateMember(api, phone, {
    displayName: job.memberName, requireComplete: !job.studiomateMemberId,
    allowExplicitNotDeletedForGroupSurvey: job.source === "group_survey" &&
      !job.profileUpdate && !job.studiomateMemberId && /^excel_[A-Za-z0-9_-]+$/.test(job.memberId),
  });
}) {
  const reject = () => { throw Object.assign(new Error("memo_member_identity_unverified"), { nonRetryable: true }); };
  const phone = typeof job.memberPhone === "string" ? job.memberPhone.replace(/[ -]/g, "") : "";
  const expected = String(job.studiomateMemberId || "");
  if (job.studioId !== "5330" || new URL(baseUrl).origin !== "https://arcpilates.studiomate.kr" ||
      !/^010\d{8}$/.test(phone) || !job.memberName || (!expected && !/^excel_[A-Za-z0-9_-]+$/.test(job.memberId))) reject();
  const result = await read(phone);
  const member = result?.member;
  if (result?.status !== "verified" || result.reason !== "exact_phone_match" || result.matchCount !== 1 ||
      member?.inactive !== false || !/^[1-9]\d*$/.test(member.memberId) || member.phone !== phone) reject();
  if (!expected) {
    // An unresolved Excel row has no independent pointer. Never infer it from a suffix.
    if (member.name !== job.memberName || job.profileUpdate) reject();
  } else if ((/^\d+$/.test(job.memberId) && String(job.memberId) !== expected) ||
      !sameVerifiedMember({ memberId: expected, phone, name: job.memberName }, member, result.matchCount)) reject();
  return { memberId: member.memberId, name: member.name };
}
