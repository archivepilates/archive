import test from "node:test";
import assert from "node:assert/strict";
import { verifiedMemoMember } from "../lib/memo-member-identity.mjs";
import { readExactStudioMateMember } from "../lib/studiomate-native-contract-source.mjs";

const base = "https://arcpilates.studiomate.kr";
const job = Object.freeze({ studioId: "5330", memberId: "101", studiomateMemberId: "101",
  memberPhone: "01000000000", memberName: "가상회원" });
const member = { memberId: "101", name: "가상회원2", phone: job.memberPhone, inactive: false };
test("a suffix cannot rely on partial, masked or unverified native responses", async () => {
  const row = { id: 101, mobile: job.memberPhone, name: member.name, studio_id: 5330 };
  const read = (patch = {}, detail = { inactiveMember: false }) => readExactStudioMateMember({
    get: async path => path.startsWith("/staff/member/") ? { member: { ...row, ...detail } }
      : { members: [row], can_view_members: true, can_view_phone: true, ...patch },
  }, job.memberPhone, { displayName: job.memberName });
  assert.equal((await read()).status, "verified");
  for (const patch of [{ next: 2 }, { total: 2 }, { can_view_phone: false }, { members: [row, { ...row, mobile: "***" }] }])
    assert.equal((await read(patch)).status, "review");
  for (const patch of [{}, { inactiveMember: true }, { studio_id: 999, inactiveMember: false }])
    assert.equal((await read({}, patch)).status, "review");
});
const check = (row, patch = {}, result = {}) => verifiedMemoMember(null, row, base, async phone => {
  assert.equal(phone, job.memberPhone);
  return { status: "verified", reason: "exact_phone_match", matchCount: 1, member: { ...member, ...patch }, ...result };
});
test("bound profile uses native label only in editor after signed source and unique identity checks", async () => {
  assert.deepEqual(await check(job), { memberId: "101", name: "가상회원2" });
  assert.equal(job.memberName, "가상회원");
  for (const patch of [{ memberId: "102" }, { name: "다른회원" }, { phone: "01000000001" }, { inactive: true }])
    await assert.rejects(check(job, patch), /identity_unverified/);
  for (const result of [{ status: "review" }, { matchCount: 2 }, { member: null }])
    await assert.rejects(check(job, {}, result), /identity_unverified/);
});
test("no native pointer: no partial name, last-eight or shared phone fallback", async () => {
  const unbound = { ...job, memberId: "excel_synthetic", studiomateMemberId: "" };
  await assert.rejects(check(unbound), /identity_unverified/);
  await assert.rejects(check({ ...unbound, memberPhone: "00000000" }), /identity_unverified/);
  await assert.rejects(check(unbound, { name: job.memberName }, { matchCount: 2 }), /identity_unverified/);
  assert.equal((await check(unbound, { name: job.memberName })).memberId, "101");
});

test("group survey memo accepts exact active-studio detail with explicit non-deletion when both inactive flags are absent", async () => {
  const row = { id: 101, mobile: job.memberPhone, name: job.memberName };
  const detail = { ...row, studio_id: 5330, deleted_at: null };
  const read = (opts = { allowExplicitNotDeletedForGroupSurvey: true }, r = row, d = detail, patch = {}) =>
    readExactStudioMateMember({
      get: async path => path.startsWith("/staff/member/") ? { member: d }
        : { members: [r], can_view_members: true, can_view_phone: true, ...patch },
    }, job.memberPhone, { displayName: job.memberName, requireComplete: true, ...opts });
  assert.equal((await read()).status, "verified");
  assert.equal((await read({})).status, "review");
  for (const d of [
    { ...detail, studio_id: 999 }, { ...detail, studio_id: undefined },
    { ...detail, deleted_at: undefined }, { ...detail, deleted_at: "2026-01-01" },
    { ...detail, inactiveMember: true }, { ...detail, inactiveMember: null },
    { ...detail, mobile: "01000000001" },
  ]) assert.equal((await read(undefined, row, d)).status, "review");
  assert.equal((await read(undefined, { ...row, inactiveMember: true })).status, "review");
  assert.equal((await read(undefined, row, detail, { next: 2 })).status, "review");
  assert.equal((await read(undefined, row, detail, { can_view_phone: false })).status, "review");
  assert.equal((await read(undefined, row, detail, { members: [row, { ...row, id: 102 }] })).status, "review");
  const otherLabel = { ...row, name: job.memberName + "2" };
  assert.equal((await read(undefined, otherLabel, { ...detail, name: otherLabel.name })).status, "review");
});
