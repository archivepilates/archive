import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const base = 'https://archivepilates.imweb.me';
const media = 'iframe[src*="youtube.com/embed"],iframe[src*="youtube-nocookie.com/embed"],video';
const ensure = (ok, step) => { if (!ok) throw Error('Paid browser: ' + step); };

export async function withOrdinaryMember(check) {
  const helper = '/Users/archivepilates/Library/Application Support/ARCHIVE PILATES/ImwebTestMember/login.mjs';
  const stat = fs.lstatSync(helper);
  ensure(stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077)
    && fs.realpathSync(helper) === helper, 'local login helper');
  const { withTestMember } = await import(pathToFileURL(helper).href);
  return withTestMember(async page => {
    const uid = await page.evaluate(() => window.MEMBER_UID);
    ensure(typeof uid === 'string' && uid.length > 0, 'login');
    return check(uid, (lesson, phase) => observePaidPage(page, uid, lesson, phase));
  });
}

// Preserve the authenticated context, not a copy of its storage or cookies.
async function mobileEmulation(page) {
  const client = await page.context().newCDPSession(page);
  const ua = await page.evaluate(() => navigator.userAgent);
  await client.send('Emulation.setUserAgentOverride', {
    userAgent: ua.replace(/\([^)]+\)/, '(Linux; Android 14; Pixel 8)').replace(/HeadlessChrome/, 'Chrome')
      .replace(' Safari/', ' Mobile Safari/'), platform: 'Android',
  });
  await client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3,
    mobile: true, screenWidth: 390, screenHeight: 844 });
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true });
}

async function layout(page, mobile, selector) {
  const ok = await page.evaluate(({ mobile, selector }) => {
    const w = document.documentElement.clientWidth;
    return (mobile ? Math.abs(w - 390) <= 1 && navigator.maxTouchPoints > 0 && /Mobile/.test(navigator.userAgent)
      : w >= 1024) && document.documentElement.scrollWidth <= w + 1
      && [...document.querySelectorAll(selector)].every(el => {
        const r = el.getBoundingClientRect();
        return !r.width || (r.left >= -1 && r.right <= w + 1);
      });
  }, { mobile, selector });
  ensure(ok, 'viewport or overflow');
}

async function classroom(page, uid, row, buyer, mobile) {
  const probe = base + row.watchPath + '?ap_classroom_fetch_probe=1';
  let fetched = false;
  const record = response => {
    if (response.url() === probe && response.ok()) fetched = true;
  };
  page.on('response', record);
  try {
    const response = await page.goto(base + '/48', { waitUntil: 'domcontentloaded' });
    ensure(response?.ok() && page.url() === base + '/48', 'classroom URL');
    await page.locator('html[data-ap-classroom-v2-complete] .apc-retry:enabled').waitFor({ timeout: 45000 });
    const state = await page.evaluate(expected => {
      const d = document.documentElement.dataset;
      return window.MEMBER_UID === expected && window.IS_GUEST !== true && d.apClassroomFetchFailures === '0'
        && ['ready','empty'].includes(d.apClassroomState) && d.apClassroomLastSource !== 'manual'
        && Number(d.apClassroomCardCount) === document.querySelectorAll('.apc-grid a.apc-card').length;
    }, uid);
    ensure(state, 'ordinary member or incomplete discovery');
    await layout(page, mobile, '.apc-card,.apc-account,.apc-btn');
    const card = page.locator('.apc-grid a.apc-card[href="' + row.watchPath + '"]');
    ensure(await card.count() === Number(buyer), 'wrong card availability');
    if (!buyer) return;
    ensure(await card.isVisible() && await card.locator('.apc-code').innerText() === row.code
      && (fetched || await page.evaluate(code => {
        const selectors = '#member_profile,.member_profile,#mobile_slide_menu_wrap .profile-area,#mobile_slide_menu_wrap .member-info,.profile-info,.dropdown-profile';
        return document.documentElement.dataset.apClassroomLastSource === 'profile'
          && [...document.querySelectorAll(selectors)].some(el => el.textContent.includes('ARCHIVE METHOD ' + code + ' 40D'));
      }, row.code)), 'missing native discovery');
    const title = (await card.locator('strong').innerText()).trim();
    await card.click();
    await page.waitForURL(base + row.watchPath, { waitUntil: 'domcontentloaded' });
    return title;
  } finally { page.off('response', record); }
}

async function denied(page, uid, row, mobile) {
  const response = await page.goto(base + row.watchPath, { waitUntil: 'domcontentloaded' });
  const url = new URL(page.url());
  ensure(url.origin === base && (response?.ok() || [401,403].includes(response?.status())), 'denial response');
  if (uid) {
    ensure(url.pathname === row.watchPath && await page.evaluate(id => window.MEMBER_UID === id
      && window.IS_GUEST !== true && /접근 권한이 없는 회원|권한이 없습니다/.test(document.body.innerText), uid),
    'nonbuyer denial');
  } else {
    ensure(url.pathname === '/login' && await page.locator('form input[type=password][name=passwd]').isVisible(),
      'signed-out login gate');
  }
  await layout(page, mobile, 'form input[type=password]');
  const mediaCount = await page.locator(media + ',.ap-watch,[data-archive-pilates-watch-code]').count();
  const exposesVideoId = (await page.content()).includes(row.youtubeId) || (await response.text()).includes(row.youtubeId);
  ensure(!mediaCount && !exposesVideoId, 'paid video exposed');
  return { blocked: true, mediaCount, exposesVideoId };
}

async function playback(page, uid, row, mobile) {
  const video = page.locator(media);
  await video.first().waitFor({ state: 'visible' });
  ensure(page.url() === base + row.watchPath && await page.evaluate(id => window.MEMBER_UID === id && window.IS_GUEST !== true, uid)
    && await video.count() === 1 && await page.locator('.ap-watch').count() === 1, 'watch page identity');
  const src = new URL(await video.getAttribute('src'), page.url());
  ensure(['https://www.youtube.com','https://www.youtube-nocookie.com'].includes(src.origin)
    && src.pathname === '/embed/' + row.youtubeId, 'wrong embed');
  await video.scrollIntoViewIfNeeded();
  await layout(page, mobile, '.ap-watch,.ap-watch h1,.ap-watch iframe');
  const frame = await (await video.elementHandle()).contentFrame();
  ensure(frame, 'player frame');
  const player = frame.locator('video.html5-main-video');
  await frame.locator('button.ytp-large-play-button').click({ timeout: 20000 });
  const sample = async after => {
    await frame.waitForFunction(t => {
      const v = document.querySelector('video.html5-main-video');
      return v && !v.paused && !v.error && Number.isFinite(v.duration) && v.duration > 0
        && v.currentTime > t && !document.querySelector('.ad-showing,.ytp-error');
    }, after, { timeout: 20000 });
    return player.evaluate(v => v.currentTime);
  };
  const startSeconds = await sample(0);
  const endSeconds = await sample(startSeconds + 1);
  const videoTitle = await frame.evaluate(() => document.querySelector('a.ytp-title-link')?.textContent.trim()
    || document.title.replace(/ - YouTube$/, '').trim());
  await player.evaluate(v => v.pause());
  return {
    role: 'buyer', path: new URL(page.url()).pathname, pageTitle: await page.title(),
    headings: await page.locator('.ap-watch h1').allTextContents(),
    watchCodes: await page.locator('[data-archive-pilates-watch-code]').evaluateAll(nodes =>
      nodes.map(n => n.dataset.archivePilatesWatchCode)),
    players: [{ youtubeId: src.pathname.split('/').at(-1), title: await video.getAttribute('title'), videoTitle }],
    startSeconds, endSeconds,
  };
}

export async function observePaidPage(session, uid, row, phase) {
  const result = {};
  for (const device of ['desktop', 'mobile']) {
    const mobile = device === 'mobile';
    const guest = phase === 'signedOut';
    const ctx = guest ? await session.context().browser().newContext({ locale: 'ko-KR', serviceWorkers: 'block' })
      : session.context();
    let page;
    try {
      page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      if (mobile) await mobileEmulation(page);
      else await page.setViewportSize({ width: 1440, height: 900 });
      const title = guest ? null : await classroom(page, uid, row, phase === 'buyer', mobile);
      result[device] = phase === 'buyer'
        ? { ...await playback(page, uid, row, mobile), classroomTitle: title }
        : await denied(page, guest ? null : uid, row, mobile);
    } catch (err) {
      // Never include page text, private video identifiers or network logs in a failure.
      const reason = err.message?.startsWith('Paid browser: ') ? err.message : 'page unavailable';
      throw Error('Paid watch: ' + device + ' ' + phase + ' ' + reason);
    } finally {
      if (guest) await ctx.close();
      else await page?.close();
    }
  }
  return result;
}
