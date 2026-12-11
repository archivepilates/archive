import assert from 'node:assert/strict';
import { signupV2Projection, assertSignupProfileV2Source } from './instructor-signup-profile-v2.mjs';
import { instructorProfessionalSummaryLines } from './instructor-signup-professional-summary.mjs';
import { freshInstructorRoundCorrection } from '../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonRoundCorrection.ts';

export function planInstructorSummaryBackfill({ source, originalJob, originalMemo, registration, signedProfile, completion, start, end, now, orderProof }) {
  const completed = Date.parse(completion?.providerCompletedAt);
  const age = now - Date.parse(completion?.observedAt);
  assert(Number.isFinite(completed) && completed >= start && completed <= end && end - start <= 32 * 86400_000
    && age >= 0 && age <= 30 * 60_000, 'BACKFILL_WINDOW_OR_PROOF_STALE');
  assert(source?.profileReadStatus === 'verified' && source.completionProof?.providerCompletedAt === completion.providerCompletedAt
    && registration?.evidence?.eformsignDocumentId === source.documentId, 'BACKFILL_COMPLETION_OR_REGISTRATION_UNVERIFIED');
  if (registration.externalOrderReviewRequired) {
    const correction = freshInstructorRoundCorrection(registration, now);
    const checkedAgo = now - Date.parse(orderProof?.checkedAt);
    assert(correction && checkedAgo >= 0 && checkedAgo <= 5 * 60_000 && orderProof.registrationId === correction.registrationId
      && orderProof.memberId === correction.memberId && orderProof.sourceFingerprint === correction.sourceFingerprint
      && orderProof.attendeeResolutionKey === correction.attendeeResolutionKey, 'BACKFILL_ORDER_REVIEW_NOT_RECONCILED');
  }
  assert(originalJob?.status === 'done' && originalJob.memoWriteState === 'verified' && !originalJob.claimToken
    && originalMemo?.memoId === originalJob.jobId && originalMemo.syncStatus === 'synced'
    && originalMemo.visibility === 'manager_only' && originalMemo.studioId === source.studioId
    && String(originalMemo.memberId) === String(originalJob.memberId) && originalMemo.content === originalJob.content, 'BACKFILL_ORIGINAL_MEMO_NOT_VERIFIED');
  assertSignupProfileV2Source(originalJob, { ...source, completionProof: completion }, registration);
  const projection = signupV2Projection({ job: source, profile: signedProfile, completion,
    memberId: originalJob.memberId, registrationId: source.registrationId, now: new Date(now) });
  assert(projection.profileUpdate.sourceHash === originalJob.profileUpdate.sourceHash, 'BACKFILL_SIGNED_FIELDS_CHANGED');
  const lines = instructorProfessionalSummaryLines(signedProfile);
  if (!lines.length) return null;
  const memoId = `instructor_member_summary_${source.documentId}`;
  const journalContent = [
    '[ARCHIVE PILATES 강사회원 가입서 보완]', `문서 ID: ${source.documentId}`,
  ].join('\n');
  return { memoId, originalMemoId: originalJob.jobId, journalContent,
    nativeContent: [journalContent, ...lines].join('\n'), completionContent: projection.content, lines };
}
