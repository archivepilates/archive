import test from "node:test";
import assert from "node:assert/strict";
import { memberNameForComparison, sameMemberDisplayName, sameVerifiedMember, matchesWelcomeAuditProfile } from "../lib/member-display-name.mjs";

test("same base is not authority to link a different member or a shared phone", () => {
  const owner = { memberId: "11", phone: "01000000000", name: "테스트회원" };
  const native = { ...owner, name: "테스트회원２" };
  assert.ok(sameVerifiedMember(owner, native, 1));
  for (const count of [undefined,0,2,3]) assert.ok(!sameVerifiedMember(owner, native, count));
  for (const patch of [{memberId:"12"}, {memberId:"excel_11"}, {phone:"01000000001"}, {phone:"0000"}, {name:"다른회원2"}])
    assert.ok(!sameVerifiedMember(owner, {...native,...patch}, 1));
  assert.ok(!sameVerifiedMember(native, {...owner, name:"테스트회원3", memberId:"12"}, 2));
});

test("compare Korean member display names only, without mutating source or accepting empty identities", () => {
  assert.ok(sameMemberDisplayName("김가상", "김가상2"));
  assert.ok(sameMemberDisplayName("김가상 ３", "김가상12"));
  for (const [left, right] of [["김2가상", "김가상"], ["김2가상2", "김2가상"], ["", ""], ["12", "12"],
    ["김가상", "김다른2"], ["staff2", "staff"], ["센터 계정2", "센터 계정"], [null, null], ["김가상\n2", "김가상"]])
    assert.equal(sameMemberDisplayName(left, right), false);
  assert.equal(memberNameForComparison("업무용 계정123"), "업무용 계정123");
});

test("a welcome history audit needs the same native owner, phone and issuance to compare aliases", () => {
  const contractId = "a".repeat(64);
  const binding = { studioId: "5330", contractId, memberId: "100", memberPhone: "01000000001", userTicketId: "200" };
  const profile = { studioId: "5330", memberId: "100", phone: binding.memberPhone, name: "김가상2" };
  const source = { studioId: "5330", contractId, bindingVerified: true, binding, completion: { ...binding }, memberName: "김가상" };
  assert.ok(matchesWelcomeAuditProfile(profile, source));
  for (const patch of [{ contractId: "b".repeat(64) }, { memberId: "101" }, { userTicketId: "201" }, { memberPhone: "01000000002" }, { studioId: "5331" }])
    assert.equal(matchesWelcomeAuditProfile(profile, { ...source, binding: { ...binding, ...patch } }), false);
  assert.equal(matchesWelcomeAuditProfile({ ...profile, externalActionEligible: false }, source), false);
  assert.equal(matchesWelcomeAuditProfile({ ...profile, name: "김다른2" }, source), false);
});
