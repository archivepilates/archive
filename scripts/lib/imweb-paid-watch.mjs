import fs from 'node:fs';
import { SITE, UNIT, STAFF_GROUP } from './imweb-staff-video-policy.mjs';

const source = new URL('../../official-home/assets/imweb-my-classroom-20260723a.js', import.meta.url);
const apparatus = { AR: '리포머', AB: '바렐', ACH: '체어', ACA: '캐딜락' };
const compact = s => s.normalize('NFC').replace(/\s+/g, '');
const escape = s => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const requireMatch = (ok, message) => { if (!ok) throw Error('Paid watch: ' + message); };
const unique = (list, select) => new Set(list.map(select)).size === list.length;
const exactGroups = (codes, group) => Array.isArray(codes) && codes.length === 2
  && group !== STAFF_GROUP && codes.includes(group) && codes.includes(STAFF_GROUP);

// The public catalog contains labels and routes only. Never put the media map there.
export function paidCatalog(text = fs.readFileSync(source, 'utf8')) {
  const sections = text.split('// <archive-paid-video-classroom-catalog:begin>');
  const match = sections[1]?.match(/^\s*var PAID_VIDEO_CATALOG=(\[[\s\S]*?\]);\s*\/\/ <archive-paid-video-classroom-catalog:end>/);
  requireMatch(sections.length === 2 && match, 'missing or ambiguous catalog');
  const list = JSON.parse(match[1]);
  requireMatch(list.length && unique(list, r => r.code) && unique(list, r => r.path), 'duplicate code or path');
  return list.map(({ code, path, title, ...extra }) => {
    const prefix = /^(AR|AB|ACH|ACA)\d+(?:-\d+)?$/.exec(code)?.[1];
    const suffix = ' (' + code + ')';
    requireMatch(prefix && !Object.keys(extra).length && path === '/archive-method-watch-' + code.toLowerCase()
      && title.endsWith(suffix), 'invalid catalog binding');
    const topic = title.slice(0, -suffix.length);
    requireMatch(topic.startsWith(apparatus[prefix] + ' ') && topic.trim() === topic
      && !/[<>\r\n]|수강생\s*공유|https?:/i.test(topic), 'missing apparatus or topic');
    const heading = 'ARCHIVE METHOD ' + topic;
    return { code, path, heading, topic, pageTitle: heading + suffix + ' 구매자 전용 시청 페이지' };
  });
}

export function paidLesson(row, catalog = paidCatalog()) {
  const item = catalog.find(x => x.path === row.watchPath);
  requireMatch(item && item.code === row.code && Number.isSafeInteger(row.productNo) && row.productNo > 0
    && typeof row.groupCode === 'string' && /^g[0-9a-f]+$/.test(row.groupCode)
    && row.groupCode !== STAFF_GROUP, 'wrong product or path');
  const yt = row.youtubeTitle;
  const codes = typeof yt === 'string' && yt.match(/\((?:AR|AB|ACH|ACA)\d+(?:-\d+)?\)/gi);
  // Compare the whole lesson name, not a shared prefix such as "외부 피드백" vs "외부 피드백2".
  const name = codes?.length === 1 && compact(yt.split(codes[0])[0]).replace(/^ARCHIVEMETHOD/, '').replace(/풀영상$/, '');
  requireMatch(row.channelId === 'UCutXw1q-cPB2UbNLnnBMwpw' && typeof row.youtubeId === 'string'
    && /^[\w-]{11}$/.test(row.youtubeId)
    && row.processing === 'succeeded' && row.privacyStatus === 'unlisted' && row.embeddable === true
    && name === compact(item.topic) && codes[0] === '(' + item.code + ')'
    && !/수강생\s*공유|미리보기|#shorts/i.test(yt),
  'expected matching unlisted full lesson');
  return item;
}

export function renderPaidWatch(row) {
  const { code, heading, pageTitle } = paidLesson(row);
  const title = escape(heading);
  const html = `<section class="ap-watch" data-archive-pilates-watch-code="${code}" style="box-sizing:border-box;width:100%;max-width:68rem;margin:auto;padding:1.25rem 1rem;word-break:keep-all;overflow-wrap:anywhere">
  <p style="font-weight:700;color:#8c3425">ARCHIVE PILATES · BUYER ACCESS</p>
  <h1 style="font-size:1.6rem;line-height:1.4">${title}</h1>
  <p>${code} · 구매 후 40일 시청</p>
  <iframe title="${title}" src="https://www.youtube.com/embed/${row.youtubeId}?rel=0" width="1280" height="720" style="display:block;width:100%;height:auto;aspect-ratio:16/9;border:0" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
  <p>무단 저장, 녹화, 복제, 공유, 재배포는 금지됩니다.</p>
  <a href="/48" style="display:inline-flex;min-height:44px;align-items:center">내 강의실로 돌아가기</a>
</section>`;
  return { pageTitle, html };
}

export function checkPaidInputs(rows) {
  const catalog = paidCatalog();
  for (const key of ['watchPath', 'productNo', 'groupCode', 'youtubeId']) {
    requireMatch(unique(rows, r => r[key]), 'reused ' + key);
  }
  for (const row of rows) {
    paidLesson(row, catalog);
    requireMatch(row.paidPage?.hidden === true, 'hidden menu required');
  }
}

export function checkPaidReadback(rows) {
  checkPaidInputs(rows);
  const catalog = paidCatalog();
  for (const row of rows) {
    const { code, path, heading, pageTitle } = paidLesson(row, catalog);
    const proof = row.paidPage;
    requireMatch(proof?.hidden === true && proof.classroomTitle === heading
      && proof.classroomPath === path, 'hidden menu or classroom mismatch');
    for (const device of ['desktop', 'mobile']) {
      const page = proof[device];
      const one = (a, expected) => Array.isArray(a) && a.length === 1 && a[0] === expected;
      requireMatch(page?.role === 'buyer' && page.path === path && page.pageTitle === pageTitle
        && one(page.headings, heading) && one(page.watchCodes, code) && Array.isArray(page.players)
        && page.players.length === 1 && page.players[0]?.youtubeId === row.youtubeId
        && page.players[0].title === heading && page.players[0].videoTitle === row.youtubeTitle
        && Number.isFinite(page.startSeconds) && page.startSeconds >= 0
        && Number.isFinite(page.endSeconds) && page.endSeconds > page.startSeconds,
      device + ' requires one matching player and verified buyer playback');
      for (const state of ['signedOut', 'nonBuyer']) {
        requireMatch(page[state]?.blocked === true && page[state].mediaCount === 0
          && page[state].exposesVideoId === false, device + ' access not isolated');
      }
    }
  }
}

export function verifyPaidSources(rows, run, groups, menus, { published = true, requireClosed = false } = {}) {
  const catalog = paidCatalog();
  for (const row of rows) {
    const item = paidLesson(row, catalog);
    const product = run(['product', 'get', String(row.productNo)]).data;
    const sub = product?.prodDigitalData?.subscribeData;
    if (requireClosed) requireMatch(product?.prodStatus === 'nosale', 'new product must remain hidden');
    const group = groups.filter(g => g.siteCode === SITE && g.title === 'ARCHIVE METHOD ' + item.code + ' 40D');
    requireMatch(product?.siteCode === SITE && product.unitCode === UNIT && product.prodNo === row.productNo
      && product.prodType === 'subscribe' && sub?.period === 40
      && compact(product.name).includes(compact(item.heading + ' (' + item.code + ')'))
      && sub.group_code === row.groupCode && group.length === 1 && group[0].siteGroupCode === row.groupCode,
    'product, title or 40-day group mismatch');
    const matches = menus.filter(m => ('/' + m.url.replace(/^\//, '')).replace(/\/$/, '') === item.path);
    const m = matches[0];
    requireMatch(matches.length === 1 && m.accessPermission?.type === 'group'
      && exactGroups(m.accessPermission.groupCodes, row.groupCode)
      && (!published || m.pageTitle === item.pageTitle), 'native page title or ACL mismatch');
  }
}

export function paidSourceCheck(rows, run, readGroups, options) {
  const context = run(['config', 'context']);
  requireMatch(context.effective_profile === 'default' && context.resolved_profile?.site_code === SITE
    && context.resolved_profile.unit_code === UNIT && context.remote_context?.ready === true, 'unexpected Imweb context');
  verifyPaidSources(rows, run, readGroups(run, ['member', 'groups', 'list']),
    run(['site', 'menu', '--unit-code', UNIT]).data, options);
}
