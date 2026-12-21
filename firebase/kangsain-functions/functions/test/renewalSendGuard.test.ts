import test from "node:test";
import assert from "node:assert/strict";
import { Timestamp } from "firebase-admin/firestore";
import { hasPurchasedSameProductSuccessor, renewalCandidateProfileIssue } from "../src/alimtalk/renewalSendGuard";
import type { AlimtalkCandidateDoc, MemberProfileDoc } from "../src/types/models";

type Ticket = NonNullable<MemberProfileDoc["activeTickets"]>[number];
const day = (d: string) => Timestamp.fromDate(new Date(`${d}T00:00:00+09:00`));
const target: Ticket = {
  name: "듀엣 레슨 10회권(원장)", classType: "프라이빗", maxCount: 10, remainingCount: 1,
  availableFrom: day("2026-10-15"), expiresAt: day("2027-01-29"), expiryLevel: "normal",
  status: "사용중", paymentAmount: 400000, paymentAt: day("2026-08-30"),
};
const successor: Ticket = {
  ...target, remainingCount: 10, status: "사용예정", paymentAt: day("2026-12-16"),
  availableFrom: day("2027-01-18"), expiresAt: day("2027-02-26"),
};
const candidate = {
  type: "private_count_low", sourceDate: "2026-12-21", payload: { ticketName: target.name },
} as AlimtalkCandidateDoc;
const profile = (...activeTickets: Ticket[]) => ({ activeTickets }) as MemberProfileDoc;

test("same-product paid future pass suppresses the low-count approval/send guard", () => {
  assert.match(renewalCandidateProfileIssue(candidate, profile(target, successor)), /추가 수강권 구매 완료/);
  assert.equal(renewalCandidateProfileIssue(candidate, profile(target)), "");
});

test("other products, unsupported states and ambiguous purchase evidence do not count as successors", () => {
  const variants: Ticket[] = [
    { ...successor, name: "개인 레슨 10회권(원장)" },
    { ...successor, classType: "그룹" },
    { ...successor, maxCount: 20 },
    { ...successor, status: "환불" },
    { ...successor, status: "정지" },
    { ...successor, paymentAmount: 0 },
    { ...successor, paymentAt: undefined },
    { ...successor, paymentAt: day("2026-12-22") },
    { ...successor, availableFrom: target.availableFrom },
    { ...successor, remainingCount: 0 },
  ];
  for (const variant of variants) assert.equal(hasPurchasedSameProductSuccessor([target, variant], target, candidate.sourceDate), false);
  const identified = { ...target, userTicketId: "123" };
  const bound = { ...candidate, payload: { ...candidate.payload, userTicketId: "123" } };
  assert.equal(renewalCandidateProfileIssue(bound, profile(identified, { ...successor, userTicketId: "123" })), "");
});
