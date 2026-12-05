import { archiveAutomationPath } from './archive-automation-paths.mjs';
import { lstat, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { acquireStudioMateBrowserLock } from './studiomate-browser-lock.mjs';
import { TRANSIENT_READ_CODE, sanitizeImwebFailureDetails } from './imweb-read-failure.mjs';
import { formatOperationsReport, kstTimestamp } from './operations-email-format.mjs';

export const FAILURE_THRESHOLD = 3;
export const ALERT_STATE_FILE = 'query-alert-state.json';
export const LOCK_WAIT_ALERT_AFTER_MS = 30 * 60 * 1000;
export const LOCK_WAIT_DELAYED_CODE = 'IMWEB_MEMBER_GROUPS_LOCK_DELAYED';

const EXPIRY_PHASE_NAMES = {
  expiry_checkpoint: '실행 상태 저장',
  expiry_ledger_read: '비공개 권한 원장 조회',
  expiry_source_validation: '권한 증거 검증',
  expiry_reconcile: '아임웹 권한 조회·회수 조건 확인',
  expiry_member_list: '아임웹 회원 목록 조회',
  expiry_member_detail: '아임웹 회원·그룹 조회',
  expiry_purchase_scan: '아임웹 구매 권한 확인',
  expiry_result_validation: '회수 실행 결과 검증',
  expiry_unknown_outcome: '이전 회수 결과 미확인',
  expiry_write: '권한 회수 요청',
  expiry_readback: '회수 결과 재조회',
};

export function automationHealthEmailBody({ area, title, link }, event) {
  const recovered = event.type === 'recovery';
  const delayed = !recovered && event.errorCode === LOCK_WAIT_DELAYED_CODE;
  const expiry = area === '강사레슨영상';
  const expiryRateLimit = expiry && event.errorCode === 'EXPIRY_PROVIDER_RATE_LIMIT';
  const details = sanitizeImwebFailureDetails(event.failureDetails);
  return formatOperationsReport({ area: '자동화', status: recovered ? '성공' : delayed ? '확인필요' : '실패', title,
    observedAt: event.observedAt, context: title,
    conclusion: recovered ? '알림을 보낸 오류 이후 전체 정기 실행이 정상 완료됐습니다.'
      : delayed ? '아임웹 회원그룹 잠금으로 정기 실행이 30분 이상 지연됐습니다.'
      : expiryRateLimit ? `아임웹 조회 제한(429)이 ${event.consecutiveFailures}회 연속 발생해 만료 점검이 지연되고 있습니다.`
      : `${event.consecutiveFailures}회 연속 실패했습니다.`,
    key: [`최초 발생: ${kstTimestamp(event.firstFailureAt)}`, `원인 코드: ${event.errorCode}`,
      ...Object.entries(details).map(([name, value]) => expiry && name === 'phase'
        ? `확인 단계: ${EXPIRY_PHASE_NAMES[value] ?? value}` : `${name}: ${value}`)],
    verification: [recovered ? '전체 조회와 해당 실행의 처리가 완료됐습니다.'
      : delayed ? '잠금을 획득하지 못해 해당 실행의 원본 조회·권한 변경은 시작하지 않았습니다.'
      : expiryRateLimit ? '요청 제한이 걸린 조회 이후에는 새 권한 회수를 요청하지 않았습니다.' : '해당 실행이 완료되지 않았습니다.'],
    caution: [recovered ? '개별 적립·수강권 발급의 과거 누락 해소를 뜻하지 않습니다.'
      : delayed ? '회원 권한은 변경하지 않았으며 잠금 대기를 처리 완료로 판단하지 않습니다.'
      : expiry ? '이 메일은 전체 만료 회수 완료를 뜻하지 않습니다. 결과가 불명확한 권한 회수는 다시 요청하지 않습니다.'
      : '처리 결과가 불명확한 적립·접수는 자동 쓰기 재시도하지 않습니다.'],
    next: [recovered ? '추가 조치 없음. 기존 확인필요 건은 별도 검토합니다.'
      : delayed ? '잠금 소유 작업과 실행 장부를 확인하세요. 강제 잠금 해제·권한 변경 재시도는 하지 않습니다.' : '원본과 실행 장부를 확인하세요.'],
    details: [link],
  }).body;
}

export function automationHealthEventId(area, event) {
  const identity = [area, event.type, event.firstFailureAt, event.notifiedAt, event.errorCode];
  // Legacy pending notices keep their original identity for sent-mail reconciliation.
  if (event.noticeVersion === 2) {
    const details = sanitizeImwebFailureDetails(event.failureDetails);
    identity.push(['phase', 'operation', 'role', 'statusCode', 'failureKind'].map(key => details[key] ?? null));
  }
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

export function sendAutomationHealthEmail({ area, title, link }, event, { execute = execFileSync } = {}) {
  const recovered = event.type === 'recovery';
  const delayed = !recovered && event.errorCode === LOCK_WAIT_DELAYED_CODE;
  const eventId = automationHealthEventId(area, event);
  const body = automationHealthEmailBody({ area, title, link }, event);
  const output = execute(process.execPath, ['firebase/kangsain-functions/macmini-studiomate/send-automation-report.mjs'], {
    cwd: new URL('../../', import.meta.url), encoding: 'utf8', timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env,
      GOOGLE_SERVICE_ACCOUNT_KEY: archiveAutomationPath('secrets/google/archive-codex-operator.json'),
      AUTOMATION_REPORT_FROM: 'home@archivepilates.com', AUTOMATION_REPORT_TO: 'home@archivepilates.com',
      AUTOMATION_REPORT_EVENT_ID: eventId,
      AUTOMATION_REPORT_RECONCILE_ONLY: event.reconcileOnly ? '1' : '0',
      AUTOMATION_REPORT_SUBJECT: `[${area}][${recovered ? '성공' : delayed ? '확인필요' : '실패'}] ${title} ${recovered ? '복구' : delayed ? '잠금 지연' : '확인 필요'} · ${kstTimestamp(event.observedAt).slice(0, 10)}`,
      AUTOMATION_REPORT_LABEL: recovered ? '자동화 성공' : delayed ? '자동화 확인필요' : '자동화 실패', AUTOMATION_REPORT_BODY: body,
    },
  });
  return JSON.parse(output);
}

export async function observeAutomationRun(directory, observation, notify, now = new Date().toISOString()) {
  if (observation.skipped) return { skipped: true };
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()) throw new Error('Unsafe alert directory');
  const release = await acquireStudioMateBrowserLock({ lockPath: path.join(directory, 'query-alert.lock'),
    owner: 'automation-query-alert', waitMs: 120000, staleMs: 180000 });
  try {
    const file = path.join(directory, ALERT_STATE_FILE);
    let state = { version: 1, consecutiveFailures: 0, notifiedAt: null };
    try {
      const entry = await lstat(file);
      if (!entry.isFile() || entry.isSymbolicLink() || entry.uid !== process.getuid() || entry.mode & 0o077) throw new Error('Unsafe alert state');
      state = JSON.parse(await readFile(file, 'utf8'));
      if (state.version !== 1 || !Number.isSafeInteger(state.consecutiveFailures) || state.consecutiveFailures < 0) throw new Error('Invalid alert state');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // The referral runner releases its work lock before notification; ignore late observations.
    if (observation.runFinishedAt && state.lastRunFinishedAt
      && Date.parse(observation.runFinishedAt) <= Date.parse(state.lastRunFinishedAt)) return { ...state, skipped: true };
    if (observation.runFinishedAt && Date.parse(observation.runFinishedAt) <= Date.parse(state.lastRunFailedAt)
      || observation.runFailedAt && Date.parse(observation.runFailedAt) <= Math.max(
        Date.parse(state.lastRunFailedAt) || 0, Date.parse(state.lastRunFinishedAt) || 0)) return { ...state, skipped: true };
    if (observation.lockWait && (Date.parse(observation.runStartedAt) <= Date.parse(state.lastRunFinishedAt)
      || Date.parse(observation.runStartedAt) <= Date.parse(state.lastRunFailedAt)
      || Date.parse(now) < Date.parse(state.observedAt))) return { ...state, skipped: true, deferred: true };
    const persist = async () => {
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
        await rename(temporary, file);
      } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    };
    let preserveFailure = false;
    if (observation.lockWait) {
      state.lockWaitSince ||= now;
      state.lockWaitObservedAt = now;
      if (Date.parse(now) - Date.parse(state.lockWaitSince) < LOCK_WAIT_ALERT_AFTER_MS) {
        // A skipped run is neither a completed recovery nor another transport failure.
        state.lastOutcome = 'deferred_lock';
        state.observedAt = now;
        await persist();
        return { ...state, deferred: true };
      }
      preserveFailure = state.errorCode && state.errorCode !== LOCK_WAIT_DELAYED_CODE
        && Boolean(state.consecutiveFailures || state.notifiedAt || state.pendingNotice);
      observation = { ...observation, ok: false,
        errorCode: preserveFailure ? state.errorCode : LOCK_WAIT_DELAYED_CODE,
        failureDetails: preserveFailure ? state.failureDetails : undefined };
    } else {
      delete state.lockWaitSince;
      delete state.lockWaitObservedAt;
    }
    const lastRunFinishedAt = observation.runFinishedAt || state.lastRunFinishedAt;
    if ((observation.ok || observation.blocked) && state.pendingNotice && !state.notifiedAt) {
      try {
        const receipt = await notify({ ...state.pendingNotice, reconcileOnly: true });
        if (receipt?.messageId) {
          state.notifiedAt = state.pendingNotice.observedAt;
          state.notifiedCode = state.pendingNotice.errorCode;
          state.notifiedFailureDetails = state.pendingNotice.failureDetails;
          state.notifiedMessageId = receipt.messageId;
        } else if (!receipt?.notFound) throw new Error('Unconfirmed notification lookup');
        delete state.pendingNotice;
      } catch {
        console.error('기존 오류 알림 전달 여부 확인 실패: 복구 판정을 보류합니다.');
        return { ...state, notificationFailed: true };
      }
    }
    let event;
    if (observation.blocked) {
      state.consecutiveFailures = 0;
      state.lastOutcome = 'blocked';
      if (!state.notifiedAt) delete state.firstFailureAt;
    } else if (observation.ok) {
      if (state.notifiedAt) event = { noticeVersion: 2, type: 'recovery', ...state, observedAt: now };
      state.consecutiveFailures = 0;
      state.lastOutcome = 'success';
      if (!event) state = { version: 1, consecutiveFailures: 0, notifiedAt: null, lastOutcome: 'success' };
    } else {
      const notifiedDetails = state.notifiedFailureDetails || state.failureDetails || {};
      if (!state.consecutiveFailures && !state.notifiedAt) state.firstFailureAt = now;
      if (!preserveFailure) state.consecutiveFailures += 1;
      state.errorCode = observation.errorCode;
      state.failureDetails = sanitizeImwebFailureDetails(observation.failureDetails);
      const deferredRead = observation.transient || observation.deferredRead;
      const newFailureStage = ['phase', 'operation', 'role', 'statusCode', 'failureKind']
        .some(key => notifiedDetails[key] !== state.failureDetails[key]);
      state.lastOutcome = observation.lockWait ? 'deferred_lock' : observation.transient ? 'transient_failure' : observation.deferredRead ? 'read_failure' : 'failure';
      const due = !state.notifiedAt || !deferredRead && (state.notifiedCode !== observation.errorCode || newFailureStage)
        || Date.parse(now) - Date.parse(state.notifiedAt) >= 86400000;
      if ((!deferredRead || state.consecutiveFailures >= FAILURE_THRESHOLD) && due) {
        const pending = state.pendingNotice;
        const samePendingStage = pending?.type === 'failure' && pending.errorCode === observation.errorCode
          && ['phase', 'operation', 'role', 'statusCode', 'failureKind']
            .every(key => pending.failureDetails?.[key] === state.failureDetails[key]);
        event = samePendingStage ? { ...pending, consecutiveFailures: state.consecutiveFailures }
          : { noticeVersion: 2, type: 'failure', ...state, observedAt: now };
      }
    }
    state.observedAt = now;
    if (observation.runFailedAt) state.lastRunFailedAt = observation.runFailedAt;
    if (lastRunFinishedAt) state.lastRunFinishedAt = lastRunFinishedAt;
    if (event?.type === 'failure') state.pendingNotice = { noticeVersion: event.noticeVersion,
      type: event.type, firstFailureAt: event.firstFailureAt,
      notifiedAt: event.notifiedAt, errorCode: event.errorCode, failureDetails: event.failureDetails,
      consecutiveFailures: event.consecutiveFailures, observedAt: event.observedAt };
    // Persist the observation even when delivery fails; acknowledge only after success.
    await persist();
    if (event) {
      try {
        const receipt = await notify(event);
        if (event.type === 'recovery') state = { version: 1, consecutiveFailures: 0, notifiedAt: null, lastOutcome: 'success', observedAt: now,
          ...(lastRunFinishedAt ? { lastRunFinishedAt } : {}) };
        else {
          state.notifiedAt = now; state.notifiedCode = observation.errorCode;
          state.notifiedFailureDetails = state.failureDetails;
          if (receipt?.messageId) state.notifiedMessageId = receipt.messageId;
          delete state.pendingNotice;
        }
        await persist();
      } catch {
        console.error('자동화 상태 알림 발송 확인 실패: 다음 정기 실행에서 다시 확인합니다.');
        return { ...state, notificationFailed: true, ...(observation.lockWait ? { lockWaitEscalated: true } : {}) };
      }
    }
    return { ...state, ...(observation.lockWait ? { lockWaitEscalated: true } : {}) };
  } finally { await release(); }
}

export function isDeferredTransientAlert(state, { now = Date.now(), maxAgeMs = 20 * 60000 } = {}) {
  const age = now - Date.parse(state?.observedAt);
  return state?.lastOutcome === 'transient_failure' && !state.notifiedAt
    && Number.isInteger(state.consecutiveFailures) && state.consecutiveFailures > 0
    && state.consecutiveFailures < FAILURE_THRESHOLD && age >= 0 && age < maxAgeMs;
}

export function deferReferralHealthFinding(report, state, options) {
  const age = (options?.now ?? Date.now()) - Date.parse(state?.observedAt);
  return isDeferredReferralMemberScan(report)
    && state?.errorCode === report.errorCode
    && state.failureDetails?.phase === 'member_scan' && state.failureDetails?.operation === 'member_list'
    && ['transient_failure', 'read_failure'].includes(state.lastOutcome) && !state.notifiedAt
    && Number.isInteger(state.consecutiveFailures) && state.consecutiveFailures > 0
    && state.consecutiveFailures < FAILURE_THRESHOLD
    && age >= 0 && age < (options?.maxAgeMs ?? 20 * 60000)
    && Number.isFinite(Date.parse(report.finishedAt))
    && state.lastRunFinishedAt === report.finishedAt
    && Date.parse(state?.observedAt) >= Date.parse(report.finishedAt)
    && Date.parse(state?.observedAt) - Date.parse(report.finishedAt) < 60000;
}

export function isDeferredReferralMemberScan(report) {
  const details = report?.failureDetails;
  // Unknown provider errors may wait for the next scan, but only with proof that no awards began.
  return report?.mode === 'apply' && report.state === 'failed'
    && ['IMWEB_REQUEST_FAILED', TRANSIENT_READ_CODE].includes(report.errorCode)
    && details?.phase === 'member_scan' && details.operation === 'member_list'
    && (details.statusCode === undefined || Number.isInteger(details.statusCode)
      && (details.statusCode === 429 || details.statusCode >= 500 && details.statusCode <= 599))
    && !details.failureKind && !details.role
    && report.summary === null && report.rewards !== null && typeof report.rewards === 'object'
    && !Array.isArray(report.rewards) && Object.keys(report.rewards).length === 0;
}

export function deferInstructorOrderHealthFinding(report, state, options) {
  return report?.ok === false && report.failed === 0 && report.reviewRequired === 0
    && report.websiteOrders?.errorCode === TRANSIENT_READ_CODE
    && report.websiteOrders.queryAlertObservedAt === state?.observedAt
    && isDeferredTransientAlert(state, options);
}
