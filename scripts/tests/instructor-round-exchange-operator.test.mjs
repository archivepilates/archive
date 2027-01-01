import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, link, mkdir, mkdtemp, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  parseRoundExchangeArgs, planInstructorRoundExchange, readRoundExchangeImwebEvidence, readRoundExchangeProofFile,
  ROUND_EXCHANGE_PROOF_MAX_AGE_MS, runInstructorRoundExchange, planJointInstructorRoundExchange, jointRoundNativeProofScope, manualRoundNativeProofScope, VERIFIED_MANUAL_ROUND_BASIS,
} from '../lib/instructor-round-exchange-operator.mjs';
import { IMWEB_LESSON_POLICY as policy, orderFingerprint, orderLedgerId,
  createInstructorOrderAttendeeResolution, INSTRUCTOR_ORDER_JOINT_HOLD_REASON } from '../lib/imweb-instructor-order-policy.mjs';
import {
  INSTRUCTOR_LESSON_TICKET_NAME as ticketName, INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID as templateId,
  instructorLessonRegistrationId,
} from '../lib/instructor-lesson-registration-contract.mjs';

import { importInstructorOrder, resolvedPaymentMethodIssue, syncImwebInstructorOrders } from '../lib/imweb-instructor-orders.mjs';
import { recordAutomationStatus } from '../lib/archive-core-ops-logging.mjs';

const now = new Date('2026-12-09T12:00:00.000Z');
const seenAt = new Date(+now - 1000).toISOString();
const studioId = '5330', phone = '01000000001', name = 'Synthetic Operator Test';
const orderNo = '202612090000001', itemNo = orderNo + '-001', memberId = '990001', ticketId = '991001';
const fromLessonDate = '2027-01-09', toLessonDate = '2027-02-28';
const registrationId = instructorLessonRegistrationId(studioId, phone, fromLessonDate);
const destinationId = instructorLessonRegistrationId(studioId, phone, toLessonDate);
const holdReason = '홈페이지 주문 수강자·날짜 변경: 기존 발급 및 새 일정 운영자 확인';
const paidAt = '2026-12-09T03:00:00.000Z', price = 80_000;
const formId = 'a'.repeat(32);
const productName = '[오프라인] ARCHIVE METHOD 강사레슨';
const roots = { registration: 'instructorLessonRegistrations', job: 'studiomateInstructorLessonJobs', form: 'eformsignInstructorMemberJobs' };
const ledgerPath = 'imwebInstructorLessonOrders/' + orderLedgerId(orderNo);
const sameRound = { memberPhone: '+82 10-0000-0001', memberName: name, registrationId, studioId,
  lessonDate: fromLessonDate, ticketName, ticketPrice: price, paymentMethod: 'card' };

function fixture() {
  const item = { orderSectionItemNo: itemNo, orderItemCode: 'synthetic-item-code', qty: 1,
    productInfo: { prodNo: 1, prodName: productName, optionInfo: { 수강일: '2027년 2월 28일(일)' } } };
  const section = { orderSectionCode: 'synthetic-section-code', orderSectionStatus: 'EXCHANGE_SHIPPING_COMPLETE',
    deliveryType: 'NO_DELIVERY', exchangeInfo: { isRetrieved: 'Y', deliveryStatus: null }, sectionItems: [item] };
  const order = { orderNo, ordererName: name, ordererCall: '010-0000-0001', orderStatus: 'OPEN',
    saleChannel: 'IMWEB', orderType: 'SHOPPING', currency: 'KRW', isGift: 'N', totalPaymentPrice: price,
    totalDeliveryPrice: 0, totalPoint: 0, totalRefundPendingPrice: 0, totalRefundedPrice: 0,
    totalRefundPendingPoint: 0, totalRefundedPoint: 0,
    payments: [{ paymentStatus: 'PAYMENT_COMPLETE', isCancel: 'N', method: 'KAKAOPAY_DIRECT',
      paidPrice: price, paymentCompleteTime: '2026-12-09T12:00:00+09:00' }], sections: [section] };
  const externalOrder = { ...sameRound, orderNo, itemNo, productName, productNo: 1, status: 'ready',
    paidAmount: price, sourcePaymentMethod: 'KAKAOPAY_DIRECT', paymentCompleteTime: paidAt };
  const registration = { ...sameRound, mode: 'new_member', status: 'action_required', externalOrderReviewRequired: true,
    lastError: holdReason, operatorChecks: { paymentConfirmed: false, seatConfirmed: true },
    externalOrder: structuredClone(externalOrder),
    source: { type: 'imweb_paid_order', sourceId: orderNo, itemNo, siteCode: policy.siteCode },
    evidence: { studiomateMemberId: memberId, ticketId, ticketPaymentAmount: price, eformsignDocumentId: formId,
      confirmationCandidateId: 'synthetic-candidate', confirmationSolapiMessageId: 'synthetic-message' },
    steps: Object.fromEntries(['member', 'ticket', 'confirmation', 'eformsign'].map(key => [key, { status: 'verified' }])) };
  const job = { ...sameRound, jobId: registrationId, mode: 'new_member', status: 'done', currentStep: 'complete',
    ticketId, studiomateMemberId: memberId, externalOrder: structuredClone(externalOrder),
    ticketIssueReceipt: { status: 'accepted_pending_readback', version: 1, receivedAt: paidAt,
      memberId, ticketId, orderNo, lessonDate: fromLessonDate, paidAmount: price } };
  const form = { ...sameRound, jobId: registrationId, status: 'done', studiomateMemberId: memberId,
    completedAt: seenAt, documentId: formId, completionProof: { status: 'completed', documentId: formId,
      templateId, recipients: [{ name, phone }] } };
  const ledger = { orderNo, itemNo, registrationId, paymentAmount: price, status: 'review_required', reason: holdReason,
    fingerprint: orderFingerprint(order) };
  const ticket = { source: 'studiomate_native_ticket', verified: true, complete: true, studioId, memberId,
    userTicketId: ticketId, title: ticketName, availabilityStartAt: toLessonDate, expireAt: toLessonDate,
    status: 'active', active: true, usable: true, cancelled: false, refunded: false, isShared: false,
    payment: { verified: true, complete: true, status: 'paid', paidAmount: price, totalAmount: price,
      outstandingAmount: 0, refundedAmount: 0, transactions: [{ amount: price, method: 'card', status: 'paid', paidAt }] } };
  const proof = { source: 'current native browser-bound read-only source', checkedAt: seenAt, members: [{
    registrationId, checkedAt: seenAt,
    member: { status: 'verified', reason: 'exact_phone_match', matchCount: 1,
      member: { memberId, inactive: false, memberGrade: '강사회원', name, phone } },
    ticketRead: { status: 'verified', reason: 'complete_native_ticket_list', tickets: [ticket] },
  }] };
  return { scope: { orderNo, registrationId, fromLessonDate, toLessonDate }, now,
    imweb: { order, sectionRead: structuredClone(section), itemRead: { ...structuredClone(item), orderSectionCode: section.orderSectionCode } },
    native: { proof, proofDigest: 'e'.repeat(64) }, state: { registration, job, form, ledger, destinationExists: false } };
}

function fakeDb(fixture) {
  const docs = new Map(Object.entries(roots).filter(([kind]) => fixture.state[kind])
    .map(([name, root]) => [root + '/' + registrationId, structuredClone(fixture.state[name])]));
  docs.set(ledgerPath, structuredClone(fixture.state.ledger));
  for (const row of fixture.state.rows || []) for (const [kind, root] of Object.entries(roots)) {
    if (row[kind]) docs.set(root + '/' + row.registration.registrationId, structuredClone(row[kind]));
  }
  const snapshot = ([ref, value]) => ({ id: ref.split('/').at(-1), ref: { ref }, exists: value !== undefined, data: () => structuredClone(value) });
  const doc = ref => ({ ref, get: async () => snapshot([ref, docs.get(ref)]),
    async set(data, options) {
      assert.equal(ref, 'automationStatus/studiomate-excel-sync');
      assert.deepEqual(options, { merge: true });
      docs.set(ref, { ...docs.get(ref), ...structuredClone(data) });
    },
  });
  function query(root, fields, count = 1000) {
    return { root, fields, limit: n => ({ root, fields, count: n }), count,
      where: (...field) => query(root, [...fields, field], count) };
  }
  const calls = [];
  return { docs, calls,
    doc,
    collection: root => ({ doc: id => doc(root + '/' + id), where: (...field) => query(root, [field]) }),
    async runTransaction(callback, options = {}) {
      const call = { options, reads: [], updates: [] };
      calls.push(call);
      const result = await callback({
        get(target) {
          assert.equal(call.updates.length, 0);
          if (target.ref) {
            call.reads.push(target.ref);
            return snapshot([target.ref, docs.get(target.ref)]);
          }
          const found = [...docs].filter(([key, value]) => key.startsWith(target.root + '/')
            && target.fields.every(([field, op, expected]) => {
              assert.equal(op, '==');
              return field.split('.').reduce((store, field) => store?.[field], value) === expected;
            })).slice(0, target.count).map(snapshot);
          call.reads.push(target.root + '?' + target.fields.map(([, , expected]) => expected).join(','));
          return { docs: found, empty: found.length === 0 };
        },
        update(target, patch) {
          assert.equal(options.readOnly, undefined);
          call.updates.push([target.ref, structuredClone(patch)]);
          if (fixture.failWriteAt === call.updates.length) throw new Error('injected transaction failure');
        },
        set(target, patch, { merge } = {}) {
          assert.equal(merge, true);
          call.updates.push([target.ref, structuredClone(patch)]);
        },
      });
      for (const [ref, patch] of call.updates) {
        const data = structuredClone(docs.get(ref));
        for (const [key, value] of Object.entries(patch)) {
          const parts = key.split('.'), name = parts.pop();
          let owner = data;
          for (const part of parts) owner = owner[part];
          owner[name] = value;
        }
        docs.set(ref, data);
      }
      return result;
    },
  };
}

const cli = fileURLToPath(new URL('../reconcile-instructor-round-exchange.mjs', import.meta.url));
const args = [
  '--order-no=' + orderNo, '--registration-id=' + registrationId,
  '--from-date=' + fromLessonDate, '--to-date=' + toLessonDate, '--proof=/private/proof.json',
];

test('CLI help needs no credentials; exact input flags are required; only apply accepts a digest', () => {
  assert.match(execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }), /--apply --digest=/);
  assert.equal(parseRoundExchangeArgs(args).apply, false);
  assert.equal(parseRoundExchangeArgs([...args, '--apply', '--digest=' + 'a'.repeat(64)]).apply, true);
  for (const flags of [
    [...args, '--apply'], [...args, '--digest=' + 'a'.repeat(64)], [...args, args[0]],
    [...args, '--now=2026-12-09'], [...args, '--alternate-project=x'], args.slice(1),
    [...args.slice(0, -1), '--proof=relative.json'], args.map(a => a.replace(toLessonDate, '2027-02-29')),
  ]) assert.throws(() => parseRoundExchangeArgs(flags));
});

test('only the exact order, section and item are read via the approved read functions', async () => {
  const { imweb } = fixture(), calls = [];
  const result = await readRoundExchangeImwebEvidence(orderNo, {
    readOrder: id => { calls.push(id); return imweb.order; },
    read: args => { calls.push(args); return { data: args[1] === 'sections' ? imweb.sectionRead : imweb.itemRead }; },
  });
  assert.deepEqual(result, imweb);
  assert.deepEqual(calls, [orderNo,
    ['order', 'sections', 'get', orderNo, 'synthetic-section-code'],
    ['order', 'items', 'get', orderNo, 'synthetic-section-code', itemNo]]);
  await assert.rejects(readRoundExchangeImwebEvidence(orderNo, { readOrder: () => imweb.order,
    read: () => { throw new Error(name + ' ' + phone); } }), { code: 'EXACT_IMWEB_READ_FAILED' });
});

test('exact item missing product number still binds to the order and section with that number', () => {
  const f = fixture();
  delete f.imweb.itemRead.productInfo.prodNo;
  assert.equal(planInstructorRoundExchange(f).marker.status, 'verified');
});

test('default read-only diff is redacted; mock apply writes two marker fields; exact replay writes nothing', async () => {
  const scenario = fixture(), db = fakeDb(scenario), orderReads = [];
  const run = scope => runInstructorRoundExchange({ db, scope, native: scenario.native,
    now: () => now, readImweb: async id => { orderReads.push(id); return scenario.imweb; } });
  const preview = await run(scenario.scope);
  assert.equal(preview.status, 'dry_run');
  assert.equal(preview.changes.length, 2);
  assert.deepEqual(db.calls[0].options, { readOnly: true });
  assert.equal(db.calls[0].updates.length, 0);
  assert.equal(db.calls[0].reads.length, 9);
  assert.deepEqual(orderReads, [orderNo]);
  for (const value of [name, phone, memberId, ticketId, formId, orderNo, registrationId]) {
    assert.ok(!JSON.stringify(preview).includes(value), value);
  }
  const approved = { ...scenario.scope, apply: true, digest: preview.digest };
  const applied = await run(approved);
  assert.equal(applied.status, 'applied');
  assert.deepEqual(db.calls[1].options, { maxAttempts: 1 });
  const marker = { policy: 'imweb_instructor_round_correction_v1', status: 'verified', studioId, registrationId, orderNo, itemNo,
    fromLessonDate, toLessonDate, sourceFingerprint: scenario.state.ledger.fingerprint, memberId, ticketId, verifiedAt: now.toISOString() };
  assert.deepEqual(db.calls[1].updates, [
    [roots.registration + '/' + registrationId, { roundCorrection: marker }],
    [ledgerPath, { roundCorrection: marker }],
  ]);
  assert.deepEqual(db.docs.get(roots.registration + '/' + registrationId), { ...scenario.state.registration, roundCorrection: marker });
  assert.deepEqual(db.docs.get(ledgerPath), { ...scenario.state.ledger, roundCorrection: marker });
  assert.deepEqual(db.docs.get(roots.job + '/' + registrationId), scenario.state.job);
  assert.deepEqual(db.docs.get(roots.form + '/' + registrationId), scenario.state.form);
  assert.equal(db.docs.size, 4);
  assert.equal((await run(approved)).status, 'already_applied');
  assert.deepEqual(db.calls[2].updates, []);
  assert.deepEqual(orderReads, [orderNo, orderNo, orderNo]);
  db.docs.get(ledgerPath).roundCorrection.verifiedAt = seenAt;
  await assert.rejects(run(approved), { code: 'EXISTING_CORRECTION_MISMATCH' });
  assert.deepEqual(db.calls[3].updates, []);
});

test('approval is invalidated by changes to exact proof, secondary evidence, or original records', async t => {
  for (const [label, mutate] of [
    ['proof bytes', f => { f.native.proofDigest = 'f'.repeat(64); }],
    ['secondary snapshot', f => { f.imweb.itemRead.optionLabel = 'changed'; }],
    ['original state', (f, db) => { db.docs.get(roots.form + '/' + registrationId).updatedAt = seenAt; }],
  ]) await t.test(label, async () => {
    const f = fixture(), db = fakeDb(f);
    const run = scope => runInstructorRoundExchange({ db, scope, native: f.native,
      readImweb: () => f.imweb, now: () => now });
    const { digest } = await run(f.scope);
    mutate(f, db);
    await assert.rejects(run({ ...f.scope, apply: true, digest }), { code: 'DRY_RUN_DIGEST_MISMATCH' });
    assert.deepEqual(db.calls[1].updates, []);
  });
});

test('any destination record or extra form binding blocks the transaction', async t => {
  for (const [label, ref, data, code] of [
    ...Object.entries(roots).map(([label, root]) => [label, root + '/' + destinationId, {}, 'DESTINATION_RECORD_EXISTS_OR_UNVERIFIED']),
    ['destination form alias', roots.form + '/alternate-destination', { registrationId: destinationId }, 'DESTINATION_RECORD_EXISTS_OR_UNVERIFIED'],
    ['source form alias', roots.form + '/alternate-source', { registrationId }, 'ORIGINAL_FORM_NOT_UNIQUE'],
  ]) await t.test(label, async () => {
    const f = fixture(), db = fakeDb(f);
    db.docs.set(ref, data);
    await assert.rejects(runInstructorRoundExchange({ db, scope: f.scope, native: f.native,
      readImweb: () => f.imweb, now: () => now }), { code });
    assert.deepEqual(db.calls[0].updates, []);
  });
});

test('strict planner fails closed on inconsistent order, payment, hold, original completion or native evidence', async t => {
  const cases = [
    ['wrong order flag', f => { f.scope.orderNo = '202612090000002'; }, 'ORDER_SECTION_OR_ITEM_IDENTITY'],
    ['wrong origin flag', f => { f.scope.fromLessonDate = '2027-01-10'; }, 'ORDER_MEMBER_OR_ORIGIN_MISMATCH'],
    ['wrong destination flag', f => { f.scope.toLessonDate = '2027-02-27'; }, 'OFFLINE_PRODUCT_OR_DESTINATION_MISMATCH'],
    ['extra section', f => { f.imweb.order.sections.push({}); }, 'ORDER_SECTION_OR_ITEM_IDENTITY'],
    ['section code', f => { f.imweb.sectionRead.orderSectionCode = 'another'; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['item code', f => { f.imweb.itemRead.orderItemCode = 'another'; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['contradictory optional item status', f => { f.imweb.itemRead.orderSectionItemStatus = 'SHIPPING_READY'; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['contradictory optional item delivery', f => { f.imweb.itemRead.deliveryType = 'PARCEL'; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['secondary item option', f => { delete f.imweb.itemRead.productInfo; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['secondary section product number missing', f => { delete f.imweb.sectionRead.sectionItems[0].productInfo.prodNo; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['secondary item product number contradictory', f => { f.imweb.itemRead.productInfo.prodNo = 2; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['secondary quantity', f => { delete f.imweb.itemRead.qty; }, 'SECONDARY_IMWEB_READ_MISMATCH'],
    ['pending exchange', f => { f.imweb.sectionRead.exchangeInfo.isRetrieved = 'N'; }, 'ORDER_NOT_CLEAN_COMPLETED_OFFLINE_EXCHANGE'],
    ['wrong delivery state', f => { f.imweb.order.sections[0].exchangeInfo.deliveryStatus = 'SHIPPING'; }, 'ORDER_NOT_CLEAN_COMPLETED_OFFLINE_EXCHANGE'],
    ['refunded', f => { f.imweb.order.totalRefundedPrice = 1; }, 'ORDER_NOT_CLEAN_COMPLETED_OFFLINE_EXCHANGE'],
    ['missing refund total', f => { delete f.imweb.order.totalRefundedPrice; }, 'ORDER_NOT_CLEAN_COMPLETED_OFFLINE_EXCHANGE'],
    ['points', f => { f.imweb.order.totalPoint = '1'; }, 'ORDER_NOT_CLEAN_COMPLETED_OFFLINE_EXCHANGE'],
    ['cancelled', f => { f.imweb.order.payments[0].isCancel = 'Y'; }, 'ORDER_PAYMENT_MISMATCH'],
    ['wrong tariff', f => { f.imweb.order.payments[0].paidPrice = 70000; }, 'ORDER_PAYMENT_MISMATCH'],
    ['changed method', f => { f.imweb.order.payments[0].method = 'CARD'; }, 'ORIGINAL_HELD_REGISTRATION_MISMATCH'],
    ['changed paidAt', f => { f.state.registration.externalOrder.paymentCompleteTime = seenAt; }, 'ORIGINAL_HELD_REGISTRATION_MISMATCH'],
    ['not held', f => { f.state.registration.externalOrderReviewRequired = false; }, 'ORIGINAL_HELD_REGISTRATION_MISMATCH'],
    ['changed name', f => { f.state.registration.memberName = 'Other Synthetic Name'; }, 'ORIGINAL_HELD_REGISTRATION_MISMATCH'],
    ['missing old confirmation', f => { delete f.state.registration.evidence.confirmationCandidateId; }, 'ORIGINAL_HELD_REGISTRATION_MISMATCH'],
    ['wrong retained item', f => { f.state.ledger.itemNo = orderNo + '-002'; }, 'ORDER_LEDGER_HOLD_OR_FINGERPRINT_MISMATCH'],
    ['ledger fingerprint drift', f => { f.state.ledger.fingerprint = 'a'.repeat(64); }, 'ORDER_LEDGER_HOLD_OR_FINGERPRINT_MISMATCH'],
    ['non-matching hold', f => { f.state.ledger.reason = 'unrelated'; }, 'ORDER_LEDGER_HOLD_OR_FINGERPRINT_MISMATCH'],
    ['wrong issue receipt', f => { f.state.job.ticketIssueReceipt.ticketId = '999'; }, 'ORIGINAL_JOB_OR_ISSUE_RECEIPT_MISMATCH'],
    ['job in progress', f => { f.state.job.claimToken = 'busy'; }, 'ORIGINAL_JOB_OR_ISSUE_RECEIPT_MISMATCH'],
    ['not completed form', f => { f.state.form.status = 'waiting_completion'; }, 'ORIGINAL_COMPLETED_FORM_MISMATCH'],
    ['wrong form recipient', f => { f.state.form.completionProof.recipients[0].phone = '01000000002'; }, 'ORIGINAL_COMPLETED_FORM_MISMATCH'],
    ['stale proof', f => { f.now = new Date(+now + ROUND_EXCHANGE_PROOF_MAX_AGE_MS); }, 'NATIVE_PROOF_STALE_OR_WRONG_SCOPE'],
    ['future proof', f => { f.native.proof.checkedAt = new Date(+now + 1).toISOString(); }, 'NATIVE_PROOF_STALE_OR_WRONG_SCOPE'],
    ['extra proof member', f => { f.native.proof.members.push({}); }, 'NATIVE_PROOF_STALE_OR_WRONG_SCOPE'],
    ['native phone ambiguity', f => { f.native.proof.members[0].member.matchCount = 2; }, 'NATIVE_MEMBER_NOT_VERIFIED'],
    ['native wrong member', f => { f.native.proof.members[0].member.member.memberId = '99'; }, 'NATIVE_MEMBER_NOT_VERIFIED'],
    ['native incomplete list', f => { f.native.proof.members[0].ticketRead.tickets[0].complete = false; }, 'NATIVE_TICKET_LIST_INCOMPLETE'],
    ['native duplicate', f => { const rows = f.native.proof.members[0].ticketRead.tickets; rows.push({ ...rows[0], userTicketId: '999' }); }, 'NATIVE_TICKET_NOT_UNIQUE_ACTIVE_ON_DESTINATION'],
    ['native cancellation', f => { f.native.proof.members[0].ticketRead.tickets[0].cancelled = true; }, 'NATIVE_TICKET_NOT_UNIQUE_ACTIVE_ON_DESTINATION'],
    ['native date range', f => { f.native.proof.members[0].ticketRead.tickets[0].expireAt = '2027-03-01'; }, 'NATIVE_TICKET_NOT_UNIQUE_ACTIVE_ON_DESTINATION'],
    ['native payment changed', f => { f.native.proof.members[0].ticketRead.tickets[0].payment.transactions[0].method = 'point'; }, 'NATIVE_TICKET_PAYMENT_MISMATCH'],
    ['one-sided correction', f => { f.state.registration.roundCorrection = null; }, 'EXISTING_CORRECTION_MISMATCH'],
  ];
  for (const [label, mutate, code] of cases) await t.test(label, () => {
    const f = fixture(); mutate(f);
    assert.throws(() => planInstructorRoundExchange(f), { code });
  });
});

test('destination boundary uses the Seoul day, not the host date', () => {
  const f = fixture();
  f.now = new Date('2027-02-27T15:00:00.000Z');
  assert.throws(() => planInstructorRoundExchange(f), { code: 'DESTINATION_NOT_FUTURE_KST' });
  f.now = new Date('2027-02-27T14:59:59.999Z');
  f.native.proof.checkedAt = f.native.proof.members[0].checkedAt = f.now.toISOString();
  assert.equal(planInstructorRoundExchange(f).marker.toLessonDate, toLessonDate);
});

test('requires a fresh owner-only single regular proof file beneath canonical operations', async () => {
  const base = await mkdtemp(path.join(await realpath(os.tmpdir()), 'round-exchange-proof-'));
  try {
    const root = path.join(base, 'archive-automation'), ops = path.join(root, 'operations');
    await mkdir(ops, { recursive: true, mode: 0o700 });
    const proof = fixture().native.proof;
    const file = path.join(ops, 'native.json');
    await writeFile(file, JSON.stringify(proof), { mode: 0o600 });
    await utimes(file, new Date(+now - 500), new Date(+now - 500));
    assert.deepEqual((await readRoundExchangeProofFile(file, root, now)).proof, proof);
    await assert.rejects(readRoundExchangeProofFile(file, root, new Date(+now + ROUND_EXCHANGE_PROOF_MAX_AGE_MS)),
      { code: 'UNSAFE_OR_STALE_PROOF_FILE' });
    await assert.rejects(readRoundExchangeProofFile(path.join(root, 'native.json'), root, now),
      { code: 'PROOF_OUTSIDE_CANONICAL_OPERATIONS' });
    await chmod(file, 0o644);
    await assert.rejects(readRoundExchangeProofFile(file, root, now), { code: 'UNSAFE_OR_STALE_PROOF_FILE' });
    await chmod(file, 0o600);
    await link(file, path.join(ops, 'second-link.json'));
    await assert.rejects(readRoundExchangeProofFile(file, root, now), { code: 'UNSAFE_OR_STALE_PROOF_FILE' });
    await rm(path.join(ops, 'second-link.json'));
    await symlink(file, path.join(ops, 'file-symlink.json'));
    await assert.rejects(readRoundExchangeProofFile(path.join(ops, 'file-symlink.json'), root, now), { code: 'UNSAFE_PROOF_PATH' });
    await symlink(ops, path.join(ops, 'folder-symlink'));
    await assert.rejects(readRoundExchangeProofFile(path.join(ops, 'folder-symlink/native.json'), root, now),
      { code: 'UNSAFE_PROOF_DIRECTORY' });
    await utimes(file, new Date(+now - 5000), new Date(+now - 5000));
    await assert.rejects(readRoundExchangeProofFile(file, root, now), { code: 'PROOF_FILE_TIME_MISMATCH' });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

function jointFixture() {
  const f = fixture(), { order, itemRead, sectionRead } = f.imweb;
  const secondPhone = '01000000002', secondName = 'Synthetic Second Learner';
  const secondId = instructorLessonRegistrationId(studioId, secondPhone, fromLessonDate);
  order.totalPaymentPrice = order.payments[0].paidPrice = price * 2;
  order.sections[0].sectionItems[0].qty = sectionRead.sectionItems[0].qty = itemRead.qty = 2;
  const prior = structuredClone(order);
  prior.sections[0].orderSectionStatus = 'SHIPPING_COMPLETE';
  delete prior.sections[0].exchangeInfo;
  prior.sections[0].sectionItems[0].productInfo.optionInfo.수강일 = '2027년 1월 9일(토)';
  const resolution = createInstructorOrderAttendeeResolution(prior, [
    { memberName: name, memberPhone: phone }, { memberName: secondName, memberPhone: secondPhone },
  ], { actor: 'synthetic-operator', basis: 'synthetic purchase and allocation', now });
  f.scope.registrationIds = resolution.attendees.map(a => a.registrationId);
  delete f.scope.registrationId;
  const person = structuredClone(f.native.proof.members[0]);
  person.registrationId = secondId;
  Object.assign(person.member.member, { memberId: '990002', name: secondName, phone: secondPhone });
  Object.assign(person.ticketRead.tickets[0], { memberId: '990002', userTicketId: '991002' });
  f.native.proof.members.push(person);
  const initial = { ...f.state, formClaims: [registrationId] };
  const additional = structuredClone(initial);
  for (const row of [additional.registration, additional.registration.externalOrder, additional.job, additional.job.externalOrder]) {
    Object.assign(row, { registrationId: secondId, memberName: secondName, memberPhone: secondPhone });
  }
  Object.assign(additional.registration.evidence, { studiomateMemberId: '990002', ticketId: '991002',
    confirmationCandidateId: 'synthetic-second-candidate', confirmationSolapiMessageId: 'synthetic-second-message' });
  delete additional.registration.evidence.eformsignDocumentId;
  Object.assign(additional.job, { jobId: secondId, studiomateMemberId: '990002', ticketId: '991002', mode: 'returning_member' });
  Object.assign(additional.job.ticketIssueReceipt, { memberId: '990002', ticketId: '991002' });
  additional.registration.mode = 'returning_member';
  additional.registration.steps.eformsign.status = 'not_required';
  additional.form = undefined;
  additional.formClaims = [];
  const rows = [initial, additional];
  for (const row of rows) {
    Object.assign(row.registration, { lastError: INSTRUCTOR_ORDER_JOINT_HOLD_REASON,
      orderAllocation: { resolutionKey: resolution.resolutionKey } });
    for (const source of [row.job.externalOrder, row.registration.externalOrder]) {
      Object.assign(source, { quantity: 2, totalPaidAmount: price * 2, attendeeResolutionKey: resolution.resolutionKey });
    }
  }
  f.state = { rows, ledger: { ...f.state.ledger, paymentAmount: price * 2, fingerprint: resolution.sourceFingerprint,
    reason: INSTRUCTOR_ORDER_JOINT_HOLD_REASON, registrationIds: [...f.scope.registrationIds],
    attendeeResolution: { ...resolution, status: 'blocked' }, lastObservedFingerprint: orderFingerprint(order) } };
  return f;
}

test('joint operator and normal order replay move the exact two existing attendees without new work', async () => {
  const f = jointFixture(), db = fakeDb(f);
  const snapshot = () => structuredClone(db.docs);
  const initial = snapshot();
  const run = scope => runInstructorRoundExchange({ db, scope, native: f.native, readImweb: () => f.imweb, now: () => now });
  const flags = args.filter(a => !a.startsWith('--registration-id='));
  assert.deepEqual(parseRoundExchangeArgs([...flags, '--registration-ids=' + [...f.scope.registrationIds].reverse().join(',')]).registrationIds,
    f.scope.registrationIds);
  for (const value of [
    [registrationId], [registrationId, registrationId], [...f.scope.registrationIds, 'ilr_' + 'f'.repeat(24)],
  ]) assert.throws(() => parseRoundExchangeArgs([...flags, '--registration-ids=' + value.join(',')]), { code: 'EXACT_SCOPE_REQUIRED' });
  assert.throws(() => parseRoundExchangeArgs([...args, '--registration-ids=' + f.scope.registrationIds.join(',')]), { code: 'EXACT_SCOPE_REQUIRED' });
  const preview = await run(f.scope);
  assert.equal(preview.status, 'dry_run');
  assert.equal(preview.attendeeCount, 2);
  assert.deepEqual(snapshot(), initial);
  for (const secret of [...f.scope.registrationIds, orderNo, name, phone]) assert.ok(!JSON.stringify(preview).includes(secret));
  const applyScope = { ...f.scope, apply: true, digest: preview.digest };
  f.failWriteAt = 3;
  await assert.rejects(run(applyScope), /injected transaction failure/);
  assert.deepEqual(snapshot(), initial, 'both markers roll back if the ledger cannot be written');
  f.failWriteAt = 0;
  assert.equal((await run(applyScope)).status, 'applied');
  assert.equal((await run(applyScope)).status, 'already_applied');
  assert.deepEqual([...db.docs.keys()], [...initial.keys()]);
  const ledger = db.docs.get(ledgerPath);
  assert.equal(ledger.paymentAmount, 160000);
  assert.deepEqual(ledger.attendeeResolution, initial.get(ledgerPath).attendeeResolution);
  for (const learner of ledger.jointRoundCorrection.attendees) {
    const regPath = roots.registration + '/' + learner.registrationId;
    const { roundCorrection, ...original } = db.docs.get(regPath);
    assert.deepEqual(original, initial.get(regPath));
    assert.equal(original.ticketPrice, 80000);
    assert.equal(roundCorrection.ticketId, learner.ticketId);
    assert.equal(roundCorrection.toLessonDate, toLessonDate);
    const jobPath = roots.job + '/' + learner.registrationId;
    assert.deepEqual(db.docs.get(jobPath), initial.get(jobPath));
    const formPath = roots.form + '/' + learner.registrationId;
    assert.deepEqual(db.docs.get(formPath), initial.get(formPath));
  }
  const later = new Date(+now + policy.intervalMs);
  const replay = await importInstructorOrder(db, f.imweb.order, { apply: true, now: later, tracked: true });
  assert.ok(replay.roundCorrectionVerified && resolvedPaymentMethodIssue(replay));
  assert.equal(db.docs.get(ledgerPath).jointRoundCorrection.sourceObservedAt, later.toISOString());
  for (const id of f.scope.registrationIds) assert.equal(db.docs.get(roots.registration + '/' + id).roundCorrection.sourceObservedAt, later.toISOString());
  const updated = snapshot();
  for (const dry of [false, true]) {
    const same = await importInstructorOrder(db, f.imweb.order, { apply: !dry, now: later, tracked: true });
    assert.equal(same.roundCorrectionVerified, true);
    assert.deepEqual(snapshot(), updated);
  }
  const change = structuredClone(f.imweb.order);
  change.totalRefundedPrice = 80000;
  const reviewed = await importInstructorOrder(db, change, { apply: true, now: later, tracked: true });
  assert.equal(reviewed.status, 'review_required');
  assert.equal(db.docs.get(ledgerPath).jointRoundCorrection.status, 'source_changed');
  for (const id of f.scope.registrationIds) assert.equal(db.docs.get(roots.registration + '/' + id).roundCorrection.status, 'source_changed');
  assert.equal((await importInstructorOrder(db, f.imweb.order, { apply: true, now: later, tracked: true })).status, 'review_required');
  assert.deepEqual([...db.docs.keys()], [...initial.keys()]);
});

test('Imweb automatic purchase confirmation preserves the two verified seats and exact original hash', async () => {
  const f = jointFixture(), db = fakeDb(f);
  const run = scope => runInstructorRoundExchange({ db, scope, native: f.native, readImweb: () => f.imweb, now: () => now });
  const { digest } = await run(f.scope);
  await run({ ...f.scope, apply: true, digest });
  const approved = db.docs.get(ledgerPath).jointRoundCorrection.sourceFingerprint;
  const confirmed = structuredClone(f.imweb.order);
  confirmed.orderStatus = 'CLOSED';
  confirmed.sections[0].orderSectionStatus = 'EXCHANGE_PURCHASE_CONFIRMATION';
  assert.notEqual(orderFingerprint(confirmed), approved);
  const later = new Date(+now + policy.intervalMs);
  const result = await importInstructorOrder(db, confirmed, { apply: true, now: later, tracked: true });
  assert.equal(result.roundCorrectionVerified, true);
  const ledger = db.docs.get(ledgerPath).jointRoundCorrection;
  assert.equal(ledger.status, 'verified');
  assert.equal(ledger.sourceFingerprint, approved);
  assert.equal(ledger.sourceObservedAt, later.toISOString());
  for (const id of f.scope.registrationIds) {
    const marker = db.docs.get(roots.registration + '/' + id).roundCorrection;
    assert.equal(marker.status, 'verified');
    assert.equal(marker.sourceFingerprint, approved);
    assert.equal(marker.sourceObservedAt, ledger.sourceObservedAt);
  }
  // A lifecycle label is not an exemption for an actual source mutation.
  confirmed.sections[0].sectionItems[0].qty = 1;
  assert.equal((await importInstructorOrder(db, confirmed, { apply: true, now: later, tracked: true })).status, 'review_required');
});

test('recover the exact already-reviewed lifecycle change atomically, without new jobs', async t => {
  for (const kind of ['exact', 'source-mismatch', 'unmatched-review', 'missing-marker', 'destination-conflict']) {
    await t.test(kind, async () => {
      const f = jointFixture(), db = fakeDb(f);
      const run = scope => runInstructorRoundExchange({ db, scope, native: f.native, readImweb: () => f.imweb, now: () => now });
      const { digest } = await run(f.scope);
      await run({ ...f.scope, apply: true, digest });
      const ledger = db.docs.get(ledgerPath).jointRoundCorrection;
      const confirmed = structuredClone(f.imweb.order);
      confirmed.orderStatus = 'CLOSED';
      confirmed.sections[0].orderSectionStatus = 'EXCHANGE_PURCHASE_CONFIRMATION';
      if (kind === 'source-mismatch') confirmed.totalRefundPendingPrice = 80000;
      ledger.status = 'source_changed';
      ledger.reviewSourceFingerprint = kind === 'unmatched-review' ? 'f'.repeat(64) : orderFingerprint(confirmed);
      for (const id of f.scope.registrationIds) db.docs.get(roots.registration + '/' + id).roundCorrection.status = 'source_changed';
      if (kind === 'missing-marker') delete db.docs.get(roots.registration + '/' + f.scope.registrationIds[1]).roundCorrection;
      if (kind === 'destination-conflict') db.docs.set(roots.job + '/' +
        instructorLessonRegistrationId(studioId, f.state.rows[1].registration.memberPhone, toLessonDate), { status: 'done' });
      const snapshot = structuredClone(db.docs);
      const later = new Date(+now + policy.intervalMs);
      const dry = await importInstructorOrder(db, confirmed, { apply: false, now: later, tracked: true });
      assert.deepEqual(db.docs, snapshot);
      const result = await importInstructorOrder(db, confirmed, { apply: true, now: later, tracked: true });
      if (kind !== 'exact') {
        assert.equal(dry.status, 'review_required');
        assert.equal(result.status, 'review_required');
        assert.equal(db.docs.get(ledgerPath).jointRoundCorrection.status, 'source_changed');
        return;
      }
      assert.equal(dry.lifecycleRecovery, true);
      assert.equal(result.lifecycleRecovery, true);
      assert.deepEqual([...db.docs.keys()], [...snapshot.keys()]);
      const expected = structuredClone(snapshot);
      for (const [path, key] of [
        [ledgerPath, 'jointRoundCorrection'], ...f.scope.registrationIds.map(id => [roots.registration + '/' + id, 'roundCorrection']),
      ]) {
        expected.get(path)[key].status = 'verified';
        expected.get(path)[key].sourceObservedAt = later.toISOString();
      }
      assert.deepEqual(db.docs, expected);
      assert.equal((await importInstructorOrder(db, confirmed, { apply: true, now: later, tracked: true })).roundCorrectionVerified, true);
      assert.deepEqual(db.docs, expected);
    });
  }
});

test('missing ticket, single-seat provider state, altered allocation or destination conflicts hold both', async t => {
  const checks = [
    ['one seat only', f => { f.imweb.order.sections[0].sectionItems[0].qty = 1; f.imweb.itemRead.qty = f.imweb.sectionRead.sectionItems[0].qty = 1; }, 'OFFLINE_PRODUCT_OR_DESTINATION_MISMATCH'],
    ['one proof only', f => { f.native.proof.members.pop(); }, 'NATIVE_PROOF_STALE_OR_WRONG_SCOPE'],
    ['old date still active for companion', f => { const [ticket] = f.native.proof.members[1].ticketRead.tickets;
      f.native.proof.members[1].ticketRead.tickets.push({ ...ticket, userTicketId: '991003', availabilityStartAt: fromLessonDate, expireAt: fromLessonDate }); }, 'NATIVE_ORIGIN_TICKET_STILL_PRESENT'],
    ['companion paid amount', f => { f.state.rows[1].job.ticketPrice = 160000; }, 'ORIGINAL_JOB_OR_ISSUE_RECEIPT_MISMATCH'],
    ['companion destination', f => { f.native.proof.members[1].ticketRead.tickets[0].expireAt = fromLessonDate; }, 'NATIVE_TICKET_NOT_UNIQUE_ACTIVE_ON_DESTINATION'],
    ['approval hash drift', f => { f.state.ledger.attendeeResolution.attendees[1].paidAmount = 160000; }, 'JOINT_ORDER_LEDGER_HOLD_OR_ALLOCATION_MISMATCH'],
    ['buyer ledger link drift', f => { f.state.ledger.registrationId = f.state.rows[1].registration.registrationId; }, 'JOINT_ORDER_LEDGER_HOLD_OR_ALLOCATION_MISMATCH'],
    ['source not observed', f => { f.state.ledger.lastObservedFingerprint = f.state.ledger.fingerprint; }, 'JOINT_ORDER_LEDGER_HOLD_OR_ALLOCATION_MISMATCH'],
    ['both have same native ticket', f => { f.state.rows[1].registration.evidence.ticketId = ticketId;
      f.state.rows[1].job.ticketId = f.state.rows[1].job.ticketIssueReceipt.ticketId = ticketId;
      f.native.proof.members[1].ticketRead.tickets[0].userTicketId = ticketId; }, 'JOINT_NATIVE_IDENTITIES_NOT_DISTINCT'],
    ['one store marker already present', f => { f.state.rows[1].registration.roundCorrection = null; }, 'EXISTING_CORRECTION_MISMATCH'],
  ];
  for (const [label, mutate, code] of checks) await t.test(label, () => {
    const f = jointFixture(); mutate(f);
    assert.throws(() => planJointInstructorRoundExchange(f), { code });
  });
  await t.test('companion already has a distinct destination correction', async () => {
    const f = jointFixture(), db = fakeDb(f);
    db.docs.set(roots.registration + '/ilr_' + 'f'.repeat(24),
      { studioId, memberPhone: f.state.rows[1].registration.memberPhone, roundCorrection: { toLessonDate } });
    await assert.rejects(runInstructorRoundExchange({ db, scope: f.scope, native: f.native,
      readImweb: () => f.imweb, now: () => now }), { code: 'DESTINATION_RECORD_EXISTS_OR_UNVERIFIED' });
    assert.deepEqual(db.calls[0].updates, []);
  });
});

test('loss of only the second marker or a new companion reservation invalidates the joint replay', async t => {
  for (const kind of ['lost-marker', 'new-destination']) await t.test(kind, async () => {
    const f = jointFixture(), db = fakeDb(f);
    const run = scope => runInstructorRoundExchange({ db, scope, native: f.native, readImweb: () => f.imweb, now: () => now });
    const { digest } = await run(f.scope);
    await run({ ...f.scope, apply: true, digest });
    const companion = f.state.rows[1].registration;
    if (kind === 'lost-marker') delete db.docs.get(roots.registration + '/' + companion.registrationId).roundCorrection;
    else db.docs.set(roots.job + '/' + instructorLessonRegistrationId(studioId, companion.memberPhone, toLessonDate), { status: 'done' });
    const result = await importInstructorOrder(db, f.imweb.order, { apply: true, now, tracked: true });
    assert.equal(result.status, 'review_required');
    assert.equal(db.docs.get(roots.registration + '/' + registrationId).roundCorrection.status, 'source_changed');
    assert.equal(db.docs.get(ledgerPath).jointRoundCorrection.status, 'source_changed');
  });
});

test('native proof collector admits both exact paid rows, including returning attendees, only under the explicit joint scope', () => {
  const f = jointFixture();
  const registrations = f.state.rows.map(row => row.registration);
  const allowed = () => jointRoundNativeProofScope(f.state.ledger, orderNo, f.scope.registrationIds, registrations);
  assert.equal(allowed(), true);
  for (const row of [registrations[0], registrations[1]]) {
    row.cancellation = { jobId: 'redirect' };
    assert.equal(allowed(), false);
    delete row.cancellation;
    row.evidence.newMemberSimulation = true;
    assert.equal(allowed(), false);
    delete row.evidence.newMemberSimulation;
    row.ticketPrice = 160000;
    assert.equal(allowed(), false);
    row.ticketPrice = 80000;
  }
  assert.equal(jointRoundNativeProofScope(f.state.ledger, orderNo, [registrationId], registrations), false);
  assert.equal(jointRoundNativeProofScope(f.state.ledger, orderNo, f.scope.registrationIds, registrations.slice(1)), false);
  assert.equal(jointRoundNativeProofScope(f.state.ledger, '202612090000009', f.scope.registrationIds, registrations), false);
  f.state.ledger.attendeeResolution.status = 'approved';
  assert.equal(allowed(), false);
});

function manualFixture() {
  const f = fixture(), { order, sectionRead, itemRead } = f.imweb;
  f.scope.manualApprovalId = 'Sentinel_' + 'b'.repeat(32);
  order.orderStatus = 'CLOSED';
  for (const section of [order.sections[0], sectionRead]) {
    section.orderSectionStatus = 'PURCHASE_CONFIRMATION';
    section.exchangeCount = 0;
    delete section.exchangeInfo;
  }
  for (const item of [order.sections[0].sectionItems[0], sectionRead.sectionItems[0], itemRead])
    item.productInfo.optionInfo.수강일 = '2027년 1월 9일(토)';
  Object.assign(f.state.ledger, { status: 'queued', reason: 'verified paid order', fingerprint: orderFingerprint(order) });
  Object.assign(f.state.registration, { status: 'completed', mode: 'returning_member', lastError: null,
    externalOrderReviewRequired: false, operatorChecks: { paymentConfirmed: true, seatConfirmed: true } });
  f.state.registration.steps.eformsign.status = 'not_required';
  delete f.state.registration.evidence.eformsignDocumentId;
  delete f.state.form;
  f.state.job.mode = 'returning_member';
  f.state.mirror = { ok: true, binding: { profileId: 'synthetic-profile', to: toLessonDate, price } };
  return f;
}

function seedManualMirror(db, instant = now) {
  const memberImportId = 'c'.repeat(32), bookingImportId = 'd'.repeat(32);
  db.docs.set('automationStatus/studiomate-excel-sync', { lastRunAt: instant, status: 'warning',
    sourceImportIds: [memberImportId, bookingImportId] });
  const run = { studioId, status: 'applied', importedAt: instant, rowCount: 7 };
  db.docs.set('sourceImports/' + memberImportId, { ...run, sourceKind: 'studiomate_member_excel' });
  db.docs.set('sourceImports/' + bookingImportId, { ...run, sourceKind: 'studiomate_reservation_excel',
    sourceFileName: '예약내역_2027-01-08_2027-01-11-ab0.xlsx' });
  db.docs.set('memberProfiles/synthetic-profile', { studioId, name, phone, studiomateMemberId: memberId,
    syncedAt: new Date(+instant - 24 * 60 * 60_000), activeTickets: [{ name: ticketName, status: '사용예정', availableFrom: toLessonDate,
      expiresAt: toLessonDate, userTicketId: '', paymentAmount: 80000 }] });
}

const automationId = 'studiomate-excel-sync';
const syncPath = 'automationStatus/' + automationId;
const runId = '2026-12-09T11-38-00-000Z-run-apply';
const healthCheck = (db, status, observedRunId = runId) => recordAutomationStatus(db, {
  automationId, observedRunId, status, runId: 'health_quick', lastResult: 'Health observation',
  lastRunAt: now.toISOString(), warnings: ['synthetic finding'],
});

test('health observation preserves the applied Excel run and the next ordinary order scan verifies the correction', async () => {
  const f = manualFixture(), db = fakeDb(f);
  seedManualMirror(db, new Date(+now - 22 * 60_000));
  Object.assign(db.docs.get(syncPath), { runId, status: 'healthy' });
  const before = structuredClone(db.docs.get(syncPath));
  const run = scope => runInstructorRoundExchange({ db, scope, native: f.native, readImweb: () => f.imweb, now: () => now });
  const dry = await run(f.scope);
  await run({ ...f.scope, apply: true, digest: dry.digest });
  await healthCheck(db, 'warning');
  const after = db.docs.get(syncPath);
  assert.equal(after.status, 'warning');
  assert.deepEqual(after.warnings, ['synthetic finding']);
  for (const field of ['runId', 'lastRunAt', 'sourceImportIds']) assert.deepEqual(after[field], before[field]);
  const later = new Date(+now + 11 * 60_000);
  const result = await importInstructorOrder(db, f.imweb.order, { apply: true, now: later, tracked: true });
  assert.equal(result.roundCorrectionVerified, true);
  for (const key of [roots.registration + '/' + registrationId, ledgerPath]) {
    assert.equal(db.docs.get(key).roundCorrection.sourceObservedAt, later.toISOString());
  }
  const expired = new Date(+before.lastRunAt + 95 * 60_000 + 1);
  assert.equal((await importInstructorOrder(db, f.imweb.order, { apply: true, now: expired, tracked: true })).status, 'review_required');
});

test('health check cannot overwrite a different run, create source evidence or revive failed imports', async () => {
  const f = manualFixture(), db = fakeDb(f);
  await healthCheck(db, 'healthy');
  assert.equal(db.docs.has(syncPath), false);
  seedManualMirror(db);
  const sync = db.docs.get(syncPath);
  Object.assign(sync, { runId, status: 'healthy' });
  const before = structuredClone(sync);
  for (const missingOrOlder of ['', '2026-12-09T10-35-00-000Z-run-apply']) {
    await healthCheck(db, 'failed', missingOrOlder);
    assert.deepEqual(db.docs.get(syncPath), before);
  }
  await healthCheck(db, 'failed');
  assert.equal(db.docs.get(syncPath).status, 'failed');
  await healthCheck(db, 'healthy');
  assert.equal(db.docs.get(syncPath).status, 'failed');
  const nextRunId = '2026-12-09T12-40-00-000Z-run-apply';
  await recordAutomationStatus(db, { automationId, status: 'healthy', runId: nextRunId, sourceImportIds: [] });
  assert.equal(db.docs.get(syncPath).runId, nextRunId);
  assert.equal(db.docs.get(syncPath).status, 'healthy');
  await healthCheck(db, 'warning', nextRunId);
  assert.deepEqual(db.docs.get(syncPath).sourceImportIds, []);
  await assert.rejects(runInstructorRoundExchange({ db, scope: f.scope, native: f.native,
    readImweb: () => f.imweb, now: () => now }), /MANUAL_DESTINATION_NOT_CONFIRMED_IN_CURRENT_MIRROR/);
});

test('no-exchange operator and ordinary replay preserve one original payment, receipt, notice and exact record date', async () => {
  const f = manualFixture(), db = fakeDb(f);
  seedManualMirror(db);
  const original = structuredClone(db.docs);
  const run = scope => runInstructorRoundExchange({ db, scope, native: f.native, readImweb: () => f.imweb, now: () => now });
  assert.equal(parseRoundExchangeArgs([...args, '--manual-approval-id=' + f.scope.manualApprovalId]).manualApprovalId, f.scope.manualApprovalId);
  assert.equal(manualRoundNativeProofScope(f.state.ledger, orderNo, f.state.registration), true);
  const dry = await run(f.scope);
  assert.equal(dry.status, 'dry_run');
  assert.deepEqual(db.docs, original);
  const scope = { ...f.scope, apply: true, digest: dry.digest };
  f.failWriteAt = 2;
  await assert.rejects(run(scope), /injected transaction failure/);
  assert.deepEqual(db.docs, original);
  f.failWriteAt = 0;
  assert.equal((await run(scope)).status, 'applied');
  assert.equal((await run(scope)).status, 'already_applied');
  assert.deepEqual([...db.docs.keys()], [...original.keys()]);
  const registrationPath = roots.registration + '/' + registrationId;
  const { roundCorrection: marker, ...r } = db.docs.get(registrationPath);
  const { roundCorrection: orderMarker, ...l } = db.docs.get(ledgerPath);
  assert.deepEqual(r, original.get(registrationPath));
  assert.deepEqual(l, original.get(ledgerPath));
  assert.deepEqual(orderMarker, marker);
  assert.equal(marker.basis, VERIFIED_MANUAL_ROUND_BASIS);
  assert.ok(!JSON.stringify(marker).includes(f.scope.manualApprovalId));
  assert.deepEqual(db.docs.get(roots.job + '/' + registrationId), original.get(roots.job + '/' + registrationId));
  const later = new Date('2027-02-01T04:00:00.000Z');
  // The historical source date is past. The watch still uses the destination and never asks for a second issuance.
  seedManualMirror(db, later);
  const replay = await importInstructorOrder(db, f.imweb.order, { apply: true, now: later, tracked: true });
  assert.equal(replay.roundCorrectionVerified, true);
  assert.equal(replay.roundCorrectionWatchDate, toLessonDate);
  assert.equal(db.docs.get(ledgerPath).roundCorrection.sourceObservedAt, later.toISOString());
  const refunded = structuredClone(f.imweb.order);
  refunded.totalRefundedPrice = price;
  assert.equal((await importInstructorOrder(db, refunded, { apply: true, now: later, tracked: true })).status, 'review_required');
  assert.equal(db.docs.get(registrationPath).roundCorrection.status, 'source_changed');
  assert.equal(db.docs.get(ledgerPath).roundCorrection.status, 'source_changed');
  assert.equal(db.docs.get(ledgerPath).fingerprint, orderFingerprint(f.imweb.order), 'retain original paid source');
  assert.deepEqual([...db.docs.keys()], [...original.keys()]);
});

test('normal scan discovers a manual correction after the earlier order is out of both cache and recent list', async t => {
  const f = manualFixture(), db = fakeDb(f);
  seedManualMirror(db);
  const run = scope => runInstructorRoundExchange({ db, scope, native: f.native, readImweb: () => f.imweb, now: () => now });
  const dry = await run(f.scope);
  await run({ ...f.scope, apply: true, digest: dry.digest });
  const later = new Date('2027-02-01T04:00:00.000Z');
  seedManualMirror(db, later);
  t.mock.timers.enable({ apis: ['Date'], now: later });
  const base = await mkdtemp(path.join(os.tmpdir(), 'manual-order-watch-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  await writeFile(path.join(base, 'state.json'), JSON.stringify({ fingerprints: { [orderNo]: orderFingerprint(f.imweb.order) },
    watch: {}, issues: {} }), { mode: 0o600 });
  const read = (...[args]) => {
    if (args[0] === 'config') return { resolved_profile: { site_code: policy.siteCode, unit_code: policy.unitCode } };
    if (args[1] === 'list') return { data: { currentPage: 1, totalPage: 0, totalCount: 0, list: [] } };
    assert.deepEqual(args, ['order', 'get', orderNo]);
    return { data: f.imweb.order };
  };
  const summary = await syncImwebInstructorOrders(db, { apply: true, stateDir: base, read,
    recordStatus: async () => {}, attention: async () => assert.fail(), notify: async () => assert.fail() });
  assert.equal(summary.items[0]?.roundCorrectionVerified, true);
  assert.equal(db.docs.get(ledgerPath).roundCorrection.sourceObservedAt, later.toISOString());
  const cached = JSON.parse(await readFile(path.join(base, 'state.json'), 'utf8'));
  assert.ok(cached.watch[orderNo] >= Date.parse(toLessonDate));
});

test('manual correction stops on exchange, missing mirror, pre-existing native origin booking or competing destination', async t => {
  for (const name of ['exchange', 'later ticket', 'no mirror', 'origin booking', 'same destination', 'missing approval']) await t.test(name, async () => {
    const f = manualFixture(), db = fakeDb(f);
    seedManualMirror(db);
    let code;
    if (name === 'exchange') { f.imweb.sectionRead.exchangeCount = 1; code = 'ORIGINAL_PAID_ORDER_NOT_UNCHANGED'; }
    if (name === 'later ticket') { f.native.proof.members[0].ticketRead.tickets[0].userTicketId = '98999'; code = 'NATIVE_TICKET_NOT_UNIQUE_ACTIVE_ON_DESTINATION'; }
    if (name === 'no mirror') { db.docs.delete('memberProfiles/synthetic-profile'); code = 'MANUAL_DESTINATION_NOT_CONFIRMED_IN_CURRENT_MIRROR'; }
    if (name === 'origin booking') {
      db.docs.set('bookings/synthetic-old', { studioId, lectureDate: fromLessonDate, memberId, appStatus: 'reserved' });
      code = 'MANUAL_DESTINATION_NOT_CONFIRMED_IN_CURRENT_MIRROR';
    }
    if (name === 'same destination') { db.docs.set(roots.registration + '/' + destinationId, {});
      code = 'DESTINATION_RECORD_EXISTS_OR_UNVERIFIED'; }
    if (name === 'missing approval') { delete f.scope.manualApprovalId; code = 'ORDER_NOT_CLEAN_COMPLETED_OFFLINE_EXCHANGE'; }
    await assert.rejects(runInstructorRoundExchange({ db, scope: f.scope, native: f.native, readImweb: () => f.imweb, now: () => now }), { code });
    assert.ok(db.calls.every(c => !c.updates.length));
  });
});
