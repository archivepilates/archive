import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { createRealmSafeWhere } from "../../core/assets/firestore-query.js";

const appUrl = new URL("../../core/assets/app.js", import.meta.url);
const source = fs.readFileSync(appUrl, "utf8");
const end = source.lastIndexOf("\nenhanceNav();");
assert.ok(end > 0);
// Bundle local presentation imports without running browser startup or remote Firebase modules.
const testSource = buildSync({
  stdin: { contents: source.slice(0, end), resolveDir: fileURLToPath(new URL(".", appUrl)), sourcefile: "app.js" },
  bundle: true,
  treeShaking: false,
  format: "cjs",
  write: false,
  define: { "import.meta.url": JSON.stringify(appUrl.href) },
  external: ["https://*"],
}).outputFiles[0].text;

function app(now = null) {
  const elements = new Map();
  const document = {
    body: { dataset: {} },
    getElementById: (id) => elements.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const clock = now === null ? Date : class extends Date {
    constructor(...args) { super(...(args.length ? args : [now.valueOf()])); }
    static now() { return now.valueOf(); }
  };
  const context = { window: { document }, document, URL, console, Date: clock, Intl, crypto: webcrypto, TextEncoder };
  vm.runInNewContext(`${testSource}\nglobalThis.api = {
    state, setReadState, renderReadHealth, renderHomeDecisions, renderRenewalPipeline, homeDeskDate,
    renewalCaseRows, activeRenewalMemberRows, groupRenewalRows, getCommunicationActions,
    pendingAlimtalkCandidates, failedAlimtalkCandidates, failedAlimtalkSends, isCurrentCommunicationFailure, communicationProblemSummary, currentPrivateSessionRows,
    privateSessionAction, renderPrivateSessionCard, staffCompositeScore, scoreBand,
    formatMetricNumber, formatMetricRate, parkingJobNeedsAttention, parkingJobStatusLabel,
    renderPrivate, coreHref, commandPaletteEntries, loadMemberRegistrationDashboard, renderMemberRegistrationDashboard,
    setMemberRegistrationFilter(value) { memberRegistrationFilter = value; },
    setMemberRegistrationTypeFilter(value) { memberRegistrationTypeFilter = value; }
  };`, context);
  const element = (id) => {
    const value = { textContent: "", innerHTML: "", className: "" };
    elements.set(id, value);
    return value;
  };
  return { ...context.api, element, document };
}

const reference = new Date("2026-09-05T12:00:00+09:00");

test("home mounts the v4.1 desk and preserves operational entry points", () => {
  const html = fs.readFileSync(new URL("../../core/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /commandQueueStatus|commandQueueNote|command-context-card/);
  assert.match(html, /<h1 class="core-desk-title">\s*[^<\s]/);
  assert.match(html, /class="core-desk-inbox"/);
  assert.match(html, /id="homeDeskDate"/);
  assert.equal((html.match(/data-home-work-filter=/g) || []).length, 4);
  assert.equal((html.match(/data-external-tool=/g) || []).length, 4);
  assert.doesNotMatch(html, /17:30|실패 2건|미답변 3건|서명 대기 1건/);
  assert.match(html, /class="home-data-toolbar" aria-label="[^"]*\S[^"]*"/);
  for (const id of ["homeDecisionList", "connectionLabel", "connectionDetail", "refreshButton", "renewalPipeline", "parkingRegistrationForm", "pricingInquiryForm", "recommendedMealProgramForm"]) {
    assert.equal((html.match(new RegExp(`id="${id}"`, "g")) || []).length, 1, id);
  }
  assert.doesNotMatch(source, /renderHomeSummary|commandQueueStatus|commandQueueNote/);
  assert.match(source.slice(source.indexOf("async function refresh()")), /renderRenewalPipeline\(\)/);
});

test("home retains actionable links and source failure warnings without a summary total", () => {
  const a = app();
  const list = a.element("homeDecisionList");
  const notices = a.element("homeOperationalNotices");
  a.state.communicationActions.alimtalkCandidates = [{ id: "canonical_failure", status: "failed" }];
  a.renderHomeDecisions();
  assert.match(list.innerHTML, /알림톡 실패/);
  assert.match(list.innerHTML, /href="\.\/messages\/"/);
  assert.match(list.innerHTML, /확인 필요/);
  assert.doesNotMatch(list.innerHTML, /미해결 \d건/);
  a.setReadState("actions:alimtalkCandidates", "unavailable");
  a.renderHomeDecisions();
  assert.match(notices.innerHTML, /일부 업무를 확인하지 못했습니다/);
  assert.match(notices.innerHTML, /href="#connectionDetail"/);
  assert.doesNotMatch(list.innerHTML, /오늘 처리할 일이 없습니다/);
});

test("home shows deduplicated failure counts only after both status queries are complete", () => {
  const a = app();
  const list = a.element("homeDecisionList");
  a.state.communicationActions.alimtalkCandidates = [{ id: "same", status: "failed" }];
  a.state.communicationActions.alimtalkSends = [{ id: "attempt", candidateId: "same", status: "failed" }];
  a.setReadState("actions:alimtalkCandidates", "success");
  a.setReadState("actions:alimtalkSends", "success");
  a.renderHomeDecisions();
  assert.match(list.innerHTML, /미해결 1건/);
  assert.match(list.innerHTML, /후보 실패 0건 · 발송 기록 실패 1건/);
  assert.doesNotMatch(list.innerHTML, /오늘 실패|미답변 \d+건|서명 대기 \d+건/);
  a.state.readTruncated["actions:alimtalkSends"] = true;
  a.renderHomeDecisions();
  assert.match(list.innerHTML, /확인 필요/);
  assert.doesNotMatch(list.innerHTML, /미해결 \d+건/);
  a.state.readTruncated["actions:alimtalkSends"] = false;
  for (const kind of ["alimtalkCandidates", "alimtalkSends"]) {
    a.state.communicationActions[kind] = [];
    a.setReadState(`actions:${kind}`, "empty");
  }
  a.renderHomeDecisions();
  assert.match(list.innerHTML, /미해결 0건/);
  a.renderHomeDecisions({ readFailed: true });
  assert.match(list.innerHTML, /확인 필요/);
  assert.doesNotMatch(list.innerHTML, /미해결 0건/);
});

test("desk date uses Korea time across midnight independently of browser time", () => {
  const a = app();
  const date = a.element("homeDeskDate");
  a.homeDeskDate(new Date("2026-12-06T14:59:59Z"));
  assert.equal(date.dateTime, "2026-12-06");
  a.homeDeskDate(new Date("2026-12-06T15:00:00Z"));
  assert.equal(date.dateTime, "2026-12-07");
  assert.match(date.textContent, /월/);
});

test("late native signature is complete in registration UI without claiming welcome delivery", async () => {
  const a = app();
  const now = new Date().toISOString();
  const rows = {
    memberProfiles: [{ id: "100", memberId: "100", name: "Synthetic member", phone: "01012345678", updatedAt: now }],
    studiomateMembershipContracts: [{ id: "a".repeat(64), contractId: "a".repeat(64), memberName: "Synthetic member", studioId: "5330",
      status: "signed", observationStatus: "signed", welcomeStatus: "review", welcomeReason: "late_signature_welcome_review_required",
      updatedAt: now, binding: { memberId: "100", memberPhone: "01012345678", userTicketId: "200" },
      signatureReceipt: { purpose: "signature_status_only", sendAllowed: false } }],
  };
  const runtime = { db: {}, collection: (_db, path) => ({ path }), orderBy: () => ({}), where: () => ({}), limit: () => ({}),
    query: collection => collection, getDocs: async query => ({ docs: (rows[query.path] || []).map(row => ({ id: row.id, data: () => row })) }) };
  const dashboard = await a.loadMemberRegistrationDashboard(runtime);
  assert.equal(dashboard.items.length, 1);
  const item = dashboard.items[0];
  assert.equal(item.steps.find(step => step.name === "서명").statusLabel, "완료");
  assert.equal(item.steps.find(step => step.name === "웰컴").statusLabel, "확인필요");
  assert.ok(item.reason.includes("서명은 완료"));
  const list = a.element("memberRegistrationList");
  a.setMemberRegistrationFilter("review");
  a.renderMemberRegistrationDashboard(dashboard);
  assert.ok(list.innerHTML.includes("서명은 완료"));
});
const ticket = (id, remainingCount = 2) => ({ userTicketId: id, name: "그룹 30회", classType: "G", remainingCount, expiresAt: "2026-12-20" });

test("registration separates reminder acceptance from delivery and exposes uncertain attempts",async()=>{
  for(const reminderStatus of ["accepted","attempting","review"]) {
    const a=app(),now=new Date().toISOString();
    const rows={memberProfiles:[{id:"100",memberId:"100",name:"Synthetic member",phone:"01012345678",updatedAt:now}],
      studiomateMembershipContracts:[{id:"a".repeat(64),contractId:"a".repeat(64),memberName:"Synthetic member",studioId:"5330",
        status:"waiting",observationStatus:"waiting",updatedAt:now,binding:{memberId:"100",memberPhone:"01012345678",userTicketId:"200"},
        signatureReminder:{status:reminderStatus,acceptedAt:now}}]};
    const runtime={db:{},collection:(_db,path)=>({path}),orderBy:()=>({}),where:()=>({}),limit:()=>({}),query:collection=>collection,
      getDocs:async query=>({docs:(rows[query.path]||[]).map(row=>({id:row.id,data:()=>row}))})};
    const dashboard=await a.loadMemberRegistrationDashboard(runtime),item=dashboard.items[0];
    const list=a.element("memberRegistrationList");a.setMemberRegistrationFilter("all");a.renderMemberRegistrationDashboard(dashboard);
    assert.equal(item.steps.find(step=>step.name==="서명").statusLabel,"대기");
    if(reminderStatus==="accepted") {
      assert.match(list.innerHTML,/서명 요청 문자 접수/);assert.match(list.innerHTML,/전달 여부 별도 확인/);
      assert.doesNotMatch(list.innerHTML,/문자 전달 완료/);
    }else{assert.equal(item.status,"review");assert.match(list.innerHTML,/서명 요청 문자 확인필요/);}
  }
});

test("registration observation filter and compact count do not claim active contract work", () => {
  const a = app();
  const list = a.element("memberRegistrationList");
  const observationCount = a.element("memberRegistrationObservationCount");
  const recentLabel = a.element("memberRegistrationRecentLabel");
  const historyTitle = a.element("memberRegistrationHistoryTitle");
  const activeCount = a.element("memberRegistrationActiveCount");
  const buttons = ["active", "review", "completed", "observation", "all"].map(filter => ({
    dataset: { memberRegistrationFilter: filter },
    classList: { toggle(_name, selected) { this.selected = selected; } },
    setAttribute(name, value) { this[name] = value; },
  }));
  a.document.querySelectorAll = () => buttons;
  const item = (status, memberName) => ({ status, memberName, latestAt: Date.now(), memberGrade: "일반회원",
    ticketName: "수강권 원천 미확인", steps: [], reason: "Excel 감지 · 원천 미확인" });
  const dashboard = { counts: { recent: 4, active: 1, review: 1, completed: 1, observation: 1 },
    items: [item("active", "Canonical Active"), item("review", "Canonical Review"),
      item("completed", "Canonical Complete"), item("observation", "Historical Hint")] };
  a.renderMemberRegistrationDashboard(dashboard);
  assert.match(list.innerHTML, /Canonical Active/);
  assert.doesNotMatch(list.innerHTML, /Historical Hint/);
  assert.equal(activeCount.textContent, "1명");
  assert.equal(observationCount.textContent, "감지보류 1명");
  const historyLabel = recentLabel.textContent.trim();
  assert.ok(historyLabel);
  assert.doesNotMatch(historyLabel, /진행중|처리 중|다음 단계/);
  assert.equal(historyTitle.textContent.trim(), historyLabel);
  a.setMemberRegistrationFilter("observation");
  a.renderMemberRegistrationDashboard(dashboard);
  assert.match(list.innerHTML, /Historical Hint/);
  assert.match(list.innerHTML, /감지보류|감지 상태/);
  assert.doesNotMatch(list.innerHTML, /Canonical|진행중|다음 단계/);
  for (const button of buttons) assert.equal(button["aria-pressed"], String(button.dataset.memberRegistrationFilter === "observation"));
  a.setMemberRegistrationFilter("all");
  a.renderMemberRegistrationDashboard(dashboard);
  for (const row of dashboard.items) assert.ok(list.innerHTML.includes(row.memberName));
  a.renderMemberRegistrationDashboard({ items: dashboard.items.slice(0, 3), counts: { ...dashboard.counts, observation: 0 } });
  assert.equal(recentLabel.textContent.trim(), historyLabel);
  assert.equal(historyTitle.textContent.trim(), historyLabel);
  assert.equal(observationCount.textContent, "감지보류 0명");
  a.setReadState("memberRegistrationDashboard", "unavailable");
  a.renderMemberRegistrationDashboard(dashboard);
  assert.equal(observationCount.textContent, "확인 필요");
  assert.match(list.innerHTML, /원장을 읽지 못했습니다/);
});

test("registration types use verified contracts, exclude renewal welcome, and retain real review states", async () => {
  const a = app();
  const now = new Date().toISOString();
  const first = "first_purchase_contract";
  const renewal = "renewal_purchase_confirmation";
  const contract = (index, action, status = "signed", welcomeStatus = "review") => {
    const id = index.toString(16).padStart(64, "0");
    const memberId = String(100 + index);
    const memberPhone = `0101234000${index}`;
    const binding = { verified: true, studioId: "5330", contractId: id, memberId, memberPhone,
      userTicketId: String(200 + index), contractAction: action };
    return { id, contractId: id, schemaVersion: 1, source: "studiomate_native_contract", studioId: "5330",
      bindingVerified: true, binding, selection: { action }, status, observationStatus: status,
      welcomeStatus, memberName: `Synthetic ${index}`, updatedAt: now };
  };
  const reviewedRenewal = { ...contract(3, renewal), observationStatus: "review",
    observationReason: "native_identity_conflict" };
  const ambiguous = { ...contract(4, renewal), selection: { action: first } };
  const welcomeConflict = contract(5, renewal, "signed", "accepted");
  const mismatchedSignature = { ...contract(6, renewal), signatureReceipt: { memberId: "999" } };
  const unverified = { ...contract(7, renewal), bindingVerified: false };
  const docs = [contract(0, first), contract(1, renewal), contract(2, renewal, "waiting", "blocked"),
    reviewedRenewal, ambiguous, welcomeConflict, mismatchedSignature, unverified,
    contract(8, first, "signed", "accepted")];
  const hintPhone = "01012340009";
  const hintFingerprint = Buffer.from(await webcrypto.subtle.digest("SHA-256",
    new TextEncoder().encode(JSON.stringify(hintPhone)))).toString("hex");
  const rows = { studiomateMembershipContracts: docs,
    "workLanes/studiomate-membership-contract-automation/purchaseHints": [
      { id: "hint", phoneFingerprint: hintFingerprint, status: "observed", discoveredAt: now },
    ],
  };
  const runtime = { db: {}, collection: (_db, path) => ({ path }), orderBy: () => ({}), where: () => ({}), limit: () => ({}),
    query: collection => collection, getDocs: async query => ({ docs: (rows[query.path] || []).map(row => ({ id: row.id, data: () => row })) }) };
  const dashboard = await a.loadMemberRegistrationDashboard(runtime);
  const by = (i) => dashboard.items.find(item => item.memberName === `Synthetic ${i}`);
  const welcome = (item) => item.steps.find(step => step.name === "웰컴").statusLabel;
  assert.equal(by(0).registrationType, "first");
  assert.equal(welcome(by(0)), "확인필요");
  assert.equal(welcome(by(8)), "발송완료");
  assert.equal(by(1).registrationType, "renewal");
  assert.equal(by(1).status, "completed");
  assert.equal(welcome(by(1)), "대상 아님");
  assert.equal(welcome(by(2)), "대상 아님");
  assert.equal(by(2).status, "active");
  assert.equal(by(3).status, "review");
  assert.equal(by(4).registrationType, "unclassified");
  assert.equal(by(5).status, "review");
  assert.match(by(5).reason, /연결된 웰컴 기록/);
  assert.equal(by(6).registrationType, "unclassified");
  assert.equal(by(7).registrationType, "unclassified");
  assert.equal(dashboard.items.find(item => item.status === "observation").registrationType, "unclassified");
  const list = a.element("memberRegistrationList");
  const counts = ["First", "Renewal", "Unclassified"].map(key => a.element(`memberRegistration${key}Count`));
  a.setMemberRegistrationTypeFilter("renewal");
  a.setMemberRegistrationFilter("all");
  a.renderMemberRegistrationDashboard(dashboard);
  assert.deepEqual(counts.map(el => el.textContent), ["2명", "4명", "4명"]);
  assert.match(list.innerHTML, /Synthetic 1/);
  assert.doesNotMatch(list.innerHTML, /Synthetic [04678]|발송완료/);
  a.setMemberRegistrationFilter("review");
  a.renderMemberRegistrationDashboard(dashboard);
  assert.match(list.innerHTML, /Synthetic 3|Synthetic 5/);
  assert.doesNotMatch(list.innerHTML, /Synthetic [0124678]/);
  a.setReadState("memberRegistrationDashboard", "unavailable");
  a.renderMemberRegistrationDashboard(dashboard);
  assert.ok(counts.every(el => el.textContent === "확인 필요"));
});

test("registration HTML retains four KPI cards and puts observation count in the history header", () => {
  const html = fs.readFileSync(new URL("../../core/member-registration/index.html", import.meta.url), "utf8");
  const kpis = html.slice(html.indexOf('<section class="grid kpis'), html.indexOf('<section class="panel member-registration-history'));
  const history = html.slice(html.indexOf('<section class="panel member-registration-history'));
  assert.equal((kpis.match(/class="panel metric"/g) || []).length, 4);
  assert.doesNotMatch(kpis, /memberRegistrationObservationCount/);
  assert.match(history, /<p>[^]*id="memberRegistrationObservationCount"[^]*<\/p>/);
  assert.match(history, /data-member-registration-filter="observation">감지보류<\/button>/);
  for (const type of ["all", "first", "renewal", "unclassified"]) {
    assert.match(history, new RegExp(`data-member-registration-type="${type}" aria-pressed="(?:true|false)" aria-controls="memberRegistrationList"`));
  }
  for (const id of ["memberRegistrationRecentLabel", "memberRegistrationHistoryTitle", "memberRegistrationObservationCount"]) {
    assert.equal((html.match(new RegExp(`id="${id}"`, "g")) || []).length, 1);
  }
});
const renewal = (id, extra = {}) => ({ id, memberId: "m1", memberName: "테스트", ticketIdentity: "user:old", ticketName: "그룹 30회", kind: "group", priority: "urgent", active: true, ...extra });

test("fresh canonical tickets override an already-loaded member directory", () => {
  const a = app(reference);
  a.state.members = [{ memberId: "m1", name: "테스트", currentTicketsSummary: [ticket("old")] }];
  a.state.renewalMembers = [{ id: "m1", name: "테스트", activeTickets: [ticket("new", 30)] }];
  a.state.renewalCases = [renewal("case1")];
  const rows = a.renewalCaseRows(reference);
  assert.equal(rows[0].view, "history");
  assert.equal(rows[0].recovered, true);
  assert.equal(a.activeRenewalMemberRows().length, 0);
});

test("same member is one row while individual case identities are retained", () => {
  const a = app();
  const rows = a.groupRenewalRows([
    { memberId: "m1", phone: "01011112222", view: "planned", renewalCaseId: "group" },
    { memberId: "m2", phone: "01011112222", view: "today", renewalCaseId: "private" },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cases.length, 2);
  assert.equal(rows[0].view, "today");
});

test("a profile without ticket source fields cannot confirm a cached renewal outcome", () => {
  const a = app();
  a.state.members = [{ memberId: "m1", currentTicketsSummary: [ticket("new", 30)] }];
  a.state.renewalMembers = [{ id: "m1", name: "테스트" }];
  a.state.renewalCases = [renewal("case1")];
  const [row] = a.renewalCaseRows(reference);
  assert.equal(row.sourceVerified, false);
  assert.equal(row.recovered, false);
  assert.equal(row.view, "today");
});

test("completed, excluded, snoozed and contacted cases do not inflate today count", () => {
  const a = app();
  a.state.renewalCases = [
    renewal("open"), renewal("done", { workflowStatus: "resolved" }),
    renewal("excluded", { workflowStatus: "excluded" }),
    renewal("later", { workflowStatus: "snoozed", nextActionAt: "2026-09-12" }),
    renewal("contact", { workflowStatus: "contacted" }),
    renewal("elapsed", { workflowStatus: "snoozed", nextActionAt: "2026-09-01" }),
  ];
  assert.deepEqual(Array.from(a.renewalCaseRows(reference), (row) => row.view), ["today", "history", "history", "planned", "planned", "today"]);
});

test("past next-booking dates are not rendered as future appointments", () => {
  const a = app();
  a.state.renewalCases = [renewal("old", { nextBookingDate: "2026-08-03" }), renewal("new", { nextBookingDate: "2026-09-06" })];
  assert.deepEqual(Array.from(a.renewalCaseRows(reference), (row) => row.nextBookingDate), ["", "2026-09-06"]);
});

test("failed reads never render an all-clear or zero renewal count", () => {
  const a = app();
  const list = a.element("homeDecisionList");
  const notices = a.element("homeOperationalNotices");
  const renewals = a.element("renewalPipelineList");
  const count = a.element("renewalPipelineCount");
  a.setReadState("renewalCases", "unavailable");
  a.renderRenewalPipeline(); a.renderHomeDecisions();
  assert.match(list.innerHTML, /확인 필요/);
  assert.match(notices.innerHTML, /확인하지 못/);
  assert.match(renewals.innerHTML, /불러오지 못/);
  assert.equal(count.textContent, "확인 필요");
});

test("an older pending message is counted independently of recent twelve history", async () => {
  const a = app();
  a.state.alimtalkCandidates = Array.from({ length: 12 }, (_, i) => ({ id: `recent${i}`, status: "sent" }));
  const calls = [];
  const runtime = {
    collection: (_, name) => name,
    where: (...args) => args,
    limit: (n) => n,
    query: (...args) => args,
    getDocs: async (query) => {
      calls.push(query);
      return { docs: [{ id: "older", data: () => ({ status: "review", studioId: "5330" }) }] };
    },
  };
  a.state.communicationActions.alimtalkCandidates = await a.getCommunicationActions({}, runtime, "alimtalkCandidates");
  assert.equal(a.pendingAlimtalkCandidates().length, 1);
  assert.equal(a.pendingAlimtalkCandidates()[0].id, "older");
  assert.equal(calls[0][1][0], "status");
  assert.ok(calls[0][1][2].includes("review"));
});

test("child home action queries use owner-frame arrays for all five sources", async () => {
  const a = app();
  let queries = 0;
  const runtime = {
    collection: (_, name) => name,
    where: (field, operator, value) => {
      if (operator === "in" && !(value instanceof Array)) throw Error("Unsupported field value: a custom Array object");
      return { field, operator, value };
    },
    limit: n => n,
    query: (name, condition) => ({ name, condition }),
    getDocs: async ({ name }) => {
      queries++;
      return { metadata: { fromCache: false }, docs: [{ id: `${name}_1`, data: () => ({ status: "failed", studioId: "5330" }) }] };
    },
  };
  await assert.rejects(a.getCommunicationActions({}, runtime, "alimtalkCandidates"), /custom Array/);
  assert.equal(queries, 0);
  runtime.where = createRealmSafeWhere(runtime.where);
  for (const name of ["alimtalkCandidates", "alimtalkSends", "onsiteWelcomeRequests", "memberSignupContracts", "pricingInquiryAlimtalkRequests"]) {
    const rows = await a.getCommunicationActions({}, runtime, name);
    assert.equal(rows.length, 1, name);
    a.state.communicationActions[name] = rows;
    a.setReadState(`actions:${name}`, "ready");
  }
  assert.ok(queries > 5);
  const list = a.element("homeDecisionList");
  a.renderRenewalPipeline(); a.renderHomeDecisions();
  assert.doesNotMatch(list.innerHTML, /일부 업무를 확인하지 못했습니다/);
  assert.match(list.innerHTML, /알림톡 실패/);
});

test("home read failures identify the affected source instead of repeating a generic title", () => {
  const a = app();
  a.element("homeDecisionList");
  const label = a.element("connectionLabel");
  const detail = a.element("connectionDetail");
  a.setReadState("actions:alimtalkCandidates", "unavailable");
  a.setReadState("actions:alimtalkSends", "unavailable");
  a.setReadState("actions:memberSignupContracts", "unavailable");
  a.renderReadHealth();
  assert.equal(label.textContent, "원본 확인 필요");
  assert.match(detail.textContent, /알림톡 대기·실패, 알림톡 발송 결과, 가입서 후속 처리 조회 실패/);
  assert.doesNotMatch(detail.textContent, /미해결 알림톡/);
});

test("bounded action queries flag incomplete totals at the cap", async () => {
  const a = app();
  const runtime = { collection: () => ({}), where: () => ({}), limit: () => ({}), query: () => ({}), getDocs: async () => ({ docs: Array.from({ length: 3 }, (_, i) => ({ id: `${i}`, data: () => ({ status: "failed" }) })) }) };
  await a.getCommunicationActions({}, runtime, "alimtalkCandidates", 2);
  assert.equal(a.state.readTruncated["actions:alimtalkCandidates"], true);
});

test("candidate failure fields are queried even when primary status is sent", async () => {
  const a = app();
  const calls = [];
  const runtime = {
    collection: (_, name) => name, where: (...args) => args, limit: (n) => n, query: (...args) => args,
    getDocs: async (query) => {
      calls.push(query);
      return { docs: query[1][0] === "deliveryStatus" ? [{ id: "provider-failure", data: () => ({ status: "sent", deliveryStatus: "failed" }) }] : [] };
    },
  };
  a.state.communicationActions.alimtalkCandidates = await a.getCommunicationActions({}, runtime, "alimtalkCandidates");
  assert.equal(a.failedAlimtalkCandidates().length, 1);
  assert.ok(calls.some((query) => query[1][0] === "deliveryStatus"));
  assert.ok(calls.filter((query) => query[1][0] !== "status").every((query) => !query[1][2].includes("pending")));
});

test("an offline query snapshot cannot report current unresolved actions", async () => {
  const a = app();
  const runtime = { collection: () => ({}), where: () => ({}), limit: () => ({}), query: () => ({}), getDocs: async () => ({ metadata: { fromCache: true }, docs: [] }) };
  await assert.rejects(a.getCommunicationActions({}, runtime, "alimtalkCandidates"), /최신 업무 상태/);
});

test("resolved message failures stay out of unresolved counts", () => {
  const a = app();
  a.state.communicationActions.alimtalkSends = [{ id: "failed", status: "failed" }, { id: "done", status: "failed", actionStatus: "resolved" }];
  assert.equal(a.failedAlimtalkSends().length, 1);
});

test("provider delivery failure is not hidden by an earlier sent status", () => {
  const a = app();
  a.state.communicationActions.alimtalkSends = [
    { id: "delivery", status: "sent", deliveryStatus: "failed", candidateId: "candidate" },
    { id: "resolved", status: "sent", deliveryStatus: "failed", actionStatus: "resolved" },
  ];
  a.state.communicationActions.alimtalkCandidates = [{ id: "candidate", status: "failed" }];
  assert.equal(a.failedAlimtalkSends().length, 1);
  const summary = a.communicationProblemSummary();
  assert.equal(summary.failedSends.length + summary.failedCandidates.length, 1);
});

test("explicit terminal resolutions stay hidden despite a retained provider failure", () => {
  const a = app();
  a.state.communicationActions.alimtalkSends = [
    ...["closed", "ignored", "resolved", "done", "completed", "skipped", "excluded"].map((status) => ({ id: status, status, deliveryStatus: "failed" })),
    { id: "unresolved", status: "sent", sendStatus: "failed" },
  ];
  const rows = a.failedAlimtalkSends();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "unresolved");
});

test("communication failures use an inclusive rolling seven-day boundary", () => {
  const a = app();
  const cutoff = reference.getTime() - 7 * 24 * 60 * 60 * 1000;
  for (const [offset, expected] of [[-1, false], [0, true], [1, true]]) {
    assert.equal(a.isCurrentCommunicationFailure({ status: "failed", failedAt: new Date(cutoff + offset).toISOString() }, reference), expected, `cutoff offset ${offset}ms`);
  }
});

test("every communication activity timestamp can establish the most recent failure activity", () => {
  const a = app();
  const fields = ["failedAt", "lastAttemptAt", "deliveryUpdatedAt", "updatedAt", "sentAt", "createdAt"];
  const old = Object.fromEntries(fields.map((field) => [field, "2026-08-01T00:00:00Z"]));
  assert.equal(a.isCurrentCommunicationFailure({ status: "failed", ...old }, reference), false);
  for (const field of fields) {
    assert.equal(a.isCurrentCommunicationFailure({ status: "failed", ...old, [field]: "2026-09-04T00:00:00Z" }, reference), true, field);
    assert.equal(a.isCurrentCommunicationFailure({ status: "failed", [field]: old[field] }, reference), false, `${field} alone is historical`);
  }
});

test("undated or unusably dated communication failures remain actionable", () => {
  const a = app();
  for (const dates of [{}, { failedAt: null, updatedAt: "" }, { failedAt: "invalid-date", createdAt: "invalid-date" }]) {
    assert.equal(a.isCurrentCommunicationFailure({ status: "failed", ...dates }, reference), true);
  }
});

test("only explicit true test flags exclude communication failures", () => {
  const a = app();
  for (const field of ["isTest", "testMode", "syntheticTest"]) {
    assert.equal(a.isCurrentCommunicationFailure({ status: "failed", [field]: true, scheduledAt: "2026-09-06" }, reference), false, field);
    for (const value of [false, "true", 1, null]) {
      assert.equal(a.isCurrentCommunicationFailure({ status: "failed", [field]: value }, reference), true, `${field}=${value}`);
    }
  }
});

test("test-prefixed communication identities are excluded even for upcoming work", () => {
  const a = app();
  for (const prefix of ["test_", "e2e_", "private_survey_staff_psr-test-", "private_survey_psr-test-"]) {
    for (const field of ["id", "candidateId", "requestId"]) {
      assert.equal(a.isCurrentCommunicationFailure({ status: "failed", [field]: `${prefix}123`, lessonDate: "2026-09-06" }, reference), false, `${field}: ${prefix}`);
    }
    assert.equal(a.isCurrentCommunicationFailure({ status: "failed", id: `live_${prefix}123` }, reference), true, `non-prefix ${prefix}`);
  }
});

test("current-day and future schedules retain old failures while past schedules do not", () => {
  const a = app();
  for (const field of ["scheduledAt", "scheduledFor", "lessonDate", "lectureDate"]) {
    for (const [date, expected] of [["2026-09-04", false], ["2026-09-05", true], ["2026-09-06", true]]) {
      assert.equal(a.isCurrentCommunicationFailure({ status: "failed", failedAt: "2026-08-01", [field]: date }, reference), expected, `${field}: ${date}`);
    }
  }
});

test("archived failed sends remain unresolved history and are excluded by default", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: reference.getTime() });
  const a = app();
  const items = [
    { id: "current-failure", status: "failed", failedAt: "2026-09-04" },
    { id: "historical-failure", status: "failed", failedAt: "2026-08-01" },
    { id: "historical-delivery-failure", status: "sent", deliveryStatus: "failed", updatedAt: "2026-08-01" },
    { id: "undated-failure", status: "failed" },
    { id: "resolved-failure", status: "failed", failedAt: "2026-08-01", actionStatus: "resolved" },
    { id: "successful-send", status: "sent", sentAt: "2026-09-04" },
  ];
  const before = structuredClone(items);
  assert.deepEqual(Array.from(a.failedAlimtalkSends(items), (row) => row.id), ["current-failure", "undated-failure"]);
  const history = a.failedAlimtalkSends(items, true);
  assert.deepEqual(Array.from(history, (row) => row.id), ["current-failure", "historical-failure", "historical-delivery-failure", "undated-failure"]);
  assert.equal(history.find((row) => row.id === "historical-failure").status, "failed");
  assert.equal(history.find((row) => row.id === "historical-delivery-failure").deliveryStatus, "failed");
  assert.deepEqual(items, before);
});

test("menu search resolves to the CORE root from a nested detail page", () => {
  const a = app();
  a.document.querySelector = () => ({ getAttribute: () => "../../" });
  for (const href of ["../../#renewalPipeline", "../../private/"]) {
    const matches = a.commandPaletteEntries().filter(row => row.href === href);
    assert.equal(matches.length, 1, href);
    assert.ok(matches[0].title.trim());
  }
});

test("published-only legacy session is not delivered, and verified is explicit", () => {
  const a = app();
  const row = { sessionId: "s", memberName: "테스트", memberId: "m", workflowStage: "delivered", reportStatus: "published", deliveryStatus: "pending", postStatus: "submitted", lessonStartAt: "2026-09-05T20:00:00+09:00" };
  const [current] = a.currentPrivateSessionRows([row], reference);
  assert.equal(current.workflowStage, "report_review");
  assert.match(a.renderPrivateSessionCard(current), /회차 확인 필요/);
  assert.doesNotMatch(a.privateSessionAction({ ...row, workflowStage: "recording", nextAction: "수업 전 계획 작성" }), /수업 전 계획/);
  assert.equal(a.currentPrivateSessionRows([{ ...row, deliveryStatus: "sent" }], reference)[0].workflowStage, "delivered");
});

test("private projection read failure does not silently fall back to an empty legacy board", () => {
  const a = app();
  const list = a.element("privateProgressList");
  const count = a.element("privatePendingCount");
  a.setReadState("privateLessonSessions", "unavailable");
  a.renderPrivate([], [], []);
  assert.equal(count.textContent, "확인 필요");
  assert.match(list.innerHTML, /불러오지 못/);
});

test("missing scores are not zero or poor performance", () => {
  const a = app();
  assert.equal(a.scoreBand(null).label, "평가 전");
  assert.equal(a.scoreBand(0).label, "개선필요");
  assert.equal(a.formatMetricNumber(null), "자료 없음");
  assert.equal(a.formatMetricRate(""), "자료 없음");
  const result = a.staffCompositeScore({ employmentState: "current" }, [], null);
  assert.equal(result.activeCount, 0);
  assert.equal(result.coverage, 0);
  assert.equal(result.score, null);
});

test("no-entry history is distinct from unresolved actual parking failure", () => {
  const a = app();
  assert.equal(a.parkingJobNeedsAttention({ status: "manual_review", reason: "no_entry" }), false);
  assert.equal(a.parkingJobStatusLabel({ status: "manual_review", reason: "no_entry" }), "입차 미확인");
  assert.equal(a.parkingJobNeedsAttention({ status: "failed", reason: "provider_error" }), true);
  assert.equal(a.parkingJobNeedsAttention({ status: "failed", resolvedAt: "2026-09-01" }), false);
});
