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
const read = ({ members = [member], detail = member, tickets = [ticket], can = true, owner = profile } = {}) =>
  readHoldingBinding({ async get(path) {
    if (path === "/v2/staff/contract/member-list?search_word=" + profile.phone)
      return { members, can_view_members: true, can_view_phone: can };
    if (path === "/staff/member/101") return { member: detail };
    assert.equal(path, "/v2/staff/userTickets?is_all=1&member_id=101");
    return tickets;
  } }, owner, "그룹권", period.start);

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

test("only explicit unassigned or verified general grade may bind, including future replacements", async () => {
  const future = { ...ticket, is_holding: false, now_holding: null };
  const match = await read({ detail: { ...member, user_grade: null, user_grade_id: null } });
  assert.equal(match.holdId, "901");
  await assert.rejects(read({ owner: { ...profile, memberGrade: "체험회원" } }), /holding_native_grade_unverified/);
  for (const detail of [
    { ...member, user_grade: null, user_grade_id: 12 },
    { ...member, user_grade: undefined },
    ...["체험회원", "스텝", "강사회원"].map(name => ({ ...member, user_grade: { name } })),
  ]) await assert.rejects(read({ detail, tickets: [future] }), /holding_native_grade_unverified/);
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
