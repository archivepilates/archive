import { verify } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  archiveProjection,
  archiveHash,
  archiveMemoId,
} from "./archive-signup-projection.mjs";
import { deriveInstructorLessonRegistrationState } from "./instructor-lesson-registration-contract.mjs";
import {
  instructorCompletionNativeMemo,
  instructorProfessionalSummaryLines,
  INSTRUCTOR_SIGNUP_MEMO_FORMAT,
} from "./instructor-signup-professional-summary.mjs";

function ensure(condition) {
  if (!condition)
    throw Object.assign(new Error("archive_signup_source_mismatch"), {
      nonRetryable: true,
    });
}
const matches = (row, expected) =>
  row &&
  Object.entries(expected).every(([k, v]) => isDeepStrictEqual(row[k], v));
export function isArchiveJob(job, id) {
  return (
    job.source === "instructor_member_archive_sign" ||
    job.provider === "archive" ||
    id.startsWith("instructor_archive_completion_")
  );
}

// Check the signed, immutable source again on every save intent. No client-supplied
// profile, arbitrary memo text or legacy completion proof is trusted.
export async function readArchiveSignup(
  db,
  tx,
  job,
  current = job,
  refId = job.jobId,
) {
  const id = job.profileSourceJobId,
    key = job.registrationId;
  ensure(
    /^[a-f0-9]{64}$/.test(id) &&
      /^ilr_[a-f0-9]{24}$/.test(key) &&
      job.jobId === archiveMemoId(id) &&
      refId === job.jobId &&
      job.source === "instructor_member_archive_sign" &&
      job.profileUpdate?.version === 2 &&
      /^[1-9]\d*$/.test(job.memberId),
  );
  const get = async (path) => (await tx.get(db.doc(path))).data();
  const [r, f, d, bundle, route, legacy, consent, memo] = await Promise.all(
    [
      "instructorLessonRegistrations/" + key,
      "archiveSignFollowups/" + id,
      "archiveSignDocs/" + id,
      "archiveSignFinal/" + id,
      "archiveSignRoutes/" + key,
      "eformsignInstructorMemberJobs/" + key,
      "instructorMemberConsents/consent_5330_" + job.memberId,
      "memberMemos/" + job.jobId,
    ].map(get),
  );
  if (
    r &&
    (r.cancellation ||
      r.cancellationJobId ||
      r.refund ||
      r.refunded ||
      /cancel|refund|reject/.test(r.status))
  )
    throw Object.assign(new Error("archive_signup_cancelled"), {
      nonRetryable: true,
    });
  ensure(
    f?.id === id &&
      f.provider === "archive" &&
      ["queued", "retry"].includes(f.status) &&
      f.profileMemoJobId === job.jobId &&
      f.studioId === "5330" &&
      f.registrationId === key &&
      f.memberId === job.memberId &&
      f.kind === "instructor_profile" &&
      d?.status === "done" &&
      d.kind === "instructor" &&
      d.id === id &&
      d.key === key &&
      d.studio === "5330" &&
      d.messageId &&
      bundle?.manifest &&
      f.manifestHash === archiveHash(bundle.manifest) &&
      f.sourceHash === d.sourceHash &&
      route?.id === id &&
      route.status === "sent" &&
      route.route === "sign" &&
      route.messageId === d.messageId &&
      route.sourceHash === d.sourceHash &&
      legacy?.status === "archive_reserved" &&
      legacy.archiveSign === id &&
      !legacy.documentId &&
      !legacy.sentAt &&
      legacy.registrationId === key &&
      legacy.studiomateMemberId === job.memberId,
  );
  let projected, record;
  try {
    ensure(
      !process.env.ARCHIVE_SIGN_SPKI_SHA256 ||
        archiveHash(f.publicKey) === process.env.ARCHIVE_SIGN_SPKI_SHA256,
    );
    ensure(
      verify(
        null,
        Buffer.from(bundle.manifest),
        f.publicKey,
        Buffer.from(bundle.signature, "base64"),
      ),
    );
    projected = archiveProjection(bundle.manifest);
    record = JSON.parse(bundle.manifest);
  } catch {
    ensure(false);
  }
  const { source: s, answers: a } = record;
  ensure(
    matches(job, projected.job) &&
      matches(current, projected.job) &&
      matches(consent, projected.consent) &&
      !consent.revoked &&
      !consent.revokedAt &&
      matches(memo, projected.memo) &&
      s.key === key &&
      s.id === id &&
      record.at === f.at &&
      d.source === JSON.stringify(s) &&
      d.order === s.order &&
      d.sourceHash === record.sourceHash &&
      /^\d{15}$/.test(s.order) &&
      route.candidateId === s.confirmationCandidate &&
      r?.registrationId === key &&
      r.studioId === s.studio &&
      r.mode === "new_member" &&
      ["memo_pending", "action_required"].includes(r.status) &&
      !r.externalOrderReviewRequired &&
      r.archiveSign?.id === id &&
      r.archiveSign.status === "done" &&
      r.evidence?.archiveSignDocumentId === id &&
      r.memberName === s.name &&
      r.memberPhone === s.phone &&
      r.lessonDate === s.date &&
      r.ticketPrice === s.amount &&
      r.evidence.ticketId === s.ticketId &&
      r.evidence.studiomateMemberId === s.memberId &&
      (!r.studiomateMemberId || r.studiomateMemberId === s.memberId) &&
      !r.evidence.eformsignDocumentId &&
      r.evidence.confirmationSolapiMessageId === d.messageId &&
      r.evidence.confirmationCandidateId === s.confirmationCandidate &&
      r.externalOrder?.orderNo === s.order &&
      r.externalOrder.paidAmount === s.amount &&
      r.source?.sourceId === s.order &&
      r.source.itemNo === s.itemNo &&
      r.source.siteCode === s.siteCode &&
      ["member", "ticket", "confirmation", "eformsign"].every(
        (step) => r.steps?.[step]?.status === "verified",
      ) &&
      ["queued", "retry"].includes(r.steps.memo?.status),
  );
  const ledger = await get("imwebInstructorLessonOrders/imweb_" + s.order);
  ensure(
    ledger?.status === "queued" &&
      !ledger.attendeeResolution &&
      !ledger.registrationIds?.length &&
      ledger.registrationId === key &&
      ledger.orderNo === s.order &&
      ledger.itemNo === s.itemNo &&
      ledger.paymentAmount === s.amount &&
      ledger.fingerprint === s.fingerprint,
  );
  const profile = {
    version: 2,
    career: a.experience || "",
    affiliation: a.affiliation || "",
  };
  const content = instructorCompletionNativeMemo(
    job.content,
    profile,
    instructorProfessionalSummaryLines(profile).length
      ? INSTRUCTOR_SIGNUP_MEMO_FORMAT
      : undefined,
  );
  return { registration: r, content };
}

// Only settle the exact leased task. Commit memo readback, followup and CORE
// registration together. A changed/cancelled registration must remain untouched.
export async function settleArchiveSignup(
  db,
  tx,
  ref,
  job,
  current,
  patch,
  now,
) {
  ensure(
    job.claimToken &&
      current?.claimToken === job.claimToken &&
      current.status === "processing",
  );
  let registration;
  try {
    ({ registration } = await readArchiveSignup(db, tx, job, current, ref.id));
  } catch (error) {
    if (!error.nonRetryable) throw error;
    tx.update(ref, {
      ...patch,
      status:
        error.message === "archive_signup_cancelled" ? "cancelled" : "failed",
      lastError: "가입서 원본 또는 취소 여부 확인 필요",
    });
    return false;
  }
  const done = patch.status === "done";
  const review =
    patch.status === "failed" || (done && patch.profileSyncStatus !== "synced");
  const status = review ? "review_required" : done ? "verified" : "retry";
  const detail = review
    ? "가입서 후속 처리 확인 필요 · 기존 값 보존"
    : done
      ? "가입서 완료 메모·회원정보 확인"
      : "가입서 후속 처리 재시도 대기";
  const steps = {
    ...registration.steps,
    memo: { status, label: "가입서 정보 반영", detail, updatedAt: now },
  };
  const state = deriveInstructorLessonRegistrationState({
    ...registration,
    steps,
  });
  tx.update(ref, patch);
  tx.update(db.doc("memberMemos/" + job.jobId), {
    syncStatus: done ? "synced" : patch.status,
    syncError: patch.lastError,
    updatedAt: now,
    ...(done
      ? {
          syncedAt: now,
          profileSyncStatus: patch.profileSyncStatus,
          profileStatus: patch.profileStatus,
        }
      : {}),
  });
  tx.update(db.doc("archiveSignFollowups/" + job.profileSourceJobId), {
    status: status === "verified" ? "done" : status,
    updatedAt: now,
  });
  tx.update(db.doc("instructorLessonRegistrations/" + job.registrationId), {
    ...state,
    steps,
    updatedAt: now,
    ...(state.status === "completed" ? { completedAt: now } : {}),
    profileEnrichment: {
      status: done ? patch.profileSyncStatus : patch.status,
      fields: patch.profileStatus || current.profileStatus || {},
      updatedAt: now,
    },
  });
  return true;
}
