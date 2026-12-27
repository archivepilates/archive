import { layout } from "./instructor-layout.mjs";
import { createHash } from "node:crypto";
export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const check = (
  ok,
  message = "요청 권한 또는 문서 상태를 확인하세요.",
) => {
  if (!ok) throw new Error(message);
};
export const pilotHashes = [
  "492861e6b07906ec0b95e4b53eb7ca971b89b2fbe238ddc2ff23075b442422d6",
  "3ece7cb154df78d65c165cf5909677caffceb6636ff05884017174e3659fd326",
];
export const paths = (key) => ({
  registration: "instructorLessonRegistrations/" + key,
  job: "eformsignInstructorMemberJobs/" + key,
  proof: "archiveSignChecks/" + key,
});
export const ledgerPath = (order) =>
  "imwebInstructorLessonOrders/imweb_" + order.replace(/[^0-9]/g, "");
export async function verifyLedger(tx, source) {
  const row = await tx.get(ledgerPath(source.order));
  check(
    row?.status === "queued" &&
      !row.attendeeResolution &&
      !row.registrationIds?.length &&
      row.registrationId === source.key &&
      row.orderNo === source.order &&
      row.itemNo === source.itemNo &&
      row.paymentAmount === source.amount &&
      row.fingerprint === source.fingerprint &&
      /^[0-9a-f]{64}$/.test(row.fingerprint),
    "결제 원장 변경 또는 중복 연결",
  );
}
export const template = {
  kind: "instructor",
  title: "강사회원 가입서",
  version: "draft-31-inline-1",
  layout,
  terms:
    "강사레슨 이용을 위해 강사회원 가입을 신청합니다. 아래 수강일과 상품, 결제금액을 확인했습니다.",
  consent: "본인은 위 내용을 읽고 본인 의사로 전자서명에 동의합니다.",
  privacy:
    "가입 신청과 서명 기록 보존을 위해 성명, 연락처, 생년월일과 서명 기록을 이용합니다. 동의를 거부하면 온라인 신청을 진행할 수 없습니다. 보관기간은 운영 전 확정해야 합니다.",
  fields: {
    birth: "생년월일",
    affiliation: "소속센터",
    experience: "강사 경력",
    address: "주소",
    web: "공식 홈페이지 가입 완료",
    media: "필수 촬영 및 강의 콘텐츠 제작·판매·소개 활용 동의",
    personal: "개인정보 수집·이용 동의",
    signer: "성명",
  },
  checks: ["web", "media", "personal"],
  dates: ["birth"],
  signatures: ["서명"],
  roles: ["issuer", "recipient"],
};
const effects = [
  "externalEffectStarted",
  "effectStartedAt",
  "sendStartedAt",
  "sendClickedAt",
  "sentAt",
  "documentId",
  "documentUrl",
  "providerMessageId",
  "completedAt",
  "claimToken",
];
export async function preflight(
  tx,
  key,
  now,
  allowed = pilotHashes,
  owned = false,
) {
  check(typeof key === "string" && /^[\w.-]{1,180}$/.test(key));
  const p = paths(key);
  const [r, j, v] = await Promise.all(Object.values(p).map(tx.get));
  const e = r?.evidence,
    order = r?.externalOrder?.orderNo;
  check(
    r &&
      j &&
      v &&
      typeof order === "string" &&
      allowed.includes(hash(order)) &&
      r.registrationId === key &&
      r.source?.type === "imweb_paid_order" &&
      r.source.sourceId === order &&
      v.itemNo &&
      v.itemNo === r.source.itemNo &&
      v.itemNo === r.externalOrder.itemNo &&
      v.siteCode &&
      v.siteCode === r.source.siteCode &&
      j.registrationId === key &&
      r.mode === "new_member",
    "대상 주문 또는 원천 확인 필요",
  );
  check(
    v.registrationId === key &&
      v.orderNo === order &&
      v.studioId === r.studioId &&
      r.studioId === "5330" &&
      j.studioId === r.studioId &&
      v.memberId &&
      v.memberId === e?.studiomateMemberId &&
      v.memberId === j.studiomateMemberId &&
      v.ticketId &&
      v.ticketId === e.ticketId &&
      v.memberPhone === j.memberPhone &&
      v.memberPhone === r.memberPhone &&
      /^010\d{8}$/.test(v.memberPhone) &&
      v.memberName &&
      v.memberName === j.memberName &&
      v.memberName === r.memberName &&
      v.uniquePhone === true &&
      v.scopeVerified === true,
    "회원·발급 불일치",
  );
  check(
    v.lessonDate === "2027-01-10" &&
      v.lessonDate === r.lessonDate &&
      v.lessonDate === j.lessonDate &&
      v.amount === 80000 &&
      v.amount === (j.ticketPrice || j.paymentAmount) &&
      v.ticketName &&
      v.ticketName === j.ticketName &&
      v.paid === true &&
      v.seat === true &&
      v.eligible === true &&
      r.operatorChecks?.paymentConfirmed === true &&
      r.operatorChecks.seatConfirmed === true &&
      r.externalOrder.paidAmount === v.amount &&
      r.ticketPrice === v.amount &&
      r.ticketName === v.ticketName &&
      r.steps?.member?.status === "verified" &&
      r.steps.ticket?.status === "verified" &&
      e.confirmationSolapiMessageId &&
      v.confirmationId === e.confirmationSolapiMessageId &&
      r.steps.confirmation?.status === "verified" &&
      e.confirmationCandidateId &&
      !r.refund &&
      !r.refunded &&
      !r.cancellationJobId &&
      !r.externalEffectStarted &&
      !r.effectStartedAt &&
      !r.cancellation &&
      !r.externalOrderReviewRequired &&
      [
        "action_required",
        "waiting_signature",
        "processing",
        "confirmation_pending",
        "memo_pending",
      ].includes(r.status),
    "결제·좌석·안내 원천 확인 필요",
  );
  check(
    v.pendingMatches === 0 &&
      v.completedMatches === 0 &&
      v.otherClaims === 0 &&
      Number.isSafeInteger(v.checkedAt) &&
      v.checkedAt <= now &&
      now - v.checkedAt < 300000 &&
      v.checkedBy &&
      v.reviewId,
    "문서함과 발급 이력을 다시 대조하세요.",
  );
  check(
    !effects.some((k) => j[k]) &&
      !e.eformsignDocumentId &&
      !["sent", "verified", "waiting_completion"].includes(
        r.steps.eformsign?.status,
      ) &&
      (owned
        ? j.status === "archive_reserved" &&
          j.archiveSign === hash(order) &&
          r.archiveSign?.id === hash(order)
        : ["pending", "retry", "failed", "review_required"].includes(
            j.status,
          ) &&
          !r.archiveSign &&
          !j.archiveSign),
    "기존 발송 또는 점유 확인 필요",
  );
  await verifyLedger(tx, {
    key,
    order,
    itemNo: v.itemNo,
    amount: v.amount,
    fingerprint: v.fingerprint,
  });
  const id = hash(order);
  if (!owned)
    check(!(await tx.get("archiveSignDocs/" + id)), "이미 발급된 주문입니다.");
  return {
    id,
    key,
    studio: r.studioId,
    order,
    fingerprint: v.fingerprint,
    name: v.memberName,
    phone: v.memberPhone,
    memberId: v.memberId,
    ticketId: v.ticketId,
    itemNo: v.itemNo,
    siteCode: v.siteCode,
    product: v.ticketName,
    date: v.lessonDate,
    amount: v.amount,
    confirmation: v.confirmationId,
  };
}
