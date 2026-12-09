import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { importInstructorOrder, resolvedPaymentMethodIssue } from '../lib/imweb-instructor-orders.mjs';
import { assessInstructorOrder, IMWEB_LESSON_POLICY, orderLedgerId, orderFingerprint, LEGACY_PAYMENT_METHOD_REVIEW, needsPaymentMethodReassessment } from '../lib/imweb-instructor-order-policy.mjs';

const NOW = new Date('2026-09-27T12:30:00.000Z');
const ORDER_NO = '209901010000001';
const LESSON_DATE = '2026-10-10';
const TICKET = '강사레슨 (2T)';
const STUDIO = IMWEB_LESSON_POLICY.studioId;
const clone = value => structuredClone(value);

beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: NOW }));

function fixture(change = () => {}) {
  const order = {
    orderNo: ORDER_NO, ordererName: 'Synthetic Learner', ordererCall: '01000000001',
    isGift: 'N', currency: 'KRW', saleChannel: 'IMWEB', orderType: 'SHOPPING', orderStatus: 'OPEN',
    totalPaymentPrice: 70000, totalDeliveryPrice: 0, totalPoint: 0,
    totalRefundPendingPrice: 0, totalRefundedPrice: 0, totalRefundPendingPoint: 0, totalRefundedPoint: 0,
    payments: [{ paymentStatus: 'PAYMENT_COMPLETE', isCancel: 'N', method: 'CARD', paidPrice: 70000,
      paymentCompleteTime: '2026-09-27T12:25:00.000Z' }],
    sections: [{ orderSectionStatus: 'SHIPPING_READY', returnInfo: { isRefund: 'N', isExchange: 'N' },
      sectionItems: [{ orderSectionItemNo: `${ORDER_NO}-1`, qty: 1,
        productInfo: { prodNo: 1, prodName: '[오프라인] ARCHIVE METHOD 강사레슨',
          optionInfo: { 수강일: '2026년 10월 10일(토)' } } }] }],
  };
  change(order);
  return order;
}

function paths(order = fixture()) {
  const input = assessInstructorOrder(order, { now: NOW });
  return {
    registration: `instructorLessonRegistrations/${input.registrationId}`,
    job: `studiomateInstructorLessonJobs/${input.registrationId}`,
    ledger: `imwebInstructorLessonOrders/${orderLedgerId(order.orderNo)}`,
  };
}

function cancelled(order) {
  const result = clone(order);
  result.orderStatus = 'CANCEL';
  result.totalRefundedPrice = 70000;
  result.payments[0].isCancel = 'Y';
  return result;
}

function field(data, key) {
  return key.split('.').reduce((value, part) => value?.[part], data);
}

function patch(data, values) {
  const result = clone(data);
  for (const [key, value] of Object.entries(values)) {
    const parts = key.split('.');
    const last = parts.pop();
    let parent = result;
    for (const part of parts) parent = parent[part] ??= {};
    parent[last] = clone(value);
  }
  return result;
}

// Only committed writes escape an attempt; retries replay the callback from the original snapshot.
function mockDb(seed = {}, { retryOnce = false, failWriteAt = 0 } = {}) {
  let data = new Map(Object.entries(clone(seed)));
  const commits = [];
  let attempts = 0;
  const snapshot = (key, source) => ({ id: key.split('/').at(-1), exists: source.has(key), data: () => clone(source.get(key)) });
  const collection = (name, filters = [], bound = Number.MAX_SAFE_INTEGER) => ({
    name, filters, bound,
    where: (key, operator, value) => {
      assert.ok(['==', 'array-contains'].includes(operator), `Unsupported operator: ${operator}`);
      return collection(name, [...filters, { key, operator, value }], bound);
    },
    limit: value => collection(name, filters, value),
    doc: id => ({ key: `${name}/${id}`, get: async () => snapshot(`${name}/${id}`, data) }),
  });
  const db = {
    collection,
    async runTransaction(callback) {
      for (let attempt = 0; attempt < (retryOnce ? 2 : 1); attempt++) {
        attempts++;
        const staged = clone(data);
        const writes = [];
        function write(kind, ref, value, options) {
          if (kind === 'create') assert.equal(staged.has(ref.key), false, `Already exists: ${ref.key}`);
          if (kind === 'update') assert.equal(staged.has(ref.key), true, `Missing document: ${ref.key}`);
          writes.push({ kind, key: ref.key });
          if (writes.length === failWriteAt) throw new Error('injected transaction write failure');
          staged.set(ref.key, kind === 'update' || options?.merge
            ? patch(staged.get(ref.key) || {}, value) : clone(value));
        }
        const result = await callback({
          async get(ref) {
            assert.equal(writes.length, 0, 'Transaction read after write');
            if (ref.key) return snapshot(ref.key, data);
            const docs = [...data].filter(([key, value]) => key.startsWith(`${ref.name}/`)
              && key.split('/').length === 2 && ref.filters.every(filter => filter.operator === '=='
                ? field(value, filter.key) === filter.value
                : Array.isArray(field(value, filter.key)) && field(value, filter.key).includes(filter.value)))
              .slice(0, ref.bound).map(([key]) => snapshot(key, data));
            return { docs, size: docs.length, empty: docs.length === 0 };
          },
          create: (ref, value) => write('create', ref, value),
          update: (ref, value) => write('update', ref, value),
          set: (ref, value, options) => write('set', ref, value, options),
        });
        if (retryOnce && attempt === 0) continue;
        data = staged;
        commits.push(writes);
        return result;
      }
    },
  };
  return {
    db, commits, get attempts() { return attempts; },
    get: key => clone(data.get(key)),
    all: () => clone(Object.fromEntries(data)),
    seed: (key, value) => data.set(key, clone(value)),
    ingest: order => importInstructorOrder(db, order, { apply: true, now: NOW }),
  };
}

function booking(memberPhone, extra = {}) {
  return { studioId: STUDIO, lectureDate: LESSON_DATE, memberPhone, ticketName: TICKET, status: 'reserved', ...extra };
}

test("corrected exchange never recreates a job and stops on new source facts", async () => {
  const original = fixture();
  const moved = fixture(o => {
    o.sections[0].orderSectionStatus = 'EXCHANGE_SHIPPING_COMPLETE';
    o.sections[0].sectionItems[0].productInfo.optionInfo.수강일 = '2026년 11월 1일(일)';
  });
  const prior = assessInstructorOrder(original, { now: NOW }), destination = paths(moved), keys = paths(original);
  const record = { policy: 'imweb_instructor_round_correction_v1', status: 'verified',
    studioId: STUDIO, registrationId: prior.registrationId, orderNo: ORDER_NO, itemNo: prior.itemNo,
    fromLessonDate: LESSON_DATE, toLessonDate: '2026-11-01', sourceFingerprint: orderFingerprint(moved),
    memberId: '4321', ticketId: '5678', verifiedAt: NOW.toISOString() };
  const source = { registrationId: prior.registrationId, studioId: STUDIO, lessonDate: LESSON_DATE,
    status: 'action_required', externalOrderReviewRequired: true, memberPhone: prior.memberPhone,
    source: { type: 'imweb_paid_order', sourceId: ORDER_NO, itemNo: prior.itemNo },
    externalOrder: prior, evidence: { studiomateMemberId: record.memberId, ticketId: record.ticketId },
    steps: { member: { status: 'verified' }, ticket: { status: 'verified' }, confirmation: { status: 'verified' } },
    roundCorrection: record };
  const ledger = { orderNo: ORDER_NO, registrationId: prior.registrationId, itemNo: prior.itemNo,
    status: 'review_required', paymentAmount: 70000, fingerprint: record.sourceFingerprint, roundCorrection: record };
  const seed = { [keys.registration]: source, [keys.job]: { status: 'done' }, [keys.ledger]: ledger };
  const store = mockDb(seed);
  const stable = await store.ingest(moved);
  assert.equal(stable.roundCorrectionVerified, true);
  assert.equal(resolvedPaymentMethodIssue(stable), true);
  assert.deepEqual(store.all(), seed);
  const later = new Date(NOW.getTime() + 11 * 60_000);
  assert.equal((await importInstructorOrder(store.db, moved, { apply: true, now: later })).roundCorrectionVerified, true);
  assert.equal(store.get(keys.registration).roundCorrection.verifiedAt, record.verifiedAt);
  assert.equal(store.get(keys.registration).roundCorrection.sourceObservedAt, later.toISOString());
  assert.deepEqual(store.get(keys.registration).roundCorrection, store.get(keys.ledger).roundCorrection);
  assert.deepEqual(store.get(keys.job), { status: 'done' });
  const changed = cancelled(moved);
  assert.equal((await store.ingest(changed)).status, 'review_required');
  assert.equal(store.get(keys.registration).roundCorrection.status, 'source_changed');
  assert.equal(store.get(keys.ledger).roundCorrection.status, 'source_changed');
  assert.equal((await store.ingest(moved)).status, 'review_required');
  assert.equal(store.get(destination.registration), undefined);
  assert.equal(store.get(destination.job), undefined);
  assert.deepEqual(store.get(keys.job), { status: 'done' });
  const conflicted = mockDb({ ...seed, [destination.job]: { status: 'pending' } });
  assert.equal((await conflicted.ingest(moved)).status, 'review_required');
  assert.equal(conflicted.get(keys.registration).roundCorrection.status, 'source_changed');
  const duplicate = clone(moved);
  duplicate.orderNo = '209901010000002';
  duplicate.sections[0].orderSectionStatus = 'SHIPPING_READY';
  duplicate.sections[0].sectionItems[0].orderSectionItemNo = duplicate.orderNo + '-1';
  const newOrder = mockDb(seed);
  assert.equal((await newOrder.ingest(duplicate)).status, 'duplicate');
  assert.equal(newOrder.get(destination.registration), undefined);
  assert.equal(newOrder.get(destination.job), undefined);
});

function lecture(capacity, extra = {}) {
  return { studioId: STUDIO, date: LESSON_DATE, title: '강사레슨', startTime: '13:00', capacity, ...extra };
}

function assertHeld(store, keys) {
  const registration = store.get(keys.registration);
  assert.equal(registration.status, 'action_required');
  assert.equal(registration.operatorChecks.paymentConfirmed, false);
  assert.equal(registration.externalOrderReviewRequired, true);
  assert.equal(store.get(keys.job).status, 'review_required');
  assert.equal(store.get(keys.ledger).status, 'review_required');
}

test('admission atomically creates one ledger, registration and ticket job, with bookings manual', async () => {
  const store = mockDb();
  const order = fixture();
  const keys = paths(order);
  assert.equal((await store.ingest(order)).status, 'queued');
  assert.deepEqual(Object.keys(store.all()).sort(), Object.values(keys).sort());
  assert.equal(store.commits.length, 1);
  assert.equal(store.commits[0].length, 3);
  assert.equal(store.get(keys.registration).source.sourceId, ORDER_NO);
  assert.equal(store.get(keys.registration).steps.bookings.status, 'not_required');
  assert.equal(store.get(keys.registration).operatorChecks.paymentConfirmed, true);
  assert.equal(store.get(keys.registration).operatorChecks.seatConfirmed, true);
  assert.equal(store.get(keys.job).externalOrder.orderNo, ORDER_NO);
  assert.equal(store.get(keys.job).ticketPrice, 70000);
});

test('a prepaid 2027 lesson queues an 80000 won ticket without creating a duplicate', async () => {
  const order = fixture(o => {
    o.sections[0].sectionItems[0].productInfo.optionInfo.수강일 = '2027년 1월 9일(토)';
    o.totalPaymentPrice = o.payments[0].paidPrice = 80000;
  });
  const store = mockDb();
  const keys = paths(order);
  assert.equal((await store.ingest(order)).status, 'queued');
  assert.equal(store.get(keys.registration).ticketPrice, 80000);
  assert.equal(store.get(keys.job).ticketPrice, 80000);
  assert.equal(store.get(keys.ledger).paymentAmount, 80000);
  await store.ingest(order);
  assert.deepEqual(Object.keys(store.all()).sort(), Object.values(keys).sort());
  assert.equal(store.commits.flat().length, 3);
});

function legacyMethodHold(order) {
  const input = assessInstructorOrder(order, { now: NOW });
  const keys = paths(order);
  return {
    [keys.registration]: { registrationId: input.registrationId, studioId: STUDIO,
      lessonDate: input.lessonDate, memberPhone: input.memberPhone, status: 'action_required',
      source: { type: 'imweb_order_review', sourceId: input.orderNo }, lastError: LEGACY_PAYMENT_METHOD_REVIEW },
    [keys.ledger]: { registrationId: input.registrationId, fingerprint: orderFingerprint(order),
      status: 'review_required', reason: LEGACY_PAYMENT_METHOD_REVIEW },
  };
}

test('unchanged TossPay method-only hold promotes once with original method and card ticket job', async () => {
  const order = fixture(o => { o.payments[0].method = 'TOSSPAY'; });
  const keys = paths(order);
  const store = mockDb(legacyMethodHold(order), { retryOnce: true });
  assert.equal((await store.ingest(order)).status, 'queued');
  assert.equal(store.get(keys.registration).lastError, null);
  assert.equal(store.get(keys.registration).externalOrder.sourcePaymentMethod, 'TOSSPAY');
  assert.equal(store.get(keys.job).externalOrder.sourcePaymentMethod, 'TOSSPAY');
  assert.equal(store.get(keys.job).paymentMethod, 'card');
  assert.equal(store.get(keys.registration).steps.bookings.status, 'not_required');
  const before = store.all();
  assert.equal((await store.ingest(order)).status, 'unchanged');
  assert.deepEqual(store.all(), before);
});

test('method-only reassessment still checks current capacity', async () => {
  const order = fixture(o => { o.payments[0].method = 'TOSSPAY'; });
  const store = mockDb({ ...legacyMethodHold(order),
    'lectures/full': lecture(1), 'bookings/other': booking('01000000002') });
  const result = await store.ingest(order);
  assert.equal(result.status, 'review_required');
  assert.match(result.reason, /정원/);
  assert.equal(store.get(paths(order).job), undefined);
});

for (const guard of ['existing-job', 'other-reason', 'foreign-owner', 'completed', 'effect-started', 'canceled', 'new-hold', 'failed-step', 'ticket-evidence']) {
  test(`method reassessment does not bypass ${guard}`, async () => {
    const order = fixture(o => { o.payments[0].method = 'TOSSPAY'; });
    const keys = paths(order);
    const seed = legacyMethodHold(order);
    if (guard === 'existing-job') seed[keys.job] = { status: 'done', ticketId: 'existing' };
    if (guard === 'other-reason') seed[keys.ledger].reason = '정원 초과';
    if (guard === 'foreign-owner') seed[keys.registration].source.sourceId = 'another-order';
    if (guard === 'completed') seed[keys.registration].status = 'completed';
    if (guard === 'effect-started') seed[keys.registration].externalEffectStarted = true;
    if (guard === 'new-hold') seed[keys.registration].lastError = '운영자 추가 확인필요';
    if (guard === 'failed-step') seed[keys.registration].steps = { ticket: { status: 'failed' } };
    if (guard === 'ticket-evidence') seed[keys.registration].evidence = { ticketId: 'existing' };
    if (guard === 'canceled') {
      order.payments[0].isCancel = 'Y';
      seed[keys.ledger].fingerprint = orderFingerprint(order);
    }
    const store = mockDb(seed);
    assert.equal((await store.ingest(order)).status, 'unchanged');
    assert.deepEqual(store.all(), seed);
  });
}

for (const guard of ['completed', 'effect-started', 'new-hold', 'failed-step', 'ticket-evidence']) {
  test(`changed source fingerprint cannot promote ${guard} review`, async () => {
    const order = fixture(o => { o.payments[0].method = 'TOSSPAY'; });
    const keys = paths(order);
    const seed = legacyMethodHold(order);
    if (guard === 'completed') seed[keys.registration].status = 'completed';
    if (guard === 'effect-started') seed[keys.registration].externalEffectStarted = true;
    if (guard === 'new-hold') seed[keys.registration].lastError = '운영자 추가 확인필요';
    if (guard === 'failed-step') seed[keys.registration].steps = { ticket: { status: 'failed' } };
    if (guard === 'ticket-evidence') seed[keys.registration].evidence = { ticketId: 'existing' };
    const store = mockDb(seed);
    order.orderStatus = 'CLOSED';
    assert.equal((await store.ingest(order)).status, 'review_required');
    assert.equal(store.get(keys.job), undefined);
    assert.equal(store.get(keys.registration).source.type, 'imweb_order_review');
    assert.deepEqual(store.get(keys.registration).evidence, seed[keys.registration].evidence);
  });
}

test('committed admission resolves stale local method warning without creating a duplicate job', async () => {
  const order = fixture(o => { o.payments[0].method = 'TOSSPAY'; });
  const store = mockDb(legacyMethodHold(order));
  await store.ingest(order);
  const before = store.all();
  const replay = await store.ingest(order);
  assert.equal(resolvedPaymentMethodIssue(replay), true);
  assert.deepEqual(store.all(), before);
  assert.equal(resolvedPaymentMethodIssue({ status: 'unchanged' }), false);
  assert.equal(resolvedPaymentMethodIssue({ status: 'review_required', paymentMethodReviewResolved: true }), false);
});

test('successive source changes preserve a newer operator hold and never promote it', async () => {
  const order = fixture(o => { o.payments[0].method = 'TOSSPAY'; });
  const keys = paths(order);
  const seed = legacyMethodHold(order);
  seed[keys.registration].lastError = '운영자 추가 확인필요';
  const store = mockDb(seed);
  for (const change of [
    () => { order.orderStatus = 'CLOSED'; },
    () => { order.sections[0].orderSectionStatus = 'SHIPPING_COMPLETE'; },
    () => { order.sections[0].orderSectionStatus = 'PURCHASE_CONFIRMATION'; },
  ]) {
    change();
    assert.equal((await store.ingest(order)).status, 'review_required');
    assert.equal(store.get(keys.job), undefined);
    assert.equal(store.get(keys.registration).lastError, '운영자 추가 확인필요');
    assert.equal(store.get(keys.registration).externalOrderReviewRequired, true);
  }
});

test('local fingerprint cache rechecks only obsolete payment-method holds', () => {
  assert.equal(needsPaymentMethodReassessment(LEGACY_PAYMENT_METHOD_REVIEW), true);
  for (const reason of [undefined, '', '정원 초과', '기존 접수와 홈페이지 주문 연결 확인필요']) {
    assert.equal(needsPaymentMethodReassessment(reason), false);
  }
});

test('transaction failure commits neither registration nor job nor ledger', async () => {
  const store = mockDb({}, { failWriteAt: 2 });
  await assert.rejects(store.ingest(fixture()), /injected transaction write failure/);
  assert.deepEqual(store.all(), {});
  assert.equal(store.commits.length, 0);
});

test('transaction callback replay commits only one registration and one job', async () => {
  const store = mockDb({}, { retryOnce: true });
  assert.equal((await store.ingest(fixture())).status, 'queued');
  assert.equal(store.attempts, 2);
  assert.equal(store.commits.length, 1);
  assert.equal(Object.keys(store.all()).length, 3);
});

test('same order replay does not reset a completed job or downstream evidence', async () => {
  const store = mockDb();
  const order = fixture();
  const keys = paths(order);
  await store.ingest(order);
  store.seed(keys.job, { ...store.get(keys.job), status: 'done', attempts: 2, ticketId: 'synthetic-ticket' });
  store.seed(keys.registration, { ...store.get(keys.registration), status: 'completed', evidence: { ticketId: 'synthetic-ticket' } });
  const before = store.all();
  assert.equal((await store.ingest(order)).status, 'unchanged');
  assert.deepEqual(store.all(), before);
  assert.deepEqual(store.commits.at(-1), []);
});

test('normal CLOSED and delivery-complete transition changes only ledger verification', async () => {
  const store = mockDb();
  const order = fixture();
  const keys = paths(order);
  await store.ingest(order);
  const registration = store.get(keys.registration);
  const job = store.get(keys.job);
  const previousFingerprint = store.get(keys.ledger).fingerprint;
  order.orderStatus = 'CLOSED';
  order.sections[0].orderSectionStatus = 'SHIPPING_COMPLETE';
  assert.equal((await store.ingest(order)).status, 'unchanged');
  assert.deepEqual(store.get(keys.registration), registration);
  assert.deepEqual(store.get(keys.job), job);
  assert.notEqual(store.get(keys.ledger).fingerprint, previousFingerprint);
  assert.deepEqual(store.commits.at(-1), [{ kind: 'set', key: keys.ledger }]);
});

for (const status of ['pending', 'retry']) {
  test(`own cancellation revokes payment confirmation and holds ${status} job`, async () => {
    const store = mockDb();
    const order = fixture();
    const keys = paths(order);
    await store.ingest(order);
    store.seed(keys.job, { ...store.get(keys.job), status, attempts: 1 });
    assert.equal((await store.ingest(cancelled(order))).status, 'review_required');
    assertHeld(store, keys);
    assert.equal(store.get(keys.job).attempts, 1);
    const before = store.all();
    assert.equal((await store.ingest(cancelled(order))).status, 'unchanged');
    assert.deepEqual(store.all(), before);
  });
}

for (const foreignType of ['archive_core_operator', 'imweb_paid_order']) {
  test(`duplicate cancellation cannot mutate a ${foreignType} registration or job`, async () => {
    const order = fixture();
    const keys = paths(order);
    const store = mockDb({
      [keys.registration]: { source: { type: foreignType, sourceId: 'foreign-owner' }, status: 'queued',
        operatorChecks: { paymentConfirmed: true, seatConfirmed: true } },
      [keys.job]: { status: 'pending', externalOrder: { orderNo: 'foreign-owner' } },
    });
    const registration = store.get(keys.registration);
    const job = store.get(keys.job);
    assert.equal((await store.ingest(order)).status, 'duplicate');
    assert.equal((await store.ingest(cancelled(order))).status, 'duplicate');
    assert.deepEqual(store.get(keys.registration), registration);
    assert.deepEqual(store.get(keys.job), job);
    assert.equal(store.get(keys.ledger).status, 'duplicate');
    assert.ok(store.commits.flat().every(write => write.key === keys.ledger));
  });
}

test('direct canceled duplicate without a prior ledger preserves the foreign registration', async () => {
  const order = fixture();
  const keys = paths(order);
  const store = mockDb({
    [keys.registration]: { source: { type: 'imweb_paid_order', sourceId: 'another-order' }, status: 'queued' },
    [keys.job]: { status: 'pending', externalOrder: { orderNo: 'another-order' } },
  });
  const registration = store.get(keys.registration);
  const job = store.get(keys.job);
  assert.equal((await store.ingest(cancelled(order))).status, 'duplicate');
  assert.deepEqual(store.get(keys.registration), registration);
  assert.deepEqual(store.get(keys.job), job);
});

test('tracked accepted order changing to a non-target product holds its owned registration and job', async () => {
  const store = mockDb();
  const order = fixture();
  const keys = paths(order);
  assert.equal((await store.ingest(order)).status, 'queued');
  order.sections[0].sectionItems[0].productInfo.prodNo = 999;
  assert.equal(assessInstructorOrder(order, { now: NOW }).status, 'ignored');

  const result = await importInstructorOrder(store.db, order, { apply: true, now: NOW, tracked: true });
  assert.equal(result.status, 'review_required');
  assertHeld(store, keys);
  assert.equal(store.get(keys.registration).source.sourceId, ORDER_NO);
  assert.deepEqual(Object.keys(store.all()).sort(), Object.values(keys).sort());
  assert.deepEqual(store.commits.at(-1), [
    { kind: 'update', key: keys.registration },
    { kind: 'update', key: keys.job },
    { kind: 'set', key: keys.ledger },
  ]);
});

test('untracked non-target order remains ignored without any transaction or writes', async () => {
  const store = mockDb();
  const order = fixture(value => { value.sections[0].sectionItems[0].productInfo.prodNo = 999; });
  const result = await importInstructorOrder(store.db, order, { apply: true, now: NOW, tracked: false });
  assert.equal(result.status, 'ignored');
  assert.equal(store.attempts, 0);
  assert.deepEqual(store.commits, []);
  assert.deepEqual(store.all(), {});
});

test('changed lesson date holds the original registration and never creates a second job', async () => {
  const store = mockDb();
  const order = fixture();
  const oldKeys = paths(order);
  await store.ingest(order);
  order.sections[0].sectionItems[0].productInfo.optionInfo['수강일'] = '2026년 10월 11일(일)';
  const newKeys = paths(order);
  assert.notEqual(newKeys.registration, oldKeys.registration);
  assert.equal((await store.ingest(order)).status, 'review_required');
  assertHeld(store, oldKeys);
  assert.equal(store.get(oldKeys.ledger).registrationId, oldKeys.registration.split('/')[1]);
  assert.equal(store.get(newKeys.registration), undefined);
  assert.equal(store.get(newKeys.job), undefined);
  const before = store.all();
  await store.ingest(order);
  assert.deepEqual(store.all(), before);
});

test('ten active booking-only members fill default capacity and do not enqueue work', async () => {
  const seed = Object.fromEntries(Array.from({ length: 10 }, (_, i) =>
    [`bookings/booking-${i}`, booking(`010000001${String(i).padStart(2, '0')}`)]));
  const store = mockDb(seed);
  const keys = paths();
  const result = await store.ingest(fixture());
  assert.equal(result.status, 'review_required');
  assert.match(result.reason, /10/);
  assert.equal(store.get(keys.job), undefined);
  assert.equal(store.get(keys.registration).operatorChecks.seatConfirmed, false);
  for (const [key, value] of Object.entries(seed)) assert.deepEqual(store.get(key), value);
});

test('lecture capacity below ten is enforced for lecture-linked bookings without ticket labels', async () => {
  const store = mockDb({
    'lectures/lesson': lecture(2),
    'bookings/a': booking('01000000002', { ticketName: '', lectureId: 'lesson' }),
    'bookings/b': booking('01000000003', { ticketName: '', lectureId: 'lesson' }),
  });
  const result = await store.ingest(fixture());
  assert.equal(result.status, 'review_required');
  assert.match(result.reason, /2/);
  assert.equal(store.get(paths().job), undefined);
});

test('capacity uses the union of registrations, ticket holders and bookings', async () => {
  const store = mockDb({
    'lectures/lesson': lecture(3),
    'instructorLessonRegistrations/other': { studioId: STUDIO, lessonDate: LESSON_DATE,
      memberPhone: '01000000002', status: 'queued', source: { type: 'archive_core_operator' } },
    'memberProfiles/holder': { studioId: STUDIO, phone: '01000000003', activeTicketNames: [TICKET],
      activeTickets: [{ name: TICKET, availableFrom: LESSON_DATE }] },
    'bookings/booking': booking('01000000004'),
  });
  assert.equal((await store.ingest(fixture())).status, 'review_required');
  assert.equal(store.get(paths().job), undefined);
});

test('the same normalized phone across sources consumes only one capacity place', async () => {
  const store = mockDb({
    'lectures/lesson': lecture(3),
    'instructorLessonRegistrations/other': { studioId: STUDIO, lessonDate: LESSON_DATE,
      memberPhone: '010-0000-0002', status: 'queued' },
    'memberProfiles/holder': { studioId: STUDIO, phone: '01000000002', activeTicketNames: [TICKET],
      activeTickets: [{ name: TICKET, availableFrom: LESSON_DATE }] },
    'bookings/same': booking('01000000002'),
    'bookings/other': booking('01000000003'),
  });
  assert.equal((await store.ingest(fixture())).status, 'queued');
  assert.equal(store.get(paths().job).status, 'pending');
});

test('canceled bookings, other studios and other dates do not consume a free seat', async () => {
  const store = mockDb({
    'lectures/lesson': lecture(1),
    'bookings/canceled': booking('01000000002', { status: 'cancelled' }),
    'bookings/other-studio': booking('01000000003', { studioId: 'other' }),
    'bookings/other-date': booking('01000000004', { lectureDate: '2026-10-11' }),
  });
  assert.equal((await store.ingest(fixture())).status, 'queued');
  assert.equal(store.get(paths().job).status, 'pending');
});
