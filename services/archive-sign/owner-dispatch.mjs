import { verifyPractice } from "./practice-browser.mjs";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
const { chromium } = createRequire(
  new URL("../../package.json", import.meta.url),
)("playwright");
import { cert, initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { makeLessonVideoSolapiRequest } from "../../scripts/lib/lesson-video-notice-solapi.mjs";
import { archiveAutomationPath } from "../../scripts/lib/archive-automation-paths.mjs";
import { acquireStudioMateBrowserLock } from "../../scripts/lib/studiomate-browser-lock.mjs";
import {
  captureStudioMateNativeApiClient,
  readExactStudioMateMember,
} from "../../scripts/lib/studiomate-native-contract-source.mjs";
import { TEAM_EVENT } from "../../scripts/build-team-261121-calendar.mjs";
import { check, hash } from "./pilot.mjs";
import {
  action,
  templateId,
  matchesHistory,
  records,
  oneShot,
} from "./owner-sample.mjs";
const req = createRequire(
  new URL(
    "../../firebase/kangsain-functions/functions/package.json",
    import.meta.url,
  ),
);
const t = req("tsx/cjs/api")
  .require(
    "../../firebase/kangsain-functions/functions/src/alimtalk/testRecipients.ts",
    import.meta.url,
  )
  .primaryAlimtalkTestRecipient();
let app,
  stage = "configuration";
async function identity() {
  stage = "native";
  const release = await acquireStudioMateBrowserLock({
    owner: "combined-owner-preview",
    waitMs: 30000,
  });
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(
      archiveAutomationPath("automation/browser-profile"),
      { headless: true, serviceWorkers: "block" },
    );
    const page = await ctx.newPage();
    await page.route("**/*", (r) =>
      r.request().url().includes("studiomate") &&
      !["GET", "HEAD", "OPTIONS"].includes(r.request().method())
        ? r.abort()
        : r.continue(),
    );
    const api = await captureStudioMateNativeApiClient(page);
    const native = await readExactStudioMateMember(api, t.phone);
    const list = await api.get(
      "/v2/staff/contract/member-list?search_word=" +
        encodeURIComponent(t.phone),
    );
    const detail = (await api.get("/staff/member/" + t.memberId)).member;
    stage = "native-compare";
    return { native, list, detail };
  } finally {
    await ctx?.close();
    await release();
  }
}
async function verifyLinks([calendar, visit, sign]) {
  stage = "calendar";
  const page = await fetch(calendar, { redirect: "error" }),
    ics = await fetch(calendar + TEAM_EVENT.icsName, { redirect: "error" });
  const html = await page.text(),
    ical = await ics.text();
  check(
    page.ok &&
      ics.ok &&
      html.includes(TEAM_EVENT.dateText) &&
      html.includes(TEAM_EVENT.timeText) &&
      ical.includes("DTSTART:" + TEAM_EVENT.start) &&
      ical.includes("DTEND:" + TEAM_EVENT.end),
  );
  stage = "visit";
  check((await fetch(visit, { redirect: "error" })).ok);
  stage = "sign-entry";
  const browser = await chromium.launch({ headless: true });
  try {
    await verifyPractice(browser, sign);
  } finally {
    await browser.close();
  }
}
try {
  const [mode, expected, ...extra] = process.argv.slice(2);
  check(
    !process.env.FIRESTORE_EMULATOR_HOST &&
      ["--review", "--receipt", "--apply"].includes(mode) &&
      !extra.length,
  );
  const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim(),
    commit = git("rev-parse", "HEAD");
  if (mode === "--apply")
    check(
      expected === commit &&
        !git("status", "--porcelain") &&
        git("branch", "--show-current") === "main" &&
        git("rev-parse", "origin/main") === commit,
    );
  else check(!expected);
  check(t.memberId === "1982133" && t.name === "김기효");
  app = initializeApp({
    projectId: "archive-pilates",
    credential: cert(
      archiveAutomationPath("secrets/google/archive-codex-operator.json"),
    ),
  });
  const db = getFirestore(app),
    request = makeLessonVideoSolapiRequest();
  const ref = db.doc("archiveSignOwnerSamples/" + action);
  const existing = async (tx) => {
    stage = "ledger";
    const receipt = (
      await tx.get(
        db.doc(
          "archiveSignOwnerSamples/archive_sign_combined_owner_sample_261226_v1",
        ),
      )
    ).data();
    check(
      receipt?.status === "delivered" &&
        receipt.messageId === "M4V202612272001563SYHXB3EP0PGJFW" &&
        receipt.recipientHash === hash(t.phone),
    );
    for (const collection of ["alimtalkCandidates", "alimtalkSends"]) {
      const c = db.collection(collection);
      if ((await tx.get(c.doc(action))).exists) return true;
      const history = await tx.get(
        c
          .where("memberPhone", "==", t.phone)
          .select(
            "candidateId",
            "sendId",
            "sourceActionKey",
            "templateId",
            "providerTemplateCode",
            "templateCode",
          ),
      );
      if (history.docs.some((d) => matchesHistory(d.data()))) return true;
    }
    return (await tx.get(ref)).exists;
  };
  const history = async () => {
    stage = "provider-history";
    return request(
      "/messages/v4/list?" +
        new URLSearchParams({
          to: t.phone,
          type: "ATA",
          dateType: "CREATED",
          startDate: "2026-12-24T00:00:00+09:00",
          endDate: new Date().toISOString(),
          limit: "500",
        }),
      "GET",
    );
  };
  const readback = async () => {
    const row = (await ref.get()).data(),
      prior = records(await history());
    if (!row && !prior.length) return { status: "not_attempted" };
    check(
      row?.action === action &&
        row.templateId === templateId &&
        row.recipientHash === hash(t.phone) &&
        prior.length === 1,
    );
    const msg = prior[0];
    check(
      msg.to === t.phone &&
        msg.kakaoOptions?.templateId === templateId &&
        msg.customFields?.archiveActionKey === action &&
        /^M[a-zA-Z0-9]+$/.test(msg.messageId) &&
        (!row.messageId || row.messageId === msg.messageId),
    );
    return {
      status:
        String(msg.statusCode) === "4000" ? "delivered" : "check_delivery",
      statusCode: msg.statusCode,
      messageId: msg.messageId,
      dateSent: msg.dateSent,
      dateUpdated: msg.dateUpdated,
    };
  };
  if (mode === "--receipt") console.log(await readback());
  else {
    stage = "approval";
    const remote = await request("/kakao/v2/templates/" + templateId, "GET");
    const result = await oneShot({
      key: readFileSync(process.env.ARCHIVE_SIGN_PRACTICE_FILE, "utf8"),
      recipient: t,
      remote,
      identity,
      verifyLinks,
      history,
      apply: mode === "--apply",
      prior: () => db.runTransaction(existing, { readOnly: true }),
      claim: (row, fresh) =>
        db.runTransaction(async (tx) => {
          check(!(await existing(tx)));
          stage = "claim";
          fresh();
          tx.create(ref, {
            ...row,
            commit,
            createdAt: FieldValue.serverTimestamp(),
          });
        }),
      record: (patch) =>
        ref.update({ ...patch, updatedAt: FieldValue.serverTimestamp() }),
      post: (body) => {
        stage = "dispatch";
        return request("/messages/v4/send-many/detail", "POST", body, {
          retryRead: false,
        });
      },
    });
    console.log(result);
    if (result.messageId) {
      for (const wait of [2000, 4000, 8000, 12000]) {
        await new Promise((r) => setTimeout(r, wait));
        const receipt = await readback();
        console.log(receipt);
        if (receipt.status === "delivered") {
          await ref.update({
            status: "delivered",
            verifiedAt: FieldValue.serverTimestamp(),
            statusCode: "4000",
          });
          break;
        }
      }
    }
  }
} catch (e) {
  console.error(
    "owner sample stopped",
    stage,
    e.name,
    "Check --receipt before any further action.",
  );
  process.exitCode = 1;
} finally {
  if (app) await deleteApp(app);
}
