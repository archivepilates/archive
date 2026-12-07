import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { db } from "../firebase/kangsain-functions/functions/src/config/firebase";
import { refs } from "../firebase/kangsain-functions/functions/src/firestore/refs";
import {
  readReservationOpenCohort, requireApprovalForLargeAlimtalkBatch, sameReservationOpenTargets,
} from "../firebase/kangsain-functions/functions/src/alimtalk/approvalGate";
import { approvalRef } from "../firebase/kangsain-functions/functions/src/alimtalk/approvalStore";
import { alimtalkApprovalSnapshotKey } from "../firebase/kangsain-functions/functions/src/alimtalk/approvalPolicy";
import { inspectReservationOpenSendabilityIssue } from "../firebase/kangsain-functions/functions/src/alimtalk/eligibility";
import { loadActiveStaffPhones } from "../firebase/kangsain-functions/functions/src/alimtalk/recipientExclusion";
import { reservationOpenRecipientsFromProfiles } from "../firebase/kangsain-functions/functions/src/alimtalk/rebuildAlimtalkCandidates";
import { RESERVATION_DUPLICATE_CANCELLATION } from "../firebase/kangsain-functions/functions/src/alimtalk/reservationOpenRecipients";
import { ALIMTALK_TEMPLATES, RESERVATION_OPEN_ALIMTALK_TEMPLATE } from "../firebase/kangsain-functions/functions/src/alimtalk/templates";
import { makeLessonVideoSolapiRequest } from "./lib/lesson-video-notice-solapi.mjs";

const { Timestamp } = createRequire(new URL("../firebase/kangsain-functions/functions/package.json", import.meta.url))("firebase-admin/firestore");
const studioId = "5330", today = "2026-12-07", oldApprovalId = `${studioId}_${today}_reservation_open`;
const project = "archive-pilates", account = "archive-codex-operator@archive-pilates.iam.gserviceaccount.com";
const opening = Date.parse(`${today}T13:00:00+09:00`);
const expectedCount = 125;
let stage = "arguments";

async function readApprovedTemplate() {
  const expected = RESERVATION_OPEN_ALIMTALK_TEMPLATE;
  const reply = await makeLessonVideoSolapiRequest()(`/kakao/v2/templates/${encodeURIComponent(expected.templateId)}`,
    "GET", undefined, { retryRead: false });
  const normalize = (s: unknown) => String(s || "").replace(/\r\n/g, "\n").replace(/[ \t]+(?=\n)/g, "").trim();
  assert(reply.templateId === expected.templateId && normalize(reply.content) === normalize(expected.content));
  const keys = ["status", "channelId", "messageType", "emphasizeType", "imageId"] as const;
  assert(keys.every(key => reply[key] === expected[key]));
  assert(Array.isArray(reply.buttons) && reply.buttons.length === expected.buttons.length);
  for (const [index, button] of expected.buttons.entries()) {
    for (const key of ["buttonType", "buttonName", "linkMo", "linkPc", "targetOut"] as const)
      assert.equal(reply.buttons[index][key], button[key]);
  }
  return { templateCode: expected.templateId, status: expected.status, channelId: expected.channelId,
    messageType: expected.messageType, emphasizeType: expected.emphasizeType, imageId: expected.imageId,
    content: expected.content, buttonUrls: expected.buttons.flatMap(button => [button.linkMo, button.linkPc]),
    name: expected.name, label: expected.name, source: "solapi" as const, lastError: null };
}

async function run() {
  assert(["--dry-run", "--apply"].includes(process.argv[2]) && process.argv.length === 3);
  const apply = process.argv[2] === "--apply";
  assert.equal(process.env.GCLOUD_PROJECT, project);
  assert(!process.env.FIRESTORE_EMULATOR_HOST && Date.now() < opening && Date.now() >= opening - 30 * 60_000);
  stage = "current_candidates";
  const rows = await db.runTransaction(async tx => {
    const old = (await tx.get(approvalRef(oldApprovalId))).data();
    assert(old?.status === "cancelled" && old.cancellationReason === RESERVATION_DUPLICATE_CANCELLATION
      && old.tokenHash === "" && !old.approvedAt && !old.deltaApprovalIds?.length && old.candidateCount === 145);
    const rows = await readReservationOpenCohort(tx, studioId, today);
    if (apply && rows.length !== expectedCount) {
      console.log(JSON.stringify({ expectedCount, candidateCount: rows.length, sameWeekSendCountVerified: false }));
      throw new Error("reservation_open_replacement_count_mismatch");
    }
    assert(rows.every(row => row.payload.reservationStartDate === "2026-12-14"
      && row.payload.reservationEndDate === "2026-12-20" && row.status === "candidate" && row.attempts === 0));
    const source = await tx.get(refs.alimtalkCandidates().where("studioId", "==", studioId)
      .where("type", "==", "reservation_open").where("payload.reservationStartDate", "==", "2026-12-14").limit(501));
    assert(source.size === 145 && source.docs.every(doc => old.candidateIds.includes(doc.id)
      && doc.get("sourceDate") === today && doc.get("status") === "candidate" && !doc.get("approvalGateId")));
    const sends = await tx.getAll(...old.candidateIds.map((id: string) => refs.alimtalkSend(id)));
    assert(!sends.some(doc => doc.exists));
    const recent = await tx.get(refs.alimtalkSends().where("createdAt", ">=", Timestamp.fromMillis(opening - 13 * 60 * 60_000))
      .limit(1000).select("studioId", "templateCode"));
    assert(recent.size < 1000 && !recent.docs.some(doc => doc.get("studioId") === studioId
      && doc.get("templateCode") === ALIMTALK_TEMPLATES.reservation_open.code));
    return rows;
  }, { readOnly: true });
  stage = "fresh_source";
  const [snap, staff] = await Promise.all([
    refs.memberProfiles().where("studioId", "==", studioId).limit(8001).get(), loadActiveStaffPhones(studioId),
  ]);
  assert(snap.size < 8001);
  const fresh = reservationOpenRecipientsFromProfiles(snap.docs.map(doc => ({ id: doc.id, profile: doc.data() })), staff, studioId, today);
  const targets = rows.map(row => ({ candidateId: row.candidateId, snapshotKey: alimtalkApprovalSnapshotKey(row), status: "included" as const }));
  if (!sameReservationOpenTargets(targets, fresh)) {
    const original = new Map(rows.map(row => [row.candidateId, row]));
    const current = new Map(fresh.map(row => [row.candidateId, row]));
    const changedFields = new Set<string>();
    let changed = 0;
    for (const [id, row] of fresh.map(row => [row.candidateId, row] as const)) {
      const before = original.get(id);
      if (!before || alimtalkApprovalSnapshotKey(before) === alimtalkApprovalSnapshotKey(row)) continue;
      changed += 1;
      for (const key of ["memberName", "memberPhone", "sourceActionKey", "templateCode"] as const)
        if (before[key] !== row[key]) changedFields.add(key);
      for (const key of Object.keys(row.payload))
        if (before.payload[key] !== row.payload[key]) changedFields.add(`payload.${key}`);
    }
    console.log(JSON.stringify({ currentCandidates: fresh.length, matchingIds: [...current.keys()].filter(id => original.has(id)).length,
      changed, changedFields: [...changedFields].sort(), exact: false }));
    throw new Error("reservation_open_fresh_source_changed");
  }
  stage = "template_and_recipient_eligibility";
  const template = await readApprovedTemplate();
  const findings: Record<string, number> = {};
  for (let index = 0; index < rows.length; index += 16) {
    const issues = await Promise.all(rows.slice(index, index + 16).map(row => inspectReservationOpenSendabilityIssue(row, today, template)));
    for (const issue of issues.filter(Boolean)) {
      const reason = /템플릿|이미지|버튼/.test(issue) ? "template" :
        /수신자 원본|전화번호/.test(issue) ? "recipient_identity" : /수강권 원천|일반 안내 제외/.test(issue) ? "pass_source" :
          /스텝/.test(issue) ? "staff_excluded" : "other";
      findings[reason] = (findings[reason] || 0) + 1;
    }
  }
  if (Object.keys(findings).length) {
    console.log(JSON.stringify({ candidateCount: rows.length, sourceMatched: true, blocked: findings }));
    throw new Error("reservation_open_recipient_validation_blocked");
  }
  if (!apply) {
    console.log(JSON.stringify({ dryRun: true, expectedCount, candidateCount: rows.length, exactApprovedScope: rows.length === expectedCount,
      sameWeekSendCount: 0, oldLinkCancelled: true }));
    return;
  }
  stage = "approved_operator_mail_credentials";
  process.env.GOOGLE_DWD_SERVICE_ACCOUNT_JSON = execFileSync("gcloud", [
    "secrets", "versions", "access", "latest", "--secret=GOOGLE_DWD_SERVICE_ACCOUNT_JSON",
    `--project=${project}`, `--account=${account}`,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 }).trim();
  assert(process.env.GOOGLE_DWD_SERVICE_ACCOUNT_JSON && Date.now() < opening);
  stage = "new_approval_request";
  const result = await requireApprovalForLargeAlimtalkBatch({
    studioId, today, candidates: rows, approvalScope: "reservation_open",
    reservationOpenReplacement: { oldApprovalId, expectedCount },
  });
  assert(result.required && !result.approved && result.emailed && result.allowedCandidateIds.length === 0
    && result.pendingCandidateIds.length === expectedCount && result.pendingApprovalIds.length === 1);
  stage = "readback";
  const [old, replacement] = await Promise.all([approvalRef(oldApprovalId).get(), approvalRef(result.pendingApprovalIds[0]).get()]);
  assert(old.get("status") === "cancelled" && old.get("tokenHash") === ""
    && old.get("deltaApprovalIds")?.length === 1 && replacement.get("status") === "pending"
    && replacement.get("replacesApprovalId") === oldApprovalId && replacement.get("emailSentAt")
    && sameReservationOpenTargets(replacement.get("targets"), rows));
  const sends = await db.getAll(...rows.map(row => refs.alimtalkSend(row.candidateId)));
  assert(sends.every(doc => !doc.exists));
  console.log(JSON.stringify({ approvalEmailed: true, pending: expectedCount, oldLinkCancelled: true, sent: 0 }));
}

run().catch(error => {
  const code = typeof error?.message === "string" && /^reservation_open_[a-z_]+$/.test(error.message)
    ? error.message : typeof error?.code === "string" && /^[A-Z_]+$/.test(error.code) ? error.code : null;
  console.error(JSON.stringify({ stopped: true, stage, code, retry: false }));
  process.exitCode = 1;
}).finally(() => { delete process.env.GOOGLE_DWD_SERVICE_ACCOUNT_JSON; });
