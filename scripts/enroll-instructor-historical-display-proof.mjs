#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  historicalDisplayBinding, historicalDisplayOrderNumber, HISTORICAL_DISPLAY_PROOF_SOURCE,
  MAX_HISTORICAL_DISPLAY_PROOF_AGE_MS,
} from '../firebase/kangsain-functions/functions/src/instructorLessonRegistration/historicalReviewDisplay.ts';
import { createLiveReader } from '../services/archivepilates-mcp/src/live-browser.mjs';
import { readImwebOrder } from './lib/imweb-instructor-orders.mjs';
import { classifyInstructorOrderHealthHolds } from './lib/instructor-order-health-holds.mjs';
import { historicalDisplayProofRef } from './lib/instructor-order-display-proof.mjs';
import { INSTRUCTOR_ORDER_JOINT_HOLD_REASON as hold, orderLedgerId } from './lib/imweb-instructor-order-policy.mjs';
import { makeLessonVideoSolapiRequest } from './lib/lesson-video-notice-solapi.mjs';

const studio = '5330', date = '2026-11-29', project = 'archive-pilates';
const template = 'KA01TP2608241233353269Jgtoiwnzi6';
const account = 'archive-codex-operator@archive-pilates.iam.gserviceaccount.com';
const require = createRequire(new URL('../firebase/kangsain-functions/functions/package.json', import.meta.url));
const admin = require('firebase-admin');
const root = new URL('../', import.meta.url);
const clock = Date.now;
const phone = value => String(value || '').replace(/\D/g, '').replace(/^8210/, '010');
const kstDay = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
let stage = 'operator_scope';
let app;
let reader;

async function run() {
  assert(process.argv.length === 3 && ['--dry-run', '--apply'].includes(process.argv[2]));
  assert(process.env.GCLOUD_PROJECT === project && !process.env.FIRESTORE_EMULATOR_HOST && kstDay(new Date()) === '2026-12-07');
  const apply = process.argv[2] === '--apply';
  if (apply) {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    assert(git('branch', '--show-current') === 'main' && git('rev-parse', 'HEAD') === git('rev-parse', 'origin/main')
      && git('status', '--porcelain') === '');
  }
  const adcPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  assert.equal(adcPath, '/Users/archivepilates/archive-automation/secrets/google/archive-codex-operator.json');
  const credentials = require(adcPath);
  assert(credentials.project_id === project && credentials.client_email === account);
  app = admin.initializeApp({ credential: admin.credential.cert(credentials), projectId: project });
  const db = app.firestore();
  const proofRef = historicalDisplayProofRef(db);
  const weekScope = db.collection('instructorLessonRegistrations').where('studioId', '==', studio).where('lessonDate', '==', date).limit(101);
  stage = 'source_scope';
  const [existing, registrations] = await Promise.all([proofRef.get(), weekScope.get()]);
  assert(!existing.exists && registrations.size < 101);
  const rows = registrations.docs.filter(row => row.get('status') === 'action_required');
  assert(rows.length === 4 && rows.every(row => row.get('lastError') === hold));
  const candidates = rows.filter(row => historicalDisplayOrderNumber(row.id, row.data(), studio));
  assert(candidates.length === 3 && rows.filter(row => row.get('steps.memo.status') === 'review_required').length === 1);
  const orders = [...new Set(rows.map(row => row.get('externalOrder.orderNo')))];
  assert(orders.length === 2 && orders.every(id => /^\d{15}$/.test(id)));
  const currentLedgers = await db.getAll(...orders.map(id => db.doc(`imwebInstructorLessonOrders/${orderLedgerId(id)}`)));
  const ledgerByOrder = new Map(currentLedgers.map((doc, i) => [orders[i], doc.data()]));
  const provider = makeLessonVideoSolapiRequest();
  reader = createLiveReader();
  const bindings = [];
  for (const doc of candidates) {
    const row = doc.data(), order = row.externalOrder.orderNo, ledger = ledgerByOrder.get(order);
    stage = 'registration_binding';
    const binding = historicalDisplayBinding(doc.id, row, ledger, studio, kstDay(new Date()));
    assert(binding);
    const [job, prior, confirmation, send] = await db.getAll(
      db.doc(`studiomateInstructorLessonJobs/${doc.id}`),
      db.doc(`workLanes/instructor-lesson-registration/reports/purchase-confirmation-${order}-v1`),
      db.doc(`alimtalkCandidates/${row.evidence.confirmationCandidateId}`),
      db.doc(`alimtalkSends/${row.evidence.confirmationCandidateId}`),
    );
    const original = prior.get('evidence')?.filter(evidence => evidence.registrationId === doc.id) || [];
    assert(original.length <= 1);
    const ticketIds = new Set([row.evidence.ticketId, job.get('ticketId'), original[0]?.ticketId].filter(Boolean).map(String));
    const ticket = [...ticketIds][0];
    assert(ticketIds.size === 1 && /^[1-9]\d*$/.test(ticket));
    const memberId = row.evidence.studiomateMemberId;
    const recipient = phone(row.memberPhone);
    assert(/^010\d{8}$/.test(recipient) && confirmation.get('status') === 'sent'
      && confirmation.get('payload.registrationId') === doc.id && phone(confirmation.get('memberPhone')) === recipient
      && send.get('status') === 'done' && send.get('templateCode') === template
      && send.get('solapiMessageId') === row.evidence.confirmationSolapiMessageId);
    stage = 'native_attendance';
    const history = await reader.getBookings({ memberId, name: row.memberName, phone: recipient }, { startDate: date, endDate: date });
    const attended = history.records.filter(b => b.lectureDate === date && b.userTicketId === ticket
      && b.sourceStatus === 'attendance' && b.lessonType === 'group');
    assert(history.coverage?.complete === true && attended.length === 2
      && new Set(attended.map(b => b.bookingId)).size === 2 && new Set(attended.map(b => b.startAt)).size === 2);
    stage = 'provider_delivery';
    const messageId = row.evidence.confirmationSolapiMessageId;
    const result = await provider('/messages/v4/list?' + new URLSearchParams({ messageId, limit: '5' }), 'GET', undefined, { retryRead: false });
    const messages = Object.values(result.messageList || {});
    const message = messages[0];
    assert(!result.nextKey && messages.length === 1 && message.messageId === messageId && phone(message.to) === recipient
      && message.status === 'COMPLETE' && String(message.statusCode) === '4000' && message.kakaoOptions?.templateId === template);
    bindings.push(binding);
  }
  await reader.close();
  reader = null;

  stage = 'fresh_order_classification';
  const attemptedAt = clock(), observed = [];
  await classifyInstructorOrderHealthHolds(db, {
    issues: Object.fromEntries(orders.map(id => [id, hold])),
    fingerprints: Object.fromEntries(orders.map(id => [id, ledgerByOrder.get(id)?.lastObservedFingerprint])),
    watch: {}, scannedOrderNos: new Set(), readOrder: readImwebOrder,
    onDisplayVerified: proof => observed.push(proof),
  });
  assert(observed.length === 3 && new Set(observed.map(row => row.binding)).size === bindings.length
    && observed.every(row => bindings.includes(row.binding)));
  if (!apply) {
    console.log(JSON.stringify({ readOnly: true, rawReview: 4, addressReview: 1, verifiedAttendanceAndDelivery: 3, orderSources: 2 }));
    return;
  }
  stage = 'display_enrollment';
  const earliest = Math.min(...observed.map(row => row.checkedAt));
  const proof = {
    version: 1, studioId: studio, status: 'verified', source: HISTORICAL_DISPLAY_PROOF_SOURCE,
    checkedAt: new Date(earliest).toISOString(),
    expiresAt: new Date(earliest + MAX_HISTORICAL_DISPLAY_PROOF_AGE_MS).toISOString(),
    lastAttemptAt: new Date(attemptedAt).toISOString(),
    completionBindings: bindings.sort(), bindings,
  };
  await db.runTransaction(async tx => {
    const [current, ...checks] = await tx.getAll(proofRef, ...rows.map(row => row.ref), ...currentLedgers.map(row => row.ref));
    assert(!current.exists && clock() - earliest < 60_000);
    assert([...rows, ...currentLedgers].every((doc, i) => doc.updateTime.isEqual(checks[i].updateTime)));
    tx.create(proofRef, proof);
  }, { maxAttempts: 1 });
  stage = 'readback';
  const [after, ...retained] = await db.getAll(proofRef, ...rows.map(row => row.ref));
  assert(after.get('bindings')?.length === 3 && after.get('status') === 'verified');
  assert(rows.every((row, i) => row.updateTime.isEqual(retained[i].updateTime) && retained[i].get('status') === 'action_required'));
  console.log(JSON.stringify({ seeded: true, projected: 3, addressReview: 1, rawReview: 4, otherWrites: 0 }));
}

try { await run(); }
catch (e) {
  const reason = typeof e.code === 'string' && /^[A-Z_]+$/.test(e.code) ? e.code : null;
  console.error(JSON.stringify({ stopped: true, stage, reason, retry: false }));
  process.exitCode = 1;
} finally {
  try { await reader?.close(); } finally { await app?.delete(); }
}
