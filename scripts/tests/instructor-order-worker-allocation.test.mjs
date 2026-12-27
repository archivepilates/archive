import { signupCutover } from '../lib/archive-sign-cutover.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { beforeEach, test } from 'node:test';
import { assessInstructorOrder, createInstructorOrderAttendeeResolution, orderLedgerId, orderFingerprint } from '../lib/imweb-instructor-order-policy.mjs';
import { verifyInstructorPaidOrder } from '../lib/imweb-instructor-order-source.mjs';
import { assertExistingInstructorTicketBinding, isStudioMateInstructorTicketIssueResponse } from '../lib/instructor-ticket-issue-evidence.mjs';
import { assertOrderContactBinding, buildOrderContactBinding } from '../lib/instructor-signup-order-identity.mjs';
import { memberDispatchWindow, assertMemberDispatchAllowed, isMemberDispatchDeferred, MemberDispatchDeferredError } from '../lib/member-dispatch-window.mjs';
import { assertNewMemberForm, assertStudioMateRegistrationAvailable, getNewMemberGradeInput, getNewMemberPhoneInput } from '../lib/studiomate-registration-flow.mjs';
import { INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID, INSTRUCTOR_LESSON_TICKET_NAME,
  INSTRUCTOR_LESSON_TICKET_PRICE, normalizeInstructorLessonName, normalizeInstructorLessonPhone,
  staleExternalActionStatus, deriveInstructorLessonRegistrationState, isInstructorLessonWaitlist,
  isInstructorMemberGrade } from '../lib/instructor-lesson-registration-contract.mjs';

const require = createRequire(new URL('../../firebase/kangsain-functions/functions/package.json', import.meta.url));
const ts = require('typescript');
const NOW = new Date('2026-10-26T01:00:00.000Z');
const NIGHT = Date.parse('2026-10-26T14:00:00.000Z');
const NEXT = '2026-10-27T00:00:00.000Z';
const ORDER = '209901010000001', DOC = 'a'.repeat(32);
const WORKER = 'process-instructor-lesson-registration-jobs.mjs';
const EFORM = 'process-eformsign-instructor-member-jobs.mjs';
const unexpected = () => assert.fail('Unmocked external operation forbidden');
beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: NOW }));

function parsed(file) {
  return ts.createSourceFile(file, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
}
function declaration(tree, name) {
  const node = tree.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.ok(node, `Missing ${name}`);
  return node;
}
function evaluate(tree, names, globals) {
  return vm.runInNewContext(`${names.map(n => declaration(tree, n).getText(tree)).join('\n')}\n({${names.join(',')}})`, { Date, ...globals });
}
function findNode(node, predicate) {
  if (predicate(node)) return node;
  let found;
  ts.forEachChild(node, child => { found ||= findNode(child, predicate); });
  return found;
}

// Workers are never imported or run. Only selected declarations execute against this store.
function memoryDb(initial = {}) {
  const rows = new Map(Object.entries(structuredClone(initial))), writes = [];
  const deleted = Symbol('delete');
  const snap = path => ({ exists: rows.has(path), data: () => structuredClone(rows.get(path)) });
  const db = {
    rows, writes,
    fieldValue: { delete: () => deleted, serverTimestamp: () => 'synthetic-stamp' },
    doc: path => ({ path, id: path.split('/').at(-1), get: async () => snap(path) }),
    collection: name => ({ doc: id => db.doc(`${name}/${id}`) }),
    async runTransaction(callback) {
      const pending = [];
      const result = await callback({ get: async ref => snap(ref.path),
        set: (ref, patch) => pending.push([ref.path, patch]), update: (ref, patch) => pending.push([ref.path, patch]) });
      for (const [path, patch] of pending) {
        const row = rows.get(path) || {};
        for (const [key, value] of Object.entries(patch)) {
          const parts = key.split('.'), last = parts.pop();
          let target = row;
          for (const part of parts) target = target[part] ??= {};
          if (value === deleted) delete target[last]; else target[last] = structuredClone(value);
        }
        rows.set(path, row); writes.push([path, patch]);
      }
      return result;
    },
  };
  return db;
}

function fixture({ quantity = 2 } = {}) {
  const order = {
    orderNo: ORDER, ordererName: 'Synthetic Buyer', ordererCall: '01000000001', isGift: 'N',
    currency: 'KRW', saleChannel: 'IMWEB', orderType: 'SHOPPING', orderStatus: 'OPEN',
    totalPaymentPrice: quantity * 70000, totalDeliveryPrice: 0, totalPoint: 0, totalRefundPendingPrice: 0,
    totalRefundedPrice: 0, totalRefundPendingPoint: 0, totalRefundedPoint: 0,
    payments: [{ paymentStatus: 'PAYMENT_COMPLETE', isCancel: 'N', method: 'CARD', paidPrice: quantity * 70000,
      paymentCompleteTime: '2026-10-25T01:00:00Z' }],
    sections: [{ orderSectionStatus: 'SHIPPING_READY', returnInfo: { isRefund: 'N', isExchange: 'N' },
      sectionItems: [{ orderSectionItemNo: `${ORDER}-1`, qty: quantity, productInfo: { prodNo: 1,
        prodName: '[오프라인] ARCHIVE METHOD 강사레슨', optionInfo: { 수강일: '2026년 11월 28일(토)' } } }] }],
  };
  const base = assessInstructorOrder(order, { now: NOW });
  const resolution = quantity === 2 ? createInstructorOrderAttendeeResolution(order, [
    { memberName: order.ordererName, memberPhone: order.ordererCall },
    { memberName: 'Synthetic Attendee', memberPhone: '01000000002' },
  ], { actor: 'synthetic-operator', basis: 'synthetic explicit approval', now: NOW }) : undefined;
  const attendees = resolution?.attendees || [base];
  const registrations = attendees.map(a => ({
    registrationId: a.registrationId, studioId: '5330', memberName: a.memberName, memberPhone: a.memberPhone,
    lessonDate: base.lessonDate, studiomateMemberId: '123456', mode: 'new_member', ticketPrice: 70000,
    status: 'processing', source: { type: 'imweb_paid_order', sourceId: ORDER, itemNo: base.itemNo },
    operatorChecks: { paymentConfirmed: true, seatConfirmed: true }, evidence: { eformsignDocumentId: DOC },
    externalOrder: { ...base, ...a, status: 'ready', ...(resolution ? {
      attendeeResolutionKey: resolution.resolutionKey, totalPaidAmount: resolution.totalPaidAmount,
    } : {}) }, steps: { member: { status: 'verified' }, ticket: { status: 'pending' } },
  }));
  const registration = registrations.find(r => r.memberPhone !== order.ordererCall) || registrations[0];
  const job = { ...registration, documentId: DOC, sentAt: '2026-10-25T01:00:00Z',
    status: 'pending', currentStep: 'ticket', attempts: 2, maxAttempts: 5, ticketId: '456', externalEffectStarted: false };
  const registrationPath = `instructorLessonRegistrations/${job.registrationId}`;
  const jobPath = `studiomateInstructorLessonJobs/${job.registrationId}`;
  const db = memoryDb({ ...Object.fromEntries(registrations.map(r => [`instructorLessonRegistrations/${r.registrationId}`, r])),
    [`imwebInstructorLessonOrders/${orderLedgerId(ORDER)}`]: {
      orderNo: ORDER, itemNo: base.itemNo, registrationId: base.registrationId,
      ...(resolution ? { registrationIds: attendees.map(a => a.registrationId), attendeeResolution: resolution } : {}),
      fingerprint: orderFingerprint(order), paymentAmount: order.totalPaymentPrice,
      status: 'queued', reason: 'synthetic verified paid order', lastVerifiedAt: NOW, updatedAt: NOW,
    },
    [jobPath]: job });
  let reads = 0;
  const verify = async (store, value) => verifyInstructorPaidOrder(store, value, { now: NOW,
    read: async orderNo => { assert.equal(orderNo, ORDER); reads++; return order; } });
  const member = { status: 'verified', member: { memberId: '123456', name: job.memberName, phone: job.memberPhone } };
  const document = { documentId: DOC, selectedDocumentId: DOC, templateId: INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID,
    status: 'completed', recipients: [{ name: job.memberName, phone: job.memberPhone }], observedAt: NOW.toISOString() };
  return { order, attendeeResolution: resolution, registrations, registration, job, jobPath, registrationPath,
    db, verify, reads: () => reads, member, document, submittedPhone: '01000000003', now: NOW };
}

function followupAttention(f, target, step = 'confirmation', status = 'review_required') {
  const id = target === 'own' ? f.job.registrationId
    : f.registrations.find(r => r.registrationId !== f.job.registrationId).registrationId;
  const row = f.db.rows.get(`instructorLessonRegistrations/${id}`);
  row.status = 'action_required';
  row.steps.member = { status: 'verified' }; row.steps.ticket = { status: 'verified' };
  row.steps[step] = { status, detail: 'Synthetic follow-up attention only' };
  return row;
}

for (const target of ['own', 'sibling']) {
  for (const step of ['eformsign', 'memo', 'confirmation']) for (const status of ['failed', 'review_required']) {
    test(`shared JS verifier permits ${target} ${step} ${status} only after member and ticket verification`, async () => {
      const f = fixture(); followupAttention(f, target, step, status);
      const before = structuredClone([...f.db.rows]);
      const result = await f.verify(f.db, f.job);
      assert.equal(result.assessment.status, 'ready'); assert.equal(result.assessment.paidAmount, 70000);
      assert.equal(result.attendeeResolution.resolutionKey, f.attendeeResolution.resolutionKey);
      assert.deepEqual([...f.db.rows], before); assert.equal(f.db.writes.length, 0);
      assert.equal(f.reads(), 1);
    });
  }
  for (const [name, change] of [
    ['unexplained action_required', r => { r.steps.confirmation = { status: 'pending' }; }],
    ['unknown follow-up status', r => { r.steps.confirmation = { status: 'unknown' }; }],
    ['unrelated bookings failure', r => { r.steps.confirmation = { status: 'pending' }; r.steps.bookings = { status: 'failed' }; }],
    ...['review_required', 'failed', 'rejected', 'cancelled', 'canceled'].map(status =>
      [`registration ${status}`, r => { r.status = status; }]),
    ...['member', 'ticket'].flatMap(step => ['failed', 'review_required', 'pending', 'missing'].map(status =>
      [`${step} ${status}`, r => { if (status === 'missing') delete r.steps[step]; else r.steps[step] = { status }; }])),
    ['external source hold', r => { r.externalOrderReviewRequired = true; }],
    ['cancellation request', r => { r.cancellation = { jobId: 'synthetic-cancel' }; }],
    ['payment approval missing', r => { delete r.operatorChecks.paymentConfirmed; }],
    ['seat approval revoked', r => { r.operatorChecks.seatConfirmed = false; }],
    ['member identity changed', r => { r.memberPhone = '01000000009'; }],
    ['external identity changed', r => { r.externalOrder.registrationId = 'ilr_wrong'; }],
    ['source identity changed', r => { r.source.sourceId = '209901010000002'; }],
    ['price changed', r => { r.ticketPrice = 140000; }],
  ]) test(`shared JS follow-up exception fails closed for ${target} ${name}`, async () => {
    const f = fixture(), row = followupAttention(f, target); change(row);
    const before = structuredClone([...f.db.rows]);
    await assert.rejects(f.verify(f.db, f.job));
    assert.deepEqual([...f.db.rows], before); assert.equal(f.db.writes.length, 0);
  });
}

for (const issue of ['ledger hold', 'manifest approval revoked', 'refund', 'source purchaser changed']) {
  test(`shared JS follow-up exception preserves canonical ${issue} guard`, async () => {
    const f = fixture(); followupAttention(f, 'own'); followupAttention(f, 'sibling', 'memo', 'failed');
    const ledger = f.db.rows.get(`imwebInstructorLessonOrders/${orderLedgerId(ORDER)}`);
    if (issue === 'ledger hold') ledger.status = 'review_required';
    if (issue === 'manifest approval revoked') ledger.attendeeResolution.status = 'blocked';
    if (issue === 'refund') f.order.totalRefundedPrice = 70000;
    if (issue === 'source purchaser changed') f.order.ordererName = 'Changed Buyer';
    const before = structuredClone([...f.db.rows]);
    await assert.rejects(f.verify(f.db, f.job));
    assert.deepEqual([...f.db.rows], before); assert.equal(f.db.writes.length, 0);
  });
}

test('single-order binding remains compatible; allocated binding uses actual attendee without rewriting purchaser', async () => {
  for (const quantity of [1, 2]) {
    const f = fixture({ quantity }), before = structuredClone(f.order);
    const verified = await f.verify(f.db, f.job);
    assert.equal(verified.assessment.paidAmount, 70000);
    const binding = buildOrderContactBinding({ ...f, ...verified });
    assert.equal(binding.canonicalPhone, f.job.memberPhone);
    assert.equal(binding.memberName, f.job.memberName);
    assert.equal(binding.attendeeResolutionKey, f.attendeeResolution?.resolutionKey);
    assert.equal(assertOrderContactBinding(binding, f.job, f.submittedPhone, f.registration), f.job.memberPhone);
    if (quantity === 2) assert.notEqual(binding.canonicalPhone, f.order.ordererCall);
    assert.deepEqual(f.order, before);
  }
});

for (const marker of ['orderAllocation', 'operatorOrderAllocation', 'quantity', 'totalPaidAmount', 'ledger manifest', 'ledger registrationIds']) {
  test(`missing allocation key cannot fall back to a changed single-order source: ${marker}`, async () => {
    const f = fixture(), effects = [];
    f.order.sections[0].sectionItems[0].qty = 1;
    f.order.totalPaymentPrice = 70000;
    f.order.payments[0].paidPrice = 70000;
    const single = assessInstructorOrder(f.order, { now: NOW });
    assert.equal(single.status, 'ready', 'The raw source alone must permit the unsafe single-order fallback');
    const buyer = f.registrations.find(r => r.memberPhone === f.order.ordererCall);
    const job = { ...f.job, ...buyer, externalOrder: { ...single }, nativeDispatch: { attempted: false } };
    const ledger = f.db.rows.get(`imwebInstructorLessonOrders/${orderLedgerId(ORDER)}`);
    const manifest = ledger.attendeeResolution, ids = ledger.registrationIds;
    delete ledger.attendeeResolution;
    delete ledger.registrationIds;
    Object.assign(ledger, { fingerprint: orderFingerprint(f.order), paymentAmount: 70000 });
    if (marker === 'orderAllocation' || marker === 'operatorOrderAllocation') job[marker] = { resolutionKey: manifest.resolutionKey };
    if (marker === 'quantity') job.externalOrder.quantity = 2;
    if (marker === 'totalPaidAmount') job.externalOrder.totalPaidAmount = 140000;
    if (marker === 'ledger manifest') ledger.attendeeResolution = manifest;
    if (marker === 'ledger registrationIds') ledger.registrationIds = ids;
    assert.equal(job.externalOrder.attendeeResolutionKey, undefined);
    f.db.rows.set(`instructorLessonRegistrations/${job.registrationId}`, job);
    let ready = false;
    await assert.rejects(f.verify(f.db, job).then(result => {
      ready = result?.assessment.status === 'ready';
      return result;
    }), /승인키 누락/);
    assert.equal(ready, false);
    assert.equal(f.reads(), marker.startsWith('ledger ') ? 1 : 0);

    const button = { click: async () => effects.push('native-click') };
    for (const name of ['createInstructorMember', 'issueInstructorLessonTicket']) {
      const run = vm.runInNewContext(`(async()=>{${nativeBoundary(parsed(WORKER), name)}})`, {
        db: f.db, job, ref: {}, verifyInstructorPaidOrder: f.verify,
        assertMemberDispatchAllowed: () => assertMemberDispatchAllowed(NOW),
        startExternalEffect: async () => effects.push('native-effect-prepared'),
        ...nativeBoundaryContext(job, button),
      });
      await assert.rejects(run(), /승인키 누락/);
      assert.equal(job.nativeDispatch.attempted, false);
    }
    const sendGuard = finalEformGuard({ db: f.db, candidate: { ref: { id: job.registrationId } }, claimed: job,
      verifyInstructorPaidOrder: f.verify, normalizeInstructorLessonPhone, normalizeInstructorLessonName,
      INSTRUCTOR_LESSON_TICKET_PRICE, positiveMoney: Number, assertMemberDispatchAllowed: () => assertMemberDispatchAllowed(NOW),
      markSending: async () => effects.push('eform-send-prepared'), finalSendClicked: false });
    await assert.rejects(sendGuard(), /승인키 누락/);
    assert.deepEqual(effects, []);
    assert.equal(f.db.writes.length, 0);
  });
}

for (const issue of ['missing manifest', 'changed source', 'purchaser recipient', 'missing binding key', 'changed registration key']) {
  test(`allocated contact binding fails closed: ${issue}`, () => {
    const f = fixture();
    if (issue === 'missing manifest') { delete f.attendeeResolution; assert.throws(() => buildOrderContactBinding(f)); }
    if (issue === 'changed source') { f.order.totalRefundedPrice = 1; assert.throws(() => buildOrderContactBinding(f)); }
    if (issue === 'purchaser recipient') {
      f.document.recipients[0] = { name: f.order.ordererName, phone: f.order.ordererCall };
      assert.throws(() => buildOrderContactBinding(f));
    }
    if (issue === 'missing binding key' || issue === 'changed registration key') {
      const binding = buildOrderContactBinding(f);
      if (issue === 'missing binding key') delete binding.attendeeResolutionKey;
      else f.registration.externalOrder.attendeeResolutionKey = 'b'.repeat(64);
      assert.throws(() => assertOrderContactBinding(binding, f.job, f.submittedPhone, f.registration));
    }
  });
}

function nativeBoundary(tree, name, { includePreparation = false } = {}) {
  const statements = [...declaration(tree, name).body.statements];
  const mark = statements.findIndex(n => n.getText(tree).includes('await startExternalEffect('));
  const click = statements.findIndex((n, i) => i > mark && n.getText(tree).includes('.click()'));
  const verify = statements.findLastIndex((n, i) => i < mark && /^(?:const paidBefore = )?await verifyInstructorPaidOrder\(db, job\);$/.test(n.getText(tree)));
  assert.ok(mark >= 2 && click > mark);
  assert.ok(verify >= 0 && verify < mark);
  assert.match(statements[verify].getText(tree), /await verifyInstructorPaidOrder\(db, job\)/);
  const beforeMark = statements.slice(verify, mark).map(n => n.getText(tree)).join('\n');
  const beforeClick = statements.slice(mark + 1, click).map(n => n.getText(tree)).join('\n');
  for (const source of [beforeMark, beforeClick]) {
    assert.match(source, /assertStudioMateRegistrationAvailable\(\)/);
    assert.match(source, /assertMemberDispatchAllowed\(\)/);
  }
  if (name === 'createInstructorMember') assert.match(beforeMark, /await assertNewMemberForm\(page,/);
  return statements.slice(includePreparation ? 0 : verify, click + 1).map(n => n.getText(tree)).join('\n');
}

const LEGACY_PHONE = { placeholder: '휴대폰 번호' };
const NEW_PHONE = { placeholder: '휴대폰 번호를 입력해주세요', type: 'text', maxLength: 14 };

function nativeBoundaryContext(job, button, { phoneFields = [LEGACY_PHONE], fills = [] } = {}) {
  const config = { baseUrl: 'https://synthetic.invalid' };
  const input = (kind, initial, fields = [{}]) => {
    let value = initial;
    return { count: async () => fields.length, inputValue: async () => value,
      isVisible: async () => true, isEditable: async () => true, evaluate: async fn => fn(fields[0]),
      fill: async next => { value = next; fills.push(kind); } };
  };
  const names = input('name', job.memberName), phones = input('phone', job.memberPhone, phoneFields);
  const gradeInput = { click: async () => {}, inputValue: async () => '강사회원',
    count: async () => 1, isVisible: async () => true, isEnabled: async () => true };
  const option = { first: () => option, filter: () => option, count: async () => 1, waitFor: async () => {}, click: async () => {} };
  const page = {
    url: () => `${config.baseUrl}/users/create`,
    goto: async url => assert.equal(url, page.url()),
    locator: selector => {
      if (selector === 'input[placeholder="이름을 입력해주세요"]') return { ...names, first: () => names };
      if (selector === 'input[placeholder="휴대폰 번호"], input[placeholder="휴대폰 번호를 입력해주세요"]') return phones;
      if (selector === '.member-form__header__user-grade, .member-form__fields__user-grade') return {
        count: async () => 1, locator: child => {
          assert.equal(child, 'input[placeholder="선택"]');
          return gradeInput;
        },
      };
      if (selector === '.el-select-dropdown__item:visible') return option;
      assert.fail(`Unexpected form selector: ${selector}`);
    },
    getByRole: () => ({ ...button, count: async () => 1, isEnabled: async () => true }),
    waitForResponse: async () => ({}),
  };
  return { config, page, dialog: { getByRole: () => button }, verifiedInstructor: false, assertNewMemberForm, getNewMemberGradeInput, getNewMemberPhoneInput,
    assertStudioMateRegistrationAvailable, normalizeInstructorLessonName, normalizeInstructorLessonPhone,
    isInstructorMemberGrade, isStudioMateInstructorTicketIssueResponse, URL };
}

for (const [label, phoneFields, allowed] of [
  ['legacy', [LEGACY_PHONE], true],
  ['new', [NEW_PHONE], true],
  ['ambiguous', [LEGACY_PHONE, NEW_PHONE], false],
]) {
  test(`native worker resolves the ${label} phone controls before claiming member creation`, async () => {
    const f = fixture(), calls = [], fills = [];
    const job = { ...f.job, nativeDispatch: { attempted: false } };
    const run = vm.runInNewContext(
      `(async()=>{${nativeBoundary(parsed(WORKER), 'createInstructorMember', { includePreparation: true })}})`,
      {
        db: f.db, job, ref: {},
        verifyInstructorPaidOrder: async (...args) => { calls.push('verify'); await f.verify(...args); },
        assertMemberDispatchAllowed: () => assertMemberDispatchAllowed(NOW.getTime()),
        startExternalEffect: async () => { calls.push('mark'); },
        ...nativeBoundaryContext(job, { click: async () => { calls.push('click'); } }, { phoneFields, fills }),
      },
    );
    if (allowed) await run();
    else await assert.rejects(run(), /one visible editable phone input/);
    assert.deepEqual(fills, allowed ? ['name', 'phone'] : []);
    assert.deepEqual(calls, allowed ? ['verify', 'mark', 'click'] : []);
    assert.equal(job.nativeDispatch.attempted, allowed);
  });
}

for (const name of ['createInstructorMember', 'issueInstructorLessonTicket']) {
  for (const issue of ['blocked sibling', 'cancelled sibling', 'refunded source', 'changed source', 'cutoff after read', 'cutoff after mark', 'allowed']) {
    test(`${name} last-mile allocation/quiet-hour guard: ${issue}`, async () => {
      const f = fixture(), tree = parsed(WORKER), calls = [];
      const sibling = f.registrations.find(r => r.registrationId !== f.job.registrationId);
      if (issue === 'blocked sibling') f.db.rows.get(`instructorLessonRegistrations/${sibling.registrationId}`).externalOrderReviewRequired = true;
      if (issue === 'cancelled sibling') f.db.rows.get(`instructorLessonRegistrations/${sibling.registrationId}`).status = 'cancelled';
      if (issue === 'refunded source') f.order.totalRefundedPrice = 70000;
      if (issue === 'changed source') f.order.ordererName = 'Changed Buyer';
      let clock = NOW.getTime();
      const job = { ...f.job, nativeDispatch: { attempted: false } };
      const button = { click: async () => { calls.push('click'); } };
      const run = vm.runInNewContext(`(async()=>{${nativeBoundary(tree, name)}})`, {
        db: f.db, job, ref: {},
        verifyInstructorPaidOrder: async (...args) => { calls.push('verify'); await f.verify(...args); if (issue === 'cutoff after read') clock = NIGHT; },
        assertMemberDispatchAllowed: () => assertMemberDispatchAllowed(clock),
        startExternalEffect: async () => { calls.push('mark'); if (issue === 'cutoff after mark') clock = NIGHT; },
        ...nativeBoundaryContext(job, button),
      });
      if (issue === 'allowed') { await run(); assert.deepEqual(calls, ['verify', 'mark', 'click']); assert.equal(job.nativeDispatch.attempted, true); }
      else {
        await assert.rejects(run(), issue.startsWith('cutoff') ? isMemberDispatchDeferred : undefined);
        assert.equal(calls.includes('click'), false); assert.equal(job.nativeDispatch.attempted, false);
        assert.equal(calls.includes('mark'), issue === 'cutoff after mark');
      }
    });
  }
}

function queueApi(f, clock) {
  return evaluate(parsed(WORKER), ['claimJob', 'eligibleNightJob', 'restoreFields', 'deferClaim', 'startExternalEffect', 'commitClaimedState'], {
    db: f.db, registration: id => f.db.collection('instructorLessonRegistrations').doc(id), FieldValue: f.db.fieldValue,
    Timestamp: { fromMillis: ms => new Date(ms).toISOString() }, timestampMillis: value => Date.parse(value) || 0,
    memberDispatchWindow: () => memberDispatchWindow(clock()), randomUUID: () => 'synthetic-claim',
    config: { jobId: '' }, canCheckReturningTicket: () => assert.fail('attempted joint-order job cannot use returning preflight'),
    os: { hostname: () => 'synthetic-host' }, process: { pid: 1 },
    stepValue: (status, label, detail) => ({ status, label, detail }), stepLabel: name => name,
    registrationStepName: name => name, isInstructorLessonWaitlist,
  });
}

for (const scenario of ['first', 'crossing', 'deferred', 'prepared', 'attempted', 'checked', 'withdrawn', 'ambiguous', 'changed']) {
  test(`night enrollment: single paid order, ${scenario}`, async t => {
    t.mock.timers.setTime(NIGHT);
    const policy = require('tsx/cjs/api').require(
      '../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/returningInstructorConfirmationPolicy.ts', import.meta.url);
    const { order, db, verify } = fixture({ quantity: 1 });
    order.payments[0].paymentCompleteTime = new Date(NIGHT - 60_000).toISOString();
    const input = assessInstructorOrder(order, { now: new Date(NIGHT) });
    const { registrationId: id } = input;
    const ref = db.doc(`studiomateInstructorLessonJobs/${id}`);
    const reg = db.doc(`instructorLessonRegistrations/${id}`);
    const common = { registrationId: id, externalOrder: input, studioId: '5330', memberPhone: input.memberPhone,
      memberName: input.memberName, lessonDate: input.lessonDate, ticketPrice: input.paidAmount,
      ticketName: INSTRUCTOR_LESSON_TICKET_NAME, paymentMethod: 'card' };
    const pending = { ...common, jobId: id, status: 'pending', currentStep: 'member', attempts: 0, externalEffectStarted: false };
    const source = { ...common, mode: 'unresolved', status: 'processing', source: { type: 'imweb_paid_order',
      sourceId: ORDER, itemNo: input.itemNo, siteCode: 'S20260516852c71a014d08' },
      operatorChecks: { seatConfirmed: true, paymentConfirmed: true },
      steps: Object.fromEntries(['member','ticket','eformsign','memo','confirmation'].map(k => [k,{status:'pending'}])) };
    if (!['first','crossing'].includes(scenario)) Object.assign(pending, { nextRunAt: NEXT, nextAllowedAt: NEXT, nightReturningCheckedUntil: NEXT,
      dispatchDeferrals: [{ reason: 'member_dispatch_deferred', deferredStep: 'member', nextAllowedAt: NEXT,
        providerPostCount: scenario === 'attempted' ? 1 : 0, effectPreparedAt: scenario === 'prepared' ? 'started' : null }] });
    if (scenario === 'checked') pending.nightEnrollmentCheckedUntil = NEXT;
    db.rows.set(ref.path, pending);
    db.rows.set(reg.path, source);
    const ledger = db.rows.get(`imwebInstructorLessonOrders/${orderLedgerId(ORDER)}`);
    ledger.fingerprint = orderFingerprint(order);
    let creates = 0, issued = 0;
    const form = nativeBoundaryContext(pending, { click: async () => { creates++; } }, { phoneFields: [NEW_PHONE] });
    const globals = { ...form, ...policy, db, registration: () => reg, FieldValue: db.fieldValue,
      Timestamp: { fromMillis: ms => new Date(ms).toISOString() },
      memberDispatchWindow, assertMemberDispatchAllowed, randomUUID: () => 'night-lease', os: { hostname: () => 'fixture' },
      process: { pid: 1 }, isInstructorLessonWaitlist, orderLedgerId, orderFingerprint, verifyInstructorPaidOrder: verify,
      INSTRUCTOR_LESSON_TICKET_NAME, deriveInstructorLessonRegistrationState, observeMemberSave: async () => ({memberId:'123'}),
      lookupExactMember: async () => creates ? {apiMemberId:'123', apiMemberName:input.memberName,
        matches:[{name:input.memberName,locator:{click: async()=>{}}}]} : {matches:[],verifiedZero:scenario!=='ambiguous'},
      readVerifiedMemberDetail: async () => ({memberId:'123',gradeText:'강사회원'}),
      openMemberDetail: async () => {}, findActiveInstructorTicket: async () => null };
    const api = evaluate(parsed(WORKER), ['claimJob','eligibleNightJob','restoreFields','timestampMillis','processStudioMateRegistration',
      'createInstructorMember','startExternalEffect','completeStep','commitClaimedState','stepValue','stepLabel','nextStepLabel',
      'preparePostTicketSteps','completeStudioMateRegistration','freshInstructorTicketOrder','nightOrderReadback'], {
      ...globals, signupCutover, issueInstructorLessonTicket: async (_, ref, job, verified) => {
        assert.equal(verified, true);
        const proof = await api.freshInstructorTicketOrder(ref, job, await verify(db, job));
        assert.equal(proof.policy, policy.NEW_CONFIRMATION_POLICY);
        await api.startExternalEffect(ref,job.claimToken,'ticket','ticket_issue',{},proof);
        issued++;
        return { ticketId: '456', firstConfirmation: { ...proof, memberId: '123', ticketId:'456',
          orderNo:ORDER,itemNo:input.itemNo,paidAmount:input.paidAmount,lessonDate:input.lessonDate } };
      },
    });
    if (scenario === 'crossing') t.mock.timers.setTime(NIGHT - 1);
    const job = await api.claimJob(ref);
    t.mock.timers.setTime(NIGHT);
    if (['prepared','attempted','checked'].includes(scenario)) return assert.equal(job, null);
    assert.equal(job.nightPreflight, scenario !== 'crossing');
    assert.equal(job.enrollmentPreflight, true);
    assert.equal(await api.claimJob(ref), null);
    if (scenario === 'withdrawn') source.operatorChecks.seatConfirmed = false;
    if (scenario === 'changed') ledger.fingerprint = 'b'.repeat(64);
    const run = () => api.processStudioMateRegistration(form.page,ref,{...job,nativeDispatch:{attempted:false}});
    if (['withdrawn','changed','ambiguous'].includes(scenario)) {
      await assert.rejects(run(), /저장 중단|신규 생성을 중단/);
      assert.deepEqual([creates, issued], [0,0]);
      return;
    }
    assert.equal((await run()).status, 'waiting_signature');
    assert.equal(source.steps.eformsign.status, 'queued');
    assert.equal(source.steps.memo.status, 'waiting_external');
    assert.equal(source.evidence.newMemberFirstConfirmation.ticketId, '456');
    const formJob = db.rows.get(`eformsignInstructorMemberJobs/${id}`);
    assert.deepEqual([formJob.status,formJob.attempts,formJob.externalEffectStarted], ['pending',0,false]);
    assert.equal(await api.claimJob(ref), null);
    t.mock.timers.setTime(Date.parse(NEXT));
    assert.equal(await api.claimJob(ref), null);
    assert.deepEqual([creates,issued],[1,1]);
  });
}

test('native queue defers before claim without consuming an attempt or altering approval/canonical source', async () => {
  const f = fixture(), before = structuredClone(f.db.rows.get(f.registrationPath));
  const api = queueApi(f, () => NIGHT), ref = f.db.doc(f.jobPath);
  assert.equal(await api.claimJob(ref), null);
  const job = f.db.rows.get(f.jobPath);
  assert.equal(job.status, 'pending'); assert.equal(job.attempts, 2); assert.equal(job.claimToken, undefined);
  assert.equal(job.nextRunAt, NEXT); assert.equal(job.nextAllowedAt, NEXT);
  assert.deepEqual(f.db.rows.get(f.registrationPath), before);
  assert.equal(f.reads(), 0);
});

test('existing native effect traces cannot be reclaimed or replayed', async () => {
  const f = fixture(), api = queueApi(f, () => NOW.getTime()), ref = f.db.doc(f.jobPath);
  Object.assign(f.db.rows.get(f.jobPath), { externalEffectStarted: true, effectStartedAt: 'ambiguous-native-result' });
  assert.equal((await api.claimJob(ref)).blocked, true);
  assert.equal(f.db.rows.get(f.jobPath).status, 'review_required');
  assert.equal(f.db.rows.get(f.jobPath).attempts, 2);
  assert.equal(await api.claimJob(ref), null);
});

for (const status of ['done', 'review_required']) test(`follow-up attention never reclaims ${status} native jobs`, async () => {
  const f = fixture(); followupAttention(f, 'own'); followupAttention(f, 'sibling');
  Object.assign(f.db.rows.get(f.jobPath), { status, externalEffectStarted: true, effectStartedAt: 'existing-native-effect' });
  const before = structuredClone([...f.db.rows]), api = queueApi(f, () => NOW.getTime());
  assert.equal(await api.claimJob(f.db.doc(f.jobPath)), null);
  assert.deepEqual([...f.db.rows], before); assert.equal(f.db.writes.length, 0); assert.equal(f.reads(), 0);
});

for (const [kind, values] of [
  ['absent', {}], ['undefined', { ticketId: undefined }], ['empty', { ticketId: '' }],
  ['null', { ticketId: null }], ['numeric zero', { ticketId: 0 }],
]) test(`native completeStep records verified ticket without inventing an ID for ${kind} card evidence`, async () => {
  const f = fixture(), ref = f.db.doc(f.jobPath);
  Object.assign(f.db.rows.get(f.jobPath), { status: 'processing', claimToken: 'owned' });
  delete f.db.rows.get(f.jobPath).ticketId;
  const { completeStep } = evaluate(parsed(WORKER), ['completeStep', 'commitClaimedState', 'stepValue', 'stepLabel', 'nextStepLabel'], {
    db: f.db, registration: id => f.db.doc(`instructorLessonRegistrations/${id}`), FieldValue: f.db.fieldValue,
    isInstructorLessonWaitlist,
  });
  await completeStep(ref, 'owned', 'ticket', { ...values, ticketPaymentAmount: 70000, nextStep: 'followup' });
  const registration = f.db.rows.get(f.registrationPath), job = f.db.rows.get(f.jobPath);
  assert.equal(registration.steps.ticket.status, 'verified'); assert.equal(registration.evidence.ticketPaymentAmount, 70000);
  assert.equal(Object.hasOwn(registration.evidence, 'ticketId'), false); assert.equal(Object.hasOwn(job, 'ticketId'), false);
  assert.equal(job.currentStep, 'followup'); assert.equal(job.externalEffectStarted, false);
  followupAttention(f, 'own', 'confirmation', 'review_required');
  const writes = f.db.writes.length;
  assert.equal((await f.verify(f.db, job)).assessment.status, 'ready'); assert.equal(f.db.writes.length, writes);
});

test('native quiet crossing restores unattempted claim and preserves verified prior member, then resumes after 09:00', async t => {
  const f = fixture(); let clock = NOW.getTime();
  const api = queueApi(f, () => clock), ref = f.db.doc(f.jobPath);
  const claimed = await api.claimJob(ref);
  await api.startExternalEffect(ref, claimed.claimToken, 'ticket', 'ticket_issue');
  clock = NIGHT;
  await api.deferClaim(ref, claimed, NEXT);
  const job = f.db.rows.get(f.jobPath), reg = f.db.rows.get(f.registrationPath);
  assert.equal(job.status, 'pending'); assert.equal(job.attempts, 2); assert.equal(job.claimToken, undefined);
  assert.equal(job.externalEffectStarted, false); assert.equal(job.effectStartedAt, null);
  assert.equal(job.nextRunAt, NEXT); assert.equal(job.dispatchDeferrals[0].providerPostCount, 0);
  assert.equal(job.dispatchDeferrals[0].deferredStep, 'ticket');
  assert.deepEqual(reg.steps.member, { status: 'verified' }); assert.equal(reg.steps.ticket.status, 'pending');
  assert.equal(reg.studiomateMemberId, '123456'); assert.deepEqual(reg.externalOrder, f.registration.externalOrder);
  assert.equal(await api.claimJob(ref), null);
  clock = Date.parse(NEXT);
  t.mock.timers.setTime(clock);
  assert.equal((await api.claimJob(ref)).attempts, 3);
});

test('quiet rollback never overwrites another claim or a concurrent cancellation/review', async () => {
  for (const issue of ['claim', 'cancellation', 'review']) {
    const f = fixture(), api = queueApi(f, () => NOW.getTime()), ref = f.db.doc(f.jobPath);
    const claimed = await api.claimJob(ref);
    if (issue === 'claim') f.db.rows.get(f.jobPath).claimToken = 'another-worker';
    else Object.assign(f.db.rows.get(f.registrationPath), issue === 'cancellation'
      ? { cancellation: { jobId: 'synthetic-cancel' } } : { externalOrderReviewRequired: true });
    const before = structuredClone(f.db.rows.get(f.registrationPath));
    if (issue === 'claim') await assert.rejects(api.deferClaim(ref, claimed, NEXT), /claim_changed/);
    else await api.deferClaim(ref, claimed, NEXT);
    assert.deepEqual(f.db.rows.get(f.registrationPath), before);
  }
});

test('an attempted native action is never rolled back as an unsent quiet deferral', async () => {
  const f = fixture(), summary = { processed: 0, reviewRequired: 0, failed: 0, jobs: [] }, failures = [];
  const { runCandidate } = evaluate(parsed(WORKER), ['runCandidate'], {
    config: { simulateNewMemberTest: false }, summary, normalizeInstructorLessonPhone,
    claimJob: async () => ({ ...f.job, claimToken: 'owned' }), verifyInstructorPaidOrder: f.verify, db: f.db,
    processStudioMateRegistration: async (_page, _ref, job) => {
      job.nativeDispatch.attempted = true;
      Object.assign(f.db.rows.get(f.jobPath), { externalEffectStarted: true, effectStartedAt: 'started', claimToken: 'owned' });
      throw new MemberDispatchDeferredError(NIGHT);
    },
    isMemberDispatchDeferred, memberDispatchWindow: () => memberDispatchWindow(NIGHT), deferClaim: unexpected,
    staleExternalActionStatus, markFailure: async (_ref, _job, _message, status) => failures.push(status),
  });
  await runCandidate({ ref: f.db.doc(f.jobPath) }, {});
  assert.deepEqual(failures, ['review_required']); assert.equal(summary.reviewRequired, 1);
});

for (const amount of [70000, 140000]) test(`existing-ticket adoption checks allocated ${amount} amount and never issues another ticket`, async () => {
  const f = fixture(), steps = [], calls = [];
  const { processStudioMateRegistration } = evaluate(parsed(WORKER), ['processStudioMateRegistration'], {
    db: f.db, assertExistingInstructorTicketBinding,
    verifyInstructorPaidOrder: async (...args) => { calls.push('verify'); return f.verify(...args); },
    openMemberDetail: async () => {}, findActiveInstructorTicket: async () => ({ ticketId: '456', text: `결제 금액 ${amount}원` }),
    completeStep: async (_ref, _claim, step, values) => steps.push([step, values]),
    preparePostTicketSteps: async () => calls.push('prepare'), completeStudioMateRegistration: async () => ({ status: 'completed' }),
    issueInstructorLessonTicket: unexpected,
  });
  const run = () => processStudioMateRegistration({}, {}, { ...f.job, nativeDispatch: { attempted: false } });
  if (amount === 140000) { await assert.rejects(run(), /결제액/); assert.equal(steps.length, 0); }
  else {
    assert.equal((await run()).status, 'completed'); assert.equal(steps[0][1].ticketPaymentAmount, 70000);
    assert.deepEqual(calls, ['verify', 'verify', 'prepare', 'verify']);
  }
});

test('ticket completion rechecks the paid family after issuing and before completing or preparing candidates', async () => {
  const f = fixture();
  delete f.job.ticketId;
  const { processStudioMateRegistration } = evaluate(parsed(WORKER), ['processStudioMateRegistration'], {
    db: f.db, verifyInstructorPaidOrder: f.verify,
    openMemberDetail: async () => {}, findActiveInstructorTicket: async () => null,
    issueInstructorLessonTicket: async () => { f.order.totalRefundedPrice = 70000; return { ticketId: '456' }; },
    completeStep: unexpected, preparePostTicketSteps: unexpected, completeStudioMateRegistration: unexpected,
  });
  await assert.rejects(processStudioMateRegistration({}, {}, { ...f.job, nativeDispatch: { attempted: false } }));
  assert.equal(f.reads(), 2);
});

test('a retained ticket receipt prevents another issuance when the card is absent', async () => {
  const f = fixture();
  const { processStudioMateRegistration } = evaluate(parsed(WORKER), ['processStudioMateRegistration'], {
    db: f.db, verifyInstructorPaidOrder: f.verify, openMemberDetail: async () => {},
    findActiveInstructorTicket: async () => null, issueInstructorLessonTicket: unexpected,
    completeStep: unexpected, preparePostTicketSteps: unexpected,
  });
  await assert.rejects(processStudioMateRegistration({}, {}, { ...f.job, nativeDispatch: { attempted: false } }), /기존 발급 증거/);
});

for (const issue of ['none', 'claim', 'cancellation', 'source hold', 'send marker']) {
  test(`eform family deferral preserves attempts and concurrent state: ${issue}`, async () => {
    const f = fixture(), path = `eformsignInstructorMemberJobs/${f.job.registrationId}`;
    const claimed = { ...f.job, status: 'processing', claimToken: 'owned', attempts: 4 };
    delete claimed.documentId;
    delete claimed.sentAt;
    f.db.rows.set(path, structuredClone(claimed));
    const r = f.db.rows.get(f.registrationPath);
    delete r.evidence.eformsignDocumentId;
    r.steps.member = { status: 'verified' }; r.steps.ticket = { status: 'verified' };
    r.steps.confirmation = { status: 'verified', detail: 'Existing accepted notice' };
    r.steps.eformsign = { status: 'processing' };
    if (issue === 'claim') f.db.rows.get(path).claimToken = 'other';
    if (issue === 'cancellation') r.cancellation = { jobId: 'synthetic-cancel' };
    if (issue === 'source hold') r.externalOrderReviewRequired = true;
    if (issue === 'send marker') f.db.rows.get(path).sendClickedAt = NOW;
    const before = structuredClone([...f.db.rows]);
    const api = evaluate(parsed(EFORM), ['deferFamilyProgress', 'deriveRegistrationPatch', 'stepValue'], {
      db: f.db, FieldValue: f.db.fieldValue, deriveInstructorLessonRegistrationState,
    });
    if (issue !== 'none') {
      await assert.rejects(api.deferFamilyProgress(f.db.doc(path), claimed));
      assert.deepEqual([...f.db.rows], before); assert.equal(f.db.writes.length, 0);
    } else {
      await api.deferFamilyProgress(f.db.doc(path), claimed);
      const next = f.db.rows.get(path);
      assert.equal(next.status, 'pending'); assert.equal(next.attempts, 3);
      assert.equal(next.claimToken, null); assert.ok(next.nextSourceCheckAt > NOW);
      assert.deepEqual(f.db.rows.get(f.registrationPath).steps.confirmation, r.steps.confirmation);
      assert.equal(f.db.rows.get(f.registrationPath).status, 'waiting_signature');
    }
  });
}

test('post-ticket preparation verifies the whole family first and queues the actual per-attendee price', async () => {
  for (const blocked of [false, true]) {
    const f = fixture(), ref = f.db.doc(f.jobPath);
    Object.assign(f.db.rows.get(f.jobPath), { status: 'processing', claimToken: 'owned' });
    if (blocked) f.db.rows.get(f.registrationPath).externalOrderReviewRequired = true;
    const { preparePostTicketSteps } = evaluate(parsed(WORKER), ['preparePostTicketSteps', 'stepValue'], {
      signupCutover, db: f.db, verifyInstructorPaidOrder: f.verify, registration: id => f.db.doc(`instructorLessonRegistrations/${id}`),
      FieldValue: f.db.fieldValue, INSTRUCTOR_LESSON_TICKET_NAME, INSTRUCTOR_LESSON_TICKET_PRICE, normalizeInstructorLessonPhone,
      isInstructorLessonWaitlist,
    });
    const run = () => preparePostTicketSteps(ref, 'owned', f.job);
    if (blocked) { await assert.rejects(run()); assert.equal(f.db.writes.length, 0); }
    else {
      await run();
      const eform = f.db.rows.get(`eformsignInstructorMemberJobs/${f.job.registrationId}`);
      assert.equal(eform.ticketPrice, 70000); assert.equal(eform.memberPhone, f.job.memberPhone);
      assert.equal(eform.status, 'pending');
    }
  }
});

function finalEformGuard(globals) {
  const tree = parsed(EFORM), node = findNode(declaration(tree, 'processCandidate'), n =>
    ts.isCallExpression(n) && n.expression.getText(tree) === 'sendInstructorMemberForm');
  assert.ok(node);
  return vm.runInNewContext(`(${node.arguments[2].getText(tree)})`, { Date, ...globals });
}

for (const issue of ['allowed', 'review without order', 'blocked sibling', 'wrong recipient', 'total instead of attendee price']) {
  test(`eform final-send source guard: ${issue}`, async () => {
    const f = fixture(), calls = [], claimed = { ...f.job };
    if (issue === 'review without order') { f.registration.externalOrderReviewRequired = true; delete f.registration.externalOrder; }
    if (issue === 'blocked sibling') {
      const sibling = f.registrations.find(r => r.registrationId !== f.job.registrationId);
      f.db.rows.get(`instructorLessonRegistrations/${sibling.registrationId}`).status = 'cancelled';
    }
    if (issue === 'wrong recipient') claimed.memberPhone = f.order.ordererCall;
    if (issue === 'total instead of attendee price') claimed.ticketPrice = 140000;
    f.db.rows.set(f.registrationPath, f.registration);
    const guard = finalEformGuard({ db: f.db, candidate: { ref: { id: f.job.registrationId } }, claimed,
      verifyInstructorPaidOrder: f.verify, normalizeInstructorLessonPhone, normalizeInstructorLessonName,
      INSTRUCTOR_LESSON_TICKET_PRICE, positiveMoney: Number, assertMemberDispatchAllowed: () => assertMemberDispatchAllowed(NOW),
      markSending: async () => calls.push('mark'), finalSendClicked: false });
    if (issue === 'allowed') { assert.equal(typeof await guard(), 'function'); assert.deepEqual(calls, ['mark']); }
    else { await assert.rejects(guard()); assert.deepEqual(calls, []); }
  });
}

test('all worker order reads use the shared verifier and completion binding retains browser ownership/exact evidence', () => {
  for (const file of [WORKER, EFORM]) {
    const source = parsed(file).text;
    assert.match(source, /import \{ verifyInstructorPaidOrder \} from "\.\/lib\/imweb-instructor-order-source\.mjs"/);
    assert.doesNotMatch(source, /\b(?:readImwebOrder|assertSamePaidOrder)\(/);
  }
  const tree = parsed(EFORM), source = declaration(tree, 'verifyCompletedOrderContact').getText(tree);
  assert.match(source, /readCompletedRecipientEvidence\(page, job\)/);
  assert.match(source, /acquireStudioMateBrowserLock/);
  assert.match(source, /readSignupMemberIdentity/);
  assert.match(source, /finally \{ await releaseMemberLock\?\.\(\); \}/);
  assert.match(source, /const \{ order, attendeeResolution \} = await verifyInstructorPaidOrder\(db, registration\)/);
  assert.match(source, /buildOrderContactBinding\(\{ job, registration, order, attendeeResolution, member, document/);
  assert.ok(source.indexOf('await memberContext?.close()') < source.indexOf('await verifyInstructorPaidOrder'));
});


test('signup switch uses registration and payment times, preserves legacy claims and isolates uncertain recipients', () => {
  const cutoff = NOW.valueOf();
  const ts = value => ({toMillis: () => value});
  const policy = {enabled:true, mode:'instructor-v1', activatedAt:ts(cutoff)};
  const r = {studioId:'5330',createdAt:ts(cutoff+1),source:{type:'imweb_paid_order'},
    externalOrder:{paymentCompleteTime:new Date(cutoff+1).toISOString()}};
  const selected = signupCutover(r,policy,false);
  assert.deepEqual(selected,{cutoff,mode:'instructor-v1'});
  assert.equal(signupCutover(r,undefined,false),null);
  assert.equal(signupCutover(r,policy,true),null);
  assert.equal(signupCutover({...r,createdAt:ts(cutoff-1)},policy,false),null);
  assert.equal(signupCutover({...r,externalOrder:{paymentCompleteTime:new Date(cutoff-1).toISOString()}},policy,false),null);
  assert.equal(signupCutover({...r,externalOrder:{...r.externalOrder,attendeeResolutionKey:'allocated'}},policy,false).mode,'review');
  assert.equal(signupCutover({...r,archiveSignFlow:selected},{...policy,enabled:false},true),selected);
});
