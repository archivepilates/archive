#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir, tmpdir } from "node:os";
import { chromium, webkit } from "playwright";

// Actual adapter and UI, fake Auth/Firestore SDK. This is NOT real Firestore QA.
const coreRoot = fileURLToPath(new URL("../core/", import.meta.url));
const output = await fs.mkdtemp(path.join(tmpdir(), "archive-core-sequence-cloud-qa-"));
const liveBase = process.env.ARCHIVE_CORE_BASE_URL?.replace(/\/+$/, "");
const clone = (value) => JSON.parse(JSON.stringify(value));
const KEY = "archive.sequence.studio.draft.v1";
const LIBKEY = "archive.sequence.studio.library.v1";
const results = [];
const testFilter = process.env.ARCHIVE_SEQUENCE_TEST_FILTER;
const skippedChecks = [];
const subscriptions = new Map();
const documents = new Map();
const failures = new Map();
const saveGates = new Map();
const readGates = new Map();
const listGates = new Map();
const pausedLists = new Set();
const pausedContexts = new Set();
let serial = Promise.resolve();
let transactionId = 0;
let clock = 0;
let browser;
let server;
let base;
const transactions = new Map();
const pendingBroadcasts = new Set();
const contexts = new Set();
const blockedRequests = [];
const runFile = promisify(execFile);

function queryRows(ref) {
  let rows = [...documents].filter(([key]) => key.startsWith(`${ref.path}/`) && key.split("/").length === ref.path.split("/").length + 1)
    .map(([key, data]) => ({ path: key, data: clone(data) }));
  for (const constraint of ref.constraints || []) {
    if (constraint.type === "where") {
      assert.equal(constraint.operator, "==", "fixture supports equality queries only");
      rows = rows.filter((row) => row.data[constraint.field] === constraint.value);
    }
    if (constraint.type === "orderBy" && constraint.field !== '__name__') rows.sort((a, b) => {
      const aa = a.data[constraint.field], bb = b.data[constraint.field];
      return (aa < bb ? -1 : aa > bb ? 1 : a.path.localeCompare(b.path)) * (constraint.direction === "desc" ? -1 : 1);
    });
    if (constraint.type === "limit") rows = rows.slice(0, constraint.count);
    if (constraint.type === "startAfter") rows = rows.filter(row =>
      row.data.updatedAt < constraint.updatedAt ||
      row.data.updatedAt === constraint.updatedAt && row.path.split('/').at(-1) < constraint.id);
  }
  return rows;
}

function broadcast() {
  for (const [id, subscription] of subscriptions) {
    if (pausedContexts.has(subscription.context)) continue;
    if (pausedLists.has(subscription.uid) && subscription.ref.kind !== "doc") continue;
    const task = subscription.frame.evaluate(({ id, rows }) => window.__sequenceSnapshot?.(id, rows), {
      id, rows: snapshotPayload(subscription.ref),
    }).catch((error) => {
      if (!/closed|destroyed|detached|navigation/i.test(error.message)) subscription.errors.push(error.message);
      subscriptions.delete(id);
    }).finally(() => pendingBroadcasts.delete(task));
    pendingBroadcasts.add(task);
  }
}

function snapshotPayload(ref) {
  return ref.kind === "doc" ? (documents.has(ref.path) ? clone(documents.get(ref.path)) : null) : queryRows(ref);
}

function applyWrites(writes) {
  const next = new Map(documents);
  for (const write of writes) {
    if (write.type === "delete") next.delete(write.ref.path);
    else {
      const data = clone(write.data);
      for (const [key, value] of Object.entries(data)) if (value?.__serverTimestamp) data[key] = ++clock;
      if (write.type === "update") assert.ok(next.has(write.ref.path), "update requires existing document");
      next.set(write.ref.path, write.type === "update" ? { ...next.get(write.ref.path), ...data } : data);
    }
  }
  documents.clear();
  for (const entry of next) documents.set(...entry);
  broadcast();
}

// Hold a Node-side mutex for the whole SDK callback, including its reads.
async function dispatch(uid, operation, args = {}, source) {
  if (operation === "begin") {
    const previous = serial;
    let release;
    serial = new Promise((resolve) => { release = resolve; });
    await previous;
    const token = `${uid}:${++transactionId}`;
    transactions.set(token, { uid, release });
    return token;
  }
  if (operation === "commit" || operation === "rollback") {
    const transaction = transactions.get(args.token);
    assert.equal(transaction?.uid, uid, "transaction must belong to this fixture context");
    try {
      if (operation === "commit") {
        if (failures.get(uid)) throw Error("QA injected server save failure");
        const gate = saveGates.get(uid);
        if (gate) { gate.started(); await gate.released; }
        applyWrites(args.writes);
      }
    } finally { transactions.delete(args.token); transaction.release(); }
    return true;
  }
  if (operation === "get") {
    const gate = readGates.get(uid);
    if (gate?.path === args.ref.path) { gate.reads++; gate.started(); await gate.released; }
    return documents.has(args.ref.path) ? clone(documents.get(args.ref.path)) : null;
  }
  if (operation === "list") {
    const gate = listGates.get(uid);
    if (gate && (gate.kind === 'initial' || args.ref.constraints.some(c => gate.kind === 'page' ? c.type === 'startAfter' : c.type === 'where' && c.field === 'ownerUid'))) {
      listGates.delete(uid); gate.started(); await gate.released;
      if (gate.fail) throw Error('QA injected page refresh failure');
    }
    return queryRows(args.ref);
  }
  if (operation === "subscribe") {
    assert.ok(source, "browser subscription requires an exposed binding source");
    subscriptions.set(args.id, { uid, ref: args.ref, frame: source.frame, context: source.context, errors: source.errors });
    return snapshotPayload(args.ref);
  }
  if (operation === "unsubscribe") { subscriptions.delete(args.id); return true; }
  if (operation === "batch") {
    const token = await dispatch(uid, "begin");
    return dispatch(uid, "commit", { token, writes: args.writes });
  }
  throw Error(`Unsupported fake Firebase operation: ${operation}`);
}

// Shared by the browser fixture and the Node actual-adapter checks.
function sdkRuntime(call) {
  const snapshot = (ref, data) => ({ id: ref.path.split("/").pop(), ref, exists: () => data !== null, data: () => {
    if (!data?.createdAt?.__fixtureToDate) return data;
    return { ...data, createdAt: { toDate: () => new Date(data.createdAt.iso) } };
  } });
  const snapshots = (rows) => ({ docs: rows.map((row) => snapshot({ path: row.path }, row.data)), metadata: { fromCache: false, hasPendingWrites: false } });
  const callbacks = new Map();
  const deliver = (id, rows) => callbacks.get(id)?.next(rows);
  if (typeof window !== "undefined") window.__sequenceSnapshot = deliver;
  return {
    __deliver: deliver,
    db: {},
    doc: (_db, ...parts) => ({ path: parts.join("/"), kind: "doc" }),
    collection: (_db, ...parts) => ({ path: parts.join("/"), kind: "collection" }),
    query: (ref, ...constraints) => ({ ...ref, constraints }),
    where: (field, operator, value) => ({ type: "where", field, operator, value }),
    orderBy: (field, direction = "asc") => ({ type: "orderBy", field, direction }),
    limit: (count) => ({ type: "limit", count }),
    documentId: () => '__name__',
    startAfter: (updatedAt, id) => ({ type: 'startAfter', updatedAt, id }),
    serverTimestamp: () => ({ __serverTimestamp: true }),
    getDocFromServer: async (ref) => snapshot(ref, await call("get", { ref })),
    getDocsFromServer: async (ref) => snapshots(await call("list", { ref })),
    onSnapshot: (ref, _options, next, error) => {
      const id = crypto.randomUUID();
      const send = (value) => {
        const rows = value?.__fixtureSnapshot ? value.rows : value;
        const metadata = value?.__fixtureSnapshot ? value.metadata : { fromCache: false, hasPendingWrites: false };
        next(ref.kind === "doc" ? { ...snapshot(ref, rows), metadata } : { ...snapshots(rows), metadata });
      };
      callbacks.set(id, { next: send, error });
      call("subscribe", { id, ref }).then((rows) => { if (callbacks.has(id)) send(rows); }).catch(error);
      return () => { callbacks.delete(id); void call("unsubscribe", { id }).catch(() => {}); };
    },
    runTransaction: async (_db, callback) => {
      const token = await call("begin");
      const writes = [];
      let committed = false;
      let writing = false;
      try {
        const value = await callback({
          get: async (ref) => { if (writing) throw Error("Transaction read after write"); return snapshot(ref, await call("get", { ref, token })); },
          set: (ref, data) => { writing = true; writes.push({ type: "set", ref, data }); },
          update: (ref, data) => { writing = true; writes.push({ type: "update", ref, data }); },
          delete: (ref) => { writing = true; writes.push({ type: "delete", ref }); },
        });
        // Commit consumes the token even when an injected failure occurs.
        committed = true;
        await call("commit", { token, writes });
        return value;
      } finally { if (!committed) await call("rollback", { token }); }
    },
    writeBatch: () => {
      const writes = [];
      return { delete: (ref) => writes.push({ type: "delete", ref }), commit: () => call("batch", { writes }) };
    },
  };
}

const adapterSource = await fs.readFile(path.join(coreRoot, "assets/sequence-store.js"), "utf8");
const adapterHash = createHash("sha256").update(adapterSource).digest("hex");
const uiHashes = new Map(await Promise.all(["sequence/studio.html", "sequence/studio-ui.css", "sequence/archive-editor.css", "sequence/archive-finished.css", "sequence/position-groups.js", "assets/ui-icons.js"].map(async (file) =>
  [file, createHash("sha256").update(await fs.readFile(path.join(coreRoot, file))).digest("hex")])));
const { createSequenceStore } = await import(`data:text/javascript;base64,${Buffer.from(adapterSource).toString("base64")}`);
const runtimeFor = (uid) => {
  let runtime;
  runtime = sdkRuntime((operation, args) => dispatch(uid, operation, args, {
    frame: { evaluate: async (_callback, { id, rows }) => runtime.__deliver(id, rows) },
    errors: [],
  }));
  runtime.authClient = { currentUser: { uid } };
  return runtime;
};
const note = (id, title = "실제 adapter 검증") => ({ schema: "archive.sequence.v1", id, title, teacher: "QA", equipment: "체어", equipmentOther: "", date: "", duration: "", audience: "", goal: "흉추 움직임", cues: ["", "", ""], memo: "", sketchSpace: true, source: "", moves: { warm: [{ id: "warm", name: "롤백", description: "명치를 뒤로", muscles: "복부", purpose: "굴곡", image: "" }], main: [], cool: [] } });
const rowsFor = (uid) => [...documents].filter(([key, data]) => key.startsWith("sequenceNotes/") && data.ownerUid === uid && !data.deleted);

async function check(name, action) {
  if (testFilter && !new RegExp(testFilter).test(name)) { skippedChecks.push(name); return; }
  const start = Date.now();
  try { const evidence = await action(); results.push({ name, status: "passed", milliseconds: Date.now() - start, evidence }); }
  catch (error) {
    results.push({ name, status: "failed", milliseconds: Date.now() - start, error: error.stack });
    console.error(`FAIL ${name}: ${error.message}`);
  }
  console.log(`${results.at(-1).status.toUpperCase()} ${name}`);
}

async function actualAdapterChecks() {
  const uid = "adapter-qa";
  const a = createSequenceStore(runtimeFor(uid), { uid });
  const runtimeB = runtimeFor(uid);
  const b = createSequenceStore(runtimeB, { uid });
  const state = note("adapter-note");
  state.moves.warm[0].image = `data:image/jpeg;base64,${Buffer.from([255, 216, 255, 217]).toString("base64")}`;
  assert.equal(await a.save(state, 0), 1);
  assert.equal(documents.get("sequenceNotes/adapter-note").revision, 1);
  assert.ok(!documents.get("sequenceNotes/adapter-note").payload.includes("data:image"));
  assert.equal([...documents.keys()].filter((key) => key.startsWith("sequenceNoteImages/adapter-note_")).length, 1);
  const loaded = await b.get(state.id);
  assert.deepEqual(loaded.state, state);
  documents.set("sequenceNotes/mismatched-payload", { ...clone(documents.get("sequenceNotes/adapter-note")), payload: JSON.stringify({ ...state, id: "wrong-payload-id" }) });
  try {
    await assert.rejects(a.get("mismatched-payload"), "document/payload ID mismatch must be rejected");
  } finally { documents.delete("sequenceNotes/mismatched-payload"); }
  documents.set("sequenceNotes/invalid-moves", { ...clone(documents.get("sequenceNotes/adapter-note")), payload: JSON.stringify({ ...state, id: "invalid-moves", moves: null }) });
  try {
    await assert.rejects(a.get("invalid-moves"), "malformed moves must be rejected");
  } finally { documents.delete("sequenceNotes/invalid-moves"); }
  const watched = [];
  const listed = [];
  let readyWatch, readyList;
  const initialWatch = new Promise((resolve) => { readyWatch = resolve; });
  const initialList = new Promise((resolve) => { readyList = resolve; });
  const stopWatch = b.watch(state.id, (data) => { watched.push(data); readyWatch(); }, (error) => { throw error; });
  const stopList = b.subscribe((data) => { listed.push(data); readyList(); }, (error) => { throw error; });
  try {
  await Promise.all([initialWatch, initialList]);
  assert.equal(watched.at(-1).revision, 1);
  assert.equal(listed.at(-1).length, 1);
  const counts = [watched.length, listed.length];
  for (const [id, sub] of subscriptions) {
    for (const metadata of [{ fromCache: true, hasPendingWrites: false }, { fromCache: false, hasPendingWrites: true }]) {
      runtimeB.__deliver(id, { __fixtureSnapshot: true, rows: snapshotPayload(sub.ref), metadata });
    }
  }
  assert.deepEqual([watched.length, listed.length], counts, "ignore cached and pending-write snapshots");
  const concurrent = await Promise.allSettled([a.save({ ...state, title: "winner-a" }, 1), b.save({ ...state, title: "winner-b" }, 1)]);
  assert.equal(concurrent.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(concurrent.find((item) => item.status === "rejected").reason.code, "sequence/conflict");
  assert.equal((await a.get(state.id)).revision, 2);
  await Promise.allSettled([...pendingBroadcasts]);
  assert.equal(watched.at(-1).revision, 2, "active document watcher receives revisions");
  // The active-note watcher must still work outside the recent-100 query.
  for (let index = 0; index < 101; index++) documents.set(`sequenceNotes/recent_${index}`, { ownerUid: uid, deleted: false, updatedAt: 10000 + index, payload: "{}" });
  assert.equal((await b.list()).length, 100);
  assert.ok(!(await b.list()).some((row) => row.id === state.id));
  assert.equal(await a.save({ ...state, title: "outside recent-100" }, 2), 3);
  await Promise.allSettled([...pendingBroadcasts]);
  assert.equal(watched.at(-1).revision, 3, "watch receives updates to notes outside recent-100");
  assert.ok(!listed.at(-1).some((row) => row.id === state.id));
  for (let index = 0; index < 101; index++) documents.delete(`sequenceNotes/recent_${index}`);
  const foreign = createSequenceStore(runtimeFor("another-operator"), { uid: "another-operator" });
  assert.equal((await foreign.list()).length, 0);
  await assert.rejects(foreign.get(state.id), { code: "sequence/conflict" });
  await assert.rejects(foreign.save(state, 3), { code: "sequence/conflict" });
  failures.set(uid, true);
  const beforeFailure = clone([...documents]);
  await assert.rejects(a.save({ ...state, title: "must not commit" }, 3), /injected/);
  assert.deepEqual([...documents], beforeFailure, "failed transaction must be atomic");
  failures.delete(uid);
  await assert.rejects(a.save({ ...state, id: "bad/id" }, 0), /ID/);
  const tooLarge = clone(state);
  tooLarge.id = "oversized";
  tooLarge.moves.warm[0].image = `data:image/jpeg;base64,${Buffer.alloc(65537).toString("base64")}`;
  await assert.rejects(a.save(tooLarge, 0), /사진/);
  assert.ok(!documents.has("sequenceNotes/oversized"));
  await assert.rejects(a.save({ ...state, id: "oversized-payload", memo: "x".repeat(180001) }, 0), /내용/);
  await assert.rejects(a.remove(state.id, 1), { code: "sequence/conflict" });
  // Exercise multiple cleanup batches, not just the one UI attachment.
  for (let index = 0; index < 401; index++) documents.set(`sequenceNoteImages/cleanup_${index}`, { ownerUid: uid, noteId: state.id, dataUrl: "fixture" });
  await a.remove(state.id, 3);
  assert.equal(documents.get(`sequenceNotes/${state.id}`).deleted, true);
  assert.equal(documents.get(`sequenceNotes/${state.id}`).revision, 4);
  assert.equal(documents.get(`sequenceNotes/${state.id}`).payload, "{}");
  assert.ok(![...documents.values()].some((data) => data.noteId === state.id));
  await Promise.allSettled([...pendingBroadcasts]);
  assert.equal(watched.at(-1).deleted, true, "doc watch delivers deletion even though list excludes tombstones");
  assert.equal(listed.at(-1).length, 0);
  assert.equal((await b.list()).length, 0);
  await assert.rejects(a.save(state, 0), { code: "sequence/conflict" });
  runtimeB.authClient.currentUser = { uid: "changed-account" };
  await assert.rejects(b.list(), { code: "permission-denied" });
  await assert.rejects(b.save(note("session-test"), 0), { code: "permission-denied" });
  return { actualAdapter: true, mockSDK: true, realFirestore: false, payloadIntegrity: true, concurrentWinnerCount: 1, cleanupAssets: 402, watch: true, confirmedSnapshotsOnly: true, listLimit: 100, deletedExcluded: true, sessionGuard: true, adapterHash };
  } finally { stopWatch(); stopList(); }
}

async function createdAtInvariantChecks() {
  const uid = "created-at-adapter-qa";
  const store = createSequenceStore(runtimeFor(uid), { uid });
  const state = note("created-at-invariant");
  const key = `sequenceNotes/${state.id}`;
  try {
    await store.save(state, 0);
    const createdAt = documents.get(key).createdAt;
    assert.ok(Number.isFinite(createdAt) && createdAt > 0, "new notes must resolve a server createdAt timestamp");
    assert.ok(!Object.hasOwn(JSON.parse(documents.get(key).payload), "createdAt"), "creation metadata stays outside the answer payload");
    const updatedAt = documents.get(key).updatedAt;
    await store.save({ ...state, title: "edited without resetting creation" }, 1);
    assert.equal(documents.get(key).createdAt, createdAt, "edits preserve the original server creation timestamp");
    assert.ok(documents.get(key).updatedAt > updatedAt, "editing still advances updatedAt independently");
    delete documents.get(key).createdAt;
    await store.save({ ...state, title: "legacy edit" }, 2);
    assert.equal(Object.hasOwn(documents.get(key), "createdAt"), false, "editing legacy records must not invent a creation date");
    const timestamp = { seconds: 1791471600, nanoseconds: 123000000 };
    documents.get(key).createdAt = timestamp;
    await store.save({ ...state, title: "preserve structured timestamp" }, 3);
    assert.deepEqual(documents.get(key).createdAt, timestamp, "structured creation timestamps remain unchanged on edit");
    return { newServerTimestamp: true, editsPreserveCreatedAt: true, missingLegacyRemainsAbsent: true, mockSDK: true };
  } finally { documents.delete(key); }
}

async function fixture(context, uid, legacy = {}) {
  const errors = [];
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
  await context.exposeBinding("__sequenceQA", (source, operation, args) => dispatch(uid, operation, args, { ...source, context, errors }));
  await context.addInitScript(({ uid, legacy, origin }) => {
    window.__sequenceFixtureUid = uid;
    if (location.origin !== origin) return;
    // Seed only once per isolated context/origin, preserving migration evidence.
    if (!sessionStorage.getItem("sequence-qa-seeded")) {
      for (const [key, value] of Object.entries(legacy)) localStorage.setItem(key, value);
      sessionStorage.setItem("sequence-qa-seeded", "true");
    }
  }, { uid, legacy, origin: new URL(base).origin });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "www.gstatic.com" && /\/firebase-[a-z-]+\.js$/.test(url.pathname)) {
      const file = url.pathname.split("/").pop();
      const firestore = `const sdk=(${sdkRuntime.toString()})((op,args)=>window.__sequenceQA(op,args));\n` +
        ["doc", "collection", "query", "where", "orderBy", "limit", "documentId", "startAfter", "serverTimestamp", "getDocFromServer", "getDocsFromServer", "onSnapshot", "runTransaction", "writeBatch"]
          .map((name) => `export const ${name}=sdk.${name};`).join("\n") + "\nexport const getFirestore=()=>sdk.db;";
      const modules = {
        "firebase-app.js": "export const getApps=()=>[];export const initializeApp=()=>({});",
        "firebase-auth.js": "export const getAuth=()=>({currentUser:window.__sequenceFixtureUid?{uid:window.__sequenceFixtureUid}:null});export const onAuthStateChanged=(auth,callback)=>{queueMicrotask(()=>callback(auth.currentUser));return ()=>{};};",
        "firebase-firestore.js": firestore,
        "firebase-functions.js": `
          export const getFunctions = () => ({});
          export const httpsCallable = (_client, name) => {
            if (name !== "getCoreAccessSession") throw Error("Unexpected callable in isolated QA: " + name);
            return async () => {
              const uid = window.__sequenceFixtureUid;
              if (!uid) throw Object.assign(Error("Synthetic session is signed out"), { code: "functions/unauthenticated" });
              return { data: { role: "manager", staffId: uid, staffName: "Sequence QA", mustChangePassword: false } };
            };
          };
        `,
      };
      assert.ok(modules[file], `Unsupported Firebase module: ${file}`);
      return route.fulfill({ contentType: "text/javascript", body: modules[file], headers: { "Access-Control-Allow-Origin": "*" } });
    }
    if (url.origin === new URL(base).origin && ["GET", "HEAD"].includes(route.request().method())) return route.continue();
    blockedRequests.push({ url: `${url.origin}${url.pathname}`, method: route.request().method() });
    return route.abort("blockedbyclient");
  });
  return errors;
}

async function withContext(uid, width, action, legacy = {}, mobile = false) {
  const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 1000 }, isMobile: mobile, hasTouch: mobile, timezoneId: "UTC", acceptDownloads: true, serviceWorkers: "block" });
  contexts.add(context);
  try {
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false });
    const errors = await fixture(context, uid, legacy);
    return await action(context, errors);
  } catch (error) {
    for (const page of context.pages()) await page.screenshot({ path: path.join(output, `failure-${uid}-${width}.png`), fullPage: true }).catch(() => {});
    await context.tracing.stop({ path: path.join(output, `failure-${uid}-${width}.zip`) }).catch(() => {});
    throw error;
  } finally {
    await context.tracing.stop().catch(() => {});
    await context.close();
    contexts.delete(context);
    for (const [id, subscription] of subscriptions) if (subscription.context === context) subscriptions.delete(id);
  }
}

async function openStudio(context) {
  const page = await context.newPage();
  await page.goto(`${base}/sequence/`, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("iframe")?.contentWindow?.ARCHIVE_TEST && !document.querySelector("iframe").contentDocument.getElementById("title").disabled);
  const frame = page.frames().find((item) => /\/sequence\/studio\.html/.test(item.url()));
  assert.ok(frame, "authenticated studio iframe must load");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.coreAccess), "manager");
  assert.equal(await page.evaluate(() => window.archiveSequenceStore.uid === window.__sequenceFixtureUid), true, "store must retain the fixture UID");
  await frame.getByRole("heading", { name: "시퀀스 노트", exact: true }).waitFor();
  await blankAuthor(frame);
  return { page, frame };
}

async function blankAuthor(frame) {
  const author = frame.getByLabel("작성 강사", { exact: true });
  assert.equal(await author.inputValue(), "", "Fresh notes must not impersonate a specific author");
  assert.equal(await author.getAttribute("placeholder"), "강사명");
  assert.equal((await snapshot(frame)).state.teacher, "", "Blank author must also hold in editor state");
}

async function flush(frame) {
  assert.equal(await frame.evaluate(() => window.ARCHIVE_TEST.flush()), true, "server-confirmed save must succeed");
  await frame.waitForFunction(() => !window.ARCHIVE_TEST.dirty() && window.ARCHIVE_TEST.getRevision() > 0);
}

async function snapshot(frame) {
  return frame.evaluate(() => ({ state: window.ARCHIVE_TEST.getState(), revision: window.ARCHIVE_TEST.getRevision(), dirty: window.ARCHIVE_TEST.dirty() }));
}

async function reloadBlank(page, previousId) {
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("iframe")?.contentWindow?.ARCHIVE_TEST && !document.querySelector("iframe").contentDocument.getElementById("title").disabled);
  const frame = page.frames().find((item) => /\/sequence\/studio\.html/.test(item.url()));
  const fresh = await snapshot(frame);
  assert.notEqual(fresh.state.id, previousId, "reload must create a fresh editor ID");
  assert.equal(fresh.state.title, "", "reload must never auto-open an existing note");
  assert.equal(fresh.revision, 0);
  assert.equal(fresh.dirty, false);
  await blankAuthor(frame);
  return frame;
}

async function editSaved(frame, id) {
  await frame.getByRole("tab", { name: /시퀀스/ }).click();
  await frame.getByTestId(`sequence-record-${id}`).getByRole("button", { name: "수정", exact: true }).click();
  await frame.getByRole("tabpanel", { name: "미리보기", exact: true }).waitFor();
  assert.equal((await snapshot(frame)).state.id, id);
}

async function positionGroups(width) {
  const uid = `position-groups-${width}`;
  const id = "legacy_position_"+width;
  await createSequenceStore(runtimeFor(uid),{uid}).save(note(id,"포지션 편집 예시"),0);
  return withContext(uid, width, async (context, errors) => {
    const {page, frame: initial} = await openStudio(context);
    let frame = initial;
    await editSaved(frame,id);
    await frame.getByRole("tab", {name:"작성",exact:true}).click();
    const stageLinks = frame.getByRole('navigation', {name:'동작 구성 구간 바로가기'});
    assert.equal(await stageLinks.getByRole('button').count(),3);
    await stageLinks.getByRole('button',{name:/메인 구간/}).click();
    assert.equal(await frame.evaluate(()=>document.activeElement.id),'stage-heading-main');
    await stageLinks.getByRole('button',{name:/준비 구간/}).click();
    assert.equal(await frame.evaluate(()=>document.activeElement.id),'stage-heading-warm');
    const stage = frame.locator('.stage').first();
    const unassigned = stage.getByRole("region", {name:"포지션 미지정"});
    assert.equal(await unassigned.locator(".move strong").textContent(),"롤백");
    assert.equal((await snapshot(frame)).state.positions,undefined,"legacy flat notes remain flat until actively grouped");
    await stage.getByRole("button",{name:"+ 포지션 추가"}).click();
    await frame.getByRole("dialog").getByRole("button",{name:"앉은 자세"}).click();
    await page.keyboard.press('Escape');
    await frame.getByRole("dialog").waitFor({state:"hidden"});
    assert.equal((await snapshot(frame)).state.positions,undefined);
    await stage.getByRole("button",{name:"+ 포지션 추가"}).click();
    const dialog = frame.getByRole("dialog");
    await dialog.getByRole("button",{name:"앉은 자세"}).click();
    await dialog.getByRole("button",{name:"포지션 저장"}).click();
    const first=stage.getByRole("region",{name:"앉은 자세"});
    await first.getByRole("button",{name:"+ 동작 추가"}).click();
    await first.getByLabel("동작명",{exact:true}).fill("체어 스트레치");
    await stage.getByRole("button",{name:"+ 포지션 추가"}).click();
    await dialog.getByRole("button",{name:"직접 입력"}).click();
    await dialog.getByLabel("포지션 이름").fill("페달 옆 준비");
    await dialog.getByRole("button",{name:"포지션 저장"}).click();
    const second=stage.getByRole("region",{name:"페달 옆 준비"});
    assert.equal(await first.locator('.position-art svg').count(),1);
    assert.equal(await second.locator('.position-art svg').count(),1);
    assert.equal(await unassigned.locator('.position-art').count(),0);
    assert.equal(await first.locator('.position-index').textContent(),'1');
    assert.equal(await second.locator('.position-index').textContent(),'2');
    const grid=stage.locator('.position-grid');
    assert.equal(await grid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),width<=680?1:2);
    assert.equal(await frame.locator('.bottombar').evaluate(el=>getComputedStyle(el).position),'static');
    await second.getByRole("button",{name:"+ 동작 추가"}).click();
    await second.getByLabel("동작명",{exact:true}).fill("발목 순환");
    await unassigned.locator("summary").click();
    await unassigned.getByLabel("동작의 포지션").selectOption({label:"2. 페달 옆 준비"});
    assert.equal(await second.locator(".move").count(),2);
    await second.locator(".move").last().getByRole("button",{name:"동작 위로 이동"}).click();
    await second.getByRole("button",{name:"포지션 위로 이동"}).click();
    assert.deepEqual((await snapshot(frame)).state.moves.warm.map(m=>m.name),["롤백","발목 순환","체어 스트레치"]);
    await frame.getByRole("button",{name:"리포머",exact:true}).click();
    await stage.getByText(/기구 변경 전 포지션/).first().waitFor();
    await second.getByRole("button",{name:"페달 옆 준비 수정"}).click();
    assert.equal(await dialog.getByRole("button",{name:"바로 누운 자세"}).locator("svg").count(),1);
    assert.equal(await dialog.getByRole("button",{name:"네발기기"}).locator("svg").count(),1);
    await dialog.getByRole("button",{name:"바로 누운 자세"}).click();
    await dialog.screenshot({path:path.join(output,`positions-picker-${width}.png`)});
    await dialog.getByRole("button",{name:"포지션 저장"}).click();
    await stage.evaluate(el=>{el.querySelectorAll('.move[open]').forEach(row=>row.open=false);el.scrollIntoView({block:'start',behavior:'instant'});});
    await page.screenshot({path:path.join(output,`positions-editor-${width}.png`),animations:'disabled'});
    await flush(frame);
    await frame.locator('#saveStatus[data-state="saved"]').waitFor();
    const saved=(await snapshot(frame)).state;
    assert.equal(documents.get("sequenceNotes/"+id).moveCount,3);
    assert.deepEqual(JSON.parse(documents.get("sequenceNotes/"+id).payload).positions,saved.positions);
    frame=await reloadBlank(page,saved.id);
    await editSaved(frame,saved.id);
    assert.equal(await frame.locator('#preview').getByText("바로 누운 자세",{exact:true}).count(),1);
    assert.equal(await frame.locator('#preview').getByText("앉은 자세",{exact:true}).count(),1);
    const pagination = await frame.evaluate(()=>{
      const current=window.ARCHIVE_TEST.getState(),first=current.moves.warm[0];
      current.moves.warm=Array.from({length:14},(_,i)=>({...first,id:'position-test-'+i,name:'동작 '+i}));
      return window.ARCHIVE_TEST.buildPages(current).map(page=>({head:page.filter(x=>x.t==='text'&&x.text==='바로 누운 자세').length,cards:page.filter(x=>x.t==='text'&&/^동작 /.test(x.text)).length}));
    });
    assert.ok(pagination.length>1);
    assert.ok(pagination.every(p=>p.cards>0&&p.head===1),"position reappears on continuation pages");
    await frame.getByTestId("sequence-file-tools").click();
    const answer=await downloadJSON(page,frame.getByRole("button",{name:"응답 파일 저장 (.json)",exact:true}),`positions-${width}.json`);
    assert.deepEqual(answer.data.positions,saved.positions);
    assert.deepEqual(answer.data.moves,saved.moves);
    await frame.getByRole("tab",{name:"작성",exact:true}).click();
    const updated=frame.locator('.stage').first().getByRole("region",{name:"바로 누운 자세"});
    page.once('dialog', d=>d.accept());
    await updated.getByRole("button",{name:"바로 누운 자세 포지션 삭제"}).click();
    assert.equal(await frame.locator('.stage').first().getByRole("region",{name:"포지션 미지정"}).locator(".move").count(),2);
    assert.equal((await snapshot(frame)).state.moves.warm.length,3);
    assert.equal(await frame.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await confirm(context,async()=>{
      await frame.locator('#importFile').setInputFiles(answer.target);
      await frame.getByRole('status').filter({hasText:'1개 기록을 Firestore에 저장했어요.'}).waitFor();
    });
    const copied=rowsFor(uid).find(([key])=>key!=='sequenceNotes/'+id);
    assert.ok(copied,'import creates a separate note');
    assert.deepEqual(JSON.parse(copied[1].payload).positions,saved.positions);
    assert.deepEqual(JSON.parse(copied[1].payload).moves,saved.moves);
    await frame.locator(".stage").first().getByRole("button",{name:"+ 포지션 추가"}).click();
    await frame.getByRole("dialog").getByRole("button",{name:"앉은 자세"}).click();
    await frame.getByRole("dialog").getByRole("button",{name:"포지션 저장"}).click();
    const duplicateGroups=(await snapshot(frame)).state.positions.warm.filter(g=>g.label==='앉은 자세');
    assert.equal(duplicateGroups.length,2,"same preset may be repeated in different blocks");
    assert.notEqual(duplicateGroups[0].id,duplicateGroups[1].id);
    assert.deepEqual(errors,[]);
    return {width,legacyOrderPreserved:true, cancelSafe:true, moveAndGroupOrder:true, deviceReview:true, firestoreFixtureReload:true, previewAndJson:true, deletionConservesMoves:true};
  });
}
async function downloadJSON(page, button, filename) {
  const promise = page.waitForEvent("download");
  await button.click();
  const download = await promise;
  const target = path.join(output, filename);
  await download.saveAs(target);
  return { target, data: JSON.parse(await fs.readFile(target, "utf8")) };
}

async function confirm(context, action) {
  const handler = (dialog) => void dialog.accept();
  context.on("dialog", handler);
  try { return await action(); } finally { context.off("dialog", handler); }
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
  const theme = await frame.evaluate(() => ({
    wordmark: document.querySelector(".sequence-wordmark")?.textContent,
    canvas: getComputedStyle(document.body).backgroundColor,
    action: getComputedStyle(document.querySelector("#generate")).backgroundColor,
    dock: getComputedStyle(document.querySelector(".bottombar")).position,
    screenOnly: document.querySelector('link[href*="archive-editor.css"]')?.media,
  }));
  if (!liveBase) assert.deepEqual(theme, {
    wordmark: "ARCHIVE",
    canvas: "rgb(246, 242, 233)",
    action: "rgb(239, 75, 35)",
    dock: "static",
    screenOnly: "screen",
  }, "ARCHIVE authoring chrome is enabled while print is excluded");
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

async function layout(page, frame, filename) {
  await page.screenshot({ path: path.join(output, filename), fullPage: true });
  const outer = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth, height: document.querySelector("iframe").clientHeight }));
  const inner = await frame.evaluate(() => {
    const root = document.documentElement;
    const shown = (el) => {
      const box = el.getBoundingClientRect(), style = getComputedStyle(el);
      const control = el.tagName === "LABEL" && document.getElementById(el.htmlFor);
      const accessibleLabel = box.width === 1 && box.height === 1 && style.clipPath === "inset(50%)"
        && control?.labels && [...control.labels].includes(el) && control.getClientRects().length > 0;
      return el.getClientRects().length && style.visibility !== "hidden" && !accessibleLabel;
    };
    const textOverflow = [...document.querySelectorAll("button,label,h1,h2,h3,p")].filter(shown).filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.textContent.slice(0,80));
    const mediaOverflow = [...document.querySelectorAll("img,svg,canvas")].filter(shown).filter((el) => el.getBoundingClientRect().right > root.clientWidth + 1).length;
    const smallTargets = [...document.querySelectorAll("button,a.btn,summary")].filter(shown).filter((el) => el.getBoundingClientRect().height < 44).length;
    return { scroll: root.scrollWidth, width: root.clientWidth, textOverflow, mediaOverflow, smallTargets };
  });
  assert.ok(outer.scroll <= outer.width + 1, "CORE horizontal overflow");
  assert.ok(inner.scroll <= inner.width + 1, "studio horizontal overflow");
  assert.deepEqual(inner.textOverflow, [], "clipped text");
  assert.equal(inner.mediaOverflow, 0, "media overflow");
  assert.equal(inner.smallTargets, 0, "44px touch targets");
  assert.ok(outer.height > 300, "usable editor frame");
  return { outer, inner };
}

async function libraryCreatedDates(width) {
  const uid = `created-dates-${width}`;
  const boundary = Date.parse("2026-10-08T15:00:00.000Z");
  const cases = [
    { id: "timestamp-method", title: "날짜 검증 · 신규 노트", createdAt: { __fixtureToDate: true, iso: "2026-10-08T15:00:00.000Z" }, expected: "작성일 2026.10.09", classDate: "2026-10-07" },
    { id: "seconds-before-boundary", createdAt: { seconds: boundary / 1000 - 1, nanoseconds: 999999999 }, expected: "작성일 2026.10.08" },
    { id: "seconds-at-boundary", createdAt: { seconds: boundary / 1000, nanoseconds: 0 }, expected: "작성일 2026.10.09" },
    { id: "iso-boundary", createdAt: "2026-10-08T15:00:00.000Z", expected: "작성일 2026.10.09" },
    { id: "numeric-milliseconds", createdAt: boundary, expected: "작성일 2026.10.09" },
    { id: "numeric-zero", createdAt: 0, expected: "작성일 1970.01.01" },
    { id: "missing-created", expected: "작성일 확인 필요", classDate: "2026-10-07" },
    { id: "null-created", createdAt: null, expected: "작성일 확인 필요" },
    { id: "invalid-created", createdAt: "not-a-timestamp", expected: "작성일 확인 필요" },
    { id: "invalid-seconds", createdAt: { seconds: "invalid", nanoseconds: 0 }, expected: "작성일 확인 필요" },
    { id: "invalid-nanoseconds", createdAt: { seconds: boundary / 1000, nanoseconds: 1e9 }, expected: "작성일 확인 필요" },
    { id: "recovered_boundary", title: "날짜 검증 · 복구 노트", createdAt: { seconds: boundary / 1000, nanoseconds: 0 }, expected: "복구일 2026.10.09", classDate: "2026-09-30" },
    { id: "recovered_missing", expected: "복구일 확인 필요" },
  ];
  for (const item of cases) {
    const state = { ...note(item.id, item.title || item.id), date: item.classDate || "", createdAt: "2001-01-01T00:00:00Z" };
    documents.set(`sequenceNotes/${item.id}`, {
      ownerUid: uid, deleted: false, revision: 1, updatedAt: Date.parse("2030-01-01T00:00:00Z"),
      payload: JSON.stringify(state), title: state.title, teacher: state.teacher, equipment: state.equipment,
      date: state.date, goal: state.goal, moveCount: 1,
      ...(Object.hasOwn(item, "createdAt") ? { createdAt: item.createdAt } : {}),
    });
  }
  try {
    return await withContext(uid, width, async (context, errors) => {
      const { page, frame } = await openStudio(context);
      assert.equal(await frame.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), "UTC", "KST display must not depend on the browser timezone");
      await frame.getByRole("tab", { name: /시퀀스/ }).click();
      for (const item of cases) {
        const card = frame.getByTestId(`sequence-record-${item.id}`);
        await card.waitFor();
        const paragraphs = await card.evaluate((element) => [...element.querySelectorAll("p")].map((p) => p.textContent));
        assert.equal(paragraphs[1], item.expected, `${item.id}: creation metadata has its own labeled row`);
        assert.equal(paragraphs[0].includes("수업일"), !!item.classDate, `${item.id}: class date is optional`);
        if (item.classDate) assert.ok(paragraphs[0].includes(`수업일 ${item.classDate}`), "class date must stay distinct from creation date");
        assert.ok(!paragraphs.join(" ").includes("2030"), "updatedAt must never be presented as creation date");
        assert.ok(!paragraphs.join(" ").includes("2001"), "payload must not supply creation metadata");
      }
      const libraryLayout = await layout(page, frame, `created-dates-${width}.png`);
      await frame.getByLabel("저장된 시퀀스 검색").fill("날짜 검증");
      const datesScreenshot = path.join(output, `created-dates-kst-recovered-class-${width}.png`);
      const datesLayout = await layout(page, frame, path.basename(datesScreenshot));
      for (const id of ["timestamp-method", "recovered_boundary"]) {
        await frame.getByTestId(`sequence-record-${id}`).screenshot({ path: path.join(output, `created-date-card-${id}-${width}.png`) });
      }
      assert.deepEqual(errors, []);
      return { width, cases: cases.length, koreaTimezone: true, noUpdatedAtFallback: true, libraryLayout, datesLayout, datesScreenshot };
    });
  } finally {
    for (const item of cases) documents.delete(`sequenceNotes/${item.id}`);
  }
}

async function responsive(width) {
  const uid = `responsive-${width}`;
  return withContext(uid, width, async (context, errors) => {
    let { page, frame } = await openStudio(context);
    const chrome = await simplifiedChrome(frame);
    if (width <= 1040) await page.getByRole("button", { name: "메뉴", exact: true }).click();
    assert.equal(await page.getByRole("link", { name: "시퀀스 노트", exact: true }).getAttribute("aria-current"), "page");
    if (width <= 1040) await page.getByRole("button", { name: "메뉴", exact: true }).click();
    // Same-profile WebLock is expected; cross-device checks use separate contexts below.
    const sameContext = await context.newPage();
    try {
      await sameContext.goto(`${base}/sequence/`);
      await sameContext.frameLocator("iframe").getByRole("alert").filter({ hasText: "다른 창" }).waitFor();
    } finally { await sameContext.close(); }
    await frame.getByLabel("수업명", { exact: true }).fill(`시퀀스 검증 ${width}`);
    await frame.getByLabel("작성 강사", { exact: true }).fill("테스트 강사");
    await frame.getByLabel("수업 목표", { exact: true }).fill("흉추 움직임 확인");
    await frame.getByRole("button", { name: "+ 동작 추가", exact: true }).first().click();
    await frame.getByLabel("동작명", { exact: true }).fill("롤백");
    await frame.getByLabel("간단한 동작 설명", { exact: true }).fill("명치를 뒤로 보내기");
    await frame.getByLabel("핵심 큐 1", { exact: true }).fill("등힘으로 지지해요");
    await flush(frame);
    const saved = await snapshot(frame);
    assert.equal(documents.get(`sequenceNotes/${saved.state.id}`).title, saved.state.title);
    const writeLayout = await layout(page, frame, `write-${width}.png`);
    await frame.getByLabel("수업명", { exact: true }).focus();
    const focus = await frame.getByLabel("수업명", { exact: true }).evaluate((el) => ({ active: document.activeElement === el, outline: getComputedStyle(el).outlineStyle, shadow: getComputedStyle(el).boxShadow }));
    assert.ok(focus.active && (focus.outline !== "none" || focus.shadow !== "none"), "visible input focus");
    frame = await reloadBlank(page, saved.state.id);
    await editSaved(frame, saved.state.id);
    assert.deepEqual((await snapshot(frame)).state, saved.state, "explicit edit restores saved cloud content without localStorage");
    await frame.getByRole("tab", { name: "미리보기" }).click();
    await frame.getByRole("button", { name: "내 시퀀스에 저장", exact: true }).click();
    await frame.getByRole("tabpanel", { name: "미리보기", exact: true }).getByRole("button", { name: "PDF 만들기", exact: true }).click();
    const promise = page.waitForEvent("download");
    await frame.getByRole("link", { name: "PDF 저장", exact: true }).click();
    const pdfDownload = await promise;
    const pdfPath = path.join(output, `sequence-${width}.pdf`);
    await pdfDownload.saveAs(pdfPath);
    const pdf = await fs.readFile(pdfPath);
    assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.7");
    assert.ok(pdf.includes(Buffer.from("/ToUnicode")), "selectable Korean mapping");
    assert.ok(pdf.includes(Buffer.from("/FontFile2")), "embedded Korean font");
    // This writer emits Identity-H text; decode actual PDF text operators, not metadata.
    const text = [...pdf.toString("latin1").matchAll(/<([0-9A-F]+)> Tj/g)].map((match) => match[1].match(/.{4}/g).map((hex) => String.fromCharCode(parseInt(hex, 16))).join("")).join("\n");
    assert.ok(text.includes("롤백") && text.includes("시퀀스 검증"), "PDF text operators preserve Korean");
    assert.ok(pdf.includes(Buffer.from("/MediaBox [0 0 1200 900]")));
    await fs.writeFile(path.join(output, `sequence-${width}-text.txt`), text);
    const previewPanel = frame.getByRole("tabpanel", { name: "미리보기", exact: true });
    const finished = previewPanel.locator(".finished-sheet");
    await finished.getByRole("heading", { name: saved.state.title, exact: true }).waitFor();
    assert.equal(await finished.locator(".finished-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),await frame.evaluate(()=>innerWidth<=760?1:3),"responsive completed layout");
    const jump=finished.getByRole("link",{name:"02 메인"});
    await jump.press("Enter");
    assert.equal(await frame.evaluate(()=>document.activeElement.id),"finished-main");
    const move=finished.locator(".finished-move").filter({hasText:"롤백"});
    await move.locator("summary").press("Enter");
    assert.equal(await move.evaluate(el=>el.open),true);
    assert.equal(await move.getByText("명치를 뒤로 보내기").isVisible(),true);
    const proof=previewPanel.getByText("4:3 출력 미리보기",{exact:true});
    await proof.click();
    await previewPanel.locator("#preview svg").first().waitFor({state:"visible"});
    await proof.click();

    assert.equal(await frame.getByRole("button", { name: "예시 불러오기", exact: true }).isVisible(), false, "Preview hides the footer example");
    const fileTools = summaryControl(frame, "파일·인쇄");
    assert.equal(await fileTools.evaluate((node) => node.parentElement.open), false);
    assert.equal(await previewPanel.getByRole("button", { name: "인쇄", exact: true }).isVisible(), false);
    await visibleFocus(fileTools);
    await expandTools(frame, "파일·인쇄");
    const answer = await downloadJSON(page, previewPanel.getByRole("button", { name: "응답 파일 저장 (.json)", exact: true }), `answer-${width}.json`);
    assert.deepEqual(answer.data, saved.state, "Preview JSON preserves the complete answer");
    await frame.evaluate(() => { window.__qaPrintCalls = 0; window.print = () => { window.__qaPrintCalls++; }; });
    await previewPanel.getByRole("button", { name: "인쇄", exact: true }).click();
    assert.equal(await frame.evaluate(() => window.__qaPrintCalls), 1, "Print action reaches browser print");
    const previewLayout = await layout(page, frame, `preview-${width}.png`);
    await fileTools.click();
    assert.equal(await previewPanel.getByRole("button", { name: "인쇄", exact: true }).isVisible(), false);
    const pagination = await frame.evaluate(() => {
      const state = window.ARCHIVE_TEST.sample();
      state.memo = "A\n".repeat(110);
      for (const stage of Object.keys(state.moves)) state.moves[stage] = Array.from({ length: 30 }, (_, index) => ({ ...state.moves.warm[0], id: `${stage}_${index}`, name: "긴 동작 이름 ".repeat(6), description: "동작 설명 ".repeat(20), purpose: "흉추 회전 ".repeat(10) }));
      const pages = window.ARCHIVE_TEST.buildPages(state);
      return { pages: pages.length, clipped: pages.flat().filter((op) => op.x < 0 || op.y < 0 || op.x > 1200 || op.y > 900 || (op.t === "rect" && (op.x + op.w > 1201 || op.y + op.h > 901))).length };
    });
    assert.ok(pagination.pages > 1);
    assert.equal(pagination.clipped, 0, "long content must paginate within PDF bounds");
    await frame.getByRole("tab", { name: /시퀀스/ }).click();
    await frame.getByLabel("저장된 시퀀스 검색").fill(saved.state.title);
    await frame.getByRole("heading", { name: saved.state.title, exact: true }).waitFor();
    assert.equal(await frame.getByRole("contentinfo").isVisible(), false, "Library hides footer");
    const libraryTools = summaryControl(frame, "불러오기·백업");
    assert.equal(await libraryTools.evaluate((node) => node.parentElement.open), false);
    for (const name of ["최근 기록 백업", "응답 불러오기", "이전 브라우저 기록 가져오기"]) {
      assert.equal(await frame.getByRole("button", { name, exact: true }).isVisible(), false, "Maintenance closed initially");
    }
    await visibleFocus(libraryTools);
    await expandTools(frame, "불러오기·백업");
    const backup = await downloadJSON(page, frame.getByRole("button", { name: "최근 기록 백업", exact: true }), `backup-${width}.json`);
    assert.equal(backup.data.records.length, 1);
    assert.deepEqual(backup.data.records[0], saved.state);
    const chooserPromise = page.waitForEvent("filechooser");
    await frame.getByRole("button", { name: "응답 불러오기", exact: true }).click();
    const chooser = await chooserPromise;
    await confirm(context, async () => {
      await chooser.setFiles(backup.target);
      await frame.getByRole("status").filter({ hasText: "1개 기록을 Firestore에 저장했어요." }).waitFor();
    });
    assert.equal(rowsFor(uid).length, 2, "import must create copies");
    assert.ok(rowsFor(uid).some(([key]) => key !== `sequenceNotes/${saved.state.id}`));
    const libraryLayout = await layout(page, frame, `library-${width}.png`);
    assert.deepEqual(await frame.evaluate(({ KEY, LIBKEY }) => [localStorage.getItem(KEY), localStorage.getItem(LIBKEY)], { KEY, LIBKEY }), [null, null]);
    assert.deepEqual(errors, []);
    return { width, chrome, writeLayout, previewLayout, libraryLayout, pdfBytes: pdf.length, selectableKorean: true, pagination, focus };
  });
}

async function sharingAndConflicts() {
  const uid = "shared-operator";
  return withContext(uid, 1440, async (contextA, errorsA) => {
    const a = await openStudio(contextA);
    await a.frame.evaluate(() => { const state = window.ARCHIVE_TEST.sample(); state.title = "공유 원본"; window.ARCHIVE_TEST.setState(state); });
    await flush(a.frame);
    const original = await snapshot(a.frame);
    return withContext(uid, 390, async (contextB, errorsB) => {
      assert.notEqual(contextA, contextB);
      const b = await openStudio(contextB);
      const fresh = await snapshot(b.frame);
      assert.equal(fresh.state.title, "");
      assert.equal(fresh.revision, 0);
      assert.notEqual(fresh.state.id, original.state.id);
      await editSaved(b.frame, original.state.id);
      await b.frame.getByRole("tab", { name: "작성", exact: true }).click();
      assert.deepEqual((await snapshot(b.frame)).state, original.state);
      await a.frame.getByLabel("수업 목표", { exact: true }).fill("다른 기기 서버 변경");
      await flush(a.frame);
      await b.frame.waitForFunction(() => window.ARCHIVE_TEST.getState().goal === "다른 기기 서버 변경");
      // B keeps unsaved local text while A commits the next revision.
      await b.frame.getByLabel("수업명", { exact: true }).fill("보존할 로컬 수정");
      await a.frame.getByLabel("수업명", { exact: true }).fill("최신 원본");
      await flush(a.frame);
      await b.frame.getByRole("alert").filter({ has: b.frame.getByRole("button", { name: "사본으로 저장", exact: true }) }).waitFor();
      assert.equal((await snapshot(b.frame)).state.title, "보존할 로컬 수정");
      assert.equal(await b.frame.evaluate(() => window.ARCHIVE_TEST.flush()), false);
      assert.equal(documents.get(`sequenceNotes/${original.state.id}`).title, "최신 원본");
      await b.frame.getByRole("button", { name: "사본으로 저장", exact: true }).click();
      await b.frame.waitForFunction((id) => window.ARCHIVE_TEST.getState().id !== id && !window.ARCHIVE_TEST.dirty() && window.ARCHIVE_TEST.getRevision() === 1, original.state.id);
      const copied = await snapshot(b.frame);
      assert.equal(documents.get(`sequenceNotes/${copied.state.id}`).title, "보존할 로컬 수정");
      assert.equal(documents.get(`sequenceNotes/${original.state.id}`).title, "최신 원본");
      // A separate transaction-conflict path, even if no snapshot arrived first.
      await a.frame.getByLabel("수업 목표", { exact: true }).fill("버릴 로컬 목표");
      const other = createSequenceStore(runtimeFor(uid), { uid });
      const latest = await other.get(original.state.id);
      await other.save({ ...latest.state, goal: "최신 기록 복구 목표" }, latest.revision);
      assert.equal(await a.frame.evaluate(() => window.ARCHIVE_TEST.flush()), false);
      await confirm(contextA, async () => {
        await a.frame.getByRole("button", { name: "최신 기록 열기", exact: true }).click();
        await a.frame.waitForFunction(() => window.ARCHIVE_TEST.getState().goal === "최신 기록 복구 목표" && !window.ARCHIVE_TEST.dirty());
      });
      await a.frame.getByLabel("수업명", { exact: true }).fill("삭제 후 보존할 로컬 수정");
      const toDelete = await other.get(original.state.id);
      await other.remove(original.state.id, toDelete.revision);
      await a.frame.getByRole("status").filter({ hasText: "다른 기기에서 삭제된 노트" }).waitFor();
      assert.equal((await snapshot(a.frame)).state.title, "삭제 후 보존할 로컬 수정");
      assert.equal(await a.frame.evaluate(() => window.ARCHIVE_TEST.flush()), false);
      await a.frame.getByRole("button", { name: "사본으로 저장", exact: true }).click();
      await a.frame.waitForFunction((id) => window.ARCHIVE_TEST.getState().id !== id && !window.ARCHIVE_TEST.dirty(), original.state.id);
      assert.equal(documents.get(`sequenceNotes/${original.state.id}`).deleted, true);
      assert.deepEqual(errorsA, []); assert.deepEqual(errorsB, []);
      return { distinctContexts: true, sharedUid: true, snapshotBroadcast: true, keptLocalChanges: true, copyRecovery: true, latestRecovery: true, remoteDeleteRecovery: true };
    });
  });
}

async function saveIsolation(width) {
  const uid = `save-isolation-${width}`;
  return withContext(uid, width, async (context, errors) => {
    let { page, frame } = await openStudio(context);
    const newButton = () => frame.getByRole("button", { name: "새 시퀀스", exact: true });
    assert.equal(await newButton().isVisible(), true, "New must be available on mobile and desktop");
    await page.screenshot({ path: path.join(output, `blank-author-${width}.png`), fullPage: true });
    await frame.getByLabel("수업명", { exact: true }).fill("회귀 A 원본");
    await frame.getByLabel("작성 강사", { exact: true }).fill("QA 기존 작성 강사 A");
    await frame.getByLabel("수업 목표", { exact: true }).fill("A의 고유한 목표");
    await frame.getByRole("button", { name: "+ 동작 추가", exact: true }).first().click();
    await frame.getByLabel("동작명", { exact: true }).fill("A 원본 동작");
    await flush(frame);
    const a = await snapshot(frame);
    const rawA = clone(documents.get(`sequenceNotes/${a.state.id}`));
    assert.equal(rawA.teacher, "QA 기존 작성 강사 A");

    frame = await reloadBlank(page, a.state.id);
    await frame.getByLabel("수업명", { exact: true }).fill("회귀 B 재접속 후 새 기록");
    await frame.getByLabel("작성 강사", { exact: true }).fill("QA 기존 작성 강사 B");
    await frame.getByLabel("수업 목표", { exact: true }).fill("B의 고유한 목표");
    await flush(frame);
    const b = await snapshot(frame);
    const rawB = clone(documents.get(`sequenceNotes/${b.state.id}`));
    assert.equal(rawB.teacher, "QA 기존 작성 강사 B");
    assert.notEqual(b.state.id, a.state.id);
    assert.equal(rowsFor(uid).length, 2);
    assert.deepEqual(documents.get(`sequenceNotes/${a.state.id}`), rawA);
    assert.deepEqual(JSON.parse(rawB.payload), b.state);

    await editSaved(frame, a.state.id);
    assert.equal(await frame.getByLabel("작성 강사", { exact: true }).inputValue(), a.state.teacher, "Opening existing notes preserves their author");
    await newButton().click();
    await frame.waitForFunction((id) => window.ARCHIVE_TEST.getState().id !== id && window.ARCHIVE_TEST.getRevision() === 0, a.state.id);
    assert.equal((await snapshot(frame)).state.title, "");
    assert.equal((await snapshot(frame)).dirty, false);
    await blankAuthor(frame);
    await page.screenshot({ path: path.join(output, `new-blank-author-${width}.png`), fullPage: true });
    assert.ok(!(await frame.getByRole("tabpanel", { name: "미리보기", includeHidden: true }).textContent()).includes("회귀 A 원본"), "New must clear the previous preview");
    await frame.getByLabel("수업명", { exact: true }).fill("회귀 C 새 버튼 기록");
    await flush(frame);
    const c = await snapshot(frame);
    const rawC = clone(documents.get(`sequenceNotes/${c.state.id}`));
    assert.notEqual(c.state.id, a.state.id);
    assert.notEqual(c.state.id, b.state.id);
    assert.equal(rowsFor(uid).length, 3);
    assert.deepEqual(documents.get(`sequenceNotes/${a.state.id}`), rawA);

    await frame.getByRole("tab", { name: /시퀀스/ }).click();
    await frame.getByTestId(`sequence-record-${a.state.id}`).getByRole("button", { name: "사본 만들기", exact: true }).click();
    await frame.waitForFunction((id) => window.ARCHIVE_TEST.getState().id !== id && !window.ARCHIVE_TEST.dirty() && window.ARCHIVE_TEST.getRevision() === 1, c.state.id);
    const copied = await snapshot(frame);
    assert.notEqual(copied.state.id, a.state.id);
    assert.deepEqual(copied.state, { ...a.state, id: copied.state.id });
    assert.equal(await frame.getByLabel("작성 강사", { exact: true }).inputValue(), a.state.teacher, "Copy preserves the original author");
    assert.equal(rowsFor(uid).length, 4);
    await frame.getByLabel("수업 목표", { exact: true }).fill("사본에서만 바뀐 목표");
    await flush(frame);
    assert.deepEqual(documents.get(`sequenceNotes/${a.state.id}`), rawA, "copy and later edits must leave the original payload and revision intact");
    await newButton().scrollIntoViewIfNeeded();
    const copyLayout = await layout(page, frame, `save-isolation-${width}.png`);

    let started, release;
    const gateStarted = new Promise((resolve) => { started = resolve; });
    const released = new Promise((resolve) => { release = resolve; });
    saveGates.set(uid, { started, released });
    await frame.getByLabel("수업 전 확인·수정 메모", { exact: true }).fill("진행 중인 저장 보존");
    const pendingSave = frame.evaluate(() => window.ARCHIVE_TEST.flush());
    try {
      await Promise.race([gateStarted, pendingSave.then(() => { throw Error("Save finished without reaching the controlled gate"); })]);
      await newButton().click();
      assert.equal(await newButton().isDisabled(), true);
      assert.equal(await frame.getByRole("button", { name: "체어 예시 불러오기", exact: true, includeHidden: true }).isDisabled(), true);
      assert.equal((await snapshot(frame)).state.id, copied.state.id, "New must wait for the pending save");
    } finally { saveGates.delete(uid); release(); await pendingSave; }
    await frame.waitForFunction((id) => window.ARCHIVE_TEST.getState().id !== id && window.ARCHIVE_TEST.getRevision() === 0, copied.state.id);
    assert.equal((await snapshot(frame)).state.title, "");
    await blankAuthor(frame);
    assert.equal(JSON.parse(documents.get(`sequenceNotes/${copied.state.id}`).payload).memo, "진행 중인 저장 보존");
    assert.equal([...subscriptions.values()].some((sub) => sub.uid === uid && sub.ref.kind === "doc"), false, "New must detach the previous note watcher");

    pausedLists.add(uid);
    let backup;
    try {
      await frame.getByLabel("수업명", { exact: true }).fill("회귀 D 백업 직전 기록");
      const d = await snapshot(frame);
      await frame.getByRole("tab", { name: /시퀀스/ }).click();
      assert.equal(await frame.getByTestId(`sequence-record-${d.state.id}`).count(), 0, "fixture holds the library subscription stale");
      await expandTools(frame, "불러오기·백업");
      backup = await downloadJSON(page, frame.getByRole("button", { name: "최근 기록 백업", exact: true }), `fresh-backup-${width}.json`);
      assert.equal(backup.data.records.length, 5);
      assert.deepEqual(backup.data.records.find((record) => record.id === d.state.id), d.state, "backup must fetch a fresh server list after flushing");
    } finally { pausedLists.delete(uid); broadcast(); }
    await expandTools(frame, "시퀀스 도구");
    await frame.getByRole("button", { name: "체어 예시 불러오기", exact: true }).click();
    assert.equal(await summaryControl(frame, "시퀀스 도구").evaluate((node) => node === document.activeElement), true, "Sample command returns focus to visible tools");
    await flush(frame);
    const sample = await snapshot(frame);
    assert.notEqual(sample.state.id, a.state.id);
    assert.equal(sample.state.title, "체어 · 흉추 가동성");
    assert.equal(sample.state.teacher, "정유리", "Sample retains its explicit original author");
    assert.equal(await frame.getByLabel("작성 강사", { exact: true }).inputValue(), "정유리");
    assert.equal(documents.get(`sequenceNotes/${sample.state.id}`).teacher, "정유리");
    assert.deepEqual(documents.get(`sequenceNotes/${a.state.id}`), rawA);
    assert.deepEqual(documents.get(`sequenceNotes/${b.state.id}`), rawB);
    assert.deepEqual(documents.get(`sequenceNotes/${c.state.id}`), rawC);
    assert.deepEqual(errors, []);
    return { width, reloadBlank: true, blankAuthorAndPlaceholder: true, existingAuthorsPreserved: true, sampleAuthorPreserved: true, distinctIds: true, originalPayloadsIntact: true, actualNewButton: true, explicitCopy: true, pendingSaveSwitchGuard: true, watcherReset: true, freshBackup: true, sampleReset: true, copyLayout };
  });
}

async function imagesAndFailures() {
  const uid = "image-operator";
  return withContext(uid, 390, async (context, errors) => {
    const { page, frame } = await openStudio(context);
    await frame.getByLabel("수업명", { exact: true }).fill("이미지 검증");
    await frame.getByRole("button", { name: "+ 동작 추가", exact: true }).first().click();
    await frame.getByLabel("동작명", { exact: true }).fill("스완");
    // Deterministic noisy PNG forces real compression rather than a blank canvas shortcut.
    const png = await frame.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 1800; canvas.height = 1200;
      const ctx = canvas.getContext("2d"); const pixels = ctx.createImageData(canvas.width, canvas.height);
      let seed = 12345;
      for (let index = 0; index < pixels.data.length; index += 4) {
        for (let channel = 0; channel < 3; channel++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; pixels.data[index + channel] = seed >>> 24; }
        pixels.data[index + 3] = 255;
      }
      ctx.putImageData(pixels, 0, 0); return canvas.toDataURL("image/png").split(",")[1];
    });
    const imagePath = path.join(output, "noisy-image.png");
    await fs.writeFile(imagePath, Buffer.from(png, "base64"));
    const chooserPromise = page.waitForEvent("filechooser");
    await frame.getByRole("button", { name: "스케치·사진 첨부", exact: true }).click();
    await (await chooserPromise).setFiles(imagePath);
    await frame.waitForFunction(() => window.ARCHIVE_TEST.getState().moves.warm[0]?.image.startsWith("data:image/jpeg;base64,"));
    const image = await frame.evaluate(async () => {
      const data = window.ARCHIVE_TEST.getState().moves.warm[0].image;
      const img = new Image(); img.src = data; await img.decode();
      return { bytes: atob(data.split(",")[1]).length, width: img.width, height: img.height, jpeg: data.startsWith("data:image/jpeg;base64,") };
    });
    assert.ok(image.jpeg && image.bytes <= 65536 && Math.max(image.width, image.height) <= 640);
    await flush(frame);
    const saved = await snapshot(frame);
    const raw = clone(documents.get(`sequenceNotes/${saved.state.id}`));
    assert.ok(!raw.payload.includes("data:image"), "note JSON must reference assets, not embed images");
    const assets = [...documents].filter(([, data]) => data.noteId === saved.state.id);
    assert.equal(assets.length, 1);
    assert.equal(Buffer.from(assets[0][1].dataUrl.split(",")[1], "base64").length, image.bytes);
    const loaded = await page.evaluate(async (id) => window.archiveSequenceStore.get(id), saved.state.id);
    assert.equal(loaded.state.moves.warm[0].image, saved.state.moves.warm[0].image);
    failures.set(uid, true);
    await frame.getByLabel("수업명", { exact: true }).fill("저장되면 안 되는 변경");
    assert.equal(await frame.evaluate(() => window.ARCHIVE_TEST.flush()), false);
    assert.deepEqual(documents.get(`sequenceNotes/${saved.state.id}`), raw);
    assert.equal((await snapshot(frame)).dirty, true);
    assert.equal((await snapshot(frame)).revision, saved.revision);
    const status = await frame.getByRole("status", { includeHidden: true }).allTextContents();
    assert.ok(status.some((text) => text.includes("저장 실패")), JSON.stringify({ status }));
    assert.ok(status.every((text) => !text.includes("저장 완료") && !text.includes("Firestore에 저장했어요")), "failed save must not claim success");
    await frame.getByRole("tab", { name: "미리보기" }).click();
    await frame.getByRole("button", { name: "내 시퀀스에 저장", exact: true }).click();
    assert.ok(!(await frame.getByRole("status", { includeHidden: true }).allTextContents()).some((text) => text === "Firestore에 저장했어요."));
    await expandTools(frame, "파일·인쇄");
    const exported = await downloadJSON(page, frame.getByRole("button", { name: "응답 파일 저장 (.json)", exact: true }), "unsaved-response.json");
    assert.equal(exported.data.title, "저장되면 안 되는 변경");
    assert.ok(exported.data.moves.warm[0].image.startsWith("data:image/jpeg;base64,"), "portable response export includes resolved attachment");
    failures.delete(uid);
    await frame.getByRole("button", { name: "저장 재시도", exact: true }).click();
    await frame.waitForFunction(() => !window.ARCHIVE_TEST.dirty());
    await frame.getByRole("tab", { name: /시퀀스/ }).click();
    await confirm(context, async () => {
      await frame.getByRole("button", { name: "삭제", exact: true }).click();
      await frame.getByRole("status").filter({ hasText: "삭제했어요." }).waitFor();
    });
    assert.equal(documents.get(`sequenceNotes/${saved.state.id}`).deleted, true);
    assert.ok(![...documents.values()].some((data) => data.noteId === saved.state.id), "note delete cleans up images");
    assert.equal(rowsFor(uid).length, 0);
    assert.deepEqual(errors, []);
    return { image, imageReferencesOnly: true, failedSavePreservedDirty: true, noFalseSuccess: true, retry: true, deleteCleanup: true };
  });
}

async function migration() {
  const uid = "migration-operator";
  const legacyNote = note("legacy-note", "이전 브라우저 원본");
  const legacyDraft = note("legacy-draft", "이전 임시 기록");
  const legacy = { [KEY]: JSON.stringify(legacyDraft), [LIBKEY]: JSON.stringify([legacyNote]) };
  return withContext(uid, 768, async (context, errors) => {
    const { page, frame } = await openStudio(context);
    assert.equal(rowsFor(uid).length, 0, "no implicit migration on initial load");
    assert.notEqual((await snapshot(frame)).state.id, legacyDraft.id);
    await frame.getByRole("tab", { name: /시퀀스/ }).click();
    await expandTools(frame, "불러오기·백업");
    for (const count of [2, 0]) {
      await confirm(context, async () => {
        await frame.getByRole("button", { name: "이전 브라우저 기록 가져오기", exact: true }).click();
        await frame.getByRole("status").filter({ hasText: `${count}개 기록을 Firestore에 저장했어요.` }).waitFor();
      });
      assert.equal(rowsFor(uid).length, 2, "explicit migration must be idempotent");
      assert.deepEqual(await frame.evaluate(({ KEY, LIBKEY }) => ({ [KEY]: localStorage.getItem(KEY), [LIBKEY]: localStorage.getItem(LIBKEY) }), { KEY, LIBKEY }), legacy);
    }
    assert.ok(rowsFor(uid).every(([key]) => key.startsWith("sequenceNotes/legacy_")));
    await reloadBlank(page, (await snapshot(frame)).state.id);
    assert.equal(rowsFor(uid).length, 2);
    assert.deepEqual(errors, []);
    return { explicitOnly: true, idempotent: true, originalLocalStorageUntouched: true };
  }, legacy);
}

const sourceSnapshot = (uid) => clone([...documents].filter(([, data]) => data.ownerUid === uid));

async function pauseAutosave(page) {
  const time = new Date("2026-10-08T00:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 1000));
}

function pdfText(pdf) {
  return [...pdf.toString("latin1").matchAll(/<([0-9A-F]+)> Tj/g)]
    .map((match) => match[1].match(/.{4}/g).map((hex) => String.fromCharCode(parseInt(hex, 16))).join("")).join("\n");
}

async function libraryPDF(width) {
  const uid = `library-pdf-${width}`;
  const store = createSequenceStore(runtimeFor(uid), { uid });
  const saved = note(`library-pdf-note-${width}`, `저장본 시퀀스 ${width}`);
  saved.date = "2026-10-08";
  await store.save(saved, 0);
  await store.save(note(`library-pdf-other-${width}`, "손대지 않을 다른 원본"), 0);
  return withContext(uid, width, async (context, errors) => {
    const { page, frame } = await openStudio(context);
    await frame.evaluate(() => window.ARCHIVE_TEST.ready());
    // Resolve a real compressed asset through the canonical adapter, not the editor.
    const compressed = await page.evaluate(async () => {
      const canvas = document.createElement("canvas"); canvas.width = 1000; canvas.height = 800;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#e23b35"; ctx.fillRect(0, 0, 1000, 800);
      ctx.fillStyle = "#246c49"; ctx.fillRect(100, 100, 600, 400);
      return window.archiveSequenceStore.compressImage(canvas.toDataURL("image/png"));
    });
    assert.ok(compressed.startsWith("data:image/jpeg;base64,"));
    assert.ok(Buffer.from(compressed.split(",")[1], "base64").length <= 65536);
    await frame.getByRole("tab", { name: /시퀀스/ }).click();
    const record = frame.getByTestId(`sequence-record-${saved.id}`);
    await record.getByRole("heading", { name: saved.title, exact: true }).waitFor();
    // Keep the card's metadata stale to prove the PDF uses a fresh canonical get.
    pausedLists.add(uid);
    const canonical = { ...saved, title: `최신 저장본 시퀀스 ${width}` };
    canonical.moves.warm[0].image = compressed;
    try {
      await store.save(canonical, 1);
      assert.equal(await record.getByRole("heading", { name: saved.title, exact: true }).count(), 1);
      await pauseAutosave(page);
      await frame.getByRole("tab", { name: "작성", exact: true }).click();
      await frame.getByLabel("수업명", { exact: true }).fill(`관련 없는 미저장 초안 ${width}`);
      await frame.getByLabel("수업 목표", { exact: true }).fill("다운로드가 바꾸면 안 되는 초안 목표");
      const editorBefore = await snapshot(frame);
      assert.equal(editorBefore.dirty, true);
      assert.equal(editorBefore.revision, 0);
      assert.notEqual(editorBefore.state.id, saved.id);
      const originals = sourceSnapshot(uid);
      await frame.getByRole("tab", { name: /시퀀스/ }).click();
      const pdfButton = record.getByRole("button", { name: "PDF 저장", exact: true });
      assert.equal(await record.getByRole("button", { name: "응답 저장", exact: true }).count(), 0);
      await frame.evaluate(() => {
        const create = URL.createObjectURL.bind(URL);
        window.__sequencePDFBlobs = [];
        URL.createObjectURL = (blob) => {
          window.__sequencePDFBlobs.push({ type: blob.type, size: blob.size });
          return create(blob);
        };
      });
      let started, release;
      const reached = new Promise((resolve) => { started = resolve; });
      const released = new Promise((resolve) => { release = resolve; });
      const gate = { path: `sequenceNotes/${saved.id}`, started, released, reads: 0 };
      readGates.set(uid, gate);
      const downloads = [];
      const onDownload = (download) => downloads.push(download);
      page.on("download", onDownload);
      const nextDownload = page.waitForEvent("download");
      // Context cleanup may cancel this event wait after an earlier assertion fails.
      void nextDownload.catch(() => {});
      try {
        await pdfButton.dblclick();
        await reached;
        assert.equal(gate.reads, 1, "double click must initiate one canonical read only");
        assert.equal(await record.getByRole("button", { name: "PDF 만드는 중…", exact: true }).isDisabled(), true, "pending export disables its action");
        // Rerender creates a new button: the per-ID guard must still suppress it.
        await frame.getByLabel("저장된 시퀀스 검색").fill("저장본");
        await record.getByRole("button", { name: "PDF 저장", exact: true }).evaluate((button) => { button.click(); button.click(); });
        assert.equal(gate.reads, 1, "rerender must not bypass the per-record in-flight guard");
      } finally { readGates.delete(uid); release(); }
      try {
        const download = await nextDownload;
        await record.getByRole("button", { name: "PDF 저장", exact: true }).waitFor({ state: "visible" });
        await frame.waitForFunction(() => window.__sequencePDFBlobs.length === 1);
        assert.equal(download.suggestedFilename(), `ARCHIVE_${canonical.title}_${saved.date}.pdf`);
        const pdfPath = path.join(output, `library-sequence-${width}.pdf`);
        await download.saveAs(pdfPath);
        const pdf = await fs.readFile(pdfPath);
        assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.7");
        const blobs = await frame.evaluate(() => window.__sequencePDFBlobs);
        assert.deepEqual(blobs, [{ type: "application/pdf", size: pdf.length }]);
        const text = pdfText(pdf);
        assert.ok(text.includes(canonical.title) && text.includes("롤백") && text.includes("명치를 뒤로"), "saved Korean title/movement/content must be selectable");
        assert.ok(!text.includes(editorBefore.state.title), "PDF must not use the active draft");
        const titleHex = [...canonical.title].map((char) => char.charCodeAt(0).toString(16).padStart(4, "0")).join("").toUpperCase();
        assert.ok(pdf.includes(Buffer.from(`/Title <FEFF${titleHex}>`)), "PDF metadata title must use the saved record");
        assert.ok(pdf.includes(Buffer.from("/Subtype /Image")) && pdf.includes(Buffer.from("/DCTDecode")));
        assert.ok(pdf.includes(Buffer.from(compressed.split(",")[1], "base64")), "PDF embeds the canonical compressed image bytes");
        assert.ok(pdf.includes(Buffer.from("0.9373 0.2941 0.1373 rg")), "Existing saved note exports use the Archive orange rule");
        await fs.writeFile(path.join(output, `library-sequence-${width}-text.txt`), text);
        assert.equal(downloads.length, 1, "double click must download exactly one PDF");
        assert.deepEqual(await snapshot(frame), editorBefore, "PDF must preserve editor ID/title/revision/dirty and all input");
        assert.deepEqual(sourceSnapshot(uid), originals, "PDF must not save, mutate, copy, or delete source records/assets");
        const libraryLayout = await layout(page, frame, `library-pdf-${width}.png`);
        assert.deepEqual(errors, []);
        return { width, pdfPath, screenshot: path.join(output, `library-pdf-${width}.png`), filename: download.suggestedFilename(), mime: blobs[0].type, pdfBytes: pdf.length, canonicalFreshRead: true, koreanTextAndTitle: true, compressedImage: true, editorUntouched: true, allSourcesUntouched: true, doubleClickDownloads: downloads.length, libraryLayout };
      } finally { page.off("download", onDownload); }
    } finally { pausedLists.delete(uid); broadcast(); }
  });
}

async function unavailableLibraryPDF() {
  const uid = "library-pdf-unavailable";
  const store = createSequenceStore(runtimeFor(uid), { uid });
  for (const kind of ["missing", "deleted"]) await store.save(note(`pdf-${kind}`, `없는 원본 ${kind}`), 0);
  return withContext(uid, 390, async (context, errors) => {
    const { page, frame } = await openStudio(context);
    await frame.getByRole("tab", { name: /시퀀스/ }).click();
    await frame.getByTestId("sequence-record-pdf-deleted").waitFor();
    const editorBefore = await snapshot(frame);
    const downloads = [];
    page.on("download", (download) => downloads.push(download));
    pausedLists.add(uid);
    try {
      documents.delete("sequenceNotes/pdf-missing");
      await store.remove("pdf-deleted", 1);
      const originals = sourceSnapshot(uid);
      for (const kind of ["missing", "deleted"]) {
        const button = frame.getByTestId(`sequence-record-pdf-${kind}`).getByRole("button", { name: "PDF 저장", exact: true });
        await button.click();
        const message = kind === "missing" ? "노트를 찾지 못했습니다." : "다른 기기에서 변경됐습니다.";
        await frame.getByRole("status").filter({ hasText: message }).waitFor();
        await frame.waitForFunction(() => [...document.querySelectorAll('[data-act="export"]')].every((button) => !button.disabled));
        assert.equal(downloads.length, 0, `${kind} canonical source must not download`);
        assert.deepEqual(await snapshot(frame), editorBefore, "export error must not put the editor in save/conflict state");
        assert.deepEqual(sourceSnapshot(uid), originals);
        // Clear the toast through the controlled clock so the next assertion cannot reuse it.
        if (kind === "missing") {
          await pauseAutosave(page);
          await page.clock.fastForward(10000);
        }
      }
      await layout(page, frame, "library-pdf-unavailable.png");
      assert.deepEqual(errors, []);
      return { missingAndDeletedNoDownload: true, editorAndSourcesUntouched: true };
    } finally { pausedLists.delete(uid); broadcast(); }
  });
}

async function deletionNoAutoRestore() {
  const uid = "delete-no-auto-restore";
  const saved = note("delete-no-auto-restore-note", "삭제 회귀 합성 원본");
  const legacy = { [KEY]: JSON.stringify(saved), [LIBKEY]: JSON.stringify([saved]) };
  const store = createSequenceStore(runtimeFor(uid), { uid });
  await store.save(saved, 0);
  const backupPath = path.join(output, "deleted-record-explicit-backup.json");
  await fs.writeFile(backupPath, JSON.stringify({ schema: "archive.library.v1", records: [saved] }));
  return withContext(uid, 390, async (contextA, errorsA) => {
    const a = await openStudio(contextA);
    await editSaved(a.frame, saved.id);
    return withContext(uid, 768, async (contextB, errorsB) => {
      const b = await openStudio(contextB);
      await editSaved(b.frame, saved.id);
      await pauseAutosave(b.page);
      pausedContexts.add(contextB);
      try {
        await b.frame.getByRole("tab", { name: "작성", exact: true }).click();
        await b.frame.getByLabel("수업명", { exact: true }).fill("오래된 기기의 미저장 수정");
        assert.equal((await snapshot(b.frame)).dirty, true);
        await a.frame.getByRole("tab", { name: /시퀀스/ }).click();
        await confirm(contextA, async () => {
          await a.frame.getByTestId(`sequence-record-${saved.id}`).getByRole("button", { name: "삭제", exact: true }).click();
          await a.frame.getByRole("status").filter({ hasText: "삭제했어요." }).waitFor();
        });
        const tombstone = clone(documents.get(`sequenceNotes/${saved.id}`));
        assert.equal(tombstone.deleted, true);
        assert.equal(tombstone.payload, "{}");
        const deletedEditor = await snapshot(a.frame);
        assert.notEqual(deletedEditor.state.id, saved.id, "deleting the active record resets the editor identity");
        assert.equal(deletedEditor.state.title, "");
        assert.equal(deletedEditor.revision, 0);
        assert.equal(deletedEditor.dirty, false);
        assert.equal(await b.frame.getByRole("button", { name: "사본으로 저장", exact: true }).isVisible(), false, "second context has not received deletion snapshots");
        await b.page.clock.fastForward(16000);
        await b.frame.getByRole("button", { name: "사본으로 저장", exact: true }).waitFor();
        assert.equal(await b.frame.evaluate(() => window.ARCHIVE_TEST.flush()), false);
        assert.deepEqual(documents.get(`sequenceNotes/${saved.id}`), tombstone, "stale autosave cannot recreate or advance a tombstone");
        assert.equal(rowsFor(uid).length, 0, "stale autosave must not silently create a new-ID copy either");
        let frame = await reloadBlank(a.page, saved.id);
        await frame.getByRole("tab", { name: /시퀀스/ }).click();
        assert.equal(await frame.getByTestId(`sequence-record-${saved.id}`).count(), 0);
        assert.equal(rowsFor(uid).length, 0, "reload must not import old localStorage records");
        assert.deepEqual(await frame.evaluate(({ KEY, LIBKEY }) => ({ [KEY]: localStorage.getItem(KEY), [LIBKEY]: localStorage.getItem(LIBKEY) }), { KEY, LIBKEY }), legacy);
        await layout(a.page, frame, "deleted-record-after-reload.png");
        await expandTools(frame, "불러오기·백업");
        const importFile = async (accept) => {
          const chooserPromise = a.page.waitForEvent("filechooser");
          await frame.getByRole("button", { name: "응답 불러오기", exact: true }).click();
          const chooser = await chooserPromise;
          const dialogPromise = a.page.waitForEvent("dialog");
          const settingFiles = chooser.setFiles(backupPath);
          const dialog = await dialogPromise;
          assert.equal(dialog.type(), "confirm");
          assert.match(dialog.message(), /새 사본/);
          assert.equal(rowsFor(uid).length, 0, "no restore before the operator confirms");
          assert.deepEqual(documents.get(`sequenceNotes/${saved.id}`), tombstone);
          if (accept) await dialog.accept(); else await dialog.dismiss();
          await settingFiles;
        };
        await importFile(false);
        await frame.evaluate(() => Promise.resolve());
        assert.equal(rowsFor(uid).length, 0, "cancelled JSON restore must not write");
        await importFile(true);
        await frame.getByRole("status").filter({ hasText: "1개 기록을 Firestore에 저장했어요." }).waitFor();
        assert.equal(rowsFor(uid).length, 1);
        const [newPath, restored] = rowsFor(uid)[0];
        assert.notEqual(newPath, `sequenceNotes/${saved.id}`, "explicit confirmed restore creates a new identity only");
        const copyId = newPath.split("/")[1];
        assert.deepEqual(JSON.parse(restored.payload), { ...saved, id: copyId });
        assert.deepEqual(documents.get(`sequenceNotes/${saved.id}`), tombstone);
        frame = await reloadBlank(a.page, (await snapshot(frame)).state.id);
        await frame.getByRole("tab", { name: /시퀀스/ }).click();
        await frame.getByTestId(`sequence-record-${copyId}`).waitFor();
        assert.equal(await frame.getByTestId(`sequence-record-${saved.id}`).count(), 0);
        assert.equal(rowsFor(uid).length, 1, "reload retains the intentional copy without importing legacy data");
        assert.deepEqual(documents.get(`sequenceNotes/${saved.id}`), tombstone);
        await layout(a.page, frame, "deleted-record-explicit-copy.png");
        assert.deepEqual(errorsA, []); assert.deepEqual(errorsB, []);
        return { activeDeleteReset: true, reloadAbsent: true, distinctContextStaleAutosaveRejected: true, tombstoneUnchanged: true, localStorageNeverAutoImported: true, localStoragePreserved: true, jsonRestoreCancelledNoWrite: true, confirmedRestoreNewIdOnly: true, explicitCopyIsNotAutoRestore: true, backupPath, restoredCopyId: copyId };
      } finally { pausedContexts.delete(contextB); }
    });
  }, legacy);
}

async function independentPDFChecks() {
  const python = process.env.ARCHIVE_SEQUENCE_PDF_PYTHON || path.join(homedir(), ".cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3");
  const script = `
import json, pathlib, sys
import pypdf, pypdfium2
from PIL import ImageStat
root = pathlib.Path(sys.argv[1])
results = []
for prefix, width in [(prefix, width) for prefix in ['sequence', 'library-sequence'] for width in [320, 390, 768, 1440]]:
    file = root / ('%s-%s.pdf' % (prefix, width))
    reader = pypdf.PdfReader(file, strict=True)
    text = '\\n'.join(page.extract_text() for page in reader.pages)
    expected = ('최신 저장본 시퀀스 %s' if prefix == 'library-sequence' else '시퀀스 검증 %s') % width
    assert '롤백' in text and expected in text, 'Independent Korean extraction failed'
    if prefix == 'library-sequence':
        assert reader.metadata.title == expected, 'Library PDF metadata must use saved canonical title'
        assert any(page.images for page in reader.pages), 'Saved compressed attachment missing from PDF'
    (root / ('parsed-%s-%s.txt' % (prefix, width))).write_text(text)
    pdf = pypdfium2.PdfDocument(str(file))
    try:
        for index, page in enumerate(reader.pages):
            assert list(page.mediabox) == [0, 0, 1200, 900], 'Incorrect PDF layout size'
            rendered = pdf[index]
            try:
                bitmap = rendered.render(scale=0.75)
                try:
                    image = bitmap.to_pil().convert('RGB')
                    assert max(ImageStat.Stat(image).stddev) > 5, 'Blank PDF raster'
                    image.save(root / ('pdf-raster-%s-%s-%s.png' % (prefix, width, index)))
                finally:
                    bitmap.close()
            finally:
                rendered.close()
        results.append({'file': str(file), 'width': width, 'pages': len(reader.pages), 'koreanExtracted': True, 'rasterNonblank': True})
    finally:
        pdf.close()
print(json.dumps(results))
`;
  const { stdout } = await runFile(python, ["-c", script, output], { timeout: 60000, maxBuffer: 1024 * 1024 });
  return { parser: "pypdf", rasterizer: "PDFium", results: JSON.parse(stdout) };
}

async function managerLibrary(width) {
  const uid = `manager-library-${width}`, foreignUid = `teacher-library-${width}`;
  const seeded = [];
  for (let i = 0; i < 103; i++) {
    const id = `manager_read_${width}_${String(i).padStart(3, '0')}`;
    const state = note(id, `강사 자료 ${i}`); state.teacher = '통합 조회 강사';
    const key = `sequenceNotes/${id}`; seeded.push(key);
    documents.set(key, { ownerUid: foreignUid, deleted: false, revision: 1, updatedAt: 500000 + i,
      createdAt: 500000, payload: JSON.stringify(state), title: state.title, teacher: state.teacher,
      equipment: '체어', goal: state.goal, moveCount: 1 });
  }
  const before = seeded.map(key => [key, clone(documents.get(key))]);
  try {
    return await withContext(uid, width, async (context, errors) => {
      const { page, frame } = await openStudio(context);
      const draft = await snapshot(frame);
      await frame.getByRole('tab', { name: /시퀀스/ }).click();
      assert.equal(await frame.getByLabel('시퀀스 조회 범위').inputValue(), 'all');
      assert.equal(await frame.getByTestId(/^sequence-record-/).count(), 100);
      await frame.getByRole('button', { name: '더 보기', exact: true }).click();
      await frame.getByTestId(`sequence-record-manager_read_${width}_000`).waitFor();
      assert.equal(await frame.getByTestId(/^sequence-record-/).count(), 103);
      assert.equal(await frame.getByRole('button', { name: '더 보기', exact: true }).isVisible(), false);
      documents.get(seeded.at(-1)).title = '라이브 변경';
      documents.get(seeded.at(-1)).updatedAt = 600000;
      broadcast();
      await frame.getByRole('heading', { name: '라이브 변경', exact: true }).waitFor();
      await frame.getByTestId(`sequence-record-manager_read_${width}_000`).waitFor();
      assert.equal(await frame.getByTestId(/^sequence-record-/).count(), 103, 'Live head changes preserve loaded older pages');
      let releaseFailure, failureStarted;
      const failureReleased = new Promise(resolve => { releaseFailure = resolve; });
      const failureReached = new Promise(resolve => { failureStarted = resolve; });
      listGates.set(uid, { kind: 'page', fail: true, released: failureReleased, started: failureStarted });
      try {
        documents.get(seeded.at(-2)).title = '이전 알림'; documents.get(seeded.at(-2)).updatedAt = 600001;
        broadcast(); await failureReached;
        documents.get(seeded.at(-2)).title = '최신 알림'; documents.get(seeded.at(-2)).updatedAt = 600002;
        broadcast(); await Promise.all([...pendingBroadcasts]);
      } finally { releaseFailure(); listGates.delete(uid); }
      await frame.getByRole('button', { name: '목록 다시 확인', exact: true }).waitFor();
      await frame.getByRole('button', { name: '목록 다시 확인', exact: true }).click();
      await frame.getByRole('heading', { name: '최신 알림', exact: true }).waitFor();
      await frame.getByTestId(`sequence-record-manager_read_${width}_000`).waitFor();
      const refreshedBefore = seeded.map(key => [key, clone(documents.get(key))]);
      const card = frame.getByTestId(`sequence-record-manager_read_${width}_102`);
      assert.equal(await card.getByRole('button', { name: '삭제', exact: true }).count(), 0);
      assert.equal(await card.getByRole('button', { name: '수정', exact: true }).count(), 0);
      assert.equal(await card.getByRole('button', { name: '사본 만들기', exact: true }).count(), 0);
      await card.getByRole('button', { name: '보기', exact: true }).click();
      const reader = frame.getByRole(width <= 760 ? 'main' : 'dialog', { name: '시퀀스 읽기 전용' });
      await reader.getByRole('heading', { name: '강사 자료 102', exact: true }).waitFor();
      assert.equal(await reader.locator('.finished-stage').count(), 3);
      assert.equal(await reader.getByRole('button', { name: '수정', exact: true }).count(), 0);
      assert.ok(await reader.getByText('강사 자료 102', { exact: true }).count());
      assert.ok(await reader.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: path.join(output, `manager-readonly-${width}.png`), fullPage: true });
      await reader.getByRole('button', { name: width <= 760 ? '목록으로' : '시퀀스 보기 닫기', exact: true }).click();
      await reader.waitFor({ state: 'hidden' });
      const downloading = page.waitForEvent('download');
      await card.getByRole('button', { name: 'PDF 저장', exact: true }).click();
      const download = await downloading;
      assert.ok(download.suggestedFilename().endsWith('.pdf'));
      assert.deepEqual(await snapshot(frame), draft, 'Foreign preview/PDF must preserve the editor');
      let release, started;
      const released = new Promise(resolve => { release = resolve; });
      const reached = new Promise(resolve => { started = resolve; });
      listGates.set(uid, { released, started });
      try {
        await frame.getByLabel('시퀀스 조회 범위').selectOption('mine');
        await reached;
        assert.equal(await frame.getByTestId(/^sequence-record-/).count(), 0, 'Old-scope rows clear before the new query');
        assert.equal(await frame.getByLabel('시퀀스 조회 범위').isDisabled(), true);
        assert.equal(await frame.getByRole('button', { name: '더 보기', exact: true }).isVisible(), false);
      } finally { release(); listGates.delete(uid); }
      await frame.getByText('저장한 시퀀스가 없어요.', { exact: true }).waitFor();
      assert.deepEqual(seeded.map(key => [key, documents.get(key)]), refreshedBefore, 'Foreign sources must remain unchanged by UI');
      const metrics = await frame.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
      assert.ok(metrics.scroll <= metrics.width, 'No horizontal overflow');
      assert.deepEqual(errors, []);
      return { pagination: 103, foreignReadOnly: true, pdf: true, draftPreserved: true, sourceUnchanged: true, width };
    });
  } finally { for (const key of seeded) documents.delete(key); }
}

async function mobileReader(nested) {
  const uid = 'reader-' + (nested ? 'menu' : 'direct');
  const id = 'saved_readonly';
  const sample = note(id, '리포머 | 척추 분절과 신전');
  sample.equipment = '리포머';
  sample.teacher = '예시 강사';
  sample.goal = '호흡과 움직임을 연결하고 척추의 분절과 신전을 연습합니다.';
  for (const [stage, names] of Object.entries({
    warm: ['Footwork · Heel Series', 'Footwork · Toes', 'Running', 'Pelvic Lift'],
    main: ['Short Spine', 'Flat Back', 'Round Back'],
    cool: ['Mermaid'],
  })) sample.moves[stage] = names.map((name, i) => ({ ...sample.moves.warm[0], id: stage + i, name }));
  const keys = [];
  for (let i=0; i<12; i++) {
    const item = i ? note('other_' + i, '리포머 수업 ' + i) : sample;
    const key = 'sequenceNotes/' + item.id;
    keys.push(key);
    documents.set(key, { ownerUid: 'reader-author', deleted: false, revision: 1, updatedAt: 5000+i,
      createdAt: 5000, payload: JSON.stringify(item), title: item.title, teacher: item.teacher,
      equipment: item.equipment, goal: item.goal, moveCount: i ? 1 : 8 });
  }
  try {
    return await withContext(uid, 390, async (context, errors) => {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(base + '/sequence/' + (nested ? '?entry=menu' : ''));
      const studio = 'iframe[data-sequence-studio]';
      const nav = 'iframe[data-core-navigation-frame]';
      await page.frameLocator(studio).getByRole('tab', { name: /시퀀스/ }).waitFor();
      if (nested) {
        await page.waitForFunction(() => Boolean(window.archiveCoreNavigation));
        await page.getByRole('button', {name: '메뉴', exact: true}).tap();
        await page.locator('a[data-section="sequence"]').tap();
        await page.locator(nav).waitFor();
      }
      const frame = (nested ? page.frameLocator(nav) : page).frameLocator(studio);
      const draft = frame.getByLabel('수업명', { exact: true });
      await draft.fill('그대로 남을 작성 중 노트');
      assert.equal(await draft.evaluate(() => window.ARCHIVE_TEST.flush()), true);
      const savedDraft = clone(rowsFor(uid));
      assert.equal(savedDraft.length, 1);
      await frame.getByRole('tab', { name: /시퀀스/ }).click();
      await frame.locator('#libSearch').fill('리포머');
      const open = frame.getByTestId('sequence-record-' + id).getByRole('button', {name:'보기'});
      await open.scrollIntoViewIfNeeded();
      const y = await open.evaluate(() => scrollY);
      assert.ok(y > 0);
      const reader = frame.getByRole('main', {name:'시퀀스 읽기 전용'});
      const heading = reader.getByRole('heading', {name:sample.title,exact:true});
      await open.tap();
      await heading.waitFor();
      assert.equal(await frame.locator('dialog[open]').count(),0);
      assert.equal(await frame.locator('#library').isVisible(),false);
      assert.equal(await reader.evaluate(() => innerHeight),844);
      assert.equal(await reader.evaluate(() => innerWidth),390);
      assert.equal(await page.locator('.sidebar').isVisible(),false);
      assert.equal(context.pages().length,1);
      await page.screenshot({path:path.join(output,uid+'.png')});
      await reader.locator('.finished-move summary').first().tap();
      await reader.locator('.finished-move[open] dl').waitFor();
      await reader.locator('a[href="#saved-finished-main"]').tap();
      assert.ok(await reader.locator('#saved-finished-main').evaluate(el => el.getBoundingClientRect().top>=document.querySelector('.reader-bar').getBoundingClientRect().bottom));
      await page.evaluate(() => history.back());
      await open.waitFor();
      await open.evaluate(el => new Promise(resolve=>requestAnimationFrame(()=>resolve())));
      assert.equal(await open.evaluate(el => document.activeElement===el),true);
      assert.ok(Math.abs(await open.evaluate(() => scrollY)-y)<2);
      assert.equal(await frame.locator('#libSearch').inputValue(),'리포머');
      await page.evaluate(() => history.forward());
      await heading.waitFor();
      const back = reader.getByRole('button',{name:'목록으로'});
      await back.tap();
      await open.waitFor();
      assert.equal(await page.locator('.sidebar').isVisible(),true);
      assert.equal(await frame.locator('#libSearch').inputValue(),'리포머');
      // A late response must never replace the list or the next note.
      let release;
      const gate = { path: keys[0], reads: 0, started() {}, released: new Promise(resolve => { release = resolve; }) };
      readGates.set(uid, gate);
      try {
        await open.tap();
        await reader.getByRole('status').waitFor();
        await back.tap();
        await open.waitFor();
        assert.equal(gate.reads, 1);
      } finally { release(); readGates.delete(uid); }
      await frame.getByTestId('sequence-record-other_1').getByRole('button', { name: '보기' }).tap();
      await reader.getByRole('heading', { name: '리포머 수업 1', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await open.waitFor();
      assert.equal(await draft.inputValue(), '그대로 남을 작성 중 노트');
      assert.deepEqual(rowsFor(uid), savedDraft);
      // Returning to the list must not discard recovery controls or let an
      // earlier menu traversal replace a studio that is still saving.
      await frame.locator('#tab-write').tap();
      await draft.fill('저장 확인 중인 초안');
      if (nested) {
        // Adjacent top-level entries, independent of browser-specific iframe entries.
        await page.evaluate(() => {
          const current = location.href;
          history.replaceState(null, '', '?entry=previous');
          history.pushState(null, '', current);
        });
        let resume;
        saveGates.set(uid, { started() {}, released: new Promise(resolve => { resume = resolve; }) });
        const saving = draft.evaluate(() => window.ARCHIVE_TEST.flush());
        try {
          await frame.locator('#tab-library').tap();
          await open.tap();
          await heading.waitFor();
          await back.tap();
          await open.waitFor();
          await page.evaluate(() => history.back());
          await page.locator('.shell > .main[aria-busy="true"]').waitFor();
          await page.evaluate(() => new Promise(resolve => {
            window.addEventListener('popstate', () => resolve(), { once: true });
            history.forward();
          }));
          assert.equal(page.url(), base + '/sequence/');
        } finally {
          saveGates.delete(uid);
          resume();
          assert.equal(await saving, true);
        }
        await page.locator('.shell > .main[aria-busy="false"]').waitFor();
        assert.equal(await page.locator(nav).count(), 1);
        await open.waitFor();
        assert.equal(await frame.locator('#libSearch').inputValue(), '리포머');
      } else {
        failures.set(uid, true);
        try {
          assert.equal(await draft.evaluate(() => window.ARCHIVE_TEST.flush()), false);
          await frame.locator('#tab-library').tap();
          await open.tap();
          await heading.waitFor();
          await back.tap();
          await frame.locator('#retryCloud').waitFor();
          assert.deepEqual(rowsFor(uid), savedDraft);
        } finally { failures.delete(uid); }
      }
      assert.equal(await draft.inputValue(), '저장 확인 중인 초안');
      assert.deepEqual(errors, []);
      return { nested, backAndForward: true, restored: true, lateResponseIgnored: true, draftPreserved: true };
    }, {}, true);
  } finally {
    for (const key of keys) documents.delete(key);
    for (const [key] of rowsFor(uid)) documents.delete(key);
  }
}

try {
  await check("actual adapter: transactions/revisions/assets/tombstone/owner guard (fake SDK)", actualAdapterChecks);
  await check("actual adapter createdAt: server creation/edit invariant/legacy absence (fake SDK)", createdAtInvariantChecks);
  server = liveBase ? null : http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      const file = path.resolve(coreRoot, `.${pathname.endsWith("/") ? `${pathname}index.html` : pathname}`);
      if (!file.startsWith(coreRoot)) throw Error("invalid path");
      res.setHeader("Content-Type", { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" }[path.extname(file)] || "application/octet-stream");
      res.end(await fs.readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  if (server) await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = liveBase || `http://127.0.0.1:${server.address().port}`;
  const engine = process.env.ARCHIVE_SEQUENCE_TEST_BROWSER === "webkit" ? webkit : chromium;
  browser = await engine.launch({ headless: true });
  await check("isolated auth gate and direct studio redirect", () => withContext(null, 390, async (context, errors) => {
    const page = await context.newPage();
    await page.goto(`${base}/sequence/`);
    await page.getByRole("heading", { name: "ARCHIVE CORE", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.querySelector("iframe").getAttribute("src")), null);
    assert.equal(await page.evaluate(() => !!window.archiveSequenceStore), false);
    await page.goto(`${base}/sequence/studio.html`);
    await page.waitForURL(`${base}/sequence/`);
    assert.deepEqual(errors, []);
  }));
  for (const nested of [false,true]) await check('mobile reader ' + (nested ? 'menu' : 'direct'), () => mobileReader(nested));
  for (const width of [320, 390, 768, 1440]) await check(`manager library ${width}: all/mine/pagination/readonly/PDF/draft isolation`, () => managerLibrary(width));
  await check('library initial failure: full connection retry restores controls and save readiness', () => withContext('initial-library-retry', 390, async(context,errors) => {
    listGates.set('initial-library-retry', { kind: 'initial', fail: true, released: Promise.resolve(), started() {} });
    const page=await context.newPage();await page.goto(`${base}/sequence/`);
    await page.waitForFunction(()=>document.querySelector('iframe')?.contentWindow?.ARCHIVE_TEST && !document.querySelector('iframe').contentDocument.getElementById('cloudRecovery').hidden);
    const frame=page.frames().find(item=>/\/sequence\/studio\.html/.test(item.url()));
    await frame.evaluate(()=>document.getElementById('libraryRetry').click());
    await page.waitForFunction(()=>!document.querySelector('iframe').contentDocument.getElementById('title').disabled);
    await frame.getByLabel('수업명',{exact:true}).fill('초기 조회 복구');
    assert.equal(await frame.evaluate(()=>window.ARCHIVE_TEST.flush()),true);
    assert.equal(rowsFor('initial-library-retry').length,1);
    assert.deepEqual(errors,[]);
    for(const [key]of rowsFor('initial-library-retry'))documents.delete(key);
    return {fullConnectionRetry:true,saveReady:true,mockSDK:true};
  }));
  for (const width of [320, 390, 768, 1440]) await check(`library created dates ${width}: Timestamp/seconds/ISO/KST boundary/recovery/class date/no fallback`, () => libraryCreatedDates(width));
  for (const width of [320, 390, 768, 1440]) await check(`position groups ${width}: cards/navigation/legacy/create/reorder/reload/preview/JSON/demotion`, () => positionGroups(width));
  for (const width of [320, 390, 768, 1440]) await check(`responsive ${width}: compact chrome/tools/focus/persistence/import/export/selectable Korean PDF/layout`, () => responsive(width));
  for (const width of [320, 390, 768, 1440]) await check(`save isolation ${width}: blank startup/New/copy/pending save/fresh backup`, () => saveIsolation(width));
  for (const width of [320, 390, 768, 1440]) await check(`library PDF ${width}: canonical saved source/MIME/filename/Korean/title/image/draft isolation/double-click guard`, () => libraryPDF(width));
  await check("library PDF: missing/deleted canonical records produce no download or editor changes", unavailableLibraryPDF);
  await check("deletion: active editor/reload/stale autosave/legacy no-auto-import/confirmed JSON new-ID copy only", deletionNoAutoRestore);
  await check("distinct contexts same UID: broadcast/conflict/kept edits/copy/latest recovery", sharingAndConflicts);
  await check("noisy image: compression/assets/save failure/export/retry/delete", imagesAndFailures);
  await check("legacy: untouched localStorage/explicit migration/idempotence", migration);
  await check("cross-operator query and adapter isolation (NOT security rules proof)", () => withContext("isolated-operator", 1440, async (context, errors) => {
    const { page, frame } = await openStudio(context);
    assert.equal(await page.evaluate(async () => (await window.archiveSequenceStore.list()).length), 0);
    assert.equal((await snapshot(frame)).state.title, "");
    const foreignId = rowsFor("responsive-320")[0]?.[0].split("/")[1];
    assert.ok(foreignId);
    const loaded = await page.evaluate(async (id) => (await window.archiveSequenceStore.get(id)).readOnly, foreignId);
    assert.equal(loaded, true);
    assert.deepEqual(errors, []);
    return { ownQueryDefault: true, managerForeignReadOnly: true, realRules: "not run; separate emulator agent/script required" };
  }));
  await check("independent PDF parser/rasterizer: editor + library Korean/title/images/nonblank 4:3 pages", independentPDFChecks);
} catch (error) {
  results.push({ name: "runner", status: "failed", error: error.stack });
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  contexts.clear();
  await browser?.close();
  await Promise.allSettled([...pendingBroadcasts]);
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  const cleanup = { browserDisconnected: !browser?.isConnected(), contexts: contexts.size, subscriptions: subscriptions.size, openTransactions: transactions.size, serverStopped: !server?.listening };
  const changedDuringRun = adapterHash !== createHash("sha256").update(await fs.readFile(path.join(coreRoot, "assets/sequence-store.js"))).digest("hex");
  const uiChangedDuringRun = [];
  for (const [file, hash] of uiHashes) if (hash !== createHash("sha256").update(await fs.readFile(path.join(coreRoot, file))).digest("hex")) uiChangedDuringRun.push(file);
  const warnings = ["Security rules and real Firebase Auth/Firestore are not verified by this fixture; use the emulator and live verifier."];
  const report = { ok: results.every((result) => result.status === "passed"), mode: "actual adapter + actual UI; isolated Auth + Node-shared fake Firebase SDK", realFirestore: false, productionWrites: false, base, output, adapterHash, adapterChangedDuringRun: changedDuringRun, uiHashes: Object.fromEntries(uiHashes), uiChangedDuringRun, securityRules: "not verified by this fixture; use separate real Firestore rules emulator suite", warnings, blockedRequests, cleanup, results };
  report.testFilter = testFilter || null;
  report.skippedChecks = skippedChecks;
  if (Object.values(cleanup).some((value) => value === false) || cleanup.contexts || cleanup.subscriptions || cleanup.openTransactions || changedDuringRun || uiChangedDuringRun.length) report.ok = false;
  await fs.writeFile(path.join(output, "results.json"), JSON.stringify(report, null, 2));
  const escape = (value) => String(value).replace(/[&<>\"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));
  await fs.writeFile(path.join(output, "report.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ARCHIVE CORE Sequence Studio QA</title><style>*{box-sizing:border-box}body{font:16px system-ui;margin:24px auto;padding:0 16px;max-width:1000px;color:#202020}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f2f3f4;padding:16px}li{margin:12px 0}.failed{color:#ad2020}img{max-width:100%;height:auto}</style><h1>ARCHIVE CORE Sequence Studio QA</h1><p>${report.ok ? "PASS" : "ATTENTION"}: actual adapter and UI, mock Firebase SDK. No real Firestore or security-rules claim. No production writes.</p><ul>${results.map((result) => `<li class="${result.status}">${escape(result.status.toUpperCase() + ": " + result.name)}${result.error ? `<pre>${escape(result.error)}</pre>` : ""}</li>`).join("")}</ul><h2>Cleanup</h2><pre>${escape(JSON.stringify(cleanup, null, 2))}</pre><h2>Evidence</h2>${[320,390,768,1440].map((width) => `<h3>${width}px</h3><img src="preview-${width}.png" alt="Preview at ${width}px">`).join("")}</html>`);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
