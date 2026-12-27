// Supplemental read-only evidence for the two allowlisted new registrations.
// Never infer inactiveMember=false, change the shared reader, or issue a release token.
export function corroboratePilot({
  list,
  detail: d,
  member: m,
  v,
  tickets,
  screen,
  correctPage,
}) {
  const row = list?.members?.[0],
    t = tickets?.tickets?.[0];
  const matches = (x) =>
    x &&
    String(x.id) === v.memberId &&
    x.name === v.memberName &&
    String(x.mobile).replaceAll("-", "") === v.memberPhone &&
    !Object.hasOwn(x, "inactiveMember");
  return !!(
    v.paid === true &&
    v.eligible === true &&
    v.uniquePhone === true &&
    v.studioId === "5330" &&
    v.amount === 80000 &&
    v.lessonDate === "2027-01-10" &&
    v.ticketName === "강사레슨 (2T)" &&
    list?.can_view_members === true &&
    list.can_view_phone === true &&
    Object.keys(list).length === 3 &&
    Array.isArray(list.members) &&
    list.members.length === 1 &&
    matches(row) &&
    matches(d) &&
    row.studio_id == null &&
    row.user_grade === null &&
    !row.deleted_at &&
    d.deleted_at === null &&
    String(d.studio_id) === v.studioId &&
    d.registered_at?.startsWith("2026-12-23 ") &&
    d.user_grade?.name === "강사회원" &&
    d.user_grade.id &&
    d.user_grade.id === d.user_grade_id &&
    m?.memberGrade === "강사회원" &&
    !m.memberGradeReadback &&
    m.memberId === v.memberId &&
    m.phone === v.memberPhone &&
    m.name === v.memberName &&
    tickets.status === "verified" &&
    tickets.tickets.length === 1 &&
    t.status === "active" &&
    t.verified &&
    t.complete &&
    !t.isShared &&
    !t.refunded &&
    !t.cancelled &&
    t.memberId === v.memberId &&
    t.userTicketId === v.ticketId &&
    t.studioId === v.studioId &&
    t.title === v.ticketName &&
    t.availabilityStartAt === v.lessonDate &&
    t.expireAt === v.lessonDate &&
    t.payment?.complete &&
    t.payment.verified &&
    t.payment.paidAmount === v.amount &&
    t.payment.refundedAmount === 0 &&
    correctPage === true &&
    screen.includes(v.memberName) &&
    screen.replaceAll("-", "").includes(v.memberPhone) &&
    screen.includes("강사회원") &&
    screen.includes(v.ticketName) &&
    screen.includes("사용예정") &&
    !/비활성|휴면회원|탈퇴회원|정지회원/.test(screen)
  );
}
