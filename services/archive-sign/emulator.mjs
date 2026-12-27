import { singleSubmission } from "./solapi.mjs";
import { pinnedPages } from "./pages.mjs";
import { catalog } from "./contracts.mjs";
import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { demo, demoPages } from "./demo.mjs";
import { service } from "./engine.mjs";
import { firestore } from "./database.mjs";
import { hash, template, paths } from "./pilot.mjs";
import { validate } from "./evidence.mjs";
import { alimtalk, httpRoute } from "./firebase.mjs";
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:48080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:49099";
const projectId = "demo-archive-sign";
const base = "http://127.0.0.1:48080/",
  docs = "v1/projects/" + projectId + "/databases/(default)/documents";
const app = initializeApp({ projectId }),
  db = getFirestore(app);
try {
  const auth = await fetch(
    "http://127.0.0.1:49099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnSecureToken: true }),
    },
  );
  const { localId: uid, idToken } = await auth.json();
  assert(uid && idToken);
  assert((await fetch(base + "emulator/" + docs, { method: "DELETE" })).ok);
  const d = demo(),
    batch = db.batch();
  for (const [path, row] of Object.entries(d.fixtures))
    batch.set(db.doc(path), row);
  await batch.commit();
  const staff = db.doc("staffs/test"),
    actor = { uid, studioId: "5330", active: true, role: "manager" };
  let t = Date.parse("2027-01-01T03:00Z");
  const now = () => t,
    drafts = {},
    sent = [];
  function spec(id) {
    const file = (name) =>
      readFileSync(new URL("./template/" + name, import.meta.url));
    const draft = JSON.parse(file(id + ".json"));
    drafts[id] = {
      ...draft,
      source: "solapi",
      channelId: "fake",
      templateCode: id,
      imageId: id,
      buttons: draft.buttons.map((b) => ({
        name: b.buttonName,
        type: b.buttonType,
        mobileUrl: b.linkMo,
        desktopUrl: b.linkPc,
      })),
    };
    return {
      templateId: id,
      channelId: "fake",
      imageId: id,
      content: draft.content,

      bannerHash: hash(file("banner-v4.png")),
    };
  }
  const transport = alimtalk({
    now,
    signup: spec("signup-v3"),

    approvedTemplate: async (id) => ({ approved: true, state: drafts[id] }),
    authorize: async () => true,
    submit: singleSubmission({
      key: "fake",
      apiSecret: "fake",
      fetcher: async (url, init) => {
        assert.equal(
          url.href,
          "https://api.solapi.com/messages/v4/send-many/detail",
        );
        assert.equal(init.redirect, "error");
        assert.match(init.headers.Authorization, /^HMAC-SHA256 /);
        const body = JSON.parse(init.body);

        const msg = body.messages[0];
        assert(msg.kakaoOptions.disableSms);
        sent.push(msg.kakaoOptions.variables);
        return Response.json({
          messageList: [{ messageId: "mock-" + sent.length }],
        });
      },
    }),
  });
  const route = httpRoute(
    app,
    service({
      loadPages: process.argv.includes("--blanks")
        ? pinnedPages(
            new URL("../../artifacts/archive-sign/blank/", import.meta.url),
            catalog,
          )
        : demoPages,
      db: firestore(db),
      secret: randomBytes(32),
      keys: d.keys,
      enabled: true,
      allowed: d.allowlist,
      approved: hash(JSON.stringify(template)),
      transport,
      now,
    }),
  );
  async function call(op, data = {}, admin = true) {
    let status = 200,
      value;
    await route(
      {
        body: { op, ...data },
        headers: {
          origin: "https://core.archivepilates.com",
          authorization: admin ? "Bearer " + idToken : null,
        },
        method: "POST",
        is: () => true,
      },
      {
        set() {},
        status(s) {
          status = s;
          return this;
        },
        json(v) {
          value = v;
        },
      },
    );
    return { status, ...value };
  }
  assert.equal((await call("list", {}, false)).status, 403);
  for (const bad of [
    { role: "instructor" },
    { active: false },
    { studioId: "another" },
    { coreAuthAfter: 9999999999 },
  ]) {
    await staff.set({ ...actor, ...bad });
    assert.equal((await call("list")).status, 403);
  }
  await staff.set(actor);
  assert.equal((await call("list")).status, 200);
  for (const i of [1, 2]) {
    const key = "sample" + i,
      p = paths(key);
    const results = await Promise.all([
      call("create", { key }),
      call("create", { key }),
    ]);
    assert.equal(
      results.filter((r) => r.id).length,
      1,
      JSON.stringify(results),
    );
    const { id } = results.find((r) => r.id);
    assert.equal((await db.doc(p.job).get()).data().status, "archive_reserved");
    await Promise.all([call("send", { id }), call("send", { id })]);
    assert.equal(sent.filter((x) => x["#{서명키}"]).length, i);
    const [doc, link] = sent.at(-1)["#{서명키}"].split(".");
    assert.equal(doc, id);
    assert.equal((await call("otp", { id, link }, false)).status, 403);
    assert.equal(sent.length, i);
    const verify = () => call("open", { id, link }, false);
    const tabs = await Promise.all([verify(), verify()]);
    assert.equal(
      tabs.filter((x) => x.session).length,
      1,
      JSON.stringify(tabs.map((x) => x.error)),
    );
    const { session, sourceHash } = tabs.find((x) => x.session);
    const signature = {
      id,
      session,
      sourceHash,
      answers: {
        birth: "1990-01-01",
        affiliation: "가상센터",
        signer: "가상회원" + i,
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
    };
    for (let n = 0; n < 2; n++)
      assert.equal((await call("sign", signature, false)).status, "done");
    assert.equal(
      (await db.doc(p.registration).get()).data().archiveSign.status,
      "done",
    );
    assert.equal(
      (await fetch(base + docs + "/archiveSignFinal/" + id)).status,
      403,
    );
    const bundle = await call("download", { id });
    validate(bundle, d.keys.publicKey, id);
    assert.throws(() =>
      validate({ ...bundle, pdf: "bad" }, d.keys.publicKey, id),
    );
    console.log(
      key,
      "auth, concurrency, direct link, PDF, reservation, registration OK",
    );
  }
} finally {
  await deleteApp(app);
}
