import test from "node:test";
import assert from "node:assert/strict";
import { assessInstructorCancellationImwebOrder as assess } from "../lib/instructor-cancellation-imweb-proof.mjs";
const expected = { orderNo: "123", itemNo: "123-001", lessonDate: "2027-01-10", amount: 80000 };
const data = () => ({ orderNo: 123, currency: "KRW", saleChannel: "IMWEB", orderStatus: "CLOSED",
  totalPrice: 80000, totalPaymentPrice: 0, totalRefundedPrice: 80000, totalRefundPendingPrice: 0, totalRefundedPoint: 0,
  sections: [{ orderSectionCode: "section-1", orderSectionStatus: "RETURN_COMPLETE", sectionItems: [
    { qty: 1, orderSectionItemNo: "123-001", productInfo: { optionInfo: { 수강일: "2027년 1월 10일(일)" } } }] }],
  payments: [80000, -80000].map(paidPrice => ({ paymentNo: "123-P1", isCancel: paidPrice > 0 ? "N" : "Y",
    method: "CARD", paymentStatus: "REFUND_COMPLETE", paidPrice })) });
test("requires an exact line, date, original payment and verified full card reversal", () => {
  assert.equal(assess(data(), expected).state, "refund_confirmed");
  for (const mutate of [
    o => o.payments.pop(), o => o.payments[1].paidPrice = -70000, o => o.payments[1].paymentNo = "other",
    o => o.payments[1].paymentStatus = "REFUND_PENDING", o => o.totalRefundPendingPrice = 10000,
    o => o.totalPaymentPrice = 10000, o => o.sections[0].orderSectionStatus = "RETURN_REQUEST",
    o => o.sections[0].sectionItems[0].qty = 2, o => o.sections.push(o.sections[0]),
    o => o.sections[0].sectionItems.push(o.sections[0].sectionItems[0]), o => o.currency = "USD",
    o => o.sections[0].sectionItems[0].orderSectionItemNo = "123-002",
    o => o.sections[0].sectionItems[0].productInfo.optionInfo.수강일 = "2027년 2월 10일",
  ]) { const order = data(); mutate(order); assert.equal(assess(order, expected).state, "review"); }
});
