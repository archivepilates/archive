import assert from "node:assert/strict";
import test from "node:test";
import {
  originalHash,
  updatedHash,
  signupVersion,
} from "../../firebase/kangsain-functions/functions/src/alimtalk/instructorSignVersion";
import { signupCutover } from "../lib/archive-sign-cutover.mjs";
import master from "../../firebase/kangsain-functions/functions/src/alimtalk/instructorSignForm.json";
const T = Date.parse("2026-12-30T02:53:57.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const stamp = (ms: number) => ({ toMillis: () => ms });
const old = "31-inline-1",
  next = "31-inline-2";
const policy = {
  enabled: true,
  mode: "instructor-v1",
  activatedAt: stamp(T - 86400000),
  formHash: originalHash,
};
const termsRevision = {
  version: next,
  previousFormHash: originalHash,
  formHash: updatedHash,
  holdFrom: stamp(T - 2000),
  publishedAt: stamp(T - 1000),
  state: "approved",
};
const live = { ...policy, termsRevision };
const orderNo = "209901010000001";
function sample(applied = T, paid = T) {
  const r: any = {
    registrationId: "test",
    mode: "new_member",
    studioId: "5330",
    createdAt: stamp(T + 5000),
    externalOrder: { orderNo, paymentCompleteTime: iso(paid) },
    source: { type: "imweb_paid_order" },
  };
  r.archiveSignFlow = signupCutover(r, policy, false, {
    orderNo,
    wtime: iso(applied),
    payments: [
      {
        paymentStatus: "PAYMENT_COMPLETE",
        isCancel: "N",
        paymentCompleteTime: iso(paid),
      },
    ],
  });
  return r;
}
const choose = (r: any, p: any = live) => {
  const x = signupVersion(p, r, T + 10000);
  return !x || x === "wait" ? x : x.formBundle.form.version;
};
test("approved hashes and clause scope are exact", () => {
  assert.equal(
    originalHash,
    "78ac84d0bf354b519653e66e5d4834fb399a50a5bcb9051ffb0e3d74eae26340",
  );
  assert.equal(
    updatedHash,
    "e3dd8d21740b4aa594a560f706d3fb3c7feca7966891b407f3b1a47b71f15e17",
  );
  const result: any = signupVersion(live, sample(), T + 6000);
  const { version, cancellation, ...rest } = result.formBundle.form;
  assert.deepEqual({ ...rest, version: old }, master.form);
  assert.deepEqual(cancellation, [
    "수업일 7일 전 23:59(한국 시간)까지 전액 환불 및 일정 변경이 가능합니다.",
    "수업일 6일 전부터는 원칙적으로 환불 및 일정 변경이 불가합니다.",
    "관계 법령에 따른 청약철회·환불 권리는 제한하지 않습니다.",
  ]);
  assert.deepEqual(result.termsBinding, {
    effective: T,
    paid: T,
    applied: T,
    formHash: updatedHash,
  });
  assert.deepEqual(
    result.formBundle.attachments.map(
      (h: string, i: number) => h === master.attachments[i],
    ),
    [true, false, true],
  );
});
for (const [order, paid, expected] of [
  [-2002, -2001, old],
  [-2001, 0, old],
  [-2000, 0, null],
  [-1693, 0, null],
  [-1000, 0, null],
  [-1, 0, null],
  [-1, 20, null],
  [0, 0, next],
  [0, 1, next],
  [1, 20, next],
  [0, -1, null],
  [1, 0, null],
  [-1000, -1000, null],
  [-2000, -2000, null],
] as const)
  test("publication offset " + order + "/" + paid + "ms", () =>
    assert.equal(choose(sample(T + order, T + paid)), expected),
  );
test("delayed registration, legacy unsigned and unapproved policy", () => {
  assert.equal(choose(sample(), policy), old);
  assert.equal(choose({ ...sample(), mode: "returning_member" }), old);
  assert.equal(choose({ ...sample(), createdAt: stamp(T - 1) }), null);
  const r = sample(T - 2002, T - 2001);
  delete r.archiveSignFlow.purchase;
  assert.equal(choose(r), old);
  assert.equal(choose(sample(), { ...live, formHash: updatedHash }), null);
});
test("stage holds only new payments without silently releasing the old version", () => {
  const stage = {
    ...live,
    termsRevision: { ...termsRevision, state: "staged" },
  };
  assert.equal(choose(sample(), stage), "wait");
  assert.equal(choose(sample(T - 1000, T - 1000), stage), "wait");
  assert.equal(choose(sample(T - 2002, T - 2001), stage), old);
});
for (const patch of [
  { state: "paused" },
  { version: "unknown" },
  { publishedAt: null },
  { formHash: "bad" },
  { previousFormHash: "bad" },
  { publishedAt: stamp(T - 2000) },
  { publishedAt: stamp(T + 12000) },
])
  test("invalid approval " + JSON.stringify(patch), () =>
    assert.equal(
      choose(sample(), {
        ...live,
        termsRevision: { ...termsRevision, ...patch },
      }),
      null,
    ),
  );
for (const patch of [
  { submittedAt: "2027-01-05T14:59:00" },
  { submittedAt: null },
  { orderNo: "wrong" },
  { paidAt: iso(T + 2) },
  { submittedAt: iso(T + 10001) },
])
  test("reject ambiguous proof " + JSON.stringify(patch), () => {
    const r = sample();
    Object.assign(r.archiveSignFlow.purchase, patch);
    assert.equal(choose(r), null);
  });
