// Pure eligibility check; does not call either provider. First rollout only supports
// pristine single-unit, single-line CARD purchases; mixed orders need line-level settlements.
export function assessInstructorCancellationImwebOrder(order, expected) {
  const review = reason => ({ state: "review", reason });
  if (!order || !expected || !expected.orderNo || !expected.itemNo || !expected.lessonDate
    || !Number.isSafeInteger(expected.amount) || expected.amount <= 0
    || String(order.orderNo) !== String(expected.orderNo) || order.currency !== "KRW"
    || order.saleChannel !== "IMWEB" || !Array.isArray(order.sections) || !Array.isArray(order.payments)) {
    return review("order_identity");
  }
  const section = order.sections[0];
  const item = section?.sectionItems?.[0];
  const dateLabel = item?.productInfo?.optionInfo?.수강일;
  const date = typeof dateLabel === "string" && dateLabel.match(/^(\d{4})년 (\d{1,2})월 (\d{1,2})일(?:\s*\([^)]*\))?$/);
  const actualDate = date && [date[1], date[2].padStart(2,"0"), date[3].padStart(2,"0")].join("-");
  if (order.sections.length !== 1 || section?.sectionItems?.length !== 1 || item?.qty !== 1
    || item.orderSectionItemNo !== expected.itemNo || !section.orderSectionCode
    || actualDate !== expected.lessonDate || order.totalPrice !== expected.amount) {
    return review("item_or_round_identity");
  }
  const paid = order.payments.filter(p => p.isCancel === "N" && p.paidPrice === expected.amount && p.method === "CARD");
  if (paid.length !== 1 || !paid[0].paymentNo || order.totalRefundPendingPrice !== 0
    || order.totalRefundedPoint !== 0) return review("ambiguous_payment");
  const reversal = order.payments.filter(p => p.isCancel === "Y" && p.paidPrice === -expected.amount
    && p.paymentNo === paid[0].paymentNo && p.method === paid[0].method && p.paymentStatus === "REFUND_COMPLETE");
  const record = { orderNo: String(order.orderNo), itemNo: item.orderSectionItemNo,
    sectionCode: section.orderSectionCode, lessonDate: actualDate, amount: expected.amount };
  if (order.totalRefundedPrice === expected.amount && order.totalPaymentPrice === 0
    && order.orderStatus === "CLOSED" && ["RETURN_COMPLETE", "CANCEL_COMPLETE"].includes(section.orderSectionStatus)
    && order.payments.length === 2 && paid[0].paymentStatus === "REFUND_COMPLETE" && reversal.length === 1) {
    return { state: "refund_confirmed", ...record };
  }
  return review("refund_not_confirmed");
}

// Derive the lookup strictly from the bound registration, never from an operator-entered order.
export function expectedInstructorCancellationImwebRefund(job, registration) {
  const order = registration?.externalOrder;
  if (!order || registration.source?.type !== "imweb_paid_order"
    || registration.registrationId !== job.registrationId || registration.studioId !== job.studioId
    || registration.lessonDate !== job.lessonDate || registration.memberName !== job.memberName
    || String(registration.memberPhone || "").replace(/\D/g, "") !== job.memberPhone
    || registration.cancellation?.jobId !== job.jobId
    || !/^\d{15}$/.test(order.orderNo) || !order.itemNo?.startsWith(order.orderNo + "-")
    || registration.source.sourceId !== order.orderNo || registration.source.itemNo !== order.itemNo
    || order.lessonDate !== job.lessonDate || order.paidAmount !== registration.ticketPrice
    || !Number.isSafeInteger(order.paidAmount) || order.paidAmount <= 0) return null;
  return { orderNo: order.orderNo, itemNo: order.itemNo, lessonDate: job.lessonDate, amount: order.paidAmount };
}
