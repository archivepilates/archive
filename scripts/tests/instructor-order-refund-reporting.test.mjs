import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyCompletedInstructorRefunds, REFUND_REVIEW_REASON } from '../lib/instructor-order-refund-reporting.mjs';
import { IMWEB_LESSON_POLICY as policy } from '../lib/imweb-instructor-order-policy.mjs';

const no = '209901010000001', itemNo = no + '-001', paymentNo = no + '-P1';
const id = 'ilr_' + 'a'.repeat(24), jobId = 'cancellation-1', lessonDate = '2027-01-10';
const at = '2026-12-17T15:00:00.000Z';
const issues = { [no]: REFUND_REVIEW_REASON, '209901010000002': '수강일 확인필요' };
function fixture() {
  const pay = { paymentNo, method: 'CARD', paymentStatus: 'REFUND_COMPLETE' };
  const order = {
    orderNo: Number(no), orderStatus: 'CLOSED', currency: 'KRW', saleChannel: 'IMWEB', orderType: 'SHOPPING', isGift: 'N',
    totalPaymentPrice: 0, totalRefundPendingPrice: 0, totalRefundPendingPoint: 0, totalRefundedPoint: 0,
    totalPoint: 0, totalDeliveryPrice: 0, totalRefundedPrice: 80000,
    payments: [{ ...pay, paidPrice: 80000, isCancel: 'N', paymentCompleteTime: '2026-12-13T14:37:02.000Z' },
      { ...pay, paidPrice: -80000, isCancel: 'Y', paymentCompleteTime: at }],
    sections: [{ orderSectionStatus: 'RETURN_COMPLETE', returnInfo: { isRefund: null, isExchange: 'N' },
      sectionItems: [{ orderSectionItemNo: itemNo, qty: 1, productInfo: { prodNo: 1,
        prodName: '[오프라인] 2027 ARCHIVE METHOD 강사레슨', optionInfo: { 수강일: '2027년 1월 10일(일)' } } }] }],
  };
  const ledger = { registrationId: id, orderNo: no, itemNo, paymentAmount: 0, status: 'review_required' };
  const registration = { registrationId: id, studioId: policy.studioId, lessonDate, status: 'cancelled',
    source: { type: 'imweb_paid_order', sourceId: no, itemNo, siteCode: policy.siteCode },
    externalOrder: { orderNo: no, itemNo, paidAmount: 80000 },
    cancellation: { status: 'completed', nativeVerified: true, jobId, userTicketId: 123, completedAt: at } };
  const job = { jobId, registrationId: id, studioId: policy.studioId, lessonDate, status: 'completed',
    nativeVerified: true, userTicketId: 123, completedAt: at,
    verification: { nativeVerified: true, userTicketId: 123, bookingCount: 1, cancelledBookingCount: 1 } };
  const docs = { ['imwebInstructorLessonOrders/imweb_' + no]: ledger, ['instructorLessonRegistrations/' + id]: registration,
    ['studiomateInstructorLessonCancellations/' + jobId]: job };
  const manualCorrections = Symbol('manual corrections');
  const db = { collection: name => ({
    doc: doc => name + '/' + doc,
    where(...filter) {
      assert.equal(name, 'imwebInstructorLessonOrders');
      assert.deepEqual(filter, ['roundCorrection.basis', '==', 'manual_native_date_with_original_paid_order_v1']);
      return { limit(n) { assert.equal(n, 101); return manualCorrections; } };
    },
  }), runTransaction: async (callback, options) => {
    assert.deepEqual(options, { readOnly: true });
    return callback({ get: async path => path === manualCorrections ? { docs: [] } : { data: () => docs[path] } });
  } };
  return { db, order, ledger, registration, job };
}
const run = (f, readOrder = async id => { assert.equal(id, no); return f.order; }) =>
  classifyCompletedInstructorRefunds(f.db, { issues, readOrder });

test('exact full refund and completed native cancellation suppress only that alert on repeat', async () => {
  const f = fixture();
  const before = structuredClone(issues);
  for (let i = 0; i < 2; i++) assert.deepEqual(await run(f), {
    actionableIssues: { '209901010000002': issues['209901010000002'] },
    completedRefunds: { [no]: { status: 'refund_completed', amount: 80000 } },
  });
  assert.deepEqual(issues, before);
});

for (const [name, mutate] of [
  ['open order', f => { f.order.orderStatus = 'OPEN'; }],
  ['partial refund', f => { f.order.totalRefundedPrice = 40000; f.order.payments[1].paidPrice = -40000; }],
  ['payment mismatch', f => { f.order.payments[1].paymentNo = no + '-P2'; }],
  ['pending refund', f => { f.order.totalRefundPendingPrice = 80000; }],
  ['no financial readback', f => { delete f.order.totalRefundPendingPoint; }],
  ['exchange', f => { f.order.sections[0].returnInfo.isExchange = 'Y'; }],
  ['non-terminal return', f => { f.order.sections[0].orderSectionStatus = 'RETURN_REQUEST'; }],
  ['mixed order', f => { f.order.sections.push(structuredClone(f.order.sections[0])); }],
  ['multi-seat refund', f => { f.order.sections[0].sectionItems[0].qty = 2; }],
  ['ongoing cancellation', f => { f.registration.cancellation.status = 'processing'; }],
  ['missing native readback', f => { f.job.nativeVerified = false; }],
  ['remaining booking', f => { f.job.verification.cancelledBookingCount = 0; }],
  ['different ticket', f => { f.job.verification.userTicketId = 456; }],
  ['different date', f => { f.registration.lessonDate = '2027-01-11'; }],
  ['different order', f => { f.registration.externalOrder.orderNo = '209901010000003'; }],
  ['joint allocation', f => { f.ledger.attendeeResolution = { status: 'approved' }; }],
]) test(name + ' remains actionable', async () => {
  const f = fixture(); mutate(f);
  assert.deepEqual(await run(f), { actionableIssues: issues, completedRefunds: {} });
});

test('failed exact order read remains actionable and does not mutate anything', async () => {
  assert.deepEqual(await run(fixture(), async () => { throw Error('upstream unavailable'); }),
    { actionableIssues: issues, completedRefunds: {} });
});

test('scheduled sync keeps audit state but sends no review mail for a fully reconciled stale alert', async () => {
  const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { orderFingerprint } = await import('../lib/imweb-instructor-order-policy.mjs');
  const { syncImwebInstructorOrders } = await import('../lib/imweb-instructor-orders.mjs');
  const stateDir = await mkdtemp(join(tmpdir(), 'instructor-refund-reporting-'));
  try {
    const { order, db, job } = fixture();
    order.wtime = new Date().toISOString();
    const originalIssues = { [no]: REFUND_REVIEW_REASON };
    const file = join(stateDir, 'state.json');
    await writeFile(file, JSON.stringify({ issues: originalIssues, fingerprints: { [no]: orderFingerprint(order) } }));
    const sent = [], operations = [];
    const read = ([domain, action, id]) => {
      if (domain === 'config') return { resolved_profile: { site_code: policy.siteCode, unit_code: policy.unitCode } };
      if (action === 'list') return { data: { list: [order], currentPage: 1, totalPage: 1, totalCount: 1 } };
      assert.equal(id, no);
      return { data: order };
    };
    const options = { apply: true, force: true, stateDir, read, attention: async (_, detail) => sent.push(detail),
      notify: async () => {}, recordStatus: async (_, status) => operations.push(status) };
    const result = await syncImwebInstructorOrders(db, options);
    assert.equal(result.ok, true);
    assert.equal(result.completedRefundCount, 1);
    assert.deepEqual(sent, []);
    assert.equal(operations[0].status, 'healthy');
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).issues, originalIssues);
    job.nativeVerified = false;
    const reopened = await syncImwebInstructorOrders(db, options);
    assert.equal(reopened.ok, false);
    assert.equal(reopened.completedRefundCount, 0);
    assert.deepEqual(reopened.actionableIssues, originalIssues);
    assert.equal(sent.length, 1);
    assert.equal(operations[1].status, 'warning');
  } finally { await rm(stateDir, { recursive: true, force: true }); }
});
