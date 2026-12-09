import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { reportInstructorSignatureReminder } from '../lib/instructor-signature-reminder-alerts.mjs';
import { MEMBER_SMS_PROVIDER_POLICY } from '../lib/member-sms-solapi.mjs';
import { deliverAutomationReport, reportMessageId } from '../../firebase/kangsain-functions/macmini-studiomate/automation-report-delivery.mjs';

const documentId = 'a'.repeat(32);
const anotherDocumentId = 'b'.repeat(32);
const review = { status: 'review', stage: 'preclaim', reason: 'source_or_claim_unverified',
  sourceCode: 'instructor_reminder_native_identity_unverified', jobId: 'synthetic-registration' };
const success = { status: 0, stdout: JSON.stringify({ ok: true, messageId: 'synthetic-fake-gmail-receipt' }) };
const accepted = {
  status: 'accepted', documentId, provider: 'solapi', deliveryStatus: 'not_verified',
  providerMessageId: `M${'1'.repeat(30)}`, providerGroupId: `G${'1'.repeat(30)}`,
};
accepted.providerReceipt = { policy: MEMBER_SMS_PROVIDER_POLICY, actionKey: `instructor_signature_reminder_${documentId}`,
  messageId: accepted.providerMessageId, groupId: accepted.providerGroupId, statusCode: '2000',
  recipientHash: 'c'.repeat(64), contentHash: 'd'.repeat(64) };

function fixture(t) {
  const automationRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'instructor-reminder-alerts-'));
  t.after(() => fs.rmSync(automationRoot, { recursive: true, force: true }));
  const directory = path.join(automationRoot, 'automation/state/instructor-signature-reminder-alerts');
  const sent = [];
  const run = (reminder = review, options = {}) => reportInstructorSignatureReminder({
    reminder, documentId, automationRoot, send: event => { sent.push(event); return success; }, ...options,
  });
  return { run, sent, automationRoot, directory };
}

test('an identical RFC Message-ID does not suppress sends when the Sent search does not find it', async () => {
  const messageId = reportMessageId('a'.repeat(64));
  const posts = [];
  const gmailFetch = async (url, options) => {
    if (!options) {
      assert.match(decodeURIComponent(url), /in:sent rfc822msgid:automation-/);
      return { messages: [] };
    }
    assert.match(url, /\/send$/);
    posts.push(options);
    return { id: `synthetic-${posts.length}` };
  };
  for (let i = 0; i < 2; i += 1) await deliverAutomationReport({ gmailFetch, raw: 'synthetic', messageId });
  assert.equal(posts.length, 2);
});

test('nine observed reviews and a registration alias submit one report and retain only private hashes and statuses', async t => {
  const { run, sent, directory } = fixture(t);
  for (let i = 0; i < 9; i += 1) {
    assert.equal(await run({ ...review, jobId: `synthetic-alias-${i}`, documentId: i ? documentId : undefined,
      stage: ' PRECLAIM ', reason: ' Source-Or-Claim Unverified ',
      sourceCode: ' Instructor-Reminder-Native-Identity-Unverified ' }), i ? 'deduplicated' : 'confirmed');
  }
  assert.equal(sent.length, 1);
  assert.match(sent[0].eventId, /^[0-9a-f]{64}$/);
  assert.equal(sent[0].sourceCode, review.sourceCode);
  const files = fs.readdirSync(directory);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[a-f0-9]{64}\.json$/);
  const file = path.join(directory, files[0]);
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|synthetic|source_or_claim|native_identity|@|receipt/);
  assert.equal(fs.statSync(directory).mode & 0o777, 0o700);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a new reason, stage, source code or document opens its own incident without resetting the original', async t => {
  const { run, sent } = fixture(t);
  assert.equal(await run(), 'confirmed');
  assert.equal(await run({ ...review, reason: 'live_reader_unavailable' }), 'confirmed');
  assert.equal(await run({ ...review, stage: 'postclaim' }), 'confirmed');
  assert.equal(await run({ ...review, sourceCode: 'INSTRUCTOR_ORDER_PAYMENT_UNVERIFIED' }), 'confirmed');
  assert.equal(await run(review, { documentId: anotherDocumentId }), 'confirmed');
  assert.equal(await run(), 'deduplicated');
  assert.equal(new Set(sent.map(row => row.eventId)).size, 5);
});

test('only a verified acceptance for the exact document reports recovery, once, and permits a fresh incident', async t => {
  const { run, sent } = fixture(t);
  assert.equal(await run(accepted), 'ignored');
  assert.equal(await run(), 'confirmed');
  assert.equal(await run(review, { documentId: anotherDocumentId }), 'confirmed');
  for (const skipped of [
    { status: 'deferred', reason: 'native_browser_busy' }, { status: 'deferred', reason: 'quiet_hours' },
    { status: 'skipped', reason: 'reminder_already_recorded' }, { status: 'dry_run' }, { status: 'unknown' },
  ]) assert.equal(await run({ ...accepted, ...skipped }), 'ignored');
  assert.equal(await run({ ...accepted, documentId: anotherDocumentId }), 'identity_unverified');
  assert.equal(await run({ ...accepted, documentId: undefined }), 'recovery_unverified');
  assert.equal(await run({ ...accepted, providerReceipt: { ...accepted.providerReceipt, actionKey: 'different-document' } }), 'recovery_unverified');
  assert.equal(await run({ ...accepted, provider: undefined, smsId: 123 }), 'recovery_unverified');
  assert.equal(await run(), 'deduplicated');
  assert.equal(await run(accepted), 'confirmed');
  assert.equal(await run({ ...accepted, jobId: 'another-registration' }), 'deduplicated');
  assert.equal(await run(), 'confirmed');
  assert.equal(await run(review, { documentId: anotherDocumentId }), 'deduplicated');
  assert.deepEqual(sent.map(row => row.recovery), [false, false, true, false]);
  assert.equal(new Set(sent.map(row => row.eventId)).size, 4);
});

test('a positive no-child spawn failure is not confirmed and can retry the same report ID', async t => {
  const { run, sent } = fixture(t);
  assert.equal(await run(review, { send: event => {
    sent.push(event);
    return { status: null, pid: 0, error: { code: 'ENOENT' } };
  } }), 'not_started');
  assert.equal(await run(), 'confirmed');
  assert.equal(await run(), 'deduplicated');
  assert.equal(sent.length, 2);
  assert.equal(sent[0].eventId, sent[1].eventId);
});

test('the private claim exists before the sender starts and survives a lost receipt', async t => {
  const { run, sent, directory } = fixture(t);
  await run(review, { send: () => {
    const file = fs.readdirSync(directory).find(name => name.endsWith('.json'));
    sent.push(JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')));
    throw Error('synthetic lost receipt');
  } });
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.values(sent[0].incidents), ['unconfirmed']);
  assert.equal(await run(), 'unconfirmed');
  assert.equal(sent.length, 1);
});

test('an ambiguous timeout, failed exit or malformed/no receipt never submits that event again', async t => {
  const { run, sent } = fixture(t);
  const ambiguous = [
    { status: null, pid: 100, signal: 'SIGTERM', error: { code: 'ETIMEDOUT' } },
    { status: 1, pid: 100 },
    { status: 0, stdout: '{bad JSON}' },
    { status: 0, stdout: '{"ok":true,"notFound":true}' },
    { status: 0, stdout: '{"ok":true,"messageId":""}' },
    { status: 0, signal: 'SIGTERM', stdout: success.stdout },
  ];
  for (const [index, outcome] of ambiguous.entries()) {
    const reminder = { ...review, reason: `synthetic_reason_${index}` };
    assert.equal(await run(reminder, { send: () => outcome }), 'unconfirmed');
    assert.equal(await run(reminder), 'unconfirmed');
  }
  assert.equal(await run(review, { send: () => { throw Error('unknown synthetic failure'); } }), 'unconfirmed');
  assert.equal(await run(), 'unconfirmed');
  assert.equal(await run(accepted, { send: () => ({ status: 1 }) }), 'unconfirmed');
  assert.equal(await run(accepted), 'unconfirmed');
  assert.equal(sent.length, 0);
});

test('simultaneous observations cannot launch two children for one incident', async t => {
  const { run, sent } = fixture(t);
  const outcomes = await Promise.all(Array.from({ length: 9 }, () => run()));
  assert.equal(outcomes.filter(outcome => outcome === 'confirmed').length, 1);
  assert.equal(await run(), 'deduplicated');
  assert.equal(sent.length, 1);
});

test('mismatched document evidence, unsafe state and corrupted state fail closed', async t => {
  const { run, sent, directory, automationRoot } = fixture(t);
  assert.equal(await run({ ...review, documentId: anotherDocumentId }), 'identity_unverified');
  assert.equal(await run(review, { documentId: '' }), 'identity_unverified');
  assert.equal(await run({ ...review, reason: 'not a code: personal data' }), 'incident_unverified');
  assert.equal(await run({ status: 'deferred', reason: 'native_browser_busy' }), 'ignored');
  assert.deepEqual(fs.readdirSync(automationRoot), []);
  assert.equal(await run(), 'confirmed');
  const file = path.join(directory, fs.readdirSync(directory)[0]);
  fs.chmodSync(file, 0o644);
  assert.equal(await run(), 'state_unavailable');
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(file, 'corrupted');
  assert.equal(await run(), 'state_unavailable');
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(directory, 'nonexistent'), file);
  assert.equal(await run(), 'state_unavailable');
  assert.equal(sent.length, 1);
});
