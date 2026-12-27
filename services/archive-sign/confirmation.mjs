// No transport. Use only with server-verified, locked registration and evidence snapshots.
// Fail closed on ambiguous history, pending/unknown submissions and changed eligibility.
import { check, hash } from "./pilot.mjs";
import { readFileSync } from "node:fs";
const spec = JSON.parse(
  readFileSync(new URL("./template/confirmation-v2.json", import.meta.url)),
);
export function confirmationContract(current, channelId) {
  check(
    channelId &&
      current?.channelId === channelId &&
      current.status === "APPROVED" &&
      current.templateId === "KA01TP261224083550357lGLOcldpjNu",
  );
  for (const k of [
    "name",
    "messageType",
    "emphasizeType",
    "content",
    "imageId",
    "categoryCode",
  ])
    check(current[k] === spec[k]);
  check(current.buttons?.length === 3);
  for (const [i, btn] of spec.buttons.entries()) {
    const actual = current.buttons[i];
    for (const [k, v] of Object.entries(btn)) check(actual?.[k] === v);
    check(Boolean(actual.targetOut) === Boolean(btn.targetOut));
  }
}
export function confirmationPlan(order, review, now) {
  check(
    Number.isSafeInteger(now) &&
      Number.isSafeInteger(review?.checkedAt) &&
      now >= review.checkedAt &&
      now - review.checkedAt <= 300000,
  );
  for (const k of [
    "studioId",
    "memberId",
    "orderNo",
    "ticketId",
    "registrationId",
    "lessonDate",
    "source",
    "recipientHash",
  ])
    check(
      typeof order[k] === "string" && order[k].trim() && order[k] === review[k],
    );
  check(
    order.studioId === "5330" &&
      order.source === "imweb_paid_order" &&
      /^[a-f0-9]{64}$/.test(order.recipientHash),
  );
  check(
    review.verified === true &&
      review.uniqueRecipient === true &&
      review.eligible === true &&
      review.cancelled === false,
  );
  check(
    review.reservationDelivery === "never" &&
      review.standaloneDelivery === "never" &&
      review.legacyClaim === "clear" &&
      review.historyComplete === true,
  );
  const claim = hash(
    JSON.stringify([
      "reservation",
      order.studioId,
      order.registrationId,
      order.orderNo,
      order.ticketId,
    ]),
  );
  if (review.history === "none") {
    check(review.previous === null);
    return { claim, route: "sign", standalone: false };
  }
  const p = review.previous;
  check(
    review.history === "completed" &&
      p?.verified === true &&
      p.studioId === order.studioId &&
      p.memberId === order.memberId &&
      p.kind === "instructor" &&
      p.status === "done" &&
      p.validForLesson === true &&
      p.revoked === false &&
      ["archive", "eformsign"].includes(p.provider) &&
      typeof p.documentId === "string" &&
      p.documentId.trim(),
  );
  return {
    claim,
    route: "completed",
    standalone: false,
    message: "이미 서명 완료된 가입서입니다.",
  };
}

// Server-only enrollment step. No HTTP route, automatic rollout or new message queue.
// Reserve before the queue worker can lease the original reservation candidate.
export async function reserveCombined({
  db,
  key,
  now = Date.now,
  loadPages,
  readProvider,
  channelId,
  expectedFingerprint,
  apply = false,
}) {
  check(/^ilr_[a-f0-9]{24}$/.test(key));
  confirmationContract(await readProvider(), channelId);
  const { paths, ledgerPath, template } = await import("./pilot.mjs");
  const { catalog } = await import("./contracts.mjs");
  const p = paths(key),
    route = "archiveSignRoutes/" + key;
  return db.run(async (tx) => {
    const t = now();
    const [r, j, v, policy, prior] = await Promise.all(
      [p.registration, p.job, p.proof, "archiveSignPolicy/combined", route].map(
        (x) => tx.get(x),
      ),
    );
    const order = r?.externalOrder?.orderNo,
      e = r?.evidence,
      candidateId = e?.confirmationCandidateId;
    check(
      !prior &&
        typeof order === "string" &&
        /^\d{15}$/.test(order) &&
        /^instructor_lesson_confirmation_[a-f0-9]{24}$/.test(candidateId),
    );
    const id = hash(order);
    const [c, send, claim, doc, l, job] = await Promise.all(
      [
        "alimtalkCandidates/" + candidateId,
        "alimtalkSends/" + candidateId,
        "instructorLessonConfirmationTransports/" + key,
        "archiveSignDocs/" + id,
        ledgerPath(order),
        "studiomateInstructorLessonJobs/" + key,
      ].map((x) => tx.get(x)),
    );
    check(
      !send &&
        !claim &&
        !doc &&
        !r.archiveSign &&
        !e.confirmationSolapiMessageId &&
        r.steps?.confirmation?.status === "queued" &&
        c?.status === "queued" &&
        c.attempts === 0 &&
        c.maxAttempts === 1 &&
        !c.sentAt &&
        !c.queueLeaseId &&
        c.payload?.registrationId === key &&
        c.payload.firstConfirmationPolicy &&
        !c.payload.attendeeResolutionKey,
    );
    check(
      r.registrationId === key &&
        r.source?.sourceId === order &&
        r.source.itemNo === r.externalOrder.itemNo &&
        r.source.siteCode &&
        r.operatorChecks?.paymentConfirmed === true &&
        r.operatorChecks.seatConfirmed === true &&
        r.steps.ticket?.status === "verified" &&
        r.steps.member?.status === "verified" &&
        !r.cancellation &&
        !r.cancellationJobId &&
        !r.refund &&
        !r.refunded &&
        !r.externalOrderReviewRequired &&
        !/cancel|refund|reject/.test(r.status),
    );
    const binding = {
      studioId: r.studioId,
      memberId: e.studiomateMemberId,
      orderNo: order,
      ticketId: e.ticketId,
      registrationId: key,
      lessonDate: r.lessonDate,
      source: r.source.type,
      recipientHash: hash(r.memberPhone),
    };
    const plan = confirmationPlan(binding, v, t);
    check(
      v.reviewId &&
        v.checkedBy &&
        v.memberName === r.memberName &&
        v.memberPhone === r.memberPhone &&
        v.itemNo === r.source.itemNo &&
        v.siteCode === r.source.siteCode &&
        v.amount === r.ticketPrice &&
        v.paid === true &&
        v.seat === true &&
        v.scopeVerified === true &&
        v.pendingMatches === 0 &&
        v.otherClaims === 0 &&
        v.completedMatches === (plan.route === "sign" ? 0 : 1),
    );
    check(
      c.memberId === binding.memberId &&
        c.memberName === r.memberName &&
        c.memberPhone === r.memberPhone &&
        c.payload.lessonDate === r.lessonDate &&
        c.payload.ticketId === binding.ticketId &&
        c.studioId === binding.studioId &&
        c.candidateId === candidateId,
    );
    check(
      l?.registrationId === key &&
        l.orderNo === order &&
        l.status === "queued" &&
        !l.attendeeResolution &&
        !l.registrationIds?.length &&
        l.itemNo === v.itemNo &&
        l.paymentAmount === v.amount &&
        v.amount === r.externalOrder.paidAmount &&
        l.fingerprint === v.fingerprint &&
        l.fingerprint === expectedFingerprint &&
        /^[a-f0-9]{64}$/.test(l.fingerprint),
    );
    check(
      job?.status === "done" &&
        job.ticketId === binding.ticketId &&
        job.studiomateMemberId === binding.memberId &&
        job.ticketIssueReceipt?.orderNo === order &&
        job.ticketIssueReceipt.ticketId === binding.ticketId &&
        job.ticketIssueReceipt.memberId === binding.memberId &&
        job.ticketIssueReceipt.lessonDate === binding.lessonDate &&
        job.ticketIssueReceipt.paidAmount === v.amount,
    );
    const needs = plan.route === "sign";
    if (needs)
      check(
        r.mode === "new_member" &&
          j?.registrationId === key &&
          j.studioId === r.studioId &&
          j.studiomateMemberId === binding.memberId &&
          j.memberPhone === r.memberPhone &&
          j.memberName === r.memberName &&
          j.lessonDate === r.lessonDate &&
          j.status === "pending" &&
          !j.attempts &&
          !e.eformsignDocumentId &&
          !["verified", "sent", "processing"].includes(
            r.steps.eformsign?.status,
          ),
      );
    else
      check(
        r.mode === "returning_member" &&
          r.steps.eformsign?.status === "not_required" &&
          !j,
      );
    check(
      !j ||
        ![
          "archiveSign",
          "documentId",
          "documentUrl",
          "claimToken",
          "externalEffectStarted",
          "effectStartedAt",
          "sendStartedAt",
          "sendClickedAt",
          "sentAt",
          "providerMessageId",
        ].some((k) => j[k]),
    );
    if (!apply) return { route: plan.route, applied: false };
    check(
      policy?.enabled === true &&
        policy.cutoff <= t &&
        policy.expires > t &&
        policy.allowedOrderHashes?.includes(id) &&
        policy.approvedBy &&
        policy.approvedBy !== v.checkedBy &&
        policy.channelId === channelId &&
        policy.templateId === "KA01TP261224083550357lGLOcldpjNu",
    );
    const def = {
      ...template,
      version: policy.version,
      privacy: policy.privacy,
    };
    check(
      /^31-inline-[1-9]\d*$/.test(def.version) &&
        def.privacy?.trim() &&
        !def.privacy.includes("운영 전") &&
        policy.formHash === hash(JSON.stringify(def)),
    );
    const attachments = loadPages("instructor").map(hash);
    check(
      JSON.stringify(attachments) ===
        JSON.stringify(catalog.find((f) => f.kind === "instructor").pages),
    );
    const source = JSON.stringify({
      id,
      key,
      studio: r.studioId,
      order,
      fingerprint: l.fingerprint,
      name: r.memberName,
      phone: r.memberPhone,
      memberId: binding.memberId,
      ticketId: binding.ticketId,
      itemNo: v.itemNo,
      siteCode: v.siteCode,
      product: r.ticketName,
      date: r.lessonDate,
      amount: r.ticketPrice,
      confirmationCandidate: candidateId,
      template: def,
      attachments,
      review: v.reviewId,
      reviewer: v.checkedBy,
      checkedAt: v.checkedAt,
    });
    const sourceHash = hash(source);
    tx.create(route, {
      ...binding,
      id,
      candidateId,
      claim: plan.claim,
      route: plan.route,
      reviewId: v.reviewId,
      checkedAt: v.checkedAt,
      sourceHash,
      formHash: policy.formHash,
      fingerprint: l.fingerprint,
      amount: v.amount,
      status: "reserved",
      created: t,
    });
    if (needs) {
      tx.create("archiveSignDocs/" + id, {
        id,
        key,
        studio: r.studioId,
        order,
        recipient: r.memberName[0] + "**",
        title: def.title,
        source,
        kind: "instructor",
        sourceHash,
        status: "ready",
        created: t,
        delivery: "none",
        log: [
          { time: t, action: "통합 예약 안내 발급", actor: policy.approvedBy },
        ],
      });
      tx.update(p.job, { status: "archive_reserved", archiveSign: id });
      tx.update(p.registration, {
        archiveSign: { id, status: "ready", delivery: "none" },
      });
    }
    tx.update("alimtalkCandidates/" + candidateId, {
      combinedClaim: plan.claim,
    });
    return { route: plan.route, applied: true };
  });
}
