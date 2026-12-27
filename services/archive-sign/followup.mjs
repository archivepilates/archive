import {
  archiveConsentId,
  archiveMemoId,
  archiveProjection,
} from "../../scripts/lib/archive-signup-projection.mjs";
import { check, hash } from "./pilot.mjs";

// The signing transaction reads all potential conflicts before saving the PDF.
export async function prepareFollowup(tx, s, r, j, d) {
  check(
    r.registrationId === s.key &&
      r.studioId === s.studio &&
      (!r.studiomateMemberId || r.studiomateMemberId === s.memberId) &&
      r.steps.confirmation?.status === "verified" &&
      j.registrationId === s.key &&
      j.studioId === s.studio &&
      j.studiomateMemberId === s.memberId &&
      j.memberName === s.name &&
      j.memberPhone === s.phone &&
      j.lessonDate === s.date,
  );
  const memoId = archiveMemoId(s.id);
  const refs = {
    consent: "instructorMemberConsents/" + archiveConsentId(s),
    memo: "memberMemos/" + memoId,
    job: "studiomateMemoWriteJobs/" + memoId,
  };
  const [route, ...existing] = await Promise.all(
    ["archiveSignRoutes/" + s.key, ...Object.values(refs)].map((path) =>
      tx.get(path),
    ),
  );
  check(
    route?.id === s.id &&
      route.route === "sign" &&
      route.status === "sent" &&
      route.sourceHash === d.sourceHash &&
      route.messageId === d.messageId &&
      route.candidateId === s.confirmationCandidate,
  );
  const conflict = existing.some(Boolean);
  return (bundle, publicKey, at) => {
    const { job, memo, consent } = archiveProjection(bundle.manifest);
    const now = new Date(at);
    const times = { createdAt: now, updatedAt: now };
    const detail = conflict
      ? "기존 동의 또는 메모와 충돌 · 원본 확인 필요"
      : "StudioMate 가입서 완료 메모·회원정보 반영 대기";
    const status = conflict ? "review_required" : "queued";
    if (!conflict) {
      tx.create(refs.consent, {
        ...consent,
        ...times,
        registrationIds: [s.key],
      });
      tx.create(refs.memo, {
        ...memo,
        ...times,
        lectureId: "",
        bookingId: "",
        staffId: "",
        staffName: "",
        syncStatus: "pending",
        createdByUid: "system:instructor_lesson_registration",
      });
      tx.create(refs.job, {
        ...job,
        ...times,
        status: "pending",
        attempts: 0,
        maxAttempts: 3,
        lastError: null,
      });
    }
    tx.create("archiveSignFollowups/" + s.id, {
      id: s.id,
      registrationId: s.key,
      studioId: s.studio,
      memberId: s.memberId,
      sourceHash: d.sourceHash,
      at,
      status,
      kind: "instructor_profile",
      provider: "archive",
      manifestHash: hash(bundle.manifest),
      publicKey: publicKey.export({ type: "spki", format: "pem" }),
      ...(conflict
        ? { reason: "existing_consent_or_memo" }
        : { profileMemoJobId: memoId }),
    });
    tx.update("instructorLessonRegistrations/" + s.key, {
      steps: {
        ...r.steps,
        eformsign: {
          status: "verified",
          label: "강사회원 가입서",
          detail: "자체 전자서명 완료",
        },
        memo: { status, label: "가입서 정보 반영", detail },
      },
      evidence: { ...r.evidence, archiveSignDocumentId: s.id },
      status: conflict ? "action_required" : "memo_pending",
      nextAction: detail,
      updatedAt: now,
    });
  };
}
