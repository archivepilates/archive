import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canAutoRetryQueueDocument } from '../lib/system-health-queue-policy.mjs';
import { refreshReceipt, finishNotificationRefresh, recoverNotificationResults,
  isNotificationRefresh } from '../lib/notification-refresh-receipts.mjs';
import { compareImport, gapReadbackStatus, pendingGapReadback } from '../lib/notification-gap-readback.mjs';
import { notificationReadDelay } from '../observe-studiomate-notifications.mjs';

const id = 'studiomate_notification_' + 'a'.repeat(64);
const claim = { seconds: 1797433214, nanoseconds: 123456000 };
const failed = { exitCode: 1, stdout: { status: 'failed', ok: false, mode: 'apply',
  notificationRefresh: true, source: 'studiomate_notification_refresh', skippedImports: 'download failure',
  steps: [{ name: 'download', stderr: 'private-fixture' }], sourceImportIds: [] } };

function fixture(t) {
  const previous = process.env.HOME;
  const home = mkdtempSync(path.join(realpathSync(os.tmpdir()), 'notification-recovery-'));
  process.env.HOME = home;
  t.after(() => { process.env.HOME = previous; rmSync(home, { recursive: true, force: true }); });
  const state = path.join(home, 'archive-automation/automation/state');
  mkdirSync(state, { recursive: true });
  const dir = path.join(state, 'notification-refresh-results');
  const data = { requestMode: 'emergency_excel', status: 'running', studioId: '5330',
    source: 'studiomate-notification-hints-v1', requestedByUid: 'macmini-notification-observer',
    holdingNotificationEnabled: false, notificationIsExecutionAuthority: false, claimedBy: os.hostname(),
    progressPercent: 15 };
  const ref = { id };
  const db = {
    writes: 0, clock: { ...claim },
    collection(name) {
      assert.equal(name, 'adminSyncRequests');
      return { doc(key) { assert.equal(key, id); return ref; } };
    },
    async runTransaction(fn) {
      if (db.fail === 'before') throw Error('disconnected');
      const result = await fn({
        get: async r => { assert.equal(r, ref); return { exists: true, data: () => data, updateTime: db.clock }; },
        update(r, patch) { assert.equal(r, ref); db.writes++; Object.assign(data, patch); db.clock.nanoseconds++; },
      });
      if (db.fail === 'after') throw Error('lost ack');
      return result;
    },
  };
  return { state, dir, data, db };
}

for (const stage of ['before', 'after']) test('lost terminal write ' + stage + ' commit: settle once without replay', async t => {
  const { db, data, dir } = fixture(t);
  db.fail = stage;
  await assert.rejects(finishNotificationRefresh(db, refreshReceipt(id, claim, failed)));
  const file = path.join(dir, readdirSync(dir)[0]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /private-fixture|stderr|command/);
  db.fail = null;
  await recoverNotificationResults(db);
  await recoverNotificationResults(db);
  assert.equal(db.writes, 1);
  assert.equal(data.status, 'error');
  assert.equal(data.result.reason, 'download');
  assert.deepEqual(readdirSync(dir), []);
});

test('unacknowledged successful import keeps success and source IDs, not a second execution', async t => {
  const { db, data } = fixture(t);
  const ids = ['b'.repeat(32)];
  const note = refreshReceipt(id, claim, { exitCode: 0,
    stdout: { ...failed.stdout, status: 'success', ok: true, sourceImportIds: ids } });
  db.fail = 'before';
  await assert.rejects(finishNotificationRefresh(db, note));
  db.fail = null;
  await recoverNotificationResults(db);
  assert.equal(data.status, 'success');
  assert.deepEqual(data.result.sourceImportIds, ids);
  assert.equal(db.writes, 1);
});

test('never update a replaced attempt or a contract, foreign or unrelated request', async t => {
  const { db, data } = fixture(t);
  const note = refreshReceipt(id, claim, failed);
  db.clock.nanoseconds++;
  assert.equal(await finishNotificationRefresh(db, note), 'changed');
  await recoverNotificationResults(db);
  assert.equal(db.writes, 0);
  for (const override of [{ studioId: '1' }, { requestMode: 'membership_contract_readback' },
    { notificationIsExecutionAuthority: true }, { holdingNotificationEnabled: true }, { source: 'manual' }]) {
    assert.equal(isNotificationRefresh(id, { ...data, ...override }), false);
  }
  assert.equal(isNotificationRefresh('manual', data), false);
  data.updatedAt = new Date(Date.now() - 7200000);
  assert.equal(canAutoRetryQueueDocument('adminSyncRequests', data), false);
  assert.equal(canAutoRetryQueueDocument('adminSyncRequests', { ...data, source: 'manual' }), true);
});

test('busy requeues only if explicitly deferred before work; partial or malformed is never success', async t => {
  const { db, data } = fixture(t);
  const busy = { exitCode: 0, stdout: { ok: true, status: 'deferred', skipped: 'excel_sync_already_running' } };
  assert.equal(refreshReceipt(id, claim, { ...busy, exitCode: 1 }).outcome, 'failed');
  assert.equal(refreshReceipt(id, claim, { exitCode: 0, stdout: { ok: true, status: 'success' } }).outcome, 'failed');
  assert.equal(refreshReceipt(id, claim, { exitCode: 0, stdout: { ...failed.stdout, ok: true, status: 'partial' } }).outcome, 'partial');
  await finishNotificationRefresh(db, refreshReceipt(id, claim, busy));
  assert.equal(data.status, 'pending');
  assert.equal(data.completedAt, undefined);
});

test('repeated live failures back off, never delay first healthy poll or replay a future clock', () => {
  const now = Date.now();
  const stalled = { lastOutcome: 'read_failure', lastRunFinishedAt: new Date(now).toISOString() };
  for (const [n, seconds] of [[1,0], [2,0], [3,120], [4,240], [5,300], [150,300]]) {
    const health = { ...stalled, consecutiveFailures: n };
    assert.equal(notificationReadDelay(health, now), seconds * 1000);
    assert.equal(notificationReadDelay(health, now + 300000), 0);
    assert.equal(notificationReadDelay(health, now - 1), 0);
    assert.equal(notificationReadDelay({ ...health, lastOutcome: 'success' }, now), 0);
  }
});

test('one readback for a recovered gap, never mistake an old report for this gap', t => {
  const { state } = fixture(t);
  const dir = path.join(state, 'reports');
  mkdirSync(dir);
  const now = Date.now();
  const lastRecoveredGap = { lastSuccessAt: null, firstFailureAt: new Date(now - 10000).toISOString(),
    recoveredAt: new Date(now - 5000).toISOString() };
  assert.equal(pendingGapReadback(dir, now), null);
  writeFileSync(path.join(state, 'studiomate-notification-ingress.json'), JSON.stringify({ lastRecoveredGap }));
  assert.deepEqual(pendingGapReadback(dir, now), lastRecoveredGap);
  assert.equal(pendingGapReadback(dir, now + 86400000), null);
  writeFileSync(path.join(dir, 'test-run-apply.json'), JSON.stringify({ gapReadback: { ...lastRecoveredGap, status: 'incomplete' } }));
  assert.deepEqual(pendingGapReadback(dir, now), lastRecoveredGap);
  writeFileSync(path.join(dir, 'test-run-apply.json'), JSON.stringify({ gapReadback: lastRecoveredGap }));
  assert.equal(pendingGapReadback(dir, now), null);
});

test('two outages before a successful export share one snapshot, even after an incomplete comparison', t => {
  const { state, dir } = fixture(t);
  mkdirSync(dir);
  const now = Date.now();
  const gap = dt => ({ lastSuccessAt: null, firstFailureAt: new Date(now - dt - 30000).toISOString(),
    recoveredAt: new Date(now - dt).toISOString() });
  const a = gap(600000), b = gap(60000);
  writeFileSync(path.join(state, 'studiomate-notification-ingress.json'), JSON.stringify({
    recentRecoveredGaps: [gap(86400000), { ...a, payload: 'private' }, b], lastRecoveredGap: b,
  }));
  const report = (key, value) => writeFileSync(path.join(dir, key + '-run-apply.json'), JSON.stringify({ gapReadback: value }));
  report('1', { ...a, status: 'incomplete' });
  const next = pendingGapReadback(dir, now);
  assert.deepEqual(next, { ...b, coveredGaps: [a, b] });
  report('2', { ...b, status: 'planned_rows_matched' });
  assert.deepEqual(pendingGapReadback(dir, now), a);
  report('3', { ...next, status: 'review' });
  assert.equal(pendingGapReadback(dir, now), null);
});

test('incomplete or mismatched post-import reads cannot give a clean gap verdict', () => {
  const steps = ['memberProfiles', 'reservations', 'deletedClassLogs'].map(name =>
    ({ name, exitCode: 0, stdout: { sourceImportId: 'abc', gapReadback: { planned: 2, matched: 2 } } }));
  assert.equal(gapReadbackStatus(steps), 'planned_rows_matched');
  assert.equal(gapReadbackStatus(steps.slice(1)), 'incomplete');
  steps[0].stdout.gapReadback.matched--;
  assert.equal(gapReadbackStatus(steps), 'review');
  steps[0].stdout.gapReadback.unverified = 1;
  assert.equal(gapReadbackStatus(steps), 'incomplete');
});

test('post-import verification distinguishes differences, missing, duplicate and unverified without PII', async () => {
  const rows = ['a','b','c','c','d'].map(id => ({ id, studioId: '5330', value: 'private-fixture' }));
  const db = { collection: () => ({ doc: id => id }), getAll: async () => [
    { id: 'b', exists: true, data: () => ({ ...rows[1], value: 'stale' }) },
    { id: 'a', exists: true, data: () => rows[0] },
    { id: 'c', exists: false },
  ] };
  const check = () => compareImport(db, 'bookings', rows, 'id', row => row.value);
  assert.deepEqual(await check(), { planned: 5, matched: 1, different: 1, missing: 1, duplicate: 1, unverified: 1 });
  db.getAll = async () => { throw Error('offline'); };
  assert.equal((await check()).unverified, 4);
});
