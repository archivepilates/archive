import test from "node:test";
import assert from "node:assert/strict";
import { demo, manager } from "./demo.mjs";
import { validate } from "./evidence.mjs";
import { paths } from "./pilot.mjs";
const key = "sample1",
  p = paths(key);
async function start(d = demo()) {
  const { id } = await d.admin("create", { key });
  await d.admin("send", { id });
  return { ...d, id, link: d.inbox[0]?.link };
}
async function verified() {
  const d = await start(),
    { id, link, api } = d;
  const req = { op: "open", id, link };
  const two = await Promise.allSettled([api(req), api(req)]);
  assert.equal(two.filter((x) => x.status === "fulfilled").length, 1);
  const { session, sourceHash } = two.find((x) => x.value).value;
  return {
    ...d,
    sign: {
      op: "sign",
      id,
      session,
      sourceHash,
      answers: {
        birth: "1990-01-01",
        affiliation: "가상센터",
        signer: "가상회원1",
        web: "동의",
        media: "동의",
        personal: "동의",
      },
      ink: [
        [
          [4, 5],
          [44, 16],
        ],
      ],
      consent: true,
      privacy: true,
    },
  };
}
test("두 탭 · 완료 재시도 · 증빙과 등록 · PDF 변조", async () => {
  const { api, admin, id, sign, keys, db } = await verified();
  await assert.rejects(api({ ...sign, privacy: false }));
  await assert.rejects(api({ ...sign, sourceHash: "x" }));
  await Promise.all([api(sign), api(sign)]);
  const b = await admin("download", { id });
  assert.equal(
    validate(b, keys.publicKey, id).log.filter((e) =>
      e.action.includes("동의 완료"),
    ).length,
    1,
  );
  assert.throws(() => validate({ ...b, pdf: "abc" }, keys.publicKey, id));
  assert.throws(() =>
    validate(
      { ...b, manifest: b.manifest.replace("1990", "1989") },
      keys.publicKey,
      id,
    ),
  );
  await assert.rejects(admin("cancel", { id }));
  assert.equal(
    (await db.run((tx) => tx.get(p.registration))).archiveSign.status,
    "done",
  );
});
test("권한 · 원천 변경 · 이전 발송 흔적 차단", async () => {
  for (const user of [
    null,
    { ...manager, manager: false },
    { ...manager, studio: "other" },
  ])
    await assert.rejects(demo().api({ op: "list" }, user));
  for (const [path, patch] of [
    [p.job, { sentAt: 1 }],
    [p.job, { status: "processing" }],
    [p.proof, { ticketId: "other" }],
    [p.proof, { pendingMatches: 1 }],
    [p.proof, { uniquePhone: false }],
    [p.proof, { memberId: "wrong" }],
    [p.registration, { externalOrder: { orderNo: "different" } }],
  ]) {
    const d = demo();
    await d.db.run((tx) => tx.update(path, patch));
    await assert.rejects(d.admin("create", { key }));
  }
});
test("동시 요청과 네트워크 재시도에도 발급·접수 한 번", async () => {
  const { admin, inbox, db } = demo();
  const results = await Promise.allSettled([
    admin("create", { key }),
    admin("create", { key }),
  ]);
  assert.equal(results.filter((x) => x.value).length, 1);
  const id = results.find((x) => x.value).value.id;
  await Promise.allSettled([admin("send", { id }), admin("send", { id })]);
  await assert.rejects(admin("send", { id }));
  assert.equal(inbox.length, 1);
  assert.equal(
    (await db.run((tx) => tx.get(p.job))).status,
    "archive_reserved",
  );
});
test("링크 만료 · 인증번호 미사용 · 거절 · 취소", async () => {
  const { id, link, api, advance, inbox } = await start();
  for (const op of ["otp", "verify"])
    await assert.rejects(api({ op, id, link }));
  assert.equal(inbox.length, 1);
  advance(86400000);
  await assert.rejects(api({ op: "open", id, link }), /만료/);
  for (const op of ["withdraw", "cancel"]) {
    const d = await verified();
    if (op === "withdraw") await d.api({ ...d.sign, op });
    else await d.admin(op, { id: d.id });
    await assert.rejects(d.api(d.sign));
  }
});
test("미접수만 복구 · 불명 결과 잠금", async () => {
  let count = 0;
  const d = await start(
    demo({
      transport: async () => {
        if (!count++) return { neverSubmitted: true };
        throw Error("timeout");
      },
    }),
  );
  assert.equal((await d.admin("send", { id: d.id })).status, "unknown");
  await assert.rejects(d.admin("send", { id: d.id }));
  assert.equal(count, 2);
});
import { reconcile } from "./recovery.mjs";
test("결과 불명은 독립된 영수증 대조 후 접수 복구, 재발송 금지", async () => {
  const d = await start(
    demo({
      transport: async () => {
        throw Error("timeout");
      },
    }),
  );
  const { id, db } = d;
  await assert.rejects(reconcile(db, id, manager));
  const { attempt, sourceHash } = await db.run((tx) =>
    tx.get("archiveSignDocs/" + id),
  );
  await db.run((tx) =>
    tx.create("archiveSignReceipts/" + id, {
      id,
      attempt,
      sourceHash,
      checkedBy: "other",
      checkedAt: Date.now(),
      messageId: "mock",
      result: "accepted",
      recipientVerified: true,
      templateVerified: true,
    }),
  );
  assert.equal(await reconcile(db, id, manager), "sent");
  await assert.rejects(d.admin("send", { id }));
});
import { ledgerPath } from "./pilot.mjs";
test("서명 직전 결제 원장 변경 시 완료 금지", async () => {
  const d = await verified();
  await d.db.run((tx) =>
    tx.update(ledgerPath("TEST-0001"), { status: "review_required" }),
  );
  await assert.rejects(d.api(d.sign));
  await assert.rejects(d.admin("download", { id: d.id }));
});
test("서명 세션 만료 · 타 문서 접근 금지", async () => {
  const a = await verified();
  const other = await a.admin("create", { key: "sample2" });
  await assert.rejects(a.api({ ...a.sign, id: other.id }));
  a.advance(900000);
  await assert.rejects(a.api(a.sign));
  assert.equal((await a.admin("detail", { id: a.id })).status, "expired");
});
test("전화·발급 일치만으로 회원 상태 미확인 건을 발급하지 않음", async () => {
  const d = demo();
  await d.db.run(async (tx) => tx.update(p.proof, { scopeVerified: false }));
  await assert.rejects(d.admin("create", { key }));
  assert.equal(d.inbox.length, 0);
});
test("문서별 전용 링크·세션 격리 및 미리보기 비소비", async () => {
  const d = await start();
  const second = await d.admin("create", { key: "sample2" });
  await d.admin("send", { id: second.id });
  assert.match(d.link, /^[0-9a-f]{64}$/);
  assert.notEqual(d.link, d.inbox[1].link);
  const saved = await d.db.run((tx) => tx.get("archiveSignDocs/" + d.id));
  assert(!JSON.stringify(saved).includes(d.link));
  for (const [id, link] of [
    [second.id, d.link],
    [d.id, d.inbox[1].link],
    [d.id, ""],
    [d.id, d.link + "x"],
  ])
    await assert.rejects(d.api({ op: "open", id, link }));
  const view = await d.api({ op: "open", id: d.id, link: d.link });
  assert(!JSON.stringify(view).match(/01000000001|가상회원1|TEST-0001/));
  await assert.rejects(d.api({ op: "open", id: d.id, link: d.link }));
  await assert.rejects(
    d.api({ op: "copy", id: second.id, session: view.session }),
  );
  assert.equal(d.inbox.length, 2);
});
test("링크 폐기 후 기존 세션·과거 발송 요청 무효화, 재대조한 새 링크만 허용", async () => {
  const d = await verified(),
    { id } = d;
  await assert.rejects(
    d.api({ op: "rotate", id, generation: 1, confirm: true }),
  );
  await d.admin("rotate", { id, generation: 1, confirm: true });
  await assert.rejects(d.api(d.sign));
  await assert.rejects(d.api({ op: "open", id, link: d.link }));
  await assert.rejects(d.admin("send", { id, generation: 1 }));
  assert.equal(d.inbox.length, 1);
  await d.db.run((tx) => tx.update(p.proof, { reviewId: "test-renew" }));
  await assert.rejects(d.admin("send", { id }));
  await d.admin("send", { id, generation: 1 });
  await assert.rejects(d.admin("rotate", { id, generation: 1, confirm: true }));
  await assert.rejects(d.api({ op: "open", id, link: d.link }));
  const r = await d.api({ op: "open", id, link: d.inbox[1].link });
  await assert.rejects(d.api(d.sign));
  assert.equal((await d.api({ ...d.sign, session: r.session })).status, "done");
});
test("실험 모드 밖 환불·인사·보호자 직접 서명 차단", async () => {
  const d = demo({ syntheticContracts: false });
  for (const key of ["case-refund", "case-employment", "case-kids"])
    await assert.rejects(d.admin("create", { key }));
});
test("회원 원천 변경 시 링크를 가지고 있어도 열람 거부", async () => {
  const d = await start();
  await d.db.run((tx) =>
    tx.update(p.registration, { memberPhone: "01000000002" }),
  );
  await assert.rejects(d.api({ op: "open", id: d.id, link: d.link }));
});
import { PDFDocument } from "pdf-lib";
test("강사회원 원본 누락 시 문서를 생성하지 않음", async () => {
  const d = demo({ loadPages: () => [] });
  await assert.rejects(d.admin("create", { key }), /원본 3쪽/);
  assert.equal(d.inbox.length, 0);
});
test("원본 세 쪽에 직접 기록 · 선택 항목 공란과 긴 주소 · 임의 필드 및 미동의 거부", async () => {
  for (const optional of [
    {},
    { experience: "12년", address: "가".repeat(64) },
  ]) {
    const d = await verified();
    const send = (patch) =>
      d.api({ ...d.sign, answers: { ...d.sign.answers, ...patch } });
    for (const patch of [
      { amount: "0" },
      { phone: "000" },
      { address: "가".repeat(65) },
      { media: "미동의" },
      { personal: "미동의" },
      { signer: "다른회원" },
    ])
      await assert.rejects(send(patch));
    await send(optional);
    const bundle = await d.admin("download", { id: d.id });
    const m = validate(bundle, d.keys.publicKey, d.id);
    const pdf = await PDFDocument.load(Buffer.from(bundle.pdf, "base64"));
    assert.equal(pdf.getPageCount(), 3);
    assert.equal(m.source.attachments.length, 3);
    assert.equal(m.answers.address, optional.address);
    assert.deepEqual(
      m.source.template.layout.boxes.signature,
      [2, 527, 365, 118, 32],
    );
    for (const [n, x, y, w, h] of Object.values(m.source.template.layout.boxes))
      assert(
        n >= 0 && n < 3 && x >= 0 && x + w <= 777 && y >= 0 && y + h <= 1100,
      );
  }
});
