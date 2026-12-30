#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { build } from "esbuild";
import { chromium, webkit } from "playwright";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = await fs.mkdtemp(path.join(os.tmpdir(), "core-instructor-access-ui-"));
const fixedTime = "2026-10-11T00:00:00.000Z";
const dutyWeekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dutyWeekLabels = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"];
const makeDutyRoster = (prefix = "QA") => dutyWeekdays.map((weekday, index) => ({
  weekday, name: `${prefix} ${"ABCDEFG"[index]}`, role: `테스트 ${index + 1}`,
  color: ["#32517a", "#8d4128", "#356b5e", "#c45720", "#635078", "#3e5b68", "#486a29"][index],
}));
const cleaningAreas = [
  ["trash-desk", "데스크 쓰레기통", "trash"], ["trash-meeting", "회의실 쓰레기통", "trash"],
  ["trash-main", "메인 쓰레기통", "trash"], ["trash-locker", "탈의실 쓰레기통", "trash"],
  ["trash-chair", "체어룸 쓰레기통", "trash"], ["trash-reformer", "리포머룸 쓰레기통", "trash"],
  ["trash-barrel", "바렐룸 쓰레기통", "trash"], ["coffee", "커피머신", "coffee", "물받이 닦기"],
  ["sink", "세면대", "sink"], ["locker", "탈의실", "locker"], ["shower", "샤워실 청소", "shower"],
  ["shower-supplies", "샤워실 비품 보충", "shower-supplies", "비품 확인"],
  ["laundry", "수건 정리", "laundry", "세탁,건조,수건 정리까지!"], ["robot", "로봇청소기 먼지통", "robot"],
  ["qa-custom-trash", "탈의실 휴지통", "trash"], ["qa-custom-window", "창문 닦기", "window"],
  ["qa-heater", "전기판넬 종료 확인", "heater", "모든 전기판넬이 꺼졌는지 확인하기"],
  ["qa-ac", "에어컨 종료 확인", "aircon", "모든 에어컨이 꺼졌는지 확인하기"],
];
const viewports = [
  { width: 320, height: 860 }, { width: 390, height: 844 },
  { width: 768, height: 1024 }, { width: 1440, height: 1000 },
];
const surfaces = ["/", "/core/"];
const options = { retries: 1, trace: "on-first-retry" };
const engineName = process.env.CORE_QA_ENGINE || "chromium";
const scenarioFilter = process.env.CORE_QA_SCENARIOS?.split(",");
const liveStaticOrigin = process.env.CORE_QA_LIVE_ORIGIN;
const sources = new Map();
const fixtures = new Map();
const report = {
  scope: "Offline full-app integration with synthetic fixtures and mocked Firebase SDKs, including revoked-session and transient access failures. No live auth, backend authorization, canonical matching, revocation, or delivery proof.",
  fixedTime, options, engine: engineName, scenarioFilter, liveStaticOrigin, sources: [], scenarios: [], failures: [],
  baselineExpectationAlignment: [
    "QA-only: existing manager library tab is '시퀀스', while instructor '내 시퀀스' expectations stay unchanged.",
    "QA-only: existing manager library defaults to bounded all-owner queries; ownerUid is required only for an explicitly requested mine scope.",
    "QA-only: commit native month input edits with keyboard blur before asserting workspace results; WebKit 768px reproduced the prior fill-only timeout.",
  ],
  cleanup: { contextsOpened: 0, contextsClosed: 0, browserClosed: false, serverClosed: false, fixturesRemaining: 0 },
};
let fixtureNumber = 0;
let origin;
let browser;
let server;

function makeFixture(mode) {
  const manager = mode.startsWith("manager") || ["owner", "revoked-session", "access-transient"].includes(mode);
  return {
    mode, uid: "qa-instructor", staffId: "qa-staff",
    staffName: mode.endsWith("name-safe") ? 'QA <b>& "이름"</b>' : mode.endsWith("name-missing") ? "" : manager ? "QA 관리자" : "QA 강사",
    phone: "01000000000", email: "qa-login@example.invalid",
    rawRole: mode === "owner" ? "owner" : manager ? "manager" : "instructor",
    mustChangePassword: ["first-login", "signout-retry"].includes(mode),
    signOutFailures: ["signout-retry", "manager-logout-failure"].includes(mode) ? 1 : 0,
    workspaceFailures: mode === "workspace-retry" ? 1 : 0,
    workspace: {
      date: "2026-10-11", staffName: "QA 강사",
      lessons: [
        { id: "qa-lesson-today", date: "2026-10-11", startTime: "09:00", title: "QA 프라이빗 수업", memberName: "QA 오늘 회원" },
        { id: "qa-lesson-tomorrow", date: "2026-10-12", startTime: "10:00", title: "QA 내일 수업", memberName: "QA 내일 회원" },
      ],
      privateTasks: [
        { id: "qa-task-pending", memberName: "QA 긴이름으로줄바꿈을검증하는가상회원", date: "2026-10-11", startTime: "09:00", status: "pending",
          recordUrl: "https://in.archivepilates.com/private-chart/?r=qa-record&t=synthetic",
          surveyUrl: "https://core.archivepilates.com/private/?qa=survey", reportUrl: "https://unapproved.example/report" },
        { id: "qa-task-sent", memberName: "QA 완료 회원", date: "2026-10-10", startTime: "10:00", status: "report_accepted", recordSubmitted: true,
          recordUrl: "javascript:alert(1)", surveyUrl: "http://in.archivepilates.com/private-chart/",
          reportUrl: "https://core.archivepilates.com/private/?qa=report" },
        { id: "qa-task-unsafe", memberName: "QA 링크 확인 회원", date: "2026-10-09", startTime: "11:00", status: "pending",
          recordUrl: "https://in.archivepilates.com.unapproved.example/record",
          surveyUrl: "https://user:synthetic@in.archivepilates.com/survey", reportUrl: "https://in.archivepilates.com:444/report" },
      ],
    },
  };
}

async function source(relative) {
  if (!sources.has(relative)) {
    if (liveStaticOrigin && relative.startsWith("core/")) {
      const response = await fetch(new URL(relative.slice(5), liveStaticOrigin));
      if (!response.ok) throw new Error(`Live static read ${relative}: ${response.status}`);
      sources.set(relative, Buffer.from(await response.arrayBuffer()));
    } else sources.set(relative, await fs.readFile(path.join(repo, relative)));
  }
  return sources.get(relative);
}

// These are SDK substitutes, not a replacement bootstrap or a call to the UI exports.
const stateModule = String.raw`
const fixtureId = localStorage.getItem("core-ui-fixture");
const response = await fetch("/__qa/fixtures/" + encodeURIComponent(fixtureId));
if (!response.ok) throw new Error("Missing synthetic fixture");
export const fixture = await response.json();
export const state = window.__coreFirebaseQA = {
  fixtureId, events: [], reads: [], writes: [], callables: [], auth: [],
  accessResolved: false, session: null, workspaceAttempts: 0, passwordChanged: false,
  sdkInitializations: 0, authClientsCreated: 0,
};
export function record(kind, detail) {
  const entry = { kind, ...detail };
  state.events.push(entry);
  if (Array.isArray(state[kind])) state[kind].push(entry);
  return entry;
}
export function denied(message) {
  return Object.assign(new Error(message), { code: "permission-denied" });
}
const listeners = new Set();
export const authClient = {
  currentUser: localStorage.getItem("core-ui-user") === fixture.uid
    ? { uid: fixture.uid, phoneNumber: fixture.phone, email: fixture.email, displayName: fixture.email,
        async getIdToken(force) {
          if (!force || fixture.mode !== "instructor" || !state.commonFailures) throw denied("Unexpected refresh");
          state.commonRefreshes = (state.commonRefreshes || 0) + 1;
          return "synthetic";
        } } : null,
};
export function changeAuth(user) {
  authClient.currentUser = user;
  if (user) localStorage.setItem("core-ui-user", user.uid);
  else localStorage.removeItem("core-ui-user");
  for (const listener of [...listeners]) listener(user);
}
export function observe(callback) {
  listeners.add(callback);
  queueMicrotask(() => { if (listeners.has(callback)) callback(authClient.currentUser); });
  return () => listeners.delete(callback);
}
export async function logout() {
  record("auth", { action: "signOut", success: fixture.signOutFailures <= 0 });
  if (fixture.signOutFailures-- > 0) throw new Error("Synthetic sign-out failure");
  authClient.currentUser = null;
  localStorage.removeItem("core-ui-user");
  for (const listener of [...listeners]) listener(null);
}
export function rejectWrite(operation) {
  record("writes", { operation });
  throw denied("Unexpected SDK write in offline UI QA");
}
export function read(operation, ref) {
  const filters = ref.filters || [];
  const ownerScoped = ref.path === "sequenceNotes" && filters.some(filter =>
    filter.kind === "where" && filter.field === "ownerUid" && filter.operator === "==" && filter.value === fixture.uid);
  const manager = state.session?.role === "manager" && !!authClient.currentUser;
  const sequence = state.session?.role === "instructor" && !state.session.mustChangePassword &&
    !!authClient.currentUser && ownerScoped;
  const climate = fixture.mode === "climate" && state.session?.role === "instructor" &&
    state.session.mustChangePassword === false && !!authClient.currentUser && operation === "onSnapshot" &&
    ref.path === "facilityClimateSignals" && filters.length === 1 && filters[0].kind === "limit" && filters[0].value === 16;
  record("reads", { operation, path: ref.path, filters, allowed: manager || sequence || climate });
  if (!manager && !sequence && !climate) throw denied("Unexpected broad Firestore read");
  return { docs: [], size: 0, empty: true, metadata: { fromCache: false, hasPendingWrites: false },
    exists: () => false, data: () => undefined, forEach: () => {} };
}
export function holdRead(id, path) {
  if (fixture.mode !== "manager-slow-data-navigation") throw new Error("Read gates require the slow-data fixture");
  let resolve;
  const gate = { id, path, started: false, released: false, completed: false,
    promise: new Promise(done => { resolve = done; }) };
  gate.release = () => {
    if (gate.released) return;
    gate.released = true;
    record("readGate", { id, phase: "released", atMs: performance.now() });
    resolve();
  };
  (state.readGates ||= []).push(gate);
  return gate;
}
export async function readAsync(operation, ref) {
  // Keep the existing authorization check and synthetic snapshot unchanged.
  const snapshot = read(operation, ref);
  const gate = state.readGates?.find(item => !item.started && item.path === ref.path);
  if (gate) {
    gate.started = true;
    record("readGate", { id: gate.id, phase: "started", atMs: performance.now() });
    await gate.promise;
    gate.completed = true;
    record("readGate", { id: gate.id, phase: "completed", atMs: performance.now() });
  }
  return snapshot;
}
if (fixture.mode === "manager-slow-data-navigation") holdRead("initial", "automationStatus");
`;

function firebaseModule(kind) {
  const shared = `import { fixture, state, record, denied, authClient, observe, logout, read, readAsync, rejectWrite } from ${JSON.stringify(`${origin}/__qa/state.mjs`)};\n`;
  if (kind === "app") return shared + `
    const app = { name: "qa-only" };
    export const initializeApp = () => { state.sdkInitializations++; return app; };
    export const getApps = () => [];
  `;
  if (kind === "auth") return shared + `
    export const getAuth = () => { state.authClientsCreated++; return authClient; };
    export const onAuthStateChanged = (_, callback) => observe(callback);
    export const signOut = () => logout();
    export const signInWithEmailAndPassword = () => rejectWrite("unexpected-login");
  `;
  if (kind === "functions") return shared + `
    export const getFunctions = () => ({ mock: true });
    export const httpsCallable = (_, name) => async (payload) => {
      const call = record("callables", { name, month: payload?.month, path: location.pathname });
      if (!authClient.currentUser) throw denied("Synthetic session is signed out");
      if (name === "coreCleaningChecklist") {
        if (!state.accessResolved || fixture.mustChangePassword) throw denied("Cleaning scope unavailable");
        state.cleaningRecords ||= [];
        state.cleaningRevision ||= 0;
        state.cleaningItems ||= ${JSON.stringify(cleaningAreas.map(([id, label, , help = ""]) => ({ id, label, help })))};
        if (payload.action === "catalog") {
          if (state.session.role !== "manager" || payload.revision !== state.cleaningRevision++) throw denied("Catalog authority required");
          if (payload.operation === "add") state.cleaningItems.push({ id: "added", label: payload.label, help: payload.help });
          if (payload.operation === "edit") {
            const item = state.cleaningItems.find(item => item.id === payload.itemId);
            Object.assign(item, { label: payload.label, help: payload.help });
          }
          if (payload.operation === "delete") {
            const item = state.cleaningItems.find(item => item.id === payload.itemId);
            if (item.id === "coffee") state.cleaningRecords.unshift({ id: "older-coffee", itemId: item.id, itemLabel: item.label,
              actorName: "다른 강사", recordedAt: Date.parse("2026-10-11T09:40:00Z"), status: "done" });
            state.cleaningItems = state.cleaningItems.filter(item => item.id !== payload.itemId);
          }
          return { data: { ok: true } };
        }
        call.action = payload.action;
        call.date = payload.date;
        call.requestId = payload.requestId;
        if (payload.action === "record") {
          if (payload.date !== "2026-10-11" || !state.cleaningItems.some(item => item.id === payload.itemId)) throw denied("Today and active area only");
          if (!state.cleaningRecords.some(row => row.id === payload.requestId)) {
            state.cleaningRecords.unshift({ id: payload.requestId, itemId: payload.itemId,
              itemLabel: state.cleaningItems.find(item => item.id === payload.itemId).label,
              actorName: fixture.staffName, actorColor: payload.status !== "done" ? undefined : state.session.role === "manager" ? "#323c67" : state.cleaningRecords.length ? "#c9aaf4" : "#96d750",
              recordedAt: Date.parse("2026-10-11T01:15:00Z") + 60000 * state.cleaningRecords.length,
              status: payload.status, note: payload.note });
            if (state.cleaningRecords.length === 1) {
              throw Object.assign(new Error("Synthetic reply lost after commit"), { code: "functions/unavailable" });
            }
          }
          return { data: { ok: true } };
        }
        const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(Date.now());
        if (payload.date && (payload.date > today || state.session.role !== "manager")) throw denied("Forbidden day");
        if (payload.date && state.qaFailYesterday) throw new Error("Synthetic unavailable history");
        if (payload.date && payload.date === state.slowDay) {
          await new Promise(resolve => { state.releaseSlowDay = resolve; });
        }
        if (!payload.date && ["cleaning", "manager-cleaning"].includes(fixture.mode) && !state.firstCleaningRead) {
          state.firstCleaningRead = true;
          await new Promise(resolve => { state.releaseFirstCleaningRead = resolve; });
        }
        if (!payload.date && !authClient.currentUser) throw denied("Synthetic session ended");
        if (!payload.date && state.qaFailCleaningRead) {
          throw Object.assign(new Error("Synthetic confidential failure detail"), { code: "functions/unavailable" });
        }
        const dutyRoster = payload.date ? state.qaPreviousDutyRoster : Object.hasOwn(state, "qaDutyRoster")
          ? state.qaDutyRoster : ${JSON.stringify(makeDutyRoster())};
        return { data: { today, date: payload.date ? state.overrideDay || payload.date : today,
          items: state.cleaningItems, revision: state.cleaningRevision,
          ...(dutyRoster === undefined ? {} : { dutyRoster }),
          records: state.session.role === "manager" && payload.date === "2026-10-10"
            ? [
              { itemId: "coffee", itemLabel: "커피머신", actorName: "삭제구역 기록자", recordedAt: Date.parse("2026-10-10T09:41:00Z"), status: "done" },
              { itemId: "shower-supplies", itemLabel: "샤워실 비품 보충", actorName: "다른 강사", actorColor: "#ff8a54", recordedAt: Date.parse("2026-10-10T09:40:00Z"), status: "done" },
              { itemId: "shower-supplies", itemLabel: "샤워실 비품 보충", actorName: "어제 경고 기록자", recordedAt: Date.parse("2026-10-10T09:50:00Z"), status: "needs-attention" },
              { itemId: "laundry", itemLabel: "세탁물 정리", actorName: "QA 어제 기록자", recordedAt: Date.parse("2026-10-10T09:45:00Z"), status: "done" },
            ]
            : !payload.date && today === "2026-10-11" ? state.cleaningRecords : [] } };
      }
      if (name === "getCoreAccessSession") {
        call.startedAtMs = performance.now();
        const destination = document.querySelector('[data-core-navigation-frame][hidden]');
        if (destination) call.destination = new URL(destination.dataset.destination).pathname;
        const gate = state.nextAccessGate;
        if (gate) {
          state.nextAccessGate = null;
          gate.started = true;
          await gate.promise;
          if (gate.errorCode) {
            call.errorCode = gate.errorCode;
            throw Object.assign(new Error("Synthetic pending access failure"), { code: gate.errorCode });
          }
          if (!authClient.currentUser) throw Object.assign(new Error("Signed out during access"), { code: "functions/unauthenticated" });
        }
        if (fixture.mode === "access-denied") throw denied("Synthetic pending access");
        if (["revoked-session", "access-transient"].includes(fixture.mode)) {
          call.errorCode = fixture.mode === "revoked-session" ? "functions/unauthenticated" : "functions/unavailable";
          throw Object.assign(new Error("Synthetic access-session failure"), { code: call.errorCode });
        }
        // The backend contract normalizes owners; this is a frontend test of that response.
        const role = ["manager", "owner"].includes(fixture.rawRole) ? "manager"
          : fixture.mode === "pending-role" ? "pending" : "instructor";
        const session = { role, staffId: fixture.staffId, staffName: fixture.staffName,
          mustChangePassword: fixture.mustChangePassword };
        state.session = session;
        state.accessResolved = true;
        call.resolved = true;
        call.resolvedAtMs = performance.now();
        record("session", { role, rawRole: fixture.rawRole });
        return { data: session };
      }
      if (name === "completeCoreFirstLogin") {
        const valid = typeof payload?.password === "string" && payload.password.length >= 8 &&
          payload.password.length <= 64 && payload.password !== "111111" && payload.password.trim() === payload.password;
        record("password", { valid });
        if (!valid || state.session?.role !== "instructor" || !fixture.mustChangePassword) throw denied("Invalid synthetic change");
        state.passwordChanged = true;
        fixture.mustChangePassword = false;
        return { data: { ok: true, requireFreshLogin: true } };
      }
      if (name === "getCoreCommonSequences") {
        if (state.session?.role !== "instructor" || fixture.mustChangePassword || state.commonOffline) throw denied("Unavailable");
        const failure = state.commonFailures?.shift();
        if (failure) throw Object.assign(new Error(failure), { code: "functions/" + failure });
        const note = { id: "shared-note", title: "(공통)기본 동작", teacher: "QA B", equipment: "체어", date: "", goal: "QA 목표", moveCount: 1 };
        if (!Object.keys(payload).length) return { data: { notes: state.commonEmpty ? [] : [note] } };
        if (payload.id !== note.id || Object.keys(payload).length !== 1) throw denied("Invalid note");
        return { data: { state: { ...note, schema: "archive.sequence.v1", cues: ["QA 호흡"],
          moves: { warm: [], main: [{ name: "QA 동작", description: "QA 설명" }], cool: [] } } } };
      }
      if (name === "getCoreInstructorWorkspace") {
        if (state.session?.role !== "instructor" || fixture.mustChangePassword) throw denied("Workspace before access");
        state.workspaceAttempts++;
        const gate = state.nextWorkspaceGate;
        if (gate) {
          state.nextWorkspaceGate = null;
          gate.started = true;
          await gate.promise;
          if (!authClient.currentUser || state.session?.role !== "instructor" || fixture.mustChangePassword)
            throw denied("Workspace session changed while pending");
          gate.completed = true;
        }
        if (fixture.workspaceFailures-- > 0) throw new Error("Synthetic workspace failure");
        if (state.reportDeliveryVerified) fixture.workspace.privateTasks[1].status = "delivered";
        call.resolved = true;
        return { data: { ...fixture.workspace, privateTasks: payload?.month && payload.month !== "2026-10" ? [] : fixture.workspace.privateTasks } };
      }
      if (name === "getCoreAirConditioners" && ((fixture.mode === "climate" && state.session?.role === "instructor")
        || (fixture.mode === "manager-climate" && state.session?.role === "manager"))
        && state.session.mustChangePassword === false) {
        return { data: { checkedAt: ${JSON.stringify(fixedTime)}, devices: Array.from({ length: 8 }, (_, index) => ({
          deviceId: "qa-climate-" + index, name: "QA 에어컨 " + (index + 1), available: true,
          version: "qa-v1", checkedAt: ${JSON.stringify(fixedTime)},
          values: { power: index % 2 ? "POWER_OFF" : "POWER_ON", mode: "COOL", currentTemperature: 25, targetTemperature: 24 },
          controls: [{ field: "power", kind: "enum", values: ["POWER_ON", "POWER_OFF"] },
            { field: "targetTemperature", kind: "range", min: 16, max: 30, step: 1 }],
        })) } };
      }
      if (name === "getParkingDashboard" && state.session?.role === "manager") {
        return { data: { vehicles: [], jobs: [], config: null } };
      }
      record("writes", { operation: "unexpected-callable", name });
      throw denied("Unexpected callable in offline QA");
    };
  `;
  assert.equal(kind, "firestore");
  return shared + `
    export const getFirestore = () => ({ mock: true });
    const reference = (args) => ({ path: args.filter(value => typeof value === "string").join("/"), filters: [] });
    export const doc = (...args) => reference(args);
    export const collection = (...args) => reference(args);
    export const where = (field, operator, value) => {
      if (Array.isArray(value) && !(value instanceof Array)) throw new Error("Unsupported field value: a custom Array object");
      return { kind: "where", field, operator, value };
    };
    export const orderBy = (field, direction) => ({ kind: "orderBy", field, direction });
    export const limit = (value) => ({ kind: "limit", value });
    export const query = (ref, ...filters) => ({ ...ref, filters: [...ref.filters, ...filters] });
    export const getDoc = async (ref) => readAsync("getDoc", ref);
    export const getDocs = async (ref) => readAsync("getDocs", ref);
    export const getDocFromServer = async (ref) => readAsync("getDocFromServer", ref);
    export const getDocsFromServer = async (ref) => readAsync("getDocsFromServer", ref);
    export function onSnapshot(ref, options, next, error) {
      const callback = typeof options === "function" ? options : next;
      let subscribed = true;
      queueMicrotask(() => { if (subscribed) { try { callback(read("onSnapshot", ref)); } catch (failure) { error?.(failure); } } });
      return () => { subscribed = false; };
    }
    export const updateDoc = () => rejectWrite("updateDoc");
    export const setDoc = () => rejectWrite("setDoc");
    export const deleteDoc = () => rejectWrite("deleteDoc");
    export const runTransaction = () => rejectWrite("runTransaction");
    export const writeBatch = () => ({ delete: () => rejectWrite("batch.delete"), commit: () => rejectWrite("batch.commit") });
    export const serverTimestamp = () => ({ seconds: 1791676800 });
    export const Timestamp = { fromDate: (date) => ({ seconds: date.getTime() / 1000, toDate: () => date }),
      now: () => ({ seconds: Date.now() / 1000 }) };
  `;
}

async function serve(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Access-Control-Allow-Origin", "*");
  try {
    const url = new URL(request.url, origin || "http://127.0.0.1");
    if (url.pathname === "/__qa/fixtures" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 100_000) throw new Error("Fixture too large");
      }
      const fixture = JSON.parse(body);
      const id = `fixture-${++fixtureNumber}`;
      fixtures.set(id, fixture);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ id, uid: fixture.uid }));
      return;
    }
    const fixtureMatch = /^\/__qa\/fixtures\/(fixture-\d+)$/.exec(url.pathname);
    if (fixtureMatch) {
      if (request.method === "DELETE") {
        fixtures.delete(fixtureMatch[1]);
        response.writeHead(204).end();
      } else if (request.method === "GET" && fixtures.has(fixtureMatch[1])) {
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify(fixtures.get(fixtureMatch[1])));
      } else response.writeHead(404).end();
      return;
    }
    if (request.method !== "GET") { response.writeHead(405).end(); return; }
    if (url.pathname === "/__qa/state.mjs") {
      response.setHeader("Content-Type", "text/javascript");
      response.end(stateModule);
      return;
    }
    if (["/firebase-config.js", "/core/firebase-config.js"].includes(url.pathname)) {
      response.setHeader("Content-Type", "text/javascript");
      response.end('window.KANGSAIN_FIREBASE_CONFIG = { apiKey: "qa-not-a-real-key", projectId: "qa-only", functionsRegion: "qa-only" };');
      return;
    }
    if (["/site.webmanifest", "/core/site.webmanifest"].includes(url.pathname)) {
      response.setHeader("Content-Type", "application/manifest+json");
      response.end('{"name":"ARCHIVE CORE QA","icons":[]}');
      return;
    }
    const pathname = decodeURIComponent(url.pathname);
    const suffix = pathname.startsWith("/core/") ? pathname.slice(6) : pathname.slice(1);
    if (suffix.split("/").some(segment => segment === "." || segment === "..") || suffix.includes("\\")) {
      response.writeHead(403).end(); return;
    }
    let relative = `core/${suffix}`;
    if (!suffix || suffix.endsWith("/")) relative += "index.html";
    if (!/\.(?:html|js|css|png|svg|ico|woff2?|ttf)$/.test(relative) || !pathname.startsWith("/")) {
      response.writeHead(404).end(); return;
    }
    const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
      ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };
    response.setHeader("Content-Type", mime[path.extname(relative)]);
    response.end(await source(relative));
  } catch {
    response.writeHead(404).end();
  }
}

async function seedFixture(mode) {
  const response = await fetch(`${origin}/__qa/fixtures`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(makeFixture(mode)),
  });
  assert.equal(response.status, 200);
  return response.json();
}

// Add test IDs only; do not change DOM visibility, app bootstrap, or access decisions.
function installDomHooks() {
  if (location.protocol === "data:") return;
  window.__coreUiQA = { events: [], frames: 0, operatorFlashes: 0, documentId: crypto.randomUUID() };
  const inspectFrame = () => {
    const qa = window.__coreUiQA;
    qa.frames++;
    const shell = document.querySelector(".shell");
    const box = shell?.getBoundingClientRect();
    if (box?.width && box?.height && getComputedStyle(shell).visibility !== "hidden"
      && document.documentElement.dataset.coreAccess !== "manager") {
      qa.operatorFlashes++;
    }
    requestAnimationFrame(inspectFrame);
  };
  requestAnimationFrame(inspectFrame);
  for (const name of ["core-password-changed", "core-instructor-signed-out"]) {
    document.addEventListener(name, () => window.__coreUiQA.events.push(name));
  }
  const hooks = {
    ".shell": "qa-operator-shell", ".nav": "qa-operator-nav", "#refreshButton": "qa-refresh",
    "#coreInstructorAccess": "qa-instructor", "#coreLoginGate": "qa-login",
    "[data-sequence-studio]": "qa-sequence-frame",
    "[data-core-login-name]": "qa-login-name", ".core-account-bar": "qa-account-bar",
    ".cia-account": "qa-instructor-account",
    "[data-core-navigation-frame]": "qa-navigation-frame",
    ".core-navigation-status": "qa-navigation-status",
    "#privateProgressList": "qa-private-progress",
  };
  const tag = () => {
    for (const [selector, id] of Object.entries(hooks)) {
      for (const element of document.querySelectorAll(selector)) element.dataset.testid = id;
    }
  };
  new MutationObserver(tag).observe(document, { childList: true, subtree: true });
  tag();
}

async function telemetry(page) {
  return page.evaluate(async () => {
    const { authClient } = await import("/__qa/state.mjs");
    const state = window.__coreFirebaseQA;
    return { events: state.events, reads: state.reads, writes: state.writes, callables: state.callables,
      auth: state.auth, role: state.session?.role, storedUid: localStorage.getItem("core-ui-user"),
      currentUid: authClient.currentUser?.uid ?? null,
      sdkInitializations: state.sdkInitializations, authClientsCreated: state.authClientsCreated,
      uiEvents: window.__coreUiQA.events, operatorFlashes: window.__coreUiQA.operatorFlashes };
  });
}

async function settled(page) {
  await page.waitForFunction(() => {
    if (!window.__coreFirebaseQA?.accessResolved) return false;
    const refresh = document.querySelector('[data-testid="qa-refresh"]');
    const workspace = document.querySelector("[data-core-instructor-content]");
    return (!refresh || refresh.getAttribute("aria-busy") !== "true")
      && (!workspace || workspace.getAttribute("aria-busy") !== "true");
  });
}

async function loginName(page, manager = false, missing = false) {
  const fixture = await page.evaluate(async () => (await import("/__qa/state.mjs")).fixture);
  const name = page.getByTestId("qa-login-name");
  await name.waitFor({ state: "visible" });
  assert.equal(await name.count(), 1, "Exactly one current login name");
  const text = (await name.textContent()).trim();
  if (!missing && fixture.staffName) assert.equal(text, fixture.staffName, "Canonical session staffName, including manager");
  assert.ok(!text.includes(fixture.phone) && !text.includes(fixture.email), "No phone/email name substitution");
  assert.equal(await name.evaluate(node => node.childElementCount), 0, "Name must be safe text, not HTML");
  const account = page.getByTestId(manager ? "qa-account-bar" : "qa-instructor-account");
  assert.equal(await account.count(), 1, "Account toolbar cannot duplicate");
  await account.evaluate(async () => { await document.fonts.ready; });
  await page.waitForFunction(({ id, width }) => {
    const box = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
    return box && box.y >= 0 && box.y < 160 && box.x + box.width >= width * .75;
  }, { id: manager ? "qa-account-bar" : "qa-instructor-account", width: page.viewportSize().width }).catch(async error => {
    error.message += ` Account geometry: ${JSON.stringify(await account.evaluate(node => ({ box: node.getBoundingClientRect().toJSON(), scrollY, width: innerWidth })))}`;
    throw error;
  });
  const box = await account.boundingBox();
  const nameBox = await name.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(box && nameBox && box.y >= 0 && box.y < 160 && box.x + box.width >= viewport.width * .75,
    "Account must be visible in top-right of first viewport");
  assert.ok(nameBox.x >= box.x - 1 && nameBox.x + nameBox.width <= box.x + box.width + 1, "Name fits account toolbar");
  const logout = account.getByRole("button", { name: "로그아웃", exact: true });
  assert.equal(await logout.isVisible(), true);
  const logoutBox = await logout.boundingBox();
  assert.ok(logoutBox.width >= 44 && logoutBox.height >= 44, "Logout touch target");
  assert.ok(nameBox.x + nameBox.width <= logoutBox.x + 1, "Name and logout do not overlap");
}

async function clearedLoginName(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="qa-login-name"]')]
    .every(node => !node.textContent.trim()));
  assert.equal(await page.getByTestId("qa-account-bar").count(), 0, "Manager toolbar removed with session");
}

async function managerLogout(page, failure = false) {
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  if (failure) {
    await page.getByRole("alert").waitFor({ state: "visible" });
    assert.equal(await page.getByRole("alert").textContent(), "로그아웃하지 못했습니다. 다시 시도하세요.");
    await loginName(page, true);
    assert.equal(await page.getByTestId("qa-operator-shell").isVisible(), true, "Failed logout restores current manager UI");
    assert.equal((await telemetry(page)).currentUid, "qa-instructor", "Failed logout keeps authenticated user");
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  }
  await page.getByTestId("qa-login").waitFor({ state: "visible" });
  await clearedLoginName(page);
  await page.getByTestId("qa-operator-shell").waitFor({ state: "hidden" });
  const state = await telemetry(page);
  assert.equal(state.currentUid, null);
  assert.equal(state.storedUid, null);
  assert.deepEqual(state.auth.map(event => event.success), failure ? [false, true] : [true]);
  assert.deepEqual(state.uiEvents, ["core-instructor-signed-out"]);
  assert.deepEqual(state.writes, []);
  return state;
}

async function noOperatorReads(page, sequence = false) {
  const state = await telemetry(page);
  assert.deepEqual(state.writes, [], "No unplanned SDK/callable writes");
  assert.equal(state.events[0]?.kind, "callables", "Access check must precede any Firestore read");
  assert.equal(state.events[0]?.name, "getCoreAccessSession");
  if (!sequence) assert.deepEqual(state.reads, [], "No manager or sequence reads on this route");
  else {
    assert.ok(state.reads.length > 0, "Actual sequence store must read its own notes");
    for (const read of state.reads) {
      assert.equal(read.path, "sequenceNotes");
      assert.equal(read.allowed, true);
      assert.ok(read.filters.some(filter => filter.kind === "where" && filter.field === "ownerUid"
        && filter.operator === "==" && filter.value === "qa-instructor"));
    }
  }
  const names = state.callables.map(call => call.name);
  assert.ok(names.every(name => ["getCoreAccessSession", "getCoreInstructorWorkspace", "completeCoreFirstLogin"].includes(name)
    || (sequence && name === "getCoreCommonSequences")));
  await page.getByTestId("qa-operator-shell").waitFor({ state: "hidden" });
  return state;
}

async function layout(page, name, instructor = true) {
  await page.evaluate(() => document.fonts.ready);
  const metrics = await page.evaluate((instructorOnly) => {
    const root = document.getElementById("coreInstructorAccess");
    const target = instructorOnly ? root : document.body;
    const visible = node => {
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      // Icon buttons retain a deliberately clipped label for screen readers.
      const accessibleIconLabel = box.width === 1 && box.height === 1 && style.clipPath === "inset(50%)"
        && node.parentElement?.getAttribute("aria-label") === node.textContent.trim();
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && !accessibleIconLabel;
    };
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      clippedText: [...target.querySelectorAll("h1,h2,p,strong,span,label")].filter(visible)
        .filter(node => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX === "hidden")
        .map(node => node.tagName),
      smallTargets: instructorOnly ? [...target.querySelectorAll("a,button,input")].filter(visible)
        .filter(node => node.getBoundingClientRect().height < 44).map(node => node.tagName) : [],
    };
  }, instructor);
  assert.equal(metrics.overflow, false, "No horizontal page overflow");
  assert.deepEqual(metrics.clippedText, [], "No hidden clipped text");
  assert.deepEqual(metrics.smallTargets, [], "Instructor touch targets at least 44px high");
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
  return { ...metrics, screenshot: path.join(output, `${name}.png`) };
}

async function instructorNav(page, base) {
  const nav = page.getByRole("navigation", { name: "강사 메뉴" });
  await nav.waitFor({ state: "visible" });
  assert.equal(await nav.getByRole("link").count(), 4);
  const columns = await nav.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(/\s+/).length);
  assert.equal(columns, page.viewportSize().width <= 380 ? 2 : 4, "Instructor menu has no stranded item");
  assert.equal(await nav.getByRole("link", { name: "홈", exact: true }).count(), 0);
  for (const [name, suffix] of [["프라이빗", "private/"], ["회원 문의", "inquiries/"], ["시퀀스 노트", "sequence/"], ["센터관리", "center-management/"]]) {
    assert.equal(await nav.getByRole("link", { name, exact: true }).evaluate(node => node.href), `${origin}${base}${suffix}`);
  }
  assert.equal(await page.getByRole("link", { name: "ARCHIVE CORE", exact: true }).evaluate(node => node.href), `${origin}${base}private/`);
  assert.equal(await page.getByRole("button", { name: "로그아웃", exact: true }).isVisible(), true);
}

async function workspaceCase(page, base, kind, surface = page) {
  if (kind === "home") await page.waitForURL(`${origin}${base}private/`);
  await surface.getByRole("heading", { name: "프라이빗 기록·리포트", exact: true }).waitFor();
  await settled(page);
  await instructorNav(page, base);
  const ui = surface.getByTestId("qa-instructor");
  assert.equal(await ui.getByRole("link", { name: "기록 작성", exact: true }).count(), 1);
  assert.equal(await ui.getByRole("link", { name: "설문", exact: true }).count(), 1);
  assert.equal(await ui.getByRole("link", { name: "리포트 확인", exact: true }).count(), 1);
  const text = await ui.innerText();
  assert.equal(text.includes("QA 내일 수업"), false, "Lesson roster must not be displayed");
  assert.equal(text.includes("QA 오늘 회원"), false, "Lesson member rows must not be counted as classes");
  assert.equal(await ui.getByRole("heading", { name: /오늘.*수업/ }).count(), 0);
  assert.equal(text.includes("QA 완료 회원"), true, "Private keeps own task history");
  const links = await ui.getByRole("link").evaluateAll(nodes => nodes.filter(node => node.target === "_blank").map(node => node.href));
  for (const href of links) {
    const url = new URL(href);
    assert.equal(url.protocol, "https:");
    assert.ok(["in.archivepilates.com", "core.archivepilates.com"].includes(url.hostname));
    assert.equal(url.username + url.password + url.port, "");
  }
  {
    const filters = ui.getByRole("group", { name: "내 프라이빗 보기" });
    await filters.getByRole("button", { name: "기록", exact: true }).click();
    assert.equal(await ui.getByRole("listitem").count(), 1);
    assert.equal((await ui.innerText()).includes("QA 완료 회원"), true);
    await filters.getByRole("button", { name: "리포트", exact: true }).click();
    assert.equal(await ui.getByRole("listitem").count(), 1);
    assert.equal(await ui.getByRole("link", { name: "리포트 확인", exact: true }).count(), 1);
    if (kind === "private" && surface === page) {
      assert.equal(await ui.locator(".cia-task-status").innerText(), "발송 접수 · 전달 미확인");
      const previous = (await telemetry(page)).callables.length;
      await ui.getByRole("link", { name: "리포트 확인", exact: true }).evaluate(link => {
        link.addEventListener("click", event => event.preventDefault(), { once: true });
        link.click();
        window.__coreFirebaseQA.reportDeliveryVerified = true;
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await ui.getByText("전달 완료", { exact: true }).waitFor();
      assert.equal((await telemetry(page)).callables.length, previous + 1);
      assert.equal(await ui.getByRole("listitem").count(), 1, "Chart return preserves report filter");
    }
    await filters.getByRole("button", { name: "전체", exact: true }).click();
    assert.equal(await ui.getByRole("listitem").count(), 3);
    await ui.getByLabel("조회 월").fill("2026-08");
    await ui.getByLabel("조회 월").press("Tab");
    await page.waitForFunction(() => window.__coreFirebaseQA.callables.some(call => call.name === "getCoreInstructorWorkspace" && call.month === "2026-08"));
    await ui.getByRole("paragraph").filter({ hasText: "연결된 프라이빗 기록이 없습니다." }).waitFor();
    assert.equal((await telemetry(page)).callables.at(-1).month, "2026-08");
    await ui.getByLabel("조회 월").fill("2026-10");
    await ui.getByLabel("조회 월").press("Tab");
    await ui.getByRole("link", { name: "리포트 확인", exact: true }).waitFor();
    const before = (await telemetry(page)).callables.length;
    await ui.getByRole("button", { name: "새로고침", exact: true }).click();
    await page.waitForFunction(count => window.__coreFirebaseQA.callables.length > count, before);
    await ui.getByRole("link", { name: "리포트 확인", exact: true }).waitFor();
  }
  return noOperatorReads(page);
}

function summaryControl(frame, name) {
  if (name === "시퀀스 도구") return frame.getByLabel(name, { exact: true });
  return frame.getByTestId(name === "불러오기·백업" ? "sequence-library-tools" : "sequence-file-tools");
}

async function expandTools(frame, name) {
  const summary = summaryControl(frame, name);
  await summary.waitFor({ state: "visible" });
  if (name !== "시퀀스 도구") assert.equal((await summary.textContent()).trim(), name, "Maintenance summary label");
  assert.equal(await summary.evaluate((node) => node.parentElement.tagName), "DETAILS");
  if (!(await summary.evaluate((node) => node.parentElement.open))) await summary.click();
  assert.equal(await summary.evaluate((node) => node.parentElement.open), true, `${name}: tools expanded`);
  return summary;
}

async function visibleFocus(control) {
  await control.focus();
  // Enter keyboard modality before measuring :focus-visible after pointer commands.
  await control.press("ArrowLeft");
  const focus = await control.evaluate((node) => {
    const style = getComputedStyle(node);
    return { active: node === document.activeElement, outline: style.outlineStyle, width: parseFloat(style.outlineWidth), color: style.outlineColor, shadow: style.boxShadow };
  });
  assert.ok(focus.active && ((focus.outline !== "none" && focus.width > 0 && focus.color !== "rgba(0, 0, 0, 0)") || focus.shadow !== "none"), "Visible keyboard focus");
  return focus;
}

async function simplifiedChrome(frame) {
  await frame.evaluate(() => document.fonts.ready);
  await frame.getByRole("heading", { name: "시퀀스 노트", exact: true }).waitFor();
  const author = frame.getByLabel("작성 강사", { exact: true });
  assert.equal(await author.inputValue(), "", "Fresh author must be blank for managers and instructors");
  assert.equal(await author.getAttribute("placeholder"), "강사명");
  assert.equal(await frame.evaluate(() => window.ARCHIVE_TEST.getState().teacher), "");
  const sampleAuthor = await frame.evaluate(() => window.ARCHIVE_TEST.sample().teacher);
  assert.ok(typeof sampleAuthor === "string" && sampleAuthor.trim(), "Sample has an explicit author");
  const previousId = await frame.evaluate(() => window.ARCHIVE_TEST.getState().id);
  await frame.getByRole("button", { name: "새 시퀀스", exact: true }).click();
  await frame.waitForFunction(id => window.ARCHIVE_TEST.getState().id !== id, previousId);
  assert.equal(await author.inputValue(), "", "New sequence author must be blank");
  assert.equal(await author.getAttribute("placeholder"), "강사명");
  assert.equal(await frame.evaluate(() => window.ARCHIVE_TEST.getState().teacher), "");
  assert.ok(await frame.evaluate(() => window.ARCHIVE_TEST.sample().teacher) === sampleAuthor, "New sequence does not change the sample author");
  const metrics = await frame.evaluate(() => {
    const header = document.querySelector("header.top").getBoundingClientRect();
    const tabs = document.querySelector('[role="tablist"]').getBoundingClientRect();
    const first = document.querySelector("#survey .q").getBoundingClientRect();
    return { headerHeight: header.height, firstSectionY: first.y, tabsBottom: tabs.bottom,
      removed: document.querySelectorAll(".mast,.workflow,.aside,.aside-box,#generateSide").length,
      prose: document.querySelectorAll(".top p,.qhead p").length };
  });
  assert.equal(metrics.removed, 0, "Hero/aside/generateSide removed, not merely hidden");
  assert.equal(metrics.prose, 0, "No header or section introductory prose");
  assert.ok(metrics.headerHeight <= 160, "Compact header on all viewports");
  assert.ok(metrics.firstSectionY - metrics.tabsBottom <= 32, "Form starts immediately below tabs");
  for (const name of ["작성", "미리보기"]) assert.equal(await frame.getByRole("tab", { name, exact: true }).count(), 1);
  const tools = summaryControl(frame, "시퀀스 도구");
  assert.equal(await tools.getAttribute("title"), "시퀀스 도구");
  const toolBox = await tools.boundingBox();
  assert.ok(toolBox.width >= 44 && toolBox.height >= 44, "Tool icon has a 44px square hit area");
  await frame.waitForFunction(() => document.querySelector(".tool-menu > summary svg")?.getBoundingClientRect().width > 0);
  assert.equal(await tools.evaluate((node) => node.parentElement.open), false, "Tools closed initially");
  assert.equal(await frame.getByRole("button", { name: "AI 정리 요청문", exact: true }).isVisible(), false);
  const focus = await visibleFocus(tools);
  await tools.press("Enter");
  await frame.getByRole("button", { name: "AI 정리 요청문", exact: true }).waitFor({ state: "visible" });
  await tools.press("Escape");
  assert.equal(await tools.evaluate((node) => node.parentElement.open), false);
  assert.equal(await tools.evaluate((node) => node === document.activeElement), true, "Escape returns focus to tools");
  await expandTools(frame, "시퀀스 도구");
  await frame.getByLabel("수업명", { exact: true }).click();
  assert.equal(await tools.evaluate((node) => node.parentElement.open), false, "Outside pointer closes tools");
  await expandTools(frame, "시퀀스 도구");
  await frame.getByRole("button", { name: "AI 정리 요청문", exact: true }).click();
  const dialog = frame.getByRole("dialog").filter({ has: frame.getByRole("heading", { name: "긴 메모 → 짧은 응답", exact: true }) });
  await dialog.waitFor({ state: "visible" });
  assert.equal(await tools.evaluate((node) => node.parentElement.open), false, "Command closes tools");
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await frame.waitForFunction(() => document.activeElement === document.querySelector(".tool-menu > summary"));
  assert.equal(await tools.evaluate((node) => node === document.activeElement), true, "Dialog close returns focus to visible tools");
  await visibleFocus(tools);
  return { ...metrics, focus, toolsKeyboardOutsideAndCommand: true };
}

async function sequenceChromeLayout(page, frame, name, manager = false) {
  const chrome = await simplifiedChrome(frame);
  const layout = await frame.evaluate(() => {
    const shown = node => {
      const box = node.getBoundingClientRect(), style = getComputedStyle(node);
      const control = node.tagName === "LABEL" && document.getElementById(node.htmlFor);
      const accessibleLabel = box.width === 1 && box.height === 1 && style.clipPath === "inset(50%)"
        && control?.labels && [...control.labels].includes(node) && control.getClientRects().length > 0;
      return node.getClientRects().length && style.visibility !== "hidden" && !accessibleLabel;
    };
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      clipped: [...document.querySelectorAll("button,summary,h1,h2,label,p")].filter(shown)
        .filter(node => node.scrollWidth > node.clientWidth + 2).map(node => node.textContent.slice(0, 80)),
      smallTargets: [...document.querySelectorAll("button,summary,a.btn")].filter(shown)
        .filter(node => node.getBoundingClientRect().height < 44).map(node => node.textContent.slice(0, 80)),
    };
  });
  assert.equal(layout.overflow, false, "Sequence chrome has no horizontal overflow");
  assert.deepEqual(layout.clipped, [], "Sequence chrome text is not clipped");
  assert.deepEqual(layout.smallTargets, [], "Sequence action hit areas are at least 44px high");
  await frame.getByRole("tab", { name: manager ? /^시퀀스/ : /내 시퀀스/ }).click();
  assert.equal(await frame.getByRole("contentinfo").isVisible(), false, "Library hides footer");
  const summary = summaryControl(frame, "불러오기·백업");
  assert.equal(await summary.evaluate(node => node.parentElement.open), false);
  for (const name of ["응답 불러오기", "최근 기록 백업", "이전 브라우저 기록 가져오기"]) {
    assert.equal(await frame.getByRole("button", { name, exact: true }).isVisible(), false);
  }
  await visibleFocus(summary);
  await expandTools(frame, "불러오기·백업");
  for (const name of ["응답 불러오기", "최근 기록 백업", "이전 브라우저 기록 가져오기"]) {
    const button = frame.getByRole("button", { name, exact: true });
    assert.equal(await button.isVisible(), true);
    const box = await button.boundingBox();
    assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= frame.page().viewportSize().width + 1);
  }
  const screenshot = path.join(output, `${name}-sequence-library-tools.png`);
  await page.screenshot({ path: screenshot, fullPage: true });
  await summary.click();
  await frame.getByRole("tab", { name: "작성", exact: true }).click();
  await page.screenshot({ path: path.join(output, `${name}-sequence-write.png`), fullPage: true });
  return { chrome, layout, screenshot, noWrites: true };
}

async function commonSequenceCase(page, frame, name) {
  const tab = frame.getByRole("tab", { name: "공통 시퀀스" });
  const before = await frame.evaluate(() => window.ARCHIVE_TEST.getState());
  const failNext = (...codes) => page.evaluate(codes => { window.__coreFirebaseQA.commonFailures = codes; }, codes);
  const commonCalls = () => page.evaluate(() => window.__coreFirebaseQA.callables
    .filter(c => c.name === "getCoreCommonSequences").length);
  await failNext("unauthenticated");
  await visibleFocus(tab);
  await tab.press("Enter");
  const open = frame.getByRole("button", { name: "(공통)기본 동작 보기" });
  await open.waitFor();
  assert.equal(await commonCalls(), 2);
  assert.equal(await page.evaluate(() => window.__coreFirebaseQA.commonRefreshes), 1);
  assert.equal(await frame.locator("#commonLibrary button").count(), 1);
  assert.equal(await frame.getByRole("contentinfo").isVisible(), false);
  assert.equal(await frame.locator('#pickSource option[value="shared-note"]').count(), 0);
  assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.ok((await open.boundingBox()).height >= 44);
  await page.screenshot({ path: path.join(output, name + "-common.png"), fullPage: true });
  const search = frame.getByRole("searchbox", { name: "공통 시퀀스 검색" });
  await search.fill("없는 수업");
  await frame.getByText("검색 결과가 없어요.").waitFor();
  await search.fill("체어");
  await failNext("internal");
  await open.click();
  const mobile = await frame.evaluate(() => matchMedia("(max-width:760px)").matches);
  const viewer = frame.locator(mobile ? "#sequenceReader" : "dialog.sequence-readonly");
  await viewer.getByText("QA 호흡").waitFor();
  assert.equal(await commonCalls(), 4);
  assert.equal(await page.evaluate(() => window.__coreFirebaseQA.commonRefreshes), 1);
  await viewer.getByText("QA 동작").click();
  await viewer.getByText("QA 설명").waitFor();
  assert.equal(await viewer.getByText("수업 후 메모").count(), 0);
  assert.equal(await viewer.locator("input,textarea,[contenteditable]").count(), 0);
  await viewer.getByRole("button", { name: mobile ? "목록으로" : "시퀀스 보기 닫기" }).click();
  await viewer.waitFor({ state: "hidden" });
  if (mobile) await frame.waitForFunction(() => document.activeElement?.matches("#commonLibrary [data-act=open]"));
  assert.equal(await search.inputValue(), "체어");
  await search.click();
  await search.selectText();
  await search.press("Backspace");
  assert.equal(await search.inputValue(), "");
  await frame.locator("#tab-library").click();
  assert.equal(await frame.locator("#commonLibrary button").count(), 0);
  await failNext("unauthenticated");
  await armNavigationAccess(page);
  await tab.click();
  await page.waitForFunction(() => window.__coreNavigationGate?.started);
  await frame.locator("#tab-library").click();
  await page.evaluate(() => window.__coreNavigationGate.release());
  await page.waitForFunction(() => window.__coreFirebaseQA.callables.at(-1)?.resolved === true);
  assert.equal(await commonCalls(), 5, "Leaving the tab cancels the replay");
  assert.equal(await frame.locator("#commonLibrary button").count(), 0);
  await failNext("unauthenticated", "unauthenticated");
  await tab.click();
  await frame.locator("#commonRetry").waitFor();
  assert.equal(await commonCalls(), 7);
  await page.evaluate(() => { window.__coreFirebaseQA.commonOffline = true; });
  await frame.locator("#commonRetry").click();
  await frame.locator("#commonRetry").waitFor();
  assert.equal(await commonCalls(), 8, "Permission denied must not trigger automatic recovery");
  await page.evaluate(() => { window.__coreFirebaseQA.commonOffline = false; window.__coreFirebaseQA.commonEmpty = true; });
  await frame.locator("#commonRetry").click();
  await frame.getByText("등록된 공통 시퀀스가 없어요.").waitFor();
  if (mobile) {
    await frame.locator("#tab-library").click();
    await page.evaluate(() => { window.__coreFirebaseQA.commonEmpty = false; });
    await tab.click();
    await open.waitFor();
    await armNavigationAccess(page);
    await failNext("unauthenticated");
    const prior = await commonCalls();
    await open.click();
    await page.waitForFunction(() => window.__coreNavigationGate?.started);
    // Resolve access within the Back click, before the asynchronous popstate event.
    await frame.evaluate(() => {
      document.getElementById("readerBack").click();
      window.parent.__coreNavigationGate.release();
    });
    await viewer.waitFor({ state: "hidden" });
    await frame.waitForFunction(() => document.activeElement?.matches("#commonLibrary [data-act=open]"));
    assert.equal(await commonCalls(), prior + 1, "Back cancels the pending detail replay immediately");
    assert.equal(await frame.locator("#readerContent .finished-sheet").count(), 0);
  }
  await frame.locator("#tab-write").click();
  assert.deepEqual(await frame.evaluate(() => window.ARCHIVE_TEST.getState()), before);
}

async function managerSequenceGeometry(page, frame) {
  await page.evaluate(() => document.fonts.ready);
  await frame.evaluate(() => document.fonts.ready);
  const main = await page.getByRole("main", { name: "시퀀스 노트", exact: true }).boundingBox();
  const shell = await page.getByTestId("qa-operator-shell").boundingBox();
  const account = await page.getByTestId("qa-account-bar").boundingBox();
  const studio = await page.getByTestId("qa-sequence-frame").boundingBox();
  assert.ok(main && shell && account && studio, "Manager sequence layout must be visible");
  const aligned = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 1, message);
  const viewport = page.viewportSize();
  assert.ok(main.x >= 0 && main.x + main.width <= viewport.width + 1, "Sequence main fits viewport");
  aligned(main.x + main.width, shell.x + shell.width, "Main fills available shell width");
  if (viewport.width <= 1040) aligned(main.x, shell.x, "Mobile main starts at shell left edge");
  for (const [label, box] of [["Account", account], ["Iframe", studio]]) {
    aligned(box.x, main.x, `${label} left edge aligns with main`);
    aligned(box.width, main.width, `${label} spans full main width`);
  }
  aligned(account.y, main.y, "Account starts at top of main");
  assert.ok(account.y + account.height <= studio.y + 1, "Account stays above iframe without overlap");
  aligned(studio.y + studio.height, main.y + main.height, "Iframe fills remaining main height");
  assert.ok(studio.height > 300, "Manager studio iframe retains usable height");
  const inner = await frame.evaluate(() => ({
    width: innerWidth, height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
  }));
  aligned(inner.width, studio.width, "Actual studio viewport spans iframe width");
  aligned(inner.height, studio.height, "Actual studio viewport spans iframe height");
  assert.ok(inner.scrollWidth <= inner.width + 1 && inner.bodyScrollWidth <= inner.width + 1,
    "Actual manager studio has no horizontal overflow");
  return { main, shell, account, studio, inner };
}

async function managerSequenceCase(page, base, name) {
  await settled(page);
  await page.getByTestId("qa-operator-shell").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("qa-instructor").count(), 0);
  await loginName(page, true);
  await page.waitForFunction(() => window.archiveSequenceStore?.uid === "qa-instructor"
    && window.__coreFirebaseQA?.reads.some(read => read.operation === "onSnapshot"));
  const frameElement = page.getByTestId("qa-sequence-frame");
  await frameElement.waitFor({ state: "visible" });
  assert.equal(await frameElement.getAttribute("data-auth-ready"), "true");
  assert.equal(new URL(await frameElement.getAttribute("src"), page.url()).pathname, `${base}sequence/studio.html`);
  const frame = page.frames().find(frame => new URL(frame.url()).pathname === `${base}sequence/studio.html`);
  assert.ok(frame, "Actual manager studio iframe loads on the matching surface");
  await frame.getByRole("heading", { name: "시퀀스 노트", exact: true }).waitFor();
  await frame.getByRole("tab", { name: /^시퀀스/ }).waitFor();
  const sequenceLayout = { chrome: await sequenceChromeLayout(page, frame, name, true), initial: await managerSequenceGeometry(page, frame) };
  const menu = page.getByRole("button", { name: "메뉴", exact: true });
  const nav = page.getByTestId("qa-operator-nav");
  assert.equal(await nav.locator(":scope > a, :scope > details").count(), 5);
  assert.deepEqual(await nav.locator(":scope > details > summary").allTextContents().then(xs => xs.map(x => x.trim())), ["회원", "수업·레슨", "센터관리", "운영관리"]);
  assert.equal(await nav.getByRole("link", { name: "회원 찾기", exact: true, includeHidden: true }).count(), 1);
  assert.equal(await nav.getByRole("link", { name: "재등록", exact: true, includeHidden: true }).count(), 1);
  if (page.viewportSize().width <= 1040) {
    await menu.waitFor({ state: "visible" });
    const menuBox = await menu.boundingBox();
    assert.ok(menuBox.width >= 44 && menuBox.height >= 44, "Menu touch target");
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    await nav.waitFor({ state: "hidden" });
    await menu.click();
    assert.equal(await menu.getAttribute("aria-expanded"), "true");
    await nav.waitFor({ state: "visible" });
    sequenceLayout.menuOpen = await layout(page, `${name}-menu-open`, false);
    await menu.click();
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    await nav.waitFor({ state: "hidden" });
    sequenceLayout.menuClosed = await managerSequenceGeometry(page, frame);
    assert.deepEqual(sequenceLayout.menuClosed, sequenceLayout.initial, "Closing menu restores studio geometry");
  } else {
    assert.equal(await menu.isVisible(), false);
    await nav.waitFor({ state: "visible" });
  }
  const defaultReads = (await telemetry(page)).reads;
  await frame.getByRole("tab", { name: /^시퀀스/ }).click();
  const scope = frame.getByLabel("시퀀스 조회 범위", { exact: true });
  assert.equal(await scope.inputValue(), "all", "Manager library defaults to the existing all-owner view");
  await scope.selectOption("mine");
  await page.waitForFunction(start => window.__coreFirebaseQA.reads.slice(start).some(read => read.operation === "onSnapshot"
    && read.filters.some(filter => filter.kind === "where" && filter.field === "ownerUid" && filter.value === "qa-instructor")), defaultReads.length);
  const mineReads = (await telemetry(page)).reads.slice(defaultReads.length);
  await frame.waitForFunction(() => !document.getElementById("libraryScope").disabled);
  assert.equal(await scope.inputValue(), "mine");
  await scope.selectOption("all");
  await page.waitForFunction(start => window.__coreFirebaseQA.reads.slice(start).some(read => read.operation === "onSnapshot"
    && !read.filters.some(filter => filter.kind === "where" && filter.field === "ownerUid")), defaultReads.length + mineReads.length);
  await frame.waitForFunction(() => !document.getElementById("libraryScope").disabled);
  assert.equal(await scope.inputValue(), "all");
  await frame.getByRole("tab", { name: "작성", exact: true }).click();
  const state = await telemetry(page);
  assert.equal(state.role, "manager");
  assert.equal(state.events[0]?.name, "getCoreAccessSession", "Access check precedes sequence reads");
  assert.equal(state.events.find(event => event.kind === "session")?.rawRole, "manager");
  assert.deepEqual(state.callables.map(call => call.name), ["getCoreAccessSession"]);
  assert.ok(state.reads.length > 0, "Actual manager sequence store reads its notes");
  for (const [scope, reads] of [["all", defaultReads], ["mine", mineReads], ["all", state.reads.slice(defaultReads.length + mineReads.length)]]) {
    assert.ok(reads.length > 0, `Manager ${scope} scope actually reads its library`);
    for (const read of reads) {
      assert.equal(read.path, "sequenceNotes");
      assert.equal(read.allowed, true);
      assert.ok(read.filters.some(filter => filter.kind === "where" && filter.field === "deleted" && filter.operator === "==" && filter.value === false));
      assert.ok(read.filters.some(filter => filter.kind === "limit" && filter.value === 100));
      assert.ok(read.filters.some(filter => filter.kind === "orderBy" && filter.field === "updatedAt" && filter.direction === "desc"));
      const owners = read.filters.filter(filter => filter.kind === "where" && filter.field === "ownerUid");
      assert.equal(owners.length, scope === "mine" ? 1 : 0, "Owner filter is present only for the explicitly requested mine scope");
      if (scope === "mine") assert.ok(owners[0].operator === "==" && owners[0].value === "qa-instructor");
    }
  }
  assert.deepEqual(state.writes, [], "Manager studio QA must not write");
  return { ...state, sequenceLayout };
}

async function navigationSetup(page, manager) {
  await page.getByRole("heading", { name: manager ? "운영 데스크" : "프라이빗 기록·리포트", exact: true }).waitFor({ state: "attached" });
  await page.waitForFunction(() => Boolean(window.archiveCoreNavigation));
  await loginName(page, manager);
  await page.evaluate(() => {
    const host = window.archiveCoreNavigation;
    const ready = host.ready;
    window.__coreNavigationQA = { ready: [], prepareCalls: 0 };
    host.ready = function(frame, runtime, session, error) {
      const access = window.__coreFirebaseQA.callables.filter(call => call.name === "getCoreAccessSession").at(-1);
      window.__coreNavigationQA.ready.push({
        destination: frame.dataset.destination, hidden: frame.hidden,
        sharedRuntime: runtime === host.runtime, distinctSession: session !== host.session,
        accessResolved: access?.resolved === true, accessDestination: access?.destination,
        childHasTelemetry: Boolean(frame.contentWindow.__coreFirebaseQA),
      });
      return ready.call(this, frame, runtime, session, error);
    };
  });
  return page.evaluate(() => window.__coreUiQA.documentId);
}

async function navigationLink(page, manager, label) {
  if (manager && page.viewportSize().width <= 1040) {
    const menu = page.getByRole("button", { name: "메뉴", exact: true });
    if (await menu.getAttribute("aria-expanded") !== "true") await menu.click();
  }
  const nav = manager ? page.getByTestId("qa-operator-nav") : page.getByRole("navigation", { name: "강사 메뉴", exact: true });
  if (!manager && label === "에어컨") {
    const selector = '[data-core-navigation-frame]:not([hidden])';
    if (await page.locator(selector).count()) {
      const frame = page.frameLocator(selector);
      if (await frame.getByRole("navigation", { name: "센터관리 업무" }).count()) {
        return frame.getByRole("navigation", { name: "센터관리 업무" }).getByRole("link", { name: label, exact: true });
      }
    }
    if (await page.getByRole("navigation", { name: "센터관리 업무" }).isVisible()) {
      return page.getByRole("navigation", { name: "센터관리 업무" }).getByRole("link", { name: label, exact: true });
    }
    await nav.getByRole("link", { name: "센터관리", exact: true }).click();
    return page.frameLocator(selector).getByRole("navigation", { name: "센터관리 업무" }).getByRole("link", { name: label, exact: true });
  }
  const link = nav.getByRole("link", { name: label, exact: true, includeHidden: true });
  if (manager) {
    const closedGroup = link.locator("xpath=ancestor::details[not(@open)]");
    if (await closedGroup.count()) await closedGroup.locator("summary").click();
  }
  return link;
}

async function armNavigationAccess(page, errorCode = null) {
  await page.evaluate(errorCode => {
    let release;
    const promise = new Promise(resolve => { release = resolve; });
    const gate = window.__coreNavigationGate = { promise, release, started: false, errorCode };
    window.__coreFirebaseQA.nextAccessGate = gate;
  }, errorCode);
}

async function pendingNavigation(page, destination, documentId) {
  await page.waitForFunction(() => window.__coreNavigationGate?.started);
  assert.equal(page.url(), `${origin}${destination.before}`, "Top URL changes only after destination verification");
  assert.equal(await page.evaluate(() => window.__coreUiQA.documentId), documentId, "No outer document reload");
  const pending = page.getByTestId("qa-navigation-frame");
  assert.equal(await pending.evaluateAll(nodes => nodes.filter(node => node.hidden).length), 1);
  assert.equal(await pending.evaluateAll(nodes => nodes.filter(node => node.hidden && !node.inert && getComputedStyle(node).display !== "none").length), 0,
    "Unverified destination is not displayed");
  const last = (await telemetry(page)).callables.filter(call => call.name === "getCoreAccessSession").at(-1);
  assert.equal(last.destination, destination.after, "Separate destination access call is pending");
  assert.notEqual(last.resolved, true);
}

async function destinationFrame(page, pathName, documentId, manager, waitForData = true) {
  await page.waitForURL(`${origin}${pathName}`);
  await page.waitForFunction(pathName => [...document.querySelectorAll('[data-core-navigation-frame]')]
    .some(frame => !frame.hidden && new URL(frame.dataset.destination).pathname === pathName), pathName);
  const frame = page.frames().find(frame => frame !== page.mainFrame() && new URL(frame.url()).pathname === pathName);
  assert.ok(frame, "Verified content frame exists");
  const evidence = await page.evaluate(() => ({
    documentId: window.__coreUiQA.documentId,
    ready: window.__coreNavigationQA.ready.at(-1),
  }));
  assert.equal(evidence.documentId, documentId, "Outer document identity retained through history");
  assert.equal(evidence.ready.hidden, true, "Readiness follows revalidation while destination is hidden");
  assert.equal(evidence.ready.sharedRuntime, true, "Destination uses the exact outer Firebase runtime");
  assert.equal(evidence.ready.distinctSession, true, "Destination obtains a fresh access session");
  assert.equal(evidence.ready.accessResolved, true);
  assert.equal(evidence.ready.accessDestination, pathName);
  assert.equal(evidence.ready.childHasTelemetry, false, "Shared SDK telemetry stays in the outer fixture");
  const hiddenSiblings = await page.evaluate(() => [...document.querySelectorAll('.core-navigation-container > [hidden]')]
    .map(node => ({ tag: node.tagName, className: node.className, display: getComputedStyle(node).display })));
  assert.ok(hiddenSiblings.length, "Original destination siblings are retired");
  assert.ok(hiddenSiblings.every(node => node.display === "none"),
    `Retired original siblings must not leave stale headings/content: ${JSON.stringify(hiddenSiblings)}`);
  const sdk = await telemetry(page);
  assert.equal(sdk.sdkInitializations, 1, "Only one Firebase app initialization across content transitions");
  assert.equal(sdk.authClientsCreated, 1, "Only one Auth client across content transitions");
  assert.deepEqual(sdk.writes, [], "Navigation never writes through the SDK");
  const child = await frame.evaluate(async () => {
    const module = await import(new URL('./core-navigation.js', document.querySelector('script[src$="assets/app.js"]').src).href);
    return {
      sharedRuntime: module.sharedNavigationRuntime() === parent.archiveCoreNavigation.runtime,
      operatorFlashes: window.__coreUiQA.operatorFlashes,
      overflow: document.documentElement.scrollWidth > innerWidth,
      navigationVisible: [...document.querySelectorAll('.sidebar,.cia-header,.core-account-bar')]
        .some(node => node.getBoundingClientRect().height > 0 && getComputedStyle(node).display !== 'none'),
    };
  });
  assert.equal(child.sharedRuntime, true);
  assert.equal(child.operatorFlashes, 0, "No child operator flash before authorization");
  assert.equal(child.overflow, false, "Content frame fits its mobile/desktop viewport");
  assert.equal(child.navigationVisible, false, "Destination does not duplicate the outer navigation/account");
  await loginName(page, manager);
  if (manager && page.viewportSize().width <= 1040) {
    assert.equal(await page.getByRole("button", { name: "메뉴", exact: true }).getAttribute("aria-expanded"), "false",
      "Mobile menu collapsed and ARIA state reset after navigation");
  }
  if (waitForData) await frame.waitForFunction(() => {
    const refresh = document.getElementById("refreshButton");
    const workspace = document.querySelector("[data-core-instructor-content]");
    return (!refresh || refresh.getAttribute("aria-busy") !== "true")
      && (!workspace || workspace.getAttribute("aria-busy") !== "true");
  });
  return frame;
}

async function navigationCase(page, base, manager, name) {
  const documentId = await navigationSetup(page, manager);
  await page.evaluate(async () => {
    // Firebase Auth can install a cross-origin helper, especially on mobile.
    // It is not an editor and must not participate in the save guard.
    const helper = document.createElement("iframe");
    helper.title = "Synthetic authentication helper";
    helper.hidden = true;
    const loaded = new Promise(resolve => helper.addEventListener("load", resolve, { once: true }));
    helper.src = "data:text/html,<title>Isolated authentication helper</title>";
    document.body.append(helper);
    await loaded;
    let isolated = false;
    try { void helper.contentWindow.document; } catch { isolated = true; }
    if (!isolated) throw new Error("Authentication helper fixture must be cross-origin");
  });
  const initial = `${base}${manager ? '' : 'private/'}`;
  const sequence = `${base}sequence/`;
  const privatePath = `${base}private/`;
  const before = (await telemetry(page)).callables.filter(call => call.name === "getCoreAccessSession").length;
  await armNavigationAccess(page);
  const enterSequence = await navigationLink(page, manager, "시퀀스 노트");
  if (page.viewportSize().width <= 390) await enterSequence.tap();
  else await enterSequence.click();
  await pendingNavigation(page, { before: initial, after: sequence }, documentId);
  await page.evaluate(() => window.__coreNavigationGate.release());
  const sequencePage = await destinationFrame(page, sequence, documentId, manager);
  const studio = sequencePage.childFrames().find(frame => new URL(frame.url()).pathname === `${sequence}studio.html`);
  assert.ok(studio, "Sequence studio remains a nested authenticated editor");
  await studio.getByRole("tab", { name: manager ? /^시퀀스/ : /내 시퀀스/ }).waitFor();
  await studio.waitForFunction(() => Boolean(window.archiveSequenceNavigation));
  assert.equal(await studio.evaluate(() => parent.archiveSequenceStore.uid), "qa-instructor");
  const nestedViewport = await studio.evaluate(() => ({
    width: innerWidth, height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth,
  }));
  assert.ok(nestedViewport.height >= 300 && nestedViewport.width > 0, "Nested editor retains a usable, nonblank viewport");
  assert.ok(nestedViewport.scrollWidth <= nestedViewport.width + 1 && nestedViewport.bodyWidth <= nestedViewport.width + 1,
    "Nested Sequence editor has no horizontal overflow");
  await page.screenshot({ path: path.join(output, `${name}-frame-sequence.png`), fullPage: true });
  // Exercise the production prepare boundary without making a Firestore save.
  await studio.evaluate(() => {
    window.__qaOriginalPrepare = window.archiveSequenceNavigation.prepare;
    window.archiveSequenceNavigation.prepare = async () => {
      top.__coreNavigationQA.prepareCalls++;
      return false;
    };
  });
  const accessBeforeFailure = (await telemetry(page)).callables.length;
  await (await navigationLink(page, manager, "프라이빗")).click();
  await page.getByTestId("qa-navigation-status").filter({ hasText: "저장을 확인하지 못했습니다" }).waitFor();
  assert.equal(page.url(), `${origin}${sequence}`, "Failed save leaves URL and draft frame intact");
  assert.equal(await page.getByTestId("qa-navigation-frame").count(), 1, "Save failure creates no destination frame");
  assert.equal((await telemetry(page)).callables.length, accessBeforeFailure, "Save failure precedes all destination access calls");
  assert.equal(await studio.evaluate(() => Boolean(window.__qaOriginalPrepare)), true, "Departing editor stays alive");
  await studio.evaluate(() => {
    let release;
    const promise = new Promise(resolve => { release = resolve; });
    window.__qaPrepareGate = { release };
    window.archiveSequenceNavigation.prepare = () => {
      top.__coreNavigationQA.prepareCalls++;
      return promise;
    };
  });
  await armNavigationAccess(page);
  await (await navigationLink(page, manager, "프라이빗")).click();
  await page.waitForFunction(() => window.__coreNavigationQA.prepareCalls === 2);
  assert.equal((await telemetry(page)).callables.length, accessBeforeFailure, "Destination access waits for save acknowledgement");
  assert.equal(await page.getByTestId("qa-navigation-frame").count(), 1);
  await studio.evaluate(() => window.__qaPrepareGate.release(true));
  await pendingNavigation(page, { before: sequence, after: privatePath }, documentId);
  assert.equal(studio.isDetached(), false, "Saved editor is retained until destination passes access validation");
  await page.evaluate(() => window.__coreNavigationGate.release());
  await destinationFrame(page, privatePath, documentId, manager);
  await page.goBack();
  await destinationFrame(page, sequence, documentId, manager);
  await page.goBack();
  const restored = await destinationFrame(page, initial, documentId, manager);
  if (manager) {
    const home = await restored.evaluate(() => ({
      failures: document.querySelector('#homeDecisionList [data-home-work="messages"] .core-desk-badge')?.textContent,
      workLinks: document.querySelectorAll("#homeDecisionList .core-desk-row").length,
      summaryPresent: Boolean(document.getElementById("commandQueueStatus")),
      sourceHealth: document.body.dataset.sourceHealth,
      connection: document.getElementById("connectionDetail")?.textContent,
    }));
    assert.equal(home.failures, "미해결 0건", "Verified empty failure ledger stays clear after returning to the child home");
    assert.equal(home.workLinks, 3, "Work links remain usable with an empty failure ledger");
    assert.equal(home.summaryPresent, false, "Removed priority summary is not recreated on menu navigation");
    assert.notEqual(home.sourceHealth, "unavailable");
    assert.doesNotMatch(home.connection, /조회 실패/);
    const reads = (await telemetry(page)).reads;
    for (const path of ["alimtalkCandidates", "alimtalkSends", "onsiteWelcomeRequests", "memberSignupContracts", "pricingInquiryAlimtalkRequests"]) {
      assert.ok(reads.filter(read => read.path === path && read.filters.some(filter => filter.kind === "where" && filter.operator === "in")).length >= 2,
        `Both initial and child home must query unresolved ${path}`);
    }
  }
  await page.goForward();
  await destinationFrame(page, sequence, documentId, manager);
  await page.goForward();
  await destinationFrame(page, privatePath, documentId, manager);
  const evidence = await page.evaluate(() => window.__coreNavigationQA);
  assert.equal(evidence.prepareCalls, 2, "One failed prepare and one successful prepare");
  assert.equal((await telemetry(page)).callables.filter(call => call.name === "getCoreAccessSession").length - before, 6,
    "Each click/back/forward destination independently revalidates access");
  await layout(page, `${name}-continuity`, !manager);
  if (manager) {
    await (await navigationLink(page, true, "홈")).click();
    const homeFrame = await destinationFrame(page, initial, documentId, true);
    const pipeline = homeFrame.locator("#renewalPipeline");
    await pipeline.waitFor({ state: "hidden" });
    await armNavigationAccess(page);
    await (await navigationLink(page, true, "프라이빗")).click();
    await pendingNavigation(page, { before: initial, after: privatePath }, documentId);
    const renewal = await navigationLink(page, true, "재등록");
    await renewal.press("Enter");
    await page.waitForURL(`${origin}${initial}#renewalPipeline`);
    await homeFrame.waitForFunction(() => document.activeElement === document.querySelector("#renewalPipeline > summary"));
    await page.evaluate(() => window.__coreNavigationGate.release());
    const frames = page.getByTestId("qa-navigation-frame");
    assert.equal(await frames.count(), 1, "Renewal cancels the pending destination");
    assert.equal(await frames.getAttribute("src"), `${origin}${initial}`);
    assert.equal(await pipeline.getAttribute("open"), "");
    assert.equal(await renewal.getAttribute("aria-current"), "page");
    for (const label of ["예정", "복귀 대기", "처리 이력", "오늘 연락"]) {
      const tab = pipeline.getByRole("tab", { name: label, exact: true });
      await tab.click();
      assert.equal(await tab.getAttribute("aria-selected"), "true");
    }
    if (page.viewportSize().width <= 1040) {
      assert.equal(await page.getByRole("button", { name: "메뉴", exact: true }).getAttribute("aria-expanded"), "false");
    }
    await page.goBack();
    await page.waitForURL(`${origin}${initial}`);
    await pipeline.waitFor({ state: "hidden" });
    assert.equal(await pipeline.getAttribute("open"), null, "Back hides and closes the renewal panel");
    await page.goForward();
    await page.waitForURL(`${origin}${initial}#renewalPipeline`);
    await pipeline.waitFor();
    assert.equal(await pipeline.getAttribute("open"), "", "Forward restores the renewal view");
    assert.equal(await frames.getAttribute("src"), `${origin}${initial}`, "Hash navigation retains the verified home frame");
  }
  return { ...await telemetry(page), navigation: evidence };
}

async function managerSlowDataNavigationCase(page, base, name) {
  await page.waitForFunction(() => window.__coreFirebaseQA?.readGates?.find(gate => gate.id === "initial")?.started);
  const documentId = await navigationSetup(page, true);
  const destination = `${base}private/`;
  const globalPaths = ["workLanes/archive-core-transition", "automationStatus", "sourceImports", "dataQualityIssues"];
  const initialReads = (await telemetry(page)).reads;
  const globalCounts = Object.fromEntries(globalPaths.map(path => [path, initialReads.filter(read => read.path === path).length]));
  assert.deepEqual(globalCounts, { "workLanes/archive-core-transition": 0, automationStatus: 1, sourceImports: 1, dataQualityIssues: 1 },
    "Home retains health/import/quality reads but omits the unused lane query");
  await page.evaluate(async () => {
    const { holdRead } = await import("/__qa/state.mjs");
    holdRead("destination", "privateLessonSessions");
    const host = window.archiveCoreNavigation;
    const dispose = host.dispose;
    const qa = window.__coreSlowDataQA = {
      host, initialRefresh: document.getElementById("refreshButton"), disposeCalls: 0,
      startedAtMs: performance.now(),
    };
    host.dispose = function(...args) { qa.disposeCalls++; return dispose.apply(this, args); };
    if (qa.initialRefresh?.getAttribute("aria-busy") !== "true") throw new Error("Initial data must still be loading");
  });
  await armNavigationAccess(page);
  await (await navigationLink(page, true, "프라이빗")).click();
  await pendingNavigation(page, { before: base, after: destination }, documentId);
  const pending = await page.evaluate(() => ({
    accessCount: window.__coreFirebaseQA.callables.filter(call => call.name === "getCoreAccessSession").length,
    destinationReadStarted: window.__coreFirebaseQA.readGates.find(gate => gate.id === "destination").started,
    initialCompleted: window.__coreFirebaseQA.readGates.find(gate => gate.id === "initial").completed,
    readCount: window.__coreFirebaseQA.reads.length,
  }));
  assert.equal(pending.accessCount, 2, "Destination requires its own access call despite the initial data still loading");
  assert.equal(pending.destinationReadStarted, false, "No destination Firestore reads before fresh access resolves");
  assert.equal(pending.initialCompleted, false);
  assert.equal(pending.readCount, initialReads.length, "All destination reads wait for fresh access, not just the gated query");
  await page.evaluate(() => window.__coreNavigationGate.release());
  const child = await destinationFrame(page, destination, documentId, true, false);
  await child.getByRole("heading", { name: "프라이빗 기록·리포트", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => window.__coreFirebaseQA.readGates.find(gate => gate.id === "destination").started);
  assert.equal(await child.getByTestId("qa-refresh").getAttribute("aria-busy"), "true",
    "Destination shell is visible while its Firestore query remains pending");
  assert.match(await child.getByTestId("qa-private-progress").innerText(), /수업 불러오는 중/,
    "Visible destination accurately reports pending data rather than an empty success");
  const visible = await page.evaluate(async () => {
    const { record, state } = await import("/__qa/state.mjs");
    record("slowData", { phase: "destination-visible", atMs: performance.now() });
    const access = state.callables.filter(call => call.name === "getCoreAccessSession").at(-1);
    const qa = window.__coreSlowDataQA;
    qa.visibleAtMs = performance.now();
    return {
      gates: state.readGates.map(({ id, started, released, completed }) => ({ id, started, released, completed })),
      freshSession: window.__coreNavigationQA.ready.at(-1).distinctSession,
      accessResolved: access.resolved, accessResolvedAtMs: access.resolvedAtMs,
      visibleAtMs: qa.visibleAtMs, startedAtMs: qa.startedAtMs,
      sameHost: window.archiveCoreNavigation === qa.host, disposeCalls: qa.disposeCalls,
    };
  });
  assert.deepEqual(visible.gates, [
    { id: "initial", started: true, released: false, completed: false },
    { id: "destination", started: true, released: false, completed: false },
  ], "Both real UI data reads remain gated after the verified destination is visible");
  assert.equal(visible.freshSession, true);
  assert.equal(visible.accessResolved, true);
  assert.equal(visible.sameHost, true);
  assert.equal(visible.disposeCalls, 0);
  await page.screenshot({ path: path.join(output, `${name}-visible-before-data.png`), fullPage: true });

  // Complete the original page after departure, while the destination is still loading.
  await page.evaluate(() => window.__coreFirebaseQA.readGates.find(gate => gate.id === "initial").release());
  await page.waitForFunction(() => window.__coreFirebaseQA.readGates.find(gate => gate.id === "initial").completed
    && window.__coreSlowDataQA.initialRefresh.getAttribute("aria-busy") !== "true");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const continuity = await page.evaluate(async () => {
    const { record, state } = await import("/__qa/state.mjs");
    record("slowData", { phase: "initial-page-settled", atMs: performance.now() });
    return {
      sameHost: window.archiveCoreNavigation === window.__coreSlowDataQA.host,
      disposeCalls: window.__coreSlowDataQA.disposeCalls,
      documentId: window.__coreUiQA.documentId,
      frames: [...document.querySelectorAll("[data-core-navigation-frame]")].map(frame => ({
        hidden: frame.hidden, destination: new URL(frame.dataset.destination).pathname,
      })),
      destinationCompleted: state.readGates.find(gate => gate.id === "destination").completed,
    };
  });
  assert.equal(page.url(), `${origin}${destination}`, "Late initial completion cannot restore the initial URL");
  assert.equal(continuity.documentId, documentId);
  assert.equal(continuity.sameHost, true, "Late initial completion cannot replace the navigation host");
  assert.equal(continuity.disposeCalls, 0, "Late initial completion cannot dispose the navigation host");
  assert.deepEqual(continuity.frames, [{ hidden: false, destination }]);
  assert.equal(continuity.destinationCompleted, false);
  assert.equal(child.isDetached(), false);

  await page.evaluate(() => window.__coreFirebaseQA.readGates.find(gate => gate.id === "destination").release());
  await child.waitForFunction(() => document.getElementById("refreshButton")?.getAttribute("aria-busy") !== "true");
  const progress = child.getByTestId("qa-private-progress");
  await progress.getByRole("article").first().waitFor({ state: "visible" });
  assert.equal(await progress.getByRole("article").count(), 4, "Query completion renders the real four-stage empty result");
  assert.match(await progress.innerText(), /해당 단계 수업 없음/);
  assert.doesNotMatch(await progress.innerText(), /불러오는 중|불러오지 못했습니다/);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const completed = await page.evaluate(() => ({
    sameHost: window.archiveCoreNavigation === window.__coreSlowDataQA.host,
    disposeCalls: window.__coreSlowDataQA.disposeCalls,
    gatesCompleted: window.__coreFirebaseQA.readGates.every(gate => gate.completed),
  }));
  assert.equal(completed.sameHost, true, "Destination completion also retains the same navigation host");
  assert.equal(completed.disposeCalls, 0);
  assert.equal(completed.gatesCompleted, true);
  assert.equal(child.isDetached(), false);
  assert.equal(page.url(), `${origin}${destination}`);
  const state = await telemetry(page);
  const visibleIndex = state.events.findIndex(event => event.kind === "slowData" && event.phase === "destination-visible");
  const initialIndex = state.events.findIndex(event => event.kind === "readGate" && event.id === "initial" && event.phase === "completed");
  const destinationIndex = state.events.findIndex(event => event.kind === "readGate" && event.id === "destination" && event.phase === "completed");
  assert.ok(visibleIndex >= 0 && visibleIndex < initialIndex && initialIndex < destinationIndex,
    "Controlled ordering proves visible destination, late initial completion, then destination data completion");
  assert.equal(state.callables.filter(call => call.name === "getCoreAccessSession").length, 2);
  assert.equal(state.sdkInitializations, 1);
  assert.equal(state.authClientsCreated, 1);
  assert.ok(state.reads.every(read => read.allowed));
  assert.deepEqual(Object.fromEntries(globalPaths.map(path => [path, state.reads.filter(read => read.path === path).length])), globalCounts,
    "Private destination adds none of the four unrelated global queries");
  assert.deepEqual(state.writes, []);
  return { ...state, slowDataNavigation: { visible, continuity, completed, globalCounts,
    timing: { navigationToVisibleMs: visible.visibleAtMs - visible.startedAtMs,
      accessResolvedToVisibleMs: visible.visibleAtMs - visible.accessResolvedAtMs,
      interpretation: "Synthetic local timing only; controlled gate ordering is the acceptance proof." } } };
}

async function instructorSlowWorkspaceNavigationCase(page, base, name) {
  const documentId = await navigationSetup(page, false);
  await page.getByRole("link", { name: "기록 작성", exact: true }).waitFor();
  await (await navigationLink(page, false, "시퀀스 노트")).click();
  const sequence = await destinationFrame(page, `${base}sequence/`, documentId, false);
  const studio = sequence.childFrames().find(frame => new URL(frame.url()).pathname === `${base}sequence/studio.html`);
  assert.ok(studio);
  await studio.waitForFunction(() => Boolean(window.archiveSequenceNavigation));
  await page.evaluate(() => {
    let release;
    const promise = new Promise(resolve => { release = resolve; });
    const gate = window.__coreSlowWorkspaceQA = { promise, release, started: false, completed: false };
    window.__coreFirebaseQA.nextWorkspaceGate = gate;
  });
  await armNavigationAccess(page);
  await (await navigationLink(page, false, "프라이빗")).click();
  await pendingNavigation(page, { before: `${base}sequence/`, after: `${base}private/` }, documentId);
  assert.equal(await page.evaluate(() => window.__coreSlowWorkspaceQA.started), false,
    "Workspace request cannot precede destination access validation");
  await page.evaluate(() => window.__coreNavigationGate.release());
  const child = await destinationFrame(page, `${base}private/`, documentId, false, false);
  await page.waitForFunction(() => window.__coreSlowWorkspaceQA.started);
  await child.getByRole("status").filter({ hasText: "프라이빗 기록을 불러오는 중" }).waitFor({ state: "visible" });
  const pending = await child.evaluate(() => ({
    busy: document.querySelector("[data-core-instructor-content]").getAttribute("aria-busy"),
    hasTaskRows: Boolean(document.querySelector(".cia-list .cia-row")),
    completed: parent.__coreSlowWorkspaceQA.completed,
    accessResolved: parent.__coreFirebaseQA.callables.filter(call => call.name === "getCoreAccessSession").at(-1).resolved,
    workspaceResolved: parent.__coreFirebaseQA.callables.filter(call => call.name === "getCoreInstructorWorkspace").at(-1).resolved === true,
  }));
  assert.deepEqual(pending, { busy: "true", hasTaskRows: false, completed: false, accessResolved: true, workspaceResolved: false },
    "Verified instructor destination shows loading without exposing stale tasks while workspace is pending");
  await page.screenshot({ path: path.join(output, `${name}-visible-before-workspace.png`), fullPage: true });
  await page.evaluate(() => window.__coreSlowWorkspaceQA.release());
  await child.getByRole("link", { name: "기록 작성", exact: true }).waitFor();
  await child.waitForFunction(() => document.querySelector("[data-core-instructor-content]")?.getAttribute("aria-busy") !== "true");
  assert.equal(await page.evaluate(() => window.__coreSlowWorkspaceQA.completed), true);
  assert.equal(await child.getByRole("link", { name: "리포트 확인", exact: true }).count(), 1);
  assert.equal(page.url(), `${origin}${base}private/`);
  const state = await noOperatorReads(page, true);
  assert.equal(state.callables.filter(call => call.name === "getCoreAccessSession").length, 3);
  assert.equal(state.callables.filter(call => call.name === "getCoreInstructorWorkspace").length, 2);
  assert.ok(state.reads.every(read => read.path === "sequenceNotes"));
  assert.deepEqual(state.writes, []);
  return { ...state, slowWorkspaceNavigation: { pending, completed: true } };
}

async function pendingAccessCase(page, base, manager, revoked) {
  const documentId = await navigationSetup(page, manager);
  const initial = `${base}${manager ? '' : 'private/'}`;
  await armNavigationAccess(page, revoked ? "functions/unauthenticated" : null);
  await (await navigationLink(page, manager, "시퀀스 노트")).click();
  await pendingNavigation(page, { before: initial, after: `${base}sequence/` }, documentId);
  if (!revoked) await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await page.evaluate(() => window.__coreNavigationGate.release());
  await page.waitForFunction(() => window.__coreFirebaseQA.auth.some(event => event.action === "signOut" && event.success));
  await page.getByTestId("qa-login").waitFor({ state: "visible" });
  await clearedLoginName(page);
  await page.getByTestId("qa-operator-shell").waitFor({ state: "hidden" });
  assert.equal(await page.getByTestId("qa-navigation-frame").count(), 0, "Auth invalidation removes pending/current destination frames");
  assert.equal(await page.evaluate(() => Boolean(window.archiveCoreNavigation)), false);
  assert.equal(await page.evaluate(() => window.__coreUiQA.documentId), documentId);
  assert.deepEqual(await page.evaluate(() => window.__coreNavigationQA.ready), [], "Late access never installs a destination after sign-out");
  const state = await telemetry(page);
  assert.equal(state.currentUid, null);
  assert.equal(state.storedUid, null);
  assert.deepEqual(state.writes, []);
  assert.equal(state.callables.filter(call => call.name === "getCoreAccessSession").length, 2);
  return state;
}

async function destinationFailureCase(page, base, manager, timeout) {
  const documentId = await navigationSetup(page, manager);
  const initial = `${base}${manager ? '' : 'private/'}`;
  await armNavigationAccess(page, timeout ? null : "functions/unavailable");
  await (await navigationLink(page, manager, "시퀀스 노트")).click();
  await pendingNavigation(page, { before: initial, after: `${base}sequence/` }, documentId);
  if (timeout) {
    await page.clock.fastForward(30001);
    await page.getByTestId("qa-navigation-status").filter({ hasText: "응답이 늦어지고" }).waitFor();
    await page.evaluate(() => window.__coreNavigationGate.release());
  } else {
    await page.evaluate(() => window.__coreNavigationGate.release());
    await page.waitForFunction(documentId => window.__coreUiQA.documentId !== documentId
      || !document.querySelector('[data-core-navigation-frame][hidden]'), documentId);
  }
  assert.equal(await page.evaluate(() => window.__coreUiQA.documentId), documentId,
    "Transient destination failures preserve the authenticated outer document");
  assert.equal(page.url(), `${origin}${initial}`, "Failed destination never replaces URL/history");
  assert.equal(await page.getByTestId("qa-navigation-frame").count(), 0, "Failed pending frame removed");
  if (manager && page.viewportSize().width <= 1040) {
    const menu = page.getByRole("button", { name: "메뉴", exact: true });
    if (await menu.getAttribute("aria-expanded") === "true") await menu.click();
  }
  await loginName(page, manager);
  const state = await telemetry(page);
  assert.equal(state.currentUid, "qa-instructor", "Transient failures do not sign out");
  assert.deepEqual(state.auth, []);
  assert.deepEqual(state.writes, []);
  // A new click must recover; late readiness from the failed frame is not reusable.
  await (await navigationLink(page, manager, "시퀀스 노트")).click();
  await destinationFrame(page, `${base}sequence/`, documentId, manager);
  return { ...await telemetry(page), recoveredDestination: true, timeout };
}

async function currentRefreshDowngrade(page, base, name) {
  const documentId = await navigationSetup(page, true);
  const target = `${base}private/`;
  await (await navigationLink(page, true, "프라이빗")).click();
  const child = await destinationFrame(page, target, documentId, true);
  const fixtureId = await page.evaluate(() => window.__coreFirebaseQA.fixtureId);
  fixtures.get(fixtureId).rawRole = "instructor";
  await page.evaluate(async () => { (await import("/__qa/state.mjs")).fixture.rawRole = "instructor"; });
  await child.getByTestId("qa-refresh").click();
  await page.waitForFunction(documentId => window.__coreUiQA.documentId !== documentId, documentId);
  await page.getByRole("heading", { name: "프라이빗 기록·리포트", exact: true }).waitFor();
  await instructorNav(page, base);
  await page.getByTestId("qa-operator-shell").waitFor({ state: "hidden" });
  assert.equal(await page.getByTestId("qa-account-bar").count(), 0, "Current-child downgrade cannot retain manager toolbar");
  assert.equal(await page.getByTestId("qa-navigation-frame").count(), 0, "Downgrade destroys old content frame");
  const state = await noOperatorReads(page);
  assert.equal(state.role, "instructor");
  await layout(page, `${name}-downgraded`);
  return { ...state, currentRefreshDowngrade: true };
}

const cleaningIconStarts = {
  heater: "M4 3h16", aircon: "M5 4h14a2",
  trash: "M3 6h18M9 6", coffee: "M4 8h13v5", sink: "M9 11V6a3 3", locker: "M8 4 3 7l2 5",
  shower: "M4 5h3l4 4", "shower-supplies": "M10 3h6l2 2", robot: "M12 3a9 9",
  window: "M5 4h14", floor: "M14 3 9 13", general: "M9 5H6",
};
async function checkCleaningIcons(cards, expected) {
  const rendered = await cards.evaluateAll(nodes => nodes.map(card => {
    const symbol = card.querySelector(".cleaning-symbol");
    const svg = symbol?.querySelector(":scope > svg:only-child");
    const line = svg?.querySelector(":scope > path:only-child");
    const label = card.querySelector("h3").textContent;
    if (!line) return { label };
    const { width, height } = svg.getBoundingClientRect();
    const shape = line.getBBox();
    const style = getComputedStyle(line);
    return {
      label, path: line.getAttribute("d"), text: symbol.textContent,
      hidden: [symbol, svg].every(node => node.getAttribute("aria-hidden") === "true"),
      framed: svg.getAttribute("viewBox") === "0 0 24 24" && width === 20 && height === 20 &&
        shape.width > 0 && shape.height > 0 && shape.x >= 0 && shape.y >= 0 &&
        shape.x + shape.width <= 24 && shape.y + shape.height <= 24,
      outline: style.visibility === "visible" && style.fill === "none" && style.stroke === style.color &&
        style.strokeLinecap === "round" && style.strokeLinejoin === "round",
    };
  }));
  assert.equal(rendered.length, expected.length);
  const pathsByKind = new Map();
  for (const [label, kind] of expected) {
    const icon = rendered.find(row => row.label === label);
    assert.ok(icon?.path && icon.hidden && icon.framed && icon.outline && icon.text === "", `${label}: decorative 20px outline SVG`);
    if (kind === "laundry") {
      assert.equal(icon.path, "M3 5h18m-15 0v14a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V5M6 15h11m0-4h2a1 1 0 0 0 1-1V5");
    } else {
      assert.ok(icon.path.startsWith(cleaningIconStarts[kind]), `${label}: expected ${kind} motif`);
    }
    if (pathsByKind.has(kind)) assert.equal(icon.path, pathsByKind.get(kind), `${label}: shared ${kind} motif`);
    pathsByKind.set(kind, icon.path);
  }
  assert.equal(new Set(pathsByKind.values()).size, pathsByKind.size, "Different categories use distinct SVG paths");
}
async function checkCleaningDuty(page, checkWeek, timezone, entries = makeDutyRoster()) {
  const roster = page.locator(".cleaning-duty");
  await roster.getByRole("heading", { name: "요일별 청소 당번", exact: true }).waitFor();
  const days = roster.getByRole("list").getByRole("listitem");
  assert.deepEqual(await days.locator(".cleaning-duty-weekday").allTextContents(), dutyWeekLabels);
  assert.deepEqual(await days.locator(".cleaning-duty-person").allTextContents(), entries.map(({ name, role }) => `${name} ${role}`));
  assert.equal(await roster.getByRole("button").count(), 7);
  assert.equal(await roster.getByRole("button", { pressed: true }).count(), 1);
  const layout = await roster.evaluate(node => {
    const list = node.querySelector("ol");
    return {
      columns: getComputedStyle(list).gridTemplateColumns.split(" ").length,
      minWidth: Math.min(...[...list.querySelectorAll("button")].map(item => item.getBoundingClientRect().width)),
      minHeight: Math.min(...[...list.querySelectorAll("button")].map(item => item.offsetHeight)),
      overflow: [...list.children, list, ...list.querySelectorAll("button")].some(item => item.scrollWidth > item.clientWidth + 1)
        || list.getBoundingClientRect().left < 0 || list.getBoundingClientRect().right > innerWidth,
    };
  });
  assert.equal(layout.overflow, false, "Duty roster fits its available width");
  assert.equal(layout.columns, 7);
  assert.ok(layout.minHeight >= 44 && layout.minWidth >= 44, JSON.stringify(layout));

  async function checkToday(index) {
    await days.nth(index).locator('button[aria-pressed="true"]').waitFor();
    assert.equal(await days.nth(index).locator("button").isEnabled(), true);
    if (index < 6) assert.equal(await days.nth(index + 1).locator("button").isDisabled(), true);
    const current = roster.locator('[aria-current="date"]');
    const visibleMarker = roster.getByText("오늘 당번", { exact: true }).filter({ visible: true });
    assert.equal(await current.count(), 1);
    assert.equal(await visibleMarker.count(), 1);
    assert.equal(await current.locator(".cleaning-duty-weekday").textContent(), dutyWeekLabels[index]);
    assert.equal(await current.getByText("오늘 당번", { exact: true }).isVisible(), true);
    assert.equal(await current.evaluate(node => node.style.getPropertyValue("--cleaning-duty-color")), entries[index].color);
    assert.notEqual(await current.evaluate(node => getComputedStyle(node).backgroundColor), "rgb(255, 255, 255)");
    assert.ok((await days.evaluateAll(nodes => nodes.filter(node => !node.hasAttribute("aria-current"))
      .map(node => getComputedStyle(node).backgroundColor))).every(color => color === "rgb(255, 255, 255)"));
  }
  await checkToday(6);
  if (!checkWeek) return;

  const before = (await cleaningReads(page)).length;
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  try {
    for (let index = 0; index < 7; index++) {
      const localHour = timezone === "Pacific/Kiritimati" ? "12" : "00";
      await page.clock.setSystemTime(new Date(`2026-12-${7 + index < 10 ? "0" : ""}${7 + index}T${localHour}:00:00Z`));
      await page.clock.fastForward(60_001);
      const weekday = await page.evaluate(() => new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(Date.now()));
      assert.notEqual(weekday, dutyWeekdays[index]);
      await checkToday(index);
    }
    for (const [at, prior, next] of [
      ["2026-12-06T15:00:00.000Z", 6, 0],
      ["2026-12-31T15:00:00.000Z", 3, 4],
    ]) {
      await page.clock.setSystemTime(Date.parse(at) - 61_001);
      await page.clock.fastForward(61_000);
      await checkToday(prior);
      await page.clock.runFor(1);
      await checkToday(next);
    }
  } finally {
    await page.clock.setSystemTime(new Date(fixedTime));
    await page.clock.fastForward(60_001);
    await page.clock.resume();
  }
  await checkToday(6);
  const reads = (await cleaningReads(page)).slice(before);
  assert.equal(reads.filter(day => day === "today").length, 12, "One fresh today read per changed KST day");
  assert.equal(reads.length, timezone === "Pacific/Kiritimati" ? 24 : 12, "Only managers also read yesterday");
}

async function checkDaySelection(page, manager, name) {
  const days = page.locator(".cleaning-duty-days button");
  const before = (await cleaningReads(page)).length;
  assert.deepEqual(await days.evaluateAll(nodes => nodes.map(node => node.dataset.day)),
    Array.from({ length: 7 }, (_, index) => "2026-10-" + String(5 + index).padStart(2, "0")));
  if (!manager) {
    assert.equal(await page.locator(".cleaning-duty-days button:disabled").count(), 6);
    await days.nth(5).evaluate(node => node.click());
    assert.equal((await cleaningReads(page)).length, before);
    return;
  }
  const summary = page.locator(".cleaning-summary");
  const message = page.locator(".cleaning-status");
  const cards = page.locator(".cleaning-cards");
  await page.evaluate(() => { window.__coreFirebaseQA.slowDay = "2026-10-09"; });
  await days.nth(4).click();
  await message.filter({ hasText: "불러오는 중" }).waitFor();
  assert.equal(await cards.getByRole("article").count(), 0);
  assert.equal(await summary.textContent(), "");
  await days.nth(5).press("Enter");
  await summary.filter({ hasText: "읽기 전용" }).waitFor();
  await page.evaluate(() => { window.__coreFirebaseQA.releaseSlowDay(); });
  assert.equal(await days.nth(5).getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".cleaning-date").textContent(), "2026.10.10");
  assert.equal(await page.locator(".cleaning-catalog *, .cleaning-cards :is(button, input)").count(), 0);
  assert.equal(await cards.getByRole("article").count(), 3);
  await cards.getByRole("heading", { name: "세탁물 정리" }).waitFor();
  await cards.getByText("이날 기록 2건", { exact: true }).click();
  await cards.getByRole("listitem").filter({ hasText: "어제 경고 기록자" }).waitFor();
  if (page.viewportSize().width === 390) await page.screenshot({ path: path.join(output, name + "-past.png") });
  await days.nth(0).click();
  await message.filter({ hasText: "기록이 없어요" }).waitFor();
  assert.equal(await cards.getByRole("article").count(), 0);
  await page.evaluate(() => { window.__coreFirebaseQA.overrideDay = "2026-10-10"; });
  await days.nth(2).click();
  await message.filter({ hasText: "불러오지 못했어요" }).waitFor();
  assert.equal(await cards.getByRole("article").count(), 0);
  await page.evaluate(() => { window.__coreFirebaseQA.overrideDay = null; window.__coreFirebaseQA.qaFailYesterday = true; });
  await days.nth(5).click();
  await message.filter({ hasText: "불러오지 못했어요" }).waitFor();
  assert.equal(await cards.getByRole("article").count(), 0);
  await page.evaluate(() => { window.__coreFirebaseQA.qaFailYesterday = false; });
  await page.locator(".cleaning-refresh").click();
  await summary.filter({ hasText: "읽기 전용" }).waitFor();
  await days.nth(6).click();
  await summary.filter({ hasText: "오늘 완료" }).waitFor();
  assert.deepEqual((await cleaningReads(page)).slice(before), ["2026-10-09", "2026-10-10", "2026-10-05",
    "2026-10-07", "2026-10-10", "2026-10-10", "today", "2026-10-10"]);
}

function cleaningReads(page) {
  return page.evaluate(() => window.__coreFirebaseQA.callables
    .filter(call => call.name === "coreCleaningChecklist" && call.action === "read")
    .map(call => call.date ?? "today"));
}

async function noCleaningDuty(page, reason) {
  assert.equal(await page.locator(".cleaning-duty, .cleaning-duty-person").count(), 0, reason);
}

async function checkCleaningDutyPrivacy(page, manager, towels) {
  const replacement = makeDutyRoster("QB");
  const invalid = change => replacement.map((row, index) => index ? row : { ...row, ...change });
  const refresh = page.getByRole("button", { name: "새로고침", exact: true });
  const readDates = manager ? ["today", "2026-10-10"] : ["today"];
  await page.evaluate(() => { window.__coreFirebaseQA.qaFailYesterday = false; });
  const reloadWith = async (data, failed = false) => {
    const before = (await cleaningReads(page)).length;
    await page.evaluate(({ data, failed, past }) => {
      const state = window.__coreFirebaseQA;
      state.qaDutyRoster = data;
      state.qaFailCleaningRead = failed;
      state.qaPreviousDutyRoster = past;
    }, { data, failed, past: makeDutyRoster("QP") });
    await refresh.click();
    await page.locator('.cleaning-board[aria-busy="false"]').waitFor();
    assert.deepEqual((await cleaningReads(page)).slice(before), failed ? ["today"] : readDates);
  };
  for (const [reason, data, failed] of [
    ["failed current-day read", replacement, true],
    ["omitted roster with roster in yesterday's response", undefined],
    ["disabled roster", null],
    ["partial week", replacement.slice(0, 6)],
    ["wrong weekday order", invalid({ weekday: "Tue" })],
    ["invalid swatch", invalid({ color: "#123" })],
    ["empty name", invalid({ name: " " })],
    ["non-string role", invalid({ role: 1 })],
  ]) {
    await reloadWith(data, failed);
    await noCleaningDuty(page, reason);
    await towels.getByText("세탁,건조,수건 정리까지!", { exact: true }).waitFor();
    await checkCleaningIcons(towels, [["수건 정리", "laundry"]]);
    if (manager) await towels.getByRole("listitem").filter({ hasText: "당시 구역: 세탁물 정리" }).waitFor();
    if (failed) {
      await page.getByRole("status").filter({ hasText: "기록을 불러오지 못했어요." }).waitFor();
      assert.equal(await page.getByText("Synthetic confidential failure detail").count(), 0);
    }
  }
  await reloadWith(replacement);
  await checkCleaningDuty(page, false, undefined, replacement);
  await reloadWith(makeDutyRoster());
  await checkCleaningDuty(page, false);
}

async function runCase(page, base, kind, name) {
  if (kind === "cleaning" || kind === "manager-cleaning") {
    const manager = kind.startsWith("manager");
    await page.getByRole("heading", { name: "청소 체크리스트", exact: true }).waitFor();
    await page.waitForFunction(() => typeof window.__coreFirebaseQA?.releaseFirstCleaningRead === "function");
    await noCleaningDuty(page, "No roster while the first authorized read is pending");
    assert.deepEqual(await cleaningReads(page), ["today"]);
    await page.evaluate(() => { window.__coreFirebaseQA.releaseFirstCleaningRead(); });
    await page.getByText(`완료 0/${cleaningAreas.length}`, { exact: false }).waitFor();
    assert.deepEqual(await cleaningReads(page), manager ? ["today", "2026-10-10"] : ["today"]);
    await checkCleaningIcons(page.locator(".cleaning-cards .cleaning-card"), cleaningAreas.map(([, label, kind]) => [label, kind]));
    await checkCleaningDuty(page, false);
    if (base === "/" && manager && [320, 1440].includes(page.viewportSize().width)) {
      await page.locator(".cleaning-duty").screenshot({ path: path.join(output, `${name}-duty.png`) });
    }
    const supplies = page.getByRole("article").filter({ hasText: "샤워실 비품 보충" });
    await supplies.getByText("미기록", { exact: true }).waitFor();
    assert.equal(await supplies.getAttribute("data-state"), "unrecorded");
    const tint = () => supplies.evaluate(node => getComputedStyle(node).backgroundColor);
    const towels = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "수건 정리", exact: true }) });
    await towels.getByText("세탁,건조,수건 정리까지!", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "오늘", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "어제", exact: true }).count(), 0);
    assert.ok((await page.getByRole("button", { name: "새로고침", exact: true }).boundingBox()).height >= 44);
    const cards = await page.locator(".cleaning-cards").evaluate(node => ({
      width: node.clientWidth, scroll: node.scrollWidth,
      columns: getComputedStyle(node).gridTemplateColumns.split(" ").length,
      height: node.offsetHeight,
      heights: [...node.children].map(item => item.offsetHeight),
      smallestAction: Math.min(...[...node.querySelectorAll(".cleaning-actions button")].map(button => button.offsetHeight)),
    }));
    assert.ok(cards.smallestAction >= 44, "Preserve touch targets");
    if (page.viewportSize().width <= 390) {
      assert.ok(cards.heights[0] <= 120, "Short rows do not inherit the height of the longest history");
      assert.ok(cards.height / cards.heights.length < 145, "Keep the single-column list compact");
      if (base === "/") {
        console.log(name, JSON.stringify(cards));
        await page.screenshot({path: path.join(output, name + "-initial.png")});
      }
    }
    assert.ok(cards.scroll <= cards.width + 1, "Cleaning cards must not overflow");
    if (page.viewportSize().width <= 390) assert.equal(cards.columns, 1);
    if (page.viewportSize().width >= 1440) assert.ok(cards.columns > 1);
    if (manager) {
      await towels.getByText("완료기록 1건 · 최근 2일", { exact: true }).click();
      await towels.getByRole("listitem").filter({ hasText: "당시 구역: 세탁물 정리" }).waitFor();
      await supplies.getByText(/최근 완료: 2026\. 10\. 10\. 18:40 다른 강사/).waitFor();
      await supplies.getByText("완료기록 1건 · 최근 2일", { exact: true }).press("Enter");
      await supplies.getByRole("listitem").filter({ hasText: "18:40 다른 강사" }).waitFor();
      assert.equal(await supplies.getByText(/어제 경고 기록자/).count(), 0);
      assert.match(await supplies.getAttribute("style"), /#ff8a54/);
      assert.equal(await tint(), "rgb(255, 213, 193)");
      assert.equal(await page.getByRole("button", { name: "청소완료", exact: true }).count(), cleaningAreas.length - 2);
      await page.getByText("청소구역 관리", { exact: true }).click();
      await page.getByLabel("구역 이름").fill("현관");
      await page.getByLabel("작업 안내").fill("발매트 털기");
      await page.getByRole("button", { name: "구역 추가", exact: true }).click();
      await page.getByText(`완료 0/${cleaningAreas.length + 1}`, { exact: false }).waitFor();
      await checkCleaningIcons(page.getByRole("article").filter({ hasText: "현관" }), [["현관", "floor"]]);
      await page.locator(".cleaning-zones li").filter({ hasText: "현관" }).getByRole("button", { name: "수정", exact: true }).click();
      await page.getByLabel("구역 이름").fill("입구");
      await page.getByRole("button", { name: "변경 저장", exact: true }).click();
      const entrance = page.getByRole("article").filter({ hasText: "입구" });
      await entrance.waitFor();
      await checkCleaningIcons(entrance, [["입구", "general"]]);
      const zone = page.locator(".cleaning-zones li").filter({ hasText: "커피머신" });
      await zone.getByRole("button", { name: "삭제", exact: true }).click();
      await zone.getByRole("button", { name: "삭제 확인", exact: true }).click();
      await page.getByText(`완료 0/${cleaningAreas.length}`, { exact: false }).waitFor();
      const removed = page.getByRole("article").filter({ hasText: "커피머신" });
      assert.equal(await removed.count(), 0);
      assert.equal(await page.getByText("삭제구역 기록자", { exact: false }).count(), 0);
      const requests = await page.evaluate(() => window.__coreFirebaseQA.callables.filter(c => c.action === "read"));
      assert.ok(requests.some(c => c.date === "2026-10-10"));
      assert.ok(requests.every(c => !c.date || c.date === "2026-10-10"));
      await supplies.getByRole("button", { name: "청소완료", exact: true }).click();
      await supplies.getByText(/최근 2026\. 10\. 11\. 10:16 QA 관리자.*완료 1회/).waitFor();
      await supplies.getByRole("button", { name: "청소완료", exact: true }).click();
      await supplies.getByText(/최근 2026\. 10\. 11\. 10:17 QA 관리자.*완료 2회/).waitFor();
      await page.getByText(`완료 1/${cleaningAreas.length}`, { exact: false }).waitFor();
      assert.match(await supplies.getAttribute("style"), /#323c67/);
      assert.equal(await tint(), "rgb(181, 185, 200)");
      await supplies.getByText("완료기록 3건 · 최근 2일", { exact: true }).waitFor();
      const dates = await supplies.getByRole("listitem").allTextContents();
      assert.deepEqual(dates.map(value => value.match(/10\. 1[01]\./)?.[0]), ["10. 11.", "10. 11.", "10. 10."]);
      await page.evaluate(() => { window.__coreFirebaseQA.qaFailYesterday = true; });
      await page.getByRole("button", { name: "새로고침", exact: true }).click();
      await page.getByText(/어제 완료기록을 다시 확인하지 못했어요/).waitFor();
      await supplies.getByText("완료기록 3건 · 최근 2일", { exact: true }).waitFor();
      assert.ok(await supplies.getByRole("button", { name: "청소완료", exact: true }).isEnabled());
    } else {
      assert.equal(await page.getByText("청소구역 관리", { exact: true }).count(), 0);
      await supplies.getByRole("button", { name: "청소완료", exact: true }).click();
      await supplies.getByRole("button", { name: "같은 기록 다시 확인", exact: true }).click();
      await supplies.getByText(/최근 2026\. 10\. 11\. 10:15 QA 강사.*완료 1회/).waitFor();
      assert.equal(await tint(), "rgb(217, 241, 192)");
      await supplies.getByRole("button", { name: "청소완료", exact: true }).click();
      await supplies.getByText(/최근 2026\. 10\. 11\. 10:16 QA 강사.*완료 2회/).waitFor();
      assert.match(await supplies.getAttribute("style"), /#c9aaf4/);
      await supplies.getByText("완료기록 2건 · 오늘", { exact: true }).click();
      await supplies.getByRole("listitem").filter({ hasText: "10:15 QA 강사" }).waitFor();
      await supplies.getByRole("button", { name: "확인 필요", exact: true }).click();
      await supplies.getByLabel("메모").fill("바디워시 재고 없음");
      await supplies.getByRole("button", { name: "확인 필요 저장", exact: true }).click();
      await supplies.getByText(/최근 2026\. 10\. 11\. 10:17 QA 강사.*바디워시 재고 없음/).waitFor();
      assert.equal(await supplies.getAttribute("data-state"), "needs-attention");
      assert.match(await supplies.getAttribute("style"), /#c9aaf4/);
      assert.equal(await supplies.getByRole("listitem").count(), 2);
      assert.equal(await tint(), "rgb(236, 224, 251)");
      assert.equal(await supplies.locator(".cleaning-badge").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(255, 240, 215)");
      const reads = await page.evaluate(() => window.__coreFirebaseQA.callables.filter(c => c.action === "read"));
      assert.ok(reads.every(c => !c.date), "Instructor never requests yesterday");
      const requests = await page.evaluate(() => window.__coreFirebaseQA.callables.filter(c => c.action === "record"));
      assert.equal(requests.length, 4);
      assert.equal(requests[0].requestId, requests[1].requestId);
      assert.notEqual(requests[1].requestId, requests[2].requestId);
    }
    if (base === "/") {
      await page.evaluate(() => { window.__coreFirebaseQA.qaFailYesterday = false; });
      await checkDaySelection(page, manager, name);
    }
    if (base === "/" && page.viewportSize().width === 390) {
      await checkCleaningDutyPrivacy(page, manager, towels);
      await checkCleaningDuty(page, true, manager ? "Pacific/Kiritimati" : "America/Los_Angeles");
    }
    for (const label of ["전기판넬 종료 확인", "에어컨 종료 확인"]) {
      const card = page.getByRole("article").filter({ has: page.getByRole("heading", {name: label, exact: true}) });
      assert.equal(await card.getAttribute("data-state"), "unrecorded");
      await card.getByRole("button", {name: "확인 완료", exact: true}).click();
      await card.getByText("완료", {exact:true}).waitFor();
      assert.equal(await card.getAttribute("data-state"), "done");
    }
    const state = await telemetry(page);
    assert.equal(state.events[0]?.name, "getCoreAccessSession");
    assert.deepEqual(state.reads, []);
    assert.deepEqual(state.writes, []);
    return state;
  }

  if (kind === "manager-climate") {
    await page.getByRole("heading", { name: "QA 에어컨 8", exact: true }).waitFor();
    const state = await telemetry(page);
    assert.equal(state.role, "manager");
    assert.equal(state.callables.filter(c => c.name === "getCoreAirConditioners").length, 1);
    assert.equal(await page.locator(".climate-device").count(), 8);
    assert.equal(await page.getByRole("navigation", { name: "센터관리 업무" }).count(), 1);
    assert.deepEqual(state.writes, []);
    return state;
  }
  if (kind === "climate") {
    await instructorNav(page, base);
    await page.getByRole("heading", { name: "QA 에어컨 8", exact: true }).waitFor();
    await page.waitForFunction(() => window.archiveCoreNavigation?.session.role === "instructor");
    const initial = await telemetry(page);
    assert.equal(initial.events[0]?.name, "getCoreAccessSession");
    assert.deepEqual(initial.callables.map(call => call.name), ["getCoreAccessSession", "getCoreAirConditioners"]);
    assert.ok(initial.reads.length > 0);
    assert.ok(initial.reads.every(read => read.path === "facilityClimateSignals" && read.allowed));
    assert.deepEqual(initial.writes, []);
    const dashboard = page.getByRole("main");
    assert.equal(await dashboard.count(), 1);
    assert.equal(await page.getByRole("navigation", { name: "센터관리 업무" }).count(), 1);
    assert.equal(await dashboard.locator("a:not([data-core-center-nav] a)").count(), 0);
    assert.equal(await dashboard.getByRole("navigation", { name: "센터관리 업무" }).getByRole("link").count(), 2);
    const heights = await dashboard.getByRole("article").evaluateAll(cards => cards.map(card => card.getBoundingClientRect().height));
    assert.equal(heights.length, 8);
    assert.ok(Math.max(...heights) - Math.min(...heights) <= 1, "Eight collapsed on/off cards retain equal heights");
    await page.getByTestId("qa-operator-shell").waitFor({ state: "hidden" });
    await layout(page, `${name}-climate`);
    // The actual parent navigation must keep private/sequence working from an initial climate document.
    await page.evaluate(() => {
      const host = window.archiveCoreNavigation;
      const ready = host.ready;
      window.__coreNavigationQA = { ready: [] };
      host.ready = function(frame, runtime, session, error) {
        const access = window.__coreFirebaseQA.callables.filter(call => call.name === "getCoreAccessSession").at(-1);
        window.__coreNavigationQA.ready.push({ hidden: frame.hidden, sharedRuntime: runtime === host.runtime,
          distinctSession: session !== host.session, accessResolved: access?.resolved === true,
          accessDestination: access?.destination, childHasTelemetry: Boolean(frame.contentWindow.__coreFirebaseQA) });
        return ready.call(this, frame, runtime, session, error);
      };
    });
    const documentId = await page.evaluate(() => window.__coreUiQA.documentId);
    for (const [label, suffix] of [["프라이빗", "private/"], ["시퀀스 노트", "sequence/"], ["에어컨", "climate/"]]) {
      await (await navigationLink(page, false, label)).click();
      const frame = await destinationFrame(page, `${base}${suffix}`, documentId, false);
      if (suffix === "sequence/") {
        await frame.getByTestId("qa-sequence-frame").contentFrame().getByRole("tab", { name: /내 시퀀스/ }).waitFor();
        const studio = frame.childFrames().find(child => new URL(child.url()).pathname === `${base}sequence/studio.html`);
        assert.ok(studio, "Sequence studio remains a nested authenticated editor");
        await studio.waitForFunction(() => Boolean(window.archiveSequenceNavigation));
        assert.equal(await studio.evaluate(() => parent.archiveSequenceStore.uid), "qa-instructor");
      }
      if (suffix === "climate/") await frame.getByRole("heading", { name: "QA 에어컨 8", exact: true }).waitFor();
    }
    const state = await telemetry(page);
    assert.deepEqual(state.writes, []);
    assert.ok(state.reads.every(read => read.allowed && ["facilityClimateSignals", "sequenceNotes"].includes(read.path)));
    assert.ok(state.callables.every(call => ["getCoreAccessSession", "getCoreInstructorWorkspace", "getCoreAirConditioners", "coreCleaningChecklist"].includes(call.name)));
    assert.equal(await page.evaluate(() => document.documentElement.dataset.coreAccess), "instructor");
    return state;
  }
  if (["navigation", "manager-navigation"].includes(kind)) return navigationCase(page, base, kind.startsWith("manager-"), name);
  if (kind === "manager-slow-data-navigation") return managerSlowDataNavigationCase(page, base, name);
  if (kind === "instructor-slow-workspace-navigation") return instructorSlowWorkspaceNavigationCase(page, base, name);
  if (kind === "manager-current-refresh-downgrade") return currentRefreshDowngrade(page, base, name);
  if (/^(?:manager|instructor)-destination-(?:transient|timeout)$/.test(kind)) {
    return destinationFailureCase(page, base, kind.startsWith("manager-"), kind.endsWith("timeout"));
  }
  if (/^(?:manager|instructor)-pending-(?:logout|revocation)$/.test(kind)) {
    return pendingAccessCase(page, base, kind.startsWith("manager-"), kind.endsWith("revocation"));
  }
  if (kind === "manager-sequence") return managerSequenceCase(page, base, name);
  if (kind === "logged-out") {
    await page.getByTestId("qa-login").waitFor({ state: "visible" });
    assert.equal(await page.getByTestId("qa-operator-shell").isVisible(), false);
    const state = await telemetry(page);
    assert.deepEqual(state.reads, []);
    assert.deepEqual(state.callables, []);
    assert.deepEqual(state.writes, []);
    return state;
  }
  if (kind === "instructor-bfcache") {
    await workspaceCase(page, base, "private");
      // Deterministic persisted-page lifecycle simulation; not proof of browser cache eligibility.
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      assert.equal(await page.getByTestId("qa-operator-shell").isVisible(), false);
      await Promise.all([
        page.waitForEvent("load"),
        page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))),
      ]);
    return workspaceCase(page, base, "private");
  }
  if (/^(manager|instructor)-/.test(kind)) {
    const manager = kind.startsWith("manager-");
    await runCase(page, base, manager ? "manager" : "home", name);
    await loginName(page, manager, kind.endsWith("name-missing"));
    if (kind === "manager-bfcache") {
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      assert.equal(await page.getByTestId("qa-operator-shell").isVisible(), false);
      await Promise.all([
        page.waitForEvent("load"),
        page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))),
      ]);
      return runCase(page, base, "manager", name);
    }
    if (kind.endsWith("auth-change")) {
      await page.evaluate(async () => {
        const { changeAuth } = await import("/__qa/state.mjs");
        changeAuth({ uid: "qa-other-user", email: "other@example.invalid" });
      });
      await clearedLoginName(page);
      await page.getByTestId("qa-operator-shell").waitFor({ state: "hidden" });
    }
    if (kind === "manager-revoked-after-login") {
      await page.evaluate(async () => { (await import("/__qa/state.mjs")).fixture.mode = "revoked-session"; });
      await page.getByTestId("qa-refresh").click();
      await page.getByTestId("qa-login").waitFor({ state: "visible" });
      await clearedLoginName(page);
      assert.equal((await telemetry(page)).currentUid, null);
    }
    if (kind === "manager-logout-failure") return managerLogout(page, true);
    return telemetry(page);
  }
  if (["home", "private"].includes(kind)) return workspaceCase(page, base, kind);
  if (["manager", "owner"].includes(kind)) {
    await page.getByRole("heading", { name: "운영 데스크", exact: true }).waitFor({ state: "attached" });
    await settled(page);
    assert.equal(await page.getByTestId("qa-operator-shell").isVisible(), true);
    assert.equal(await page.getByTestId("qa-instructor").count(), 0);
    assert.ok(await page.getByTestId("qa-operator-nav").getByRole("link", { includeHidden: true }).count() > 3);
    const state = await telemetry(page);
    assert.equal(state.role, "manager");
    assert.equal(state.events.find(event => event.kind === "session").rawRole, kind);
    assert.equal(state.events[0]?.name, "getCoreAccessSession");
    assert.equal(state.reads.some(read => read.path === "workLanes/archive-core-transition"), false, "Home omits the unused lane query");
    for (const path of ["automationStatus", "sourceImports", "dataQualityIssues"]) {
      assert.ok(state.reads.some(read => read.path === path), `Home retains ${path} health data`);
    }
    assert.ok(state.reads.every(read => read.allowed));
    assert.deepEqual(state.writes, []);
    await loginName(page, true);
    for (let refresh = 0; refresh < 2; refresh++) {
      const before = (await telemetry(page)).callables.filter(call => call.name === "getCoreAccessSession").length;
      await page.getByTestId("qa-refresh").click();
      await page.waitForFunction(count => window.__coreFirebaseQA.callables.filter(call => call.name === "getCoreAccessSession").length > count, before);
      await settled(page);
      await loginName(page, true);
    }
    return state;
  }
  if (kind === "sequence") {
    await instructorNav(page, base);
    await page.waitForFunction(() => window.archiveSequenceStore?.uid === "qa-instructor"
      && window.__coreFirebaseQA?.reads.some(read => read.operation === "onSnapshot"));
    const frameElement = page.getByTestId("qa-sequence-frame");
    await frameElement.waitFor({ state: "visible" });
    assert.equal(await frameElement.getAttribute("data-auth-ready"), "true");
    assert.equal(new URL(await frameElement.getAttribute("src"), page.url()).pathname, `${base}sequence/studio.html`);
    const frame = page.frames().find(frame => new URL(frame.url()).pathname === `${base}sequence/studio.html`);
    assert.ok(frame, "Actual sequence studio iframe must load on the matching surface");
    await frame.getByRole("tab", { name: /내 시퀀스/ }).waitFor();
    await frame.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    const sequenceLayout = await sequenceChromeLayout(page, frame, name);
    await commonSequenceCase(page, frame, name);
    const state = await noOperatorReads(page, true);
    state.sequenceLayout = sequenceLayout;
    assert.equal(state.callables.some(call => call.name === "getCoreInstructorWorkspace"), false);
    return state;
  }
  if (kind.startsWith("blocked-")) {
    await page.getByRole("heading", { name: "접근할 수 없는 페이지", exact: true }).waitFor();
    await settled(page);
    await instructorNav(page, base);
    assert.equal(await page.getByRole("link", { name: "프라이빗으로", exact: true }).getAttribute("href"), `${base}private/`);
    const state = await noOperatorReads(page);
    assert.equal(state.callables.some(call => call.name === "getCoreInstructorWorkspace"), false);
    if (kind === "blocked-rules") {
      await layout(page, `${name}-blocked`);
      const documentId = await page.evaluate(() => window.__coreUiQA.documentId);
      await page.getByRole("link", { name: "프라이빗으로", exact: true }).click();
      await page.waitForURL(`${origin}${base}private/`);
      await page.getByTestId("qa-navigation-frame").waitFor({ state: "visible" });
      const child = page.frames().find(frame => frame !== page.mainFrame() && new URL(frame.url()).pathname === `${base}private/`);
      assert.ok(child, "Blocked-route recovery loads an authorized private content frame");
      assert.equal(await page.evaluate(() => window.__coreUiQA.documentId), documentId);
      assert.equal(await child.evaluate(() => Boolean(window.__coreFirebaseQA)), false);
      await workspaceCase(page, base, "private", child);
      state.returnPrivateVerified = true;
    }
    return state;
  }
  if (kind === "pending-role") {
    await page.getByTestId("qa-login").waitFor({ state: "visible" });
    await settled(page);
    const state = await noOperatorReads(page);
    assert.deepEqual(state.callables.map(call => call.name), ["getCoreAccessSession"]);
    assert.equal((await page.getByTestId("qa-instructor").textContent()).includes("QA 오늘 회원"), false);
    return state;
  }
  if (kind === "access-denied") {
    await page.getByRole("heading", { name: "접근 권한 확인 필요", exact: true }).waitFor();
    const state = await noOperatorReads(page);
    assert.deepEqual(state.callables.map(call => call.name), ["getCoreAccessSession"]);
    return state;
  }
  if (["revoked-session", "access-transient"].includes(kind)) {
    const revoked = kind === "revoked-session";
    if (revoked) {
      await page.getByTestId("qa-login").waitFor({ state: "visible" });
      await page.getByTestId("qa-instructor").waitFor({ state: "hidden" });
      for (const label of ["휴대폰번호", "비밀번호"]) {
        assert.equal(await page.getByLabel(label, { exact: true }).isVisible(), true);
      }
      assert.equal(await page.getByRole("button", { name: "로그인", exact: true }).isVisible(), true);
    } else {
      await page.getByRole("heading", { name: "접근 권한 확인 필요", exact: true }).waitFor();
      await page.getByTestId("qa-login").waitFor({ state: "hidden" });
    }
    // Failed access checks never resolve a session; wait for the actual refresh to finish instead.
    await page.waitForFunction(() => document.querySelector('[data-testid="qa-refresh"]')?.getAttribute("aria-busy") !== "true");
    const state = await noOperatorReads(page);
    assert.deepEqual(state.callables.map(call => ({ name: call.name, errorCode: call.errorCode })), [
      { name: "getCoreAccessSession", errorCode: revoked ? "functions/unauthenticated" : "functions/unavailable" },
    ]);
    assert.equal(state.role, undefined, "Failed access check cannot grant a role");
    await page.getByTestId("qa-operator-nav").waitFor({ state: "hidden" });
    assert.equal((await page.getByTestId("qa-instructor").textContent()).includes("QA 오늘 회원"), false);
    if (revoked) {
      assert.deepEqual(state.auth.map(event => ({ action: event.action, success: event.success })), [
        { action: "signOut", success: true },
      ], "Revocation must call local Firebase signOut exactly once");
      assert.equal(state.currentUid, null, "Firebase currentUser cleared");
      assert.equal(state.storedUid, null, "Persisted synthetic user cleared");
      assert.deepEqual(state.uiEvents, ["core-instructor-signed-out"]);
    } else {
      assert.deepEqual(state.auth, [], "Transient network failure must not force signOut");
      assert.equal(state.currentUid, "qa-instructor", "Firebase currentUser retained");
      assert.equal(state.storedUid, "qa-instructor", "Persisted synthetic user retained");
      assert.deepEqual(state.uiEvents, [], "No signed-out event for transient failure");
    }
    return state;
  }
  if (kind === "workspace-retry") {
    await page.getByRole("button", { name: "다시 시도", exact: true }).waitFor();
    await noOperatorReads(page);
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await page.getByRole("heading", { name: "프라이빗 기록·리포트", exact: true }).waitFor();
    assert.equal((await telemetry(page)).callables.filter(call => call.name === "getCoreInstructorWorkspace").length, 2);
    return workspaceCase(page, base, "private");
  }
  assert.ok(["first-login", "signout-retry"].includes(kind));
  await page.getByRole("dialog", { name: "새 비밀번호 설정" }).waitFor();
  await layout(page, `${name}-password-gate`);
  const password = page.getByLabel("새 비밀번호", { exact: true });
  const confirmation = page.getByLabel("새 비밀번호 확인", { exact: true });
  assert.equal(await password.getAttribute("minlength"), "8");
  assert.equal(await password.getAttribute("maxlength"), "64");
  assert.equal(await page.getByLabel(/activation|활성화 코드/i).count(), 0);
  await noOperatorReads(page);
  await password.fill("111111");
  await confirmation.fill("111111");
  await page.getByRole("button", { name: "변경 후 다시 로그인", exact: true }).click();
  assert.equal((await telemetry(page)).callables.some(call => call.name === "completeCoreFirstLogin"), false);
  await password.fill("qa-password-a");
  await confirmation.fill("qa-password-b");
  await page.getByRole("button", { name: "변경 후 다시 로그인", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("ciaPasswordError")?.textContent === "새 비밀번호가 일치하지 않습니다.");
  await page.getByRole("button", { name: "로그아웃", exact: true }).focus();
  await page.keyboard.press("Tab");
  assert.equal(await password.evaluate(node => node === document.activeElement), true);
  await confirmation.fill("qa-password-a");
  await page.getByRole("button", { name: "변경 후 다시 로그인", exact: true }).click();
  if (kind === "signout-retry") {
    await page.getByRole("button", { name: "로그아웃 후 다시 로그인", exact: true }).waitFor();
    await noOperatorReads(page);
    await page.getByRole("button", { name: "로그아웃 후 다시 로그인", exact: true }).click();
  }
  await page.getByTestId("qa-login").waitFor({ state: "visible" });
  const state = await noOperatorReads(page);
  assert.equal(state.callables.filter(call => call.name === "completeCoreFirstLogin").length, 1);
  assert.equal(state.callables.some(call => call.name === "getCoreInstructorWorkspace"), false);
  assert.ok(state.auth.some(event => event.action === "signOut" && event.success));
  assert.ok(state.uiEvents.includes("core-password-changed"), "Actual app must receive re-login event");
  return state;
}

function routeFor(base, kind) {
  if (["cleaning", "manager-cleaning"].includes(kind)) return `${base}center-management/`;
  if (kind === "manager-sequence") return `${base}sequence/`;
  if (kind === "manager-climate") return `${base}climate/`;
  if (["private", "sequence", "climate"].includes(kind)) return `${base}${kind}/`;
  if (kind === "workspace-retry") return `${base}private/`;
  if (["navigation", "instructor-bfcache", "instructor-slow-workspace-navigation"].includes(kind) || /^instructor-(?:pending|destination)-/.test(kind)) return `${base}private/`;
  if (kind.startsWith("blocked-")) return `${base}${kind.slice(8)}/`;
  return base;
}

async function attemptCase(base, viewport, kind, retry) {
  const fixture = await seedFixture(["home", "private", "sequence"].includes(kind) || kind.startsWith("blocked-") ? "instructor" : kind);
  const name = `${base === "/" ? "root" : "core"}-${viewport.width}-${kind.replace(/[^a-z0-9-]/g, "-")}-${retry}`;
  const timezoneId = kind === "cleaning" ? "America/Los_Angeles" :
    kind === "manager-cleaning" ? "Pacific/Kiritimati" : "Asia/Seoul";
  const context = await browser.newContext({
    viewport, hasTouch: viewport.width <= 390, isMobile: viewport.width <= 390,
    locale: "ko-KR", timezoneId, reducedMotion: "reduce", serviceWorkers: "block",
    storageState: { cookies: [], origins: [{ origin, localStorage: [
      { name: "core-ui-fixture", value: fixture.id }, { name: "core-ui-user", value: kind === "logged-out" ? "" : fixture.uid },
    ] }] },
  });
  report.cleanup.contextsOpened++;
  let page;
  let failure;
  let state;
  let metrics;
  const pageErrors = [];
  const deniedRequests = [];
  let releaseBootstrap;
  const bootstrapGate = new Promise(resolve => { releaseBootstrap = resolve; });
  let bootstrapHeld = false;
  try {
    await context.addInitScript(installDomHooks);
    await context.routeWebSocket("**/*", socket => {
      deniedRequests.push({ type: "websocket", url: socket.url() });
      socket.close();
    });
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const match = /^https:\/\/www\.gstatic\.com\/firebasejs\/\d+\.\d+\.\d+\/firebase-(app|auth|functions|firestore)\.js$/.exec(request.url());
      if (match && request.method() === "GET") return route.fulfill({
        contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: firebaseModule(match[1]),
      });
      if (url.origin === origin && request.method() === "GET") {
        if (!bootstrapHeld && url.pathname.endsWith("/assets/app.js")) {
          bootstrapHeld = true;
          await bootstrapGate;
          if (kind === "bootstrap-failure") return route.fulfill({ status: 503, contentType: "text/javascript", body: "" });
        }
        return route.continue();
      }
      deniedRequests.push({ type: request.resourceType(), method: request.method(), url: `${url.origin}${url.pathname}` });
      return route.abort("blockedbyclient");
    });
    if (retry === 1 && options.trace === "on-first-retry") {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
    }
    page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", error => pageErrors.push(error.message));
    if (kind.endsWith("destination-timeout") || ["cleaning", "manager-cleaning"].includes(kind)) {
      await page.clock.install({ time: new Date(fixedTime) });
    }
    else await page.clock.setFixedTime(new Date(fixedTime));
    await page.goto(`${origin}${routeFor(base, kind)}`, { waitUntil: "commit" });
    await page.getByTestId("qa-operator-shell").waitFor({ state: "attached" });
    await page.waitForFunction(() => window.__coreUiQA.frames >= 3);
    assert.equal(await page.getByTestId("qa-operator-shell").isVisible(), false, "Operator shell hidden before app/auth startup");
    assert.equal(await page.evaluate(() => window.__coreUiQA.operatorFlashes), 0, "No first-paint flash while module is delayed");
    if (["cleaning", "manager-cleaning"].includes(kind)) await noCleaningDuty(page, "No roster before access is checked");
    if (kind === "manager-sequence") {
      const frame = page.getByTestId("qa-sequence-frame");
      assert.equal(await frame.isVisible(), false, "Manager studio hidden before access check");
      assert.equal(await frame.getAttribute("src"), null, "Studio must not load before access check");
      assert.equal(await frame.getAttribute("data-auth-ready"), null);
    }
    releaseBootstrap();
    if (kind === "bootstrap-failure") {
      await page.getByRole("paragraph").filter({ hasText: /^연결 중$/ }).waitFor();
      assert.equal(await page.getByRole("link", { name: "다시 연결", exact: true }).isVisible(), true);
      assert.equal(await page.getByTestId("qa-operator-shell").isVisible(), false);
      assert.equal(await page.evaluate(() => Boolean(window.__coreFirebaseQA)), false);
      state = { bootstrapRecovery: true };
    } else state = await runCase(page, base, kind, name);
    if (["home", "private", "sequence"].includes(kind) || kind.startsWith("blocked-")) await loginName(page);
    metrics = await layout(page, name, !["manager", "owner", "revoked-session", "logged-out", "bootstrap-failure"].includes(kind) && !kind.startsWith("manager-"));
    if (kind === "manager-sequence") metrics.sequenceLayout = state.sequenceLayout;
    if (kind === "home") {
      await page.getByRole("button", { name: "로그아웃", exact: true }).click();
      await page.getByTestId("qa-login").waitFor({ state: "visible" });
      state = await noOperatorReads(page);
      assert.ok(state.uiEvents.includes("core-instructor-signed-out"));
      await clearedLoginName(page);
    }
    if (["manager", "owner", "manager-sequence"].includes(kind)) state = await managerLogout(page);
    if (base === "/" && viewport.width === 390 && ["cleaning", "manager-cleaning"].includes(kind)) {
      const before = await cleaningReads(page);
      await page.getByRole("button", { name: "로그아웃", exact: true }).click();
      await page.getByTestId("qa-login").waitFor({ state: "visible" });
      await noCleaningDuty(page, "Logout removes roster data from the DOM for both roles");
      assert.deepEqual(await cleaningReads(page), before, "No checklist reads after logout");
    }
    if (kind === "manager-sequence") {
      await page.getByTestId("qa-sequence-frame").waitFor({ state: "hidden" });
      assert.equal(await page.getByTestId("qa-sequence-frame").getAttribute("src"), null, "Logout unloads manager studio");
      assert.equal(await page.evaluate(() => Boolean(window.archiveSequenceStore)), false, "Logout clears sequence store");
    }
    if (kind === "revoked-session") await clearedLoginName(page);
    assert.deepEqual(pageErrors, [], "No unhandled page errors");
    assert.deepEqual(deniedRequests, [], "No external/unknown network attempts");
    assert.equal(await page.evaluate(() => window.__coreUiQA.operatorFlashes), 0, "No frame exposes operator UI before verified manager access");
    if (kind === "home") {
      assert.ok(state.callables.filter(call => call.name === "getCoreInstructorWorkspace")
        .every(call => call.path === `${base}private/`), "Home never requests lesson workspace before redirect");
    }
  } catch (error) {
    failure = error.message;
    console.error(`${name}: ${failure}`);
    if (page && !page.isClosed()) {
      await page.screenshot({ path: path.join(output, `${name}-failure.png`), fullPage: true }).catch(() => {});
      state = await telemetry(page).catch(() => undefined);
    }
  } finally {
    releaseBootstrap();
    try {
      if (retry === 1) await context.tracing.stop({ path: path.join(output, `${name}-trace.zip`) });
    } finally {
      await context.close().catch(error => {
        if (browser.isConnected() || context.pages().length) throw error;
      });
      report.cleanup.contextsClosed++;
      assert.equal(context.pages().length, 0, "All task-owned pages closed");
      const deletion = await fetch(`${origin}/__qa/fixtures/${fixture.id}`, { method: "DELETE" });
      assert.equal(deletion.status, 204);
    }
  }
  const result = { name, surface: base, viewport: viewport.width, kind, retry, failure, metrics, state, pageErrors, deniedRequests };
  report.scenarios.push(result);
  return result;
}

try {
  const app = (await source("core/assets/app.js")).toString();
  const refresh = app.slice(app.indexOf("async function refresh()"));
  assert.ok(app.includes('from "./core-instructor-access.js"'), "Main integration import is required");
  assert.ok(refresh.indexOf("await prepareCoreAccess(runtime, user)") >= 0);
  assert.ok(refresh.indexOf("await prepareCoreAccess(runtime, user)") < refresh.indexOf("const { db, doc, getDoc }"), "Access preparation must precede operator reads");
  assert.ok(refresh.includes("await renderInstructorCore(runtime, access"));
  const moduleFile = path.join(repo, "core/assets/core-instructor-access.js");
  await source("core/assets/core-instructor-access.js");
  await source("core/assets/core-instructor-access.css");
  const bundle = await build({ entryPoints: [moduleFile], bundle: true, treeShaking: false, format: "cjs", write: false,
    define: { "import.meta.url": JSON.stringify(new URL("../core/assets/core-instructor-access.js", import.meta.url).href) } });
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, URL });
  assert.equal(typeof module.exports.prepareCoreAccess, "function", "Module imports without window/document startup side effects");
  server = http.createServer((request, response) => { void serve(request, response); });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await ({ chromium, webkit }[engineName]).launch({ headless: true });
  const cases = ["home", "private", "first-login", "pending-role", "access-denied", "sequence", "climate", "manager-climate", "cleaning", "manager-cleaning",
    "blocked-business", "blocked-members/detail", "blocked-rules", "manager", "manager-sequence", "owner", "revoked-session", "access-transient",
    "logged-out", "bootstrap-failure", "navigation", "manager-navigation", "manager-slow-data-navigation", "instructor-slow-workspace-navigation"];
  for (const base of surfaces) {
    for (const viewport of viewports) {
      for (const kind of cases) {
        if (scenarioFilter && !scenarioFilter.includes(kind)) continue;
        let result;
        for (let retry = 0; retry <= options.retries; retry++) {
          result = await attemptCase(base, viewport, kind, retry);
          if (!result.failure) break;
        }
        if (result.failure) report.failures.push({ name: result.name, message: result.failure });
      }
      console.log(`${base} ${viewport.width}px: ${cases.length} integration scenarios checked`);
    }
    for (const kind of ["signout-retry", "workspace-retry", "manager-name-safe", "instructor-name-safe",
      "manager-name-missing", "instructor-name-missing", "manager-auth-change", "instructor-auth-change",
      "manager-logout-failure", "manager-revoked-after-login", "instructor-bfcache", "manager-bfcache"]) {
      if (scenarioFilter && !scenarioFilter.includes(kind)) continue;
      let result;
      for (let retry = 0; retry <= options.retries; retry++) {
        result = await attemptCase(base, viewports[1], kind, retry);
        if (!result.failure) break;
      }
      if (result.failure) report.failures.push({ name: result.name, message: result.failure });
    }
    for (const viewport of [viewports[1], viewports[3]]) {
      for (const kind of ["instructor-pending-logout", "instructor-pending-revocation", "manager-pending-logout", "manager-pending-revocation",
        "manager-current-refresh-downgrade", "instructor-destination-transient", "manager-destination-transient",
        "instructor-destination-timeout", "manager-destination-timeout"]) {
        if (scenarioFilter && !scenarioFilter.includes(kind)) continue;
        let result;
        for (let retry = 0; retry <= options.retries; retry++) {
          result = await attemptCase(base, viewport, kind, retry);
          if (!result.failure) break;
        }
        if (result.failure) report.failures.push({ name: result.name, message: result.failure });
      }
    }
  }
} catch (error) {
  report.failures.push({ name: "harness", message: error.message });
} finally {
  try {
    if (browser) {
      await browser.close();
      report.cleanup.browserClosed = !browser.isConnected() && browser.contexts().length === 0;
    }
  } finally {
    if (server?.listening) {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      report.cleanup.serverClosed = !server.listening;
    }
    report.cleanup.fixturesRemaining = fixtures.size;
    for (const [file, bytes] of sources) {
      report.sources.push({ file, sha256: createHash("sha256").update(bytes).digest("hex") });
      // Fail rather than reporting mixed revisions if the command thread patches during this run.
      if (!(await fs.readFile(path.join(repo, file))).equals(bytes)) report.failures.push({ name: "source-drift", message: file });
    }
    if (report.cleanup.contextsOpened !== report.cleanup.contextsClosed || fixtures.size) {
      report.failures.push({ name: "cleanup", message: "Unclosed contexts or undeleted local fixtures" });
    }
    await fs.writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
  }
}
const passed = report.scenarios.filter(scenario => !scenario.failure).length;
console.log(JSON.stringify({ result: report.failures.length ? "FAIL" : "PASS", passed,
  failures: report.failures, report: path.join(output, "report.json"), cleanup: report.cleanup }, null, 2));
if (report.failures.length) process.exitCode = 1;
