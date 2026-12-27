import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { prepareFollowup } from "./followup.mjs";
import { hash, paths, ledgerPath } from "./pilot.mjs";
import { archiveMemoId } from "../../scripts/lib/archive-signup-projection.mjs";
import {
  readArchiveSignup,
  settleArchiveSignup,
} from "../../scripts/lib/archive-signup-worker.mjs";

const key = "ilr_" + "d".repeat(24),
  order = "900000000000001",
  id = hash(order),
  p = paths(key);
const follow = "archiveSignFollowups/" + id,
  final = "archiveSignFinal/" + id,
  doc = "archiveSignDocs/" + id;
const memo = "memberMemos/" + archiveMemoId(id),
  queue = "studiomateMemoWriteJobs/" + archiveMemoId(id);
const consent = "instructorMemberConsents/consent_5330_999001",
  at = Date.parse("2027-01-01T00:00:00Z");
async function fixture(prior = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const source = {
    id,
    key,
    order,
    memberId: "999001",
    name: "가상강사",
    phone: "01000000001",
    studio: "5330",
    ticketId: "999003",
    itemNo: "test-item",
    siteCode: "synthetic",
    date: "2027-01-10",
    amount: 80000,
    fingerprint: hash("demo"),
    confirmationCandidate: "synthetic",
    template: {
      kind: "instructor",
      version: "31-inline-1",
      title: "강사회원 가입서",
    },
  };
  const sourceHash = hash(JSON.stringify(source)),
    ink = [
      [
        [1, 1],
        [30, 30],
      ],
    ];
  const manifest = JSON.stringify({
    source,
    id,
    at,
    ink,
    otherInk: [],
    inkHash: hash(JSON.stringify([ink])),
    sourceHash,
    consent: true,
    privacy: true,
    accessMethod: "dedicated_link",
    answers: {
      birth: "1990-01-01",
      signer: source.name,
      media: "동의",
      web: "동의",
      personal: "동의",
      affiliation: "프리랜서",
      experience: "5년",
    },
  });
  const shared = {
    registrationId: key,
    studioId: source.studio,
    memberName: source.name,
    memberPhone: source.phone,
    lessonDate: source.date,
    studiomateMemberId: source.memberId,
  };
  const rows = {
    [doc]: {
      id,
      key,
      sourceHash,
      order,
      source: JSON.stringify(source),
      status: "done",
      kind: "instructor",
      messageId: "synthetic-send",
      studio: source.studio,
    },
    [final]: {
      manifest,
      signature: sign(null, Buffer.from(manifest), privateKey).toString(
        "base64",
      ),
    },
    [p.job]: { ...shared, status: "archive_reserved", archiveSign: id },
    [p.registration]: {
      ...shared,
      ticketPrice: source.amount,
      mode: "new_member",
      archiveSign: { id, status: "done" },
      externalOrder: { orderNo: order, paidAmount: source.amount },
      source: {
        sourceId: order,
        siteCode: source.siteCode,
        itemNo: source.itemNo,
      },
      evidence: {
        confirmationSolapiMessageId: "synthetic-send",
        confirmationCandidateId: source.confirmationCandidate,
        ticketId: source.ticketId,
        studiomateMemberId: source.memberId,
      },
      steps: {
        member: { status: "verified" },
        ticket: { status: "verified" },
        confirmation: { status: "verified" },
      },
    },
    ["archiveSignRoutes/" + key]: {
      id,
      sourceHash,
      route: "sign",
      status: "sent",
      messageId: "synthetic-send",
      candidateId: source.confirmationCandidate,
    },
    [ledgerPath(order)]: {
      registrationId: key,
      status: "queued",
      orderNo: order,
      itemNo: source.itemNo,
      paymentAmount: source.amount,
      fingerprint: source.fingerprint,
    },
    ...prior,
  };
  const update = (k, data) => Object.assign(rows[k], data);
  const finish = await prepareFollowup(
    {
      get: (k) => rows[k],
      create: (k, data) => {
        assert(!rows[k]);
        rows[k] = data;
      },
      update,
    },
    source,
    rows[p.registration],
    rows[p.job],
    rows[doc],
  );
  finish(rows[final], publicKey, at);
  const db = { doc: (k) => ({ id: k.split("/").pop(), path: k }) },
    tx = {
      get: (ref) => ({ data: () => rows[ref.path] }),
      update: (ref, data) => update(ref.path, data),
    };
  const job = structuredClone(rows[queue]);
  const inspect = () => readArchiveSignup(db, tx, job, rows[queue]);
  const settle = async (patch) => {
    Object.assign(job, { status: "processing", claimToken: "lease" });
    Object.assign(rows[queue], job);
    return settleArchiveSignup(
      db,
      tx,
      db.doc(queue),
      job,
      rows[queue],
      patch,
      new Date(at),
    );
  };
  return { rows, job, inspect, settle };
}
test("signed source binds native id, produces minimal memo, never manufactures an Eformsign ID", async () => {
  const { rows, inspect } = await fixture();
  assert.equal(rows[consent].provider, "archive");
  assert.equal(rows[p.registration].evidence.eformsignDocumentId, undefined);
  assert.equal(rows[p.job].status, "archive_reserved");
  const { content } = await inspect();
  assert(
    content.includes(id) &&
      content.includes("프리랜서") &&
      !content.includes("1990") &&
      !content.includes("01000000001"),
  );
});
for (const [name, change] of Object.entries({
  signature: (r) => (r[final].signature = "wrong"),
  source: (r) => (r[doc].source += " "),
  legacy: (r) => (r[p.job].documentId = "legacy"),
  member: (r) => (r[p.registration].evidence.studiomateMemberId = "999002"),
  ticket: (r) => (r[p.registration].evidence.ticketId = "999002"),
  cancellation: (r) => (r[p.registration].cancellationJobId = "cancel"),
  refund: (r) => (r[p.registration].refund = true),
  amount: (r) => (r[ledgerPath(order)].paymentAmount = 1),
  consent: (r) => (r[consent].revoked = true),
  profile: (r) => (r[queue].profileUpdate.addressRaw = "가상주소"),
  memo: (r) => (r[memo].content = "altered"),
  status: (r) => (r[follow].status = "done"),
}))
  test("block changed " + name, async () => {
    const { rows, inspect } = await fixture();
    change(rows);
    await assert.rejects(inspect, (e) => e.nonRetryable === true);
  });
for (const k of [consent, memo, queue])
  test("preserve prior " + k.split("/")[0], async () => {
    const { rows } = await fixture({ [k]: { prior: true } });
    assert.deepEqual(rows[k], { prior: true });
    assert.equal(rows[follow].status, "review_required");
    assert.equal(rows[p.registration].status, "action_required");
    if (k !== queue) assert(!rows[queue]);
  });
test("do not finish a cancelled registration after native readback", async () => {
  const { rows, settle } = await fixture();
  rows[p.registration].status = "cancelled";
  assert.equal(await settle({ status: "done" }), false);
  assert.equal(rows[p.registration].status, "cancelled");
  assert.equal(rows[queue].status, "cancelled");
});
test("native conflict remains visible even after verified memo", async () => {
  const { rows, settle } = await fixture();
  assert(
    await settle({
      status: "done",
      profileSyncStatus: "review_required",
      profileStatus: { birthDate: { status: "conflict" } },
      lastError: null,
    }),
  );
  assert.equal(rows[memo].syncStatus, "synced");
  assert.equal(rows[follow].status, "review_required");
  assert.equal(rows[p.registration].status, "action_required");
});

// Execute just the queue worker's real entry functions with an in-memory database
// and fake browser. Never import its top-level scheduler, credentials or network.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { isArchiveJob } from "../../scripts/lib/archive-signup-worker.mjs";

async function simulateWorker({ cancelAtSave = false } = {}) {
  const { rows } = await fixture();
  const memos = [];
  const db = {
    doc: (path) => ({ path, id: path.split("/").pop() }),
    runTransaction: (fn) => fn(tx),
  };
  const tx = {
    get: async (ref) => ({
      exists: !!rows[ref.path],
      data: () => structuredClone(rows[ref.path]),
      get: (k) => rows[ref.path][k],
    }),
    update: (ref, patch) =>
      Object.assign(rows[ref.path], structuredClone(patch)),
    set: (ref, patch) => Object.assign(rows[ref.path], structuredClone(patch)),
  };
  const script = readFileSync(
    new URL(
      "../../scripts/process-studiomate-memo-write-jobs.mjs",
      import.meta.url,
    ),
    "utf8",
  );
  function body(name) {
    const start = script.indexOf("async function " + name + "(");
    assert(start >= 0);
    return script.slice(start, script.indexOf("\n}", start) + 2);
  }
  const { claimMemoJob, writeMemo } = runInNewContext(
    ["claimMemoJob", "writeMemo", "resolveStudioMateMemberId"]
      .map(body)
      .join("\n") + "\n({claimMemoJob,writeMemo})",
    {
      db,
      readArchiveSignup,
      isArchiveJob,
      randomUUID: () => "lease",
      INSTRUCTOR_SUMMARY_BACKFILL_SOURCE: "other",
      os: { hostname: () => "synthetic" },
      process: { pid: 0 },
      config: { baseUrl: "https://arcpilates.studiomate.kr" },
      admin: { firestore: { Timestamp: { now: () => new Date(at) } } },
      verifiedMemoMember: async (_, job) => ({
        name: job.memberName,
        memberId: job.memberId,
      }),
      applySignupProfileV2: async (_, job, memberId, base, options) => {
        assert.equal(job.source, "instructor_member_archive_sign");
        assert.equal(memberId, "999001");
        const status = {
          birthDate: { status: "already_equal" },
          address: { status: "not_provided" },
        };
        await options.recordProgress(status);
        return status;
      },
      studioMateMemoExists: async (_, memberId, content) =>
        memos.includes(content),
      writeMemoViaUi: async (_, memberId, content, options) => {
        if (cancelAtSave) rows[p.registration].status = "cancelled";
        await options.beforeSave();
        memos.push(content);
      },
    },
  );
  const ref = db.doc(queue),
    job = await claimMemoJob(ref);
  assert.equal(await claimMemoJob(ref), null);
  if (cancelAtSave) {
    await assert.rejects(() => writeMemo({}, job), /archive_signup_cancelled/);
    assert.equal(memos.length, 0);
    assert.equal(rows[queue].memoWriteState, undefined);
    return;
  }
  const outcome = await writeMemo({}, job);
  assert.equal(rows[queue].memoWriteState, "intent");
  assert.equal((await writeMemo({}, rows[queue])).alreadyExists, true);
  assert.equal(memos.length, 1);
  assert(
    await settleArchiveSignup(
      db,
      tx,
      ref,
      job,
      rows[queue],
      {
        status: "done",
        profileStatus: outcome.profileStatus,
        profileSyncStatus: "synced",
        memoWriteState: "verified",
        claimToken: null,
        lastError: null,
      },
      new Date(at),
    ),
  );
  assert.equal(rows[p.registration].status, "completed");
  assert.equal(rows[follow].status, "done");
  assert.equal(rows[memo].syncStatus, "synced");
  assert.equal(await claimMemoJob(ref), null);
}
test("queue claim → verified profile → one memo → completed CORE (mock native UI)", () =>
  simulateWorker());
test("cancel after profile but before memo save", () =>
  simulateWorker({ cancelAtSave: true }));
