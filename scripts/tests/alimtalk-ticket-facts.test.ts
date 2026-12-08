import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import fixtures from "./fixtures/ticket-fact-templates.json";
import {
  LEGACY_TICKET_FACT_TEMPLATE_CODES, TICKET_FACT_CHANNEL_ID, TICKET_FACT_REPLACEMENT_TEMPLATES,
  ticketFactPayloadIssue, ticketFactReplacementVariables, ticketFactTemplateIssue, ticketFactContractFingerprint,
} from "../../firebase/kangsain-functions/functions/src/alimtalk/ticketNoticePolicy";
import { directTicketCandidate, planTicketFactEnqueue, ticketFactCandidateOptions, ticketFactDraftRefresh } from "../../firebase/kangsain-functions/functions/src/alimtalk/rebuildAlimtalkCandidates";
import { alimtalkApprovalSnapshotKey } from "../../firebase/kangsain-functions/functions/src/alimtalk/approvalPolicy";
import { ALIMTALK_TEMPLATE_CHANNEL_IDS, alimtalkDedupePolicy } from "../../firebase/kangsain-functions/functions/src/alimtalk/templates";
import { renewalCandidateProfileIssue } from "../../firebase/kangsain-functions/functions/src/alimtalk/renewalSendGuard";
import { alimtalkDedupeKey, memberCareCandidatesConflict, findCompletedDuplicateForCandidate } from "../../firebase/kangsain-functions/functions/src/alimtalk/dedupe";
import { refs } from "../../firebase/kangsain-functions/functions/src/firestore/refs";
import { isStarterPrivateIntroTicket } from "../../firebase/kangsain-functions/functions/src/renewal/renewalPolicy";
import type { AlimtalkCandidateDoc, MemberProfileDoc } from "../../firebase/kangsain-functions/functions/src/types/models";
import type { AlimtalkTemplateState } from "../../firebase/kangsain-functions/functions/src/alimtalk/templateStatus";

function stamp(day: string) {
  const date = new Date(day + "T00:00:00+09:00");
  return { toDate: () => date, toMillis: () => date.getTime() } as never;
}
const target = { name: "그룹 30회", userTicketId: "source-ticket", classType: "G", remainingCount: 3, expiresAt: stamp("2026-10-10"), expiryLevel: "warning" as const };
const profile: MemberProfileDoc = {
  memberId: "fixture-member", studioId: "fixture-studio", name: "합성회원", phone: "01000000001",
  registeredAt: null, activeTickets: [target, { ...target, userTicketId: "followup-ticket", remainingCount: 30, expiresAt: stamp("2026-12-31") }],
  syncedAt: stamp("2026-09-30"), updatedAt: stamp("2026-09-30"),
};
const candidate = (): AlimtalkCandidateDoc => directTicketCandidate(profile, target, "2026-09-30")!;

const starter = {
  ...target, name: "스타터 패키지 OT 2회권", classType: "프라이빗", maxCount: 2,
  remainingCount: 2, expiresAt: stamp("2026-12-31"),
};

test("starter intro exclusion uses product purpose and initial total, never remaining count alone", () => {
  for (const name of [starter.name, "스타터 패키지 프라이빗 2회권", "STARTER package OT ２회권"]) {
    assert.equal(isStarterPrivateIntroTicket({ ...starter, name }), true);
    assert.equal(isStarterPrivateIntroTicket({ ...starter, name, maxCount: null }), true);
  }
  for (const ticket of [
    { ...starter, name: "일반 프라이빗 2회권" },
    { ...starter, name: "스타터플러스 프라이빗 4회권", maxCount: 4 },
    { ...starter, maxCount: 10 },
    { ...starter, name: "스타터 그룹 6회권", classType: "G", maxCount: 6 },
    { ...starter, name: "스타터 그룹 2회권", classType: "G" },
    { ...starter, name: "스타터 프라이빗", maxCount: null },
  ]) assert.equal(isStarterPrivateIntroTicket(ticket), false);
});

test("starter private/OT 2-session tickets never generate low-count notices", () => {
  for (const remainingCount of [2, 1, 0]) {
    const ticket = { ...starter, remainingCount };
    assert.equal(directTicketCandidate({ ...profile, activeTickets: [ticket] }, ticket, "2026-09-30"), null);
  }
});

test("starter exclusion does not suppress other tickets or regular low-count thresholds", () => {
  const owner = { ...profile, activeTickets: [starter, target] };
  assert.equal(directTicketCandidate(owner, target, "2026-09-30")?.type, "remaining_low");
  for (const name of ["프라이빗 2회권", "듀엣 10회권", "스타터플러스 프라이빗 4회권"]) {
    for (const remainingCount of [1, 2, 3, 4]) {
      const ticket = { ...starter, name, maxCount: 4, remainingCount };
      const notice = directTicketCandidate(owner, ticket, "2026-09-30");
      assert.equal(notice?.type || null, remainingCount <= 3 ? "private_count_low" : null);
      if (notice) assert.equal(renewalCandidateProfileIssue(notice, { ...owner, activeTickets: [ticket] }), "");
    }
  }
  for (const remainingCount of [1, 4, 5]) {
    const ticket = { ...target, name: "스타터 패키지 그룹 6회권", maxCount: 6, remainingCount, expiresAt: starter.expiresAt };
    assert.equal(directTicketCandidate(owner, ticket, "2026-09-30")?.type || null, remainingCount < 5 ? "remaining_low" : null);
  }
});

test("fresh target blocks existing queued low-count notices, including legacy group classification", () => {
  for (const type of ["private_count_low", "remaining_low"] as const) {
    const queued = { ...candidate(), type, status: "queued" as const, payload: { userTicketId: target.userTicketId, ticketName: "old private label" } };
    for (const remainingCount of [1, 2]) {
      assert.match(renewalCandidateProfileIssue(queued, { ...profile, activeTickets: [{ ...starter, remainingCount }] }), /스타터.*횟수부족 안내 제외/);
    }
    const noId = { ...starter, userTicketId: "" };
    assert.match(renewalCandidateProfileIssue({ ...queued, payload: { ticketName: noId.name } }, { ...profile, activeTickets: [noId] }), /스타터.*횟수부족 안내 제외/);
    assert.match(renewalCandidateProfileIssue(queued, { ...profile, activeTickets: [starter, starter] }), /식별 불가/);
  }
  const regular = { ...starter, name: "일반 프라이빗 10회권", maxCount: 10 };
  const stale = { ...candidate(), type: "private_count_low" as const, templateCode: LEGACY_TICKET_FACT_TEMPLATE_CODES.private_count_low,
    payload: { userTicketId: regular.userTicketId, ticketName: starter.name } };
  assert.equal(renewalCandidateProfileIssue(stale, { ...profile, activeTickets: [regular] }), "");
});

test("starter expiry still falls through at D14 and D0; source eligibility remains enforced", () => {
  for (const day of ["2026-09-30", "2026-10-14"]) {
    const ticket = { ...starter, expiresAt: stamp(day) };
    const notice = directTicketCandidate(profile, ticket, "2026-09-30")!;
    assert.equal(notice.type, "private_ticket_expiring");
    assert.equal(renewalCandidateProfileIssue(notice, { ...profile, activeTickets: [ticket] }), "");
    for (const changed of [
      { ...ticket, remainingCount: 0 },
      { ...ticket, availableFrom: stamp("2026-10-01") },
      { ...ticket, expiresAt: stamp("2026-09-29") },
    ]) assert.match(renewalCandidateProfileIssue(notice, { ...profile, activeTickets: [changed] }), /대상 아님/);
  }
  assert.equal(directTicketCandidate(profile, { ...starter, expiresAt: stamp("2026-10-15") }, "2026-09-30"), null);
  assert.equal(directTicketCandidate(profile, { ...starter, expiresAt: null }, "2026-09-30"), null);
});

test("all four reviewed factual templates pass; body/button/version changes require review", () => {
  for (const item of fixtures) {
    const state: AlimtalkTemplateState = { templateCode: item.code, status: "APPROVED", source: "solapi", name: "", label: "", lastError: null, content: item.content, buttons: item.buttons };
    const subject = { type: "remaining_low" as const, templateCode: item.code };
    assert.equal(ticketFactContractFingerprint(state), item.hash);
    assert.equal(ticketFactTemplateIssue(subject, state), "");
    assert.match(ticketFactTemplateIssue(subject, { ...state, content: item.content + "\n재등록해 주세요." }), /본문 또는 버튼 변경/);
    assert.match(ticketFactTemplateIssue(subject, { ...state, buttons: [...item.buttons, { name: "구매", type: "WL", mobileUrl: "https://example.invalid", desktopUrl: "" }] }), /본문 또는 버튼 변경/);
    assert.match(ticketFactTemplateIssue(subject, { ...state, status: "REJECTED" }), /승인 원문/);
    assert.match(ticketFactTemplateIssue(subject, null), /승인 원문/);
    assert.match(ticketFactTemplateIssue({ ...subject, templateCode: "unreviewed" }, state), /검증되지 않은/);
  }
  assert.equal(ticketFactTemplateIssue({ type: "reservation_open", templateCode: "other" }, null), "");
});

test("another purchased ticket does not suppress original factual notice", () => {
  const notice = candidate();
  assert.ok(notice);
  assert.equal(notice.payload.noticePurpose, "ticket_facts");
  assert.equal(renewalCandidateProfileIssue(notice, profile), "");
  assert.notEqual(notice.candidateId, directTicketCandidate(profile, { ...target, userTicketId: "second-low-ticket" }, "2026-09-30")?.candidateId);
});

const approvedContent = [
  "#{이름}님,", "이용 중인 수강권을 안내드려요. 🎟", "",
  "보유 수강권: #{수강권명}", "남은 횟수: #{잔여횟수}회", "남은 이용 기간: #{남은일수}일",
  "만료일: #{만료일}", "", "남은 횟수와 이용 기간을 확인하시고 수업 일정을 계획해 주세요.",
].join("\n");

test("the two approved templates require the exact reason, channel, body, zero buttons and reason-specific banner", () => {
  const options = ticketFactCandidateOptions(profile, target, "2026-09-30");
  assert.equal(options.length, 2);
  for (const [index, reason] of (["count", "expiry"] as const).entries()) {
    const c = options[index], t = TICKET_FACT_REPLACEMENT_TEMPLATES[reason];
    assert.equal(c.templateCode, t.code);
    assert.equal(alimtalkDedupePolicy(t.code).windowDays, 30);
    const state: AlimtalkTemplateState = { ...t, templateCode: t.code, status: "APPROVED", name: t.label, source: "solapi",
      lastError: null, channelId: TICKET_FACT_CHANNEL_ID, messageType: "BA", emphasizeType: "IMAGE", content: approvedContent, buttons: [] };
    assert.equal(ticketFactContractFingerprint(state), "d76e17cfcf0f12b782b94989dfe95ba539ccb34ca476c05a4d1383fbbd7911ed");
    assert.equal(ticketFactTemplateIssue(c, state), "");
    for (const patch of [
      { templateCode: options[1 - index].templateCode }, { imageId: "other-image" }, { channelId: "other-channel" },
      { messageType: "EX" }, { emphasizeType: "TEXT" }, { status: "PENDING" },
      { content: approvedContent.replace("만료일", "종료일") },
      { buttons: [{ name: "구매", type: "WL", mobileUrl: "https://example.invalid", desktopUrl: "" }] },
    ]) assert.match(ticketFactTemplateIssue(c, { ...state, ...patch }), /검토 대기/);
    assert.match(ticketFactTemplateIssue({ ...c, type: options[1 - index].type }, state), /사유/);
    assert.match(ticketFactTemplateIssue({ ...c, type: "long_absence" }, state), /사유/);
  }
});

test("KST expiry 0 is rendered, missing count falls back only to the approved old expiry, and missing date is held", () => {
  const date = new Date("2026-09-29T15:00:00.000Z");
  const expiresAt = { toDate: () => date, toMillis: () => date.getTime() } as never;
  const due = { ...target, expiresAt };
  const options = ticketFactCandidateOptions(profile, due, "2026-09-30");
  assert.equal(options.length, 2);
  assert.equal(ticketFactPayloadIssue(options[0]), "");
  assert.deepEqual(ticketFactReplacementVariables(options[1]), {
    "#{이름}": "합성회원", "#{수강권명}": due.name, "#{잔여횟수}": "3", "#{남은일수}": "0", "#{만료일}": "2026. 9. 30.",
  });
  const missingCount = { ...due, remainingCount: null };
  const [legacy] = ticketFactCandidateOptions(profile, missingCount, "2026-09-30");
  assert.equal(legacy.templateCode, LEGACY_TICKET_FACT_TEMPLATE_CODES.ticket_expiring);
  assert.equal(legacy.payload.remainingCount, "");
  assert.equal(legacy.payload.remainingDays, "0");
  assert.equal(ticketFactPayloadIssue(legacy), "");
  assert.match(ticketFactPayloadIssue({ ...legacy, templateCode: TICKET_FACT_REPLACEMENT_TEMPLATES.expiry.code }), /잔여횟수 원본/);
  const missingExpiry = { ...target, expiresAt: null };
  const [hold] = ticketFactCandidateOptions(profile, missingExpiry, "2026-09-30");
  assert.equal(hold.templateCode, TICKET_FACT_REPLACEMENT_TEMPLATES.count.code);
  assert.equal(hold.payload.remainingDays, "");
  assert.match(ticketFactPayloadIssue(hold), /원본 없음/);
  assert.match(ticketFactPayloadIssue({ ...hold, templateCode: LEGACY_TICKET_FACT_TEMPLATE_CODES.remaining_low }), /만료일 원본/);
  assert.equal(ticketFactCandidateOptions(profile, { ...target, remainingCount: null, expiresAt: null }, "2026-09-30").length, 0);
  assert.equal(ticketFactCandidateOptions(profile, { ...due, remainingCount: 0 }, "2026-09-30").length, 0);
  assert.equal(ticketFactCandidateOptions(profile, due, "2026-10-01").length, 0);
});

test("new template payload is revalidated against current expiry, count, and product before transport", () => {
  const c = candidate();
  for (const ticket of [{ ...target, remainingCount: 2 }, { ...target, name: "그룹 40회" },
    { ...target, expiresAt: stamp("2026-10-09") }]) {
    assert.match(renewalCandidateProfileIssue(c, { ...profile, activeTickets: [ticket] }), /최신 원본 불일치/);
  }
  assert.equal(renewalCandidateProfileIssue(c, profile), "");
});

test("daily generation selects one reason and does not let a duplicate count mask a valid expiry", async () => {
  for (const ticket of [target, { ...target, name: "듀엣 10회", classType: "P" }]) {
    const [count, expiry] = ticketFactCandidateOptions(profile, ticket, "2026-09-30");
    assert.ok(count && expiry);
    const defaultPlan = await planTicketFactEnqueue([count, expiry], new Map(), async () => "");
    assert.equal(defaultPlan.selected?.candidateId, count.candidateId);
    assert.deepEqual(defaultPlan.skips, []);
    const fallback = await planTicketFactEnqueue([count, expiry], new Map(), async c => c === count ? "legacy-day-20" : "");
    assert.equal(fallback.selected?.candidateId, expiry.candidateId);
    assert.deepEqual(fallback.skips, [{ candidate: count, duplicate: "legacy-day-20" }]);
    assert.equal((await planTicketFactEnqueue([count, expiry], new Map(), async () => "duplicate")).selected, null);
    for (const status of ["queued", "processing", "sent"] as const) {
      const stored: AlimtalkCandidateDoc = { ...expiry, status,
        templateCode: LEGACY_TICKET_FACT_TEMPLATE_CODES[expiry.type as "ticket_expiring" | "private_ticket_expiring"] };
      const snapshot = JSON.stringify(stored);
      const prior = await planTicketFactEnqueue([count, expiry], new Map([[stored.candidateId, stored]]),
        async () => assert.fail("do not generate a competing send"));
      assert.equal(prior.selected, null);
      assert.equal(JSON.stringify(stored), snapshot);
    }
    const legacy = { ...count, templateCode: LEGACY_TICKET_FACT_TEMPLATE_CODES[count.type as "remaining_low" | "private_count_low"] };
    assert.equal((await planTicketFactEnqueue([count, expiry], new Map([[legacy.candidateId, legacy]]), async () => "")).selected, legacy);
    assert.equal((await planTicketFactEnqueue([count, expiry], new Map([[count.candidateId, { ...count, status: "skipped" }]]), async () => "")).selected, expiry);
    assert.equal((await planTicketFactEnqueue([count, expiry],
      new Map([[count.candidateId, { ...count, status: "failed", attempts: 1 }]]),
      async () => assert.fail("past attempt must be reconciled first"))).selected, null);
    await assert.rejects(planTicketFactEnqueue([count, expiry], new Map(), async () => { throw Error("source unavailable"); }), /source unavailable/);
  }
});

test("same-day unapproved draft uses changed source while preserving past, frozen, or attempted records", async () => {
  const day = "2026-09-30";
  const oldTicket = { ...target, expiresAt: stamp("2026-11-01") };
  const newTicket = { ...oldTicket, remainingCount: 2 };
  const prior = directTicketCandidate(profile, oldTicket, day)!;
  const latest = directTicketCandidate(profile, newTicket, day)!;
  assert.equal(prior.candidateId, latest.candidateId);
  assert.equal(prior.payload.remainingCount, "3");
  assert.equal(latest.payload.remainingCount, "2");
  const refresh = ticketFactDraftRefresh(latest, prior, day)!;
  assert.equal(refresh.createdAt, prior.createdAt);
  assert.equal(refresh.payload.remainingCount, "2");
  const sourceReviewed = { ...prior, status: "reviewed" as const, reasonCode: "ticket_fact_source_review",
    payload: { ...prior.payload, bookingEvidence: "keep-current" } };
  const staleBooking = { ...latest, payload: { ...latest.payload, bookingEvidence: "stale-copy" } };
  assert.equal(ticketFactDraftRefresh(staleBooking, sourceReviewed, day)?.payload.bookingEvidence, "keep-current");
  assert.equal(renewalCandidateProfileIssue(refresh, { ...profile, activeTickets: [newTicket] }), "");
  const stored = new Map([[prior.candidateId, prior]]);
  const planned = await planTicketFactEnqueue([latest], stored, async row => {
    assert.equal(row.payload.remainingCount, "2");
    return "";
  }, new Map([[refresh.candidateId, refresh]]));
  assert.equal(planned.selected, refresh);
  for (const patch of [
    { status: "queued" }, { status: "processing" }, { status: "sent" }, { status: "skipped" }, { status: "failed" },
    { attempts: 1 }, { sentAt: stamp(day) }, { queuedBy: "auto" }, { reviewedByUid: "staff" }, { reviewedAt: stamp(day) },
    { status: "reviewed", reasonCode: "operator_review" }, { approvalGateId: "frozen" },
    { approvalSnapshotKey: "frozen" }, { memberPhone: "01000000002" }, { sourceActionKey: "different" },
  ]) assert.equal(ticketFactDraftRefresh(latest, { ...prior, ...patch } as AlimtalkCandidateDoc, day), undefined);
  assert.equal(ticketFactDraftRefresh(latest, prior, "2026-10-01"), undefined);
  const batch = { approvalId: "frozen", studioId: prior.studioId, sourceDate: day, status: "approved" };
  for (const frozen of [
    { ...batch, candidateIds: [prior.candidateId] },
    { ...batch, status: "pending", targets: [{ candidateId: prior.candidateId, snapshotKey: "older-content" }] },
    { ...batch, targets: [{ candidateId: "different", snapshotKey: alimtalkApprovalSnapshotKey(prior) }] },
    { ...batch, status: "cancelled", targets: [{ candidateId: "different", snapshotKey: alimtalkApprovalSnapshotKey(refresh) }] },
  ]) assert.equal(ticketFactDraftRefresh(latest, prior, day, [frozen]), undefined);
});

test("unapproved missing facts can be corrected the same day with no change to approval metadata", () => {
  const day = "2026-09-30";
  const missing = directTicketCandidate(profile, { ...target, expiresAt: null }, day)!;
  assert.match(ticketFactPayloadIssue(missing), /남은일수 원본 없음/);
  const reviewed = { ...missing, status: "reviewed" as const, reasonCode: "ticket_fact_template_review" };
  const updated = ticketFactDraftRefresh(directTicketCandidate(profile, target, day)!, reviewed, day)!;
  assert.equal(updated.status, "reviewed");
  assert.equal(updated.templateCode, TICKET_FACT_REPLACEMENT_TEMPLATES.count.code);
  assert.equal(ticketFactPayloadIssue(updated), "");
  const priorExpiry = directTicketCandidate(profile, { ...target, remainingCount: null }, day)!;
  const latestExpiry = ticketFactCandidateOptions(profile, target, day)[1];
  assert.equal(priorExpiry.templateCode, LEGACY_TICKET_FACT_TEMPLATE_CODES.ticket_expiring);
  assert.equal(ticketFactDraftRefresh(latestExpiry, priorExpiry, day)?.templateCode, TICKET_FACT_REPLACEMENT_TEMPLATES.expiry.code);
});

test("legacy and replacement 30-day matching is bidirectional, inclusive, and not masked by newer absence", async () => {
  const current = candidate(), now = Date.now();
  const legacy = { ...current, templateCode: LEGACY_TICKET_FACT_TEMPLATE_CODES.remaining_low };
  const oldSends = refs.alimtalkSends, oldCandidate = refs.alimtalkCandidate;
  const dateNow = Date.now;
  type Stored = { id: string; candidate: AlimtalkCandidateDoc; ms: number; key?: string };
  let records: Stored[] = [];
  const query = (predicates: Array<[string, unknown]> = []) => ({
    where(field: string, _op: string, value: unknown) { return query([...predicates, [field, value]]); },
    async get() { return { docs: records.flatMap(row => {
      const { candidate: c } = row;
      const d = { dedupeKey: row.key, candidateId: row.id, memberId: c.memberId, memberPhone: c.memberPhone,
        status: "done", templateCode: c.templateCode, createdAt: { toMillis: () => row.ms } };
      return predicates.every(([field, value]) => (d as Record<string, unknown>)[field] === value)
        ? [{ id: row.id, data: () => d }] : [];
    }) }; },
  });
  refs.alimtalkSends = (() => query()) as unknown as typeof refs.alimtalkSends;
  refs.alimtalkCandidate = ((id: string) => ({ get: async () => ({ data: () => records.find(row => row.id === id)?.candidate }) })) as unknown as typeof refs.alimtalkCandidate;
  const validate = (c: AlimtalkCandidateDoc) => findCompletedDuplicateForCandidate(c, alimtalkDedupeKey(c), 30);
  try {
    Date.now = () => now;
    const absence = { ...current, type: "long_absence" as const, templateCode: "kakao-absence" };
    const nearAbsence = { id: "newer-absence", candidate: absence, ms: now - 5 * 86_400_000 };
    for (const [source, incoming] of [[legacy, current], [current, legacy]]) {
      for (const days of [20, 30]) {
        records = [nearAbsence, { id: "same-pass", candidate: source, ms: now - days * 86_400_000 }];
        assert.equal(await validate(incoming), "same-pass");
        records[1].key = alimtalkDedupeKey(source);
        assert.equal(await validate(incoming), "same-pass");
      }
      records = [{ id: "too-old", candidate: source, ms: now - 30 * 86_400_000 - 1 }];
      assert.equal(await validate(incoming), "");
      records = [{ id: "other-pass", candidate: { ...source, payload: { ...source.payload,
        userTicketId: "another-issued-pass", renewalCaseId: "other-case" } }, ms: now - 20 * 86_400_000 }];
      assert.equal(await validate(incoming), "");
      records = [{ id: "other-studio", candidate: { ...source, studioId: "other" }, ms: now - 20 * 86_400_000 }];
      assert.equal(await validate(incoming), "");
    }
    records = [nearAbsence];
    assert.equal(await validate(current), "newer-absence", "existing long-absence preflight is unchanged");
  } finally {
    Date.now = dateNow;
    refs.alimtalkSends = oldSends;
    refs.alimtalkCandidate = oldCandidate;
  }
});

test("actual Solapi sender builds both approved request bodies with synthetic fields and blocks before mocked transport", async () => {
  const root = new URL("../../firebase/kangsain-functions/functions/", import.meta.url);
  const ts: typeof import("typescript") = createRequire(new URL("package.json", root))("typescript");
  const source = readFileSync(new URL("src/alimtalk/processAlimtalkQueue.ts", root), "utf8");
  const ast = ts.createSourceFile("queue.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["sendSolapiAlimtalk", "sendSolapiMessage", "templateVariables"]);
  const declarations = ast.statements.filter(n => ts.isFunctionDeclaration(n) && names.has(n.name?.text ?? ""));
  assert.equal(declarations.length, 3);
  const js = ts.transpileModule(declarations.map(n => n.getText(ast)).join("\n"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const urls: string[] = [], requests: any[] = [];
  const exports: { sendSolapiAlimtalk?: (c: AlimtalkCandidateDoc) => Promise<{ messageId: string }> } = {};
  let state: AlimtalkTemplateState;
  const guardCalls: string[] = [];
  vm.runInNewContext(js, {
    exports, ALIMTALK_TEMPLATE_CHANNEL_IDS, ticketFactPayloadIssue, ticketFactTemplateIssue, ticketFactReplacementVariables,
    TICKET_NOTICE_POLICY: { pendingReason: "수강권 사실 안내 템플릿 검토 대기:" },
    isTicketFactReplacementCode: (code: string) => Object.values(TICKET_FACT_REPLACEMENT_TEMPLATES).some(x => x.code === code),
    alimtalkTemplateReadiness: async () => ({ approved: state.status === "APPROVED", state }),
    assertCandidateDispatchAllowed: async (_: unknown, final: boolean) => { guardCalls.push(final ? "final" : "entry"); },
    assertMemberDispatchRequestAllowed: async () => { guardCalls.push("permission"); }, db: {},
    isHoldingNoticeCandidate: () => false, MEMBERSHIP_WELCOME_TEMPLATE: { templateId: "never" },
    normalizePhone: (s: string) => s.replace(/\D/g, ""),
    solapiAuthHeader: () => "synthetic-key-never-sent",
    SOLAPI_SEND_URL: "https://unit-test.invalid/send",
    fetch: async (url: string, options: { method: string; body: string }) => {
      assert.deepEqual(guardCalls.slice(-3), ["entry", "permission", "final"]);
      assert.equal(options.method, "POST");
      urls.push(url);
      requests.push(JSON.parse(options.body));
      return { ok: true, json: () => Promise.resolve({ messageList: [{ messageId: "synthetic-receipt" }] }) };
    },
  }, { timeout: 1000 });
  const send = exports.sendSolapiAlimtalk!;
  const options = ticketFactCandidateOptions(profile, { ...target, expiresAt: stamp("2026-09-30") }, "2026-09-30");
  assert.equal(options.length, 2);
  for (const [i, t] of Object.values(TICKET_FACT_REPLACEMENT_TEMPLATES).entries()) {
    const c = options[i];
    state = { ...t, templateCode: t.code, name: t.label, status: "APPROVED", source: "solapi", lastError: null,
      channelId: TICKET_FACT_CHANNEL_ID, content: approvedContent, messageType: "BA", emphasizeType: "IMAGE", buttons: [] };
    assert.equal((await send(c)).messageId, "synthetic-receipt");
    assert.deepEqual(requests[i].messages[0].kakaoOptions, {
      pfId: TICKET_FACT_CHANNEL_ID, templateId: t.code, disableSms: true, variables: ticketFactReplacementVariables(c),
    });
    assert.equal(requests[i].messages[0].kakaoOptions.variables["#{남은일수}"], "0");
    assert.equal(requests[i].allowDuplicates, false);
    await assert.rejects(send({ ...c, payload: { ...c.payload, remainingDays: "" } }), /남은일수 원본 없음/);
    state = { ...state, imageId: "wrong" };
    await assert.rejects(send(c), /이미지 계약/);
  }
  assert.deepEqual(urls, ["https://unit-test.invalid/send", "https://unit-test.invalid/send"]);
});

test("ambiguous or no longer eligible source tickets remain blocked", () => {
  const notice = candidate();
  assert.match(renewalCandidateProfileIssue(notice, { ...profile, activeTickets: [{ ...target, remainingCount: 0 }] }), /대상 아님/);
  assert.match(renewalCandidateProfileIssue(notice, { ...profile, activeTickets: [{ ...target, remainingCount: 20 }] }), /대상 아님/);
  assert.match(renewalCandidateProfileIssue({ ...notice, payload: { ticketName: target.name } }, profile), /식별 불가/);
  assert.match(renewalCandidateProfileIssue(notice, { ...profile, activeTickets: [{ ...target, availableFrom: stamp("2026-10-01") }] }), /대상 아님/);
});

test("reservation open stays outside member-care cooldown and preserves weekly identity", () => {
  const fact = candidate();
  const open = { ...fact, type: "reservation_open" as const, payload: { reservationWeek: "2026-10-05" } };
  assert.equal(memberCareCandidatesConflict(open, fact), false);
  assert.equal(memberCareCandidatesConflict(fact, open), false);
  assert.equal(memberCareCandidatesConflict(fact, { ...fact, type: "long_absence" }), true);
  assert.equal(alimtalkDedupeKey(open), alimtalkDedupeKey({ ...open, templateCode: "next-version", memberPhone: "+821000000001" }));
  assert.notEqual(alimtalkDedupeKey(open), alimtalkDedupeKey({ ...open, payload: { reservationWeek: "2026-10-12" } }));
});

test("reservation send lookup never queries member-care history and blocks same-week sends", async () => {
  const oldSends = refs.alimtalkSends;
  const oldSend = refs.alimtalkSend;
  const queries: string[] = [];
  let duplicate = false;
  const query = {
    where(field: string) { queries.push(field); return query; },
    async get() { return { docs: duplicate ? [{ id: "same-week", data: () => ({ createdAt: { toMillis: () => Date.now() } }) }] : [] }; },
  };
  refs.alimtalkSends = (() => query) as typeof refs.alimtalkSends;
  refs.alimtalkSend = (() => ({ get: async () => ({ exists: false }) })) as typeof refs.alimtalkSend;
  try {
    const open = { ...candidate(), type: "reservation_open" as const, payload: { reservationWeek: "2026-10-05" } };
    assert.equal(await findCompletedDuplicateForCandidate(open, alimtalkDedupeKey(open), 6), "");
    assert.deepEqual(queries, ["dedupeKey", "status"]);
    duplicate = true;
    assert.equal(await findCompletedDuplicateForCandidate(open, alimtalkDedupeKey(open), 6), "same-week");
  } finally {
    refs.alimtalkSends = oldSends;
    refs.alimtalkSend = oldSend;
  }
});
