import { sourceFingerprint } from "./contracts.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { demo, manager } from "./demo.mjs";
import { catalog, contractPaths } from "./contracts.mjs";
import { validate } from "./evidence.mjs";
import { alimtalk } from "./firebase.mjs";
import { hash } from "./pilot.mjs";
const drafts = JSON.parse(
  readFileSync(new URL("./template/contracts.json", import.meta.url)),
);
const image = readFileSync(new URL("./template/banner.png", import.meta.url));
for (const f of catalog.filter((f) => f.kind !== "instructor")) {
  test(f.title + " 발급자·수신자·첨부·중복·승인 채널 검증", async () => {
    const kind = f.kind,
      key = "case-" + kind;
    const spec = { templateId: "mock-" + kind, channelId: "sample" };
    const draft = drafts[kind],
      btn = draft.buttons[0],
      submitted = [];
    const state = {
      ...draft,
      channelId: spec.channelId,
      source: "solapi",
      templateCode: spec.templateId,
      buttons: [
        {
          name: btn.buttonName,
          type: btn.buttonType,
          mobileUrl: btn.linkMo,
          desktopUrl: btn.linkPc,
        },
      ],
    };
    const mock = alimtalk({
      otherTemplates: { [kind]: spec },

      now: () => Date.parse("2027-01-01T01:00Z"),
      approvedTemplate: async () => ({ approved: true, state }),
      authorize: async () => true,
      submit: async (body) => {
        submitted.push(body);
        return { messageList: [{ messageId: "mock" }] };
      },
    });
    let link,
      changed = false;
    const d = demo({
      loadPages: () =>
        Array(f.pages.length).fill(changed ? Buffer.from("tamper") : image),
      transport: async (m) => {
        link = m.link;
        return mock(m);
      },
    });
    const ordinary = { ...manager, scopes: [] };
    await assert.rejects(d.api({ op: "create", key }, ordinary));
    const { id } = await d.admin("create", { key });
    await assert.rejects(d.admin("create", { key }));
    await assert.rejects(d.api({ op: "detail", id }, ordinary));
    assert.equal((await d.api({ op: "list" }, ordinary)).length, 0);
    changed = true;
    await assert.rejects(d.admin("send", { id }));
    changed = false;
    await d.admin("send", { id });
    await assert.rejects(d.admin("send", { id }));
    assert.equal(submitted.length, 1);
    assert.equal(
      submitted[0].messages[0].kakaoOptions.templateId,
      spec.templateId,
    );

    const r = await d.api({ op: "open", id, link });
    const answers = Object.fromEntries(
      Object.keys(r.fields).map((k) => [
        k,
        r.checks.includes(k)
          ? "동의"
          : r.dates.includes(k)
            ? "1999-12-31"
            : k === "account"
              ? "000000000"
              : "TEST",
      ]),
    );
    const submit = {
      op: "sign",
      id,
      session: r.session,
      sourceHash: r.sourceHash,
      consent: true,
      privacy: true,
      otherInk: r.signatures.slice(1).map(() => [
        [
          [10, 25],
          [40, 55],
        ],
      ]),
      ink: [
        [
          [10, 20],
          [30, 75],
        ],
      ],
      answers,
    };
    for (const field of Object.keys(answers))
      await assert.rejects(
        d.api({ ...submit, answers: { ...answers, [field]: "" } }),
      );
    if (kind === "refund")
      await assert.rejects(
        d.api({ ...submit, answers: { ...answers, account: "wrong" } }),
      );
    changed = true;
    await assert.rejects(d.api(submit));
    changed = false;
    await d.api(submit);
    assert.equal((await d.admin("list"))[0].status, "done");
    const b = await d.admin("download", { id });
    assert.equal(
      validate(b, d.keys.publicKey, id).source.attachments.length,
      f.pages.length,
    );
    assert.ok(
      (await PDFDocument.load(Buffer.from(b.pdf, "base64"))).getPageCount() >
        f.pages.length,
    );
    assert.throws(() => validate({ ...b, pdf: "a" }, d.keys.publicKey, id));
  });
}
test("직인 승인 없는 회사 서명 차단", async () => {
  const d = demo(),
    key = "case-membership",
    p = contractPaths(key);
  await d.db.run(async (tx) => {
    const { source } = await tx.get(p.registration);
    source.authority.valid = false;
    tx.update(p.registration, { source });
    tx.update(p.proof, { fingerprint: sourceFingerprint(source) });
  });
  await assert.rejects(d.admin("create", { key }));
});
test("Firestore 맵 순서와 무관하게 서명권 원천 검증", () => {
  const a = { order: "test", issuer: { name: "TEST", date: "2026" } };
  assert.equal(
    sourceFingerprint(a),
    sourceFingerprint({
      issuer: { date: "2026", name: "TEST" },
      order: "test",
    }),
  );
  assert.notEqual(
    sourceFingerprint(a),
    sourceFingerprint({ ...a, order: "other" }),
  );
});
