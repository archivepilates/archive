import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createLessonVideoSolapiTransport } from "../lib/lesson-video-notice-solapi.mjs";
import { fixedTemplates } from "../lib/fixed-booking-templates.mjs";
import { reconcileManualAlimtalk } from "../lib/reconcile-manual-alimtalk.mjs";

const functionsRoot = new URL(
  "../../firebase/kangsain-functions/functions/",
  import.meta.url,
);
let ts;
try {
  ts = createRequire(new URL("package.json", functionsRoot))("typescript");
} catch {
  ts = createRequire(
    resolve(
      process.env.ALIMTALK_TEST_RUNTIME ||
        "/Users/archivepilates/dev/archive-in-runtime",
      "firebase/kangsain-functions/functions/package.json",
    ),
  )("typescript");
}
const source = readFileSync(
  new URL("src/alimtalk/providerLedgerAudit.ts", functionsRoot),
  "utf8",
);
const code = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;
const BASE_DATE = "2026-10-17";
const AUDIT_DATE = "2026-10-16";
const TEMPLATE = "fixture-template";
const require = createRequire(import.meta.url);
const receiptModule = { exports: {} };
const receiptSource = readFileSync(new URL("src/alimtalk/providerReceiptLedger.ts", functionsRoot), "utf8");
vm.runInNewContext(ts.transpileModule(receiptSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { module: receiptModule, exports: receiptModule.exports, Date });
const instant = Date.parse("2026-10-16T02:31:31.000Z");

function provider(id, patch = {}) {
  return {
    messageId: id,
    groupId: `group-${id}`,
    type: "ATA",
    replacements: [], resendCount: 0,
    dateCreated: new Date(instant).toISOString(),
    dateProcessed: new Date(instant + 500).toISOString(),
    dateReported: new Date(instant + 4000).toISOString(),
    status: "COMPLETE",
    statusCode: "4000",
    kakaoOptions: { templateId: TEMPLATE },
    ...patch,
  };
}

function ledger(id, patch = {}) {
  return {
    status: "done",
    templateCode: TEMPLATE,
    solapiMessageId: id,
    createdAt: "2026-10-16T09:00:00+09:00",
    updatedAt: "2026-10-16T09:00:00+09:00",
    ...patch,
  };
}

// Every external dependency is replaced; unexpected imports/queries fail closed.
function fixture(providerRows, ledgerRows = [], { queryError, pages, db = fakeStore(), late = [] } = {}) {
  const queries = [];
  const urls = [];
  const emails = [];
  const module = { exports: {} };
  const imports = {
    "node:crypto": require("node:crypto"),
    "firebase-admin/firestore": { FieldPath: { documentId: () => "__name__" } },
    "./providerReceiptLedger": receiptModule.exports,
    "firebase-functions": { logger: { info() {}, warn() {}, error() {} } },
    "../config/secrets": {
      solapiApiKey: { value: () => "fixture-only" },
      solapiApiSecret: { value: () => "fixture-only" },
    },
    "../firestore/refs": {
      refs: {
        alimtalkSends: () => ({
          firestore: db,
          where: (field, operation, ids) => {
            assert.ok(["solapiMessageId", "providerMessageId"].includes(field));
            assert.equal(operation, "in");
            assert.ok(ids.length > 0 && ids.length <= 30);
            assert.ok(
              ids.every((id) => typeof id === "string" && id.length > 0),
            );
            queries.push({ field, ids: Array.from(ids) });
            return {
              select(...keys) {
                assert.doesNotMatch(keys.join(" "), /member|phone|payload/i);
                return this;
              },
              get: async () => {
                if (queryError) throw new Error(queryError);
                return {
                  docs: ledgerRows
                    .filter((row) => ids.includes(row[field]))
                    .map((row) => ({ id: String(ledgerRows.indexOf(row)), data: () => row })),
                };
              },
            };
          },
        }),
      },
    },
    "../google/driveDocsMailer": {
      sendAlimtalkLogEmail: (mail) => emails.push(mail),
    },
    "../utils/date": {
      todayKst: () => BASE_DATE,
      addDays: (date, days) =>
        new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
          .toISOString()
          .slice(0, 10),
    },
  };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    URL,
    AbortSignal,
    require: (id) => {
      assert.ok(Object.hasOwn(imports, id), `Unexpected dependency: ${id}`);
      return imports[id];
    },
    fetch: async (url, options) => {
      assert.equal(options.method ?? "GET", "GET");
      assert.equal(
        url.origin + url.pathname,
        "https://api.solapi.com/messages/v4/list",
      );
      if (url.searchParams.has("messageId")) {
        assert.equal(url.searchParams.get("limit"), "2");
        const row = late.find(r => r.messageId === url.searchParams.get("messageId"));
        urls.push(url);
        return {ok: true, json: async () => ({messageList: row ? {[row.messageId]:row} : {}})};
      }
      assert.equal(url.searchParams.get("dateType"), "CREATED");
      assert.equal(
        url.searchParams.get("startDate"),
        "2026-10-15T15:00:00.000Z",
      );
      assert.equal(url.searchParams.get("endDate"), "2026-10-16T15:00:00.000Z");
      assert.equal(url.searchParams.get("type"), "ATA");
      assert.equal(url.searchParams.get("limit"), "500");
      urls.push(url);
      const page = pages ? pages[urls.length - 1] : { rows: providerRows };
      assert.ok(page, "Unexpected provider page");
      return {
        ok: true,
        json: async () => ({
          messageList: Object.fromEntries(
            page.rows.map((row) => [row.messageId, row]),
          ),
          nextKey: page.nextKey,
        }),
      };
    },
  });
  return {
    audit: () =>
      module.exports.auditPreviousDayAlimtalkProviderLedger(BASE_DATE),
    scheduled: () => module.exports.auditPreviousDayAlimtalkProviderLedgerAndNotify(),
    db, emails,
    queries,
    urls,
  };
}

const missingIds = (result) =>
  Array.from(result.missingInLedger, (row) => row.messageId);

test("same-day ledger remains visible after updatedAt moves to a later day", async () => {
  const h = fixture(
    [provider("moved")],
    [ledger("moved", { updatedAt: "2026-10-17T08:00:00+09:00" })],
  );
  const result = await h.audit();
  assert.equal(result.date, AUDIT_DATE);
  assert.deepEqual(missingIds(result), []);
  assert.equal(result.ledgerMessageCount, 1);
  assert.equal(h.queries.length, 2);
});

test("an older ledger reused for a current send is found without a createdAt window", async () => {
  const h = fixture(
    [provider("current")],
    [
      ledger("current", {
        createdAt: "2026-09-01T09:00:00+09:00",
        updatedAt: "2026-10-18T09:00:00+09:00",
      }),
    ],
  );
  assert.deepEqual(missingIds(await h.audit()), []);
});

test("exact receipt IDs work even when ledger timestamps are absent", async () => {
  const result = await fixture(
    [provider("no-time")],
    [
      {
        status: "done",
        templateCode: TEMPLATE,
        solapiMessageId: "no-time",
      },
    ],
  ).audit();
  assert.deepEqual(missingIds(result), []);
});

test("a genuine missing ID is not hidden by a same-day unrelated ledger or solapiGroupId", async () => {
  const result = await fixture(
    [provider("missing"), provider("found")],
    [ledger("unrelated", { solapiGroupId: "group-missing" }), ledger("found")],
  ).audit();
  assert.deepEqual(missingIds(result), ["missing"]);
  assert.equal(result.providerMessageCount, 2);
});

test("overwriting an older receipt does not hide the now-missing provider ID", async () => {
  const result = await fixture(
    [provider("first"), provider("replacement")],
    [ledger("replacement")],
  ).audit();
  assert.deepEqual(missingIds(result), ["first"]);
});

for (const field of ["solapiMessageId", "providerMessageId"]) {
  test(`exact ${field} lookup accepts successful matching receipts`, async () => {
    const h = fixture(
      [provider("canonical")],
      [ledger(undefined, { [field]: "canonical" })],
    );
    assert.deepEqual(missingIds(await h.audit()), []);
    assert.equal(
      h.queries.length,
      2,
      "No group fallback needed for a matching receipt",
    );
  });

  test(`legacy groupId stored in ${field} remains compatible across timestamp movement`, async () => {
    const h = fixture(
      [provider("legacy")],
      [
        ledger(undefined, {
          [field]: "group-legacy",
          createdAt: "2026-08-01",
          updatedAt: "2026-10-18",
        }),
      ],
    );
    const result = await h.audit();
    assert.deepEqual(missingIds(result), []);
    assert.equal(result.ledgerMessageCount, 1);
    assert.equal(h.queries.length, 4);
    assert.deepEqual(h.queries[2].ids, ["group-legacy"]);
  });
}

for (const id of ["unmatched", "group-unmatched"]) {
  for (const patch of [
    { status: "failed" },
    { status: "processing" },
    { templateCode: "wrong-template" },
    { templateCode: undefined },
  ]) {
    test(`receipt ${id} does not hide a missing success for ${JSON.stringify(patch)}`, async () => {
      const result = await fixture(
        [provider("unmatched")],
        [ledger(id, patch)],
      ).audit();
      assert.deepEqual(missingIds(result), ["unmatched"]);
    });
  }
}

test("a failed/wrong-template duplicate does not hide a separate valid receipt", async () => {
  const result = await fixture(
    [provider("receipt")],
    [
      ledger("receipt", { status: "failed" }),
      ledger("receipt", { templateCode: "wrong-template" }),
      ledger("receipt"),
    ],
  ).audit();
  assert.deepEqual(missingIds(result), []);
  assert.equal(result.ledgerMessageCount, 1);
});

test("template evidence is checked per message, including messages sharing a legacy group", async () => {
  const result = await fixture(
    [
      provider("correct", { groupId: "shared" }),
      provider("wrong", {
        groupId: "shared",
        kakaoOptions: { templateId: "other-template" },
      }),
    ],
    [ledger("shared")],
  ).audit();
  assert.deepEqual(missingIds(result), ["wrong"]);
});

test("provider pending/failed and non-Alimtalk rows do not create missing-success alerts or ledger reads", async () => {
  const h = fixture([
    provider("pending", { status: "PENDING", statusCode: "2000" }),
    provider("failed", { status: "FAILED", statusCode: "3000" }),
    provider("sms", { type: "SMS" }),
  ]);
  const result = await h.audit();
  assert.equal(result.providerMessageCount, 0);
  assert.equal(result.ledgerMessageCount, 0);
  assert.deepEqual(missingIds(result), []);
  assert.equal(h.queries.length, 0);
});

test("message-ID queries are chunked at 30 and group fallback only checks unresolved IDs", async () => {
  const messages = Array.from({ length: 65 }, (_, i) =>
    provider(`message-${i}`),
  );
  const h = fixture(
    messages,
    messages.slice(0, 64).map((row) => ledger(row.messageId)),
  );
  assert.deepEqual(missingIds(await h.audit()), ["message-64"]);
  assert.deepEqual(
    h.queries.map((query) => query.ids.length),
    [30, 30, 30, 30, 5, 5, 1, 1],
  );
  assert.deepEqual(h.queries.at(-1).ids, ["group-message-64"]);
});

test("provider pagination deduplicates message IDs before indexed ledger reads", async () => {
  const h = fixture([], [ledger("a"), ledger("b")], {
    pages: [
      { rows: [provider("a")], nextKey: "page-2" },
      { rows: [provider("a"), provider("b")] },
    ],
  });
  const result = await h.audit();
  assert.equal(result.providerMessageCount, 2);
  assert.deepEqual(missingIds(result), []);
  assert.equal(h.urls[1].searchParams.get("startKey"), "page-2");
  assert.deepEqual(h.queries[0].ids, ["a", "b"]);
});

test("ledger lookup failures propagate rather than reporting a clean audit", async () => {
  await assert.rejects(
    fixture([provider("failed-read")], [], {
      queryError: "fixture lookup failure",
    }).audit(),
    /fixture lookup failure/,
  );
});

// Serialize commits like Firestore; a rejected transaction never persists half a batch.
function fakeStore() {
  const data = new Map();
  let queue = Promise.resolve();
  const db = {
    data, writes: 0, fail: null, projectId: "archive-pilates",
    doc: path => path,
    collection(path) {
      assert.ok(["alimtalkProviderReceipts", "alimtalkSends"].includes(path));
      return { where(field, op, value) {
        return {
          limit(size) { this.size = size; return this; },
          orderBy(field) { assert.equal(field, "__name__"); this.ordered = true; return this; },
          startAfter(id) { assert.ok(this.ordered); this.after = id; return this; },
          select() { return this; },
          async get() {
            const docs = [...data].filter(([k,v]) => k.startsWith(path + "/") &&
              (!this.after || k > path + "/" + this.after) &&
              (op === "in" ? value.includes(v[field]) : v[field] === value))
              .sort(([a],[b]) => this.ordered ? (a < b ? -1 : a > b ? 1 : 0) : 0)
              .slice(0,this.size).map(([k,v]) => ({id:k.split("/")[1],data:()=>v}));
            return {docs, empty: !docs.length};
          },
        };
      }};
    },
    runTransaction(fn) {
      const pending = queue.then(async () => {
        const changes = new Map();
        const value = await fn({
          get: async path => path.get ? path.get() : ({ exists: data.has(path), data: () => data.get(path) }),
          set(path, row) {
            assert.equal(path, "alimtalkProviderReceiptChecks/pending");
            changes.set(path, { ...row });
          },
          create(path, row) {
            assert.ok(!data.has(path));
            changes.set(path, { ...row });
          },
          update(path, patch) {
            assert.ok(data.has(path));
            changes.set(path, { ...data.get(path), ...patch });
          },
        });
        if (db.fail && changes.has(db.fail)) throw Error("storage failure");
        for (const [path, row] of changes) {
          assert.match(path, /^alimtalk(ProviderReceipts|ManualReceiptKeys|ProviderReceiptChecks)\//);
          data.set(path, row);
          db.writes++;
        }
        return value;
      });
      queue = pending.catch(() => {});
      return pending;
    },
  };
  return db;
}

const receipt = id => "alimtalkProviderReceipts/" + id;
const kakao = { templateId: fixedTemplates.deduction.templateId,
  pfId: fixedTemplates.deduction.channelId, disableSms: true };
const target = "01000000000";
const manual = (id, patch = {}) => provider(id, { kakaoOptions: kakao, to: target, ...patch });
const key = "fixed_" + "a".repeat(64);
function transport(db, responder, clock = () => instant) {
  const calls = [];
  const request = createLessonVideoSolapiTransport({
    key: "mock", apiSecret: "mock", clock,
    fetcher: async (url, options) => {
      assert.equal(url.pathname, "/messages/v4/send-many/detail");
      assert.equal(options.method, "POST");
      calls.push(options);
      return Response.json(responder());
    },
  });
  const post = (actionKeys = [key]) => request("/messages/v4/send-many/detail", "POST", {
    showMessageList: true, allowDuplicates: false, strict: true,
    messages: (actionKeys || [key]).map((_, i) => ({ type: "ATA", to: i ? "01000000001" : target,
      kakaoOptions: { ...kakao, variables: { private: "do not persist" } } })),
  }, actionKeys ? { manualReceipts: { db, actionKeys } } : {});
  return { post, calls };
}

test("six automatic and one claimed manual receipt reconcile once, without changing the send ledger", async () => {
  const db = fakeStore();
  const m = manual("manual");
  const rows = Array.from({length: 6}, (_, i) => provider("auto-" + i));
  const sends = rows.map(row => ledger(row.messageId));
  const before = structuredClone(sends);
  const sender = transport(db, () => ({ messageList: [m] }));
  await assert.rejects(sender.post(null), /context_required/);
  const results = await Promise.allSettled([sender.post(), sender.post()]);
  assert.deepEqual(results.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(sender.calls.length, 1);
  assert.equal(db.data.get(receipt("manual")).outcome, "accepted");
  const run = () => fixture([...rows, m], sends, { db });
  const writes = db.writes;
  assert.equal((await run().audit()).ledgerMessageCount, 7);
  assert.equal(db.writes, writes);
  const h = run();
  const result = await h.scheduled();
  assert.equal(result.providerMessageCount, 7);
  assert.equal(result.ledgerMessageCount, 7);
  assert.equal(h.emails.length, 0);
  assert.equal(db.data.get(receipt("manual")).route, "manual");
  assert.equal(db.data.get(receipt("manual")).outcome, "delivered");
  assert.equal(db.data.get(receipt("manual")).reportedAt, m.dateReported);
  assert.equal(db.data.get(receipt("auto-2")).route, "core");
  assert.equal(db.data.size, 8);
  const completed = db.writes;
  await run().scheduled();
  assert.equal(db.writes, completed);
  assert.deepEqual(sends, before);
  assert.doesNotMatch(JSON.stringify([...db.data]), /01000000000|do not persist|variables|memberName|fixed_aaaa/);
});

test("unclaimed manual provider success stays missing; no template bypass or implicit backfill", async () => {
  const h = fixture([manual("unexplained")]);
  assert.deepEqual(missingIds(await h.scheduled()), ["unexplained"]);
  assert.equal(h.db.writes, 0);
  assert.equal(h.emails.length, 1);
  assert.match(h.emails[0].subject, /불일치 1건/);
  assert.doesNotMatch(h.emails[0].body, /01000000000/);
});

test("manual POST timeout and post-acceptance storage failure both retain the no-replay fence", async () => {
  for (const timeout of [true, false]) {
    const db = fakeStore();
    db.fail = receipt("uncertain");
    const sender = transport(db, () => {
      if (timeout) throw Error("timeout");
      return { messageList: [manual("uncertain")] };
    });
    if (timeout) await assert.rejects(sender.post(), /timeout/);
    else assert.equal((await sender.post()).receiptSummary.review, 1);
    await assert.rejects(sender.post(), /prior_or_unknown/);
    assert.equal(sender.calls.length, 1);
    assert.deepEqual(missingIds(await fixture([manual("uncertain")], [], {db}).scheduled()), ["uncertain"]);
    assert.equal(db.data.size, 1);
  }
});

test("partial batch records only the identified successful item, never pairs by position", async () => {
  const db = fakeStore();
  const sender = transport(db, () => ({
    messageList: [manual("second", {to: "01000000001"})],
    failedMessageList: [{to: target}],
  }));
  const actions = [key, "fixed_" + "b".repeat(64)];
  assert.deepEqual((await sender.post(actions)).receiptSummary, {accepted: 1, failed: 1, review: 0});
  assert.ok(db.data.has(receipt("second")));
  await assert.rejects(sender.post(actions), /prior_or_unknown/);
  assert.equal(sender.calls.length, 1);
});

test("manual response missing identity, wrong recipient or duplicate ID cannot authorize reconciliation", async () => {
  for (const rows of [[], [manual("x", {to: "01000000002"})], [manual("x"), manual("x")],
    [manual("x", {kakaoOptions: {...kakao, templateId:"mismatch"}})]]) {
    const db = fakeStore();
    const sender = transport(db, () => ({messageList: rows}));
    assert.ok((await sender.post()).receiptSummary.review > 0);
    assert.ok(!db.data.has(receipt("x")));
  }
});

test("wrong group/channel/template, SMS fallback, missing proof and changed delivery cannot clear review", async () => {
  const db = fakeStore();
  await transport(db, () => ({messageList:[manual("a")]})).post();
  const run = patch => fixture([manual("a", patch)], [], { db }).scheduled();
  for (const patch of [{groupId: "different"}, {kakaoOptions:{...kakao, pfId:"wrong"}},
    {kakaoOptions:{...kakao, templateId:"wrong"}}, {dateCreated: undefined}])
    assert.deepEqual(missingIds(await run(patch)), ["a"]);
  for (const patch of [{replacements:[{}]}, {replacement:true}, {resendCount:1}]) {
    const result = await run(patch);
    assert.equal(result.providerMessageCount, 0);
    assert.equal(result.outcomes.unknown, 1);
    assert.equal(result.reviewCount, 1);
    assert.equal(db.data.get(receipt("a")).outcome, "accepted");
  }
  await run({});
  assert.equal((await run({status:"FAILED", statusCode:"3000"})).reviewCount, 1);
  assert.equal(db.data.get(receipt("a")).outcome, "delivered");
  db.data.delete([...db.data.keys()].find(path => path.startsWith("alimtalkManualReceiptKeys/")));
  assert.deepEqual(missingIds(await run({})), ["a"]);
});

test("pending, failed and contradictory statuses do not count as delivered", async () => {
  const h = fixture([provider("wait", {status:"SENDING", statusCode:"2000"}),
    provider("fail", {status:"FAILED", statusCode:"3000"}), provider("bad", {statusCode:"3000"}),
    provider("also-bad", {status:"FAILED"})], [ledger("wait"), ledger("fail")]);
  const result = await h.scheduled();
  assert.deepEqual({...result.outcomes}, {delivered:0, accepted:1, failed:1, unknown:2});
  assert.equal(result.providerMessageCount, 0);
  assert.equal(h.db.data.get(receipt("wait")).outcome, "accepted");
  assert.equal(h.db.data.get(receipt("fail")).outcome, "failed");
  assert.equal(h.emails.length, 1);
});

test("partial storage error surfaces and only the missing receipt is inserted on recheck", async () => {
  const db = fakeStore();
  const run = () => fixture([provider("ok"), provider("lost")], [ledger("ok"), ledger("lost")], {db}).scheduled();
  db.fail = receipt("lost");
  const result = await run();
  assert.equal(result.writeErrors, 1);
  assert.deepEqual(missingIds(result), ["lost"]);
  assert.equal(db.writes, 1);
  db.fail = null;
  assert.deepEqual(missingIds(await run()), []);
  assert.equal(db.writes, 2);
});

test("shared legacy group does not conceal another message using the same template", async () => {
  const h = fixture([provider("a",{groupId:"shared"}),provider("b",{groupId:"shared"})], [ledger("shared")]);
  assert.deepEqual(missingIds(await h.audit()), ["a","b"]);
});

test("two matching owners conflict; two indexed fields on one document count once", async () => {
  const h = fixture([provider("a"), provider("b")],
    [ledger("a"), ledger("a"), ledger("b",{providerMessageId:"b"})]);
  assert.deepEqual(missingIds(await h.scheduled()), ["a"]);
  assert.equal(h.db.writes, 1);
});

test("preexisting automatic work prevents a competing manual claim before POST", async () => {
  for (const collection of ["alimtalkCandidates", "alimtalkSends"]) {
    const db = fakeStore();
    db.data.set(collection + "/" + key, {status:"processing"});
    const sender = transport(db, () => assert.fail("must not submit"));
    await assert.rejects(sender.post(), /prior_or_unknown/);
    assert.equal(sender.calls.length, 0);
  }
});

test("older pending receipts only use exact GET, do not affect current-day counts or retry the sender", async () => {
  const db = fakeStore();
  const old = id => provider(id, {dateCreated:"2026-10-14T01:00:00.000Z"});
  for (const id of ["later", "failure", "unknown"]) {
    db.data.set(receipt(id), {version:1, messageId:id, route:"core", outcome:"accepted", pfId:"",
      templateId:TEMPLATE, groupId:"group-"+id, createdAt:old(id).dateCreated});
  }
  const h = fixture([], [ledger("later"),ledger("failure")], {db, late:[
    old("later"), {...old("failure"),status:"FAILED",statusCode:"3000"}]});
  const result = await h.scheduled();
  assert.equal(result.providerMessageCount, 0);
  assert.deepEqual({...result.followUp}, {resolved:1,failed:1,review:1});
  assert.equal(db.data.get(receipt("unknown")).outcome, "accepted");
  assert.equal(h.urls.length, 4);
  assert.equal(h.emails.length, 1);
});

test("pending lookups rotate after unresolved IDs and past the scan limit without exceeding five GETs", async () => {
  const db = fakeStore();
  const createdAt = "2026-10-14T01:00:00.000Z";
  const ids = Array.from({length: 32}, (_, i) => "late-" + String(i).padStart(2, "0"));
  for (const id of ids) db.data.set(receipt(id), {version:1, messageId:id, route:"core", outcome:"accepted",
    pfId:"", templateId:TEMPLATE, groupId:"group-"+id, createdAt});
  const run = async () => {
    const h = fixture([], [ledger(ids[31])], {db, late:[provider(ids[31], {dateCreated:createdAt})]});
    const result = await h.scheduled();
    assert.ok(result.followUp.review);
    const queried = h.urls.map(url => url.searchParams.get("messageId")).filter(Boolean);
    assert.ok(queried.length <= 5);
    return queried;
  };
  const seen = [];
  for (let i=0; i<7; i++) seen.push(...await run());
  assert.deepEqual(seen, ids);
  assert.equal(db.data.get(receipt(ids[31])).outcome, "delivered");
  assert.deepEqual(await run(), ids.slice(0,5));
});

test("the claim does not authorize a late POST and the operator context is never transmitted", async () => {
  const db = fakeStore();
  let time = instant;
  const transact = db.runTransaction;
  db.runTransaction = async fn => {
    const result = await transact(fn);
    time = Date.parse("2026-10-16T14:00:00Z");
    return result;
  };
  const late = transport(db, () => assert.fail("quiet hours"), () => time);
  await assert.rejects(late.post());
  assert.equal(late.calls.length, 0);
  assert.equal(db.data.size, 1);
  const ok = transport(fakeStore(), () => ({messageList:[manual("ok")]}));
  await ok.post();
  assert.doesNotMatch(ok.calls[0].body, /manualReceipts|actionKeys|fixed_aaaa|archive-pilates/);
});

test("a second action cannot claim an existing message and an automatic ID collision stays visible", async () => {
  const db = fakeStore();
  const sender = transport(db, () => ({messageList:[manual("id")]}));
  await sender.post();
  const second = await sender.post(["fixed_" + "b".repeat(64)]);
  assert.equal(second.receiptSummary.review, 1);
  assert.equal(db.data.get(receipt("id")).outcome, "accepted");
  const result = await fixture([manual("id")], [ledger("id",{templateCode:kakao.templateId})], {db}).scheduled();
  assert.deepEqual(missingIds(result), ["id"]);
});

test("pagination conflicts, stalled tokens and malformed success status cannot produce a clean audit", async () => {
  const page = {rows:[provider("id")],nextKey:"again"};
  await assert.rejects(fixture([], [], {pages:[page,page]}).audit(), /stalled/);
  await assert.rejects(fixture([], [], {pages:[page,{rows:[provider("id",{groupId:"conflict"})]}]}).audit(), /conflict/);
  assert.equal((await fixture([provider("id",{statusCode:""})]).audit()).reviewCount, 1);
});

function recoveryFixture() {
  const db = fakeStore();
  const auto = Array.from({length:6}, (_,i) => provider("auto" + i, {kakaoOptions:{templateId:TEMPLATE,pfId:"channel"}}));
  const sends = auto.map(row=>ledger(row.messageId));
  sends.forEach((row,i) => db.data.set("alimtalkSends/autokey" + i, row));
  const messages = [...auto, manual("standalone")];
  const recover = (approvedDigest, overrides = {}) => reconcileManualAlimtalk({
    db, day:AUDIT_DATE, expectedCount:7, messageId:"standalone", actionKey:key,
    verifyAction: async row => row.to === target && row.kakaoOptions.templateId === kakao.templateId,
    get: async (path,method) => {
      assert.equal(method, "GET");
      assert.ok(path.startsWith("/messages/v4/list?"));
      return {messageList:Object.fromEntries(messages.map(row=>[row.messageId,row]))};
    }, approvedDigest, now:()=>instant+10000, ...overrides,
  });
  return {db, recover, sends, messages};
}

test("isolated manual receipt: review 7:6, create only once, independent audit twice, no replay", async () => {
  const {db,recover,sends,messages} = recoveryFixture();
  const before = await recover();
  assert.equal(before.matched,6);
  assert.equal(db.writes,0);
  const results = await Promise.all([recover(before.reviewDigest),recover(before.reviewDigest)]);
  assert.deepEqual(results.map(r=>r.inserted),[1,0]);
  for(let n=0;n<2;n++){
    const audit = await fixture(messages,sends,{db}).audit();
    assert.equal(audit.ledgerMessageCount,7);
    assert.deepEqual(missingIds(audit),[]);
  }
  assert.equal(db.writes,1);
  const saved = db.data.get(receipt("standalone"));
  assert.equal(saved.route,"manual_readback");
  assert.equal(saved.acceptedAt,undefined);
  assert.doesNotMatch(JSON.stringify(saved),/01000000000|fixed_aaaa|variables|phone|memberId/);
  const sender = transport(db,()=>assert.fail("must not replay"));
  await assert.rejects(sender.post(),/prior_or_unknown/);
  assert.equal(sender.calls.length,0);
});

test("provider acceptance followed by storage failure: recover by exact GET only, preserve original fence", async () => {
  const {db,recover,messages} = recoveryFixture();
  db.fail=receipt("standalone");
  const sender=transport(db,()=>({messageList:[messages.at(-1)]}));
  assert.equal((await sender.post()).receiptSummary.review,1);
  db.fail=null;
  const plan = await recover();
  assert.equal((await recover(plan.reviewDigest)).inserted,1);
  await assert.rejects(sender.post(),/prior_or_unknown/);
  assert.equal(sender.calls.length,1);
});

test("correction refuses different ID set, unverified action, SMS fallback, inconsistent owner or nonterminal",async()=>{
  for(const change of [
    x=>x.messages.pop(), x=>x.messages[0].messageId="swapped",
    x=>x.messages.at(-1).replacement=true, x=>x.messages.at(-1).replacements=["SMS"],
    x=>x.messages.at(-1).type="SMS", x=>x.messages.at(-1).status="SENDING",
    x=>x.messages.at(-1).to="01000000001", x=>x.messages.at(-1).groupId="other",
    x=>x.sends[0].status="failed", x=>x.sends[0].solapiMessageId="standalone",
    x=>x.db.data.set("alimtalkSends/bad",ledger("standalone")),
  ]){
    const x=recoveryFixture(), plan=await x.recover();
    change(x);
    await assert.rejects(x.recover(plan.reviewDigest),/receipt_/);
    assert.equal(x.db.writes,0);
  }
});
