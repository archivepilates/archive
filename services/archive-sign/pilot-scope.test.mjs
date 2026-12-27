import { corroboratePilot } from "./pilot-scope.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const row = {
  id: 11,
  name: "가상회원",
  mobile: "01000000001",
  user_grade: null,
};
const v = {
  paid: true,
  eligible: true,
  uniquePhone: true,
  memberId: "11",
  memberName: row.name,
  memberPhone: row.mobile,
  ticketId: "99",
  amount: 80000,
  ticketName: "강사레슨 (2T)",
  lessonDate: "2027-01-10",
  studioId: "5330",
};
const fixture = {
  list: { members: [row], can_view_phone: true, can_view_members: true },
  detail: {
    ...row,
    deleted_at: null,
    studio_id: 5330,
    registered_at: "2026-12-23 10:00:00",
    user_grade: { id: 5, name: "강사회원" },
    user_grade_id: 5,
  },
  member: {
    memberGrade: "강사회원",
    memberId: v.memberId,
    phone: row.mobile,
    name: row.name,
  },
  v,
  tickets: {
    status: "verified",
    tickets: [
      {
        status: "active",
        verified: true,
        complete: true,
        isShared: false,
        refunded: false,
        cancelled: false,
        memberId: v.memberId,
        userTicketId: v.ticketId,
        studioId: v.studioId,
        title: v.ticketName,
        availabilityStartAt: v.lessonDate,
        expireAt: v.lessonDate,
        payment: {
          verified: true,
          complete: true,
          paidAmount: v.amount,
          refundedAmount: 0,
        },
      },
    ],
  },
  correctPage: true,
  screen: "가상회원 010-0000-0001 강사회원 강사레슨 (2T) 사용예정",
};
test("두 상태 필드 생략 시 상세·화면·단일 수강권·결제 교차대조", () => {
  assert.equal(corroboratePilot(fixture), true);
  for (const mutate of [
    (x) => (x.detail.inactiveMember = true),
    (x) => (x.list.members[0].inactiveMember = null),
    (x) => (x.detail.deleted_at = "withdrawn"),
    (x) => x.list.members.push(row),
    (x) => (x.list.can_view_phone = false),
    (x) => (x.detail.studio_id = 100),
    (x) => (x.detail.user_grade.name = "회원"),
    (x) => (x.detail.user_grade_id = 6),
    (x) => (x.member.memberGradeReadback = {}),
    (x) => (x.member.memberId = "12"),
    (x) => (x.detail.registered_at = "2026-11-01 00:00:00"),
    (x) => (x.v.paid = false),
    (x) => (x.v.memberPhone = "01000000002"),
    (x) => (x.tickets.tickets[0].payment.refundedAmount = 1),
    (x) => (x.tickets.tickets[0].status = "cancelled"),
    (x) => (x.tickets.tickets[0].userTicketId = "100"),
    (x) => x.tickets.tickets.push({}),
    (x) => (x.correctPage = false),
    (x) => (x.screen += " 비활성"),
    (x) => (x.screen = "강사회원"),
  ]) {
    const x = structuredClone(fixture);
    mutate(x);
    assert.equal(corroboratePilot(x), false, String(mutate));
  }
});
