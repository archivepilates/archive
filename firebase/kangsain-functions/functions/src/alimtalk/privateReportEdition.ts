import { randomBytes } from "node:crypto";
import type { CallableRequest } from "firebase-functions/v2/https";
import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import { assertMemberDispatchAllowed, memberDispatchWindow } from "../memberSignup/memberDispatchWindow";
import { matchesPrivateChartBooking, matchesPrivateChartRecord } from "../privateLessonChart/privateLessonChartOwnership";
import { privateLessonReportCandidateId } from "../privateLessonChart/privateLessonReportRevision";
import { editionOwner, editionRevision, originalDeliveryTime, validEdition, type Edition } from "../privateLessonChart/privateReportEditionModel";
import { privateReportRecipientIssue } from "../privateLessonChart/privateReportRecipient";
import { assertCoreInstructorAccess, ownsCoreBooking } from "../security/coreInstructorAccess";
import { requireStaff } from "../security/authGuards";
import type { PrivateLessonReportSnapshot } from "../types/models";
import { nowTimestamp, todayKst } from "../utils/date";
import { AppError } from "../utils/errors";
import { stableHash } from "../utils/hash";
import { shortUrlForId } from "../utils/shortLinks";
import { normalizePhone } from "./dedupe";
import { checkEditionTemplate, editionReceipt, postClaimedEdition } from "./privateReportEditionTransport";
import { privateLessonReportScheduleIssue } from "./processAlimtalkQueue";
import { PRIVATE_LESSON_REPORT_NONWELCOME_CONTRACT as contract } from "./templates";
import { hasExplicitAlimtalkTestOverride } from "./testRecipients";

type Tx = FirebaseFirestore.Transaction;
const versionLimit = 30;
const fields = {
  read: [], create: ["baseVersion"], save: ["version", "revision", "summary", "nextDirection"],
  preview: ["version", "revision"], send: ["version", "revision", "confirm", "confirmation"],
};
function check(valid: unknown, reason = "원본 전달 기록 또는 현재 수업 정보를 확인해 주세요."): asserts valid {
  if (!valid) throw new AppError("PERMISSION_DENIED", reason);
}

function edit(value: unknown, max: number) {
  check(typeof value === "string" && value.trim() && value.length <= max, "수정할 내용을 확인해 주세요.");
  return value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function editionId(recordId: string, version: number) {
  return `private_report_edition_${recordId}_v${version}`;
}

// Only a verified original, never a phone, URL or member supplied by a client, can select the recipient.
async function load(tx: Tx, auth: CallableRequest["auth"], staffId: string, id: string) {
  const recordRef = refs.privateLessonChartRecord(id);
  const editions = recordRef.collection("reportEditions");
  const [staffSnap, recordSnap, requestSnap] = await Promise.all([
    tx.get(refs.staff(staffId)), tx.get(recordRef), tx.get(refs.privateLessonChartRequest(id)),
  ]);
  const staff = staffSnap.data(), record = recordSnap.data(), request = requestSnap.data();
  check(staff && staff.staffId === staffId);
  assertCoreInstructorAccess(staff, auth);
  check(record && request && matchesPrivateChartRecord(request, id, record) && !record.cancelledAt &&
    request.staffId === staffId && !request.cancelledAt && record.postSubmittedAt &&
    record.gptStatus === "published" && originalDeliveryTime(record));
  const snapshot = record.sentReportSnapshot;
  check(snapshot && snapshot.revision === record.sentRevision && record.sentRevision === record.approvedRevision &&
    record.publicReportApproval?.sentAt && stableHash(snapshot) === stableHash(record.approvedReportSnapshot) &&
    snapshot.sessionNumber > 0 && Number.isSafeInteger(snapshot.sessionNumber) && snapshot.sessionNumber === record.sessionNumber);
  const sourceId = privateLessonReportCandidateId(id, snapshot.revision);
  check(record.privateReportTransportCandidateId === sourceId && record.publicReportApproval.candidateId === sourceId);
  const [bookingSnap, candidateSnap, sendSnap, versions] = await Promise.all([
    tx.get(refs.booking(record.bookingId)), tx.get(refs.alimtalkCandidate(sourceId)), tx.get(refs.alimtalkSend(sourceId)),
    tx.get(editions.limit(versionLimit)),
  ]);
  const booking = bookingSnap.data(), original = candidateSnap.data(), send = sendSnap.data();
  check(booking && matchesPrivateChartBooking(request, id, booking, record.bookingId) && ownsCoreBooking(staff, booking, request) &&
    booking.appStatus === "reserved" && booking.attendanceStatus === "attended" && booking.lectureDate <= todayKst() &&
    !/inactive|missing/i.test(booking.sourceStatus || "") && !privateLessonReportScheduleIssue(booking, request, record));
  check(original?.candidateId === sourceId && original.type === "private_lesson_report" && original.status === "sent" &&
    original.privateReportTransportStartedAt && original.sentAt && original.reviewedAt && !hasExplicitAlimtalkTestOverride(original) &&
    original.sourceActionKey === id && original.payload.recordId === id && original.payload.requestId === id &&
    original.payload.reportRevision === snapshot.revision && original.payload.lessonDate === snapshot.lessonDate &&
    original.payload.lessonDateTime && original.payload.reportLinkId && original.memberName === snapshot.memberName &&
    send?.sendId === sourceId && send.candidateId === sourceId && send.status === "done" && send.solapiMessageId &&
    send.variables?.["#{리포트링크ID}"] === original.payload.reportLinkId &&
    send.variables?.["#{수업일시}"] === original.payload.lessonDateTime &&
    send.variables?.["#{회원명}"] === snapshot.memberName &&
    [original, send].every(x => x.memberId === record.memberId && x.studioId === record.studioId && x.templateCode === contract.templateId));
  const phone = normalizePhone(original.memberPhone);
  check([send.memberPhone, request.memberPhone, record.memberPhone, booking.memberPhone].every(x => !!x && normalizePhone(x) === phone));
  check(!await privateReportRecipientIssue(tx, original), "현재 회원과 수신 가능 여부를 확인해 주세요.");

  const rows = versions.docs.map(doc => {
    const row = doc.data() as Edition;
    check(doc.id === String(row.version) && validEdition(row, record, row.version) &&
      row.originalMessageId === send.solapiMessageId && row.createdByUid === staff.uid);
    return row;
  }).sort((a, b) => a.version - b.version);
  check(rows.length < versionLimit);
  for (const [index, row] of rows.entries()) {
    check(row.version === index + 2 && (index === rows.length - 1 || row.status === "delivered"));
    if (row.status === "delivered") {
      check(row.receipt?.status === "delivered" && row.messageId && row.receipt.revision === row.snapshot.revision &&
        Number.isFinite(Date.parse(row.receipt.at)));
    }
  }
  const latest = rows.at(-1);
  if (latest && ["delivered", "submitted"].includes(latest.status)) {
    const key = editionId(id, latest.version);
    const receipt = (await tx.get(refs.alimtalkSend(key))).data();
    check((!receipt && latest.ledgerPending && latest.status === "submitted" && latest.messageId &&
      latest.messageId !== send.solapiMessageId && latest.linkId && latest.claimedAt) ||
      (receipt?.status === "done" && receipt.sendId === key && receipt.candidateId === key &&
      receipt.memberId === record.memberId && normalizePhone(receipt.memberPhone) === phone &&
      receipt.studioId === record.studioId && receipt.templateCode === contract.templateId &&
      receipt.solapiMessageId && receipt.solapiMessageId === latest.messageId && receipt.solapiMessageId !== send.solapiMessageId &&
      receipt.variables?.["#{리포트링크ID}"] === latest.linkId && latest.linkId !== original.payload.reportLinkId));
  }
  return { editions, record, original, phone, snapshot, rows, latest, uid: staff.uid!, originalMessageId: send.solapiMessageId };
}

type Context = Awaited<ReturnType<typeof load>>;
function present(ctx: Context) {
  const { rows, latest, record } = ctx;
  const draft = latest?.status === "draft" ? latest : null;
  return {
    versions: [{ version: 1, status: "delivered", deliveredAt: originalDeliveryTime(record) },
      ...rows.map(row => ({ version: row.version,
        status: row.status === "processing" && (!row.claimedAt || Date.now() - row.claimedAt.toMillis() >= 60_000)
          ? "unknown" : row.status,
        deliveredAt: row.receipt?.status === "delivered" ? row.receipt.at : "" }))],
    draft: draft && { version: draft.version, revision: draft.snapshot.revision, summary: draft.snapshot.summary,
      nextDirection: draft.snapshot.nextDirection },
    canCreate: rows.length + 1 < versionLimit && (!latest || latest.status === "delivered"),
  };
}

function revised(owner: string, version: number, base: PrivateLessonReportSnapshot) {
  const snapshot = { ...base, createdAt: nowTimestamp() };
  snapshot.revision = editionRevision(owner, version, snapshot);
  return snapshot;
}

function requireDraft(ctx: Context, data: CallableRequest["data"]) {
  const row = ctx.latest;
  check(row && row.status === "draft" && row.version === data.version && row.snapshot.revision === data.revision,
    "이 버전은 변경됐거나 이미 발송을 요청했어요. 상태를 다시 확인해 주세요.");
  return row;
}

function confirmDraft(ctx: Context, data: CallableRequest["data"]) {
  const row = requireDraft(ctx, data);
  check(data.confirm === true && typeof data.confirmation === "string" && row.preview &&
    row.preview.digest === stableHash([ctx.uid, data.revision, data.confirmation]) && row.preview.expires > Date.now(),
    "미리보기를 다시 확인해 주세요.");
  assertMemberDispatchAllowed();
  return row;
}

function changeDraft(tx: Tx, ctx: Context, data: CallableRequest["data"]) {
  const { record, rows, latest, editions, uid } = ctx;
  if (data.action === "create") {
    const version = rows.length + 2;
    check(present(ctx).canCreate && data.baseVersion === version - 1, "최신 리포트 상태를 확인해 주세요.");
    const owner = editionOwner(record);
    const row: Edition = { version, owner, recordId: record.recordId, createdByUid: uid, status: "draft",
      originalMessageId: ctx.originalMessageId,
      snapshot: revised(owner, version, latest?.snapshot ?? ctx.snapshot) };
    tx.create(editions.doc(String(version)), { ...row, createdAt: nowTimestamp() });
    return present({ ...ctx, latest: row, rows: [...rows, row] });
  }
  const row = requireDraft(ctx, data);
  const ref = editions.doc(String(row.version));
  if (data.action === "save") {
    row.snapshot = revised(row.owner, row.version, { ...row.snapshot, summary: edit(data.summary, 900),
      nextDirection: edit(data.nextDirection, 1200) });
    tx.update(ref, { snapshot: row.snapshot, preview: null, updatedAt: nowTimestamp() });
    return present(ctx);
  }
  check(data.action === "preview");
  const { summary, nextDirection, memberName, staffName, lessonDate, homework, includedMedia, revision } = row.snapshot;
  const normalize = (v: string) => v.replace(/\s+/g, " ").trim();
  check(summary && nextDirection && summary.length <= 900 && nextDirection.length <= 1200 &&
    ![ctx.snapshot, ...rows.slice(0, -1).map(x => x.snapshot)].some(s =>
      normalize(s.summary) === normalize(summary) && normalize(s.nextDirection) === normalize(nextDirection)),
    "이전에 보낸 내용과 같아요. 수정 후 다시 저장해 주세요.");
  const confirmation = randomBytes(32).toString("hex");
  const expires = Date.now() + 300_000;
  tx.update(ref, { preview: { digest: stableHash([uid, revision, confirmation]), expires } });
  return { ...present(ctx), preview: { version: row.version, revision, memberName, staffName, lessonDate,
    summary, nextDirection, homework, mediaCount: Math.min(12, includedMedia.filter(file =>
      file.status === "uploaded" && file.includeInReport !== false && file.driveFileId).length), confirmation,
    expiresAt: new Date(expires).toISOString(), sendAllowed: memberDispatchWindow().allowed } };
}

function editionVariables(ctx: Context, row: Edition, linkId: string) {
  return { "#{회원명}": row.snapshot.memberName, "#{수업일시}": String(ctx.original.payload.lessonDateTime),
    "#{회차}": String(row.snapshot.sessionNumber), "#{리포트링크ID}": linkId };
}

async function claim(tx: Tx, ctx: Context, data: CallableRequest["data"], linkId: string) {
  const { original, editions, uid, record, phone } = ctx;
  const row = confirmDraft(ctx, data);
  const key = editionId(record.recordId, row.version);
  const [prior, history] = await Promise.all([
    tx.get(refs.alimtalkSend(key)), tx.get(refs.alimtalkCandidates().where("sourceActionKey", "==", record.recordId)),
  ]);
  check(!prior.exists && !history.docs.some(d => d.id !== original.candidateId && d.data().type === "private_lesson_report" &&
    (d.data().privateReportTransportStartedAt || d.data().attempts || d.data().sentAt ||
      ["queued", "processing", "sent"].includes(d.data().status))), "발송 기록 확인이 필요합니다.");
  const token = randomBytes(32).toString("hex");
  const url = new URL("https://in.archivepilates.com/api/privateLessonReport");
  url.search = new URLSearchParams({ recordId: record.recordId, edition: String(row.version),
    rev: row.snapshot.revision, token }).toString();
  check(shortUrlForId(linkId).length <= 100 && linkId !== original.payload.reportLinkId);
  const ref = editions.doc(String(row.version));
  const variables = editionVariables(ctx, row, linkId);
  const now = nowTimestamp();
  assertMemberDispatchAllowed();
  tx.create(db.doc(`shortLinks/${linkId}`), { linkId, type: "private_report", targetUrl: url.href, sourceId: key,
    latestSourceId: key, sourceIds: [key], active: true, createdAt: now, updatedAt: now });
  tx.update(ref, { status: "processing", claimedAt: now, confirmedByUid: uid, preview: null, linkId,
    tokenHash: stableHash(token), actionKey: key });
  return { key, ref, variables, phone, revision: row.snapshot.revision };
}

function writeLedger(tx: Tx, ctx: Context, row: Edition, messageId: string) {
  const { studioId, memberId, memberName } = ctx.original;
  const key = editionId(row.recordId, row.version);
  check(row.claimedAt && row.linkId && messageId !== ctx.originalMessageId);
  tx.create(refs.alimtalkSend(key), {
    sendId: key, candidateId: key, studioId, memberId, memberName, memberPhone: ctx.phone,
    templateCode: contract.templateId, variables: editionVariables(ctx, row, row.linkId), status: "done", solapiMessageId: messageId,
    dedupeKey: stableHash(key), dedupePolicy: "private_report_edition_once", attempts: 1, maxAttempts: 1,
    nextRunAt: row.claimedAt, lastError: null, createdByUid: ctx.uid, createdAt: row.claimedAt, updatedAt: nowTimestamp(),
  });
}

// The external request is deliberately outside Firestore retries. A stranded claim is never released.
async function dispatch(ctx: Context, ticket: Awaited<ReturnType<typeof claim>>) {
  const { key, ref, variables, phone, revision } = ticket;
  const id = await postClaimedEdition(phone, variables).catch(() => null);
  const accepted = id && id !== ctx.originalMessageId && !ctx.rows.some(row => row.messageId === id);
  const persist = (ledgerPending: boolean) => db.runTransaction(async tx => {
    const row = (await tx.get(ref)).data() as Edition | undefined;
    check(row && validEdition(row, ctx.record, ctx.latest!.version) &&
      row.snapshot.revision === revision && row.linkId === variables["#{리포트링크ID}"]);
    if (accepted && row.messageId === id && row.status !== "processing") return;
    check(row.status === "processing");
    if (!accepted) {
      tx.update(ref, { status: "unknown", updatedAt: nowTimestamp() });
      return;
    }
    if (ledgerPending) check(!(await tx.get(refs.alimtalkSend(key))).exists);
    else writeLedger(tx, ctx, row, id);
    tx.update(ref, { status: "submitted", messageId: id, submittedAt: nowTimestamp(), ledgerPending });
  });
  // If the combined write failed, retain the exact acceptance on this version only.
  // Never retry transport or overwrite an ambiguous ledger.
  try { await persist(false); } catch (error) {
    if (!accepted || error instanceof AppError) throw error;
    await persist(true);
  }
}

export async function managePrivateReportEditionHandler(request: CallableRequest) {
  const { data, auth } = request;
  const staff = await requireStaff(request);
  assertCoreInstructorAccess(staff, auth);
  check(typeof data?.recordId === "string" && /^plc_[a-zA-Z0-9_.:-]{4,120}$/.test(data.recordId) &&
    typeof data.action === "string" && Object.hasOwn(fields, data.action));
  const allowed = ["recordId", "action", ...fields[data.action as keyof typeof fields]];
  check(Object.keys(data).length === allowed.length && allowed.every(k => Object.hasOwn(data, k)));
  const current = (tx: Tx) => load(tx, auth, staff.staffId, data.recordId);
  if (data.action !== "send" && data.action !== "read") {
    return db.runTransaction(async tx => changeDraft(tx, await current(tx), data));
  }
  let ctx = await db.runTransaction(current);
  if (data.action === "send") {
    const draft = confirmDraft(ctx, data);
    const linkId = "pr-" + randomBytes(16).toString("hex");
    const key = editionId(data.recordId, draft.version);
    // Validate this action, not an already-consumed first-send attempt. Never enqueue this projection.
    const { studioId, memberId, memberName, memberPhone, templateCode, type, sourceDate } = ctx.original;
    const now = nowTimestamp();
    await checkEditionTemplate({
      studioId, memberId, memberName, memberPhone, templateCode, type, sourceDate, candidateId: key, sourceActionKey: key,
      status: "candidate", title: "프라이빗 리포트 수정본", reason: "담당 강사 미리보기 확인",
      payload: { recordId: data.recordId, reportLinkId: linkId, reportRevision: draft.snapshot.revision,
        memberName, lessonDateTime: ctx.original.payload.lessonDateTime, sessionLabel: String(draft.snapshot.sessionNumber) },
      attempts: 0, maxAttempts: 1, lastError: null, createdAt: now, updatedAt: now,
    });
    const ticket = await db.runTransaction(async tx => {
      const fresh = await current(tx);
      check(stableHash(ctx.original) === stableHash(fresh.original) && ctx.originalMessageId === fresh.originalMessageId);
      return claim(tx, fresh, data, linkId);
    });
    await dispatch(ctx, ticket);
    ctx = await db.runTransaction(current);
  }
  if (ctx.latest?.ledgerPending) {
    ctx = await db.runTransaction(async tx => {
      const fresh = await current(tx);
      const row = fresh.latest;
      if (row?.ledgerPending) {
        check(row.messageId && row.status === "submitted");
        writeLedger(tx, fresh, row, row.messageId);
        tx.update(fresh.editions.doc(String(row.version)), { ledgerPending: false });
      }
      return fresh;
    });
  }
  const last = ctx.latest;
  if (last?.status !== "submitted" || !last.messageId) return present(ctx);
  const receipt = await editionReceipt(last.messageId, ctx.phone);
  if (!receipt || !Number.isFinite(Date.parse(receipt.at))) return present(ctx);
  return db.runTransaction(async tx => {
    const fresh = await current(tx);
    const row = fresh.latest;
    if (row?.status === "submitted" && row.version === last.version && row.messageId === last.messageId &&
        row.snapshot.revision === last.snapshot.revision) {
      row.status = receipt.status;
      row.receipt = { ...receipt, revision: row.snapshot.revision };
      tx.update(fresh.editions.doc(String(row.version)), { status: row.status, receipt: row.receipt });
    }
    return present(fresh);
  });
}
