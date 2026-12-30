import { createHash, randomBytes } from "node:crypto";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { originalHash, signupVersion } from "./instructorSignVersion";
import {
  returningConfirmationSourceMatches,
  returningTicketJobMatches,
} from "../instructorLessonRegistration/returningInstructorConfirmationPolicy";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const mode = "instructor-v1";
type Row = Record<string, any>;

function approved(p: Row, r: Row, now: number) {
  const cutoff = p.activatedAt?.toMillis?.();
  const paid = Date.parse(r.externalOrder?.paymentCompleteTime);
  return (
    p.enabled === true &&
    p.mode === mode &&
    p.formHash === originalHash &&
    p.channelId === "KA01PF260511123407631PSoAflYAVXs" &&
    p.templateId === "KA01TP261224083550357lGLOcldpjNu" &&
    Number.isSafeInteger(cutoff) &&
    cutoff === r.archiveSignFlow?.cutoff &&
    r.archiveSignFlow.mode === mode &&
    r.createdAt?.toMillis?.() >= cutoff &&
    paid >= cutoff &&
    paid <= now &&
    r.studioId === "5330"
  );
}

// Called before the queue lease, then checked again before the one-way transport.
// The original first-confirmation transport still validates the registration,
// ticket receipt, payment proof, exclusion rules and permanent claim.
export async function inspectSignup(
  tx: Transaction,
  db: Firestore,
  c: Row,
  first: boolean,
  now = Date.now(),
  reserved?: Row,
) {
  const key = c.payload?.registrationId;
  if (c.type !== "instructor_lesson_confirmation" || !/^ilr_[a-f0-9]{24}$/.test(key))
    return { kind: "legacy" } as const;
  const read = async (path: string) => (await tx.get(db.doc(path))).data();
  const r = await read("instructorLessonRegistrations/" + key);
  if (!r || r.studioId !== "5330") return { kind: "legacy" } as const;
  if (r.cancellation || r.refund || r.refunded || r.cancellationJobId || /cancel|refund|reject/.test(r.status))
    return r.archiveSignFlow ? ({ kind: "cancelled" } as const) : ({ kind: "legacy" } as const);
  if (!first && r.mode === "returning_member" && !reserved && !r.archiveSign && !c.combinedClaim)
    return { kind: "legacy" } as const;
  const p = await read("archiveSignPolicy/combined");
  const flow = r.archiveSignFlow;
  if (!flow) {
    if (
      p?.enabled &&
      p.mode === mode &&
      r.createdAt?.toMillis?.() >= p.activatedAt?.toMillis?.() &&
      !(Date.parse(r.externalOrder?.paymentCompleteTime) < p.activatedAt.toMillis()) &&
      r.steps?.eformsign?.status === "pending"
    )
      return { kind: "wait" } as const;
    return { kind: "legacy" } as const;
  }
  const hold = { kind: "hold" } as const;
  const order = r.externalOrder?.orderNo;
  const memberId = c.memberId;
  const needs = r.mode === "new_member";
  if (
    !p ||
    !approved(p, r, now) ||
    !first ||
    !/^\d{15}$/.test(order) ||
    !/^\d+$/.test(memberId) ||
    c.payload.attendeeResolutionKey ||
    c.sentAt ||
    c.attempts !== 0 ||
    c.maxAttempts !== 1 ||
    r.registrationId !== key ||
    r.cancellation ||
    r.refund ||
    r.refunded ||
    r.cancellationJobId ||
    r.externalOrderReviewRequired ||
    /cancel|refund|reject/.test(r.status) ||
    r.operatorChecks?.paymentConfirmed !== true ||
    r.operatorChecks.seatConfirmed !== true ||
    r.memberPhone !== c.memberPhone ||
    r.memberName !== c.memberName ||
    r.studioId !== c.studioId ||
    r.source?.type !== "imweb_paid_order" ||
    r.source.sourceId !== order ||
    r.source.itemNo !== r.externalOrder.itemNo ||
    r.evidence?.confirmationCandidateId !== c.candidateId ||
    r.evidence.confirmationSolapiMessageId ||
    r.evidence.studiomateMemberId !== memberId ||
    r.evidence.ticketId !== c.payload.ticketId ||
    r.evidence.eformsignDocumentId ||
    r.evidence.archiveSignDocumentId ||
    r.steps?.confirmation?.status !== "queued" ||
    r.lessonDate !== c.payload.lessonDate ||
    (!needs && r.mode !== "returning_member")
  )
    return hold;
  const selection = signupVersion(p, r, now);
  if (selection === "wait") return { kind: "wait" } as const;
  if (!selection) return hold;
  const { formBundle, formHash } = selection;
  const binding = "termsBinding" in selection ? { termsBinding: selection.termsBinding } : {};
  const id = sha(order),
    recipientHash = sha(c.memberPhone);
  const consentId = "consent_5330_" + memberId;
  const [ticket, l, j, consent, prior, link, lock, send, route] = await Promise.all(
    [
      "studiomateInstructorLessonJobs/" + key,
      "imwebInstructorLessonOrders/imweb_" + order,
      "eformsignInstructorMemberJobs/" + key,
      "instructorMemberConsents/" + consentId,
      "archiveSignDocs/" + id,
      "archiveSignCompletedLinks/" + id,
      "archiveSignMembers/" + consentId,
      "alimtalkSends/" + c.candidateId,
      "archiveSignRoutes/" + key,
    ].map(read),
  );
  if (ticket?.status === "processing") return { kind: "wait" } as const;
  if (
    !ticket ||
    ticket.status !== "done" ||
    ticket.currentStep !== "complete" ||
    !returningTicketJobMatches(ticket, r) ||
    ticket.ticketId !== c.payload.ticketId ||
    ticket.studiomateMemberId !== memberId ||
    ticket.ticketIssueReceipt?.ticketId !== ticket.ticketId ||
    ticket.ticketIssueReceipt.orderNo !== order ||
    !l ||
    !returningConfirmationSourceMatches(r, l, now, false) ||
    l.registrationId !== key ||
    l.registrationIds?.length ||
    l.attendeeResolution ||
    link ||
    send ||
    (reserved
      ? route?.claim !== reserved.claim || reserved.formHash !== formHash
      : route || c.combinedClaim || prior || r.archiveSign)
  )
    return hold;
  if (needs) {
    if (
      consent ||
      !j ||
      j.registrationId !== key ||
      j.studioId !== r.studioId ||
      j.studiomateMemberId !== memberId ||
      j.memberName !== c.memberName ||
      j.memberPhone !== c.memberPhone ||
      j.lessonDate !== r.lessonDate ||
      j.ticketPrice !== r.ticketPrice ||
      j.ticketName !== r.ticketName ||
      j.attempts !== 0 ||
      j.archiveSignFlow?.cutoff !== flow.cutoff ||
      (["orderNo", "submittedAt", "paidAt"] as const).some(
        (k) => j.archiveSignFlow?.purchase?.[k] !== flow.purchase?.[k],
      ) ||
      j.archiveSignFlow?.mode !== mode ||
      j.documentId ||
      j.documentUrl ||
      j.claimToken ||
      j.sendClickedAt ||
      j.externalEffectStarted ||
      j.sentAt ||
      j.effectStartedAt ||
      j.sendStartedAt ||
      j.providerMessageId ||
      (reserved
        ? j.status !== "archive_reserved" || j.archiveSign !== id || lock?.id !== id || !prior
        : j.status !== "archive_waiting" || j.archiveSign || lock)
    )
      return hold;
    const histories = await tx.get(
      db.collection("eformsignInstructorMemberJobs").where("studiomateMemberId", "==", memberId).limit(2),
    );
    if (histories.size !== 1 || histories.docs[0].id !== key) return hold;
  } else {
    if (j || prior || r.archiveSign) return hold;
    // Never assert completion on a name or phone match alone. Old returning
    // members without a provable signup retain a booking-only notification.
    if (
      !consent ||
      consent.status !== "completed" ||
      consent.revoked ||
      consent.revokedAt ||
      consent.consentId !== consentId ||
      consent.studioId !== r.studioId ||
      consent.memberId !== memberId ||
      consent.memberPhone !== r.memberPhone ||
      consent.memberName !== r.memberName ||
      consent.consentScope !== "instructor_lesson_recording_content_and_lesson_promotion" ||
      !/^ilr_[a-f0-9]{24}$/.test(consent.registrationId) ||
      !/^[a-f0-9]{32}([a-f0-9]{32})?$/.test(consent.documentId)
    )
      return { kind: "legacy" } as const;
    const original = await read("instructorLessonRegistrations/" + consent.registrationId);
    if (
      !original ||
      original.evidence?.studiomateMemberId !== memberId ||
      original.steps?.eformsign?.status !== "verified" ||
      original.studioId !== r.studioId ||
      original.cancellation ||
      original.refunded ||
      (consent.provider === "archive"
        ? original.evidence.archiveSignDocumentId
        : original.evidence.eformsignDocumentId) !== consent.documentId
    )
      return { kind: "legacy" } as const;
  }
  const checkedAt = reserved?.checkedAt ?? now;
  const review = sha(
    JSON.stringify([
      flow.cutoff,
      key,
      l.fingerprint,
      memberId,
      c.payload.ticketId,
      c.candidateId,
      consent?.documentId ?? null,
    ]),
  );
  const source = JSON.stringify({
    id,
    key,
    studio: r.studioId,
    order,
    fingerprint: l.fingerprint,
    name: r.memberName,
    phone: r.memberPhone,
    memberId,
    ticketId: c.payload.ticketId,
    itemNo: r.source.itemNo,
    siteCode: r.source.siteCode,
    product: r.ticketName,
    date: r.lessonDate,
    amount: r.ticketPrice,
    confirmationCandidate: c.candidateId,
    ...binding,
    template: formBundle.form,
    attachments: formBundle.attachments,
    review,
    reviewer: mode,
    checkedAt,
  });
  const sourceHash = sha(source);
  if (
    reserved &&
    (reserved.sourceHash !== sourceHash ||
      reserved.reviewId !== review ||
      reserved.route !== (needs ? "sign" : "completed") ||
      now < checkedAt ||
      now - checkedAt > 300000)
  )
    return hold;
  return {
    kind: "combined",
    needs,
    reserve() {
      if (reserved) throw Error("이미 발급된 가입서");
      const claim = randomBytes(24).toString("hex");
      tx.create(db.doc("archiveSignRoutes/" + key), {
        mode,
        id,
        registrationId: key,
        studioId: r.studioId,
        memberId,
        orderNo: order,
        ticketId: c.payload.ticketId,
        lessonDate: r.lessonDate,
        recipientHash,
        candidateId: c.candidateId,
        claim,
        route: needs ? "sign" : "completed",
        reviewId: review,
        checkedAt,
        sourceHash,
        formHash,
        formVersion: formBundle.form.version,
        ...binding,
        fingerprint: l.fingerprint,
        amount: r.ticketPrice,
        status: "reserved",
        created: now,
      });
      if (needs) {
        tx.create(db.doc("archiveSignMembers/" + consentId), { id, key, created: now });
        tx.create(db.doc("archiveSignDocs/" + id), {
          id,
          key,
          studio: r.studioId,
          order,
          recipient: r.memberName[0] + "**",
          title: formBundle.form.title,
          source,
          kind: "instructor",
          sourceHash,
          status: "ready",
          created: now,
          delivery: "none",
          log: [{ time: now, actor: mode, action: "통합 예약 안내 발급" }],
        });
        tx.update(db.doc("eformsignInstructorMemberJobs/" + key), { status: "archive_reserved", archiveSign: id });
        tx.update(db.doc("instructorLessonRegistrations/" + key), {
          archiveSign: { id, status: "ready", delivery: "none" },
        });
      }
      return claim;
    },
  } as const;
}
