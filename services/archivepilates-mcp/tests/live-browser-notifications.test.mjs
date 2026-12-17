import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { safeError } from '../src/errors.mjs';
import { createLiveReader } from '../src/live-browser.mjs';
import { STUDIO_ORIGIN } from '../src/live-dom.mjs';

const secret = 'SYNTHETIC_PRIVATE_VALUE';
const timeout = () => Object.assign(new Error(`Timeout waiting for ${secret}`), { name: 'TimeoutError' });
const valid = { title: ' Notice ', body: ' Example ' };

// Run the reader's page callbacks against a synthetic DOM, without a browser or profile.
function fixture(t, { rows = [valid], shell = true, password = false, path = '/users', panel = true,
  filtered = false, loading = false, fail = {}, budgetMs = 30_000, spend = {}, late = false, cleared = false, http = 200 } = {}) {
  const events = [], waits = [];
  let textReads = 0;
  const items = rows.map(row => ({
    querySelector: selector => {
      const key = selector === 'h6' ? 'title' : 'body';
      return row[key] == null ? null : { get textContent() { textReads++; return row[key]; } };
    },
  }));
  const aside = {
    querySelector: selector => selector === 'input' && filtered ? { value: secret } : null,
    querySelectorAll: selector => selector === '.notification__list__item' ? (cleared ? [] : items) :
      loading && selector === '.el-loading-mask' ? [{ getClientRects: () => [{}] }] : [],
  };
  const document = {
    querySelector: selector => {
      if (selector === 'aside.notification') return panel ? aside : null;
      if (selector === 'input[type="password"]') return password ? {} : null;
      return selector.includes('.search-bar') && (shell || password) ? {} : null;
    },
    querySelectorAll: selector => selector === '.notification__list__item h6' && panel && !late
      ? items.filter(item => item.querySelector('h6')) : [],
  };
  const invoke = (callback, arg) => runInNewContext(`(${callback})(arg)`, { document, location: { pathname: path }, arg });
  const step = (name, options) => {
    events.push(name);
    if (options) waits.push([name, options.timeout]);
    if (fail[name]) throw fail[name];
    if (spend[name]) {
      const duration = Math.min(options?.timeout ?? Infinity, spend[name]);
      t.mock.timers.tick(duration);
      if (duration < spend[name]) throw timeout();
    }
  };
  let waitingForShell = true;
  const page = {
    goto: async (url, options) => {
      assert.equal(url, STUDIO_ORIGIN + '/users');
      assert.equal(options.waitUntil, 'commit');
      step('navigation', options);
      return { status: () => http };
    },
    waitForLoadState: async (state, options) => {
      assert.equal(state, 'domcontentloaded');
      step('load', options);
    },
    waitForFunction: async (callback, arg, options) => {
      step(waitingForShell ? 'app_boot' : 'list_render', options);
      waitingForShell = false;
      if (loading === 'brief' && events.at(-1) === 'list_render') {
        assert.equal(invoke(callback, arg), false);
        loading = false;
      }
      if (!invoke(callback, arg)) throw timeout();
    },
    url: () => `${STUDIO_ORIGIN}${path}?synthetic=${secret}`,
    getByRole: () => ({ count: async () => 0 }),
    locator: () => ({ count: async () => Number(password) }),
    evaluate: async (callback, arg) => {
      step('evaluate');
      return structuredClone(invoke(callback, arg));
    },
  };
  const reader = createLiveReader({
    budgetMs,
    acquire: async () => { step('lock'); return async () => step('release'); },
    launch: async () => {
      step('launch');
      return { setDefaultTimeout() {}, setDefaultNavigationTimeout() {}, route: async () => {},
        newPage: async () => page, close: async () => step('close') };
    },
  });
  t.after(() => reader.close());
  return { reader, events, waits, textReads: () => textReads };
}

async function rejects(f, code, reason) {
  await assert.rejects(f.reader.getNotifications(), error => {
    assert.equal(error.code, code);
    assert.equal(error.notificationReason, reason);
    assert.deepEqual(safeError(error), { code, message: error.message });
    assert.equal(Object.hasOwn(error, 'cause'), false);
    assert.equal(Object.keys(error).includes('notificationReason'), false);
    assert.doesNotMatch([error.stack, JSON.stringify(error), JSON.stringify(safeError(error))].join(' '), new RegExp(secret));
    return true;
  });
  assert.equal(f.events.filter(event => event === 'navigation').length, 1);
  assert.deepEqual(f.events.slice(-2), ['close', 'release']);
}

for (const [label, options, reason, code = 'LIVE_UNAVAILABLE'] of [
  ['password form', { password: true }, 'login_required', 'LIVE_LOGIN_REQUIRED'],
  ['login redirect without a shell', { path: '/login', shell: false }, 'login_required'],
  ['wrong path', { path: '/other' }, undefined, 'LIVE_IDENTITY_MISMATCH'],
  ['unexpected error before commit', { fail: { navigation: new Error(secret) } }, 'navigation_failed'],
  ['network failure', { fail: { navigation: new Error(`page.goto: net::ERR_CONNECTION_RESET at ${secret}`) } }, 'network_error'],
  ['document never committed', { fail: { navigation: timeout() } }, 'navigation_timeout'],
  ['HTTP outage with apparent shell', { http: 503 }, 'navigation_failed'],
  ['200 but DOMContentLoaded stalled without a shell', { shell: false, fail: { load: timeout() } }, 'load_timeout'],
  ['shell check error', { fail: { app_boot: new Error(secret) } }, 'app_boot_failed'],
  ['200 and DOMContentLoaded but no app shell', { shell: false }, 'app_boot_timeout'],
  ['missing panel', { panel: false }, 'list_missing'],
  ['filtered panel', { filtered: true }, 'list_filtered'],
  ['no items at wait timeout', { rows: [] }, 'list_empty'],
  ['items disappeared after render', { cleared: true }, 'list_empty', 'LIVE_INCOMPLETE'],
  ['unfinished render', { rows: [{ body: secret }] }, 'list_render_timeout'],
  ['loading mask over items', { loading: true }, 'list_incomplete', 'LIVE_INCOMPLETE'],
  ['partial row after a valid row', { rows: [valid, { title: secret, body: '  ' }] }, 'list_incomplete', 'LIVE_INCOMPLETE'],
  ['oversized row', { rows: [{ title: secret, body: 'x'.repeat(4001) }] }, 'list_incomplete', 'LIVE_INCOMPLETE'],
  ['untrusted evaluation error', { fail: { evaluate: Object.assign(new Error(secret), {
    notificationReason: secret, code: secret, cause: secret,
  }) } }, 'list_render_failed'],
]) {
  test(`notification failure: ${label}`, async t => {
    await rejects(fixture(t, options), code, reason);
  });
}

test('headings under a fading loading mask wait in place; do not navigate twice', async t => {
  const f = fixture(t, { loading: 'brief' });
  assert.equal((await f.reader.getNotifications()).rows.length, 1);
  assert.equal(f.events.filter(event => event === 'navigation').length, 1);
});

test('a heading appearing after timeout cannot rescue the read or expose text', async t => {
  const f = fixture(t, { late: true });
  await rejects(f, 'LIVE_UNAVAILABLE', 'list_render_timeout');
  assert.equal(f.textReads(), 0);
  assert.equal(f.events.filter(event => event === 'evaluate').length, 1);
});

test('slow successful startup shares one budget and keeps the bounded notification result', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture(t, { rows: Array(32).fill(valid), spend: {
    lock: 1000, navigation: 2000, app_boot: 20_000, list_render: 3000,
  } });
  const result = await f.reader.getNotifications();
  assert.deepEqual(f.waits, [['navigation', 23_000], ['app_boot', 21_000], ['list_render', 6500]]);
  assert.equal(result.elapsedMs, 26_000);
  assert.equal(result.rows.length, 30);
  assert.deepEqual(result.rows[0], { title: 'Notice', body: 'Example' });
  assert.equal(result.coverage, 'latest_rendered_notifications');
  assert.equal(result.livePushVerified, false);
  assert.ok(!Object.hasOwn(result, 'notificationReason'));
  assert.deepEqual(f.events.slice(-2), ['close', 'release']);
});

test('the 20s observer budget bounds startup even with a delayed shell', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture(t, { budgetMs: 20_000, spend: { navigation: 3000, app_boot: 14_000 } });
  await rejects(f, 'LIVE_UNAVAILABLE', 'app_boot_timeout');
  assert.deepEqual(f.waits, [['navigation', 16_000], ['app_boot', 13_000], ['load', 100]]);
  assert.ok(!f.events.includes('list_render'));
});

test('a 15s document commit can succeed without resetting the 30s budget or navigating twice', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture(t, { spend: { navigation: 15_000, app_boot: 8000, list_render: 6000 } });
  const result = await f.reader.getNotifications();
  assert.equal(result.elapsedMs, 29_000);
  assert.deepEqual(f.waits, [['navigation', 24_000], ['app_boot', 9000], ['list_render', 6500]]);
});

test('slow document event does not block a verified live panel after 24s', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture(t, { budgetMs: 60_000, fail: { load: timeout() },
    spend: { navigation: 9400, app_boot: 29_000, list_render: 11_000 } });
  const result = await f.reader.getNotifications();
  assert.equal(result.elapsedMs, 49_400);
  assert.equal(result.rows.length, 1);
  assert.equal(f.events.includes('load'), false);
  assert.equal(f.events.filter(e => e === 'navigation').length, 1);
});

test('no shell after the observer startup allowance: no list or extra navigation', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture(t, { budgetMs: 60_000, fail: { load: timeout() }, spend: { navigation: 9000, app_boot: 40_000 } });
  await rejects(f, 'LIVE_UNAVAILABLE', 'load_timeout');
  assert.equal(f.textReads(), 0);
  assert.equal(f.events.filter(e => e === 'navigation').length, 1);
});

test('the session deadline wins over delayed evaluation', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture(t, { spend: { evaluate: 30_001 } });
  await rejects(f, 'LIVE_TIMEOUT', 'session_timeout');
});

test('setup and cleanup failures keep distinct codes and respect exclusive ownership', async t => {
  const setup = fixture(t, { fail: { launch: new Error(secret) } });
  await assert.rejects(setup.reader.getNotifications(), { code: 'LIVE_UNAVAILABLE', notificationReason: 'browser_setup' });
  assert.deepEqual(setup.events, ['lock', 'launch', 'release']);
  const fail = { close: new Error(secret) };
  const cleanup = fixture(t, { fail, shell: false });
  await assert.rejects(cleanup.reader.getNotifications(), { code: 'LIVE_CLEANUP_REQUIRED' });
  assert.ok(!cleanup.events.includes('release'));
  delete fail.close;
  await cleanup.reader.close();
  assert.deepEqual(cleanup.events.slice(-2), ['close', 'release']);
});

test('busy and pre-cancelled reads keep their public codes and never launch', async t => {
  const f = fixture(t, { fail: { lock: new Error(secret) } });
  await assert.rejects(f.reader.getNotifications(), { code: 'LIVE_BUSY' });
  await assert.rejects(f.reader.getNotifications(AbortSignal.abort()), { code: 'LIVE_CANCELLED' });
  assert.deepEqual(f.events, ['lock']);
});
