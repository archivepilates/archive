import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import vm from "node:vm";

const root = new URL("../../firebase/kangsain-functions/functions/", import.meta.url);
const ts = createRequire(new URL("package.json", root))("typescript");
const require = createRequire(import.meta.url);
const DAY = "2026-10-22T03:00:00.000Z";
const CLOSE = "2026-10-22T14:00:00.000Z";
const OPEN = "2026-10-23T00:00:00.000Z";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

class Stamp {
  constructor(ms) { this.ms = ms; }
  toMillis() { return this.ms; }
  isEqual(other) { return other?.toMillis?.() === this.ms; }
  static fromDate(date) { return new Stamp(date.getTime()); }
}
function copy(value) {
  if (value instanceof Stamp) return new Stamp(value.ms);
  if (Array.isArray(value)) return Array.from(value, copy);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, copy(v)]));
  return value;
}

class Store {
  rows = new Map();
  writes = [];
  beforeTransaction;
  afterTransaction;
  failNextTransaction = false;
  seed(path, data) { this.rows.set(path, copy(data)); }
  patch(path, data) { this.seed(path, { ...this.rows.get(path), ...data }); }
  snapshot(path) { return { id: path.split("/").at(-1), ref: this.doc(path), exists: this.rows.has(path), data: () => copy(this.rows.get(path)) }; }
  doc(path) { return { path, get: async () => this.snapshot(path), set: async (data, options) => {
    this.writes.push([path, copy(data)]);
    if (options?.merge && data.payload) data = { ...data, payload: { ...this.rows.get(path)?.payload, ...data.payload } };
    this.seed(path, options?.merge ? { ...this.rows.get(path), ...data } : data);
  } }; }
  collection(path) {
    const query = (filters = []) => ({
      doc: id => this.doc(`${path}/${id}`),
      where: (key, op, value) => query([...filters, [key, op, value]]),
      limit: () => query(filters),
      select: () => query(filters),
      get: async () => ({ docs: [...this.rows].filter(([key, data]) => key.startsWith(`${path}/`) &&
        filters.every(([field, op, value]) => op === "in" ? value.includes(data[field]) : data[field] === value))
        .map(([key]) => this.snapshot(key)) }),
    });
    return query();
  }
  async runTransaction(callback) {
    const before = this.beforeTransaction; this.beforeTransaction = undefined; before?.();
    if (this.failNextTransaction) { this.failNextTransaction = false; throw new Error("synthetic_transaction_failure"); }
    const writes = [];
    const tx = {
      get: async ref => { assert.equal(writes.length, 0, "reads must precede writes"); return ref.get(); },
      getAll: async (...refs) => { assert.equal(writes.length, 0); return refs.map(ref => this.snapshot(ref.path)); },
      create: (ref, data) => { assert.equal(this.rows.has(ref.path), false); writes.push([ref.path, copy(data)]); },
      update: (ref, data) => { assert.equal(this.rows.has(ref.path), true); writes.push([ref.path, { ...this.rows.get(ref.path), ...copy(data) }]); },
      set: (ref, data, options) => writes.push([ref.path, options?.merge ? { ...this.rows.get(ref.path), ...copy(data) } : copy(data)]),
      delete: () => assert.fail("audit records must never be deleted"),
    };
    const result = await callback(tx);
    for (const [path, data] of writes) { this.rows.set(path, copy(data)); this.writes.push([path, copy(data)]); }
    const after = this.afterTransaction; this.afterTransaction = undefined; after?.(writes);
    return result;
  }
  batch() {
    const writes = [];
    return { update: (ref, data) => writes.push([ref.path, copy(data)]), commit: async () => {
      for (const [path] of writes) assert.ok(this.rows.has(path));
      for (const [path, data] of writes) { this.patch(path, data); this.writes.push([path, data]); }
    } };
  }
}

function harness(at = DAY) {
  const h = { clock: Date.parse(at), db: new Store(), fetches: [], logs: [], reconciles: 0,
    sourceIssue: "", approvalIssue: "", duplicate: null, templateHook: null, transportError: null };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [h.clock])); }
    static now() { return h.clock; }
  }
  const stamp = () => new Stamp(h.clock);
  // Compile whole source modules, not a rewritten guard. Firebase, secrets and network are all mocked.
  function load(relative, imports = {}, overrides = {}) {
    const source = readFileSync(new URL(`src/${relative}`, root), "utf8");
    const exports = {};
    const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const suffix = Object.keys(overrides).map(name => `${name} = __overrides.${name};`).join("\n");
    vm.runInNewContext(output + "\n" + suffix, {
      exports, module: { exports }, __overrides: overrides, Date: Clock, Error, URL, URLSearchParams, AbortSignal, Buffer,
      fetch: async (url, options) => {
        if (h.receiptLookup && url.startsWith("https://api.solapi.com/messages/v4/list?") && !options.method)
          return { ok: true, json: () => h.receiptLookup(url) };
        h.fetches.push({ url, options });
        assert.equal(options?.method, "POST", "provider evidence is mocked independently");
        if (h.transportError) throw h.transportError;
        return { ok: true, json: async () => h.providerResult ?? ({ messageList: [{ messageId: "synthetic-message" }] }) };
      },
      require: id => {
        if (id === "node:crypto") return require(id);
        if (Object.hasOwn(imports, id)) return imports[id];
        throw new Error(`Forbidden runtime import: ${relative}: ${id}`);
      },
    }, { filename: relative, timeout: 2000 });
    return exports;
  }
  const hashes = load("utils/hash.ts");
  const window = load("memberSignup/memberDispatchWindow.ts");
  const recipients = load("alimtalk/testRecipients.ts");
  const history = load("memberSignup/membershipWelcomeHistory.ts", { "node:crypto": require("node:crypto") });
  const welcomePolicy = { MEMBERSHIP_WELCOME_TEMPLATE: { templateId: "synthetic-welcome" }, membershipWelcomeKey: () => "welcome" };
  const welcomeImports = {
    "./memberDispatchWindow": window, "./membershipContractPolicy": { normalizeMembershipPhone: value => value },
    "./membershipWelcomePolicy": welcomePolicy, "./membershipWelcomeReadback": { membershipWelcomeReadbackIssue: () => "" },
    "./membershipWelcomeHistory": history,
  };
  const welcome = load("memberSignup/membershipWelcomeQueue.ts", welcomeImports, {
    inspectMembershipWelcome: async (_deps, sourceId, candidate) => {
      const source = h.db.rows.get(`studiomateMembershipContracts/${sourceId}`);
      const config = h.db.rows.get("systemSettings/membershipContractAutomation");
      return { source, memberIds: [candidate.memberId, "101"], sourceHash: hash(source), configHash: hash(config) };
    }, sourceIssue: () => h.sourceIssue,
  });
  const holding = load("alimtalk/holdingNoticeQueue.ts", {
    "../memberSignup/memberDispatchWindow": window, "firebase-admin/firestore": { Timestamp: Stamp }, "./testRecipients": recipients,
  }, {
    inspect: async (_deps, sourceId) => ({ source: h.db.rows.get(`memberTicketHolds/${sourceId}`), memberHash: "synthetic-member-hash" }),
    currentReads: async (_deps, _tx, checked, _sourceId, _holdId, candidate) => {
      assert.equal(candidate.payload.holdingSourceVersion, checked.source.sourceVersion);
      if (h.sourceIssue) throw new Error(h.sourceIssue);
      return candidate.payload.variables;
    },
  });
  const scheduling = load("alimtalk/holdingNoticeScheduling.ts", {
    "./holdingNoticeQueue": holding, "../memberSignup/membershipWelcomeProvider": {}, "./holdingNoticeProvider": {},
  });
  const deps = { db: h.db, now: () => new Clock(), timestamp: stamp };
  const secret = { value: () => "synthetic-only" };
  const logger = Object.fromEntries(["error", "warn", "info"].map(name => [name, (...args) => h.logs.push([name, ...args])]));
  const runtime = load("alimtalk/holdingNoticeRuntime.ts", {
    "firebase-functions": { logger }, "../config/firebase": { db: h.db },
    "../config/secrets": { solapiApiKey: secret, solapiApiSecret: secret }, "../utils/date": { nowTimestamp: stamp },
    "../memberSignup/memberDispatchWindow": window, "../memberSignup/membershipWelcomeQueue": welcome,
    "./holdingNoticeScheduling": scheduling, "./recipientExclusion": {}, "./testRecipients": recipients,
    "./holdingNoticeProvider": { HOLDING_TEMPLATE: { channelId: "synthetic", templateId: holding.HOLDING_NOTICE_TEMPLATE_CODE },
      holdingProviderReceipt: () => ({ identityProven: true, messageId: "synthetic-message" }) },
    "./holdingNoticeQueue": holding,
  }, { dependencies: () => deps });
  const refs = { alimtalkCandidates: () => h.db.collection("alimtalkCandidates"),
    memberProfiles: () => h.db.collection("memberProfiles"),
    memberProfile: id => h.db.doc(`memberProfiles/${id}`),
    staffs: () => h.db.collection("staffs"),
    privateLessonChartRecord: id => h.db.doc(`privateLessonChartRecords/${id}`),
    privateLessonChartRequest: id => h.db.doc(`privateLessonChartRequests/${id}`),
    booking: id => h.db.doc(`bookings/${id}`),
    alimtalkCandidate: id => h.db.doc(`alimtalkCandidates/${id}`), alimtalkSend: id => h.db.doc(`alimtalkSends/${id}`) };
  const sourceChecks = Object.fromEntries(["targetEligibilityIssue", "privateSurveySendabilityIssue", "renewalCandidateSendabilityIssue",
    "longAbsenceCandidateSendabilityIssue", "instructorLessonConfirmationSendabilityIssue"].map(name => [name, async () => h.sourceIssue]));
  sourceChecks.targetDuplicateIssue = async () => h.duplicate;
  const requests = load("alimtalk/memberDispatchRequests.ts", {
    "../utils/hash": hashes, "./testRecipients": recipients,
  });
  const mealTestWindow = load("alimtalk/recommendedMealTestWindow.ts", {
    "../config/firebase": { db: h.db }, "firebase-admin/firestore": { Timestamp: { now: stamp } },
    "../memberSignup/memberDispatchWindow": window, "./testRecipients": recipients,
    "./templates": { ALIMTALK_TEMPLATES: { recommended_meal_survey: { code: "synthetic-meal" } } },
  });
  const reportRevision = load("privateLessonChart/privateLessonReportRevision.ts", {
    "../utils/date": { nowTimestamp: stamp }, "../utils/hash": hashes,
  });
  const display = load("utils/memberDisplayName.ts");
  const queue = load("alimtalk/processAlimtalkQueue.ts", {
    "./instructorSign": {inspectSignup:()=>assert.fail("non-instructor candidate entered signup")},
    "./combinedConfirmation": {sendCombined:()=>assert.fail("non-instructor candidate entered signup transport")},
    "./longAbsenceLifecycle": load("alimtalk/longAbsenceLifecycle.ts"),
    "../privateLessonChart/privateReportRecipient": load("privateLessonChart/privateReportRecipient.ts", {
      "../config/firebase": { db: h.db }, "../firestore/refs": { refs }, "../utils/memberDisplayName": display,
      "../alimtalk/dedupe": { normalizePhone: v => v.replace(/\D/g, "") },
      "../alimtalk/recipientExclusion": load("alimtalk/recipientExclusion.ts", {
        "../firestore/refs": { refs }, "../utils/memberDisplayName": display,
        "./templates": { ALIMTALK_MEMBER_EXCLUSION_REASONS: { "902": "excluded" } }, "./testRecipients": recipients,
        "../privateSurvey/groupSurveyBookingPolicy": {},
      }),
    }),
    "../utils/hash": hashes,
    "./memberDispatchRequests": requests,
    "./recommendedMealTestWindow": mealTestWindow,
    "../memberSignup/memberDispatchWindow": window,
    "./holdingNoticeRuntime": { ...runtime, reconcileHoldingNoticeQueue: async () => { h.reconciles++; } },
    "./holdingNoticeScheduling": scheduling,
    "./holdingQueueSelection": { selectHoldingQueueCandidates: async query => (await query.get()).docs },
    "./holdingNoticeQueue": holding,
    "../memberSignup/membershipWelcomeRuntime": { reconcileMembershipWelcomeQueue: async () => { h.reconciles++; },
      sendMembershipWelcome: (candidate, transport) => welcome.dispatchMembershipWelcome(deps, candidate, transport) },
    "../memberSignup/membershipWelcomePolicy": welcomePolicy,
    "../memberSignup/membershipWelcomeQueue": { ...welcome, membershipAutomationEnabled: () => true },
    "../memberSignup/membershipWelcomeReadback": { membershipWelcomeReadbackIssue: () => "" },
    "firebase-functions": { logger }, "../config/firebase": { db: h.db },
    "../config/secrets": { solapiApiKey: secret, solapiApiSecret: secret, solapiPfid: secret },
    "../firestore/refs": { refs }, "../utils/errors": { errorMessage: e => e.message },
    "../utils/date": { nowTimestamp: stamp, todayKst: () => new Clock(h.clock + 9 * 3600000).toISOString().slice(0, 10) },
    "../utils/shortLinks": { ensureShortLink: async () => ({ linkId: "synthetic", shortUrl: "https://chart.test/s" }) },
    "./templates": { ALIMTALK_TEMPLATES: { long_absence: { code: "synthetic-absence" }, private_lesson_report: { code: "synthetic-report" } },
      ALIMTALK_TEMPLATE_CHANNEL_IDS: {}, alimtalkDedupePolicy: () => ({ label: "synthetic", windowDays: 7 }) },
    "./eligibility": { isRetryableTemplateStatusIssue: () => false },
    "./dedupe": { normalizePhone: value => value, alimtalkDedupeKey: c => c.candidateId }, "./targetValidationChecks": sourceChecks,
    "./ticketNoticeNativeGuard": { ticketNoticeProof: () => assert.fail("non-ticket queue attempted native ticket proof"),
      claimNativeTicketNoticeTransport: () => assert.fail("non-ticket queue attempted native ticket claim"), TicketNoticeNativeTransportBlocked: class extends Error {} },
    "./ticketNoticeNativeEvidence": { NATIVE_TRANSPORT_AGE_MS: 120000 },
    "./ticketExpiryIdentity": { isTicketExpiryNotice: type => type === "ticket_expiring" || type === "private_ticket_expiring" },
    "./ticketExpiryTransport": { TicketExpiryTransportBlocked: class extends Error {},
      claimTicketExpiryTransport: () => assert.fail("non-expiry queue attempted an expiry transport claim") },
    "./templateStatus": { isAlimtalkTemplateApproved: async () => { await h.templateHook?.(); return true; } },
    "./instructorLessonManagement": { normalizeInstructorLessonManagementNumber: value => value },
    "./instructorLessonDeliveryGuard": { genericInstructorLessonQueueBlock: () => null }, "./testRecipients": recipients,
    "../privateLessonChart/privateLessonReportRevision": reportRevision, "./ticketNoticePolicy": load("alimtalk/ticketNoticePolicy.ts"),
    "./approvalStore": { alimtalkApprovalClaimIssue: async () => h.approvalIssue },
    "../mealPlan/recommendedMealProgram": {}, "../mealPlan/recommendedMealSurvey": {},
    "../instructorLessonRegistration/returningInstructorConfirmationTransport": {
      isFirstReturningConfirmation: () => false,
      returningConfirmationTransportRef: () => assert.fail("non-instructor candidate entered the instructor transport"),
    },
    "../instructorLessonRegistration/instructorLessonConfirmation": { syncInstructorLessonConfirmationOutcome: async () => {} },
  });
  h.setClock = value => { h.clock = Date.parse(value); };
  h.seed = (kind = "generic", extra = {}) => {
    const sourceId = "a".repeat(64);
    const source = { studioId: "5330", memberId: "100", ticketId: "200", sourceVersion: "b".repeat(64),
      observedAt: new Clock(h.clock - 1000).toISOString(), identityVerified: true, noticeStatus: "ready", noticeEligibleHoldIds: ["hold"] };
    const holdingSourceId = holding.holdingSourceId(source);
    const sourceDate = new Clock(h.clock + 9 * 3600000).toISOString().slice(0, 10);
    const id = kind === "holding" ? holding.candidateKey(source, "hold") : kind === "welcome" ? "welcome"
      : kind === "absence" ? `long_absence_100_${sourceDate}` : "generic";
    const candidate = { candidateId: id, studioId: "5330", memberId: "100", memberPhone: "01000000100", memberName: "Synthetic Member",
      type: kind === "holding" ? "manual_review" : kind === "welcome" ? "membership_welcome"
        : kind === "absence" ? "long_absence" : "reservation_open",
      templateCode: kind === "holding" ? holding.HOLDING_NOTICE_TEMPLATE_CODE : kind === "welcome" ? "synthetic-welcome"
        : kind === "absence" ? "synthetic-absence" : "synthetic-generic",
      sourceDate,
      status: "queued", attempts: 0, maxAttempts: kind === "generic" ? 2 : 1, dedupeKey: id, sourceActionKey: id,
      queuedBy: "operator", reviewedByUid: "synthetic-operator", reviewedAt: stamp(), createdAt: new Stamp(h.clock - 10000), updatedAt: stamp(),
      payload: kind === "holding" ? { holdingNotice: true, holdingSourceId, holdingSourceVersion: source.sourceVersion, holdId: "hold", variables: { "#{이름}": "Synthetic Member" } }
        : kind === "welcome" ? { sourceContractId: sourceId } : {}, ...extra };
    if (kind === "holding") candidate.holdingApprovalSnapshot = holding.holdingApprovalSnapshot(candidate);
    h.db.seed(`alimtalkCandidates/${id}`, candidate);
    h.db.seed(`memberTicketHolds/${holdingSourceId}`, source);
    h.db.seed("settings/holdingNotice", { mode: "live", autoSendEnabled: true, canonicalSourcePromoted: true,
      nativeE2eVerified: true, cutoverAt: new Clock(h.clock - 86400000).toISOString() });
    h.db.seed(`studiomateMembershipContracts/${sourceId}`, { contractId: sourceId, welcomeStatus: "ready", completion: { memberId: "100" } });
    h.db.seed("systemSettings/membershipContractAutomation", { enabled: true });
    return id;
  };
  h.row = id => h.db.rows.get(`alimtalkCandidates/${id}`);
  h.claims = family => [...h.db.rows].filter(([path]) => path.startsWith(`${family === "holding" ? "holdingNoticeClaims" : "membershipWelcomeClaims"}/`));
  h.seedReport = (summary = "summary", memberId = "901") => {
    const { onPrivateReportTransition } = load("alimtalk/privateReportDispatch.ts", {
      "node:timers/promises": { setTimeout: async () => {} }, "../config/firebase": { db: h.db }, "../firestore/refs": { refs },
      "../privateLessonChart/privateReportDelivery": load("privateLessonChart/privateReportDelivery.ts"),
      "../privateLessonChart/privateLessonReportRevision": reportRevision, "./processAlimtalkQueue": queue,
      "./templates": { ALIMTALK_TEMPLATES: { private_lesson_report: { code: "synthetic-report" } } },
      "./dedupe": { normalizePhone: value => value },
    });
    const recordId = "plc_synthetic", lessonDate = "2026-10-22", lessonStartAt = stamp();
    const person = { studioId: "5330", memberId, memberName: "Synthetic", memberPhone: "01000000001" };
    h.db.seed("memberProfiles/" + memberId, { studioId: person.studioId, memberId: person.memberId, name: person.memberName,
      phone: person.memberPhone, phoneLast4: "0001" });
    const base = { ...person, bookingId: "booking", staffId: "staff", staffName: "Staff" };
    const request = { ...base, requestId: recordId, lessonDate, lessonStartAt };
    const record = { ...request, recordId, publicSummary: summary, publicNextDirection: "next", updatedAt: stamp() };
    const rev = reportRevision.currentPrivateLessonReportRevision(record);
    const id = reportRevision.privateLessonReportCandidateId(recordId, rev);
    const before = { ...record, approvedRevision: rev, approvedReportSnapshot: reportRevision.createPrivateLessonReportSnapshot(record),
      publicReportApproval: { status: "approved", approvedAt: stamp() } };
    const after = { ...before, publicReportApproval: { ...before.publicReportApproval, status: "queued", candidateId: id } };
    const recordPath = refs.privateLessonChartRecord(recordId).path;
    h.db.seed(recordPath, after);
    h.db.seed(refs.privateLessonChartRequest(recordId).path, request);
    h.db.seed(refs.booking(base.bookingId).path, { ...base, appStatus: "reserved", lectureDate: lessonDate,
      attendanceStatus: "attended", lectureStartAt: lessonStartAt });
    h.db.seed(refs.alimtalkCandidate(id).path, { ...person, candidateId: id, type: "private_lesson_report", status: "queued",
      sourceActionKey: recordId, sourceDate: lessonDate, templateCode: "synthetic-report",
      payload: { recordId, requestId: recordId, reportRevision: rev, reportLinkId: "report" },
      reviewedByUid: "staff:private-chart", reviewedAt: stamp(), updatedAt: stamp(), queuedBy: "auto", attempts: 0 });
    return { id, recordPath, rev, trigger: (from = before, to = after) => onPrivateReportTransition(recordId, from, to),
      before, after, processing: { ...after, publicReportApproval: { ...after.publicReportApproval, status: "processing" } } };
  };
  return Object.assign(h, { queue, runtime, window, holding, welcome, deps, mealTestWindow, recipients, reportRevision });
}

test("private report: approval triggers only its revision; replay and scheduled overlap submit exactly once", async () => {
  const h = harness(), r = h.seedReport(), other = h.seed();
  await r.trigger(r.after, r.after);
  assert.equal(h.fetches.length, 0);
  h.templateHook = async () => {
    h.templateHook = null;
    assert.equal((await h.queue.processAlimtalkCandidate(r.id)).status, "not_claimed");
    await r.trigger();
  };
  const result = await r.trigger();
  assert.equal(result?.status, "sent", result?.lastError);
  assert.equal(h.row(other).status, "queued");
  assert.ok(h.row(r.id).privateReportTransportStartedAt);
  assert.equal(h.row(r.id).payload.inbodyLinkId, "synthetic");
  await r.trigger();
  assert.equal(h.fetches.length, 1);
  const sent = h.db.rows.get(r.recordPath);
  assert.equal(sent.publicReportApproval.status, "sent");
  let gets = 0;
  h.receiptLookup = url => {
    gets++;
    assert.equal(new URL(url).searchParams.get("messageId"), "synthetic-message");
    return { messageList: [{ messageId: "synthetic-message", type: "ATA", status: "COMPLETE", statusCode: "4000",
      to: gets === 1 ? "01000000002" : "01000000001", kakaoOptions: { templateId: "synthetic-report" } }] };
  };
  await r.trigger(r.processing, sent);
  assert.equal(gets, 2);
  const proof = h.db.rows.get(r.recordPath)["publicReportApproval.receipt"];
  assert.equal(proof.status, "delivered");
  assert.equal(proof.revision, r.rev);
  await r.trigger(sent, sent);
  assert.equal(h.fetches.length, 1);
});

test("private report: quiet hours leave queued, scheduled fallback after opening does not need the browser", async () => {
  const h = harness(CLOSE), r = h.seedReport();
  await r.trigger();
  assert.equal(h.fetches.length, 0);
  assert.equal(h.row(r.id).status, "queued");
  h.setClock(OPEN);
  await h.queue.processAlimtalkQueue({ scheduledReturning: true });
  await r.trigger();
  await h.queue.processAlimtalkQueue();
  assert.equal(h.row(r.id).status, "sent");
  assert.equal(h.fetches.length, 1);
});

for (const scenario of ["revision", "cancelled", "recipient", "other-type", "exclusion", "duplicate", "attempted",
  "changed-at-claim", "prior-send", "transport-marker", "late-cancellation", "night-boundary"]) {
  test(`private report: ${scenario} prevents immediate transport`, async () => {
    const h = harness(), r = h.seedReport();
    const row = h.row(r.id);
    if (scenario === "revision") h.db.patch(r.recordPath, { publicSummary: "changed" });
    if (scenario === "cancelled") h.db.patch("bookings/booking", { appStatus: "cancelled" });
    if (scenario === "recipient") h.db.patch(r.recordPath, { memberPhone: "01000000002" });
    if (scenario === "other-type") row.type = "reservation_open";
    if (scenario === "exclusion") h.sourceIssue = "excluded";
    if (scenario === "duplicate") h.duplicate = "duplicate";
    if (scenario === "attempted") row.attempts = 1;
    if (scenario === "changed-at-claim") h.db.beforeTransaction = () => { row.type = "reservation_open"; };
    if (scenario === "prior-send") h.db.seed(`alimtalkSends/${r.id}`, { status: "done" });
    if (scenario === "transport-marker") row.privateReportTransportStartedAt = new Stamp(h.clock);
    if (scenario === "late-cancellation") h.templateHook = () => h.db.patch("bookings/booking", { appStatus: "cancelled" });
    if (scenario === "night-boundary") h.templateHook = () => h.setClock(CLOSE);
    await r.trigger();
    assert.equal(h.fetches.length, 0);
    if (scenario === "night-boundary") assert.equal(h.row(r.id).status, "queued");
    if (["exclusion", "duplicate"].includes(scenario))
      assert.equal(h.db.rows.get(r.recordPath).publicReportApproval.status, "failed");
  });
}

test("private report: an ambiguous POST blocks edits and another revision of that record", async () => {
  const h = harness(), a = h.seedReport();
  h.transportError = new Error("timeout");
  await a.trigger();
  const first = h.db.rows.get(a.recordPath);
  assert.equal(first.privateReportTransportCandidateId, a.id);
  assert.match(h.reportRevision.privateLessonReportMutationLockReason(first), /결과/);
  h.transportError = null;
  const b = h.seedReport("revised");
  assert.notEqual(b.id, a.id);
  // Even an old client replacing the approval cannot bypass the previous transport history.
  await b.trigger();
  await h.queue.processAlimtalkQueue();
  assert.equal(h.fetches.length, 1);
});

for (const change of ["changed-phone", "shared-phone", "merged", "excluded", "staff", "previous-day-unchecked"]) {
  test(`private report: last-mile ${change} blocks the send`, async () => {
    const h = harness(), r = h.seedReport();
    h.templateHook = () => {
      if (change === "changed-phone") h.db.patch("memberProfiles/901", { phone: "01000000002" });
      if (change === "shared-phone") h.db.seed("memberProfiles/902", { phone: "010-0000-0001" });
      if (change === "merged") h.db.patch("memberProfiles/901", { mergedInto: "902" });
      if (change === "excluded") h.db.patch("memberProfiles/901", { externalActionEligible: false });
      if (change === "staff") h.db.patch("memberProfiles/901", { memberGrade: "스텝" });
      if (change === "previous-day-unchecked") {
        h.db.patch("bookings/booking", { attendanceStatus: "unchecked" });
        h.setClock(OPEN);
      }
    };
    await r.trigger();
    assert.equal(h.fetches.length, 0);
    assert.equal(h.db.rows.get(r.recordPath).publicReportApproval.status, "failed");
  });
}

function addReportAlias(h, id = "excel_legacy") {
  const phone = "01000000001", resolvedAt = new Stamp(h.clock - 10_000);
  const mergedMemberIds = [...(h.db.rows.get("memberProfiles/901").mergedMemberIds || []), id];
  h.db.patch("memberProfiles/901", { mergedMemberIds, memberMerge: {
    strategy: "phone_canonical", role: "keeper", phone, mergedMemberIds,
  } });
  const path = "memberProfiles/" + id, proof = "studiomateMemberIdLookupJobs/studiomate_member_id_lookup_" + id;
  h.db.seed(path, { studioId: "5330", memberId: id, phone, phoneLast4: "0001", name: "Synthetic",
    status: "merged", externalActionEligible: false, canonicalMemberId: "901", mergedInto: "901",
    memberMerge: { strategy: "phone_canonical", role: "merged", phone, canonicalMemberId: "901" },
    studiomateMemberId: "901", studiomateMemberIdResolvedAt: resolvedAt });
  h.db.seed(proof, { status: "done", memberId: id, studioId: "5330", studiomateMemberId: "901",
    memberName: "Synthetic", memberPhone: phone, resolvedAt });
  return { path, proof };
}

for (const mode of ["verified", "two-verified", "unresolved", "one-way", "wrong-source", "wrong-studio",
  "different-name", "wrong-phone", "wrong-time", "active", "staff", "third-member", "odd-phone", "legacy-phone", "alias-target"]) {
  test(`private report: only corroborated inactive merged imports collapse: ${mode}`, async () => {
    const h = harness(), r = h.seedReport(), { path, proof } = addReportAlias(h);
    if (mode === "two-verified") addReportAlias(h, "excel_other");
    if (mode === "unresolved") h.db.rows.delete(proof);
    if (mode === "one-way") h.db.patch("memberProfiles/901", { mergedMemberIds: [] });
    if (mode === "wrong-source") h.db.patch(proof, { studiomateMemberId: "903" });
    if (mode === "wrong-studio") h.db.patch(path, { studioId: "5999" });
    if (mode === "different-name") {
      h.db.patch(path, { name: "Other" });
      h.db.patch(proof, { memberName: "Other" });
    }
    if (mode === "wrong-phone") h.db.patch(proof, { memberPhone: "01000000002" });
    if (mode === "wrong-time") h.db.patch(proof, { resolvedAt: new Stamp(h.clock) });
    if (mode === "active") h.db.patch(path, { externalActionEligible: true });
    if (mode === "staff") h.db.patch(path, { memberGrade: "스텝" });
    if (mode === "third-member" || mode === "odd-phone") h.db.seed("memberProfiles/903", {
      memberId: "903", name: "Synthetic", phone: mode === "odd-phone" ? "010.0000.0001" : "01000000001", phoneLast4: "0001",
    });
    if (mode === "alias-target") h.row(r.id).memberId = "excel_legacy";
    if (mode === "legacy-phone") h.db.seed("memberProfiles/903", { studioId: "5330", phone: "010.0000.0001" });
    await r.trigger();
    await r.trigger();
    assert.equal(h.fetches.length, ["verified", "two-verified"].includes(mode) ? 1 : 0);
  });
}

for (const mode of ["verified", "no-proof", "superseded", "conflict", "changed", "native-exclusion"]) {
  test(`private report: linked import ${mode} must retain one exact source and lookup`, async () => {
    const memberId = "excel_synthetic", h = harness(), r = h.seedReport("summary", memberId);
    const native = mode === "native-exclusion" ? "902" : "901";
    const resolvedAt = new Stamp(h.clock - 10_000);
    h.db.patch("memberProfiles/" + memberId, { studiomateMemberId: native, studiomateMemberIdResolvedAt: resolvedAt });
    if (mode !== "no-proof") h.db.seed("studiomateMemberIdLookupJobs/studiomate_member_id_lookup_" + memberId, {
      status: "done", memberId, studioId: "5330", studiomateMemberId: native, memberName: "Synthetic",
      memberPhone: mode === "changed" ? "01000000002" : "01000000001", resolvedAt,
    });
    if (mode === "superseded") h.db.seed("memberProfiles/901", { memberId: native });
    if (mode === "conflict") h.db.seed("memberProfiles/other", { studiomateMemberId: native });
    await r.trigger();
    assert.equal(h.fetches.length, mode === "verified" ? 1 : 0);
  });
}

for (const mode of ["clear", "not-cleared", "other-day", "source-change", "receipt", "missing-marker", "started",
  "prior-revision", "excluded", "quiet", "changed-while-checking", "changed-after-claim", "expired", "closing",
  "ambiguous-post", "accepted-chart-write-failed", "unknown-ledger-field"]) {
  test(`private report: an operator may reclaim only one proven pre-transport failure: ${mode}`, async () => {
    const h = harness(), r = h.seedReport(), other = h.seed();
    const { proof } = addReportAlias(h);
    h.db.patch(proof, { status: "pending" });
    await r.trigger();
    const path = "alimtalkSends/" + r.id, row = h.row(r.id);
    assert.equal(row.status, "failed");
    assert.equal(row.privateReportTransportStartedAt, null);
    assert.equal(h.fetches.length, 0);
    const target = { recordId: r.after.recordId, revision: r.rev, memberId: row.memberId,
      bookingId: r.after.bookingId, lessonDate: row.sourceDate, failedAtMs: row.updatedAt.toMillis() };
    h.db.patch(proof, { status: "done" });
    assert.equal((await h.queue.processAlimtalkCandidate(r.id)).status, "not_claimed");
    if (mode === "other-day") target.lessonDate = "2026-10-23";
    if (mode === "source-change") h.db.patch(r.recordPath, { publicSummary: "revised" });
    if (mode === "receipt") h.db.patch(path, { solapiMessageId: "prior" });
    if (mode === "unknown-ledger-field") h.db.patch(path, { providerAcceptance: "unknown" });
    if (mode === "missing-marker") delete row.privateReportTransportStartedAt;
    if (mode === "started") row.privateReportTransportStartedAt = new Stamp(h.clock);
    if (mode === "prior-revision") h.db.seed("alimtalkCandidates/old", { ...row, candidateId: "old" });
    if (mode === "excluded") h.db.patch("memberProfiles/901", { externalActionEligible: false });
    if (mode === "quiet") h.setClock(CLOSE);
    if (mode === "changed-after-claim") h.templateHook = () => h.db.patch(path, { solapiMessageId: "late" });
    if (mode === "ambiguous-post") h.transportError = new Error("timeout");
    if (mode === "expired") h.templateHook = () => { h.clock += 61_000; };
    if (mode === "closing") h.templateHook = () => h.setClock(CLOSE);
    if (mode === "accepted-chart-write-failed") h.templateHook = () => {
      h.db.afterTransaction = () => { h.db.failNextTransaction = true; };
    };
    const result = await h.queue.recoverUnsentPrivateReport(target, async () => {
      if (mode === "changed-while-checking") row.status = "sent";
      return mode !== "not-cleared";
    });
    if (mode === "clear") {
      assert.equal(result.status, "sent", result.lastError);
      assert.equal(h.row(r.id).attempts, 2);
      assert.equal(h.db.rows.get(r.recordPath).sentRevision, r.rev);
      assert.equal(h.db.rows.get(path).privateReportRecovery.lastError, row.lastError);
      assert.equal(h.db.rows.get(path).status, "done");
    }
    if (mode === "accepted-chart-write-failed") {
      assert.equal(result.lastError, "private_report_accepted_reconcile_only");
      assert.equal(h.db.rows.get(path).solapiMessageId, "synthetic-message");
      assert.equal(h.db.rows.get(path).status, "done");
    }
    if (mode === "not-cleared") assert.equal(result.status, "not_claimed");
    if (mode === "closing") assert.notEqual(h.row(r.id).status, "queued");
    assert.equal((await h.queue.recoverUnsentPrivateReport(target, async () => mode !== "not-cleared")).status, "not_claimed");
    assert.equal(h.fetches.length, ["clear", "ambiguous-post", "accepted-chart-write-failed"].includes(mode) ? 1 : 0);
    assert.equal(h.row(other).status, "queued");
  });
}

test("private report: scheduled recovery is only possible with durable evidence of no transport", async () => {
  const h = harness(), r = h.seedReport();
  await h.queue.claimCandidate(h.row(r.id));
  assert.equal(h.row(r.id).privateReportTransportStartedAt, null);
  h.clock += 11 * 60_000;
  delete h.row(r.id).privateReportTransportStartedAt;
  await h.queue.processAlimtalkQueue();
  assert.equal(h.fetches.length, 0, "old lease without a marker is ambiguous");
  h.row(r.id).privateReportTransportStartedAt = new Stamp(h.clock);
  await h.queue.processAlimtalkQueue();
  assert.equal(h.fetches.length, 0, "a started transport must never be replayed");
  h.row(r.id).privateReportTransportStartedAt = null;
  await h.queue.processAlimtalkQueue();
  assert.equal(h.fetches.length, 1);
});

test("private report: unknown POST outcome never replays, even after the stale lease timeout", async () => {
  const h = harness(), r = h.seedReport();
  h.transportError = new Error("timeout");
  await r.trigger();
  assert.equal(h.fetches.length, 1);
  h.clock += 11 * 60_000;
  await r.trigger();
  await h.queue.processAlimtalkQueue();
  assert.equal(h.fetches.length, 1);
});

test("cloud queue, single-candidate and direct sender never transport long absence without native readback", async () => {
  const h = harness(), id = h.seed("absence"), other = h.seed();
  assert.equal((await h.queue.processAlimtalkCandidate(id)).status, "deferred");
  await assert.rejects(() => h.queue.sendSolapiAlimtalk(h.row(id)), /long_absence_native_holding_reader_required/);
  await h.queue.processAlimtalkQueue();
  assert.equal(h.row(id).status, "queued");
  assert.equal(h.row(other).status, "sent");
  assert.equal(h.fetches.length, 1);
  assert.ok(!h.db.rows.has(`alimtalkSends/${id}`));
});

for (const [mode, expected, reason] of [
  ["held", "skipped", "long_absence_native_holding_active"],
  ["throw", "deferred", "long_absence_native_holding_unverified"],
  ["unverified", "deferred", "long_absence_native_holding_unverified"],
  ["old", "deferred", "long_absence_native_holding_unverified"],
  ["future", "deferred", "long_absence_native_holding_unverified"],
  ["slow", "deferred", "long_absence_native_holding_unverified"],
  ["changed_approval", "deferred", "long_absence_native_holding_unverified"],
  ["intent_unavailable", "deferred", "long_absence_native_holding_unverified"],
  ["attendance_changed", "skipped", "long_absence_source_recheck_blocked"],
]) test(`Mac last-mile holding guard: ${mode} cannot consume an attempt or start provider transport`, async () => {
  const h = harness(), id = h.seed("absence");
  const result = await h.queue.processLongAbsenceWithNativeHolding(id, async member => {
    assert.deepEqual(JSON.parse(JSON.stringify(member)), {
      studioId: "5330", memberId: "100", memberName: "Synthetic Member", memberPhone: "01000000100",
    });
    if (mode === "throw") throw Error("private native error");
    const observedAt = new Date(h.clock + (mode === "old" ? -1 : mode === "future" ? 1 : 0)).toISOString();
    if (mode === "changed_approval") h.approvalIssue = "synthetic_approval_changed";
    if (mode === "intent_unavailable") h.db.failNextTransaction = true;
    if (mode === "attendance_changed") h.sourceIssue = "synthetic recent attendance or upcoming reservation";
    if (mode === "slow") h.clock += 31_000;
    return { status: mode === "held" ? "holding" : mode === "unverified" ? "unverified" : "clear", observedAt };
  });
  assert.equal(result.status, expected);
  assert.equal(h.row(id).reasonCode, reason);
  assert.equal(h.row(id).attempts, 0);
  assert.equal(h.row(id).longAbsenceTransportStartedAt, undefined);
  assert.equal(h.fetches.length, 0);
  assert.ok(!h.db.rows.has(`alimtalkSends/${id}`));
});

test("Mac native proof and lease are rechecked before one transport; uncertain outcomes never replay", async () => {
  for (const outcome of ["accepted", "timeout", "unclear_receipt"]) {
    const h = harness(), id = h.seed("absence");
    if (outcome === "timeout") h.transportError = Error("synthetic timeout");
    if (outcome === "unclear_receipt") h.providerResult = {};
    const reader = async () => ({ status: "clear", observedAt: new Date(h.clock).toISOString() });
    assert.equal((await h.queue.processLongAbsenceWithNativeHolding(id, reader)).status, outcome === "accepted" ? "sent" : "deferred");
    assert.ok(h.row(id).longAbsenceTransportStartedAt);
    if (outcome === "accepted") {
      assert.equal(h.row(id).status, "sent");
      assert.equal(h.db.rows.get(`alimtalkSends/${id}`)?.solapiMessageId, "synthetic-message");
    } else {
      assert.equal(h.row(id).status, "reviewed");
      assert.equal(h.row(id).reasonCode, "long_absence_transport_review_required");
      assert.ok(!h.db.rows.has(`alimtalkSends/${id}`));
    }
    h.db.patch(`alimtalkCandidates/${id}`, { status: "queued" });
    assert.equal((await h.queue.processLongAbsenceWithNativeHolding(id, reader)).status, "not_claimed");
    assert.equal(h.fetches.length, 1);
  }
});

test("prior-day maintenance expires untouched rows, isolates ambiguous rows and repairs exact receipts without sending", async () => {
  for (const scenario of ["untouched", "in_flight", "legacy_failed_ledger", "receipt", "wrong_member"]) {
    const h = harness("2026-10-22T03:00:00Z"), id = h.seed("absence"),
      old = "long_absence_100_2026-10-21";
    h.db.seed(`alimtalkCandidates/${old}`, { ...h.row(id), sourceDate: "2026-10-21", candidateId: old,
      status: scenario === "in_flight" ? "processing" : "queued" });
    if (["legacy_failed_ledger", "receipt", "wrong_member"].includes(scenario))
      h.db.seed(`alimtalkSends/${old}`, { ...h.row(old), status: scenario === "legacy_failed_ledger" ? "failed" : "done",
        memberId: scenario === "wrong_member" ? "999" : "100", attempts: 1, solapiMessageId: "exact-receipt" });
    assert.equal(await h.queue.closeStaleLongAbsenceCandidate(id), null);
    const expected = scenario === "untouched" ? "expired" : scenario === "receipt" ? "reconciled" : "review";
    const before = h.row(old).status;
    assert.equal(await h.queue.closeStaleLongAbsenceCandidate(old), expected);
    assert.equal(h.row(old).status, before, "default shadow must not mutate a live candidate");
    assert.equal(await h.queue.closeStaleLongAbsenceCandidate(old, { preview: false }), expected);
    assert.equal(await h.queue.closeStaleLongAbsenceCandidate(old), null);
    assert.equal(h.row(old).status, scenario === "untouched" ? "skipped" : scenario === "receipt" ? "sent" : "reviewed");
    assert.equal(h.fetches.length, 0);
  }
});

test("exact legacy queue IDs can expire via maintenance but never enter native transport", async () => {
  const h = harness("2026-10-22T03:00:00Z"), id = h.seed("absence"), memberId = "legacy_100";
  const legacyToday = `long_absence_${memberId}_2026-10-22`, legacyOld = `long_absence_${memberId}_2026-10-21`;
  h.db.seed(`alimtalkCandidates/${legacyToday}`, { ...h.row(id), memberId, candidateId: legacyToday });
  h.db.seed(`alimtalkCandidates/${legacyOld}`, { ...h.row(id), memberId, candidateId: legacyOld, sourceDate: "2026-10-21" });
  const result = await h.queue.processLongAbsenceWithNativeHolding(legacyToday,
    () => assert.fail("legacy alias must not reach native lookup"));
  assert.equal(result.status, "not_claimed");
  assert.equal(await h.queue.closeStaleLongAbsenceCandidate(legacyToday), null);
  assert.equal(await h.queue.closeStaleLongAbsenceCandidate(legacyOld), "expired");
  assert.equal(h.row(legacyOld).status, "queued");
  assert.equal(h.fetches.length, 0);
});

test("a newer daily candidate cannot evade unresolved transport in the previous 14 KST days", async () => {
  for (const [date, blocked] of [["2026-10-08", true], ["2026-10-07", false]]) {
    const h = harness("2026-10-22T03:00:00Z"), id = h.seed("absence"), old = `long_absence_100_${date}`;
    h.db.seed(`alimtalkCandidates/${old}`, { ...h.row(id), sourceDate: date, candidateId: old,
      status: "skipped", reasonCode: "stale_source_date", longAbsenceReceiptReviewRequired: true });
    const result = await h.queue.processLongAbsenceWithNativeHolding(id,
      async () => ({ status: "clear", observedAt: new Date(h.clock).toISOString() }));
    assert.equal(result.status, blocked ? "deferred" : "sent");
    assert.equal(h.fetches.length, blocked ? 0 : 1);
    if (blocked) assert.equal(h.row(id).reasonCode, "long_absence_prior_receipt_unverified");
  }
});

test("Mac gate rejects a replaced target and a KST time-window crossing during native read", async () => {
  for (const change of ["different_recipient", "closing_time"]) {
    const h = harness("2026-10-22T13:59:59.000Z"), id = h.seed("absence");
    const result = await h.queue.processLongAbsenceWithNativeHolding(id, async () => {
      if (change === "different_recipient") h.db.patch(`alimtalkCandidates/${id}`, { memberPhone: "01000001999" });
      else h.clock += 1000;
      return { status: "clear", observedAt: new Date(h.clock).toISOString() };
    });
    assert.equal(result.status, "deferred");
    assert.equal(h.fetches.length, 0);
    assert.equal(h.row(id).attempts, 0);
  }
});

test("one approved meal test passes real queue transport guards once at night without opening ordinary sends", async () => {
  const h = harness("2026-10-28T16:00:00Z"), p = h.mealTestWindow;
  const target = h.recipients.primaryAlimtalkTestRecipient(), id = p.MEAL_TEST_REQUEST, cid = p.MEAL_TEST_CANDIDATE;
  const token = "a".repeat(48), surveyUrl = `https://in.archivepilates.com/recommendedMealSurvey/?id=${id}&token=${token}`;
  const reportUrl = `https://in.archivepilates.com/recommendedMealPlan/?id=${id}&token=${token}`;
  const candidate = { candidateId: cid, type: "recommended_meal_survey", sourceActionKey: id, studioId: "5330",
    memberId: target.memberId, memberName: target.name, memberPhone: target.phone, templateCode: "synthetic-meal",
    status: "queued", queuedBy: "operator", reviewedByUid: "synthetic-operator", attempts: 0, maxAttempts: 1,
    createdAt: new Stamp(h.clock), updatedAt: new Stamp(h.clock), payload: { quietHoursTestCampaign: p.MEAL_TEST_CAMPAIGN,
      surveyId: id, accessToken: token, surveyUrl, reportUrl, shortLinkId: "s-test", shortUrl: "https://in.archivepilates.com/s/s-test/",
      reportLinkId: "r-test", reportShortUrl: "https://in.archivepilates.com/s/r-test/" } };
  h.db.seed(`alimtalkCandidates/${cid}`, candidate);
  h.db.seed(`recommendedMealProgramRequests/${id}`, { ...candidate, requestId: id,
    accessTokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Stamp(h.clock + 86400000),
    surveyUrl, reportUrl, shortLinkId: "s-test", shortUrl: candidate.payload.shortUrl,
    reportShortLinkId: "r-test", reportShortUrl: candidate.payload.reportShortUrl });
  h.db.seed("shortLinks/s-test", { linkId: "s-test", active: true, type: "recommended_meal_survey", targetUrl: surveyUrl, sourceId: id });
  h.db.seed("shortLinks/r-test", { linkId: "r-test", active: true, type: "recommended_meal_report", targetUrl: reportUrl, sourceId: `${id}-report` });
  h.db.seed(p.MEAL_TEST_APPROVAL, { status: "approved", approved: true, campaign: p.MEAL_TEST_CAMPAIGN,
    candidateId: cid, memberId: target.memberId, templateCode: "synthetic-meal",
    phoneSha256: createHash("sha256").update(target.phone).digest("hex"),
    notBefore: new Date(h.clock - 1000).toISOString(), expiresAt: new Date(h.clock + 3600000).toISOString() });
  const result = await h.queue.processAlimtalkCandidate(cid);
  assert.equal(result.status, "sent", result.lastError);
  assert.equal(h.fetches.length, 1);
  assert.equal(h.db.rows.get(p.MEAL_TEST_APPROVAL).status, "attempted_do_not_replay");
  assert.equal((await h.queue.processAlimtalkCandidate(cid)).status, "deferred");
  const normal = h.seed();
  assert.equal((await h.queue.processAlimtalkCandidate(normal)).status, "deferred");
  assert.equal(h.fetches.length, 1);
});

for (const [at, allowed, next] of [
  ["2026-10-22T13:59:59.999Z", true, null], [CLOSE, false, OPEN],
  ["2026-10-22T15:00:00.000Z", false, OPEN], ["2026-10-22T23:59:59.999Z", false, OPEN], [OPEN, true, null],
]) test(`actual policy and both entrypoints at ${at}`, async () => {
  const h = harness(at), id = h.seed("generic", { testOverride: true, payload: { testOverride: "true" } });
  assert.equal(h.window.memberDispatchWindow().allowed, allowed);
  assert.equal(h.window.memberDispatchWindow().nextAllowedAt, next);
  if (allowed) return;
  const result = await h.queue.processAlimtalkCandidate(id);
  assert.equal(result.status, "deferred"); assert.equal(result.nextEligibleAt, next);
  const batch = await h.queue.processAlimtalkQueue();
  assert.equal(batch.failed, 0); assert.equal(batch.sent, 0); assert.equal(batch.processed, 0); assert.equal(batch.deferred, 1);
  assert.equal(h.row(id).status, "queued"); assert.equal(h.row(id).attempts, 0); assert.equal(h.row(id).nextEligibleAt, next);
  assert.equal(h.row(id).queuedBy, "operator"); assert.equal(h.row(id).payload.testOverride, "true");
  assert.equal(h.fetches.length, 0); assert.equal(h.reconciles, 0); assert.equal(h.db.rows.has(`alimtalkSends/${id}`), false);
});

test("night guards never reclaim someone else's processing row or resurrect terminal/review rows", async () => {
  for (const status of ["processing", "sent", "failed", "reviewed", "skipped"]) {
    const h = harness(CLOSE), id = h.seed("generic", { status, queueLeaseId: "other-worker", attempts: 1 });
    const before = copy(h.row(id));
    assert.equal((await h.queue.processAlimtalkCandidate(id)).status, "deferred");
    assert.deepEqual(h.row(id), before); assert.equal(h.db.writes.length, 0);
  }
});

test("claim transaction rechecks the clock and future due field before creating a processing lease", async () => {
  const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed();
  h.db.beforeTransaction = () => h.setClock(CLOSE);
  assert.equal((await h.queue.processAlimtalkCandidate(id)).status, "deferred");
  assert.equal(h.row(id).status, "queued"); assert.equal(h.row(id).nextEligibleAt, OPEN); assert.equal(h.fetches.length, 0);
  h.setClock(DAY); h.db.patch(`alimtalkCandidates/${id}`, { nextEligibleAt: OPEN });
  assert.equal(await h.queue.claimCandidate(h.row(id)), null); assert.equal(h.row(id).status, "queued");
});

for (const entry of ["candidate", "queue"]) test(`${entry}: final fetch guard at 23:00 restores own queued lease without attempt/failure`, async () => {
  const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed("generic", { attempts: 1 });
  h.templateHook = () => {
    // Model an asynchronous template/short-link read, including the sender's own timestamp update.
    h.setClock(CLOSE); h.db.patch(`alimtalkCandidates/${id}`, { updatedAt: new Stamp(h.clock + 1), payload: { shortLinkId: "synthetic" } });
  };
  const result = entry === "candidate" ? await h.queue.processAlimtalkCandidate(id) : await h.queue.processAlimtalkQueue();
  assert.equal(entry === "candidate" ? result.status : result.deferred, entry === "candidate" ? "deferred" : 1);
  assert.equal(h.row(id).status, "queued"); assert.equal(h.row(id).attempts, 1); assert.equal(h.row(id).nextEligibleAt, OPEN);
  assert.equal(h.row(id).payload.shortLinkId, "synthetic"); assert.equal(h.fetches.length, 0);
  assert.equal(h.db.rows.has(`alimtalkSends/${id}`), false);
});

test("last-mile guard cannot reset a newer worker's lease", async () => {
  const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed();
  h.templateHook = () => { h.setClock(CLOSE); h.db.patch(`alimtalkCandidates/${id}`, { queueLeaseId: "newer-worker" }); };
  assert.equal((await h.queue.processAlimtalkCandidate(id)).status, "deferred");
  assert.equal(h.row(id).status, "processing"); assert.equal(h.row(id).queueLeaseId, "newer-worker"); assert.equal(h.fetches.length, 0);
});

async function deferAfterPrivateClaim(h, family, id, mutation) {
  const claimed = await h.queue.claimCandidate(h.row(id));
  assert.ok(claimed);
  h.db.afterTransaction = () => { h.setClock(CLOSE); mutation?.(); };
  const result = await h.queue.sendSolapiAlimtalk(claimed).then(() => assert.fail("unexpected send"), error => error);
  assert.equal(h.window.isMemberDispatchDeferred(result), true, result?.stack);
  assert.equal(h.fetches.length, 0);
  return result;
}

for (const family of ["holding", "welcome"]) {
  test(`${family}: pure service claim uses trusted dependency clock, not the caller's selection clock`, async () => {
    const h = harness(DAY), id = h.seed(family);
    const candidate = await h.queue.claimCandidate(h.row(id));
    h.deps.now = () => new Date(CLOSE);
    const transport = async () => assert.fail("closed service window must not invoke transport");
    await assert.rejects(family === "holding" ? h.holding.dispatchHoldingNotice(h.deps, candidate, transport)
      : h.welcome.dispatchMembershipWelcome(h.deps, candidate, transport), error => h.window.isMemberDispatchDeferred(error));
    assert.equal(h.claims(family).length, 0); assert.equal(h.row(id).attempts, 0);
    assert.equal(h.fetches.length, 0);
  });

  for (const entry of ["candidate", "queue"]) test(`${family}/${entry}: outer processor preserves typed last-mile deferral without failed bookkeeping`, async () => {
    const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed(family);
    h.db.afterTransaction = () => { h.db.afterTransaction = () => h.setClock(CLOSE); };
    const result = entry === "candidate" ? await h.queue.processAlimtalkCandidate(id) : await h.queue.processAlimtalkQueue();
    assert.equal(entry === "candidate" ? result.status : result.deferred, entry === "candidate" ? "deferred" : 1);
    assert.equal(h.row(id).status, "queued"); assert.equal(h.row(id).attempts, 0); assert.equal(h.fetches.length, 0);
    assert.equal(h.db.rows.get(`alimtalkSends/${id}`)?.status === "failed", false);
    for (const [, claim] of h.claims(family)) assert.equal(claim.status, "deferred_pretransport");
  });

  test(`${family}: outer processor reports hold persistence failure as review-required, not automatic completion`, async () => {
    const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed(family);
    h.db.afterTransaction = () => { h.db.afterTransaction = () => { h.setClock(CLOSE); h.db.failNextTransaction = true; }; };
    const result = await h.queue.processAlimtalkCandidate(id);
    assert.equal(result.status, "deferred"); assert.match(result.lastError, /quiet_hold_review_required/);
    assert.equal(result.nextEligibleAt, null); assert.equal(h.fetches.length, 0); assert.equal(h.row(id).status, "processing");
    assert.equal(h.db.rows.get(`alimtalkSends/${id}`)?.status === "failed", false);
    for (const [, claim] of h.claims(family)) assert.equal(claim.status, "attempting");
  });

  test(`${family}: crossed-23 claim remains auditable, zero attempts, and safely resumes once after 09:00`, async () => {
    const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed(family);
    await deferAfterPrivateClaim(h, family, id);
    const claims = h.claims(family);
    assert.equal(claims.length, family === "holding" ? 1 : 3);
    for (const [, claim] of claims) {
      assert.equal(claim.status, "deferred_pretransport"); assert.equal(claim.externalAttempted, false);
      assert.equal(claim.nextEligibleAt, OPEN); assert.equal(claim.pretransportDeferrals.length, 1);
      assert.ok(claim.attemptedAt); assert.ok(claim.pretransportDeferrals[0].reservedAt);
    }
    assert.equal(h.row(id).status, "queued"); assert.equal(h.row(id).attempts, 0); assert.equal(h.row(id).providerAttemptedAt, null);
    assert.equal(h.row(id).reviewedByUid, "synthetic-operator"); assert.equal(h.row(id).nextEligibleAt, OPEN);
    const keys = claims.map(([path]) => path);
    if (family === "holding") {
      const send = h.db.rows.get(`alimtalkSends/${id}`);
      assert.equal(send.status, "queued"); assert.equal(send.attempts, 0); assert.equal(send.providerOutcome, "deferred_pretransport");
      assert.equal(send.nextRunAt.toMillis(), Date.parse(OPEN));
    }
    h.setClock(OPEN);
    if (family === "holding") h.db.patch(`memberTicketHolds/${h.row(id).payload.holdingSourceId}`, { observedAt: new Date(h.clock).toISOString() });
    const resumed = await h.queue.processAlimtalkCandidate(id);
    assert.equal(resumed.status, "sent"); assert.equal(h.fetches.length, 1); assert.equal(h.row(id).attempts, 1);
    assert.deepEqual(h.claims(family).map(([path]) => path), keys);
    for (const [, claim] of h.claims(family)) {
      assert.equal(claim.status, "accepted"); assert.equal(claim.pretransportDeferrals.length, 1);
      assert.equal(claim.externalAttempted, true);
    }
    const again = await h.queue.processAlimtalkCandidate(id);
    assert.equal(again.status, "not_claimed"); assert.equal(h.fetches.length, 1);
  });

  test(`${family}: inability to record pretransport hold retains claims and typed review-required error, never unknown/failed`, async () => {
    const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed(family);
    const error = await deferAfterPrivateClaim(h, family, id, () => { h.db.failNextTransaction = true; });
    assert.match(error.pretransportStateIssue, /quiet_hold_review_required/);
    for (const [, claim] of h.claims(family)) assert.equal(claim.status, "attempting");
    assert.equal(h.row(id).status, "processing"); assert.equal(h.row(id).attempts, 1);
    assert.equal(h.db.rows.get(`alimtalkSends/${id}`)?.status === "failed", false);
  });

  for (const mutation of ["accepted", "unknown", "missing-proof", "receipt", "different-event"]) {
    test(`${family}: ${mutation} claim cannot use the safe-resume exception`, async () => {
      const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed(family);
      await deferAfterPrivateClaim(h, family, id);
      h.setClock(OPEN);
      const [path] = h.claims(family)[0];
      if (["accepted", "unknown"].includes(mutation)) h.db.patch(path, { status: mutation });
      if (mutation === "missing-proof") h.db.patch(path, { externalAttempted: null });
      if (mutation === "receipt") h.db.patch(path, { messageId: "prior-provider-id" });
      if (mutation === "different-event") h.db.patch(`alimtalkCandidates/${id}`, {
        payload: { ...h.row(id).payload, sourceContractId: "c".repeat(64), holdingSourceVersion: "c".repeat(64) },
      });
      const candidate = copy(h.row(id)); candidate.status = "processing";
      h.db.seed(`alimtalkCandidates/${id}`, candidate);
      await assert.rejects(h.queue.sendSolapiAlimtalk(candidate));
      assert.equal(h.fetches.length, 0); assert.equal(h.db.rows.get(path).status, ["accepted", "unknown"].includes(mutation) ? mutation : "deferred_pretransport");
    });
  }
}

test("holding reconciliation keeps proven deferred pair pending under the original canonical version", async () => {
  const h = harness("2026-10-22T13:59:59.999Z"), id = h.seed("holding");
  await deferAfterPrivateClaim(h, "holding", id);
  await h.runtime.reconcileHoldingNoticeQueue();
  const source = h.db.rows.get(`memberTicketHolds/${h.row(id).payload.holdingSourceId}`);
  assert.equal(source.noticeStatus, "ready"); assert.equal(source.noticeReason, "holding_quiet_hours_pending");
  assert.deepEqual(source.noticeProgress.completedHoldIds, []); assert.equal(h.row(id).status, "queued");
  h.db.patch(`memberTicketHolds/${h.row(id).payload.holdingSourceId}`, { sourceVersion: "c".repeat(64) });
  await h.runtime.reconcileHoldingNoticeQueue();
  const changed = h.db.rows.get(`memberTicketHolds/${h.row(id).payload.holdingSourceId}`);
  assert.equal(changed.noticeStatus, "review"); assert.equal(changed.noticeReason, "holding_deferred_source_changed_review_required");
  assert.deepEqual(changed.noticeProgress.completedHoldIds, []); assert.equal(h.fetches.length, 0);
});

test("holding reconciliation retains existing accepted/unknown terminal behavior without changing audit records", async () => {
  for (const status of ["accepted", "unknown"]) {
    const h = harness(), id = h.seed("holding");
    const path = `holdingNoticeClaims/${id}`; h.db.seed(path, { candidateId: id, status, messageId: "synthetic-prior" });
    const before = copy(h.db.rows.get(path));
    await h.runtime.reconcileHoldingNoticeQueue();
    const source = h.db.rows.get(`memberTicketHolds/${h.row(id).payload.holdingSourceId}`);
    assert.deepEqual(source.noticeProgress.completedHoldIds, ["hold"]);
    assert.deepEqual(h.db.rows.get(path), before); assert.equal(h.fetches.length, 0);
  }
});

test("09:00 opens the default clock policy for a single mocked generic dispatch", async () => {
  const h = harness(OPEN), id = h.seed();
  const result = await h.queue.processAlimtalkCandidate(id);
  assert.equal(result.status, "sent"); assert.equal(h.fetches.length, 1); assert.equal(h.row(id).attempts, 1);
});

test("daytime source, approval and duplicate guards still block before mocked POST", async () => {
  for (const guard of ["source", "approval", "duplicate"]) {
    const h = harness(), id = h.seed();
    if (guard === "source") h.sourceIssue = "canonical source changed";
    if (guard === "approval") h.approvalIssue = "approval_snapshot_changed";
    if (guard === "duplicate") h.duplicate = { candidateId: "prior" };
    const result = await h.queue.processAlimtalkCandidate(id);
    assert.notEqual(result.status, "sent"); assert.equal(h.fetches.length, 0, `${guard}: ${result.lastError}`);
    assert.equal(h.row(id).attempts, 0, `${guard}: ${result.lastError}`);
  }
});

test("ordinary transport error remains failed and ambiguous welcome/holding claims are not made resumable", async () => {
  for (const family of ["generic", "holding", "welcome"]) {
    const h = harness(), id = h.seed(family); h.transportError = new Error("synthetic_transport_unknown");
    const result = await h.queue.processAlimtalkCandidate(id);
    assert.equal(result.status, "failed"); assert.equal(h.fetches.length, 1, `${family}: ${result.lastError}`);
    assert.equal(h.row(id).attempts, 1);
    for (const [, claim] of h.claims(family)) { assert.equal(claim.status, "unknown"); assert.equal(claim.externalAttempted, true); }
  }
});

test("typed error returned after invoking fetch is an attempted/ambiguous outcome, never a harmless defer", async () => {
  for (const family of ["generic", "holding", "welcome"]) {
    const h = harness(), id = h.seed(family);
    h.transportError = new h.window.MemberDispatchDeferredError(Date.parse(CLOSE));
    const result = await h.queue.processAlimtalkCandidate(id);
    assert.equal(result.status, "failed"); assert.equal(h.fetches.length, 1); assert.equal(h.row(id).attempts, 1);
    assert.notEqual(h.row(id).status, "queued");
    for (const [, claim] of h.claims(family)) {
      assert.equal(claim.status, "unknown"); assert.equal(claim.externalAttempted, true);
      assert.equal(claim.pretransportDeferrals, undefined);
    }
  }
});
