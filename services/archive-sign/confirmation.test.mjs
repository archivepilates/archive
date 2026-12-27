import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { confirmationContract, confirmationPlan } from "./confirmation.mjs";
const order = {
  studioId: "5330",
  memberId: "sample-1",
  orderNo: "test-order",
  ticketId: "test-pass",
  registrationId: "sample-reg",
  lessonDate: "2030-01-10",
  source: "imweb_paid_order",
  recipientHash: "0".repeat(64),
};
const review = {
  ...order,
  checkedAt: 1000,
  verified: true,
  uniqueRecipient: true,
  eligible: true,
  cancelled: false,
  reservationDelivery: "never",
  standaloneDelivery: "never",
  legacyClaim: "clear",
  historyComplete: true,
  history: "none",
  previous: null,
};
const done = {
  ...review,
  history: "completed",
  previous: {
    verified: true,
    studioId: "5330",
    memberId: "sample-1",
    kind: "instructor",
    status: "done",
    validForLesson: true,
    revoked: false,
    provider: "eformsign",
    documentId: "sample-document",
  },
};
test("예약확정 통합본은 승인 전 사용 금지, 버튼과 링크 고정", () => {
  const t = {
    ...JSON.parse(
      readFileSync(new URL("./template/confirmation-v2.json", import.meta.url)),
    ),
    templateId: "KA01TP261224083550357lGLOcldpjNu",
    channelId: "synthetic",
    status: "INSPECTING",
  };
  assert.throws(() => confirmationContract(t, "synthetic"));
  t.status = "APPROVED";
  confirmationContract(t, "synthetic");
  t.buttons[2].linkMo = t.buttons[1].linkMo;
  assert.throws(() => confirmationContract(t, "synthetic"));
});
test("완료 이력은 문구만, 최초 작성은 서명 경로, 동일 예약 선점 키", () => {
  const first = confirmationPlan(order, review, 1001);
  assert.equal(first.route, "sign");
  assert.equal(first.standalone, false);
  for (const provider of ["eformsign", "archive"])
    assert.deepEqual(
      confirmationPlan(
        order,
        { ...done, previous: { ...done.previous, provider } },
        1001,
      ),
      {
        claim: first.claim,
        route: "completed",
        standalone: false,
        message: "이미 서명 완료된 가입서입니다.",
      },
    );
});
test("과거 발송·공유 전화·다른 회원·취소·불확실 이력 차단", () => {
  for (const d of [
    { reservationDelivery: "accepted" },
    { reservationDelivery: "unknown" },
    { standaloneDelivery: "sent" },
    { legacyClaim: "retry" },
    { uniqueRecipient: false },
    { historyComplete: false },
    { history: "unknown" },
    { cancelled: true },
    { ticketId: "other" },
    { previous: { ...done.previous, memberId: "other" } },
    { previous: { ...done.previous, revoked: true } },
    { previous: { ...done.previous, validForLesson: false } },
  ])
    assert.throws(() => confirmationPlan(order, { ...done, ...d }, 1001));
  assert.throws(() => confirmationPlan(order, review, 301001));
});
