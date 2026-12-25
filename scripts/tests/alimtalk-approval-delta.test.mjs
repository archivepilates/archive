import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import vm from "node:vm";
import test from "node:test";

const root = new URL(
  "../../firebase/kangsain-functions/functions/",
  import.meta.url,
);
let ts;
try {
  ts = createRequire(new URL("package.json", root))("typescript");
} catch {
  ts = createRequire(
    resolve(
      process.env.ALIMTALK_TEST_RUNTIME ||
        "/Users/archivepilates/dev/archive-in-runtime",
      "firebase/kangsain-functions/functions/package.json",
    ),
  )("typescript");
}
const code = new Map();
const clone = (value) =>
  Array.isArray(value)
    ? Array.from(value, clone)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value).map(([key, entry]) => [key, clone(entry)]),
        )
      : value;
const DATE = "2026-09-30";
const NOW = Date.parse(`${DATE}T12:00:00+09:00`);
class HarnessDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW;
  }
}
const ROOT_ID = `5330_${DATE}`;
const approvalPath = (id = ROOT_ID) => `alimtalkSendApprovals/${id}`;
const candidatePath = (id) => `alimtalkCandidates/${id}`;

function candidate(id = "1", patch = {}) {
  return {
    candidateId: `candidate-${id}`,
    studioId: "5330",
    memberId: `member-${id}`,
    memberName: `Synthetic ${id}`,
    memberPhone: `010${String(id).padStart(8, "0")}`,
    type: "ticket_expiring",
    status: "candidate",
    templateCode: "SYNTHETIC_TEMPLATE",
    title: "Synthetic",
    reason: "Synthetic",
    sourceDate: DATE,
    payload: { ticketName: "Synthetic ticket", expiresAt: "2026-10-10" },
    attempts: 0,
    maxAttempts: 2,
    lastError: null,
    createdAt: 1,
    updatedAt: { value: 1, isEqual(other) { return this.value === other?.value; } },
    ...patch,
  };
}
const ten = () =>
  Array.from({ length: 10 }, (_, i) => candidate(String(i + 1)));
const reservation = (item) => ({
  ...item, type: "reservation_open",
  candidateId: `reservation_open_${item.memberId}_2026-10-05`,
  payload: { memberName: item.memberName, reservationStartDate: "2026-10-05", reservationEndDate: "2026-10-11",
    reservationWeek: "10/5~11", weekLabel: "10/5~11", activeTicketNames: "Synthetic group" },
});

// Optimistic transactions intentionally interleave. A conflicting read replays the
// whole callback, and aborted writes never escape. No Firebase SDK is loaded.
function syntheticDb() {
  const values = new Map();
  const versions = new Map();
  const writes = [];
  let conflicts = 0;
  let beforeCommit;
  const seed = (key, value) => {
    if (value === undefined) values.delete(key);
    else values.set(key, clone(value));
    versions.set(key, (versions.get(key) || 0) + 1);
  };
  const snap = (key) => ({
    id: key.split("/").at(-1),
    exists: values.has(key),
    data: () => clone(values.get(key)),
  });
  const write = (kind, ref, value, options) => {
    if (kind === "create")
      assert.ok(!values.has(ref.path), `create conflict: ${ref.path}`);
    if (kind === "update")
      assert.ok(values.has(ref.path), `update missing: ${ref.path}`);
    seed(
      ref.path,
      options?.merge || kind === "update"
        ? { ...values.get(ref.path), ...clone(value) }
        : value,
    );
    writes.push({ kind, path: ref.path, value: clone(value) });
  };
  const ref = (path) => ({
    path,
    get: async () => snap(path),
    update: async (value) => write("update", { path }, value),
    set: async (value, options) => write("set", { path }, value, options),
  });
  const collection = (name, filters = [], cap = Infinity) => ({
    doc: (id) => ref(`${name}/${id}`),
    where: (key, op, value) => {
      assert.ok(op === "==" || op === "in");
      return collection(name, [...filters, [key, value, op]], cap);
    },
    limit: (n) => collection(name, filters, n),
    get: async () => { const docs = [...values]
        .filter(
          ([key, value]) =>
            key.startsWith(`${name}/`) &&
            filters.every(([field, expected, op]) => op === "in" ? expected.includes(value[field]) : value[field] === expected),
        )
        .slice(0, cap).map(([key]) => snap(key)); return {docs,size:docs.length};
    },
  });
  const db = {
    collection,
    doc: ref,
    async runTransaction(callback) {
      for (let attempt = 0; attempt < 30; attempt++) {
        const reads = new Map();
        const staged = [];
        const result = await callback({
          get: async (ref) => {
            assert.equal(
              staged.length,
              0,
              "Firestore reads must precede writes",
            );
            if (!ref.path) {
              const { docs } = await ref.get();
              for (const doc of docs) {
                const path = candidatePath(doc.id);
                reads.set(path, versions.get(path) || 0);
              }
              return { docs, size: docs.length };
            }
            reads.set(ref.path, versions.get(ref.path) || 0);
            return snap(ref.path);
          },
          getAll: async (...refs) => refs.map(ref => {
            assert.equal(staged.length, 0);
            reads.set(ref.path, versions.get(ref.path) || 0);
            return snap(ref.path);
          }),
          create: (ref, value) => staged.push(["create", ref, value]),
          update: (ref, value) => staged.push(["update", ref, value]),
          set: (ref, value, options) =>
            staged.push(["set", ref, value, options]),
        });
        if (beforeCommit) {
          const hook = beforeCommit;
          beforeCommit = undefined;
          hook(staged);
        }
        if (
          [...reads].some(
            ([key, version]) => (versions.get(key) || 0) !== version,
          )
        ) {
          conflicts++;
          continue;
        }
        staged.forEach((args) => write(...args));
        return result;
      }
      throw new Error("Synthetic transaction retries exhausted");
    },
  };
  return {
    db,
    seed,
    get: (key) => clone(values.get(key)),
    writes,
    all: () => [...values].map(([key, value]) => [key, clone(value)]),
    get conflicts() {
      return conflicts;
    },
    onCommit: (hook) => {
      beforeCommit = hook;
    },
  };
}

function harness(options = {}) {
  const store = syntheticDb();
  const mails = [];
  let processCalls = 0;
  let rebuilt = [];
  let stamp = 0;
  const exports = new Map();
  const guards = {
    autoSendabilityIssue: options.autoIssue || (async () => ""),
    privateSurveySendabilityIssue: options.privateIssue || (async () => ""),
    renewalCandidateSendabilityIssue: options.renewalIssue || (async () => ""),
    longAbsenceCandidateSendabilityIssue:
      options.longAbsenceIssue || (async () => ""),
  };
  const stubs = {
    "node:crypto": { createHash, randomBytes },
    "firebase-functions": { logger: { info() {}, warn() {} } },
    "../config/constants": { DEFAULT_STUDIO_ID: "5330", REGION: "synthetic" },
    "../config/firebase": { db: store.db },
    "../firestore/refs": {
      refs: {
        alimtalkCandidate: (id) =>
          store.db.collection("alimtalkCandidates").doc(id),
        alimtalkCandidates: () => store.db.collection("alimtalkCandidates"),
        alimtalkSend: (id) => store.db.collection("alimtalkSends").doc(id),
        memberProfile: (id) => store.db.collection("memberProfiles").doc(id),
      },
    },
    "../utils/date": {
      todayKst: () => DATE,
      addDays: (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10),
      nowTimestamp: () => ({ value: ++stamp, toMillis: () => HarnessDate.now(), isEqual(other) { return this.value === other?.value; } }),
    },
    "../google/driveDocsMailer": {
      sendAlimtalkLogEmail: async (input) => {
        if (options.emailFailure?.())
          throw new Error("Synthetic email failure");
        mails.push(clone(input));
      },
    },
    "./ticketNoticeNativeGuard": {
      ticketNoticeProof: async (row,age) => options.nativeProof ? options.nativeProof(row,age) : {nativeMemberId:row.memberId,userTicketId:row.payload?.userTicketId || row.candidateId},
      screenNativeTicketNotices: async rows => { const selected=options.nativeProof ? rows.filter(row=>options.nativeProof(row,900000)) : rows; return {selected,held:new Set(rows.filter(row=>!selected.includes(row)).map(row=>row.candidateId)),identities:new Map()}; },
    },
    "./ticketNoticeNativeEvidence": { nativeTicketNoticeKey: (row,proof) => JSON.stringify([row.studioId,row.sourceDate,proof.nativeMemberId,proof.userTicketId]) },
    "./eligibility": guards,
    "./privateSurveySendGuard": guards,
    "./renewalSendGuard": guards,
    "./longAbsenceSendGuard": guards,
    "./longAbsenceApprovalGuard": {
      longAbsenceApprovalIssue: guards.longAbsenceCandidateSendabilityIssue,
      longAbsencePreApprovalIssue: guards.longAbsenceCandidateSendabilityIssue,
    },
    "./processAlimtalkQueue": {
      processAlimtalkQueue: async () => {
        processCalls++;
        return { processed: 0, sent: 0, failed: 0, deferred: 0 };
      },
    },
    "./rebuildAlimtalkCandidates": {
      isUnattemptedTicketFactDraft: (row) => row.status === "candidate" && !row.attempts && !row.queuedBy && !row.sentAt,
      rebuildAlimtalkCandidatesForRange: async () => ({
        candidateIds: rebuilt.map((item) => item.candidateId),
        candidates: rebuilt.length,
      }),
    },
    "./dailyCandidateSelection": {
      selectDailyAlimtalkCandidates: (selected) => ({
        selected,
        suppressed: [],
      }),
    },
    "./instructorLessonSampleApproval": {
      splitInstructorLessonCandidates: (other) => ({
        other,
        instructorLesson: [],
      }),
      prepareInstructorLessonSampleApprovals: async () => ({}),
    },
  };
  function load(name) {
    if (exports.has(name)) return exports.get(name);
    if (!code.has(name)) {
      code.set(
        name,
        ts.transpileModule(
          readFileSync(new URL(`src/alimtalk/${name}.ts`, root), "utf8"),
          {
            compilerOptions: {
              module: ts.ModuleKind.CommonJS,
              target: ts.ScriptTarget.ES2022,
            },
          },
        ).outputText,
      );
    }
    const module = {};
    exports.set(name, module);
    vm.runInNewContext(
      code.get(name),
      {
        exports: module,
        process: { env: {} },
        Date: HarnessDate,
        Set,
        Map,
        require: (id) => {
          if (id in stubs) return stubs[id];
          if (
            [
              "./approvalPolicy",
              "./dailyAdmission",
              "./approvalStore",
              "./approvalGate",
              "./reservationOpenRecipients",
              "./testRecipients",
              "./ticketNoticePolicy",
            ].includes(id)
          )
            return load(id.slice(2));
          throw new Error(`Forbidden unstubbed import: ${id}`);
        },
      },
      { timeout: 1000 },
    );
    return module;
  }
  const policy = load("approvalPolicy");
  const gate = load("approvalGate");
  const binding = load("approvalStore");
  const queue = load("queueDailyAlimtalk");
  const dispatch = load("../memberSignup/memberDispatchWindow");
  assert.equal(dispatch.memberDispatchWindow().allowed, true);
  // Compile the actual exported claim body, with a closed dependency list. This
  // exercises main's integration without loading any sender/provider module.
  const processorSource = readFileSync(
    new URL("src/alimtalk/processAlimtalkQueue.ts", root),
    "utf8",
  );
  const tree = ts.createSourceFile(
    "process.ts",
    processorSource,
    ts.ScriptTarget.Latest,
    true,
  );
  const claimDeclaration = tree.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === "claimCandidate",
  );
  assert.ok(claimDeclaration, "claimCandidate must exist");
  const nativeHoldingDeclaration = tree.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === "needsNativeHolding",
  );
  assert.ok(nativeHoldingDeclaration, "native holding route must exist");
  const staleDeclaration = tree.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === "isStaleProcessing",
  );
  const staleThresholdDeclaration = tree.statements.find(
    (node) =>
      ts.isVariableStatement(node) &&
      node.declarationList.declarations.some(
        (declaration) => declaration.name.getText(tree) === "PROCESSING_STALE_MS",
      ),
  );
  assert.ok(staleDeclaration, "isStaleProcessing must exist");
  assert.ok(staleThresholdDeclaration, "PROCESSING_STALE_MS must exist");
  const quietHoursDeclaration = tree.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === "quietHoursPatch",
  );
  assert.ok(quietHoursDeclaration, "quietHoursPatch must exist");
  // Extract only the real pure predicate and its constants, never the holding runtime.
  const holdingTree = ts.createSourceFile(
    "holding.ts",
    readFileSync(new URL("src/alimtalk/holdingNoticeQueue.ts", root), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const holdingDeclarations = holdingTree.statements.filter((node) =>
    (ts.isFunctionDeclaration(node) && node.name?.text === "isHoldingNoticeCandidate") ||
    (ts.isVariableStatement(node) && node.declarationList.declarations.some(
      (declaration) => ["record", "HOLDING_NOTICE_TEMPLATE_CODE"].includes(declaration.name.getText(holdingTree)),
    )),
  );
  assert.equal(holdingDeclarations.length, 3, "Holding predicate and both dependencies must exist");
  const claimSource = [staleThresholdDeclaration, staleDeclaration, quietHoursDeclaration, nativeHoldingDeclaration, claimDeclaration]
    .map((node) => node.getText(tree))
    .concat(holdingDeclarations.map((node) => node.getText(holdingTree)))
    .join("\n");
  const claimCode = ts.transpileModule(claimSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const claimExports = {};
  vm.runInNewContext(
    claimCode,
    {
      exports: claimExports,
      db: store.db,
      refs: stubs["../firestore/refs"].refs,
      alimtalkApprovalClaimIssue: binding.alimtalkApprovalClaimIssue,
      nowTimestamp: stubs["../utils/date"].nowTimestamp,
      Date: HarnessDate,
      todayKst: () => options.today?.() ?? DATE,
      memberDispatchWindow: dispatch.memberDispatchWindow,
      candidateDispatchWindow: async (candidate) => {
        // This harness covers ordinary approval claims; meal exceptions have their own suite.
        assert.equal(candidate.payload?.quietHoursTestCampaign, undefined);
        return dispatch.memberDispatchWindow();
      },
      MEMBER_DISPATCH_WINDOW_POLICY: dispatch.MEMBER_DISPATCH_WINDOW_POLICY,
      randomBytes,
      ALIMTALK_TEMPLATES: { long_absence: { code: "synthetic-long-absence" } },
      isTicketFactNotice: (type) => ["ticket_expiring","remaining_low","private_count_low","private_ticket_expiring"].includes(type),
      ticketNoticeProof: stubs["./ticketNoticeNativeGuard"].ticketNoticeProof, NATIVE_TRANSPORT_AGE_MS:120000,
      isTicketExpiryNotice: (type) => type === "ticket_expiring" || type === "private_ticket_expiring",
      isMembershipWelcomeCandidate: (item) =>
        item.type === "membership_welcome",
      MEMBERSHIP_AUTOMATION_SETTINGS: "syntheticSettings/membership",
      MEMBERSHIP_CONTRACT_COLLECTION: "syntheticContracts",
      membershipAutomationEnabled: (settings) => settings?.enabled === true,
      membershipWelcomeClaimIssue: () => "",
      membershipWelcomeReadbackIssue: (source) =>
        source?.verified === true ? "" : "synthetic source not verified",
    },
    { timeout: 1000 },
  );
  return {
    store,
    mails,
    policy,
    gate,
    recipients: load("reservationOpenRecipients"),
    binding,
    queue,
    claim: claimExports.claimCandidate,
    get processCalls() {
      return processCalls;
    },
    seedCandidates(items) {
      items.forEach((item) => {
        store.seed(candidatePath(item.candidateId), item);
        if (item.type === "reservation_open" && !store.get(`memberProfiles/${item.memberId}`))
          store.seed(`memberProfiles/${item.memberId}`, {
            memberId: item.memberId, studioId: item.studioId, name: item.memberName, phone: item.memberPhone,
          });
      });
    },
    rebuild(items) {
      rebuilt = items;
      this.seedCandidates(items);
    },
    require: (candidates, approvalScope = "daily") => {
      if (approvalScope === "daily") candidates.forEach(item => store.seed(candidatePath(item.candidateId), item));
      return gate.requireApprovalForLargeAlimtalkBatch({
        studioId: "5330",
        today: DATE,
        candidates,
        approvalScope,
      });
    },
    approve(id = ROOT_ID) {
      store.seed(approvalPath(id), {
        ...store.get(approvalPath(id)),
        status: "approved",
      });
    },
    issue: (candidate, today = DATE) =>
      store.db.runTransaction((tx) =>
        binding.alimtalkApprovalClaimIssue(tx, candidate, today),
      ),
    bind: (candidate, today = DATE) => ({
      ...candidate,
      ...binding.approvalCandidateBinding(candidate, today),
    }),
    async handler(method, id = ROOT_ID, token) {
      if (!token) {
        const url = mails
          .find((mail) => mail.body.includes(`id=${encodeURIComponent(id)}&`))
          ?.body.split("\n")
          .at(-1);
        token = new URL(url).searchParams.get("token");
      }
      const response = {
        statusCode: 0,
        body: "",
        status(code) {
          this.statusCode = code;
          return this;
        },
        send(body) {
          this.body = body;
          return this;
        },
      };
      await gate.approveAlimtalkBatchHandler(
        { method, query: { id, token } },
        response,
      );
      return response;
    },
  };
}

test("nine admissions and one addition freeze only the tenth, without re-approving the first nine", async () => {
  const h = harness();
  assert.equal((await h.require(ten().slice(0, 9))).required, false);
  assert.equal(h.store.get(approvalPath()), undefined);
  assert.equal(h.mails.length, 0);
  const result = await h.require(ten());
  assert.equal(result.required, true);
  assert.equal(result.approved, false);
  assert.equal(h.store.get(approvalPath()).candidateCount, 1);
  assert.equal(h.store.get(approvalPath()).dailyCount, 10);
  assert.equal(h.mails.length, 1);
  assert.match(h.mails[0].subject, /당일 누적 10건 · 이번 승인 1건/);
  assert.equal((await h.require([candidate("1")])).approved, true);
  assert.equal((await h.require([candidate("10")])).approved, false);
  assert.equal(h.mails.length, 1);
});

test("8 plus 2 holds the entire new batch; an earlier queued target alone keeps its exact grant", async () => {
  const h = harness();
  h.rebuild(ten().slice(0,8));
  assert.equal((await h.queue.queueDailyAlimtalkCandidates()).queued, 8);
  const small = h.store.get(candidatePath("candidate-1"));
  const next = await h.require(ten().slice(8));
  assert.equal(next.pendingCandidateIds.length, 2);
  assert.equal(await h.issue(small), "");
  assert.equal(await h.issue(small, "2026-10-01"), "approval_binding_invalid");
  assert.equal(await h.issue({...small, candidateId:"other"}), "approval_snapshot_not_approved");
  assert.equal(await h.issue({...small, payload:{}}), "approval_snapshot_changed");
  assert.equal((await h.claim(small)).status, "processing");
  assert.equal(await h.claim(small), null);
  assert.equal((await h.require([candidate("11")])).approved, false);
  assert.match(h.mails[1].subject, /당일 누적 11건 · 이번 승인 1건/);
});

test("two competing ticks cannot both use the ninth slot or count retries twice", async () => {
  const h=harness();
  await h.require(ten().slice(0,8));
  const results=await Promise.all([h.require([candidate("9")]), h.require([candidate("10")])]);
  assert.equal(results.flatMap(r=>r.allowedCandidateIds).length,1);
  assert.equal(results.flatMap(r=>r.pendingCandidateIds).length,1);
  assert.ok(h.store.conflicts>0);
  await h.require(ten());
  assert.equal(h.mails.length,1);
  assert.equal(h.store.get(approvalPath()).dailyCount,10);
});

test("daily 3 + 1 + 2 late receipts auto-queue once; a previous pending request stays pending", async () => {
  const h = harness();
  const old=candidate("prior");
  h.store.seed(approvalPath(),{approvalId:ROOT_ID,studioId:"5330",sourceDate:DATE,status:"pending",emailSentAt:1,
    snapshotVersion:1,targets:[{candidateId:old.candidateId,snapshotKey:h.policy.alimtalkApprovalSnapshotKey(old),status:"included"}]});
  h.seedCandidates([old,...ten().slice(0,3)]);
  await h.queue.prepareLateVerifiedTicketNoticeApprovals();
  for(const add of [[4],[5,6]]) {
    h.seedCandidates(add.map(id=>candidate(String(id),{type:"long_absence"})));
    await h.queue.prepareLateVerifiedLongAbsenceApprovals();
  }
  await h.queue.prepareLateVerifiedLongAbsenceApprovals();
  for (let i=1;i<=6;i++) {
    const row=h.store.get(candidatePath("candidate-"+i));
    assert.equal(row.status,"queued");
    assert.equal(row.approvalGateMode,"below_threshold");
    assert.equal(await h.issue(row),"");
  }
  assert.equal(h.store.get(candidatePath(old.candidateId)).status,"candidate");
  assert.equal(h.store.get(approvalPath()).status,"pending");
  assert.equal(h.mails.length,0);
});

test("a native issuance already admitted cannot be admitted again under another ID", async () => {
  const h=harness();
  const one=candidate("single",{payload:{userTicketId:"same"}});
  await h.require([one]);
  for(const row of [{...one, candidateId:"alias"}, {...one, payload:{...one.payload, count:"1"}},
    {...one,candidateId:"new", type:"remaining_low"}]) {
    assert.equal((await h.require([row])).allowedCandidateIds.length,0);
  }
  assert.equal(h.mails.length,0);
});

test("17 unverified at 11:30 do not spend capacity; late 3 plus 1 queue without email", async () => {
  let verified = false;
  const h = harness({
    nativeProof: row => verified && ["member-1","member-2","member-3"].includes(row.memberId)
      ? {nativeMemberId:row.memberId,userTicketId:row.candidateId} : undefined,
    longAbsenceIssue: async () => verified ? "" : "unverified",
  });
  h.rebuild([...Array.from({length:16},(_,i)=>candidate(String(i+1))),candidate("17",{type:"long_absence"})]);
  assert.equal((await h.queue.queueDailyAlimtalkCandidates()).queued,0);
  assert.equal(h.store.get(approvalPath()+"/dailyAdmission/v1"),undefined);
  verified=true;
  await h.queue.prepareLateVerifiedTicketNoticeApprovals();
  await h.queue.prepareLateVerifiedLongAbsenceApprovals();
  assert.equal(h.mails.length,0);
  assert.equal(h.store.get(approvalPath()+"/dailyAdmission/v1").targets.length,4);
  for (const i of [1,2,3,17]) assert.equal(h.store.get(candidatePath("candidate-"+i)).status,"queued");
});

test("daily admission cannot be substituted by another studio/day, missing journal or cancellation", async () => {
  const h=harness();
  const c=candidate("only");
  h.rebuild([c]);
  await h.queue.queueDailyAlimtalkCandidates();
  const row=h.store.get(candidatePath(c.candidateId));
  const path=approvalPath()+"/dailyAdmission/v1";
  const journal=h.store.get(path);
  h.store.seed(path,{...journal,rootId:"foreign"});
  await assert.rejects(h.issue(row),/daily_admission_invalid/);
  h.store.seed(path,undefined);
  assert.equal(await h.issue(row),"approval_snapshot_not_approved");
  h.store.seed(path,journal);
  h.store.seed(approvalPath(),{status:"approved",snapshotVersion:1,targets:[{...journal.targets[0],status:"cancelled"}]});
  assert.equal(await h.issue(row),"approval_snapshot_not_approved");
});

test("pending snapshots never expand; even one addition gets a separate approval", async () => {
  const h = harness();
  await h.require(ten());
  const original = h.store.get(approvalPath());
  const result = await h.require([...ten(), candidate("11")]);
  const after = h.store.get(approvalPath());
  assert.deepEqual(after.targets, original.targets);
  assert.deepEqual(after.candidateIds, original.candidateIds);
  assert.deepEqual(after.candidateLines, original.candidateLines);
  assert.equal(after.tokenHash, original.tokenHash);
  assert.equal(after.candidateCount, 10);
  assert.equal(after.deltaApprovalIds.length, 1);
  assert.equal(
    h.store.get(approvalPath(after.deltaApprovalIds[0])).candidateCount,
    1,
  );
  assert.equal(result.pendingCandidateIds.length, 11);
});

test("approved targets remain allowed while additions and changed payloads wait", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  const old = h.store.get(approvalPath());
  const changed = candidate("2", { payload: { ticketName: "changed" } });
  const result = await h.require([candidate("1"), candidate("11"), changed]);
  assert.deepEqual(clone(result.allowedCandidateIds), ["candidate-1"]);
  assert.equal(result.approved, false);
  assert.equal(h.store.get(approvalPath()).status, "approved");
  assert.deepEqual(h.store.get(approvalPath()).targets, old.targets);
  assert.equal(await h.issue(h.bind(candidate("1"))), "");
  assert.equal(await h.issue(h.bind(changed)), "approval_snapshot_not_approved");
  const delta = result.pendingApprovalIds[0];
  h.approve(delta);
  assert.equal(await h.issue(h.bind(changed)), "");
});

test("same-ID normalized content retains approval but regenerated IDs require review", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  const normalized = candidate("1", {
    memberPhone: "+82 10-0000-0001",
    payload: { expiresAt: "2026-10-10", ticketName: "Synthetic ticket" },
    updatedAt: 999,
    reviewedByUid: "operator",
    status: "reviewed",
    reason: "changed",
    title: "changed",
  });
  const result = await h.require([normalized]);
  assert.equal(result.approved, true);
  assert.deepEqual(clone(result.allowedCandidateIds), ["candidate-1"]);
  const regenerated = { ...normalized, candidateId: "new-id" };
  const review = await h.require([regenerated]);
  assert.equal(review.approved, false);
  assert.deepEqual(clone(review.allowedCandidateIds), []);
  assert.deepEqual(clone(review.pendingCandidateIds), ["new-id"]);
  assert.equal(
    await h.issue({
      ...regenerated,
      ...h.binding.approvalCandidateBinding(regenerated, DATE),
    }),
    "approval_snapshot_not_approved",
  );
  assert.equal(h.store.get(approvalPath()).deltaApprovalIds, undefined);
});

test("recipient, template, source action/date and every payload field remain bound", () => {
  const { policy } = harness();
  const base = candidate();
  for (const patch of [
    { memberId: "other" },
    { memberName: "Other" },
    { memberPhone: "01099999999" },
    { templateCode: "OTHER" },
    { type: "remaining_low" },
    { sourceDate: "2026-10-01" },
    { sourceActionKey: "changed-event" },
    { studioId: "other" },
    { payload: { ...base.payload, unknownFutureVariable: "new-content" } },
  ]) {
    assert.notEqual(
      policy.alimtalkApprovalSnapshotKey(base),
      policy.alimtalkApprovalSnapshotKey({ ...base, ...patch }),
    );
  }
});

test("overlapping concurrent requests isolate additions exactly once after transaction retry", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  await Promise.all([
    h.require([candidate("1"), candidate("11"), candidate("12")]),
    h.require([candidate("1"), candidate("12"), candidate("13")]),
  ]);
  const ids = h.store.get(approvalPath()).deltaApprovalIds;
  const targets = ids.flatMap((id) => h.store.get(approvalPath(id)).targets);
  assert.equal(targets.length, 3);
  assert.equal(new Set(targets.map((target) => target.snapshotKey)).size, 3);
  assert.ok(h.store.conflicts > 0);
  assert.equal(await h.issue(h.bind(candidate("1"))), "");
  assert.equal(
    await h.issue(h.bind(candidate("12"))),
    "approval_snapshot_not_approved",
  );
});

test("concurrent first gates and duplicate requests never rewrite snapshots or email twice", async () => {
  const h = harness();
  await Promise.all([
    h.require(ten()),
    h.require([...ten(), candidate("11")]),
    h.require(ten()),
  ]);
  const docs = h.store
    .all()
    .filter(([path]) => path.startsWith("alimtalkSendApprovals/"));
  const targets = docs.flatMap(([, doc]) => doc.targets);
  assert.equal(targets.length, 11);
  assert.equal(new Set(targets.map((target) => target.snapshotKey)).size, 11);
  assert.equal(h.mails.length, docs.length);
});

test("excluded and cancelled targets cannot be revived by regenerated IDs or a delta", async () => {
  for (const status of ["excluded", "cancelled"]) {
    const h = harness();
    await h.require(ten());
    h.approve();
    const root = h.store.get(approvalPath());
    root.targets[0].status = status;
    h.store.seed(approvalPath(), root);
    const regenerated = candidate("1", { candidateId: "regenerated" });
    const result = await h.require([regenerated]);
    assert.equal(result.allowedCandidateIds.length, 0);
    assert.equal(h.store.get(approvalPath()).deltaApprovalIds, undefined);
    assert.equal(await h.issue(h.bind(regenerated)), "approval_snapshot_not_approved");
    assert.equal(await h.issue(h.bind(candidate("1"))), "approval_snapshot_not_approved");
  }
});

test("legacy ID-only approval is not silently upgraded from mutable candidate records", async () => {
  const h = harness();
  h.store.seed(approvalPath(), {
    approvalId: ROOT_ID,
    studioId: "5330",
    sourceDate: DATE,
    candidateIds: ["candidate-1"],
    candidateCount: 1,
    status: "approved",
    tokenHash: "old",
  });
  assert.equal(await h.issue(candidate("1")), "approval_legacy_binding_required");
  assert.equal(await h.issue(h.bind(candidate("1"))), "approval_snapshot_not_approved");
  const result = await h.require([candidate("1")]);
  assert.equal(result.approved, false);
  assert.equal(h.store.get(approvalPath()).snapshotVersion, undefined);
  assert.equal(result.pendingApprovalIds.length, 1);
  h.approve(result.pendingApprovalIds[0]);
  assert.equal(await h.issue(h.bind(candidate("1"))), "");
  assert.equal(await h.issue(candidate("1")), "approval_legacy_binding_required");
});

test("GET is read-only; POST confirms only the requested snapshot", async () => {
  const h = harness();
  h.seedCandidates([...ten(), candidate("11")]);
  await h.require(ten());
  const delta = (await h.require([candidate("11")])).pendingApprovalIds[0];
  const before = h.store.writes.length;
  const preview = await h.handler("GET");
  assert.equal(preview.statusCode, 200);
  assert.match(preview.body, /method="post"/);
  assert.equal(h.store.writes.length, before);
  assert.equal(h.processCalls, 0);
  assert.equal((await h.handler("POST")).statusCode, 200);
  assert.equal(h.store.get(approvalPath()).status, "approved");
  assert.equal(h.store.get(approvalPath(delta)).status, "pending");
  assert.equal(h.store.get(candidatePath("candidate-1")).status, "queued");
  assert.equal(h.store.get(candidatePath("candidate-11")).status, "candidate");
});

test("approval callback queues only original eligible IDs, not regenerated, removed, skipped or changed candidates", async () => {
  const h = harness({
    autoIssue: async (item) =>
      item.memberId === "member-3" ? "excluded member" : "",
    privateIssue: async (item) =>
      item.memberId === "member-4" ? "cancelled source" : "",
    renewalIssue: async (item) =>
      item.memberId === "member-5" ? "removed ticket" : "",
  });
  await h.require(ten());
  for (const id of ["1", "7", "9", "10"]) h.store.seed(candidatePath(`candidate-${id}`), undefined);
  h.seedCandidates([
    candidate("1", { candidateId: "regenerated" }),
    candidate("2", { status: "skipped" }),
    candidate("3"),
    candidate("4"),
    candidate("5"),
    candidate("6", { payload: { changed: "yes" } }),
    candidate("8"),
  ]);
  assert.equal((await h.handler("POST")).statusCode, 200);
  const queued = h.store
    .all()
    .filter(
      ([path, doc]) =>
        path.startsWith("alimtalkCandidates/") && doc.status === "queued",
    );
  assert.deepEqual(
    queued.map(([path]) => path),
    [candidatePath("candidate-8")],
  );
  assert.equal(h.store.get(candidatePath("regenerated")).status, "candidate");
  assert.equal(h.store.get(candidatePath("candidate-7")), undefined);
});

test("regression: repeated approval POSTs cannot queue alternate IDs or double-claim the original snapshot", async () => {
  const h = harness();
  await h.require(ten());
  h.seedCandidates([
    candidate("1"),
    candidate("1", { candidateId: "regenerated" }),
  ]);
  assert.equal((await h.handler("POST")).statusCode, 200);
  assert.equal((await h.handler("POST")).statusCode, 200);
  const original = h.store.get(candidatePath("candidate-1"));
  const alternate = h.store.get(candidatePath("regenerated"));
  assert.equal(original.status, "queued");
  assert.equal(alternate.status, "candidate");
  const claims = await Promise.all([
    h.claim(original),
    h.claim(original),
    h.claim(alternate),
  ]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(claims.find(Boolean).candidateId, original.candidateId);
  assert.equal(claims.find(Boolean).status, "processing");
  assert.ok(h.store.conflicts > 0);

  // An independently queued alternate must also fail at the actual claim boundary.
  const bypass = {
    ...alternate,
    status: "queued",
    ...h.binding.approvalCandidateBinding(alternate, DATE),
  };
  h.seedCandidates([bypass]);
  assert.equal(await h.claim(bypass), null);
  assert.equal(h.store.get(candidatePath(bypass.candidateId)).status, "reviewed");
});

test("regression: skipping an original target cannot resurrect it through a regenerated ID", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  const frozenTargets = h.store.get(approvalPath()).targets;
  h.seedCandidates([
    candidate("1", { status: "skipped", reasonCode: "operator_cancelled" }),
    candidate("1", { candidateId: "regenerated" }),
  ]);
  assert.equal((await h.handler("POST")).statusCode, 200);
  assert.equal(h.store.get(candidatePath("candidate-1")).status, "skipped");
  const regenerated = h.store.get(candidatePath("regenerated"));
  assert.equal(regenerated.status, "candidate");
  assert.equal(await h.claim(regenerated), null);
  const review = await h.require([regenerated]);
  assert.equal(review.approved, false);
  assert.deepEqual(clone(review.allowedCandidateIds), []);
  assert.deepEqual(clone(review.pendingCandidateIds), ["regenerated"]);
  assert.deepEqual(h.store.get(approvalPath()).targets, frozenTargets);
});

test("regression: legacy unbound queued candidates require review regardless of the batch date or status", async () => {
  for (const status of ["pending", "approved", "missing"]) {
    const h = harness();
    const oldId = "5330_2026-09-29";
    const item = candidate("old", {
      type: "new_member",
      sourceDate: "2026-09-28",
      status: "queued",
      queuedBy: "operator",
    });
    if (status !== "missing") {
      h.store.seed(approvalPath(oldId), {
        approvalId: oldId,
        studioId: "5330",
        sourceDate: "2026-09-29",
        status,
        candidateIds: [item.candidateId],
        candidateCount: 1,
        tokenHash: "legacy",
      });
    }
    h.seedCandidates([item]);
    const issue = await h.issue(item);
    assert.equal(issue, "approval_legacy_binding_required", `unbound legacy ${status} batch must fail closed`);
    assert.equal(await h.claim(item), null);
    const saved = h.store.get(candidatePath(item.candidateId));
    assert.equal(saved.status, "reviewed");
    assert.equal(saved.reasonCode, issue);
    assert.equal(saved.attempts, 0);
    assert.equal(h.processCalls, 0);
    assert.equal(h.mails.length, 0);
  }
});

test("daily queue keeps old approved targets flowing while its one new target waits", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  h.rebuild([candidate("1"), candidate("11")]);
  const result = await h.queue.queueDailyAlimtalkCandidates({ today: DATE });
  assert.equal(result.queued, 1);
  assert.equal(result.blocked, 1);
  assert.equal(
    h.store.get(candidatePath("candidate-1")).approvalGateId,
    ROOT_ID,
  );
  assert.equal(h.store.get(candidatePath("candidate-11")).status, "candidate");
});

test("reservation-open does not add to a live approval cohort or touch daily approvals", async () => {
  const h = harness();
  const items = ten().map(reservation);
  const result = await h.require(items, "reservation_open");
  h.approve(result.approvalId);
  const extra = reservation(candidate("11"));
  h.rebuild([items[0], extra]);
  await assert.rejects(h.queue.queueReservationOpenAlimtalkCandidates({ today: DATE }), /existing_cohort_review/);
  assert.equal(h.mails.length, 1);
  assert.equal(h.store.get(approvalPath()), undefined);
  assert.equal(await h.issue(h.bind(extra)), "approval_snapshot_not_approved");
});

test("reservation opening replaces a cancelled duplicate snapshot once; old link never queues", async () => {
  const h = harness();
  const rows = [...ten().map(reservation), reservation(candidate("11", { memberId: "excel_member-11" }))];
  const duplicate = { ...rows[0], candidateId: "reservation_open_excel_old_2026-10-05", memberPhone: "+82-10-0000-0001" };
  const all = [duplicate, ...rows], root = h.policy.alimtalkApprovalId("5330", DATE, "reservation_open");
  const token = "synthetic-old-bearer";
  const original = all.map(row => ({ candidateId: row.candidateId, status: "included", snapshotKey: h.policy.alimtalkApprovalSnapshotKey(row) }));
  h.seedCandidates(all);
  h.store.seed(approvalPath(root), { approvalId: root, studioId: "5330", sourceDate: DATE, approvalScope: "reservation_open",
    status: "pending", snapshotVersion: 1, tokenHash: createHash("sha256").update(token).digest("hex"), targets: original });
  assert.equal((await h.handler("POST", root, token)).statusCode, 409);
  h.store.seed(approvalPath(root), { ...h.store.get(approvalPath(root)), status: "cancelled", tokenHash: "",
    cancellationReason: "reservation_open_duplicate_recipients" });
  assert.equal((await h.handler("POST", root, token)).statusCode, 403);
  const request = () => h.gate.requireApprovalForLargeAlimtalkBatch({
    studioId: "5330", today: DATE, candidates: all, approvalScope: "reservation_open",
    reservationOpenReplacement: { oldApprovalId: root, expectedCount: rows.length },
  });
  h.store.seed(`alimtalkSends/${duplicate.candidateId}`, { status: "failed" });
  await assert.rejects(request(), /replacement_send_history/);
  h.store.seed(`alimtalkSends/${duplicate.candidateId}`, undefined);
  const result = await request();
  assert.equal(result.approved, false);
  assert.equal(result.pendingCandidateIds.length, rows.length);
  assert.equal(result.emailed, true);
  assert.equal(h.mails.length, 1);
  assert.equal(h.processCalls, 0);
  assert.deepEqual(h.store.get(approvalPath(root)).targets, original);
  assert.equal(h.store.get(approvalPath(result.approvalId)).candidateIds.includes(duplicate.candidateId), false);
  assert.equal(h.store.get(approvalPath(result.approvalId)).candidateIds.includes(rows.at(-1).candidateId), true);
  await assert.rejects(request(), /replacement_scope_review/);
  h.seedCandidates([{ ...rows[0], payload: { ...rows[0].payload, activeTicketNames: "Changed" } }]);
  assert.equal((await h.handler("POST", result.approvalId)).statusCode, 409);
  assert.equal(h.processCalls, 0);
  h.seedCandidates([rows[0]]);
  assert.equal((await h.handler("POST", result.approvalId)).statusCode, 200);
  assert.equal(h.processCalls, 1);
  assert.equal(h.store.get(candidatePath(duplicate.candidateId)).status, "candidate");
  assert.equal(h.store.get(candidatePath(rows[0].candidateId)).status, "queued");
  assert.equal((await h.handler("POST", result.approvalId)).statusCode, 409);
});

test("reservation opening refuses shared phone identities and conflicting message content", async () => {
  const h = harness();
  const rows = ten().map(reservation);
  const shared = { ...rows[1], memberPhone: rows[0].memberPhone };
  await assert.rejects(h.require([rows[0], shared], "reservation_open"), /member_phone_conflict/);
  await assert.rejects(h.require([rows[0], { ...rows[0], memberPhone: rows[1].memberPhone }], "reservation_open"), /member_phone_conflict/);
  const conflict = { ...rows[0], candidateId: "reservation_open_excel_old_2026-10-05",
    payload: { ...rows[0].payload, activeTicketNames: "Ambiguous" } };
  await assert.rejects(h.require([...rows, conflict], "reservation_open"), /content_conflict/);
  assert.equal(h.store.writes.length, 0);
  assert.equal(h.mails.length, 0);
});

test("reservation generation requires bidirectional merge proof to prefer the native profile", () => {
  const h = harness(), keeper = reservation(candidate("1", { memberId: "11" }));
  const alias = { ...keeper, memberId: "excel_1", candidateId: "reservation_open_excel_1_2026-10-05" };
  const documents = [
    { id: keeper.memberId, profile: { memberId: keeper.memberId, name: keeper.memberName, phone: keeper.memberPhone,
      studioId: "5330", mergedMemberIds: [alias.memberId] } },
    { id: alias.memberId, profile: { memberId: alias.memberId, name: alias.memberName, phone: alias.memberPhone,
      studioId: "5330", status: "merged", externalActionEligible: false, canonicalMemberId: keeper.memberId,
      mergedInto: keeper.memberId, memberMerge: { canonicalMemberId: keeper.memberId, strategy: "phone_canonical" } } },
  ];
  const aliases = h.recipients.verifiedReservationOpenProfileAliases(documents, [keeper, alias]);
  assert.equal(h.recipients.selectReservationOpenRecipients([alias, keeper], "5330", DATE, aliases)[0].candidateId, keeper.candidateId);
  assert.throws(() => h.recipients.verifiedReservationOpenProfileAliases(documents, [alias]), /member_merge_review/);
  documents[0].profile.mergedMemberIds = [];
  assert.throws(() => h.recipients.verifiedReservationOpenProfileAliases(documents, [keeper, alias]), /member_merge_review/);
});

test("reservation approval ignores explicitly reference-only rows without treating Excel members as reference-only", async () => {
  const h = harness();
  const reference = reservation(candidate("12", { memberId: "reservation_phone_reference" }));
  const excel = reservation(candidate("13", { memberId: "excel_only_13" }));
  h.seedCandidates([reference, excel]);
  h.store.seed(`memberProfiles/${reference.memberId}`, { memberId: reference.memberId, studioId: "5330",
    status: "reservation_only", profileKind: "reservation_only", sourcePolicy: "booking_history_reference_only",
    externalActionEligible: false });
  const cohort = await h.store.db.runTransaction(tx => h.gate.readReservationOpenCohort(tx, "5330", DATE));
  assert.equal(cohort.length, 1);
  assert.equal(cohort[0].memberId, excel.memberId);
});

test("claims re-read the root: an ungated small batch loses permission when a concurrent gate appears", async () => {
  const h = harness();
  const small = candidate("99");
  assert.equal((await h.require([small])).approved, true);
  await h.require(ten());
  assert.equal(
    await h.issue({
      ...small,
      ...h.binding.approvalCandidateBinding(small, DATE),
      approvalGateMode: "below_threshold",
    }),
    "approval_snapshot_not_approved",
  );
});

test("claim binding rejects content mutation but preserves an old approved target on a later day", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  const approved = {
    ...candidate("1"),
    ...h.binding.approvalCandidateBinding(candidate("1"), DATE),
  };
  assert.equal(await h.issue(approved, "2026-10-01"), "");
  assert.equal(
    await h.issue({ ...approved, payload: { changed: "yes" } }),
    "approval_snapshot_changed",
  );
  assert.equal(
    await h.issue({ ...approved, approvalGateId: "other-studio_2026-09-30" }),
    "approval_binding_invalid",
  );
});

test("candidate cancellation during queue transaction prevents a stale eligible record being queued", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  h.rebuild([candidate("1")]);
  // Install the conflict when eligibility is next checked, after approval selection.
  const nested = h.binding.alimtalkApprovalClaimIssue;
  h.binding.alimtalkApprovalClaimIssue = async (...args) => {
    const issue = await nested(...args);
    h.store.onCommit(() =>
      h.store.seed(
        candidatePath("candidate-1"),
        candidate("1", { status: "skipped" }),
      ),
    );
    return issue;
  };
  const result = await h.queue.queueDailyAlimtalkCandidates({ today: DATE });
  assert.equal(result.queued, 0);
  assert.equal(h.store.get(candidatePath("candidate-1")).status, "skipped");
});

test("ticket-fact template hold stays reviewed with its dedicated reason, never queued", async () => {
  const issue = "수강권 사실 안내 템플릿 검토 대기: synthetic";
  const h = harness({ autoIssue: async () => issue });
  h.rebuild([candidate("1")]);
  const result = await h.queue.queueDailyAlimtalkCandidates({ today: DATE });
  const saved = h.store.get(candidatePath("candidate-1"));
  assert.equal(result.queued, 0);
  assert.equal(saved.status, "reviewed");
  assert.equal(saved.reasonCode, "ticket_fact_template_review");
  assert.equal(saved.lastError, issue);
  assert.equal(h.mails.length, 0);
});

test("a queue decision for stale ticket facts cannot skip a concurrently refreshed draft", async () => {
  const old = candidate("1", { type: "remaining_low", payload: { remainingCount: "3" } });
  const fresh = { ...old, payload: { remainingCount: "2" } };
  let refreshed = false;
  const h = harness({ renewalIssue: async () => {
    if (refreshed) return "";
    h.store.seed(candidatePath(old.candidateId), fresh);
    refreshed = true;
    return "synthetic source mismatch";
  } });
  h.rebuild([old]);
  assert.equal((await h.queue.queueDailyAlimtalkCandidates({ today: DATE })).queued, 0);
  assert.equal(h.store.get(candidatePath(old.candidateId)).status, "candidate");
  assert.equal(h.store.get(candidatePath(old.candidateId)).payload.remainingCount, "2");
  h.rebuild([fresh]);
  assert.equal((await h.queue.queueDailyAlimtalkCandidates({ today: DATE })).queued, 1);
});

test("a same-day unattempted source mismatch stays reviewable rather than being terminally skipped", async () => {
  const h = harness({ renewalIssue: async () => "synthetic source mismatch" });
  const old = candidate("1", { type: "remaining_low", payload: { remainingCount: "3" } });
  h.rebuild([old]);
  assert.equal((await h.queue.queueDailyAlimtalkCandidates({ today: DATE })).queued, 0);
  assert.equal(h.store.get(candidatePath(old.candidateId)).status, "reviewed");
  assert.equal(h.store.get(candidatePath(old.candidateId)).reasonCode, "ticket_fact_source_review");
});

test("daily approval retries a refresh conflict without freezing the older ticket facts", async () => {
  const h = harness();
  const old = candidate("1", { type: "remaining_low", payload: { remainingCount: "3" } });
  const fresh = { ...old, payload: { remainingCount: "2" } };
  const cohort = [old, ...ten().slice(1)];
  h.seedCandidates(cohort);
  h.store.onCommit(() => h.store.seed(candidatePath(old.candidateId), fresh));
  await h.gate.requireApprovalForLargeAlimtalkBatch({ studioId: "5330", today: DATE, candidates: cohort });
  assert.equal(h.store.get(approvalPath()), undefined);
  assert.ok(h.store.conflicts > 0);
  const updated = await h.require([fresh, ...cohort.slice(1)]);
  assert.equal(updated.required, true);
  const frozen = h.store.get(approvalPath()).targets.find(target => target.candidateId === old.candidateId);
  assert.equal(frozen.snapshotKey, h.policy.alimtalkApprovalSnapshotKey(fresh));
});

test("failed synthetic notification can retry without changing the frozen snapshot", async () => {
  let fail = true;
  const h = harness({ emailFailure: () => fail });
  await assert.rejects(h.require(ten()), /Synthetic email failure/);
  const snapshot = h.store.get(approvalPath()).targets;
  fail = false;
  await h.require([candidate("1")]);
  assert.deepEqual(h.store.get(approvalPath()).targets, snapshot);
  assert.equal(h.mails.length, 1);
  assert.match(h.mails[0].body, /10건/);
});

test("unrelated independent approval flows are not blocked by the daily batch gate", async () => {
  const h = harness();
  await h.require(ten());
  for (const type of [
    "private_lesson_report",
    "inbody_report",
    "recommended_meal_survey",
    "recommended_meal_report",
    "membership_welcome",
    "instructor_lesson_confirmation",
    "instructor_lesson_material",
    "pricing_info",
  ]) {
    const independent = candidate("99", {
      type,
      status: "queued",
      queuedBy: "operator",
    });
    assert.equal(await h.issue(independent), "", type);
    assert.equal(
      await h.issue({
        ...independent,
        ...h.binding.approvalCandidateBinding(independent, DATE),
      }),
      "approval_snapshot_not_approved",
      `explicit binding remains enforced: ${type}`,
    );
  }
  assert.equal(
    await h.issue(candidate("99", { queuedBy: "operator" })),
    "approval_legacy_binding_required",
  );
  assert.equal(
    await h.issue(
      candidate("99", {
        type: "private_lesson_report",
        approvalSnapshotKey: "orphan",
      }),
    ),
    "approval_binding_invalid",
  );
});

test("actual claimCandidate rejects pending additions and claims approved targets with transactional stubs", async () => {
  const h = harness();
  await h.require(ten());
  h.approve();
  await h.require([candidate("11")]);
  const approved = candidate("1", {
    status: "queued",
    queuedBy: "operator",
    ...h.binding.approvalCandidateBinding(candidate("1"), DATE),
  });
  const pending = candidate("11", {
    status: "queued",
    queuedBy: "operator",
    ...h.binding.approvalCandidateBinding(candidate("11"), DATE),
  });
  const report = candidate("report", {
    type: "private_lesson_report",
    status: "queued",
  });
  h.seedCandidates([approved, pending, report]);
  assert.equal(await h.claim(pending), null);
  assert.equal(
    h.store.get(candidatePath(pending.candidateId)).status,
    "reviewed",
  );
  assert.equal(
    h.store.get(candidatePath(pending.candidateId)).reasonCode,
    "approval_snapshot_not_approved",
  );
  assert.equal((await h.claim(approved)).status, "processing");
  assert.equal((await h.claim(report)).status, "processing");
  assert.equal(h.processCalls, 0);
});

test("actual claim preserves independent membership, pricing, report and instructor paths", async () => {
  const h = harness();
  await h.require(ten());
  const contractId = "a".repeat(64);
  h.store.seed("syntheticSettings/membership", { enabled: true });
  h.store.seed(`syntheticContracts/${contractId}`, { verified: true });
  for (const type of [
    "membership_welcome",
    "pricing_info",
    "private_lesson_report",
    "instructor_lesson_confirmation",
    "instructor_lesson_material",
    "recommended_meal_report",
  ]) {
    const item = candidate(type, {
      type,
      status: "queued",
      queuedBy: "operator",
      payload: { sourceContractId: contractId },
    });
    h.seedCandidates([item]);
    assert.equal((await h.claim(item)).status, "processing", type);
  }
  assert.equal(h.processCalls, 0);
});

test("actual bound claim retries against a newly created gate and cannot sneak through threshold bypass", async () => {
  const h = harness();
  const small = candidate("99", {
    status: "queued",
    queuedBy: "operator",
    ...h.binding.approvalCandidateBinding(candidate("99"), DATE),
    approvalGateMode: "below_threshold",
  });
  assert.equal(await h.issue(small), "");
  h.seedCandidates([small]);
  const other = harness();
  await other.require(ten());
  h.store.onCommit(() =>
    h.store.seed(approvalPath(), other.store.get(approvalPath())),
  );
  assert.equal(await h.claim(small), null);
  assert.equal(
    h.store.get(candidatePath(small.candidateId)).status,
    "reviewed",
  );
  assert.ok(h.store.conflicts > 0);
});

test("approval callback limits queries to frozen source dates, including recent new members", async () => {
  const h = harness();
  const older = candidate("older", {
    type: "new_member",
    sourceDate: "2026-09-28",
  });
  await h.require([...ten(), older]);
  h.seedCandidates([older, candidate("history", { sourceDate: "2025-01-01" })]);
  await h.handler("POST");
  assert.equal(h.store.get(candidatePath(older.candidateId)).status, "queued");
  assert.equal(
    h.store.get(candidatePath("candidate-history")).status,
    "candidate",
  );
  assert.deepEqual(h.store.get(approvalPath()).candidateSourceDates, [
    DATE,
    "2026-09-28",
  ]);
});

test("only a complete below-threshold binding permits a missing root; fresh small queues remain claimable", async () => {
  const h = harness();
  h.rebuild([candidate("1")]);
  assert.equal(
    (await h.queue.queueDailyAlimtalkCandidates({ today: DATE })).queued,
    1,
  );
  const queued = h.store.get(candidatePath("candidate-1"));
  assert.equal(queued.approvalGateId, ROOT_ID);
  assert.equal(queued.approvalSnapshotKey, h.policy.alimtalkApprovalSnapshotKey(queued));
  assert.equal(queued.approvalGateMode, "below_threshold");
  assert.equal(h.store.get(approvalPath()), undefined);
  assert.equal((await h.claim(queued)).status, "processing");
  assert.equal(
    await h.issue({ ...queued, payload: { changed: "yes" } }),
    "approval_snapshot_changed",
  );
  assert.equal(
    await h.issue(candidate("1", { approvalGateMode: "below_threshold" })),
    "approval_legacy_binding_required",
  );
  assert.equal(
    await h.issue({ ...queued, approvalSnapshotKey: undefined }),
    "approval_binding_invalid",
  );
  const bound = {
    ...candidate("1"),
    ...h.binding.approvalCandidateBinding(candidate("1"), DATE),
  };
  assert.equal(await h.issue(bound), "approval_snapshot_not_approved");
  const independent = candidate("report", { type: "private_lesson_report" });
  assert.equal(
    await h.issue({
      ...independent,
      ...h.binding.approvalCandidateBinding(independent, DATE),
    }),
    "approval_snapshot_not_approved",
  );
});

test("unreliable absence is held and does not push nine verified rows over the threshold", async () => {
  const h = harness({longAbsenceIssue: async (item) => {
    return item.memberId === "10" ? "기존 발송 결과 확인 필요" : "";
  }});
  const items = ten().map((item, i) => i === 9
    ? {...item, memberId: "10", type: "long_absence"}
    : item);
  h.rebuild(items);
  const result = await h.queue.queueDailyAlimtalkCandidates({today: DATE});
  assert.equal(result.queued, 9);
  assert.equal(result.approvalRequired, false);
  assert.equal(h.store.get(approvalPath()), undefined);
  assert.equal(h.mails.length, 0);
  assert.equal(h.store.get(candidatePath(items[9].candidateId)).status, "candidate");
});

test("previous pending snapshot labels an exact repeated issuance but never approves today's batch", async () => {
  const h = harness();
  const set = ten().map((item, i) => i < 2
    ? { ...item, payload: { ...item.payload, userTicketId: "T" + i } } : item);
  const then = "2026-09-29";
  const prior = set.slice(0, 2).map((item, i) => ({...item, candidateId: "yesterday-" + i, sourceDate: then}));
  h.seedCandidates(prior);
  h.store.seed(approvalPath("5330_" + then), {
    approvalId: "5330_" + then, sourceDate: then, studioId: "5330", status: "pending", snapshotVersion: 1,
    targets: prior.map((item, i) => ({ candidateId: item.candidateId, status: "included",
      snapshotKey: i === 0 ? h.policy.alimtalkApprovalSnapshotKey(item) : "stale" })),
  });
  const result = await h.require(set);
  assert.equal(result.approved, false);
  const lines = h.store.get(approvalPath()).candidateLines;
  assert.match(lines[0], /전일 승인 대기/);
  assert.doesNotMatch(lines[1], /전일 승인 대기/);
});


// Time-dependent observation fixture: actual late-cohort, approval and claim functions
// run against the synthetic transaction store. No provider or production credentials.
test("late native approval waits for a fresh proof, resumes the exact queued snapshot once", async () => {
  let now=NOW, observed=NOW, today=DATE;
  const proof=(row,age=900000)=> now-observed<=age && row.sourceDate===today
    ? {nativeMemberId:row.memberId,userTicketId:"issued-late"} : undefined;
  const h=harness({nativeProof:proof,today:()=>today});
  const c=candidate("late");
  await h.require(ten().slice(0,9));
  h.seedCandidates([c]);
  await h.queue.prepareLateVerifiedTicketNoticeApprovals();
  assert.equal(h.store.get(approvalPath()).status,"pending");
  assert.equal(h.mails.length,1);
  await h.queue.prepareLateVerifiedTicketNoticeApprovals();
  assert.equal(h.mails.length,1);
  now+=16*60000;
  assert.equal((await h.handler("POST")).statusCode,200);
  const queued=h.store.get(candidatePath(c.candidateId));
  assert.equal(queued.status,"queued");
  assert.equal(await h.claim(queued),null);
  assert.equal(h.store.get(candidatePath(c.candidateId)).reasonCode,"ticket_notice_native_proof_pending");
  assert.equal(h.store.get(candidatePath(c.candidateId)).status,"queued");
  // The next successful hourly source observation is bound to the same approved candidate.
  now+=44*60000; observed=now;
  const claimed=await h.claim(h.store.get(candidatePath(c.candidateId)));
  assert.equal(claimed.status,"processing");
  assert.equal(await h.claim(h.store.get(candidatePath(c.candidateId))),null);
  assert.equal(h.mails.length,1);
});
test("missing source observation stays visibly pending; next service day closes unattempted approved queue without replay", async () => {
  let now=NOW, observed=NOW, today=DATE;
  const h=harness({today:()=>today,nativeProof:(row,age=900000)=>now-observed<=age&&row.sourceDate===today
    ? {nativeMemberId:row.memberId,userTicketId:"issued-close"}:undefined});
  const c=candidate("close");
  await h.require(ten().slice(0,9));
  h.seedCandidates([c]);
  await h.queue.prepareLateVerifiedTicketNoticeApprovals();
  await h.handler("POST");
  now+=10*3600000;
  assert.equal(await h.claim(h.store.get(candidatePath(c.candidateId))),null);
  assert.equal(h.store.get(candidatePath(c.candidateId)).reasonCode,"ticket_notice_native_proof_pending");
  today="2026-10-01";now+=12*3600000;observed=now;
  assert.equal(await h.claim(h.store.get(candidatePath(c.candidateId))),null);
  assert.equal(h.store.get(candidatePath(c.candidateId)).reasonCode,"ticket_notice_native_day_closed");
  assert.equal(h.store.get(candidatePath(c.candidateId)).status,"reviewed");
  assert.equal(h.store.get(candidatePath(c.candidateId)).attempts,0);
  assert.equal(h.mails.length,1);
});
