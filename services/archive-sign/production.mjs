import { practice } from "./practice.mjs";
import { createServer } from "node:http";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { manager } from "./firebase.mjs";
import { service } from "./engine.mjs";
import { firestore } from "./database.mjs";
import { check } from "./pilot.mjs";
import { catalog } from "./contracts.mjs";
import { pinnedPages } from "./pages.mjs";

const app = initializeApp({ projectId: "archive-pilates" });
const db = getFirestore(app),
  auth = getAuth(app);
const material = JSON.parse(process.env.ARCHIVE_SIGN_MATERIAL);
const privateKey = createPrivateKey(material.privateKey);
const loadPages = pinnedPages(new URL("./blank/", import.meta.url), catalog);
for (const version of ["31-inline-1", "31-inline-2"])
  check(loadPages("instructor", version).length === 3);
const api = service({
  db: firestore(db),
  loadPages,
  secret: material.mac,
  keys: { privateKey, publicKey: createPublicKey(privateKey) },
  enabled: true, // Only existing recipient sessions. Issuance and transport are absent.
});
// The standard runtime cannot administer Auth. Verify the signed token first,
// then check the same user's current Firebase session without IAM elevation.
const currentAuth = {
  async verifyIdToken(raw, revoked) {
    check(revoked === true);
    const token = await auth.verifyIdToken(raw);
    const r = await fetch(
      "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
        encodeURIComponent(process.env.FIREBASE_WEB_KEY),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ idToken: raw }),
      },
    );
    check(r.ok);
    const { users } = await r.json(),
      account = users?.[0];
    check(
      users?.length === 1 &&
        account.localId === token.uid &&
        !account.disabled &&
        Number(account.validSince) > 0 &&
        token.auth_time >= Number(account.validSince),
    );
    return token;
  },
};
createServer(async (req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.url !== "/api/archive-sign" || req.method !== "POST")
      return reply(404, { error: "Not found" });
    check(
      req.headers.origin === "https://core.archivepilates.com" &&
        /^application\/json(;|$)/i.test(req.headers["content-type"] || ""),
    );
    let n = 0;
    const chunks = [];
    for await (const chunk of req) {
      n += chunk.length;
      check(n <= 50000);
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body?.op === "practice")
      return reply(200, practice(body, loadPages, process.env));
    if (body?.op === "open" && body.compact !== undefined)
      return reply(200, await api(body, null));
    if (["open", "sign", "copy", "withdraw"].includes(body?.op)) {
      check(/^[a-f0-9]{64}$/.test(body.id) && typeof body.id === "string");
      const credential = body.op === "open" ? body.link : body.session;
      check(
        typeof credential === "string" && /^[a-f0-9]{64}$/.test(credential),
      );
      return reply(200, await api(body, null));
    }
    if (!["list", "detail", "download", "preflight"].includes(body?.op))
      return reply(403, {
        error: "현재 신규 발급과 발송이 중지되어 있습니다.",
      });
    const user = await manager(
      currentAuth,
      db,
      req.headers.authorization || "",
    );
    return reply(200, await api(body, user));
  } catch {
    return reply(403, { error: "관리자 권한 또는 문서 상태를 확인하세요." });
  }
}).listen(Number(process.env.PORT || 8080), "0.0.0.0");
