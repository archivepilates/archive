import { inspectSignup } from "./instructorSign";
import { createHash, randomBytes } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import spec from "./combinedTemplate.json";
const templateId = "KA01TP261224083550357lGLOcldpjNu";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function guard(ok: unknown): asserts ok {
  if (!ok) throw Error("통합 예약 안내 승인·원천·발송 이력을 확인하세요.");
}
export function approvedCombined(t: any, channel: string) {
  guard(
    channel &&
      t?.channelId === channel &&
      t.templateId === templateId &&
      t.status === "APPROVED" &&
      t.buttons?.length === 3,
  );
  for (const k of ["name", "messageType", "emphasizeType", "content", "categoryCode", "imageId"] as const)
    guard(t[k] === spec[k]);
  spec.buttons.forEach((btn, i) => {
    const actual = t.buttons[i];
    for (const [k, v] of Object.entries(btn)) guard(actual?.[k] === v);
    guard(Boolean(actual.targetOut) === Boolean(btn.targetOut));
  });
}
type Input = {
  db: Firestore;
  c: any;
  channel: string;
  authorization: () => string;
  variables: Record<string, string>;
  windowCheck: () => void;
  request?: typeof fetch;
  now?: () => number;
};
export async function sendCombined({
  db,
  c,
  channel,
  authorization,
  variables,
  windowCheck,
  request = fetch,
  now = Date.now,
}: Input) {
  const key = c.payload?.registrationId;
  guard(
    /^ilr_[a-f0-9]{24}$/.test(key) &&
      c.queueLeaseId &&
      c.attempts === 0 &&
      c.maxAttempts === 1 &&
      c.type === "instructor_lesson_confirmation" &&
      c.payload.firstConfirmationPolicy &&
      !c.payload.attendeeResolutionKey,
  );
  const ref = db.doc("archiveSignRoutes/" + key);
  const remote = await request("https://api.solapi.com/kakao/v2/templates/" + templateId, {
    headers: { Authorization: authorization() },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  guard(remote.ok);
  approvedCombined(await remote.json(), channel);
  const vars: Record<string, string> = {};
  for (const k of ["#{이름}", "#{수업일}", "#{수업시간}", "#{수업구성}", "#{관리번호}"]) {
    guard(variables[k]?.trim());
    vars[k] = variables[k];
  }
  guard(
    vars["#{이름}"] === c.memberName &&
      vars["#{관리번호}"] === c.payload.managementNumber &&
      vars["#{수업일}"] === c.payload.lessonDateText &&
      vars["#{수업시간}"] === c.payload.lessonTimeText &&
      vars["#{수업구성}"] === c.payload.lessonComposition,
  );
  // 52 fixed URL characters + 24 route digits + dot + 22 base64url
  // characters. The locator is not a credential. Keep 128 independent random bits.
  const compact = key.slice(4) + "." + randomBytes(16).toString("base64url");
  const secret = digest(compact),
    attempt = randomBytes(24).toString("hex");
  const values: Record<string,string> = { ...vars, "#{서명키}": compact };
  for (const btn of spec.buttons) {
    for (const raw of [btn.linkMo,btn.linkPc]) {
      const url = raw.replace(/#\{[^}]+\}/g, k => values[k] || "");
      guard(url.length <= 100 && /^[\x21-\x7e]+$/.test(url));
    }
  }
  windowCheck();
  const reserved = await db.runTransaction(async (tx) => {
    const read = async (path: string) => (await tx.get(db.doc(path))).data();
    const a = (await tx.get(ref)).data();
    guard(
      a &&
        a.status === "reserved" &&
        a.candidateId === c.candidateId &&
        a.registrationId === key &&
        a.claim === c.combinedClaim &&
        a.recipientHash === digest(c.memberPhone) &&
        a.memberId === c.memberId &&
        a.studioId === c.studioId &&
        a.ticketId === c.payload.ticketId &&
        a.lessonDate === c.payload.lessonDate &&
        a.id === digest(a.orderNo),
    );
    const target = db.doc((a.route === "sign" ? "archiveSignDocs/" : "archiveSignCompletedLinks/") + a.id);
    const [live, r, j, v, p, locked, send, l, prior] = await Promise.all(
      [
        "alimtalkCandidates/" + c.candidateId,
        "instructorLessonRegistrations/" + key,
        "eformsignInstructorMemberJobs/" + key,
        "archiveSignChecks/" + key,
        "archiveSignPolicy/combined",
        "instructorLessonConfirmationTransports/" + key,
        "alimtalkSends/" + c.candidateId,
        "imwebInstructorLessonOrders/imweb_" + a.orderNo,
        target.path,
      ].map(read),
    );
    const t = now();
    const automatic = a.mode === "instructor-v1";
    if (automatic) {
      const check = await inspectSignup(tx, db, c, true, t, a);
      guard(check.kind === "combined" && p?.channelId === channel && p?.templateId === templateId);
    } else {
      guard(
        p &&
          p.enabled === true &&
          p.cutoff <= t &&
          p.expires > t &&
          p.allowedOrderHashes?.includes(a.id) &&
          p.formHash === a.formHash &&
          p.channelId === channel &&
          p.templateId === templateId,
      );
      guard(
        v &&
          v.reviewId === a.reviewId &&
          v.checkedAt === a.checkedAt &&
          t >= a.checkedAt &&
          t - a.checkedAt <= 300000 &&
          v.verified === true &&
          v.uniqueRecipient === true &&
          v.historyComplete === true &&
          v.cancelled === false &&
          v.eligible === true &&
          v.pendingMatches === 0 &&
          !v.otherClaims &&
          v.reservationDelivery === "never" &&
          v.standaloneDelivery === "never" &&
          v.legacyClaim === "clear",
      );
    }
    guard(
      l &&
        l.status === "queued" &&
        l.orderNo === a.orderNo &&
        l.registrationId === key &&
        l.fingerprint === a.fingerprint &&
        l.paymentAmount === a.amount &&
        !l.attendeeResolution &&
        !l.registrationIds?.length,
    );
    guard(
      live?.queueLeaseId === c.queueLeaseId &&
        live?.status === "processing" &&
        live?.combinedClaim === a.claim &&
        live?.attempts === 0 &&
        !live?.sentAt &&
        !send &&
        locked?.candidateId === c.candidateId &&
        locked?.leaseId === c.queueLeaseId,
    );
    guard(
      r &&
        r.evidence?.confirmationCandidateId === c.candidateId &&
        !r.evidence.confirmationSolapiMessageId &&
        r.evidence.studiomateMemberId === a.memberId &&
        r.evidence.ticketId === a.ticketId &&
        r.externalOrder?.orderNo === a.orderNo &&
        r.memberPhone === c.memberPhone &&
        r.memberName === c.memberName &&
        r.lessonDate === a.lessonDate &&
        !r.cancellation &&
        !r.cancellationJobId &&
        !r.refunded &&
        !r.refund &&
        !r.externalOrderReviewRequired &&
        !/cancel|refund|reject/.test(r.status),
    );
    const link = digest(a.id + "." + a.sourceHash + "." + secret);
    const patch = {
      link,
      attempt,
      until: t + 86400000,
      status: "sending",
      delivery: "pending",
      generation: 1,
      linkFormat: "combined-v2",
    };
    if (a.route === "sign") {
      guard(
        (automatic || (v?.history === "none" && v.previous === null)) &&
          r.archiveSign?.id === a.id &&
          j?.archiveSign === a.id &&
          j?.status === "archive_reserved" &&
          !j?.documentId &&
          !j?.claimToken &&
          !j?.sendClickedAt &&
          !j?.externalEffectStarted &&
          !r.evidence.eformsignDocumentId,
      );
      guard(prior?.status === "ready" && prior?.sourceHash === a.sourceHash && digest(prior!.source) === a.sourceHash);
      tx.update(target, { ...patch, log: [...prior!.log, { time: t, actor: "queue", action: "통합 발송 선점" }] });
    } else {
      guard(
        a.route === "completed" &&
          !prior &&
          !j &&
          (automatic ||
            (v?.history === "completed" &&
              v.previous?.memberId === c.memberId &&
              v.previous?.validForLesson === true &&
              v.previous?.revoked === false &&
              v.previous?.status === "done")),
      );
      tx.create(target, { ...patch, sourceHash: a.sourceHash, key, memberId: a.memberId, order: a.orderNo });
    }
    tx.update(ref, { status: "sending", attempt, started: t, templateId });
    return { id: a.id, target, sign: a.route === "sign" };
  });
  let messageId = "";
  try {
    const body = {
      messages: [
        {
          to: c.memberPhone,
          type: "ATA",
          kakaoOptions: {
            pfId: channel,
            templateId,
            disableSms: true,
            variables: values,
          },
        },
      ],
      strict: true,
      allowDuplicates: false,
      showMessageList: true,
    };
    const headers = { Authorization: authorization(), "Content-Type": "application/json" };
    windowCheck();
    const response = await request("https://api.solapi.com/messages/v4/send-many/detail", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const result = (await response.json()) as any;
    const msg = result.messageList?.[0];
    if (
      response.ok &&
      !result.failedMessageList?.length &&
      result.messageList?.length === 1 &&
      typeof msg?.messageId === "string" &&
      /^[A-Za-z0-9_-]{1,100}$/.test(msg.messageId) &&
      !msg.messageId.includes(secret) && !msg.messageId.includes(compact.split(".")[1]) &&
      (!msg.to || msg.to === c.memberPhone) &&
      (!msg.statusCode || /^(2|3|4000$)/.test(String(msg.statusCode)))
    )
      messageId = msg.messageId;
  } catch {
    /* No provider body, URL or token may reach queue logs. */
  }
  await db.runTransaction(async (tx) => {
    const item = (await tx.get(reserved.target)).data(),
      a = (await tx.get(ref)).data();
    guard(
      item &&
        a &&
        item.attempt === attempt &&
        item.status === "sending" &&
        a.attempt === attempt &&
        a.status === "sending",
    );
    const status = messageId ? "sent" : "unknown",
      delivery = messageId ? "accepted" : "unknown",
      time = now();
    const patch = { status, delivery, messageId };
    tx.update(ref, { ...patch, updated: time });
    tx.update(reserved.target, {
      ...patch,
      ...(reserved.sign
        ? { log: [...item.log, { time, action: "통합 안내 " + delivery + " " + messageId, actor: "queue" }] }
        : {}),
    });
    if (reserved.sign)
      tx.update(db.doc("instructorLessonRegistrations/" + key), {
        archiveSign: { id: reserved.id, status, delivery },
        "steps.eformsign.status": messageId ? "sent" : "review_required",
        "steps.eformsign.detail": messageId
          ? "통합 알림톡 접수 · 전자서명 대기"
          : "통합 알림톡 결과 불명 · 재발송 금지",
      });
  });
  if (!messageId) throw Error("통합 알림톡 접수 불명 · 재발송 금지");
  return { messageId, variables: vars, providerTemplateCode: templateId };
}
