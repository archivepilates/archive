import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alimtalk, manager } from "./firebase.mjs";
import { hash } from "./pilot.mjs";
import { demo } from "./demo.mjs";
const draft = JSON.parse(
  readFileSync(new URL("./template/signup-v3.json", import.meta.url)),
);
test("Firebase 관리자 및 세션 취소 확인", async () => {
  const auth = {
    verifyIdToken: async (_, revoked) => {
      assert.equal(revoked, true);
      return { uid: "u", auth_time: 10 };
    },
  };
  const staff = {
    uid: "u",
    studioId: "5330",
    active: true,
    role: "manager",
    coreAuthAfter: 9,
  };
  const db = {
    collection: () => db,
    where: () => db,
    limit: () => db,
    get: async () => ({ size: 1, docs: [{ data: () => staff }] }),
  };
  const login = () => manager(auth, db, "Bearer demo");
  assert.equal((await login()).manager, true);
  staff.coreAuthAfter = 11;
  await assert.rejects(login());
  staff.coreAuthAfter = 0;
  staff.role = "instructor";
  await assert.rejects(login());
});
test("알림톡 승인, URL, 이미지, 시간, 대체문자 금지", async () => {
  const btn = draft.buttons[0];
  const signup = {
    channelId: "sample",
    templateId: "signup",
    imageId: "fake",
    bannerHash: hash(
      readFileSync(new URL("./template/banner-v4.png", import.meta.url)),
    ),
  };
  const state = {
    ...draft,
    ...signup,
    source: "solapi",
    templateCode: "signup",
    buttons: [
      {
        type: "WL",
        name: btn.buttonName,
        mobileUrl: btn.linkMo,
        desktopUrl: btn.linkPc,
      },
    ],
  };
  const sent = [];
  let now = Date.parse("2027-01-01T03:00Z");
  const send = alimtalk({
    signup,

    approvedTemplate: async () => ({ approved: true, state }),
    authorize: async () => true,
    now: () => now,
    submit: async (b) => {
      sent.push(b);
      return { messageList: [{ messageId: "fake" }] };
    },
  });
  const row = {
    phone: "01000000001",
    id: "mock",
    link: "token",
    until: now + 86400000,
    op: "send",
    date: "2027-01-10",
  };
  assert.ok((await send({ ...row, op: "otp" })).neverSubmitted);
  assert.ok((await send(row)).accepted);
  const k = sent[0].messages[0].kakaoOptions;
  assert.equal(k.disableSms, true);
  assert.equal(
    new URL(btn.linkMo.replace("#{서명키}", k.variables["#{서명키}"])).hash,
    "#v1.mock.token",
  );
  now += 11 * 3600000;
  assert.ok((await send(row)).neverSubmitted);
  now -= 11 * 3600000;
  state.content += "!";
  assert.ok((await send(row)).neverSubmitted);
  assert.equal(sent.length, 1);
});
test("기본 비활성화, 미승인, 만료된 원천 대조 차단", async () => {
  for (const options of [{ enabled: false }, { approved: "wrong" }])
    await assert.rejects(demo(options).admin("create", { key: "sample1" }));
  const d = demo();
  const { id } = await d.admin("create", { key: "sample1" });
  d.advance(300000);
  await assert.rejects(d.admin("send", { id }));
  assert.equal(d.inbox.length, 0);
});
test("SOLAPI 제출 결과 불명 시 재시도 및 문자 대체 금지", async () => {
  const { singleSubmission } = await import("./solapi.mjs");
  let attempts = 0;
  const submit = singleSubmission({
    key: "sample",
    apiSecret: "sample",
    fetcher: async () => {
      attempts++;
      throw Error("lost receipt");
    },
  });
  const data = {
    messages: [{ type: "ATA", kakaoOptions: { disableSms: true } }],
    allowDuplicates: false,
    strict: true,
  };
  await assert.rejects(submit(data), /lost receipt/);
  data.messages[0].kakaoOptions.disableSms = false;
  await assert.rejects(submit(data));
  assert.equal(attempts, 1);
});
