import { archiveAutomationPath } from './archive-automation-paths.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { readStudentShareLedgers, validatedShareEntries, STUDENT_SHARE_SOURCES } from './imweb-student-share-policy.mjs';
import { acquireStudioMateBrowserLock } from './studiomate-browser-lock.mjs';
import { EXPIRY_RATE_LIMIT_CODE, runStudentShareAccess } from '../e261017-access.mjs';
import { sendAutomationHealthEmail } from './automation-failure-notifications.mjs';
import { sanitizeImwebFailureDetails } from './imweb-read-failure.mjs';

export const EXPIRY_WORKER_DIR = archiveAutomationPath('automation/student-share-expiry');
export const EXPIRY_WORKER_POLICY = 'student-share-expiry-worker-v1';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const HOUR = 3600000;
const RATE_LIMIT_ALERT_THRESHOLD = 3;
const isLegacyRateLimit = state => state.lastErrorCode === 'EXPIRY_REVIEW_REQUIRED'
  && state.lastFailureDetails?.phase === 'expiry_reconcile' && state.lastFailureDetails.statusCode === 429;

function acknowledgeNotice(state) {
  state.notifiedKey = state.pendingNoticeKey || state.lastErrorKey;
  if (state.pendingNotice.errorCode === EXPIRY_RATE_LIMIT_CODE) state.rateLimit.notified = true;
  delete state.pendingNotice;
  delete state.pendingNoticeKey;
}

export function expiryPlan(ledgers, now, previous = {}) {
  if (!Number.isFinite(now) || !Array.isArray(ledgers) || ledgers.length !== STUDENT_SHARE_SOURCES.length
    || new Set(ledgers.map(row => row.source)).size !== STUDENT_SHARE_SOURCES.length
    || ledgers.some(row => !STUDENT_SHARE_SOURCES.includes(row.source))) throw Error('INVALID_EXPIRY_SOURCE_SET');
  const entries = ledgers.flatMap(({ source, state }) => [...validatedShareEntries(state, source, now)]
    .map(([code, entry]) => ({ source: source.policyId, code, ...entry })));
  if (entries.some(row => row.adopted === false)) throw Error('UNADOPTED_GRANT_REQUIRES_REVIEW');
  const fingerprint = hash(entries.map(row => [row.source, row.code, row.status, row.grantedAt, row.expiresAt,
    row.revocation?.status || null]).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  const active = entries.filter(row => row.status === 'active');
  const due = active.filter(row => Date.parse(row.expiresAt) <= now);
  const unknown = active.some(row => ['intent','result_unknown'].includes(row.revocation?.status));
  const next = active.map(row => Date.parse(row.expiresAt)).filter(time => time > now).sort((a,b) => a-b)[0];
  const base = { fingerprint, active: active.length, due: due.length, nextExpiryAt: next ? new Date(next).toISOString() : null };
  if (unknown) return { ...base, status: 'blocked_unknown_result' };
  if (!active.length) return { ...base, status: 'complete' };
  if (!due.length) return { ...base, status: 'not_due' };
  if ((previous.lastErrorCode === EXPIRY_RATE_LIMIT_CODE || isLegacyRateLimit(previous))
      && Date.parse(previous.nextReviewAt) > now)
    return { ...base, status: 'backoff', nextReviewAt: previous.nextReviewAt };
  // Successful cooldowns only cover grants due when the pass began. Older
  // checkpoints did not record that boundary; reassess them once.
  const reviewStarted = Date.parse(previous.reviewStartedAt);
  const successfulCooldown = previous.lastRunAt && !previous.lastErrorCode;
  const coversDue = !successfulCooldown
    || (reviewStarted <= now && due.every(row => Date.parse(row.expiresAt) <= reviewStarted));
  if (coversDue && previous.fingerprint === fingerprint && Date.parse(previous.nextReviewAt) > now)
    return { ...base, status: 'backoff', nextReviewAt: previous.nextReviewAt };
  return { ...base, status: 'due' };
}

export function privateJson(file, fallback) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== process.getuid() || stat.mode & 0o077) throw Error('UNSAFE_EXPIRY_STATE');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) { if (error.code === 'ENOENT' && fallback !== undefined) return fallback; throw error; }
}

export function savePrivateJson(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  try { fs.renameSync(temporary, file); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  const parent = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}

export async function runExpiryWorker({ apply = false, directory = EXPIRY_WORKER_DIR, now = Date.now,
  readLedgers = readStudentShareLedgers, execute = runStudentShareAccess,
  notify = event => sendAutomationHealthEmail({ area: '강사레슨영상', title: '40일 만료 회수',
    link: 'https://core.archivepilates.com/rules/#student-share-expiry-worker' }, event),
  acquire = acquireStudioMateBrowserLock } = {}) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || stat.mode & 0o077) throw Error('UNSAFE_EXPIRY_DIRECTORY');
  const config = privateJson(path.join(directory, 'config.json'));
  if (config.policy !== EXPIRY_WORKER_POLICY || config.approved !== true || config.sourceAutomationId !== 'e-2')
    throw Error('EXPIRY_ACTIVATION_UNVERIFIED');
  if (config.enabled !== true) return { ok: true, status: 'disabled', remoteCalls: 0 };
  const release = await acquire({ lockPath: path.join(directory, 'worker.lock'), owner: 'student-share-expiry-worker', waitMs: 0, staleMs: HOUR });
  const file = path.join(directory, 'state.json');
  let state;
  let phase = 'expiry_checkpoint';
  try {
    state = privateJson(file, { version: 1 });
    if (state.version !== 1 || state.nextReviewAt != null && (!Number.isFinite(Date.parse(state.nextReviewAt))
      || Date.parse(state.nextReviewAt) > now() + 24 * HOUR)) throw Error('INVALID_EXPIRY_CHECKPOINT');
    if (apply && state.pendingNotice) {
      try {
        let receipt = await notify({ ...state.pendingNotice, reconcileOnly: true });
        if (receipt?.notFound) receipt = await notify(state.pendingNotice);
        if (!receipt?.messageId) throw Error('EXPIRY_OPERATOR_NOTICE_UNVERIFIED');
        acknowledgeNotice(state);
        savePrivateJson(file, state);
      } catch {
        return { ok: false, status: 'notification_pending', errorCode: 'EXPIRY_OPERATOR_NOTICE_UNVERIFIED', retryWrites: false };
      }
    }
    // Preserve an already acknowledged 429 email on rollout without changing any saved Gmail event.
    if (apply && !state.rateLimit && isLegacyRateLimit(state) && Number.isFinite(Date.parse(state.firstFailureAt))) {
      state.rateLimit = { firstFailureAt: state.firstFailureAt, lastFailureAt: state.firstFailureAt,
        consecutiveFailures: 1, notified: Boolean(state.notifiedKey && state.notifiedKey === state.lastErrorKey) };
      if (state.rateLimit.notified) delete state.notifiedKey;
    }
    const readPlan = previous => {
      phase = 'expiry_ledger_read';
      const ledgers = readLedgers();
      phase = 'expiry_source_validation';
      return expiryPlan(ledgers, now(), previous);
    };
    const plan = readPlan(state);
    if (!apply) return { ok: true, ...plan, mode: 'read_only', remoteCalls: 0 };
    state = { ...state, ...plan, checkedAt: new Date(now()).toISOString() };
    if (plan.status === 'blocked_unknown_result') {
      phase = 'expiry_unknown_outcome';
      throw Object.assign(Error('EXPIRY_UNKNOWN_RESULT'), { code: 'EXPIRY_UNKNOWN_RESULT' });
    }
    if (plan.status !== 'due') {
      if (['not_due','complete'].includes(plan.status)) {
        delete state.notifiedKey; delete state.firstFailureAt;
        delete state.lastErrorCode; delete state.lastErrorKey; delete state.lastFailureDetails;
        delete state.rateLimit;
      }
      phase = 'expiry_checkpoint';
      savePrivateJson(file, state); return { ok: true, ...plan, remoteCalls: 0 };
    }
    phase = 'expiry_reconcile';
    const results = await execute({ args: ['--apply'] });
    phase = 'expiry_result_validation';
    if (!Array.isArray(results) || results.length !== STUDENT_SHARE_SOURCES.length
      || results.some(row => row.ok !== true || row.mode !== 'apply')
      || new Set(results.map(row => row.source)).size !== STUDENT_SHARE_SOURCES.length
      || results.some(row => !STUDENT_SHARE_SOURCES.some(source => source.policyId === row.source)
        || !Array.isArray(row.outcomes))) throw Error('EXPIRY_RESULT_UNVERIFIED');
    const after = readPlan();
    phase = 'expiry_result_validation';
    if (after.status === 'blocked_unknown_result') throw Error('EXPIRY_RESULT_UNVERIFIED');
    const removed = results.flatMap(row => row.outcomes).filter(row => ['remove_group_only','reconcile_absent_unknown','already_absent'].includes(row.action)).length;
    const purchaseHolds = results.flatMap(row => row.outcomes)
      .filter(row => row.action === 'purchase_review_required').length;
    state = { ...state, ...after, lastRunAt: new Date(now()).toISOString(), removed, purchaseHolds };
    if (purchaseHolds) {
      if (purchaseHolds > after.due) throw Error('EXPIRY_PURCHASE_HOLD_MISMATCH');
      throw Object.assign(Error('EXPIRY_PURCHASE_REVIEW_REQUIRED'), { code: 'EXPIRY_PURCHASE_REVIEW_REQUIRED' });
    }
    state = { ...state, reviewStartedAt: state.checkedAt,
      nextReviewAt: after.due ? new Date(Math.min(now() + 24 * HOUR,
        Date.parse(plan.nextExpiryAt) || Infinity, Date.parse(after.nextExpiryAt) || Infinity)).toISOString() : null,
      lastErrorCode: null, lastErrorKey: null };
    delete state.notifiedKey; delete state.firstFailureAt; delete state.lastFailureDetails;
    delete state.rateLimit;
    phase = 'expiry_checkpoint';
    savePrivateJson(file, state);
    return { ok: true, status: 'processed', active: after.active, due: after.due, removed, nextExpiryAt: after.nextExpiryAt };
  } catch (error) {
    if (!apply || !state || error.message === 'INVALID_EXPIRY_CHECKPOINT') throw error;
    const busy = error.code === 'STUDIOMATE_BROWSER_BUSY';
    let code = busy ? 'EXPIRY_SHARED_LOCK_BUSY' : ['EXPIRY_UNKNOWN_RESULT', 'EXPIRY_PURCHASE_REVIEW_REQUIRED'].includes(error.code) ? error.code : 'EXPIRY_REVIEW_REQUIRED';
    const current = new Date(now()).toISOString();
    const failureDetails = { phase, ...sanitizeImwebFailureDetails(error.failureDetails) };
    if (phase === 'expiry_reconcile' && [EXPIRY_RATE_LIMIT_CODE, 'EXPIRY_UNKNOWN_RESULT'].includes(error.code)) {
      try {
        // Earlier sources can have completed before the failed read. Never defer an unknown write.
        const { status, ...snapshot } = expiryPlan(readLedgers(), now());
        state = { ...state, ...snapshot };
        if (status === 'blocked_unknown_result') code = 'EXPIRY_UNKNOWN_RESULT';
        else if (error.code === EXPIRY_RATE_LIMIT_CODE) code = EXPIRY_RATE_LIMIT_CODE;
      } catch { /* Unverified ledger evidence keeps the immediate review path. */ }
    }
    if (phase === 'expiry_reconcile' && code === 'EXPIRY_REVIEW_REQUIRED'
        && [401, 403].includes(failureDetails.statusCode)) {
      code = 'EXPIRY_IMWEB_AUTH_OR_PERMISSION';
    }
    const rateLimited = code === EXPIRY_RATE_LIMIT_CODE;
    const key = hash(rateLimited ? [code] : [code, state.fingerprint || null]);
    state = { ...state, status: busy ? 'deferred_lock' : rateLimited ? 'deferred_rate_limit' : 'review_required', lastErrorCode: code,
      lastFailureDetails: failureDetails,
      nextReviewAt: new Date(now() + (busy ? 60000 : 30 * 60000)).toISOString() };
    if (rateLimited) {
      const episode = state.rateLimit;
      state.rateLimit = { firstFailureAt: episode?.firstFailureAt ?? current, lastFailureAt: current,
        consecutiveFailures: (episode?.consecutiveFailures ?? 0) + 1, notified: episode?.notified ?? false };
    }
    const first = rateLimited ? state.rateLimit.firstFailureAt : state.lastErrorKey === key ? state.firstFailureAt : current;
    state.firstFailureAt = first; state.lastErrorKey = key;
    const alert = rateLimited
      ? !state.rateLimit.notified && state.rateLimit.consecutiveFailures >= RATE_LIMIT_ALERT_THRESHOLD
      : (!busy || now() - Date.parse(first) >= 30 * 60000) && state.notifiedKey !== key;
    if (alert) {
      state.pendingNotice = { type: 'failure', noticeVersion: 2, errorCode: code, firstFailureAt: first,
        observedAt: current, consecutiveFailures: rateLimited ? state.rateLimit.consecutiveFailures : 1, failureDetails };
      state.pendingNoticeKey = key;
      savePrivateJson(file, state);
      const receipt = await notify(state.pendingNotice);
      if (!receipt?.messageId) throw Error('EXPIRY_OPERATOR_NOTICE_UNVERIFIED');
      acknowledgeNotice(state);
    }
    savePrivateJson(file, state);
    return { ok: false, status: state.status, errorCode: code, retryWrites: false,
      observedAt: current, failureDetails };
  } finally { await release(); }
}
