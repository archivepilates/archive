import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import type { AlimtalkCandidateDoc, MemberProfileDoc } from "../types/models";
import { hasLongAbsenceTransportEvidence, longAbsencePriorCandidateIds } from "./longAbsenceLifecycle";
import { normalizeRecipientPhone } from "./testRecipients";
import { longAbsenceCandidateSendabilityIssue } from "./longAbsenceSendGuard";

import { LONG_ABSENCE_APPROVAL_EVIDENCE, verifiedLongAbsenceApprovalEvidence } from "./longAbsenceApprovalEvidence";

export async function longAbsencePreApprovalIssue(candidate: AlimtalkCandidateDoc): Promise<string> {
  const issue = await longAbsenceApprovalIssue(candidate);
  if (issue || candidate.type !== "long_absence") return issue;
  const evidence = await db.collection(LONG_ABSENCE_APPROVAL_EVIDENCE).doc(candidate.candidateId).get();
  return verifiedLongAbsenceApprovalEvidence(candidate, evidence.data())
    ? "" : "장기 미출석 스튜디오메이트 정지 원본 미확인";
}

export async function longAbsenceApprovalIssue(candidate: AlimtalkCandidateDoc): Promise<string> {
  if (candidate.type !== "long_absence") return "";
  const ids = longAbsencePriorCandidateIds(candidate.memberId, candidate.sourceDate);
  if (!ids.length || candidate.candidateId !== `long_absence_${candidate.memberId}_${candidate.sourceDate}`)
    return "장기 미출석 승인 대상 식별 불가";
  const [profileDoc, ...rows] = await db.getAll(
    refs.memberProfile(candidate.memberId),
    ...[candidate.candidateId, ...ids].map(id => refs.alimtalkCandidate(id)),
  );
  const profile = profileDoc.data() as MemberProfileDoc | undefined;
  if (!profile || profile.memberId !== candidate.memberId || profile.studioId !== candidate.studioId)
    return "장기 미출석 회원 원천 없음 또는 일치하지 않음";
  const phone = normalizeRecipientPhone(candidate.memberPhone);
  if (!/^010\d{8}$/.test(phone) || phone !== normalizeRecipientPhone(profile.phone || ""))
    return "장기 미출석 연락처 원천 불일치";
  // Excel re-observes unchanged members without rewriting their syncedAt.
  // Preserve the independent live StudioMate check at actual transport.
  for (const doc of rows) {
    const row = doc.data();
    if (!row) continue;
    if (row.candidateId !== doc.id || row.memberId !== candidate.memberId || row.studioId !== candidate.studioId
      || row.type !== "long_absence") return "장기 미출석 이전 후보 식별 불일치";
    if (hasLongAbsenceTransportEvidence(row)) return "장기 미출석 최근 14일 발송 이력 확인 필요";
  }
  return longAbsenceCandidateSendabilityIssue(candidate);
}
