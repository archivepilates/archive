import test from "node:test";
import assert from "node:assert/strict";
import { verifiedMemoMember } from "../lib/memo-member-identity.mjs";

const base = "https://arcpilates.studiomate.kr";
const job = Object.freeze({ studioId: "5330", memberId: "101", studiomateMemberId: "101",
  memberPhone: "01000000000", memberName: "가상회원" });
const member = { memberId: "101", name: "가상회원2", phone: job.memberPhone, inactive: false };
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
