import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { demo, demoPages, manager } from "./demo.mjs";
import { firestore } from "./database.mjs";
import { service } from "./engine.mjs";
import { hash, template, paths, ledgerPath } from "./pilot.mjs";
import { reserveCombined } from "./confirmation.mjs";
import combinedTransport from "../../firebase/kangsain-functions/functions/lib/alimtalk/combinedConfirmation.js";
const { sendCombined } = combinedTransport;
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:48080";
process.env.GCLOUD_PROJECT = "demo-archive-sign";
process.env.FIREBASE_CONFIG = JSON.stringify({
  projectId: "demo-archive-sign",
});
import { createRequire } from "node:module";
const loadTS = createRequire(import.meta.url);
const confirm = loadTS(
  "../../firebase/kangsain-functions/functions/lib/instructorLessonRegistration/instructorLessonConfirmation.js",
);
const transport = loadTS(
  "../../firebase/kangsain-functions/functions/lib/instructorLessonRegistration/returningInstructorConfirmationTransport.js",
);
const policies = loadTS(
  "../../firebase/kangsain-functions/functions/lib/instructorLessonRegistration/returningInstructorConfirmationPolicy.js",
);
const app = initializeApp({ projectId: "demo-archive-sign" }),
  db = getFirestore(app),
  store = firestore(db);
const queue = loadTS(
  "../../firebase/kangsain-functions/functions/lib/alimtalk/processAlimtalkQueue.js",
);
const now = Date.now;
process.env.SOLAPI_API_KEY = "synthetic";
process.env.SOLAPI_API_SECRET = "synthetic";
const channel = "KA01PF260511123407631PSoAflYAVXs",
  spec = {
    ...JSON.parse(
      readFileSync(new URL("./template/confirmation-v2.json", import.meta.url)),
    ),
    status: "APPROVED",
    channelId: channel,
    templateId: "KA01TP261224083550357lGLOcldpjNu",
  };
const privacy = "합성 테스트 전용",
  version = "31-inline-1";
async function run(scenario) {
  const revised = scenario.startsWith("auto-updated");
  const { updatedHash, originalHash } = loadTS(
    "../../firebase/kangsain-functions/functions/lib/alimtalk/instructorSignVersion.js",
  );
  const { Timestamp } = await import("firebase-admin/firestore");
  const grant = (ms) => ({
    version: "31-inline-2",
    state: "approved",
    formHash: updatedHash,
    previousFormHash: originalHash,
    holdFrom: Timestamp.fromMillis(Math.floor(ms / 1000) * 1000 - 2000),
    publishedAt: Timestamp.fromMillis(Math.floor(ms / 1000) * 1000 - 1000),
  });
  // A shared calendar does not choose the paid option or its D-7 date.
  const jan9 = scenario === "auto-updated-mobile";
  const selected = jan9 ? "2027-01-09" : "2027-01-10";
  const lessonDateText = jan9 ? "1월 9일" : "1월 10일";
  const seed = demo(),
    source = seed.fixtures,
    k = paths("sample1"),
    key = "ilr_" + randomBytes(12).toString("hex"),
    p = paths(key),
    order =
      "9" +
      String(BigInt("0x" + randomBytes(6).toString("hex")))
        .padStart(14, "0")
        .slice(-14),
    id = hash(order),
    managementNumber =
      "test-" + key.slice(-9).replace(/[0-9]/g, "z") + "-270110",
    candidateId = confirm.instructorLessonConfirmationCandidateId({
      phone: source[k.registration].memberPhone,
      lessonDate: selected,
      managementNumber,
    }),
    cpath = "alimtalkCandidates/" + candidateId;
  const r = source[k.registration],
    j = source[k.job],
    v = source[k.proof],
    l = source[ledgerPath(v.orderNo)],
    done = scenario.endsWith("returning"),
    auto = scenario.startsWith("auto");
  for (const o of [r, j, v, l]) o.registrationId = key;
  r.lessonDate = j.lessonDate = v.lessonDate = selected;
  r.externalOrder.orderNo = r.source.sourceId = l.orderNo = v.orderNo = order;
  r.evidence.confirmationCandidateId = candidateId;
  delete r.evidence.confirmationSolapiMessageId;
  r.steps.confirmation.status = "queued";
  j.status = "pending";
  delete v.confirmationId;
  if (done) {
    r.mode = "returning_member";
    r.steps.eformsign.status = "not_required";
  }
  Object.assign(v, {
    checkedAt: now(),
    verified: true,
    uniqueRecipient: true,
    cancelled: false,
    historyComplete: true,
    reservationDelivery: "never",
    standaloneDelivery: "never",
    legacyClaim: "clear",
    history: done ? "completed" : "none",
    source: r.source.type,
    recipientHash: hash(r.memberPhone),
    completedMatches: done ? 1 : 0,
    previous: done
      ? {
          verified: true,
          studioId: r.studioId,
          memberId: v.memberId,
          kind: "instructor",
          status: "done",
          validForLesson: true,
          revoked: false,
          provider: "eformsign",
          documentId: "test-document",
        }
      : null,
  });
  r.ticketName = j.ticketName = v.ticketName = "강사레슨 (2T)";
  r.paymentMethod = "card";
  r.status = done ? "confirmation_pending" : "waiting_signature";
  r.steps.memo = { status: done ? "not_required" : "waiting_external" };
  r.source.siteCode = v.siteCode = "S20260516852c71a014d08";
  l.itemNo = v.itemNo = r.source.itemNo = r.externalOrder.itemNo = order + "-1";
  r.evidence.ticketId = v.ticketId = "998877";
  r.evidence.studiomateMemberId =
    v.memberId =
    j.studiomateMemberId =
      "99" + order.slice(-6);
  if (done) v.previous.memberId = v.memberId;
  r.evidence.ticketPaymentAmount = 80000;
  r.evidence.memberCreatedByRegistration = !done;
  const firstConfirmationPolicy = done
    ? policies.RETURNING_CONFIRMATION_POLICY
    : policies.NEW_CONFIRMATION_POLICY;
  const asOf = new Date(Date.now() - 60000).toISOString();
  Object.assign(r.externalOrder, {
    registrationId: key,
    productNo: 1,
    status: "ready",
    memberName: r.memberName,
    memberPhone: r.memberPhone,
    lessonDate: r.lessonDate,
    paymentCompleteTime: asOf,
  });
  r.evidence[
    done ? "returningFirstConfirmation" : "newMemberFirstConfirmation"
  ] = {
    policy: firstConfirmationPolicy,
    orderNo: order,
    itemNo: v.itemNo,
    memberId: v.memberId,
    ticketId: v.ticketId,
    lessonDate: r.lessonDate,
    fingerprint: l.fingerprint,
    paidAmount: 80000,
    checkedAt: asOf,
  };
  const c = {
    templateCode: "KA01TP2608241233353269Jgtoiwnzi6",
    sourceActionKey: candidateId,
    queuedBy: "auto",
    reviewedByUid: "system:instructor-lesson-ticket-issued",
    candidateId,
    type: "instructor_lesson_confirmation",
    status: "queued",
    attempts: 0,
    maxAttempts: 1,
    memberName: r.memberName,
    memberPhone: r.memberPhone,
    memberId: v.memberId,
    studioId: r.studioId,
    payload: {
      registrationId: key,
      ticketId: v.ticketId,
      lessonDate: v.lessonDate,
      firstConfirmationPolicy,
      queueSource: "ticket_verified_trigger",
      memberName: r.memberName,
      managementNumber,
      lessonDateText,
      lessonTimeText: "10:00",
      lessonComposition: "가상 세션",
    },
  };
  const policy = {
    enabled: true,
    cutoff: now() - 10000,
    expires: now() + 300000,
    approvedBy: "second",
    allowedOrderHashes: [id],
    version,
    privacy,
    formHash: hash(JSON.stringify({ ...template, version, privacy })),
    channelId: channel,
    templateId: spec.templateId,
  };
  const data = {
    [p.registration]: r,
    [ledgerPath(order)]: l,
    [p.proof]: v,
    [cpath]: c,
    ["studiomateInstructorLessonJobs/" + key]: {
      ...r,
      currentStep: "complete",
      memberCreatedByRegistration: !done,
      status: "done",
      ticketId: v.ticketId,
      studiomateMemberId: v.memberId,
      ticketIssueReceipt: {
        orderNo: order,
        ticketId: v.ticketId,
        memberId: v.memberId,
        lessonDate: r.lessonDate,
        paidAmount: 80000,
      },
    },
    "archiveSignPolicy/combined": policy,
  };
  if (!done) data[p.job] = j;
  if (auto) {
    const { Timestamp } = await import("firebase-admin/firestore");
    const { signupCutover } =
      await import("../../scripts/lib/archive-sign-cutover.mjs");
    const bundle = loadTS(
      "../../firebase/kangsain-functions/functions/lib/alimtalk/instructorSignForm.json",
    );
    assert.deepEqual(bundle.attachments, demoPages("instructor").map(hash));
    assert.deepEqual(bundle.form, {
      ...template,
      version,
      privacy: bundle.form.privacy,
    });
    const activatedAt = Timestamp.fromMillis(Date.now() - 120000);
    const active = {
      enabled: true,
      mode: "instructor-v1",
      activatedAt,
      formHash: hash(JSON.stringify(bundle)),
      channelId: channel,
      templateId: spec.templateId,
    };
    data["archiveSignPolicy/combined"] = active;
    delete data[p.proof];
    r.createdAt = Timestamp.now();
    assert.equal(signupCutover(r, active, true), null);
    assert.equal(
      signupCutover(
        { ...r, createdAt: Timestamp.fromMillis(1) },
        active,
        false,
      ),
      null,
    );
    assert.equal(
      signupCutover(
        {
          ...r,
          externalOrder: { paymentCompleteTime: "2020-01-01T00:00:00Z" },
        },
        active,
        false,
      ),
      null,
    );
    const paidMs = Date.parse(asOf);
    const submitted = paidMs - (scenario === "auto-straddle" ? 3000 : 0);
    if (revised || scenario === "auto-straddle")
      active.termsRevision = grant(paidMs);
    r.archiveSignFlow = signupCutover(r, active, false, {
      orderNo: order,
      wtime: new Date(submitted).toISOString(),
      payments: [
        {
          paymentCompleteTime: asOf,
          paymentStatus: "PAYMENT_COMPLETE",
          isCancel: "N",
        },
      ],
    });
    assert.equal(r.archiveSignFlow.mode, "instructor-v1");
    Object.assign(j, {
      archiveSignFlow: r.archiveSignFlow,
      attempts: 0,
      status: "archive_waiting",
    });
    if (done) {
      const orig = "ilr_" + randomBytes(12).toString("hex");
      const consentId = "consent_5330_" + v.memberId;
      const documentId = randomBytes(16).toString("hex");
      data["instructorMemberConsents/" + consentId] = {
        consentId,
        status: "completed",
        memberId: v.memberId,
        memberName: r.memberName,
        memberPhone: r.memberPhone,
        studioId: r.studioId,
        consentScope:
          "instructor_lesson_recording_content_and_lesson_promotion",
        registrationId: orig,
        documentId,
      };
      data["instructorLessonRegistrations/" + orig] = {
        studioId: r.studioId,
        evidence: {
          studiomateMemberId: v.memberId,
          eformsignDocumentId: documentId,
        },
        steps: { eformsign: { status: "verified" } },
      };
    }
  }
  const batch = db.batch();
  for (const [path, row] of Object.entries(data)) batch.set(db.doc(path), row);
  await batch.commit();
  const input = {
    db: store,
    expectedFingerprint: l.fingerprint,
    key,
    now,
    loadPages: demoPages,
    readProvider: async () => spec,
    channelId: channel,
    apply: true,
  };
  await assert.rejects(() =>
    reserveCombined({
      ...input,
      readProvider: async () => ({ ...spec, status: "INSPECTING" }),
    }),
  );
  await assert.rejects(() =>
    reserveCombined({ ...input, expectedFingerprint: "changed" }),
  );
  if (scenario === "prior") {
    await db.doc("alimtalkSends/" + candidateId).set({ status: "done" });
    await assert.rejects(() => reserveCombined(input));
    return;
  }
  if (scenario === "legacy") {
    await db.doc(p.job).update({ status: "processing" });
    await assert.rejects(() => reserveCombined(input));
    return;
  }
  if (scenario === "auto-night") {
    const clock = loadTS(
      "../../firebase/kangsain-functions/functions/lib/memberSignup/memberDispatchWindow.js",
    );
    const actual = clock.memberDispatchWindow;
    clock.memberDispatchWindow = () => actual("2027-01-01T23:00:00+09:00");
    try {
      assert.equal(await queue.claimCandidate(c, undefined, true), null);
      assert.equal((await db.doc(cpath).get()).data().attempts, 0);
      assert.equal(
        (await db.doc("archiveSignRoutes/" + key).get()).exists,
        false,
      );
      assert.equal(
        (await db.doc("instructorLessonConfirmationTransports/" + key).get())
          .exists,
        false,
      );
      return;
    } finally {
      clock.memberDispatchWindow = actual;
    }
  }
  if (scenario === "auto-conflict") {
    await db.doc(p.job).update({ documentId: "prior" });
    assert.equal(await queue.claimCandidate(c, undefined, true), null);
    assert.equal((await db.doc(cpath).get()).data().status, "reviewed");
    assert.equal(
      (await db.doc("archiveSignRoutes/" + key).get()).exists,
      false,
    );
    return;
  }
  if (revised) {
    const policyRef = db.doc("archiveSignPolicy/combined");
    await policyRef.update({ "termsRevision.state": "staged" });
    assert.equal(await queue.claimCandidate(c, undefined, true), null);
    assert.equal(
      (await db.doc("archiveSignRoutes/" + key).get()).exists,
      false,
    );
    assert.equal((await db.doc(p.job).get()).data().attempts, 0);
    await policyRef.update({ "termsRevision.state": "approved" });
  }
  const reserve = auto
    ? async () => {
        const claimed = await queue.claimCandidate(c, undefined, true);
        assert(claimed?.combinedClaim);
      }
    : () => reserveCombined(input);
  const attempts = await Promise.allSettled([reserve(), reserve()]);
  if (attempts.every((x) => x.status === "rejected")) throw attempts[0].reason;
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
  const read = async (x) => (await db.doc(x).get()).data();
  const queueLeaseId = "lease";
  if (!auto) await db.doc(cpath).update({ status: "processing", queueLeaseId });
  const live = await read(cpath);
  assert(transport.isFirstReturningConfirmation(live));
  if (!auto) {
    await transport.claimReturningConfirmationTransport(live, true);
    await assert.rejects(() =>
      transport.claimReturningConfirmationTransport(live, true),
    );
  }
  const variables = {
    "#{이름}": c.memberName,
    "#{수업일}": lessonDateText,
    "#{수업시간}": "10:00",
    "#{수업구성}": "가상 세션",
    "#{관리번호}": managementNumber,
  };
  let submitted = 0,
    link;
  const request = async (url, options) => {
    if (options.method !== "POST") return Response.json(spec);
    assert.equal(url, "https://api.solapi.com/messages/v4/send-many/detail");
    submitted++;
    const body = JSON.parse(options.body),
      m = body.messages[0];
    assert.equal(body.messages.length, 1);

    assert.equal(m.kakaoOptions.disableSms, true);
    assert.equal(m.kakaoOptions.templateId, spec.templateId);
    assert.equal(m.to, c.memberPhone);
    assert.equal(Object.keys(m.kakaoOptions.variables).length, 6);
    link = m.kakaoOptions.variables["#{서명키}"];
    assert.equal(spec.buttons[2].linkMo.replace("#{서명키}", link).length, 99);
    assert.equal(link.slice(0, 24), key.slice(4));
    if (scenario === "unknown") throw Error("timeout");
    return Response.json({
      messageList: [{ messageId: "test-accepted", statusCode: "2000" }],
    });
  };
  const args = {
    db,
    c: await read(cpath),
    channel,
    variables,
    now,
    request,
    windowCheck() {},
    authorization: () => "fake",
  };
  if (scenario === "cancelled") {
    await db.doc(p.registration).update({ cancellation: true });
    await assert.rejects(() => sendCombined(args));
    assert.equal(submitted, 0);
    return;
  }
  if (scenario === "unknown") {
    await assert.rejects(() => sendCombined(args));
    await assert.rejects(() => sendCombined(args));
    assert.equal(submitted, 1);
    assert.equal((await read("archiveSignDocs/" + id)).status, "unknown");
    return;
  }
  const dispatch = async () => {
    if (!auto) return sendCombined(args);
    const real = globalThis.fetch;
    try {
      const notion = loadTS(
        "../../firebase/kangsain-functions/functions/lib/instructorLessonRegistration/instructorLessonNotionSchedule.js",
      );
      notion.resolveNotionLessonSchedule = async () => ({
        ...live.payload,
        calendarUrl: "https://calendar.invalid/",
        icsUrl: "https://calendar.invalid/test.ics",
        icsStart: "20270109T010000Z",
        icsEnd: "20270110T031000Z",
      });
      globalThis.fetch = async (url, init) =>
        String(url).startsWith("https://calendar.invalid/")
          ? new Response(
              "BEGIN:VCALENDAR\nDTSTART:20270109T010000Z\nDTEND:20270110T031000Z\nLOCATION:ARCHIVE PILATES 명지",
            )
          : request(url, init);
      assert.equal(
        await confirm.instructorLessonConfirmationSendabilityIssue(live),
        "",
      );
      return await queue.sendSolapiAlimtalk(live, undefined, true);
    } finally {
      globalThis.fetch = real;
    }
  };
  const result = await dispatch();
  assert.equal(submitted, 1);
  assert(link);
  assert(!JSON.stringify(result).includes(link));
  await assert.rejects(dispatch);
  assert.equal(submitted, 1);
  await confirm.syncInstructorLessonConfirmationOutcome(live, {
    status: "sent",
    solapiMessageId: result.messageId,
  });
  if (auto && !done) {
    const route = await read("archiveSignRoutes/" + key);
    assert.equal(route.formHash, revised ? updatedHash : originalHash);
    const frozen = JSON.parse((await read("archiveSignDocs/" + id)).source);
    assert.equal(
      frozen.template.version,
      revised ? "31-inline-2" : "31-inline-1",
    );
    assert.deepEqual(
      frozen.attachments,
      demoPages("instructor", frozen.template.version).map(hash),
    );
    if (scenario === "auto-new")
      await db
        .doc("archiveSignPolicy/combined")
        .update({ termsRevision: grant(Date.now() - 10) });
  }
  const api = service({
    db: store,
    enabled: true,
    keys: seed.keys,
    secret: randomBytes(32),
    now,
    loadPages: demoPages,
  });
  const open =
    scenario === "auto-new"
      ? { op: "open", id, link: hash(link) }
      : { op: "open", compact: link };
  await assert.rejects(() =>
    api({ op: "open", compact: link.slice(0, 25) + "A".repeat(22) }),
  );
  await assert.rejects(() =>
    api({ op: "open", compact: "f".repeat(24) + link.slice(24) }),
  );
  await assert.rejects(() => api({ op: "open", compact: link, id }));
  await assert.rejects(() => api({ ...open, link: "0".repeat(64) }));
  await db
    .doc(p.registration)
    .update({ "evidence.confirmationSolapiMessageId": "wrong" });
  await assert.rejects(() => api(open));
  await db
    .doc(p.registration)
    .update({ "evidence.confirmationSolapiMessageId": result.messageId });
  const response = revised ? null : await api(open);
  if (!revised) await assert.rejects(() => api(open));
  if (done) {
    assert.deepEqual(response, { alreadySigned: true });
    if (process.env.CHROME_BIN) {
      const { preview } = await import("./preview.mjs");
      const { chromium } = await import("playwright");
      const server = preview().listen(0, "127.0.0.1");
      const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN,
      });
      try {
        for (const width of [375, 1366]) {
          const page = await browser.newPage({
            viewport: { width, height: 820 },
          });
          let calls = 0;
          await page.route("**/api/archive-sign", async (route) => {
            assert.deepEqual(route.request().postDataJSON(), open);
            calls++;
            await route.fulfill({ json: response });
          });
          const url = new URL(
            spec.buttons[2].linkMo.replace("#{서명키}", link),
          );
          assert.equal(url.origin, "https://core.archivepilates.com");
          await page.goto(
            "http://127.0.0.1:" +
              server.address().port +
              url.pathname +
              url.hash,
          );
          assert.equal(calls, 0);
          assert(!page.url().includes(link));
          await page.locator("#request").click();
          await page
            .getByText("이미 서명 완료된 가입서입니다.", { exact: true })
            .waitFor({ timeout: 3500 });
          assert.equal(calls, 1);
          assert(await page.locator("#document").isHidden());
          await page.close();
        }
        console.log("completion message 375 / 1366 OK");
      } finally {
        await browser.close();
        server.close();
      }
    }
    assert(!(await read("archiveSignDocs/" + id)));
    return;
  }
  if (revised) {
    const source = JSON.parse((await read("archiveSignDocs/" + id)).source);
    assert.equal(source.date, selected);
    assert.equal(source.amount, 80000);
    const deadline =
      Date.parse(source.date + "T23:59:59.999+09:00") - 7 * 86400000;
    assert.equal(
      deadline,
      Date.parse((jan9 ? "2027-01-02" : "2027-01-03") + "T23:59:59.999+09:00"),
    );
    assert.equal(Date.parse("2027-01-03T23:00:00+09:00") <= deadline, !jan9);
    console.log(
      "selected option",
      source.date,
      source.amount,
      "deadline",
      new Date(deadline + 32400000).toISOString().slice(0, 16),
      "KST",
    );
  }
  const signed = revised
    ? await (
        await import("./terms-browser.mjs")
      ).exerciseTerms({
        api,
        open,
        spec,
        name: r.memberName,
        id,
        selected,
        width: scenario.endsWith("mobile") ? 390 : 1366,
        pageDigest: demoPages("instructor", "31-inline-2").map(hash)[1],
      })
    : await api({
        op: "sign",
        id,
        session: response.session,
        sourceHash: response.sourceHash,
        answers: {
          birth: "1990-01-01",
          affiliation: "가상센터",
          web: "동의",
          media: "동의",
          personal: "동의",
          signer: r.memberName,
        },
        ink: [
          [
            [4, 5],
            [44, 16],
          ],
        ],
        privacy: true,
        consent: true,
      });
  assert.equal(signed.status, "done");
  if (revised) await assert.rejects(() => api(open));
  assert.equal((await read(p.registration)).steps.eformsign.status, "verified");
  const followup = await read("archiveSignFollowups/" + id);
  assert.equal(followup.status, "queued");
  const consent = await read(
    "instructorMemberConsents/consent_5330_" + v.memberId,
  );
  assert.equal(consent.provider, "archive");
  assert.equal(consent.documentId, id);
  assert.equal(consent.status, "completed");
  assert.equal((await read(p.registration)).status, "memo_pending");
  assert.equal(
    (await read(p.registration)).evidence.eformsignDocumentId,
    undefined,
  );
  const memoRef = db.doc(
    "studiomateMemoWriteJobs/" + followup.profileMemoJobId,
  );
  const job = (await memoRef.get()).data();
  assert.equal(job.status, "pending");
  assert.equal(job.profileUpdate.birthDateRaw, "1990-01-01");
  assert.equal(job.memberId, v.memberId);
  const { readArchiveSignup, settleArchiveSignup } =
    await import("../../scripts/lib/archive-signup-worker.mjs");
  const inspect = (row) =>
    db.runTransaction((tx) => readArchiveSignup(db, tx, row));
  assert((await inspect(job)).content.includes(id));
  await assert.rejects(() => inspect({ ...job, memberId: "999999" }));
  await assert.rejects(() =>
    inspect({
      ...job,
      profileUpdate: { ...job.profileUpdate, birthDateRaw: "1999-02-02" },
    }),
  );
  await db.doc(p.registration).update({ status: "cancellation_pending" });
  await assert.rejects(() => inspect(job), /archive_signup_cancelled/);
  await db.doc(p.registration).update({ status: "memo_pending" });
  const claimed = { ...job, claimToken: "synthetic", status: "processing" };
  await memoRef.set(claimed);
  const settle = () =>
    db.runTransaction(async (tx) =>
      settleArchiveSignup(
        db,
        tx,
        memoRef,
        claimed,
        (await tx.get(memoRef)).data(),
        {
          status: "done",
          claimToken: null,
          memoWriteState: "verified",
          lastError: null,
          profileSyncStatus: "synced",
          profileStatus: {
            birthDate: { status: "verified" },
            address: { status: "not_provided" },
          },
        },
        new Date(now()),
      ),
    );
  assert(await settle());
  await assert.rejects(settle);
  assert.equal((await read(p.registration)).status, "completed");
  assert.equal((await read("archiveSignFollowups/" + id)).status, "done");
  assert.equal((await read("memberMemos/" + job.jobId)).syncStatus, "synced");
  assert(
    (await api({ op: "list" }, manager)).some(
      (x) => x.id === id && x.status === "done",
    ),
  );
  const bytes = Buffer.from(
    (await api({ op: "download", id }, manager)).pdf,
    "base64",
  );
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  const { PDFDocument } = await import("pdf-lib");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 3);
  if (revised || scenario === "auto-new" || scenario === "auto-straddle") {
    const final = await read("archiveSignFinal/" + id);
    if (revised)
      assert.equal(
        JSON.parse(final.manifest).source.termsBinding.formHash,
        updatedHash,
      );
    await db
      .doc("archiveSignPolicy/combined")
      .update({ termsRevision: { state: "staged" } });
    assert.deepEqual(await read("archiveSignFinal/" + id), final);
    assert.equal(
      hash(
        Buffer.from((await api({ op: "download", id }, manager)).pdf, "base64"),
      ),
      hash(bytes),
    );
    writeFileSync("../../artifacts/archive-sign/" + scenario + ".pdf", bytes);
  }
}
try {
  for (const scenario of [
    "auto-updated-mobile",
    "auto-updated-desktop",
    "auto-straddle",
    "auto-night",
    "auto-conflict",
    "auto-new",
    "auto-returning",
    "prior",
    "legacy",
    "cancelled",
    "unknown",
    "returning",
    "new",
  ]) {
    await run(scenario);
    console.log(scenario, "OK");
  }
} finally {
  await deleteApp(app);
}
