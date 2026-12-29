import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../core/", import.meta.url));
const previewDir = process.env.CORE_CARE_PREVIEW_DIR;
const { chromium, webkit } = require(require.resolve("playwright", {
  paths: [root, path.join(homedir(), "dev/archive-in-runtime")],
}));
const origin = "http://127.0.0.1:19876";
const id = "90000001";
const tabIds = [id, "90000012", "90000013", id];
const detail = "/members/detail/?id=";
const ticket = { name: "그룹 10회", remainingCount: 0, totalCount: 10, userTicketId: "qa-ticket" };
const profile = (memberId, extra = {}) => ({
  memberId, studioId: "5330", name: "가상 " + memberId, activeTickets: [ticket],
  recentVisitAt: "2026-12-01T12:00:00Z", ...extra,
});
const profiles = {
  [id]: profile(id),
  [tabIds[1]]: profile(tabIds[1]),
  [tabIds[2]]: profile(tabIds[2]),
  excel_123: profile("excel_123", { studiomateMemberId: id }),
  "90000002": profile("90000002", { syntheticTest: true }),
  "90000003": profile("90000003", { status: "merged", canonicalMemberId: id }),
  "90000004": profile("90000004", { studioId: "9999" }),
  "90000005": profile("90000005", { studiomateMemberId: id }),
  "90000006": profile("90000006", { isFallback: true }),
  "90000007": profile("90000007", { phone: "01000000000" }),
  "90000008": profile("90000008", { phone: "01000000000" }),
  "90000009": profile("90000009", { signals: [{ level: "warning", label: "신호 예시" }] }),
  "90000010": profile(id),
  "90000014": profile("90000014"),
  "90000015": profile("90000015", { supersededByMemberId: id }),
  "90000016": profile("90000016"),
  "90000017": profile("90000017"),
  "90000018": profile("90000018"),
};
const renewal = (memberId, extra = {}) => ({
  memberId, ticketName: ticket.name, kind: "group", ticketIdentity: "user:qa-ticket", reason: "만료 임박",
  priority: "urgent", remainingCount: 0, ...extra,
});
const docs = {
  memberProfiles: profiles,
  member360Cards: { "90000011": profile("90000011") },
  dataQualityIssues: { example: { memberId: "90000009", title: "중복 확인" } },
  ["members/" + id + "/memos"]: { note: { memo: "상담 메모 예시" } },
  ["members/" + id + "/alimtalkLogs"]: { log: { reason: "안내 이력 예시", status: "sent" } },
  renewalCases: {
    today: renewal(id, { predictedDepletionDate: "2027-01-03", nextBookingDate: "2099-01-01" }),
    alias: renewal("excel_123"), shared1: renewal("90000007"), shared2: renewal("90000008"),
    synthetic: renewal("90000014", { syntheticTest: true }),
    old: renewal("90000016"), superseded: renewal("90000015"),
    missing: renewal("90000011"), planned: renewal(tabIds[1], { workflowStatus: "considering" }),
    waiting: renewal(tabIds[2], { priority: "waiting" }), history: renewal(id, { workflowStatus: "resolved" }),
  },
};

// All requests are fulfilled in memory or from local static files, including SDK imports.
const sdk = `
const docs = ${JSON.stringify(docs)};
export const initializeApp = () => ({}), getApps = () => [], getFirestore = () => ({}), getFunctions = () => ({});
export const getAuth = () => ({currentUser: window.qaRole === "signed-out" ? null : {uid:"qa"}});
export const onAuthStateChanged = (auth, fn) => { queueMicrotask(() => fn(auth.currentUser)); return () => {}; };
export const httpsCallable = (_, name) => async () => {
  if (name !== "getCoreAccessSession") throw Error(name);
  return {data:{role:window.qaRole,staffName:"QA",staffId:"qa",mustChangePassword:false}};
};
export const collection = (_, ...parts) => parts.join("/"), doc = collection;
export const documentId = () => "id", where = (field, op, value) => ({field, op, value});
export const or = (...matches) => ({matches});
export const orderBy = () => ({}), limit = count => ({count}), query = (key, ...filters) => ({key, filters});
export const getDocsFromServer = async ({key, filters}) => {
  const matches = filters[0].matches;
  if (key !== "dataQualityIssues" || filters[1].count !== 1) throw Error("unexpected lookup");
  if (matches.some(m => m.value === "90000017")) throw Error("unavailable");
  // Older than the recent issues returned by getDocs; include a numeric profile ID.
  const conflict = matches.some(m => m.field === "profileId" && m.value === 90000016);
  return {empty:!conflict, metadata:{fromCache:matches.some(m => m.value === "90000018")}};
};
const snapshot = (id, value) => ({id, metadata:{fromCache:id==="90000014"}, exists:()=>!!value, data:()=>value});
export const getDoc = async key => {
  const [table, id] = key.split("/");
  return snapshot(id, docs[table]?.[id]);
};
export const getDocs = async ({key, filters}) => {
  const ids = filters.find(f => f.field === "id")?.value;
  return {docs:Object.entries(docs[key] || {}).filter(([id])=>!ids || ids.includes(id)).map(([id,v])=>snapshot(id,v))};
};
`;

async function localOnly(route) {
  const url = new URL(route.request().url());
  if (url.origin === "https://arcpilates.studiomate.kr" && url.pathname === "/users/detail" &&
      route.request().method() === "GET" && url.search === "?id=" + id) {
    return route.fulfill({ contentType: "text/html", body: "<title>Fixture detail</title>" });
  }
  const js = body => route.fulfill({ contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body });
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) return js(sdk);
  if (url.origin !== origin || route.request().method() !== "GET") return route.abort();
  const file = url.pathname.replace(/^\/(core\/)?/, "").replace(/(^|\/)$/, "$1index.html");
  if (file === "firebase-config.js") return js('window.KANGSAIN_FIREBASE_CONFIG = { apiKey: "fixture" };');
  if (!/^(assets\/|icons\/|members\/detail\/index.html$|index.html$|favicon.ico$|site.webmanifest$)/.test(file)) return route.abort();
  return route.fulfill({ path: path.join(root, file) });
}

async function checkLink(page, container, memberId = id) {
  const link = container.locator(".member-care a");
  assert.equal(await link.getAttribute("href"), "https://arcpilates.studiomate.kr/users/detail?id=" + memberId);
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  assert.match(await container.innerText(), /AI 회원케어.*탭 선택/);
  await link.focus();
  assert.ok(await link.evaluate(el => el === document.activeElement && el.getBoundingClientRect().height >= 44));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function openFixture(page, container, view, capture) {
  const link = container.locator(".member-care a");
  await link.evaluate(el => el.blur());
  await link.scrollIntoViewIfNeeded();
  if (capture && previewDir) await page.screenshot({ path: path.join(previewDir, view + ".png") });
  const [tab] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
  try {
    await tab.waitForLoadState();
    assert.equal(await tab.title(), "Fixture detail");
    assert.equal(await tab.evaluate(() => window.opener === null && !document.referrer), true);
  } finally {
    await tab.close();
  }
}

async function verify(browser, engine, role) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    await context.route("**/*", localOnly);
    await context.addInitScript(role => { window.qaRole = role; }, role);
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", msg => { if (msg.type() === "warning") errors.push(msg.text()); });
    const visit = async url => {
      await page.goto(origin + url);
      await page.waitForSelector("#refreshButton:not([disabled]), #coreLoginGate.on, html[data-core-access=instructor]", {state:"attached"});
    };
    if (role !== "manager") {
      await visit(detail + id);
      await page.waitForSelector(role === "instructor" ? "html[data-core-access=instructor]" : "#coreLoginGate.on");
      assert.equal(await page.locator(".member-care a").count(), 0);
      return;
    }
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      await visit(detail + id);
      await checkLink(page, page.locator("#memberDetailCare"));
      if (width <= 390) assert.ok(await page.locator(".kpis").evaluate(el =>
        el.offsetHeight < 240 && el.children[0].offsetTop === el.children[1].offsetTop));
      if (width === 390) await openFixture(page, page.locator("#memberDetailCare"), "member", engine === "webkit");
      assert.match(await page.locator("#memberDetailTicketsList").innerText(), /그룹 10회.*잔여 0 \/ 10/s);
      assert.doesNotMatch(await page.locator("#memberDetailTicketsList").innerText(), /예상 소진/);
      await page.locator(".member-history-disclosure summary").click();
      assert.match(await page.locator("#memberDetailMemosList").innerText(), /상담 메모 예시/);
      assert.match(await page.locator("#memberDetailAlimtalkList").innerText(), /안내 이력 예시/);
      await visit((width === 768 ? "/core/" : "/") + "#renewalPipeline");
      const panel = page.locator("#renewalPipeline");
      const tabs = panel.getByRole("tab");
      for (const blocked of ["90000015", "90000016"]) {
        const row = panel.locator(".renewal-member-row").filter({ hasText: "가상 " + blocked });
        await row.locator("summary").click();
        await row.getByText("StudioMate 회원 원본 확인 필요").waitFor();
        assert.equal(await row.locator(".member-care a").count(), 0);
      }
      assert.ok(await tabs.evaluateAll(buttons =>
        buttons.every(b => b.offsetTop === buttons[0].offsetTop && b.offsetHeight >= 44)));
      assert.deepEqual(await tabs.allTextContents(), ["오늘 연락", "예정", "복귀 대기", "처리 이력"]);
      for (let i = 0; i < 4; i++) {
        await tabs.nth(i).click();
        const row = panel.locator(".renewal-member-row").filter({ hasText: "가상 " + tabIds[i] });
        await row.locator("summary").click();
        await checkLink(page, row, tabIds[i]);
        if (!i && width === 390) await openFixture(page, row, "renewal", engine === "webkit");
        assert.equal(await panel.locator(".member-care a").count(), 1);
        assert.match(await row.innerText(), /잔여 0회.*최근 방문/s);
        assert.equal((await row.innerText()).includes("예상 소진 2027-01-03"), i === 0);
        assert.equal(await row.locator("[data-renewal-action]").count(), i === 3 ? 0 : 1);
        assert.ok((await row.locator(".renewal-member-link").getAttribute("href")).endsWith("members/detail/?id=" + tabIds[i]));
      }
      console.log(engine, width, "detail + four renewal views passed");
    }
    for (const key of ["excel_123", "90000002", "90000003", "90000004", "90000005", "90000006", "90000009", "90000010", "90000011", "90000014", "90000015", "90000016", "90000017", "90000018"]) {
      await visit(detail + key);
      await page.locator("#memberDetailCare").getByText("StudioMate 회원 원본 확인 필요").waitFor();
      assert.equal(await page.locator(".member-care a").count(), 0);
      if (key === "90000009") assert.match(await page.locator("#memberDetailWarnings").innerText(), /품질 이슈.*주의 신호/s);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    for (const role of ["manager", "instructor", "signed-out"]) await verify(browser, engine.name(), role);
    console.log(engine.name(), "ID and role guards passed");
  } finally {
    await browser.close();
  }
}
