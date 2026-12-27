import { pinnedPages } from "./pages.mjs";
import { catalog } from "./contracts.mjs";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { readFileSync } from "node:fs";
import { firestore } from "./database.mjs";
import { service } from "./engine.mjs";
import { check, hash, template } from "./pilot.mjs";
const otherDrafts = JSON.parse(
  readFileSync(new URL("./template/contracts.json", import.meta.url)),
);
const signupDraft = JSON.parse(
  readFileSync(new URL("./template/signup-v3.json", import.meta.url)),
);
const bannerHash = hash(
  readFileSync(new URL("./template/banner-v4.png", import.meta.url)),
);
export async function manager(auth, db, bearer) {
  check(/^Bearer [^ ]+$/.test(bearer));
  const token = await auth.verifyIdToken(bearer.slice(7), true);
  const matches = await db
    .collection("staffs")
    .where("uid", "==", token.uid)
    .limit(2)
    .get();
  check(matches.size === 1);
  const staff = matches.docs[0].data();
  check(
    staff.uid === token.uid &&
      staff.active === true &&
      ["owner", "manager"].includes(staff.role) &&
      staff.studioId === "5330" &&
      (staff.coreAuthAfter === undefined ||
        (Number.isSafeInteger(staff.coreAuthAfter) &&
          staff.coreAuthAfter >= 0 &&
          Number.isSafeInteger(token.auth_time) &&
          token.auth_time >= staff.coreAuthAfter)),
  );
  return { uid: token.uid, manager: true, studio: staff.studioId };
}
export function alimtalk({
  approvedTemplate,
  authorize,
  submit,
  signup,
  otherTemplates = {},

  now = Date.now,
} = {}) {
  return async (row) => {
    if (row.op !== "send") return { neverSubmitted: true };
    const other = row.kind && row.kind !== "instructor";
    const draft = other ? otherDrafts[row.kind] : signupDraft;
    const spec = other ? otherTemplates[row.kind] : signup;
    let body;
    try {
      check(
        draft &&
          spec?.templateId &&
          spec.channelId &&
          spec.templateId !== "KA01TP261223142956989TJUMrSlDySR",
      );
      const { approved, state } = await approvedTemplate(spec.templateId);
      const btn = state?.buttons?.[0],
        target = draft.buttons[0];
      check(
        approved === true &&
          state.source === "solapi" &&
          state.channelId === spec.channelId &&
          state.templateCode === spec.templateId,
      );

      check(
        state.content === draft.content &&
          state.messageType === draft.messageType &&
          state.emphasizeType === draft.emphasizeType &&
          (other
            ? !state.imageId
            : spec.imageId &&
              state.imageId === spec.imageId &&
              spec.bannerHash === bannerHash) &&
          state.buttons.length === 1 &&
          btn.type === "WL" &&
          btn.name === target.buttonName &&
          btn.mobileUrl === target.linkMo &&
          btn.desktopUrl === target.linkPc,
      );
      const expiry = new Date(row.until + 32400000);
      const variables = {
        ...(other ? {} : { "#{수강일}": row.date }),
        "#{만료일시}": expiry.toISOString().slice(0, 16).replace("T", " "),
        "#{서명키}": row.id + "." + row.link,
      };
      body = {
        messages: [
          {
            to: row.phone,
            type: "ATA",
            kakaoOptions: {
              pfId: spec.channelId,
              templateId: spec.templateId,
              disableSms: true,
              variables,
            },
          },
        ],
        allowDuplicates: false,
        strict: true,
        showMessageList: true,
      };
      check(
        (await authorize({
          id: row.id,
          attempt: row.attempt,
          phone: row.phone,
          op: row.op,
          templateId: spec.templateId,
        })) === true,
      );
      const hour = new Date(now() + 32400000).getUTCHours();
      check(hour >= 9 && hour < 23);
    } catch {
      return { neverSubmitted: true };
    }
    const receipt = await submit(body);
    const messageId = receipt?.messageList?.[0]?.messageId;
    check(
      !receipt.failedMessageList?.length &&
        receipt.messageList.length === 1 &&
        typeof messageId === "string" &&
        messageId.trim(),
    );
    return { accepted: true, messageId };
  };
}
// The host supplies the existing approval guard and a single-attempt SOLAPI client.
// No live entry point is exported by Firebase until deployment is separately approved.
export function handler({
  app,
  secret,
  keys,
  enabled = false,
  approved,
  provider,
  approvedPageDirectory,
}) {
  const db = getFirestore(app);
  const api = service({
    db: firestore(db),
    loadPages: pinnedPages(approvedPageDirectory, catalog),
    secret,
    keys,
    approved,
    enabled:
      !!approvedPageDirectory &&
      enabled === true &&
      !template.version.startsWith("draft") &&
      approved === hash(JSON.stringify(template)),
    transport: alimtalk(provider),
  });
  return httpRoute(app, api);
}
export function httpRoute(app, api) {
  const db = getFirestore(app);
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      check(
        req.method === "POST" &&
          req.is("application/json") &&
          req.headers.origin === "https://core.archivepilates.com" &&
          Buffer.byteLength(JSON.stringify(req.body)) <= 50000,
      );
      const user = req.headers.authorization
        ? await manager(getAuth(app), db, req.headers.authorization)
        : null;
      const value = await api(req.body, user);
      res.json(value);
    } catch (err) {
      const message = /^[가-힣]/.test(err.message)
        ? err.message
        : "권한, 인증 또는 문서 상태를 확인하세요.";
      res.status(403).json({ error: message });
    }
  };
}
