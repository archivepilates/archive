import { archiveAutomationPath } from '../../../scripts/lib/archive-automation-paths.mjs';
import { chromium } from 'playwright';
import { acquireStudioMateBrowserLock } from '../../../scripts/lib/studiomate-browser-lock.mjs';
import { OperationError, requireValue } from './errors.mjs';
import { readNativeInventory, readNativeBookings } from './native-pages.mjs';
import { verifyIssuedOwners } from './native-model.mjs';
import { STUDIO_ORIGIN, clean, assertMemberUrl, extractSearchDom, validateSearch,
  extractOverviewDom, validateOverview, extractIdentityDom, validateIdentity } from './live-dom.mjs';

export const allowReadRequest = method => ['GET', 'HEAD', 'OPTIONS'].includes(method);

export function createLiveReader({ launch = options => chromium.launchPersistentContext(
  archiveAutomationPath('automation/browser-profile'), options),
  acquire = acquireStudioMateBrowserLock, budgetMs = 45000, cleanupMs = 5000 } = {}) {
  const active = new Map();
  const pending = new Set();
  const cancelActive = new Set();
  const guards = new WeakMap();
  let stopped = false;
  function closeResource(resource) {
    if (!resource.closing) resource.closing = Promise.resolve().then(async () => {
      await resource.context.close();
      await resource.release();
      active.delete(resource.context);
    }).catch(error => { resource.closing = null; throw error; });
    return resource.closing;
  }
  async function boundedClose(resource) {
    let timer;
    try {
      await Promise.race([closeResource(resource), new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('cleanup deadline')), cleanupMs);
      })]);
    } catch {
      throw new OperationError('LIVE_CLEANUP_REQUIRED', '조회 브라우저 종료를 확인하지 못해 잠금을 유지했습니다. 운영자 확인이 필요합니다.');
    } finally { clearTimeout(timer); }
  }
  const checkpoint = page => guards.get(page)?.();
  async function runSession(run, signal) {
    requireValue(!stopped && !signal?.aborted, 'LIVE_CANCELLED', '조회를 중단했습니다.');
    let release, context, resource, timer, expired = false, rejectStopped;
    const started = Date.now();
    const interrupt = new Promise((_resolve, reject) => { rejectStopped = reject; });
    // Observe early cancellation even if browser setup has not reached the race yet.
    void interrupt.catch(() => {});
    const abort = () => {
      rejectStopped(new OperationError(expired ? 'LIVE_TIMEOUT' : 'LIVE_CANCELLED',
        expired ? '실시간 조회 제한시간을 넘었습니다. 저장 자료로 대체하지 않았습니다.' : '조회를 중단했습니다.'));
      if (resource) void closeResource(resource).catch(() => {});
    };
    try {
      try { release = await acquire({ owner: 'archivepilates-mcp-live-read', waitMs: 5000 }); }
      catch { throw new OperationError('LIVE_BUSY', '다른 StudioMate 작업이 브라우저를 사용 중입니다. 잠시 후 다시 조회하세요.'); }
      requireValue(!stopped && !signal?.aborted, 'LIVE_CANCELLED', '조회를 중단했습니다.');
      context = await launch({ headless: true, serviceWorkers: 'block', timeout: 10000 });
      resource = { context, release };
      active.set(context, resource);
      requireValue(!stopped && !signal?.aborted, 'LIVE_CANCELLED', '조회를 중단했습니다.');
      timer = setTimeout(() => { expired = true; abort(); }, Math.max(1, budgetMs - (Date.now() - started)));
      signal?.addEventListener('abort', abort, { once: true });
      cancelActive.add(abort);
      const assertRunning = () => requireValue(!expired && !signal?.aborted && !stopped,
        expired ? 'LIVE_TIMEOUT' : 'LIVE_CANCELLED', '조회를 중단했습니다.');
      const execute = async () => {
        assertRunning();
        context.setDefaultTimeout(8000);
        context.setDefaultNavigationTimeout(12000);
        await context.route('**/*', route => allowReadRequest(route.request().method())
          ? route.fallback() : route.abort('blockedbyclient'));
        assertRunning();
        const page = await context.newPage();
        assertRunning();
        guards.set(page, assertRunning);
        return run(page);
      };
      const result = await Promise.race([execute(), interrupt]);
      requireValue(!expired && !signal?.aborted && !stopped, 'LIVE_CANCELLED', '조회를 중단했습니다.');
      return { ...result, checkedAt: new Date().toISOString(), elapsedMs: Date.now() - started };
    } catch (error) {
      if (expired) throw new OperationError('LIVE_TIMEOUT', '실시간 조회 제한시간을 넘었습니다. 저장 자료로 대체하지 않았습니다.');
      if (signal?.aborted || stopped) throw new OperationError('LIVE_CANCELLED', '조회를 중단했습니다.');
      if (error instanceof OperationError) throw error;
      throw new OperationError('LIVE_UNAVAILABLE', 'StudioMate 실시간 화면을 확인하지 못했습니다. 로그인·화면·통신 상태를 확인하세요.');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      cancelActive.delete(abort);
      // Keep exclusive ownership until the task-owned browser has actually closed.
      if (resource) await boundedClose(resource);
      else await release?.();
    }
  }
  function session(run, signal) {
    const promise = runSession(run, signal);
    pending.add(promise);
    void promise.then(() => pending.delete(promise), () => pending.delete(promise));
    return promise;
  }
  const shellReady = () => document.querySelector('.member-detail__header, .search-bar, input[type="password"]');
  async function navigate(page, pathname) {
    checkpoint(page);
    await page.goto(`${STUDIO_ORIGIN}${pathname}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(shellReady);
    await verifyPage(page, pathname);
  }
  async function verifyPage(page, pathname) {
    const url = new URL(page.url());
    requireValue(url.origin === STUDIO_ORIGIN, 'LIVE_IDENTITY_MISMATCH', 'StudioMate 센터 주소가 다릅니다.');
    requireValue(!(await page.getByRole('textbox', { name: /비밀번호/ }).count())
      && !(await page.locator('input[type="password"]').count()) && !/login|signin/i.test(url.pathname),
    'LIVE_LOGIN_REQUIRED', 'StudioMate 로그인이 만료됐습니다. 맥미니에서 재인증한 뒤 다시 조회하세요.');
    requireValue(url.pathname === pathname.split('?')[0], 'LIVE_IDENTITY_MISMATCH', 'StudioMate 조회 화면 주소가 다릅니다.');
  }
  async function search(page, query, isPhone) {
    checkpoint(page);
    await navigate(page, '/users');
    const response = page.waitForResponse(value => value.request().method() === 'GET'
      && new URL(value.url()).pathname.endsWith('/members/top-bar-search')
      && [...new URL(value.url()).searchParams.values()].includes(query), { timeout: 10000 }).catch(() => null);
    // Only completion/status is observed; no private API body or authorization is read.
    await page.getByRole('textbox', { name: '이름 또는 전화번호로 검색' }).fill(query);
    const received = await response;
    checkpoint(page);
    requireValue(received?.ok(), 'LIVE_UNAVAILABLE', 'StudioMate 검색 화면 조회에 실패했습니다.');
    await page.waitForFunction(() => {
      const bar = document.querySelector('.search-bar');
      return bar && [...bar.querySelectorAll('.members .member, .no-member')].some(e => e.getClientRects().length);
    });
    return validateSearch(await page.evaluate(extractSearchDom), query, isPhone);
  }
  async function openSelected(page, expected, searchReady = false) {
    checkpoint(page);
    if (!searchReady) {
      const rows = await search(page, expected.phone, true);
      requireValue(rows.filter(row => row.name === expected.name && row.phone === expected.phone).length === 1,
        'LIVE_IDENTITY_MISMATCH', '선택한 회원의 이름·전체 전화번호가 현재 검색 결과와 다릅니다.');
    }
    const target = page.locator('.search-bar .members .member').filter({ has: page.locator('.name', { hasText: new RegExp(`^${escape(expected.name)}$`) }) })
      .filter({ has: page.locator('.mobile', { hasText: new RegExp(`^${expected.phone.slice(0, 3)}[- ]?${expected.phone.slice(3, -4)}[- ]?${expected.phone.slice(-4)}$`) }) });
    requireValue(await target.count() === 1, 'LIVE_AMBIGUOUS', '검색 화면에서 한 명을 확정하지 못했습니다.');
    checkpoint(page);
    await target.click();
    await page.waitForURL(url => url.origin === STUDIO_ORIGIN && url.pathname === '/users/detail' && /^[1-9]\d+$/.test(url.searchParams.get('id') || ''));
    const memberId = new URL(page.url()).searchParams.get('id');
    assertMemberUrl(page.url(), memberId);
    if (expected.memberId) requireValue(memberId === expected.memberId, 'LIVE_IDENTITY_MISMATCH', '선택한 StudioMate 회원 ID가 달라졌습니다.');
    await waitIdentity(page);
    checkpoint(page);
    const detail = validateIdentity(await page.evaluate(extractIdentityDom), expected);
    return { memberId, detail };
  }
  async function waitIdentity(page) {
    checkpoint(page);
    await page.waitForFunction(() => !!document.querySelector('.member-detail__header__mobile span')?.textContent?.trim());
  }
  async function readOverview(page, expected, issuedIds = []) {
    const loaded = page.waitForResponse(response => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' && url.origin === 'https://api.studiomate.kr'
        && url.pathname === '/v2/staff/userTickets' && url.searchParams.get('member_id') === expected.memberId;
    }, { timeout: 10000 }).catch(() => null);
    await navigate(page, `/users/detail?id=${expected.memberId}`);
    const response = await loaded;
    requireValue(response?.ok() && !await response.finished(), 'LIVE_INCOMPLETE', '수강권 목록의 원본 조회 완료를 확인하지 못했습니다. 빈 목록으로 처리하지 않았습니다.');
    // Require positive ticket-load completion plus a settled rendered view, not a briefly absent loading mask.
    await page.waitForLoadState('networkidle');
    await waitOverview(page);
    checkpoint(page);
    assertMemberUrl(page.url(), expected.memberId);
    const overview = validateOverview(await page.evaluate(extractOverviewDom), expected);
    if (issuedIds.length) verifyIssuedOwners(await response.json(), expected.memberId, issuedIds);
    return overview;
  }
  async function waitOverview(page) {
    checkpoint(page);
    await page.waitForFunction(() => {
      const sections = [...document.querySelectorAll('.member-basic__user-tickets')];
      const section = sections.find(e => e.querySelector('.userticket-card__extra__add-new'));
      return !!document.querySelector('.member-detail__header__mobile span')?.textContent?.trim() && section
        && ![...section.querySelectorAll('.el-loading-mask')].some(e => e.getClientRects().length > 0);
    });
  }
  async function getNotifications(signal) {
    // Share a single startup allowance, including lock/setup time. Leave at least 20% for the list.
    const started = Date.now();
    const bootDeadline = started + Math.min(48_000, Math.floor(budgetMs * 0.8));
    const remaining = deadline => Math.max(1, deadline - Date.now()); // Zero disables Playwright's timeout.
    let reason = 'browser_setup';
    async function read(page) {
      checkpoint(page);
      let stage = 'navigation';
      try {
        const response = await page.goto(`${STUDIO_ORIGIN}/users`, { waitUntil: 'commit', timeout: remaining(bootDeadline) });
        if (!response || response.status() >= 400) throw new Error('notification_document_unavailable');
        // A deferred script can delay DOMContentLoaded beyond a usable live panel.
        // Wait on the verified app itself; never navigate again or reuse saved rows.
        stage = 'app_boot';
        await page.waitForFunction(shellReady, undefined, { timeout: remaining(bootDeadline) });
        await verifyPage(page, '/users');
        checkpoint(page);
        stage = 'list_render';
        // Reserve time for validation under the same overall deadline.
        await page.waitForFunction(() => {
          const aside = document.querySelector('aside.notification');
          return aside && ![...aside.querySelectorAll('.el-loading-mask')].some(e => e.getClientRects().length)
            && document.querySelectorAll('.notification__list__item h6').length > 0;
        },
          undefined, { timeout: Math.min(15_000, remaining(started + budgetMs - 500)) });
      } catch (error) {
        const timeout = error?.name === 'TimeoutError' || error?.code === 'ETIMEDOUT';
        if (timeout && stage === 'app_boot') {
          // Classify a stalled document only after the readiness check failed.
          try { await page.waitForLoadState('domcontentloaded', { timeout: 100 }); }
          catch (diagnostic) {
            if (diagnostic?.name === 'TimeoutError') stage = 'load';
          }
        }
        const url = timeout && stage !== 'navigation' ? URL.parse(page.url()) : null;
        if (url?.origin === STUDIO_ORIGIN && /login|signin/i.test(url.pathname)) reason = 'login_required';
        else if (/^(?:page\.goto: )?net::ERR_/.test(error?.message)
          || ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(error?.code)) reason = 'network_error';
        else reason = timeout ? `${stage}_timeout` : `${stage}_failed`;
        if (reason !== 'list_render_timeout') throw error;
      }
      checkpoint(page);
      // After a render timeout inspect only the panel shape. Never accept late rows.
      const timedOut = reason === 'list_render_timeout';
      if (!timedOut) reason = 'list_render_failed';
      const rows = await page.evaluate(inspectOnly => {
        if (document.querySelector('input[type="password"]') || /login|signin/i.test(location.pathname)) return 'login';
        const aside = document.querySelector('aside.notification');
        if (!aside) return 'missing';
        if (aside.querySelector('input')?.value) return 'filtered';
        if ([...aside.querySelectorAll('.el-loading-mask')].some(e => e.getClientRects().length)) return 'loading';
        const items = [...aside.querySelectorAll('.notification__list__item')].slice(0, 30);
        if (inspectOnly && items.length) return 'pending';
        return items.map(item => ({
          title: item.querySelector('h6')?.textContent?.trim(),
          body: item.querySelector('p')?.textContent?.trim(),
        }));
      }, timedOut);
      const empty = Array.isArray(rows) && rows.length === 0;
      if ((timedOut && rows !== 'loading') || rows === 'login' || rows === 'missing' || rows === 'filtered') {
        if (rows === 'login') reason = 'login_required';
        else if (rows === 'missing') reason = 'list_missing';
        else if (rows === 'filtered') reason = 'list_filtered';
        else if (empty) reason = 'list_empty';
        throw new Error('notification_list_unavailable');
      }
      // Match the observer's notificationHint limits; never hand off a partial window.
      if (!Array.isArray(rows) || empty || rows.some(row => !row?.title?.trim() || !row?.body?.trim()
        || clean(row.title).length > 100 || clean(row.body).length > 4000)) {
        reason = empty ? 'list_empty' : 'list_incomplete';
        throw new OperationError('LIVE_INCOMPLETE', '알림 목록을 확인하지 못했습니다.');
      }
      return { rows, coverage: 'latest_rendered_notifications', livePushVerified: false };
    }
    try {
      return await session(read, signal);
    } catch (error) {
      // The local observer can inspect this tag; MCP keeps the original code and safe message.
      if (error.code === 'LIVE_LOGIN_REQUIRED') reason = 'login_required';
      else if (error.code === 'LIVE_TIMEOUT') reason = 'session_timeout';
      else if (!['LIVE_UNAVAILABLE', 'LIVE_INCOMPLETE'].includes(error.code)) throw error;
      throw Object.defineProperty(error, 'notificationReason', { value: reason });
    }
  }
  return {
    getNotifications,
    getInventory: (signal, { recheckAll = false } = {}) =>
      session(page => readNativeInventory(page, { navigate, checkpoint, recheckAll }), signal),
    getBookings: (expected, range, signal) => session(page => readNativeBookings(page, expected, range,
      { navigate, checkpoint, waitIdentity }), signal),
    findMembers: (query, isPhone, signal) => session(async page => {
      const rows = await search(page, query, isPhone), members = [];
      for (const [index, expected] of rows.entries()) {
        const value = await openSelected(page, expected, index === 0);
        members.push({ memberId: value.memberId, name: value.detail.name, phone: value.detail.phone });
      }
      requireValue(new Set(members.map(row => row.memberId)).size === members.length,
        'LIVE_AMBIGUOUS', '검색 결과의 회원 ID가 중복됩니다.');
      return { members, coverage: 'visible_exact_matches' };
    }, signal),
    getOverview: (expected, signal, { issuedIds = [] } = {}) => session(async page => {
      assertMemberUrl(`${STUDIO_ORIGIN}/users/detail?id=${expected.memberId}`, expected.memberId);
      const first = await readOverview(page, expected, issuedIds);
      // Two fresh navigations detect changing/partially rendered tickets without a cached fallback.
      const second = await readOverview(page, expected, issuedIds);
      requireValue(JSON.stringify(first) === JSON.stringify(second), 'LIVE_CHANGED', '조회 중 회원·수강권 정보가 바뀌었습니다. 다시 조회하세요.');
      return { memberId: expected.memberId, ...second, coverage: 'current_ticket_cards', ticketIdsAvailable: false };
    }, signal),
    close: async () => {
      stopped = true;
      for (const cancel of cancelActive) cancel();
      await Promise.all([...active.values()].map(boundedClose));
      await Promise.allSettled([...pending]);
    },
  };
}

function escape(value) { return clean(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
