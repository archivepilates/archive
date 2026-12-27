import { createHash } from "node:crypto";
import assert from "node:assert/strict";

export const archiveHash = (value) =>
  createHash("sha256").update(value).digest("hex");
export const archiveMemoId = (id) => "instructor_archive_completion_" + id;
export const archiveConsentId = (s) => "consent_" + s.studio + "_" + s.memberId;

// Only the approved combined instructor route may project a signed application.
export function archiveProjection(manifest) {
  const record = JSON.parse(manifest);
  const { id, source: s, answers: a, at } = record;
  assert(
    s.id === id &&
      archiveHash(s.order) === id &&
      record.sourceHash === archiveHash(JSON.stringify(s)) &&
      s.studio === "5330" &&
      /^[1-9]\d*$/.test(s.memberId) &&
      /^010\d{8}$/.test(s.phone) &&
      s.confirmationCandidate &&
      s.template.kind === "instructor" &&
      /^31-inline-[1-9]\d*$/.test(s.template.version) &&
      record.consent === true &&
      record.privacy === true &&
      record.accessMethod === "dedicated_link" &&
      a.signer === s.name &&
      ["web", "media", "personal"].every((key) => a[key] === "동의") &&
      /^\d{4}-\d{2}-\d{2}$/.test(a.birth) &&
      typeof (a.address ?? "") === "string" &&
      record.ink.length > 0 &&
      record.inkHash ===
        archiveHash(JSON.stringify([record.ink, ...record.otherInk])),
  );
  const completedAt = new Date(at).toISOString();
  const kst = new Date(at + 32400000)
    .toISOString()
    .replace("T", " ")
    .slice(0, -1);
  const identity = {
    studioId: s.studio,
    memberId: s.memberId,
    memberName: s.name,
  };
  const binding = {
    ...identity,
    registrationId: s.key,
    memberPhone: s.phone,
    provider: "archive",
    documentId: id,
  };
  const content = [
    "[ARCHIVE PILATES 강사회원 가입서 완료]",
    "완료 시각: " + kst + " KST",
    "아카이브 전자서명 문서 ID: " + id,
  ].join("\n");
  const memoId = archiveMemoId(id);
  return {
    consent: {
      ...binding,
      consentId: archiveConsentId(s),
      lessonDate: s.date,
      documentName: s.template.title,
      templateVersion: s.template.version,
      completedAt,
      status: "completed",
      consentScope: "instructor_lesson_recording_content_and_lesson_promotion",
    },
    memo: {
      ...identity,
      memoId,
      content,
      visibility: "manager_only",
      memoType: "member_note",
      lectureDate: s.date,
    },
    job: {
      ...binding,
      jobId: memoId,
      source: "instructor_member_archive_sign",
      studiomateMemberId: s.memberId,
      profileSourceJobId: id,
      lectureDate: s.date,
      content,
      writeMode: "playwright",
      profileUpdate: {
        version: 2,
        documentId: id,
        sourceHash: archiveHash(manifest),
        birthDateRaw: a.birth,
        addressRaw: a.address || "",
      },
    },
  };
}
