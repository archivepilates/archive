import {
  HISTORICAL_DISPLAY_PROOF_SOURCE, MAX_HISTORICAL_DISPLAY_PROOF_AGE_MS,
} from '../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/historicalReviewDisplay.ts';
import { IMWEB_LESSON_POLICY as policy } from './imweb-instructor-order-policy.mjs';

const digest = /^[a-f0-9]{64}$/;
const validBindings = rows => Array.isArray(rows) && rows.length <= 40
  && rows.every(row => typeof row === 'string' && digest.test(row)) && new Set(rows).size === rows.length;
export const historicalDisplayProofRef = db => db.doc(`instructorLessonReviewDisplayProofs/${policy.studioId}`);

export function historicalPaidOrderStillClear(order, ledger) {
  const sections = order?.sections, payments = order?.payments;
  const section = sections?.[0], item = section?.sectionItems?.[0], payment = payments?.[0];
  const resolution = ledger?.attendeeResolution;
  const amount = resolution?.totalPaidAmount;
  return !!order && /^\d{15}$/.test(ledger?.orderNo || '') && String(order.orderNo) === ledger.orderNo
    && order.orderStatus === 'CLOSED'
    && order.saleChannel === 'IMWEB' && order.orderType === 'SHOPPING' && order.currency === 'KRW' && order.isGift === 'N'
    && Array.isArray(sections) && sections.length === 1 && section.orderSectionStatus === 'PURCHASE_CONFIRMATION'
    && Array.isArray(section.sectionItems) && section.sectionItems.length === 1
    && Array.isArray(resolution?.attendees) && item?.orderSectionItemNo === ledger.itemNo && item.qty === resolution.attendees.length
    && policy.productNos.includes(Number(item.productInfo?.prodNo))
    && Number.isSafeInteger(amount) && amount > 0 && Number(order.totalPaymentPrice) === amount
    && ['totalRefundPendingPrice', 'totalRefundedPrice', 'totalRefundPendingPoint', 'totalRefundedPoint']
      .every(key => [0, '0'].includes(order[key]))
    && section.returnInfo?.isRefund !== 'Y' && section.returnInfo?.isExchange !== 'Y'
    && Array.isArray(payments) && payments.length === 1 && payment?.paymentStatus === 'PAYMENT_COMPLETE'
    && payment.isCancel === 'N' && Number(payment.paidPrice) === amount;
}

export async function publishHistoricalDisplayProof(db, { observed = [], attemptedAt }, now = Date.now) {
  const ref = historicalDisplayProofRef(db);
  return db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    const lastAttempt = Date.parse(current?.lastAttemptAt);
    // Only an independently verified completion enrollment may activate this projection.
    if (current?.version !== 1 || current.studioId !== policy.studioId
      || current.source !== HISTORICAL_DISPLAY_PROOF_SOURCE || !validBindings(current.completionBindings) || !current.completionBindings.length
      || !Number.isFinite(lastAttempt) || !Number.isFinite(attemptedAt) || attemptedAt < lastAttempt || attemptedAt > now()
      || !Array.isArray(observed) || observed.length > 40
      || !observed.every(item => typeof item?.binding === 'string' && digest.test(item.binding)
        && Number.isFinite(item.checkedAt) && item.checkedAt >= attemptedAt && item.checkedAt <= now())) return false;
    const fresh = observed.filter(row => current.completionBindings.includes(row.binding));
    const oldest = fresh.length ? Math.min(...fresh.map(row => row.checkedAt)) : attemptedAt;
    const expiry = oldest + MAX_HISTORICAL_DISPLAY_PROOF_AGE_MS;
    const bindings = fresh.length && now() < expiry ? [...new Set(fresh.map(row => row.binding))].sort() : [];
    tx.update(ref, {
      status: bindings.length ? 'verified' : 'unavailable', bindings,
      checkedAt: new Date(oldest).toISOString(),
      expiresAt: new Date(bindings.length ? expiry : oldest).toISOString(),
      lastAttemptAt: new Date(attemptedAt).toISOString(),
    });
    return true;
  });
}
