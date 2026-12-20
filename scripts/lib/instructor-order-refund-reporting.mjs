import { IMWEB_LESSON_POLICY as policy, orderLedgerId } from './imweb-instructor-order-policy.mjs';

export const REFUND_REVIEW_REASON = '취소·환불·교환 상태 확인필요';
const exactInteger = value => typeof value === 'number' && Number.isSafeInteger(value);
const timestamp = value => typeof value?.toMillis === 'function' ? value.toMillis() : Date.parse(value);
const noPattern = /^\d{15}$/;
const registrationPattern = /^ilr_[a-f0-9]{24}$/;

// Only the observed, single-seat, full-cash-refund shape is eligible. Missing money
// fields, partial refunds, point adjustments, exchanges and mixed orders stay actionable.
export function verifiedImwebInstructorRefund(order, no) {
  if (!noPattern.test(no) || String(order?.orderNo) !== no
    || order.orderStatus !== 'CLOSED' || order.currency !== 'KRW'
    || order.saleChannel !== 'IMWEB' || order.orderType !== 'SHOPPING' || order.isGift !== 'N'
    || !['totalPaymentPrice', 'totalRefundPendingPrice', 'totalRefundPendingPoint', 'totalRefundedPoint',
      'totalPoint', 'totalDeliveryPrice'].every(k => order[k] === 0)
    || order.sections?.length !== 1 || order.payments?.length !== 2) return null;
  const section = order.sections[0];
  const item = section?.sectionItems?.[0];
  if (section?.orderSectionStatus !== 'RETURN_COMPLETE' || section.returnInfo?.isExchange !== 'N'
    || section.sectionItems?.length !== 1 || item?.qty !== 1
    || !String(item.orderSectionItemNo || '').startsWith(no + '-')
    || !policy.productNos.includes(Number(item.productInfo?.prodNo))
    || !/^\[오프라인\].*ARCHIVE METHOD.*강사레슨/.test(item.productInfo?.prodName || '')) return null;
  const paid = order.payments.find(p => p?.isCancel === 'N');
  const refund = order.payments.find(p => p?.isCancel === 'Y');
  const amount = paid?.paidPrice;
  if (!exactInteger(amount) || amount <= 0 || order.totalRefundedPrice !== amount
    || paid.paymentStatus !== 'REFUND_COMPLETE' || refund?.paymentStatus !== 'REFUND_COMPLETE'
    || refund.paidPrice !== -amount || !String(paid.paymentNo || '').startsWith(no + '-')
    || refund.paymentNo !== paid.paymentNo || !paid.method || paid.method !== refund.method
    || !Number.isFinite(timestamp(paid.paymentCompleteTime))
    || !(timestamp(refund.paymentCompleteTime) >= timestamp(paid.paymentCompleteTime))) return null;
  const date = /^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\([월화수목금토일]\))?$/.exec(item.productInfo?.optionInfo?.['수강일'] || '');
  if (!date) return null;
  const lessonDate = [date[1], date[2].padStart(2, '0'), date[3].padStart(2, '0')].join('-');
  const day = new Date(lessonDate + 'T00:00:00Z');
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== lessonDate) return null;
  return { no, itemNo: item.orderSectionItemNo, amount, lessonDate };
}

export async function verifiedCompletedInstructorRefund(db, proof) {
  if (!proof) return false;
  const { no, itemNo, amount, lessonDate } = proof;
  const find = (tx, name, id) => tx.get(db.collection(name).doc(id)).then(s => s.data());
  return db.runTransaction(async tx => {
    const ledger = await find(tx, 'imwebInstructorLessonOrders', orderLedgerId(no));
    const id = ledger?.registrationId;
    if (ledger?.orderNo !== no || ledger.itemNo !== itemNo || !registrationPattern.test(id || '')
      || ledger.attendeeResolution || ledger.registrationIds || ledger.roundCorrection || ledger.jointRoundCorrection) return false;
    const reg = await find(tx, 'instructorLessonRegistrations', id);
    const c = reg?.cancellation;
    const x = reg?.externalOrder;
    if (reg?.registrationId !== id || reg.studioId !== policy.studioId || reg.lessonDate !== lessonDate
      || reg.status !== 'cancelled' || reg.source?.type !== 'imweb_paid_order'
      || reg.source.sourceId !== no || reg.source.itemNo !== itemNo || reg.source.siteCode !== policy.siteCode
      || x?.orderNo !== no || x.itemNo !== itemNo || x.paidAmount !== amount
      || c?.status !== 'completed' || c.nativeVerified !== true || !c.userTicketId
      || !Number.isFinite(timestamp(c.completedAt)) || !/^[a-zA-Z0-9_-]{1,120}$/.test(c.jobId || '')) return false;
    const j = await find(tx, 'studiomateInstructorLessonCancellations', c.jobId);
    return j?.jobId === c.jobId && j.registrationId === id && j.studioId === policy.studioId
      && j.lessonDate === lessonDate && j.status === 'completed' && j.nativeVerified === true
      && j.userTicketId === c.userTicketId && Number.isFinite(timestamp(j.completedAt))
      && j.verification?.nativeVerified === true && j.verification.userTicketId === c.userTicketId
      && Number.isInteger(j.verification.bookingCount) && j.verification.bookingCount >= 0
      && j.verification.cancelledBookingCount === j.verification.bookingCount;
  }, { readOnly: true });
}

export async function classifyCompletedInstructorRefunds(db, { issues, readOrder, maxReads = 12 }) {
  const actionableIssues = { ...issues };
  const completedRefunds = {};
  const candidates = Object.entries(issues).filter(([no, reason]) => noPattern.test(no) && reason === REFUND_REVIEW_REASON);
  for (const [no] of candidates.slice(0, maxReads)) {
    try {
      const proof = verifiedImwebInstructorRefund(await readOrder(no), no);
      if (!await verifiedCompletedInstructorRefund(db, proof)) continue;
      completedRefunds[no] = { status: 'refund_completed', amount: proof.amount };
      delete actionableIssues[no];
    } catch {
      // No exact readback means no suppression; the original review remains visible.
    }
  }
  return { actionableIssues, completedRefunds };
}
