import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test, after } from "node:test";
import path from "node:path";
import { createRequire } from "node:module";

// Exercise the real callable, recipient checks and report view with no Firebase connection or external calls.
const local = createRequire(path.resolve("firebase/kangsain-functions/functions/package.json"));
const { Timestamp } = local("firebase-admin/firestore");
const start = Timestamp.fromDate(new Date("2026-12-16T03:00:00Z"));
const delivery = "2026-12-16T04:00:00.000Z";
const uid = "fixture", staffId = "instructor", studioId = "5330", memberId = "999999991";
const recordId = "plc_synthetic", bookingId = "synthetic", memberPhone = "01000000001";
const auth = { uid, token: { staffId, studioId, role: "instructor", auth_time: 100 } };
const recordPath = "privateLessonChartRecords/" + recordId;
const requestPath = "privateLessonChartRequests/" + recordId;
const versionPath = recordPath + "/reportEditions/2";
const profilePath = "memberProfiles/" + memberId;
const sourceId = "private_lesson_report_" + recordId + "_original";
const sourcePath = "alimtalkSends/" + sourceId;
type Data = Record<string, any>;
let store: Record<string, Data>;
let serial = Promise.resolve();
function doc(key: string) {
  return { key, collection: (name: string) => collection(key + "/" + name),
    set: async (data: Data, options: Data) => {
      assert.equal(key, recordPath);
      assert.equal(options.merge, true);
      store[key] = { ...store[key], ...data };
    }, get: async () =>
    ({ id: key.split("/").at(-1), data: () => store[key] && { ...store[key] }, exists: !!store[key], ref: { set: async () => {} } }) };
}
function collection(key: string) {
  const filters: ((row: Data) => boolean)[] = [];
  let max = Infinity;
  const query = {
    withConverter: () => query, select: () => query, limit: (n: number) => { max = n; return query; },
    doc: (id: string) => doc(key + "/" + id),
    where: (field: string, op: string, value: any) => {
      filters.push(row => op === "in" ? value.includes(row[field]) : op === ">=" ? row[field] >= value :
        op === "<=" ? row[field] <= value : row[field] === value);
      return query;
    },
    orderBy: () => query,
    get: async () => {
      const keys = Object.keys(store).filter(k => k.slice(0, k.lastIndexOf("/")) === key && filters.every(f => f(store[k])));
      const docs = await Promise.all(keys.slice(0, max).map(k => doc(k).get()));
      return { docs, size: docs.length, empty: !docs.length };
    },
  };
  return query;
}
const db = {
  doc, collection, getAll: (...refs: any[]) => Promise.all(refs.map(r => r.get())),
  runTransaction(callback: any) {
    const pending = serial.then(async () => {
      const writes: Record<string, Data> = {};
      const result = await callback({
        get: async (r: any) => { assert.equal(Object.keys(writes).length, 0); return r.get(); },
        create: (r: any, data: Data) => {
          if (writeFailures && r.key.startsWith("alimtalkSends/")) { writeFailures--; throw new Error("ledger offline"); }
          assert.ok(!store[r.key]); writes[r.key] = data;
        },
        update: (r: any, data: Data) => { assert.ok(store[r.key]); writes[r.key] = { ...store[r.key], ...data }; },
        set: (r: any, data: Data, options: Data) => {
          assert.equal(r.key, recordPath);
          assert.equal(options.merge, true);
          writes[r.key] = { ...store[r.key], ...data };
        },
      });
      Object.assign(store, writes);
      return result;
    });
    serial = pending.then(() => {}, () => {});
    return pending;
  },
};
const configPath = local.resolve("./src/config/firebase.ts");
local.cache[configPath] = { exports: { db } } as NodeModule;
const initialFetch = globalThis.fetch, initialNow = Date.now;
let clock: number, posts: Data[], response: string;
let writeFailures = 0;
let injected: (() => void) | undefined;
Date.now = () => clock;
clock = Date.parse("2026-12-17T00:00:00Z");
globalThis.fetch = async (url, options) => {
  if (options?.method === "POST") {
    assert.equal(url, "https://api.solapi.com/messages/v4/send-many/detail");
    posts.push(JSON.parse(String(options.body)));
    if (response === "timeout") throw new Error("timeout");
    return Response.json({ messageList: response === "missing" ? [] : [{ messageId: "mock-" + posts.length }] });
  }
  assert.match(String(url), /^https:\/\/api.solapi.com\/messages\/v4\/list\?/);
  return Response.json({ messageList: [{ messageId: "mock-" + posts.length, type: "ATA",
    to: response === "wrong" ? "01000000002" : memberPhone, kakaoOptions: { templateId: template.templateId },
    status: response === "pending" ? "PENDING" : "COMPLETE", statusCode: response === "failed" ? "3001" : "4000",
    dateProcessed: "2026-12-17T00:00:01Z" }] });
};
after(() => { globalThis.fetch = initialFetch; Date.now = initialNow; });
const { PRIVATE_LESSON_REPORT_NONWELCOME_CONTRACT: template } = local("./src/alimtalk/templates.ts");
const secrets = local("./src/config/secrets.ts");
secrets.solapiApiKey.value = secrets.solapiApiSecret.value = () => "fixture";
const { managePrivateReportEdition } = local("./src/exports/alimtalk.ts");
const { privateLessonReportViewHandler, privateLessonChartApiHandler } = local("./src/privateLessonChart/privateLessonChart.ts");
const { getCoreInstructorWorkspaceHandler } = local("./src/callable/coreInstructorAccess.ts");
const { redirectShortLinkHandler } = local("./src/utils/shortLinks.ts");
const templatePath = "alimtalkTemplateStates/" + template.templateId;
function reset() {
  clock = Date.parse("2026-12-17T00:00:00Z");
  posts = []; response = "ok"; injected = undefined; writeFailures = 0;
  const memberName = "가상회원", staffName = "담당강사";
  const lessonDate = "2026-12-16";
  const common = { studioId, staffId, bookingId, memberName, memberId, memberPhone, staffName };
  const session = { ...common, lessonDate, lessonStartAt: start, requestId: recordId, sessionNumber: 3 };
  const receipt = { status: "delivered", revision: "original", at: delivery };
  const snapshot = { memberName, staffName, lessonDate, lessonStartAt: start, sessionNumber: 3, revision: "original",
    summary: "처음 내용", nextDirection: "다음 목표", homework: "과제", includedMedia: [], createdAt: start };
  const target = { candidateId: sourceId, studioId, memberId, memberPhone, memberName, templateCode: template.templateId, attempts: 1 };
  const button = template.buttons[0];
  store = {
    ["staffs/" + staffId]: { uid, studioId, staffId, role: "instructor", active: true, coreAccessEnabled: true,
      employmentStatus: "current", employmentSource: "studiomate_staff_tab_browser_scan", coreMustChangePassword: false, coreAuthAfter: 10 },
    [profilePath]: { memberId, name: memberName, phone: memberPhone, phoneLast4: "0001", studioId },
    ["bookings/" + bookingId]: { ...common, lectureDate: lessonDate, lectureStartAt: start,
      lessonType: "private", appStatus: "reserved", attendanceStatus: "attended" },
    [requestPath]: { ...session, accessTokenHash: "old-token", postUrl: "https://in.archivepilates.com/private-chart/?r=" + recordId + "&t=original" },
    [recordPath]: { ...session, recordId, sentRevision: "original", approvedRevision: "original", postSubmittedAt: start,
      gptStatus: "published", publicReportUrl: "https://in.archivepilates.com/s/pr-original/",
      privateReportTransportCandidateId: sourceId, sentReportSnapshot: snapshot, approvedReportSnapshot: snapshot,
      publicReportApproval: { receipt, status: "sent", candidateId: sourceId, sentAt: start } },
    ["alimtalkCandidates/" + sourceId]: { ...target, type: "private_lesson_report", sourceActionKey: recordId,
      status: "sent", sentAt: start, privateReportTransportStartedAt: start, reviewedAt: start, sourceDate: lessonDate,
      payload: { recordId, requestId: recordId, memberName, reportRevision: "original", lessonDateTime: "12. 16. 12:00",
        reportLinkId: "pr-original", lessonDate, sessionLabel: "3회차" } },
    [sourcePath]: { ...target, sendId: sourceId, status: "done", solapiMessageId: "old-id",
      variables: { "#{회원명}": memberName, "#{수업일시}": "12. 16. 12:00", "#{리포트링크ID}": "pr-original" } },
    [templatePath]: { ...template, templateCode: template.templateId, source: "solapi",
      syncedAt: { toMillis() { injected?.(); return clock; } },
      buttons: [{ name: button.buttonName, type: button.buttonType, mobileUrl: button.linkMo, desktopUrl: button.linkPc }] },
  };
}
function call(action: string, args: Data = {}, actor: any = auth) {
  return managePrivateReportEdition.run({ auth: actor, data: { recordId, action, ...args } });
}
async function ready(baseVersion = 1) {
  const { draft } = await call("create", { baseVersion });
  const { version, revision } = draft;
  const saved = await call("save", { version, revision, summary: "수정 내용 " + version, nextDirection: "다음 목표" });
  const { preview } = await call("preview", { version, revision: saved.draft.revision });
  return { version, revision: preview.revision, confirmation: preview.confirmation, confirm: true };
}
async function view(query: Data) {
  const result: Data = {};
  await privateLessonReportViewHandler({ query }, { set() {}, status(code: number) {
    result.code = code; return this; }, send(body: string) { result.body = body; } });
  return result;
}

test("instructor chart checks the reviewed revision on edit and approval without altering a delivered version", async () => {
  reset();
  const token = "a".repeat(32);
  secrets.privateSurveyWebhookSecret.value = () => "fixture";
  store[requestPath].accessTokenHash = createHmac("sha256", "fixture").update(token).digest("hex");
  async function chart(body?: Data) {
    const result: Data = {};
    await privateLessonChartApiHandler(body ? { method: "POST", body: { ...body, requestId: recordId, token } }
      : { method: "GET", query: { r: recordId, t: token, mode: "post" } },
    { set() {}, status(code: number) { result.code = code; return this; }, json(value: Data) { result.body = value; } });
    return result;
  }
  store[recordPath].publicSummary = "이후 변경된 기록";
  const locked = await chart();
  assert.equal(locked.code, 200, locked.body.error);
  assert.equal(locked.body.report.summary, "처음 내용");
  assert.equal(locked.body.report.reviewRevision, "");

  reset();
  store[requestPath].accessTokenHash = createHmac("sha256", "fixture").update(token).digest("hex");
  const record = store[recordPath];
  for (const key of ["sentRevision", "approvedRevision", "sentReportSnapshot", "approvedReportSnapshot",
    "privateReportTransportCandidateId", "publicReportApproval"]) delete record[key];
  delete store["alimtalkCandidates/" + sourceId];
  delete store[sourcePath];
  Object.assign(record, { gptStatus: "draft_created", postRecord: { homework: "" }, publicSummary: "검토 내용", publicNextDirection: "다음 방향" });
  const readyChart = await chart();
  assert.equal(readyChart.code, 200, readyChart.body.error);
  const reviewRevision = readyChart.body.report.reviewRevision;
  assert.match(reviewRevision, /^[a-f0-9]{24}$/);
  const edit = { action: "editReport", summary: "수정한  요약", nextDirection: "다음 방향", reviewRevision };
  const saved = await chart(edit);
  assert.equal(saved.code, 200, saved.body.error);
  assert.equal(saved.body.summary, "수정한 요약");
  assert.notEqual(saved.body.reviewRevision, reviewRevision);
  assert.equal((await chart()).body.report.reviewRevision, saved.body.reviewRevision);
  store[recordPath].postRecord = { homework: "다른 탭에서 수정한 과제" };
  const before = JSON.stringify(store);
  for (const action of ["editReport", "approveReport"]) {
    const stale = await chart({ ...edit, action, reviewRevision: saved.body.reviewRevision });
    assert.equal(stale.code, 409, stale.body.error);
    assert.equal(stale.body.code, "chart_review_changed");
  }
  assert.equal(JSON.stringify(store), before);
  assert.equal(posts.length, 0);
});

test("instructor workspace, concurrent confirmation, member short link, frozen original and v2/v3", async () => {
  reset();
  const workspace = await getCoreInstructorWorkspaceHandler({ auth, data: { month: "2026-12" } });
  const task = workspace.privateTasks[0];
  assert.equal(task.id, recordId);
  assert.equal(task.deliveredAt, delivery);
  assert.equal(task.canCreateEdition, true);
  const original = { recordId, token: "old-token", rev: "original" };
  const originalPage = await view(original);
  assert.equal(originalPage.code, 200);
  const before = JSON.stringify(store);
  const args = await ready();
  const results = await Promise.allSettled([call("send", args), call("send", args)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1, JSON.stringify(results));
  assert.equal(posts.length, 1);
  const message = posts[0].messages[0];
  assert.equal(message.type, "ATA");
  assert.equal(message.to, memberPhone);
  assert.equal(posts[0].allowDuplicates, false);
  assert.equal(message.kakaoOptions.disableSms, true);
  const variables = message.kakaoOptions.variables;
  assert.equal(variables["#{회차}"], "3");
  assert.equal(Object.keys(variables).length, 4);
  const short = variables["#{리포트링크ID}"];
  assert.notEqual(short, "pr-original");
  let url = "";
  await redirectShortLinkHandler({ url: "/s/" + short + "/" }, { redirect: (status: number, target: string) => {
    assert.equal(status, 302); url = target;
  } });
  const params = Object.fromEntries(new URL(url).searchParams);
  const second = await view(params);
  assert.equal(second.code, 200);
  assert.match(second.body, /수정 내용 2/);
  assert.doesNotMatch(second.body, /old-token|처음 내용|pr-original/);
  assert.ok(second.body.includes(short));
  assert.equal((await view({ ...params, token: original.token })).code, 403);
  assert.equal((await view({ ...original, token: params.token })).code, 403);
  assert.equal((await view({ ...params, rev: original.rev })).code, 403);
  assert.equal((await view({ ...params, edition: "3" })).code, 403);
  assert.equal((await call("read")).versions[1].status, "delivered");
  await assert.rejects(call("send", args));
  const v3 = await ready(2);
  await call("send", v3);
  assert.equal(posts.length, 2);
  assert.notEqual(posts[1].messages[0].kakaoOptions.variables["#{리포트링크ID}"], short);
  assert.equal((await view({ ...params, edition: "3", rev: v3.revision })).code, 403);
  assert.deepEqual(await view(original), originalPage);
  assert.deepEqual(await view(params), second);
  assert.equal(Object.keys(store).filter(x => x.startsWith("alimtalkSends/")).length, 3);
  for (const [key, value] of Object.entries(JSON.parse(before))) assert.deepEqual(JSON.parse(JSON.stringify(store[key])), value);
});

test("incomplete or inconsistent original delivery, other staff, extra recipient fields and new shared contacts are denied", async () => {
  for (const change of [
    () => { delete store[recordPath].publicReportApproval.receipt; },
    () => { store[recordPath].publicReportApproval.receipt.status = "failed"; },
    () => { store[recordPath].publicReportApproval.receipt.revision = "older"; },
    () => { store[recordPath].publicReportApproval.receipt.at = ""; },
    () => { delete store[sourcePath].solapiMessageId; },
    () => { store[sourcePath].memberId = "another"; },
    () => { store[requestPath].memberId = "different"; },
    () => { store["bookings/" + bookingId].staffId = "other"; },
    () => { delete store["bookings/" + bookingId].memberPhone; },
    () => { store["bookings/" + bookingId].memberPhone = "01000000002"; },
    () => { store[profilePath].phone = "01000000002"; },
    () => { store["memberProfiles/999999992"] = { ...store[profilePath], memberId: "999999992" }; },
  ]) {
    reset(); change();
    await assert.rejects(call("create", { baseVersion: 1 }));
    assert.ok(!store[versionPath]);
  }
  reset();
  await assert.rejects(call("read", {}, null));
  await assert.rejects(call("read", {}, { ...auth, token: { ...auth.token, role: "manager" } }));
  await assert.rejects(call("read", { memberId: "another" }));
  await assert.rejects(call("create", { baseVersion: 1, token: "original" }));
  assert.equal(posts.length, 0);
});

test("edits invalidate the old preview; repeated, empty, expired and unconfirmed sends are rejected", async () => {
  reset();
  const { draft } = await call("create", { baseVersion: 1 });
  const { version, revision } = draft;
  await assert.rejects(call("preview", { version, revision }));
  await assert.rejects(call("save", { version, revision, summary: " ", nextDirection: "방향" }));
  reset();
  const args = await ready();
  await assert.rejects(call("send", { ...args, confirm: false }));
  await assert.rejects(call("send", { ...args, confirmation: "invalid" }));
  await assert.rejects(call("send", { ...args, memberPhone: "01000000002" }));
  clock += 300_000;
  await assert.rejects(call("send", args));
  clock -= 300_000;
  await call("save", { version, revision: args.revision, summary: "다시 변경", nextDirection: "다시 작성" });
  await assert.rejects(call("send", args));
  await assert.rejects(call("save", { version, revision: args.revision, summary: "오래된 편집", nextDirection: "변경" }));
  assert.equal(posts.length, 0);
});

test("final claim rechecks the source after template preflight, before sending", async () => {
  for (const change of [
    () => { store["bookings/" + bookingId].attendanceStatus = "absent"; },
    () => { store["bookings/" + bookingId].appStatus = "cancelled"; },
    () => { store["staffs/" + staffId].active = false; },
    () => { store[profilePath].externalActionEligible = false; },
    () => { store[profilePath].memberGrade = "스텝"; },
    () => { store["bookings/" + bookingId].memberId = "999999992"; },
    () => { store[requestPath].cancelledAt = start; },
    () => { clock = Date.parse("2026-12-17T14:00:00Z"); },
  ]) {
    reset();
    const args = await ready();
    injected = change;
    await assert.rejects(call("send", args), String(change));
    assert.equal(store[versionPath].status, "draft");
    assert.equal(posts.length, 0);
  }
  reset();
  const args = await ready();
  store[templatePath].buttons[0].mobileUrl = "https://example.org/";
  await assert.rejects(call("send", args));
  assert.equal(posts.length, 0);
});

test("timeout, uncertain acceptance and final failure are never replayed", async () => {
  for (const result of ["timeout", "missing", "pending", "wrong", "failed"]) {
    reset();
    const args = await ready();
    response = result;
    const { versions } = await call("send", args);
    assert.equal(versions[1].status, result === "failed" ? "failed" :
      ["pending", "wrong"].includes(result) ? "submitted" : "unknown");
    await assert.rejects(call("send", args));
    await assert.rejects(call("create", { baseVersion: 2 }));
    response = "ok";
    const read = await call("read");
    assert.equal(read.canCreate, ["pending", "wrong"].includes(result));
    assert.equal(posts.length, 1);
  }
});

test("accepted message survives a ledger outage, then a read reconciles only that receipt", async () => {
  reset();
  const args = await ready();
  writeFailures = 2;
  await assert.rejects(call("send", args));
  const version = store[versionPath];
  assert.equal(version.status, "submitted");
  assert.equal(version.messageId, "mock-1");
  assert.ok(version.ledgerPending);
  assert.ok(!store["alimtalkSends/" + version.actionKey]);
  const link = new URL(store["shortLinks/" + version.linkId].targetUrl);
  assert.equal((await view(Object.fromEntries(link.searchParams))).code, 200);
  await assert.rejects(call("send", args));
  await Promise.all([call("read"), call("read")]);
  assert.equal(store["alimtalkSends/" + version.actionKey].solapiMessageId, "mock-1");
  assert.equal(store[versionPath].ledgerPending, false);
  assert.equal(store[versionPath].receipt.status, "delivered");
  assert.equal(posts.length, 1);
});

test("a corroborated import is not another recipient; losing its lookup proof stops a correction", async () => {
  reset();
  // The original delivery used both of its attempts. Its ledger must not be reset for a new edition.
  const first = store["alimtalkCandidates/" + sourceId];
  first.attempts = first.maxAttempts = 2;
  const alias = "excel_synthetic", mergedMemberIds = [alias];
  const shared = { strategy: "phone_canonical", phone: memberPhone };
  const lookup = "studiomateMemberIdLookupJobs/studiomate_member_id_lookup_" + alias;
  Object.assign(store[profilePath], { mergedMemberIds, memberMerge: { ...shared, role: "keeper", mergedMemberIds } });
  store["memberProfiles/" + alias] = {
    ...store[profilePath], memberId: alias, name: "가상회원2", canonicalMemberId: memberId, status: "merged",
    memberMerge: { ...shared, role: "merged", canonicalMemberId: memberId }, externalActionEligible: false,
    mergedInto: memberId, studiomateMemberId: memberId, studiomateMemberIdResolvedAt: start,
  };
  store[lookup] = { status: "done", studioId, memberId: alias, memberName: "가상회원2", memberPhone,
    studiomateMemberId: memberId, resolvedAt: start };
  await call("send", await ready());
  assert.equal(posts.length, 1);
  assert.equal(first.attempts, 2);
  const next = await ready(2);
  delete store[lookup];
  await assert.rejects(call("send", next));
  assert.equal(posts.length, 1);
});

// Optional browser integration: the real CORE workspace calls the real handler on an in-memory store.
if (process.env.PRIVATE_REPORT_BROWSER_QA === "1") {
  const { readFileSync } = local("node:fs");
  const { chromium, webkit } = local("playwright");
  const styles = readFileSync("core/private/index.html", "utf8").match(/<link rel="stylesheet"[^>]+>/g).join("");
  for (const engine of [chromium, webkit]) test("CORE to edition callable · " + engine.name(), async () => {
    reset();
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      await page.clock.setFixedTime(new Date(clock));
      page.setDefaultTimeout(6000);
      await page.route("**/*", async (route: any) => {
        const url = new URL(route.request().url());
        if (url.origin !== "https://test.invalid" || route.request().method() !== "GET") return route.abort();
        if (url.pathname === "/core/private/") {
          return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko" data-core-desk-theme><head>' +
            '<meta name="viewport" content="width=device-width,initial-scale=1">' + styles +
            '</head><body class="private-page"><main class="main"></main></body></html>' });
        }
        if (!/^\/core\/(assets|private)\/[a-z-]+\.(css|js)$/.test(url.pathname)) return route.abort();
        return route.fulfill({ path: url.pathname.slice(1) });
      });
      await page.exposeFunction("fixtureCall", async (name: string, data: Data) => {
        if (name === "getCoreAccessSession") return { role: "instructor", staffId, staffName: "담당강사", mustChangePassword: false };
        if (name === "getCoreInstructorWorkspace") return getCoreInstructorWorkspaceHandler({ auth, data });
        assert.equal(name, "managePrivateReportEdition");
        return managePrivateReportEdition.run({ auth, data });
      });
      await page.goto("https://test.invalid/core/private/");
      await page.evaluate(`(async () => {
        const modulePath = "../assets/core-instructor-access.js";
        const ui = await import(modulePath);
        const user = { uid: "fixture" };
        const runtime = { authClient: { currentUser: user }, functionsClient: {},
          auth: { onAuthStateChanged: () => () => {} },
          httpsCallable: (_client, name) => async data =>
            ({ data: await window.fixtureCall(name, data) }) };
        const session = await ui.prepareCoreAccess(runtime, user);
        await ui.renderInstructorCore(runtime, session, { month: "2026-12" });
      })()`);
      const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
      await click("수정본 만들기");
      await click("2판 만들기");
      await page.getByLabel(/오늘의 핵심/).fill("발의 지지와 균형을 함께 연습했어요.");
      await page.getByLabel(/다음 수업 방향/).fill("다음 시간에는 호흡에 맞춰 동작을 연결해 볼게요.");
      await click("수정본 저장");
      await click("발송 미리보기");
      assert.equal(posts.length, 0);
      const capture = async (step: string) => page.screenshot({ path: "artifacts/report-editions/" + engine.name() + "-" + step + ".png" });
      await capture("preview");
      await click("발송 확인");
      await page.getByRole("button", { name: "취소" }).waitFor();
      await capture("confirm");
      await click("수정본 발송");
      await page.getByText("2판 · 전달 완료", { exact: true }).waitFor();
      await capture("delivered");
      assert.equal(posts.length, 1);
      assert.equal(store[versionPath].receipt.status, "delivered");
    } finally { await browser.close(); }
  });
}
