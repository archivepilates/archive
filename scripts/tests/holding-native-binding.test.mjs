import test from "node:test";
import assert from "node:assert/strict";
import { readHoldingBinding, verifyHoldingBinding } from "../lib/holding-native-binding.mjs";
import { sameMemberDisplayName } from "../lib/member-display-name.mjs";

const profile = { studioId: "5330", memberId: "101", name: "김가상", phone: "01000000001" };
const member = { id: 101, studio_id: 5330, name: "김가상2", mobile: profile.phone, user_grade: { name: "일반회원" } };
const hold = { id: 901, start_on: "2026-12-16", end_on: "2026-12-25" };
const ticket = { id: 201, studio_id: 5330, member: { id: 101 }, ticket_id: 301,
  ticket: { id: 301, title: "그룹권", available_class_type: "G", type: "T" },
  created_at: "2026-09-01 09:00:00", updated_at: "2026-12-16 09:00:00",
  availability_start_at: "2026-09-01", expire_at: "2027-01-31", status: "purchase", active: true,
  ticket_usable: true, is_holding: true, now_holding: hold, holdings: [hold] };
const period = { start: hold.start_on, end: hold.end_on };
const read = ({ members = [member], detail = member, tickets = [ticket], can = true, owner = profile,
  title = "그룹권", options, onList } = {}) =>
  readHoldingBinding({ async get(path) {
    if (path === "/v2/staff/contract/member-list?search_word=" + profile.phone)
      return { members, can_view_members: true, can_view_phone: can };
    if (path === "/staff/member/101") return { member: detail };
    assert.equal(path, "/v2/staff/userTickets?is_all=1&member_id=101");
    onList?.();
    return tickets;
  } }, owner, title, period.start, options);

test("a previous product of the same name cannot supply the new issuance or change the stored names", async () => {
  const old = { ...ticket, id: 199, expire_at: "2026-08-31", is_holding: false, now_holding: null, holdings: [] };
  const nativeBinding = await read({ tickets: [old, ticket] });
  assert.equal(nativeBinding.userTicketId, "201");
  const raw = { nativeBinding, studioId: "5330", memberId: "101", memberName: member.name, ticketName: "그룹권" };
  assert.match(verifyHoldingBinding(raw, profile, period), /^[a-f0-9]{64}$/);
  for (const patch of [{ memberId: "102" }, { name: "김가상3" }, { phone: "01000000002" }])
    assert.throws(() => verifyHoldingBinding(raw, { ...profile, ...patch }, period));
  for (const patch of [{ start: "2026-12-17" }, { end: "2026-12-24" }])
    assert.throws(() => verifyHoldingBinding(raw, profile, { ...period, ...patch }));
  assert.equal(profile.name, "김가상");
  assert.equal(raw.memberName, "김가상2");
});

test("a sole non-held issuance is a no-send observation, not a holding proof", async () => {
  const noHold = { ...ticket, is_holding: false, now_holding: null, holdings: [] };
  const nativeBinding = await read({ tickets: [noHold] });
  assert.equal(nativeBinding.noCurrentOrFuture, true);
  assert.throws(() => verifyHoldingBinding({ nativeBinding, studioId: "5330", memberId: "101",
    memberName: member.name, ticketName: "그룹권" }, profile, period), /binding_mismatch/);
  await assert.rejects(read({ tickets: [noHold, { ...ticket, id: 202 }] }), /issuance_ambiguous/);
});

test("explicit special grades, conflicting aliases and missing details cannot use the unassigned fallback", async () => {
  const future = { ...ticket, is_holding: false, now_holding: null };
  await assert.rejects(read({ owner: { ...profile, memberGrade: "체험회원" } }), /holding_native_grade_unverified/);
  for (const detail of [
    { ...member, user_grade: null, user_grade_id: 12 },
    { ...member, user_grade: undefined },
    { ...member, user_grade: null, grade: "일반회원" },
    ...["체험회원", "스텝", "강사회원", "Blue"].map(name => ({ ...member, user_grade: { name } })),
  ]) await assert.rejects(read({ detail, tickets: [future] }), /holding_native_grade_unverified/);
});

function unassignedFixture() {
  const unassigned = { ...member, user_grade: null, user_grade_id: null };
  const pass = { ...structuredClone(ticket), is_shared: false, max_coupon: 20, ticket: { ...ticket.ticket, max_coupon: 20 },
    payments: [{ id: 500, created_at: ticket.created_at, unpaid_amount: 0, card_amount: 100000,
      cash_amount: 0, wiretransfer_amount: 0, transfer_amount: 0 }] };
  return { members: [unassigned], detail: unassigned, tickets: [pass], title: pass.ticket.title,
    options: { detail: structuredClone(pass), evidence: { holdId: "901", ...period },
      readRegularProducts: async () => ({ studioId: "5330", regularProductIds: ["301"] }) } };
}

test("detail grade controls even when search is blank; explicit general retains the ordinary path", async () => {
  for (const requireBinding of [false, true]) {
    const input = unassignedFixture();
    input.options.requireBinding = requireBinding;
    input.options.readRegularProducts = async () => assert.fail("unexpected catalogue read");
    input.detail = { ...member, user_grade: { name: "Blue" }, user_grade_id: 7 };
    await assert.rejects(read(input), /holding_native_grade_unverified/);
    input.detail = member;
    let reads = 0;
    const proof = await read({ ...input, onList: () => reads++ });
    assert.equal(reads, Number(requireBinding));
    assert.equal(proof.nativeName, member.name);
    assert.equal(proof.gradeProductHash, undefined);
  }
});

function blueFixture() {
  const input = unassignedFixture();
  const grade = { id: 8, studio_id: 5330, name: "Blue", deleted_at: null };
  input.owner = { ...profile, memberGrade: "Blue" };
  input.detail = { ...member, user_grade_id: 8, user_grade: grade };
  for (const pass of [input.tickets[0], input.options.detail]) {
    pass.member = { id: member.id, grade: "Blue", user_grade: { id: 8, name: "Blue" } };
    pass.is_shared = 0;
  }
  input.options.readRegularProducts = async () => assert.fail("Blue is not a missing grade");
  return input;
}

test("only exact shared or unlisted unassigned passes carry a diagnostic; neither returns a binding", async () => {
  for (const shared of [false, true]) {
    const input = unassignedFixture();
    input.options.observedName = member.name;
    input.options.readRegularProducts = async () => ({ studioId: "5330", regularProductIds: ["302"] });
    for (const entry of [input.tickets[0], input.options.detail]) entry.is_shared = shared ? 1 : 0;
    const reason = shared ? "holding_native_ticket_inactive" : "holding_native_regular_ticket_unverified";
    await assert.rejects(read(input), e => e.message === reason &&
      e.cause === (shared ? "verified_shared_ticket" : "unlisted_regular_product"));
    for (const key of ["member", "hold", "catalog", "inactive", "mismatch", "grade"]) {
      const sample = unassignedFixture();
      sample.options.observedName = member.name;
      sample.options.readRegularProducts = input.options.readRegularProducts;
      for (const entry of [sample.tickets[0], sample.options.detail]) entry.is_shared = shared ? 1 : 0;
      if (key === "member") sample.options.observedName = "Other";
      if (key === "hold") sample.options.evidence.holdId = "902";
      if (key === "inactive") sample.tickets[0].active = false;
      if (key === "mismatch") sample.options.detail.id = 211;
      if (key === "grade") sample.detail = { ...member, user_grade: { name: "체험회원" } };
      if (key === "catalog") {
        if (shared) sample.options.detail.is_shared = 0;
        else sample.options.readRegularProducts = async () => ({ studioId: "5330", regularProductIds: [] });
      }
      await assert.rejects(read(sample), e => !e.cause, key);
    }
  }
});

test("verified Blue works with blank search grade and retired paid products without the unassigned catalogue", async () => {
  for (const requireBinding of [false, true]) {
    const input = blueFixture();
    input.options.requireBinding = requireBinding;
    const proof = await read(input);
    assert.equal(proof.userTicketId, "201");
    assert.equal(proof.holdId, "901");
    assert.equal(proof.blueGradeVerified, true);
    assert.match(proof.gradeProductHash, /^[a-f0-9]{64}$/);
    assert.equal(input.owner.memberGrade, "Blue");
    assert.equal(input.detail.user_grade.name, "Blue");
    input.members = [input.detail];
    assert.deepEqual(await read(input), proof);
    input.detail.user_grade_id = input.detail.user_grade.id = 9;
    for (const pass of [input.tickets[0], input.options.detail]) pass.member.user_grade.id = 9;
    assert.notEqual((await read(input)).gradeProductHash, proof.gradeProductHash);
  }
});

test("Blue requires native detail and a matching live grade, issue and hold, not a label alone", async () => {
  for (const change of [
    row => { delete row.detail.user_grade_id; },
    row => { row.detail.user_grade.id = 9; },
    row => { row.detail.user_grade.studio_id = 5331; },
    row => { row.detail.user_grade.deleted_at = "2026-12-15"; },
    row => { row.detail.user_grade.name = "Blue VIP"; },
    row => { row.detail.member_grade = "체험회원"; },
    row => { row.detail = { ...member, user_grade: null, grade: "Blue" }; },
    row => { row.members = [{ ...member, grade: "강사회원" }]; },
    row => { row.owner.memberGrade = "체험회원"; },
    row => { row.owner.memberGrade = "스텝"; },
    row => { row.tickets[0].member.user_grade.id = 9; },
    row => { row.tickets[0].member.grade = "강사회원"; },
    row => { row.options.detail.member.user_grade = null; },
    row => { row.options.detail.id = 204; },
    row => { row.tickets[0].max_coupon = 1; },
    row => { row.options.detail.max_coupon = 1; },
    row => { delete row.options.detail.max_coupon; },
    row => { row.options.detail.max_coupon = 30; },
    row => { row.options.evidence.holdId = "902"; },
    row => { row.tickets[0].now_holding = null; row.tickets[0].is_holding = false; row.tickets[0].holdings = []; },
    row => { row.options.detail.ticket.available_class_type = "I"; },
    row => { row.tickets.push({ ...row.tickets[0], id: 208 }); },
    ...["팀 강사레슨", "그룹 체험권", "강사 교육"].map(title => row => {
      row.title = row.options.detail.ticket.title = row.tickets[0].ticket.title = title;
    }),
  ]) {
    const input = blueFixture();
    input.options.requireBinding = false;
    change(input);
    await assert.rejects(read(input), /holding_native_/, String(change));
  }
});

test("unassigned grade requires the exact paid regular issuance for ordinary and strict holds", async () => {
  for (const requireBinding of [false, true]) for (const [available_class_type, type] of [["G", "T"], ["P", "T"], ["G", "P"]]) {
    const input = unassignedFixture();
    input.options.requireBinding = requireBinding;
    for (const pass of [input.tickets[0], input.options.detail]) {
      pass.is_shared = requireBinding ? 0 : false;
      Object.assign(pass.ticket, { available_class_type, type });
    }
    const proof = await read(input);
    assert.equal(proof.holdId, "901");
    assert.match(proof.gradeProductHash, /^[a-f0-9]{64}$/);
    assert.equal(input.detail.user_grade, null);
  }
});

test("future holds require matching evidence; finished ones remain non-send observations", async () => {
  const input = unassignedFixture();
  for (const pass of [input.tickets[0], input.options.detail]) {
    pass.is_holding = false;
    pass.now_holding = null;
    pass.holdings[0].start_on = "2026-12-17";
  }
  input.options.evidence.start = "2026-12-17";
  assert.equal((await read(input)).holdId, "901");
  input.options.detail.now_holding = hold;
  await assert.rejects(read(input), /regular_ticket_unverified/);
  input.tickets[0].holdings = [];
  input.options = { readRegularProducts: async () => assert.fail("finished hold") };
  const proof = await read(input);
  assert.equal(proof.noCurrentOrFuture, true);
  assert.equal(proof.gradeProductHash, undefined);
  assert.equal(proof.holdId, undefined);
});

test("a trial, instructor lesson, unknown product or unrelated regular pass cannot promote a blank grade", async () => {
  for (const title of ["팀 강사 레슨", "그룹 체험권", "그룹 1회권", "직원용", "OT", "야외 수업", "무료 쿠폰"]) {
    const input = unassignedFixture();
    input.title = input.options.detail.ticket.title = input.tickets[0].ticket.title = title;
    await assert.rejects(read(input), /regular_ticket_unverified/);
  }
  for (const change of [
    row => { row.tickets = []; },
    row => { row.tickets.push({ ...row.tickets[0], id: 202 }); },
    row => { row.options.detail = undefined; },
    row => { row.options.detail.id = 202; },
    row => { row.options.detail.member.id = 102; },
    row => { row.options.detail.ticket.id = 302; },
    row => { row.options.detail.ticket.available_class_type = "P"; },
    row => { row.options.detail.ticket.title = "다른 상품"; },
    row => { row.options.detail.member.user_grade = { name: "강사회원" }; },
    row => { row.options.detail.member.member_grade = "Blue"; },
    row => { row.members = [member]; },
    row => { row.options.detail.now_holding = { ...hold, id: 902 }; },
    row => { row.options.detail.now_holding = { ...hold, end_on: "2026-12-19" }; },
    row => { row.options.detail.is_holding = false; },
    row => { row.options.detail.is_shared = 1; },
    row => { row.options.detail.holdings[0].start_on = "2026-12-01"; },
    row => { row.options.detail.holdings[0].deleted_at = "2026-12-16"; },
    row => { delete row.tickets[0].is_shared; },
    row => { row.options.evidence.end = "2027-01-01"; },
    row => { row.options.evidence.holdId = "902"; },
    row => { row.options.readRegularProducts = undefined; },
    row => { row.options.readRegularProducts = async () => ({ studioId: "5331", regularProductIds: ["301"] }); },
    row => { row.options.readRegularProducts = async () => ({ studioId: "5330", regularProductIds: ["301","301"] }); },
    row => { row.options.readRegularProducts = async () => { throw Error("catalog_offline"); }; },
    row => { row.tickets[0].payments = []; },
    row => { row.tickets[0].is_shared = true; },
    row => { row.tickets[0].status = "refunded"; },
    row => { row.tickets[0].holdings[0].deleted_at = "2026-12-16"; },
    row => { row.owner = { ...profile, memberGrade: "체험회원" }; },
    row => { row.owner = { ...profile, memberGrade: "강사회원" }; },
    row => { for (const pass of [row.tickets[0], row.options.detail]) pass.ticket.max_coupon = 1; },
    row => { for (const pass of [row.tickets[0], row.options.detail]) pass.ticket.available_class_type = "I"; },
    row => { for (const pass of [row.tickets[0], row.options.detail]) pass.ticket.type = "unknown"; },
    row => {
      row.tickets.push({ ...row.tickets[0], id: 202, ticket_id: 302, ticket: { ...ticket.ticket, id: 302, title: "다른 정규권" } });
      row.options.readRegularProducts = async () => ({ studioId: "5330", regularProductIds: ["302"] });
    },
  ]) {
    const input = unassignedFixture();
    change(input);
    await assert.rejects(read(input), /holding_native_|catalog_offline/, String(change));
  }
});

test("same base name cannot resolve three members sharing a phone", async () => {
  const names = ["테스트회원", "테스트회원2", "테스트회원3"];
  const members = names.map((name, index) => ({ ...member, id: member.id + index, name }));
  assert.ok(names.every(name => sameMemberDisplayName(name, names[0])));
  await assert.rejects(read({ members, owner: { ...profile, name: names[0] } }), /native_member_mismatch/);
});

test("phone, account, period and issuance ambiguity fail closed", async () => {
  for (const input of [
    { members: [member, { ...member, id: 102 }] }, { members: [] }, { can: false }, { members: [{ ...member, studio_id: 5331 }] },
    { detail: { ...member, name: "김다른" } }, { detail: { ...member, id: 102 } },
    { detail: { ...member, user_grade: undefined } }, { detail: { ...member, user_grade: { name: "스텝" } } },
    { detail: { ...member, grade: "staff" } },
    { detail: { ...member, mobile: "01000000002" } }, { owner: { ...profile, externalActionEligible: false } },
    { tickets: [ticket, { ...ticket, id: 202 }] }, { tickets: [ticket, ticket] }, { tickets: [] },
    ...[{ active: false }, { ticket_usable: false }, { status: "refunded" }, { is_shared: true },
      { member: { id: 102 } }, { studio_id: 5331 }, { id: null }, { now_holding: null },
      { now_holding: { ...hold, id: 902 } }, { holdings: [hold, { ...hold, id: 902 }] }]
      .map(patch => ({ tickets: [{ ...ticket, ...patch }] })),
  ]) await assert.rejects(read(input));
});
