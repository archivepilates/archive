import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { buildLanguageScript, pages, homeFile, scriptPath, scriptTag, imwebTag } from '../lib/site-languages.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const home = 'https://archivepilates.com';
const shop = 'https://archivepilates.imweb.me';
const asset = buildLanguageScript();

test('official pages reference the same validated classic language asset exactly once', () => {
  for (const route of pages) {
    const html = fs.readFileSync(homeFile(route), 'utf8');
    assert.equal(html.split(scriptTag).length, 2, route);
  }
  assert(!asset.includes('https://translate.'));
});

const fixture = [
  '<!doctype html><html lang="ko"><head><meta charset="utf-8">', imwebTag, '</head><body>',
  '<header id="doz_header_wrap"><div id="inline_header_normal"><div class="inline-col-group-right">',
  '<a data-toggle="dropdown" href="https://archivepilates.com/">아카이브홈</a></div></div></header>',
  '<main><h1>영상구매</h1><a href="https://archivepilates.com/teams">팀아카이브</a>',
  '<blockquote>영상구매</blockquote><form><input value="구매"><button>구매</button></form>',
  '<section class="apvd-filters"><label class="apvd-field"><select>',
  '<option value="체어">체어</option></select></label></section>',
  '<select id="order"><option value="체어">체어</option></select>',
  '<div class="review_txt">구매</div><div class="new-item"></div>',
  '<button data-toggle="dropdown" id="dates">수강일 (필수)</button><div id="options" hidden>수강일</div>',
  '<script>document.querySelector("#dates").onclick = () => {',
  '  for (const link of document.querySelectorAll("a[data-toggle=dropdown]")) {',
  '    if (link.hash) document.querySelector(link.hash);',
  '  }',
  '  document.querySelector("#options").toggleAttribute("hidden");',
  '};</script></main></body></html>'
].join('');

test('browser language, explicit overrides, dynamic product labels and checkout isolation', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const [locale, expected] of [['ko-KR','ko'], ['ja-JP','ja'], ['en-GB','en'], ['fr-FR','en']]) {
      const context = await browser.newContext({ locale, serviceWorkers: 'block' });
      try {
        let loads = 0;
        const errors = [];
        const page = await context.newPage();
        page.on('pageerror', err => errors.push(err.message));
        await context.route('**/*', r => {
          const url = r.request().url();
          if (url === home + scriptPath) {
            loads++;
            return r.fulfill({ contentType: 'application/javascript', body: asset });
          }
          if (r.request().isNavigationRequest()) {
            const body = url.startsWith(shop + '/') ? fixture : fs.readFileSync(homeFile('/teams'), 'utf8');
            return r.fulfill({ contentType: 'text/html; charset=utf-8', body });
          }
          return r.abort();
        });
        await page.goto(shop + '/17');
        const language = () => page.locator('html').getAttribute('lang');
        const picker = page.locator('.ap-language select');
        assert.equal(await language(), expected);
        assert.equal(await picker.inputValue(), 'auto');
        const menu = page.locator('a[data-toggle=dropdown]');
        for (const choice of ['ko', 'ja', 'en', 'auto']) {
          await picker.selectOption(choice);
          assert.equal(await menu.getAttribute('href'), home + '/#ap-lang-' + choice);
          await page.locator('#dates').click();
          assert.equal(await page.locator('#options').isVisible(), true);
          await page.locator('#dates').click();
          assert.equal(await page.locator('#options').isVisible(), false);
        }
        await page.goto(shop + '/18/?idx=1#ap-lang=ko');
        assert.equal(await language(), 'ko');
        assert.equal(await menu.getAttribute('href'), home + '/#ap-lang-ko');
        assert.equal(page.url(), shop + '/18/?idx=1');
        await picker.selectOption('ja');
        await page.reload();
        assert.equal(await language(), 'ja');
        assert.equal(await page.locator('h1').textContent(), '動画購入');
        await page.locator('.new-item').evaluate(el => { el.textContent = '체어 · 전신 통합 움직임 (ACH10)'; });
        assert.match(await page.locator('.new-item').textContent(), /チェア.+ACH10/);
        await picker.selectOption('en');
        assert.match(await page.locator('.new-item').textContent(), /^Chair:.+ACH10/);
        assert.equal(await page.locator('.apvd-field select').inputValue(), '체어');
        assert.equal(await page.locator('.apvd-field option').textContent(), 'Chair');
        assert.equal(await page.locator('#order option').textContent(), '체어');
        assert.equal(await page.locator('.review_txt').textContent(), '구매');
        assert.equal(await page.locator('form input').inputValue(), '구매');
        assert.equal(await page.locator('form button').textContent(), '구매');
        assert.equal(await page.locator('blockquote').textContent(), '영상구매');
        const cross = await page.locator('main a').getAttribute('href');
        assert.equal(cross, home + '/teams#ap-lang-en');
        await picker.selectOption('ko');
        assert.equal(await page.locator('.new-item').textContent(), '체어 · 전신 통합 움직임 (ACH10)');
        await page.goto(cross);
        assert.equal(await language(), 'en');
        assert.equal(page.url(), home + '/teams');
        await picker.selectOption('auto');
        assert.equal(await language(), expected);
        const before = loads;
        for (const url of ['/login', '/shop_cart', '/shop_payment', '/shop_mypage/', '/48', '/17?mode=edit', '/admin/']) {
          await page.goto(shop + url);
          assert.equal(await picker.count(), 0);
          assert.equal(await language(), 'ko');
        }
        assert.equal(loads, before);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
