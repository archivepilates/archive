import { setTimeout as delay } from "node:timers/promises";
import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import type { AlimtalkSendDoc, PrivateLessonChartRecordDoc } from "../types/models";
import { lookupPrivateReportReceipt } from "../privateLessonChart/privateReportDelivery";
import { privateLessonReportCandidateId } from "../privateLessonChart/privateLessonReportRevision";
import { normalizePhone } from "./dedupe";
import { ALIMTALK_TEMPLATES } from "./templates";
import { processJustApprovedPrivateReport, solapiAuthHeader } from "./processAlimtalkQueue";

type RecordDoc = PrivateLessonChartRecordDoc;

function matchesSubmission(record: RecordDoc | undefined, send: AlimtalkSendDoc | undefined,
  recordId: string, revision: string, id: string) {
  return record?.recordId === recordId && record.sentRevision === revision &&
    record.publicReportApproval?.candidateId === id && record.publicReportApproval.status === "sent" &&
    !record.publicReportApproval.receipt && send?.sendId === id && send.candidateId === id &&
    send.status === "done" && send.memberId === record.memberId && send.studioId === record.studioId &&
    send.templateCode === ALIMTALK_TEMPLATES.private_lesson_report.code && !!normalizePhone(record.memberPhone) &&
    normalizePhone(send.memberPhone) === normalizePhone(record.memberPhone);
}

// These are distinct commits. Neither a receipt write nor a Notion sync can request another send.
export async function onPrivateReportTransition(recordId: string, before: RecordDoc, after: RecordDoc) {
  const from = before.publicReportApproval?.status;
  const to = after.publicReportApproval?.status;
  if (from === "approved" && to === "queued" && before.approvedRevision === after.approvedRevision &&
      after.publicReportApproval?.approvedAt &&
      before.publicReportApproval?.approvedAt?.isEqual(after.publicReportApproval.approvedAt)) {
    return processJustApprovedPrivateReport(recordId, after);
  }
  if (from !== "processing" || to !== "sent" || !after.sentRevision) return;
  const revision = after.sentRevision;
  const id = privateLessonReportCandidateId(recordId, revision);
  if (before.publicReportApproval?.candidateId !== id || after.publicReportApproval?.candidateId !== id) return;
  const sendRef = refs.alimtalkSend(id);
  const recordRef = refs.privateLessonChartRecord(recordId);
  const send = (await sendRef.get()).data();
  if (!send?.solapiMessageId || !matchesSubmission(after, send, recordId, revision, id)) return;
  // Bounded receipt checks also cover a scheduled send while the instructor's tab is closed.
  // No provider POST, retry queue, or change to the send ledger in this branch.
  for (const wait of [1000, 3500]) {
    await delay(wait);
    const receipt = await lookupPrivateReportReceipt(send.solapiMessageId, send.memberPhone, send.templateCode, solapiAuthHeader);
    if (!receipt) continue;
    await db.runTransaction(async tx => {
      const [recordSnap, sendSnap] = await Promise.all([tx.get(recordRef), tx.get(sendRef)]);
      const current = sendSnap.data();
      if (current?.solapiMessageId !== send.solapiMessageId || current?.memberPhone !== send.memberPhone ||
          !matchesSubmission(recordSnap.data(), current, recordId, revision, id)) return;
      tx.update(recordRef, { "publicReportApproval.receipt": { ...receipt, revision } });
    });
    return;
  }
  return;
}
