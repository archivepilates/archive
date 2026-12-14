#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// No live URL, credentials, browser profile, package install, or source transformation.
// CORE_QA_ENGINES, CORE_QA_WIDTHS, CORE_QA_ROLE and CORE_QA_ROUTE narrow debugging runs.
const require = createRequire(import.meta.url);
const dependencyRoot = path.join(os.homedir(), "dev/archive-in-runtime");
const { chromium, webkit } = require(require.resolve("playwright", { paths: [path.dirname(fileURLToPath(import.meta.url)), dependencyRoot] }));
const root = await fs.realpath(fileURLToPath(new URL("../core/", import.meta.url)));
const output = await fs.mkdtemp("/tmp/core-desk-a41-ui-");
const fixedTime = "2026-12-07T03:00:00Z";
const date = "2026-12-07";
const roleName = { manager: "QA 관리자", instructor: "QA 강사" };
const instructorRoutes = new Set(["/", "/private/", "/inquiries/", "/sequence/", "/center-management/", "/climate/"]);
const externalTools = {
  imweb: "https://archivepilates.imweb.me/admin",
  gmail: "https://mail.google.com/mail/?authuser=home@archivepilates.com",
  smartplace: "https://new.smartplace.naver.com/",
  studiomate: "https://arcpilates.studiomate.kr/",
};
const types = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".webmanifest": "application/manifest+json",
};
const keep = (values, env) => process.env[env] ? values.filter(value => process.env[env].split(",").includes(String(value))) : values;
const engines = keep(["chromium", "webkit"], "CORE_QA_ENGINES");
const widths = keep([320, 390, 768, 1440], "CORE_QA_WIDTHS");
const roles = keep(["manager", "instructor", "signed-out"], "CORE_QA_ROLE");
const routes = keep((await fs.readdir(root, { recursive: true }))
  .filter(file => file === "index.html" || file.endsWith("/index.html"))
  .map(file => "/" + file.slice(0, -"index.html".length)).sort(), "CORE_QA_ROUTE");
const report = {
  output, fixedTime, engines, widths, roles, routes,
  scope: "Loopback-only CORE UI; synthetic SDK fixtures, no database/command writes, no external requests executed.",
  cases: [], checks: [], unavailable: [], failures: [], sources: {},
  cleanup: { contextsOpened: 0, contextsClosed: 0, browsers: {}, serverClosed: false },
};
assert.ok([engines, widths, roles, routes].every(list => list.length), "QA filter matched no cases");
const files = new Map();
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const firebasePattern = /^https:\/\/www\.gstatic\.com\/firebasejs\/\d+\.\d+\.\d+\/firebase-(app|auth|functions|firestore)\.js$/;
const firebaseConfig = 'window.KANGSAIN_FIREBASE_CONFIG = { apiKey: "qa-not-a-key", projectId: "qa-no-project", functionsRegion: "qa-only" };';
const fixture = {
  date, roleName,
  refund: {
    member: { memberId: "qa-person", memberName: "가상회원", maskedPhone: "010-****-0000" },
    ticket: { ticketKey: "qa-ticket", ticketName: "합성 그룹 10회", totalCount: 10, remainingCount: 8,
      usedCount: 2, paymentAmount: 200000, suggestedTicketKind: "count", calculationReady: true },
    calculation: { calculationHash: "a".repeat(32), paidAmount: 200000, usedAmount: 50000, remainingBalanceAmount: 150000,
      penaltyAmount: 20000, giftDeductionAmount: 0, refundAmount: 130000, message: "합성 안내\n예상 환불금액: 130,000원" },
  },
  schedule: ["2027-01-09", "2027-01-10", "2027-02-28"].map((date, index) => {
    const roster = Array.from({ length: [5, 2, 1][index] }, (_, i) => ({
      memberId: "qa-" + i, memberKey: date + "-" + i, memberName: "QA 수강생 " + (i + 1), canCancel: true,
    }));
    const externalRosterCount = roster.length;
    if (!index) roster.push({ memberName: "QA 내부 테스트", internalStaff: true });
    return { date, courseKind: "standard", capacity: 10, countSource: "tickets",
      occupiedCount: roster.length, externalRosterCount, internalStaffCount: roster.length - externalRosterCount,
      remainingSeats: 10 - roster.length, startAt: date + "T13:00:00+09:00", endAt: date + "T15:30:00+09:00", roster };
  }),
  record: { id: "qa-inquiry", category: "other", memberName: "QA 합성 문의", maskedPhone: "010-****-0000",
    status: "received", revision: 1, createdAt: "2026-12-06T00:00:00Z", answers: {}, review: {} },
  dutyRoster: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((weekday, index) => ({
    weekday, name: `QA 당번 ${index + 1}`, role: "QA 강사", color: "#835536",
  })),
  cleaningItems: [
    { id: "laundry", label: "수건 정리", help: "세탁,건조,수건 정리까지!" },
    { id: "coffee", label: "커피머신", help: "물받이 닦기" },
  ],
  docs: {
    refundCases: [{ id: "qa-case", studioId: "5330", memberName: "가상회원", ticketName: "합성 그룹 10회",
      status: "agreement_sent", eformsignDocumentId: "qa-doc", agreementSentAt: fixedTime, updatedAt: fixedTime,
      calculationHash: "a".repeat(32), calculation: { calculationHash: "a".repeat(32), refundAmount: 130000 },
      smsNotice: { status: "sent", provider: "solapi", providerMessageId: "qa-only", sentAt: fixedTime,
        deliveryStatus: "not_verified", calculationHash: "a".repeat(32) } }],
    memberProfiles: [{ id: "qa-person", memberId: "qa-person", name: "QA 검색회원", phone: "01000000000", activeTickets: [] }],
    member360Cards: [{ id: "qa-person", memberId: "qa-person", name: "QA 검색회원" }],
    alimtalkSends: [{ id: "qa-send", templateName: "QA 알림톡", status: "failed", updatedAt: "2026-12-06T03:00:00Z" }],
    memberSignupContracts: [{ id: "qa-contract", memberName: "QA 합성 계약", status: "waiting", updatedAt: "2026-12-06T03:00:00Z" }],
  },
};

// Intercept Firebase modules rather than bypassing the app's authentication/bootstrap code.
function mockSdk(origin, bundle) {
  const common = `import { fixture, qa, auth, reject, read, observe, signOut } from ${JSON.stringify(origin + "/__qa/sdk-state.mjs")};\n`;
  if (bundle === "app") return common + `
    export const initializeApp = () => ({ name: "core-desk-qa" });
    export const getApps = () => [];
  `;
  if (bundle === "auth") return common + `
    export const getAuth = () => auth;
    export const onAuthStateChanged = (_, fn) => observe(fn);
    export const getIdToken = async () => "synthetic-token";
    export { signOut };
    export const signInWithEmailAndPassword = () => reject("unexpected sign-in");
  `;
  if (bundle === "functions") return common + `
    export const getFunctions = () => ({});
    export const httpsCallable = (_, name) => async (args = {}) => {
      const action = args.action || "";
      qa.calls.push({ name, action, route: location.pathname });
      if (!auth.currentUser) return reject(name + ": signed out");
      const role = qa.role, manager = role === "manager", staffName = fixture.roleName[role];
      const session = { role, staffId: "qa-staff", staffName, mustChangePassword: false };
      if (name === "getCoreAccessSession") {
        qa.authorized = true;
        return { data: session };
      }
      if (!qa.authorized) return reject(name + ": before session verified");
      const access = { ok: true, manager, staffId: "qa-staff", name: staffName, staff: [], assignees: [], responseDelayHours: 24 };
      if (name === "memberInquiryStaff") {
        if (action === "access") return { data: access };
        if (action === "list") return { data: { ok: true, rows: [fixture.record], coverage: { note: "QA 범위" } } };
        if (action === "get" && args.id === fixture.record.id) return { data: { ok: true, row: fixture.record, events: [] } };
      }
      if (name === "coreCleaningChecklist" && action === "read") return { data: {
        today: fixture.date, date: args.date || fixture.date, items: fixture.cleaningItems, revision: 1, dutyRoster: fixture.dutyRoster,
        records: args.date ? [] : [{ id: "qa-clean", itemId: "laundry", itemLabel: "수건 정리",
          actorName: "QA 완료자", actorColor: "#367351", recordedAt: Date.parse(fixture.date + "T00:00:00Z"), status: "done" }],
      } };
      if (name === "getCoreInstructorWorkspace" && !manager) return { data: {
        date: fixture.date, staffName,
        lessons: [{ id: "qa-lesson", date: fixture.date, startTime: "13:00", title: "QA 오늘 수업", memberName: "QA 가상 회원" }],
        privateTasks: [{ id: "qa-report", date: fixture.date, startTime: "13:00", status: "pending", memberName: "QA 프라이빗",
          recordUrl: "https://in.archivepilates.com/private-chart/?r=qa-record&t=qa-token",
          reportUrl: "https://in.archivepilates.com/private-chart/?r=qa-report&t=qa-token" }],
      } };
      if (name === "getCoreAirConditioners") return { data: { checkedAt: fixture.date + "T03:00:00Z", devices: [] } };
      if (manager) {
        const { member, ticket, calculation } = fixture.refund;
        if (name === "getRefundMemberTickets") return { data: args.memberId === member.memberId
          ? { ok: true, member, tickets: [ticket] } : { ok: true, candidates: [member] } };
        if (args.memberId === member.memberId && args.ticketKey === ticket.ticketKey && args.normalUnitAmount === 25000) {
          if (name === "previewRefund") return { data: { ok: true, member, ticket, calculation } };
          if (args.confirmed && args.calculationHash === calculation.calculationHash) {
            if (name === "queueRefundStudioMateSms") return { data: { status: "sms_already_sent" } };
            if (name === "sendRefundAgreement") return { data: { status: "unknown" } };
          }
        }
        if (name === "getParkingDashboard") return { data: { vehicles: [], jobs: [], config: null } };
        if (name === "getInstructorLessonRegistrationDashboard") return { data: {
          counts: { completed: 1 }, items: [],
          schedule: { items: fixture.schedule },
        } };
        if (["getInstagramContentDashboard", "getVideoWatchDashboard", "getStudioMateReferralDashboard", "getInstructorEvaluationQuiz"].includes(name)) {
          return { data: { ok: true, items: [], campaigns: [], queues: [], quiz: null, staff: [] } };
        }
      }
      return reject(name + (action ? ":" + action : ""));
    };
  `;
  return common + `
    export const getFirestore = () => ({});
    const ref = args => ({ path: args.filter(value => typeof value === "string").join("/"), filters: [] });
    export const collection = (...args) => ref(args);
    export const doc = (...args) => ref(args);
    export const where = (field, op, value) => ({ field, op, value });
    export const orderBy = (field, direction) => ({ field, direction });
    export const limit = value => ({ limit: value });
    export const startAfter = () => ({ cursor: true });
    export const query = (ref, ...filters) => ({ ...ref, filters: [...ref.filters, ...filters] });
    export const getDoc = async ref => read(ref, true);
    export const getDocs = async ref => read(ref);
    export const getDocFromServer = getDoc;
    export const getDocsFromServer = getDocs;
    export function onSnapshot(ref, options, next, error) {
      const callback = typeof options === "function" ? options : next;
      let active = true;
      queueMicrotask(() => { if (active) { try { callback(read(ref, true)); } catch (err) { error?.(err); } } });
      return () => { active = false; };
    }
    export const Timestamp = { fromDate: date => ({ seconds: date.getTime()/1000, toDate: () => date }), now: () => Timestamp.fromDate(new Date()) };
    export const serverTimestamp = () => Timestamp.now();
    export const updateDoc = () => reject("updateDoc");
    export const setDoc = () => reject("setDoc");
    export const deleteDoc = () => reject("deleteDoc");
    export const addDoc = () => reject("addDoc");
    export const runTransaction = () => reject("runTransaction");
    export const writeBatch = () => reject("writeBatch");
  `;
}

const mockState = `
export const fixture = ${JSON.stringify(fixture)};
export const qa = window.__deskA41QA = { role: localStorage.getItem("qa-role"), authorized: false, reads: [], calls: [], rejected: [] };
export const auth = { currentUser: qa.role === "signed-out" ? null : {
  uid: "qa-user", email: "qa@example.invalid", phoneNumber: "01000000000", getIdToken: async () => "synthetic-token",
} };
const listeners = new Set();
export function observe(fn) {
  listeners.add(fn);
  queueMicrotask(() => { if (listeners.has(fn)) fn(auth.currentUser); });
  return () => listeners.delete(fn);
}
export async function signOut() {
  auth.currentUser = null; qa.authorized = false; localStorage.setItem("qa-role", "signed-out");
  for (const fn of listeners) fn(null);
}
export function reject(operation) {
  qa.rejected.push(operation);
  void window.__deskA41Reject?.(operation);
  throw Object.assign(new Error("Unexpected mock operation: " + operation), { code: "functions/permission-denied" });
}
export function read(ref, single = false) {
  const scope = ref.path.split("/")[0];
  const ownedSequence = scope === "sequenceNotes" && (
    ref.filters.some(filter => filter.field === "ownerUid" && filter.op === "==" && filter.value === auth.currentUser?.uid));
  const climateSignals = scope === "facilityClimateSignals" && ref.filters.some(filter => filter.limit === 16);
  qa.reads.push(ref.path);
  if (!auth.currentUser || !qa.authorized || (qa.role !== "manager" && !ownedSequence && !climateSignals))
    return reject("Firestore read outside synthetic role: " + ref.path);
  const rows = fixture.docs[scope] || [];
  const snapshot = row => ({ id: row?.id, exists: () => Boolean(row), data: () => row, metadata: { fromCache: false, hasPendingWrites: false } });
  if (single) return snapshot(rows.find(row => row.id === ref.path.split("/").at(-1)));
  const docs = rows.map(snapshot);
  return { size: docs.length, empty: !docs.length, docs, forEach: callback => docs.forEach(callback),
    metadata: { fromCache: false, hasPendingWrites: false } };
}
`;

function assetName(pathname) {
  const suffix = decodeURIComponent(pathname.replace(/^\/core(?=\/|$)/, "")).slice(1);
  if (suffix.split("/").some(segment => segment.startsWith(".")) || suffix.includes("\\")) return null;
  const file = !suffix || suffix.endsWith("/") ? suffix + "index.html" : suffix;
  return types[path.extname(file)] ? file : null;
}

async function serve(request, response) {
  if (!request.url.startsWith("/") || request.url.startsWith("//")) return response.writeHead(403).end();
  const url = new URL(request.url, "http://127.0.0.1");
  if (request.method !== "GET") return response.writeHead(405).end();
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-DNS-Prefetch-Control", "off");
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.gstatic.com; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self'; worker-src 'none'; form-action 'none'; base-uri 'self'");
  try {
    const send = (type, body) => response.writeHead(200, { "Content-Type": type }).end(body);
    if (url.pathname === "/__qa/sdk-state.mjs") return send("text/javascript", mockState);
    const file = assetName(url.pathname);
    if (!file) return response.writeHead(404).end();
    if (file === "firebase-config.js") return send("text/javascript", firebaseConfig);
    if (!files.has(file)) {
      const absolute = await fs.realpath(path.join(root, file));
      if (!absolute.startsWith(root + path.sep)) return response.writeHead(403).end();
      files.set(file, await fs.readFile(absolute));
    }
    return send(types[path.extname(file)], files.get(file));
  } catch {
    return response.writeHead(404).end();
  }
}

const server = http.createServer((request, response) => void serve(request, response));
server.on("connect", (_request, socket) => socket.destroy());
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;
const routeContexts = process.env.CORE_QA_ROUTE ? routes : [
  ...routes, "/core/", "/core/#renewalPipeline", "/core/inquiries/", "/core/sequence/", "/#renewalPipeline",
  "/sequence/studio.html",
];
const routeSlug = value => value.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "home";
const brief = error => String(error?.message || error).split("\n").filter(Boolean).slice(0, 5).join("\n");
async function bounded(promise, timeout, name) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${name} timed out after ${timeout}ms`)), timeout);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function geometry(frame) {
  return frame.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const saved = [document.documentElement, document.body].map(node =>
      [node, node.style.getPropertyValue("overflow-x"), node.style.getPropertyPriority("overflow-x")]);
    // Reveal overflow concealed by a defensive document-level clip; keep genuine inner scrollers.
    for (const [node] of saved) node.style.setProperty("overflow-x", "visible", "important");
    try {
      const docWidth = Math.max(document.body.scrollWidth, document.documentElement.scrollWidth);
      const offenders = [...document.querySelectorAll("body *")].filter(node => {
        const rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height || (rect.right <= viewport + 2 && rect.left >= -2)) return false;
        if (getComputedStyle(node).position === "fixed" && rect.right <= 0) return false;
        for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (["auto", "scroll", "hidden", "clip"].includes(style.overflowX) && parent.getBoundingClientRect().right <= viewport + 2) return false;
        }
        return true;
      }).slice(0, 8).map(node => node.id || node.classList?.[0] || node.localName);
      return { viewport, docWidth, offenders };
    } finally {
      for (const [node, value, priority] of saved) {
        if (value) node.style.setProperty("overflow-x", value, priority);
        else node.style.removeProperty("overflow-x");
      }
    }
  });
}

async function openEntry(page, role, entry) {
  const route = new URL(entry, origin).pathname.replace(/^\/core(?=\/|$)/, "");
  const response = await page.goto(origin + entry, { waitUntil: "domcontentloaded" });
  assert.ok(response?.ok(), `${entry}: expected a locally served entry document`);
  assert.ok(await page.locator("html").getAttribute("data-core-desk-theme") !== null, "CORE theme is wired on this entry");
  if (route === "/inquiries/") {
    await page.locator(role === "signed-out" ? "#login-needed" : "#workspace").waitFor();
    if (role === "signed-out") assert.equal(await page.locator("#workspace").isVisible(), false);
    else await page.locator("#request-list .queue-item").first().waitFor();
  } else if (role === "signed-out") {
    await page.getByRole("button", { name: "로그인", exact: true }).waitFor();
    assert.equal(await page.locator(".shell").isVisible(), false);
    assert.equal(await page.locator("[data-sequence-studio][src]").count(), 0);
  } else if (role === "manager") {
    await page.locator(".shell").waitFor();
    await page.waitForFunction(() => document.querySelector("#refreshButton")?.getAttribute("aria-busy") !== "true");
  } else {
    if (route === "/") await page.waitForURL(/\/private\/$/);
    await page.locator("#coreInstructorAccess").waitFor();
    assert.equal(await page.locator(".shell").isVisible(), false, "Operator shell hidden from instructor");
    if (!instructorRoutes.has(route)) await page.getByRole("heading", { name: "접근할 수 없는 페이지" }).waitFor();
    else if (route === "/" || route === "/private/") await page.getByText("QA 프라이빗", { exact: true }).waitFor();
  }
  if (role !== "signed-out" && route === "/sequence/") {
    const studio = page.frameLocator("[data-sequence-studio]");
    await studio.locator("#tab-write:enabled").waitFor();
    assert.ok(await studio.locator("html").getAttribute("data-core-desk-theme") !== null, "CORE theme is wired on the sequence editor");
  }
  if (role !== "signed-out" && route === "/center-management/") {
    await page.getByRole("heading", { name: "수건 정리" }).waitFor();
  }
}

async function snapshot(page, name) {
  const file = path.join(output, `${name}.png`);
  await page.screenshot({ path: file, animations: "disabled", timeout: 5000 });
  return file;
}

async function checkCase(fixturePage, engine, role, width, entry, fn) {
  const label = `${engine}-${role}-${width}-${routeSlug(entry)}`;
  const { page } = fixturePage;
  const result = { engine, role, width, entry, errors: [] };
  report.cases.push(result);
  fixturePage.active = result;
  try {
    await page.goto("about:blank", { waitUntil: "commit" });
    await bounded(fn(page, result, label), entry.startsWith("@") ? 60000 : 18000, label);
  } catch (error) {
    result.errors.push(brief(error));
    result.screenshot ??= await snapshot(page, label + "-failure").catch(() => undefined);
  } finally {
    const state = await bounded(page.evaluate(() => window.__deskA41QA), 3000, "Mock telemetry").catch(error => {
      result.errors.push(brief(error));
      return null;
    });
    result.state = state;
    for (const rejected of state?.rejected ?? []) if (!result.errors.includes(rejected)) result.errors.push(rejected);
    if (role === "signed-out" && (state?.reads.length || state?.calls.length)) result.errors.push("Signed-out dashboard read data");
    fixturePage.active = null;
    if (result.errors.length) report.failures.push({ label, errors: result.errors });
  }
}

async function matrixCheck(page, result, label) {
  const { entry, role, width } = result;
  if (entry === "/sequence/studio.html") {
    await page.goto(origin + entry, { waitUntil: "commit" });
    await page.waitForURL(origin + "/sequence/");
    if (role === "signed-out") {
      await page.getByRole("button", { name: "로그인", exact: true }).waitFor();
      assert.equal(await page.locator("[data-sequence-studio][src]").count(), 0);
    } else await page.frameLocator("[data-sequence-studio]").locator("#tab-write:enabled").waitFor();
  } else await openEntry(page, role, entry);
  result.layout = await geometry(page);
  assert.ok(result.layout.docWidth <= result.layout.viewport + 2, `Document overflow: ${JSON.stringify(result.layout)}`);
  if (width <= 768) {
    result.externalButtonHeights = await page.locator('main a[target="_blank"]:visible').evaluateAll(nodes =>
      nodes.filter(node => getComputedStyle(node).display !== "inline").map(node => Math.round(node.getBoundingClientRect().height)));
    assert.ok(result.externalButtonHeights.every(h => h <= 88), `Oversized external links: ${result.externalButtonHeights}`);
  }
  const studio = page.frames().find(frame => /\/sequence\/studio\.html/.test(frame.url()));
  if (studio) {
    result.editorLayout = await geometry(studio);
    assert.ok(result.editorLayout.docWidth <= result.editorLayout.viewport + 2, `Sequence iframe overflow: ${JSON.stringify(result.editorLayout)}`);
  }
  const route = new URL(entry, origin).pathname;
  if (role === "manager" && route === "/refunds/") {
    await page.locator(".refund-history-panel summary").click();
    await page.getByText("SOLAPI 접수", { exact: true }).waitFor();
    const progress = await page.locator(".refund-progress dd").allTextContents();
    assert.deepEqual(progress, ["예상액 산정", "SOLAPI 접수", "요청 발송 기록", "이폼싸인 확인 필요", "결제 내역 확인 필요"]);
    await page.locator("#refundMemberName").fill("가상회원");
    await page.locator("#refundLookupButton").click();
    await page.locator(".refund-candidate-option").click();
    await page.locator("#refundNormalUnitAmount").fill("25000");
    await page.locator("#refundPreviewButton").click();
    await page.locator("#refundUnified summary").click();
    assert.equal(await page.locator("#refundUnifiedBody").textContent(), fixture.refund.calculation.message);
    assert.equal(await page.getByRole("button", { name: "환불 내역 확인·서명" }).isEnabled(), false);
    assert.equal(await page.locator("#refundUnified a").count(), 0);
    assert.ok((await geometry(page)).docWidth <= width + 2, "Refund preview overflow");
    await page.locator("#refundUnified").scrollIntoViewIfNeeded();
    result.refundPreview = await snapshot(page, label + "-preview");
    const check = page.locator("#refundConfirmCheck");
    await check.check();
    await page.locator("#refundSmsButton").click();
    await page.locator("#refundSmsStatus").getByText(/중복 요청/).waitFor();
    await page.locator("#refundSendButton").click();
    await page.locator("#refundSendStatus").getByText(/불명확/).waitFor();
    await check.uncheck();
    await check.check();
    for (const id of ["refundSendButton", "refundSmsButton"]) assert.equal(await page.locator("#" + id).isEnabled(), false);
    await page.locator("#refundNormalUnitAmount").fill("20000");
    assert.equal(await page.locator("#refundSendPanel").isVisible(), false);
    assert.equal(await page.locator("#refundUnifiedBody").textContent(), "");
  }
  if (role === "manager" && ["/", "/core/"].includes(route)) {
    assert.equal(await page.locator("#homeDeskDate").getAttribute("datetime"), date);
    await checkDecorations(page);
    const arrows = await page.locator("[data-external-tool] .external-tool-arrow").evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.visibility === "visible" &&
        style.clipPath === "none" && Number(style.opacity) > 0;
    }));
    assert.deepEqual(arrows, [true, true, true, true], "Each external shortcut has a rendered arrow");
  }
  if (["/", "/core/"].includes(route)) {
    const renewal = page.locator("#renewalPipeline");
    if (role === "manager" && entry.endsWith("#renewalPipeline")) {
      await renewal.waitFor();
      assert.equal(await renewal.getAttribute("open"), "", "Legacy renewal deep link opens the section");
      assert.deepEqual(await renewal.getByRole("tab").allTextContents(), ["오늘 연락", "예정", "복귀 대기", "처리 이력"]);
      await renewal.locator("summary").scrollIntoViewIfNeeded();
    } else {
      await renewal.waitFor({ state: "hidden" });
      assert.equal(await page.getByText("재등록 관리", { exact: true }).isVisible(), false);
    }
  }
  if (role === "manager" && ["/", "/core/", "/instructor-lessons/"].includes(route)) {
    const lesson = route === "/instructor-lessons/";
    const tools = page.locator(lesson ? ".instructor-tool-grid.compact" : ".core-desk-tools .external-tool-grid");
    await tools.waitFor();
    const quickGrid = await tools.evaluate(grid => ({
      cols: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
      raised: [...grid.querySelectorAll("a")].map(a => ({
        height: a.getBoundingClientRect().height,
        shadow: getComputedStyle(a).boxShadow,
      })),
    }));
    assert.equal(quickGrid.cols, width >= 896 ? 4 : 2);
    assert.equal(quickGrid.raised.length, 4);
    assert.ok(quickGrid.raised.every(a => a.height >= 44 && a.shadow !== "none"));
    const focus = tools.locator("a").first();
    await page.keyboard.press("Tab");
    await focus.focus();
    assert.equal(await focus.evaluate(a => getComputedStyle(a).outlineColor), "rgb(43, 98, 170)");
    await focus.blur();
    if (lesson) {
      assert.equal(await page.locator(".instructor-annual-program").evaluate(el => getComputedStyle(el).borderTopColor), "rgb(216, 210, 198)");
      const card = page.locator(".instructor-seat-item").first();
      await card.getByText("잔여 4석", { exact: true }).waitFor();
      await checkInlineRoster(page, page, label, false);
      const complete = page.locator('[data-instructor-registration-filter="completed"]');
      await complete.click();
      assert.equal(await complete.getAttribute("aria-pressed"), "true");
      await page.locator(".instructor-registration-panel > summary").click();
      await page.locator("#instructorLessonCourseKind").selectOption("waitlist");
      await page.locator("#instructorLessonPaymentMethod").waitFor({ state: "hidden" });
      await page.locator("#instructorLessonCourseKind").selectOption("standard");
      await page.locator("#instructorLessonPaymentMethod").waitFor({ state: "visible" });
      await page.locator(".instructor-registration-panel > summary").click();
      await page.locator('[data-instructor-registration-filter="active"]').click();
    } else {
      assert.equal(await page.locator(".core-desk-toolbar").evaluate(el => getComputedStyle(el).borderBottomColor), "rgb(216, 210, 198)");
      assert.equal(await page.locator(".core-desk-poster").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(239, 75, 35)");
    }
    await page.evaluate(() => scrollTo(0, 0));
  }
  if (role === "manager" || (width === 390 && (role === "signed-out" || instructorRoutes.has(route)))) {
    result.screenshot = await snapshot(page, label);
  }
}

async function checkInlineRoster(page, scope, label, touch) {
  const detail = scope.locator("#instructorLessonScheduleDetail");
  const triggers = scope.locator("[data-instructor-schedule-date]");
  const activate = async button => {
    if (touch) return button.tap();
    await button.focus();
    await button.press("Enter");
    assert.ok(await button.evaluate(el => el === document.activeElement));
  };
  for (const [i, item] of fixture.schedule.entries()) {
    const button = triggers.nth(i);
    assert.equal(await button.innerText(), "수강 명단 보기");
    await activate(button);
    assert.equal(await button.innerText(), "수강 명단 접기");
    assert.equal(await scope.locator('[data-instructor-schedule-date][aria-expanded="true"]').count(), 1);
    assert.equal(await button.evaluate(el => el.nextElementSibling?.id), "instructorLessonScheduleDetail");
    assert.equal(await detail.locator(".instructor-lesson-roster-row").count(), item.roster.length);
    assert.equal(await detail.getByText("QA 내부 테스트").count(), item.internalStaffCount);
    assert.equal(await detail.locator("[data-instructor-cancel-date]").count(), item.externalRosterCount);
    const [trigger, roster] = await Promise.all([button.boundingBox(), detail.boundingBox()]);
    assert.ok(roster.y >= trigger.y + trigger.height - 1 && roster.y <= trigger.y + trigger.height + 20);
    assert.ok(roster.y >= 0 && roster.y < page.viewportSize().height - 60, "selected date and roster are in view");
    assert.ok(await detail.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (i === 1) await snapshot(page, label + "-roster");
  }
  await detail.locator("[data-instructor-cancel-date]").first().click();
  const dialog = scope.locator("#instructorLessonCancellationDialog");
  assert.ok(await dialog.isVisible());
  assert.match(await dialog.innerText(), /2027-02-28/);
  // The dialog is hidden before its close handler restores focus to the original action.
  await dialog.evaluate(node => new Promise(resolve => {
    node.addEventListener("close", () => resolve(), { once: true });
    node.querySelector("#instructorLessonCancellationClose").click();
  }));
  assert.ok(await detail.locator("[data-instructor-cancel-date]").first().evaluate(el => el === document.activeElement));
  await activate(triggers.last());
  assert.equal(await detail.isVisible(), false);
  assert.equal(await triggers.last().getAttribute("aria-expanded"), "false");
}

async function mobileInstructorTools(page, result, label) {
  await openEntry(page, "manager", "/");
  const menu = page.getByRole("button", { name: "메뉴", exact: true });
  if (await menu.isVisible()) await menu.tap();
  const group = page.locator('.core-nav-group:has([data-section="instructor-lessons"])');
  if (!await group.evaluate(node => node.open)) await group.locator("summary").click();
  await group.locator('[data-section="instructor-lessons"]').click();
  await page.waitForURL(origin + "/instructor-lessons/");
  const frame = page.frameLocator("[data-core-navigation-frame]:not([hidden])");
  const tools = frame.locator(".instructor-tool-grid.compact");
  await frame.locator(".instructor-seat-item").first().waitFor();
  assert.deepEqual(await tools.locator("a").evaluateAll(links => links.map(a => a.getAttribute("href"))),
    [externalTools.studiomate, "https://www.eformsign.com/", "../messages/", "../rules/#welcome"]);
  const measure = () => tools.evaluate(grid => {
    const box = grid.getBoundingClientRect();
    const next = document.querySelector(".instructor-annual-program").getBoundingClientRect();
    return {
      heights: [...grid.querySelectorAll("a")].map(a => Math.round(a.getBoundingClientRect().height)),
      height: Math.round(box.height), gap: Math.round(next.top - box.bottom),
      clipped: [...grid.querySelectorAll("a, strong, small")].some(el =>
        el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1),
    };
  });
  const layout = await measure();
  result.tools = layout;
  assert.ok(layout.heights.every(h => h >= 48 && h <= 76) && !layout.clipped, JSON.stringify(layout));
  assert.ok(layout.height <= 174 && layout.gap >= 0 && layout.gap <= 24, JSON.stringify(layout));
  await checkInlineRoster(page, frame, label, true);
  await frame.locator(".instructor-annual-program summary").click();
  await frame.locator("#instructorLessonScheduleList").evaluate(list => {
    const item = list.querySelector(".instructor-seat-item");
    for (let i = 0; i < 18; i++) list.append(item.cloneNode(true));
  });
  await tools.evaluate(el => el.scrollIntoView({ block: "start" }));
  assert.deepEqual(await measure(), layout, "Long schedules cannot expand the tool rows or leave empty space");
  result.screenshot = await snapshot(page, label);
}

async function step(result, name, fn) {
  try {
    await fn();
    report.checks.push({ engine: result.engine, width: result.width, role: result.role, name, ok: true });
  } catch (error) {
    result.errors.push(`${name}: ${brief(error)}`);
    report.checks.push({ engine: result.engine, width: result.width, role: result.role, name, ok: false });
  }
}

async function checkDecorations(page) {
  const heading = await page.locator(".core-desk-poster h1.core-desk-title").evaluate(node => {
    const rect = node.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(node);
    const textRect = text.getBoundingClientRect();
    return { width: rect.width, height: rect.height, textWidth: textRect.width, textHeight: textRect.height,
      clipPath: getComputedStyle(node).clipPath, label: node.textContent.trim() };
  });
  assert.ok(heading.width > 32 && heading.height > 16 && heading.textWidth > 32 && heading.textHeight > 16 &&
    heading.clipPath === "none" && /운영 데스크/.test(heading.label),
    `Desk title is visually clipped: ${JSON.stringify(heading)}`);
  await page.waitForFunction(() => document.querySelector(".core-desk-emblem")?.naturalWidth > 0);
  const logo = await page.locator(".core-desk-poster .core-desk-emblem").evaluate(node => {
    const item = node.getBoundingClientRect();
    const poster = node.closest(".core-desk-poster").getBoundingClientRect();
    const style = getComputedStyle(node);
    return { width: item.width, height: item.height, asset: new URL(node.src).pathname,
      borderRadius: style.borderRadius, alt: node.getAttribute("alt"),
      contained: item.left >= poster.left && item.top >= poster.top && item.right <= poster.right && item.bottom <= poster.bottom };
  });
  assert.equal(await page.locator(".core-desk-poster .core-desk-art").count(), 0);
  assert.ok(logo.contained && logo.width >= 24 && logo.width <= 44 && Math.abs(logo.width - logo.height) < 1, JSON.stringify(logo));
  assert.match(logo.asset, /\/icons\/archive-pilates-icon-192\.png$/);
  assert.equal(logo.borderRadius, "50%");
  assert.equal(logo.alt, "");
}

async function managerSmoke(page, result, label) {
  const base = result.width === 390 ? "/core/" : "/";
  await openEntry(page, "manager", base);
  await step(result, "Desk heading, external destinations, safe new-tab targets", async () => {
    await page.getByRole("heading", { level: 1, name: /운영 데스크/ }).waitFor();
    for (const [tool, destination] of Object.entries(externalTools)) {
      const link = page.locator(`a[data-external-tool="${tool}"]`);
      assert.equal(await link.count(), 1, tool);
      assert.ok(await link.isVisible(), tool);
      assert.equal(await link.getAttribute("href"), destination, tool);
      assert.equal(await link.getAttribute("target"), "_blank", tool);
      assert.match(await link.getAttribute("rel") || "", /\bnoopener\b/, tool);
    }
  });
  await step(result, "Real work row destinations and filters", async () => {
    const rows = page.locator("#homeDecisionList li[data-home-work]");
    const filters = page.locator("#homeDeskFilters");
    assert.equal(await rows.count(), 3);
    for (const [key, title, href] of [
      ["messages", "알림톡 실패 점검", "messages/"],
      ["inquiries", "회원 문의함", "inquiries/"],
      ["contracts", "전자계약 상태", "member-registration/"],
    ]) {
      const filter = filters.locator(`[data-home-work-filter="${key}"]`);
      if (result.width <= 390) {
        assert.ok((await filter.boundingBox())?.height >= 43.5, `${key} touch target below 44px`);
        await filter.tap();
      } else await filter.click();
      const link = rows.locator("a:visible");
      assert.equal(await link.count(), 1);
      assert.match(await link.innerText(), new RegExp(title));
      assert.equal(await link.evaluate(node => new URL(node.href).pathname), base + href);
      if (key === "messages") assert.doesNotMatch(await link.innerText(), /오늘.*실패/, "A recent sample must not be labeled today's failures");
      if (key === "contracts") assert.doesNotMatch(await link.innerText(), /발송 실패/, "Waiting for signature is not transport failure");
      assert.equal(await filter.getAttribute("aria-pressed"), "true");
    }
    await filters.locator('[data-home-work-filter="all"]').click();
    assert.equal(await rows.locator("a:visible").count(), 3);
  });
  await step(result, "Responsive input, keyboard search and restored focus", async () => {
    const search = page.getByRole("button", { name: /회원 또는 업무 검색/ });
    if (result.width <= 390) assert.ok((await search.boundingBox())?.height >= 43.5, "Search touch target below 44px");
    const initial = page.locator('#homeDeskFilters [data-home-work-filter="all"]');
    const next = page.locator('#homeDeskFilters [data-home-work-filter="messages"]');
    await initial.focus();
    await page.keyboard.press("Tab");
    if (result.engine === "webkit" && !await next.evaluate(node => node === document.activeElement)) {
      // macOS WebKit's native full keyboard traversal can require Option-Tab.
      await initial.focus();
      await page.keyboard.press("Alt+Tab");
    }
    const focus = await next.evaluate(node => {
      const style = getComputedStyle(node);
      return {
        reached: node === document.activeElement, focusVisible: node.matches(":focus-visible"),
        styled: (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 1) || style.boxShadow !== "none",
        active: document.activeElement?.id || document.activeElement?.getAttribute("data-home-work-filter") || document.activeElement?.tagName,
      };
    });
    assert.ok(focus.reached && focus.focusVisible && focus.styled, `Inbox keyboard focus: ${JSON.stringify(focus)}`);
    await search.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    const input = dialog.getByRole("searchbox");
    await input.fill("환불");
    await dialog.getByRole("link", { name: /환불/ }).first().waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await search.evaluate(node => node === document.activeElement), "Search focus was not restored");
  });
  await step(result, "Reduced motion and native scroll", async () => {
    assert.equal(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), true);
    assert.equal(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), result.width <= 390);
    const row = page.locator("#homeDecisionList a").first();
    if (result.width > 390) await row.hover();
    assert.equal(await row.locator(".core-desk-arrow").evaluate(node => getComputedStyle(node).transform), "none");
    if (result.width > 390 && await page.evaluate(() => document.scrollingElement.scrollHeight > innerHeight + 40)) {
      await page.mouse.move(result.width - 30, 300);
      await page.mouse.wheel(0, 360);
      await page.waitForFunction(() => scrollY > 40);
      await page.evaluate(() => scrollTo(0, 0));
    }
  });
  await step(result, "Real work destination and browser Back", async () => {
    const link = page.locator('#homeDecisionList li[data-home-work="inquiries"] a');
    await link.click();
    await page.waitForURL(/\/inquiries\/$/);
    await page.waitForFunction(() => {
      const destination = document.querySelector("[data-core-navigation-frame]:not([hidden])");
      const body = destination?.contentDocument || document;
      return Boolean(body.querySelector("#request-list .queue-item"));
    });
    await page.goBack();
    await page.waitForURL(origin + base);
    await page.waitForFunction(() => {
      const destination = document.querySelector("[data-core-navigation-frame]:not([hidden])");
      const body = destination?.contentDocument || document;
      return Boolean(body.querySelector("#homeDecisionList li[data-home-work]"));
    });
  });
  await step(result, "Manager navigation keeps home and four groups", async () => {
    await openEntry(page, "manager", base);
    const nav = page.getByRole("navigation", { name: "운영 메뉴" });
    const menu = page.getByRole("button", { name: "메뉴", exact: true });
    if (await menu.isVisible()) await menu.tap();
    assert.equal(await nav.locator(".core-nav-group").count(), 4);
    const home = nav.locator('[data-section="home"]');
    assert.equal(await home.getAttribute("aria-current"), "page");
    assert.equal(await home.evaluate(node => new URL(node.href).pathname), base);
  });
  await step(result, "Renewal stays off the default home and returns through browser history", async () => {
    const group = page.locator(".core-nav-group").filter({ has: page.locator('[data-section="renewal"]') });
    if (!await group.evaluate(node => node.open)) await group.locator("summary").click();
    const link = group.locator('[data-section="renewal"]');
    const renewal = page.locator("#renewalPipeline");
    await renewal.waitFor({ state: "hidden" });
    await link.click();
    await page.waitForURL(origin + base + "#renewalPipeline");
    await renewal.waitFor();
    assert.equal(await renewal.getAttribute("open"), "");
    assert.equal(await link.getAttribute("aria-current"), "page");
    await page.goBack();
    await page.waitForURL(origin + base);
    await renewal.waitFor({ state: "hidden" });
    assert.equal(await renewal.getAttribute("open"), null);
    await page.goForward();
    await page.waitForURL(origin + base + "#renewalPipeline");
    await renewal.waitFor();
    assert.equal(await renewal.getAttribute("open"), "");
  });
  await step(result, "Parking and pricing panels without submitting", async () => {
    await openEntry(page, "manager", base);
    for (const [id, form] of [["parkingTools", "parkingRegistrationForm"], ["pricingInquiry", "pricingInquiryForm"]]) {
      const panel = page.locator(`#${id}`);
      if (!await panel.evaluate(node => node.open)) await panel.locator("summary").click();
      await page.locator(`#${form}`).waitFor();
      assert.ok((await geometry(page)).docWidth <= result.width + 2, `${id} overflows when expanded`);
    }
  });
  await step(result, "Member search and renewal legacy entry", async () => {
    await openEntry(page, "manager", "/members/");
    await page.locator("#memberSearchInput").fill("QA 검색회원");
    await page.getByText("QA 검색회원", { exact: true }).first().waitFor();
    await openEntry(page, "manager", "/core/#renewalPipeline");
    await page.locator("#renewalPipelineList").waitFor();
  });
  await step(result, "Inquiry list, detail, status and filter without mutations", async () => {
    await openEntry(page, "manager", "/inquiries/");
    await page.locator("#request-list .queue-item").first().click();
    await page.locator("#request-detail").waitFor();
    assert.match(await page.locator("#detail-status").innerText(), /접수/);
    await page.locator("#status-filter").selectOption("completed");
    assert.equal(await page.locator("#request-list .queue-item").count(), 0);
  });
  await step(result, "Messages and contract list mount without send", async () => {
    await openEntry(page, "manager", "/messages/");
    await page.locator("#messagesSendList").waitFor({ state: "attached" });
    await openEntry(page, "manager", "/member-registration/");
    await page.locator("#memberRegistrationList").waitFor({ state: "attached" });
  });
  await openEntry(page, "manager", base);
  result.screenshot = await snapshot(page, label);
}

async function sharedSmoke(page, result, label) {
  if (result.role === "instructor") {
    await step(result, "Instructor tabs and safe private report route", async () => {
      await openEntry(page, result.role, "/private/");
      assert.equal(await page.getByRole("navigation", { name: "강사 메뉴" }).getByRole("link").count(), 4);
      const reportLink = page.getByRole("link", { name: "리포트 확인" });
      assert.equal(await reportLink.getAttribute("href"), "https://in.archivepilates.com/private-chart/?r=qa-report&t=qa-token");
      assert.equal(await reportLink.getAttribute("target"), "_blank");
    });
  }
  await step(result, "Cleaning completion styling, ordering and read-only refresh", async () => {
    await openEntry(page, result.role, "/center-management/");
    assert.equal(await page.locator(".cleaning-card").first().getAttribute("data-state"), "unrecorded");
    await page.locator('.cleaning-card[data-state="done"][data-has-actor-color]').waitFor();
    await page.locator(".cleaning-duty-today:visible").waitFor();
    await page.getByRole("button", { name: "새로고침", exact: true }).last().click();
    await page.locator('.cleaning-card[data-state="done"] h3').waitFor();
  });
  await step(result, "Sequence editor mounts, empty preview validates and library opens without saving", async () => {
    await openEntry(page, result.role, "/sequence/");
    const studio = page.frameLocator("[data-sequence-studio]");
    await studio.locator("#tab-preview").click();
    await studio.getByText("수업명을 먼저 입력해주세요.", { exact: true }).waitFor();
    for (const tab of ["library", "write"]) {
      const button = studio.locator(`#tab-${tab}`);
      await button.click();
      assert.equal(await button.getAttribute("aria-selected"), "true");
      await studio.locator(`#view-${tab}`).waitFor();
    }
    result.screenshot = await snapshot(page, label);
  });
}

async function motionSmoke(page, result) {
  await openEntry(page, "manager", "/");
  await step(result, "Precise pointer underlines work row and moves arrow 3px only", async () => {
    assert.equal(await page.evaluate(() => matchMedia("(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)").matches), true);
    const row = page.locator("#homeDecisionList .core-desk-row").first();
    await row.hover();
    await page.waitForFunction(() => {
      const arrow = document.querySelector("#homeDecisionList .core-desk-row:hover .core-desk-arrow");
      if (!arrow) return false;
      const value = getComputedStyle(arrow).transform;
      if (value === "none") return false;
      const transform = new DOMMatrixReadOnly(value);
      return transform.m41 >= 2.9 && transform.m41 <= 3.01 && transform.m42 === 0;
    });
    assert.match(await row.locator("strong").evaluate(node => getComputedStyle(node).textDecorationLine), /underline/);
  });
}

async function contextRun(browser, engine, role, width, motionOnly = false) {
  const mobile = width <= 390, blocked = [];
  const viewport = { width, height: mobile ? 844 : width === 768 ? 1024 : 900 };
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, locale: "ko-KR", timezoneId: "Asia/Seoul",
    reducedMotion: motionOnly ? "no-preference" : "reduce", serviceWorkers: "block",
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "qa-role", value: role }] }] },
  });
  report.cleanup.contextsOpened++;
  try {
    await context.routeWebSocket("**/*", socket => {
      blocked.push({ type: "websocket", origin: new URL(socket.url()).origin });
      socket.close();
    });
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const sdk = request.url().match(firebasePattern);
      if (sdk && request.method() === "GET") {
        return route.fulfill({ contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: mockSdk(origin, sdk[1]) });
      }
      if (request.method() === "GET" && url.origin === origin && (url.pathname === "/__qa/sdk-state.mjs" || assetName(url.pathname))) {
        return route.continue();
      }
      blocked.push({ type: request.resourceType(), method: request.method(), origin: url.origin, path: url.pathname });
      return route.abort("blockedbyclient");
    });
    const page = await bounded(context.newPage(), 10000, "Create isolated page");
    page.setDefaultTimeout(4000);
    page.setDefaultNavigationTimeout(10000);
    await page.clock.setFixedTime(new Date(fixedTime));
    const fixturePage = { page, active: null };
    await page.exposeBinding("__deskA41Reject", (_, operation) => fixturePage.active?.errors.push(operation));
    page.on("pageerror", error => fixturePage.active?.errors.push(brief(error)));
    page.on("response", response => {
      if (response.url().startsWith(origin + "/") && response.status() >= 400) {
        fixturePage.active?.errors.push(`Local asset ${response.status()}: ${new URL(response.url()).pathname}`);
      }
    });
    if (motionOnly) {
      await checkCase(fixturePage, engine, role, width, "@pointer-motion", motionSmoke);
      return;
    }
    for (const entry of routeContexts) await checkCase(fixturePage, engine, role, width, entry, matrixCheck);
    if (role === "manager" && mobile && routes.includes("/instructor-lessons/")) {
      await checkCase(fixturePage, engine, role, width, "@instructor-tools", mobileInstructorTools);
    }
    if (!process.env.CORE_QA_ROUTE && [390, 1440].includes(width)) {
      if (role === "manager") await checkCase(fixturePage, engine, role, width, "@manager-workflows", managerSmoke);
      if (role !== "signed-out") await checkCase(fixturePage, engine, role, width, "@common-workflows", sharedSmoke);
    }
  } finally {
    if (blocked.length) report.failures.push({ label: `${engine}-${role}-${width} network guard`, errors: blocked });
    await context.close();
    report.cleanup.contextsClosed++;
  }
}

try {
  for (const engine of engines) {
    let browser;
    try {
      browser = await ({ chromium, webkit }[engine]).launch({
        headless: true, timeout: 12000, proxy: { server: origin, bypass: "127.0.0.1" },
      });
    } catch (error) {
      report.unavailable.push({ engine, reason: brief(error) });
      continue;
    }
    try {
      for (const width of widths) {
        for (const role of roles) await contextRun(browser, engine, role, width);
        if (width === 1440 && roles.includes("manager") && !process.env.CORE_QA_ROUTE) {
          await contextRun(browser, engine, "manager", width, true);
        }
        console.log(`${engine} ${width}px: ${report.cases.filter(item => item.engine === engine && item.width === width).length} cases checked`);
      }
    } finally {
      await browser.close();
      report.cleanup.browsers[engine] = !browser.isConnected() && browser.contexts().length === 0;
    }
  }
} catch (error) {
  report.failures.push({ label: "harness", errors: [brief(error)] });
} finally {
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  report.cleanup.serverClosed = !server.listening;
  for (const [file, bytes] of files) {
    report.sources[file] = digest(bytes);
    const current = await fs.readFile(path.join(root, file)).catch(() => null);
    if (!current?.equals(bytes)) report.failures.push({ label: "source changed during run", errors: [file] });
  }
  report.limitations = [
    "Mock role/session access is UI evidence, not production authentication or Firestore rule verification.",
    "No external destinations opened. Private report editor is an ARCHIVE IN route excluded from this CORE-only server; saves, submissions, delivery and printing were not exercised.",
    "Reduced-motion route matrix plus a precise desktop pointer check. No screen-reader or exhaustive visual comparison claim.",
  ];
  report.ok = report.cases.length > 0 && !report.unavailable.length && !report.failures.length;
  await fs.writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ result: report.ok ? "PASS" : "ATTENTION", cases: report.cases.length,
    failures: report.failures.length, unavailable: report.unavailable, cleanup: report.cleanup,
    report: path.join(output, "report.json") }, null, 2));
  if (!report.ok) process.exitCode = 1;
}
