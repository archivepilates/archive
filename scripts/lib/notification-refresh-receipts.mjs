import { mkdirSync, lstatSync, realpathSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { archiveAutomationPath } from './archive-automation-paths.mjs';
import { NOTIFICATION_INGRESS_VERSION } from './studiomate-notification-ingress.mjs';

const requestPattern = /^studiomate_notification_[a-f0-9]{64}$/;
const outcomes = {
  success: ['success', '동기화 완료'],
  partial: ['error', '동기화 일부 확인 필요'],
  download: ['error', '엑셀 다운로드 실패 · 가져오기 전 중단'],
  failed: ['error', '엑셀 동기화 결과 확인 필요'],
  busy: ['pending', '기존 동기화 종료 대기'],
};

export function isNotificationRefresh(id, data) {
  return requestPattern.test(id) && data?.source === NOTIFICATION_INGRESS_VERSION &&
    data.requestMode === 'emergency_excel' && data.studioId === '5330' &&
    data.requestedByUid === 'macmini-notification-observer' &&
    data.notificationIsExecutionAuthority === false && data.holdingNotificationEnabled === false;
}

// Only the terminal outcome is recoverable. Never persist a command, member or provider payload.
export function refreshReceipt(id, writeTime, result, now = Date.now()) {
  const out = result?.stdout;
  const done = result?.exitCode === 0 && out?.ok === true;
  const valid = out?.mode === 'apply' && out.notificationRefresh === true &&
    out.source === 'studiomate_notification_refresh';
  const sourceImportIds = Array.isArray(out?.sourceImportIds)
    ? out.sourceImportIds.filter(v => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v)).slice(0, 10) : [];
  let outcome = 'failed';
  if (done && out.status === 'deferred' && out.skipped === 'excel_sync_already_running') outcome = 'busy';
  else if (valid && done && ['success', 'partial'].includes(out.status)) outcome = out.status;
  else if (valid && out.status === 'failed' && out.steps?.length === 1 && out.steps[0].name === 'download'
      && out.skippedImports && out.sourceImportIds?.length === 0) outcome = 'download';
  return { id, seconds: writeTime.seconds, nanos: writeTime.nanoseconds, finished: now, outcome, sourceImportIds };
}

function validate(note) {
  if (!requestPattern.test(note?.id) || !Number.isSafeInteger(note.seconds) || note.seconds < 1 ||
      !Number.isSafeInteger(note.nanos) || note.nanos < 0 || note.nanos > 999999999 ||
      !Number.isSafeInteger(note.finished) || note.finished <= 0 || !Object.hasOwn(outcomes, note.outcome) ||
      !Array.isArray(note.sourceImportIds) || note.sourceImportIds.length > 10 ||
      !note.sourceImportIds.every(v => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v))) {
    throw new Error('invalid_refresh_receipt');
  }
  return note.id + '-' + note.seconds + '-' + note.nanos + '.json';
}

function journal(create) {
  const dir = archiveAutomationPath('automation/state/notification-refresh-results');
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077 || realpathSync(dir) !== dir)
    throw new Error('unsafe_refresh_receipts');
  return dir;
}

// A lost commit response must never cause another download or overwrite a newer attempt.
async function settle(db, note, fullResult) {
  const ref = db.collection('adminSyncRequests').doc(note.id);
  const [status, label] = outcomes[note.outcome];
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref), data = snap.data();
    if (!snap.exists || !isNotificationRefresh(note.id, data)) return 'changed';
    if (data.status !== 'running' || snap.updateTime.seconds !== note.seconds ||
        snap.updateTime.nanoseconds !== note.nanos || data.progressPercent !== 15 ||
        data.claimedBy !== os.hostname() || data.completedAt) return 'changed';
    const completedAt = new Date(note.finished);
    const patch = { status, progressPercent: status === 'pending' ? 0 : 100, progressLabel: label, updatedAt: new Date() };
    if (status !== 'pending') {
      patch.completedAt = completedAt;
      patch.lastError = status === 'error' ? label : null;
      patch.result = fullResult ?? { status: note.outcome === 'download' ? 'failed' : note.outcome,
        ok: status === 'success', notificationRefresh: true, source: 'studiomate_notification_refresh',
        sourceImportIds: note.sourceImportIds, finishedAt: completedAt.toISOString(), reason: note.outcome };
    }
    tx.update(ref, patch);
    return 'saved';
  });
}

export async function finishNotificationRefresh(db, note, result) {
  const name = validate(note);
  const file = path.join(journal(true), name);
  writeFileSync(file, JSON.stringify(note), { flag: 'wx', mode: 0o600, flush: true });
  const outcome = await settle(db, note, result);
  if (outcome === 'saved') unlinkSync(file);
  return outcome;
}

export async function recoverNotificationResults(db) {
  const dir = journal(false);
  if (!dir) return;
  for (const name of readdirSync(dir).filter(n => n.endsWith('.json')).sort().slice(0, 4)) {
    const file = path.join(dir, name);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077 || stat.nlink !== 1 || stat.size > 2048)
      throw new Error('unsafe_refresh_receipt');
    const note = JSON.parse(readFileSync(file, 'utf8'));
    if (validate(note) !== name) throw new Error('refresh_receipt_mismatch');
    const outcome = await settle(db, note);
    if (outcome === 'changed') console.warn('이미 반영되었거나 변경된 갱신 요청입니다. 덮어쓰지 않습니다.');
    unlinkSync(file);
  }
}
