import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildPaidWatch } from '../build-imweb-paid-watch.mjs';
import { completeVideoAccess, validateVideoReadiness } from '../complete-imweb-video-access.mjs';
import { paidCatalog, renderPaidWatch } from '../lib/imweb-paid-watch.mjs';
import { runPaidMemberQA } from '../lib/imweb-paid-member-qa.mjs';
import { SITE, UNIT, STAFF_GROUP } from '../lib/imweb-staff-video-policy.mjs';
import { runStaffVideoSync, STAFF_VIDEO_POLICY } from '../lib/imweb-staff-video-sync.mjs';

const heading = 'ARCHIVE METHOD 캐딜락 흉추 가동성';
const pageTitle = heading + ' (ACA4) 구매자 전용 시청 페이지';
const watchPath = '/archive-method-watch-aca4';
const now = Date.parse('2026-12-15T11:00:00Z');
const groupCode = 'g1234';
const youtubeId = 'testVideo01';
const youtubeTitle = '캐딜락 흉추 가동성 풀영상 (ACA4) | ARCHIVE METHOD';
const blocked = { blocked: true, mediaCount: 0, exposesVideoId: false };
const buyer = () => ({ role: 'buyer', path: watchPath, pageTitle, headings: [heading], watchCodes: ['ACA4'],
  players: [{ youtubeId, title: heading, videoTitle: youtubeTitle }], startSeconds: 0, endSeconds: 3,
  signedOut: { ...blocked }, nonBuyer: { ...blocked } });
const row = () => ({ code: 'ACA4', watchPath, productNo: 29, groupCode, youtubeId, youtubeTitle,
  processing: 'succeeded', channelId: 'UCutXw1q-cPB2UbNLnnBMwpw', privacyStatus: 'unlisted', embeddable: true,
  playbackVerified: true, pageAccessVerified: true, paidPage: { hidden: true, classroomTitle: heading,
    classroomPath: watchPath, desktop: buyer(), mobile: buyer() } });
const proof = video => ({ siteCode: SITE, unitCode: UNIT, verifiedAt: new Date(now).toISOString(),
  nativePagesPublished: true, catalogConnectionVerified: true, videos: [video] });

function fixture() {
  const groups = [STAFF_GROUP, groupCode];
  const menu = { url: watchPath.slice(1), pageTitle, accessPermission: { type: 'group', groupCodes: groups } };
  const product = { siteCode: SITE, unitCode: UNIT, prodNo: 29, prodStatus: 'nosale', name: '[온라인] ARCHIVE METHOD 캐딜락 흉추가동성 (ACA4) 40D 이용권', prodType: 'subscribe',
    prodDigitalData: { subscribeData: { period: 40, group_code: groupCode } } };
  const read = args => {
    switch (args.join(' ')) {
      case 'config context': return { effective_profile: 'default', resolved_profile: { site_code: SITE, unit_code: UNIT },
        remote_context: { ready: true } };
      case 'member groups list --page 1 --limit 100': return { data: { list: [
        { siteCode: SITE, siteGroupCode: groupCode, title: 'ARCHIVE METHOD ACA4 40D' }
      ], totalCount: 1, currentPage: 1, totalPage: 1 } };
      case 'site menu --unit-code ' + UNIT: return { data: [menu] };
      case 'product get 29': return { data: product };
      default: assert.fail('Unexpected request');
    }
  };
  return { read, menu, product };
}

test('paid catalog and private widget bind one topic, one player and one route', () => {
  const catalog = paidCatalog();
  assert.equal(catalog.find(x => x.code === 'AR2-1').topic, '리포머 노스프링 시퀀스');
  for (const item of catalog) {
    const v = { ...row(), code: item.code, watchPath: item.path, youtubeTitle: item.topic + ' 풀영상 (' + item.code + ')' };
    const widget = renderPaidWatch(v);
    assert.equal(widget.html.split('<iframe ').length, 2);
    assert.ok(widget.html.includes('data-archive-pilates-watch-code="' + item.code + '"'));
    assert.equal(widget.html.split(item.heading.replaceAll('&', '&amp;')).length, 3);
    assert.equal(widget.pageTitle, item.pageTitle);
    assert.doesNotMatch(widget.html, /<script|수강생 공유/);
  }
  const source = fs.readFileSync(new URL('../../official-home/assets/imweb-my-classroom-20260723a.js', import.meta.url), 'utf8');
  for (const bad of [source.replace('캐딜락 흉추 가동성 (ACA4)', '캐딜락 (ACA4)'),
    source.replace('archive-method-watch-aca4', 'archive-method-watch-aca3'), source + source]) {
    assert.throws(() => paidCatalog(bad));
  }
});

test('generator produces a new private file and refuses append, overwrite and unsafe inputs', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'watch-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'manifest.json'), opts = { root, read: fixture().read };
  fs.writeFileSync(file, JSON.stringify(row()), { mode: 0o600 });
  const result = buildPaidWatch(file, opts);
  assert.equal(fs.statSync(result.output).mode & 0o777, 0o600);
  assert.throws(() => buildPaidWatch(file, opts), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(result.output, 'utf8'), renderPaidWatch(row()).html);
  fs.chmodSync(file, 0o644);
  assert.throws(() => buildPaidWatch(file, opts), /Private operations/);
});

test('wrong title, private media, appended classes, non-buyers or stale player block sync', async () => {
  for (const mutate of [v => delete v.paidPage, v => v.privacyStatus = 'public',
    v => v.privacyStatus = 'private', v => v.watchPath = '/private-lesson-test',
    v => v.youtubeId = [youtubeId], v => v.youtubeTitle = '캐딜락 흉추 가동성2 (ACA4)',
    v => v.youtubeTitle += ' (AB9)',
    v => v.embeddable = false, v => v.channelId = 'other', v => v.code = 'ACA3',
    v => v.youtubeTitle = '캐딜락 고강도 필라테스 (ACA4)', v => v.youtubeTitle += ' 수강생 공유',
    v => v.paidPage.hidden = false, v => v.paidPage.classroomTitle = '캐딜락',
    v => v.paidPage.desktop.role = 'staff', v => v.paidPage.desktop.headings.push('ACA5'),
    v => v.paidPage.desktop.pageTitle = '고강도', v => v.paidPage.mobile.watchCodes.push('AB9'),
    v => v.paidPage.mobile.players.push({youtubeId:'anotherFilm'}),
    v => v.paidPage.desktop.players[0].youtubeId = 'otherFilm01',
    v => v.paidPage.mobile.players[0].title = '기구', v => v.paidPage.mobile.endSeconds = 0,
    v => v.paidPage.desktop.signedOut.exposesVideoId = true, v => v.paidPage.mobile.nonBuyer.mediaCount = 1]) {
    const v = row(); mutate(v);
    await assert.rejects(completeVideoAccess(proof(v), { now, read: () => assert.fail('no API'),
      run: () => assert.fail('no writes') }), /Paid watch|Verified playback and protected page required/);
  }
  const twice = proof(row()); twice.videos.push(row());
  assert.throws(() => validateVideoReadiness(twice, now), /reused/);
});

test('paid completion never falls back to assigning individual video groups', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-sync-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'config.json'), JSON.stringify({
    siteCode: SITE, unitCode: UNIT, approved: true, policyVersion: STAFF_VIDEO_POLICY
  }), { mode: 0o600 });
  let released = false;
  await assert.rejects(runStaffVideoSync({ directory, requireCommonAccess: true, apply: true,
    acquireLock: async () => () => { released = true; }, run: () => assert.fail('no API')
  }), /Common STAFF access required/);
  assert.ok(released);
  assert.deepEqual(fs.readdirSync(directory), ['config.json']);
});

test('fresh native group, product, menu and independent post-sync ACL required', async () => {
  for (const mutate of [f => f.menu.accessPermission.groupCodes.push('g123abc'), f => f.menu.pageTitle = '고강도',
    f => f.product.siteCode = 'other', f => f.product.unitCode = 'other', f => f.product.prodStatus = 'sale',
    f => f.product.prodDigitalData.subscribeData.group_code = 'g666',
    f => f.product.prodDigitalData.subscribeData.period = 30, f => f.product.name = '캐딜락 (ACA4)']) {
    const f = fixture(); mutate(f);
    await assert.rejects(completeVideoAccess(proof(row()), { now, read: f.read, run: () => assert.fail('no writes') }), /Paid watch/);
  }
  const result = { ok: true, accessVerified: true, accessMode: 'common_staff_group_v1', verification: { ok: true,
    nativeAcl: { ok: true, mapping: [{ url: watchPath, groupCodes: [groupCode, STAFF_GROUP] }] } } };
  const opts = { now, read: fixture().read, memberQA: async () => [{
    receipt: { code: 'ACA4', restored: true, denialReverified: true }, paidPage: row().paidPage
  }], run: async options => {
    assert.equal(options.requireCommonAccess, true);
    return result;
  } };
  assert.equal((await completeVideoAccess(proof(row()), opts)).ok, true);
  result.verification.nativeAcl.mapping[0].groupCodes.push('g333');
  await assert.rejects(completeVideoAccess(proof(row()), opts), /native STAFF/);
});

function testMemberRun(options = {}) {
  const f = fixture(), uid = 'test-user', signal = new AbortController();
  const member = { siteCode:SITE, unitCode:UNIT, uid, memberCode:'test-member', name:'Codex 테스트',
    grade:'', group:['gaaa'], ...options.member };
  const pin = createHash('sha256').update([SITE,UNIT,'test-member',uid].join('|')).digest('hex');
  const h = { member, writes:[], events:[], phases:[], locked:false, sync:0 };
  const run = args => {
    if (args[0] === 'config') return { ...f.read(args), token:{status:'healthy'}, remote_context:{ ready:true, write_ready:true } };
    if (args[0] === 'safety') return { profile:'default', records:options.full ? [
      { day_key:'kst-day-' + Math.floor((Date.now()+32400000)/86400000), units:99 }] : [] };
    if (args[0] !== 'member' || args[1] === 'groups') return f.read(args);
    assert.ok(h.locked);
    if (args[1] === 'get') return structuredClone(member);
    assert.deepEqual(args.slice(0,5),['member','update','groups',uid,'--data']);
    const body = JSON.parse(args[5]);
    if (args.includes('--dry-run')) return {
      body, dry_run:true, method:'PUT', profile:'default', command_path:'member update groups',
      base_url:'https://openapi.imweb.me/', path:'/member-info/members/' + uid + '/groups',
      bulk_units:Math.max(1, body.groupCodes.length), confirmation_token:'fixture'
    };
    assert.deepEqual(args.slice(6),['--yes','--confirm-token','fixture']);
    h.writes.push(body.groupCodes);
    const n = h.writes.length;
    if (n === options.beforeTimeout) throw Error('unknown transport');
    if (n === 1 && options.delayed) return {};
    member.group = body.groupCodes;
    if (n === options.afterTimeout) throw Error('unknown transport');
    return {};
  };
  const read = args => args[0] === 'member' && args[1] === 'get' ? {data:run(args)} : run(args);
  const opts = { now, read, signal:signal.signal, memberQA:(rows,input) => runPaidMemberQA(rows,{
    ...input, pin,
    acquire:async () => { h.locked=true; return () => { h.locked=false; }; },
    openJournal:() => (record,done) => h.events.push([record.events.at(-1).state,!!done]),
    login:async callback => callback(uid,async (v,phase) => {
      h.phases.push(phase);
      if (phase === options.failure) throw Error('private page text');
      if (phase === 'buyer') {
        assert.deepEqual(member.group,['gaaa',groupCode]);
        if (options.drift) member.group.push('gbbb');
        if (options.interrupt) signal.abort();
        const view = () => ({ ...buyer(), classroomTitle:heading });
        const pages = { desktop:view(), mobile:view() };
        if (options.stalled) pages.mobile.endSeconds = 0;
        return pages;
      }
      assert.ok(!member.group.includes(groupCode));
      return { desktop:blocked, mobile:phase === options.leak ? {...blocked,exposesVideoId:true} : blocked };
    })
  }), run: async () => {
    h.sync++;
    if (options.stopDuringSync) signal.abort();
    assert.equal(h.locked,false);
    return { ok:true, accessVerified:true, accessMode:'common_staff_group_v1', verification:{ok:true,
      nativeAcl:{ok:true,mapping:[{url:watchPath,groupCodes:[groupCode,STAFF_GROUP]}]}} };
  }};
  const v = row();
  if (!options.oldProof) { v.paidPage = { hidden:true }; delete v.pageAccessVerified; }
  h.execute = () => completeVideoAccess(proof(v),opts);
  return h;
}

test('new paid registration and prior manual evidence both require the ordinary account and restoration', async () => {
  for (const oldProof of [false,true]) {
    const h = testMemberRun({oldProof});
    const out = await h.execute();
    assert.equal(out.ordinaryMemberChecks[0].restored,true);
    assert.deepEqual(h.writes,[['gaaa',groupCode],['gaaa']]);
    assert.deepEqual(h.phases,['signedOut','nonBuyer','buyer','restored']);
    assert.deepEqual(h.events.at(-1),['denial_reverified',true]);
    assert.equal(h.sync,1);
  }
});

test('wrong identity, existing rights, staff, leakage, or no recovery allowance cannot grant', async () => {
  for (const opts of [{member:{memberCode:'other'}},{member:{grade:'staff'}},{member:{group:[STAFF_GROUP]}},
    {member:{group:[groupCode]}},{leak:'signedOut'},{leak:'nonBuyer'},{full:true}]) {
    const h = testMemberRun(opts);
    await assert.rejects(h.execute(),/Paid watch:/);
    assert.equal(h.writes.length,0); assert.equal(h.sync,0); assert.equal(h.locked,false);
  }
});

test('playback failure, stop, post-restore leak and concurrent changes block sales without erasing other rights', async () => {
  for (const opts of [{failure:'buyer'},{leak:'restored'},{interrupt:true},{stalled:true},{drift:true}]) {
    const h = testMemberRun(opts);
    await assert.rejects(h.execute(),/Paid watch:/);
    assert.deepEqual(h.member.group,opts.drift ? ['gaaa','gbbb'] : ['gaaa']);
    assert.equal(h.writes.length,2); assert.equal(h.sync,0); assert.equal(h.locked,false);
  }
});

test('ambiguous writes are read back and never replayed, unresolved changes stay pending', async () => {
  for (const opts of [{beforeTimeout:1},{beforeTimeout:2},{afterTimeout:1}]) {
    const h = testMemberRun(opts);
    await assert.rejects(h.execute(),/Paid watch:/);
    assert.equal(h.writes.length,opts.beforeTimeout===1 ? 1 : 2);
    assert.equal(h.events.at(-1)[1],!!opts.afterTimeout);
    assert.equal(h.sync,0); assert.equal(h.locked,false);
  }
  const h = testMemberRun({afterTimeout:2});
  assert.ok((await h.execute()).ok);
  assert.deepEqual(h.member.group,['gaaa']); assert.equal(h.writes.length,2);
});

test('a delayed grant or missing final denial cannot close the pending journal', async () => {
  for (const opts of [{delayed:true},{failure:'restored'},{leak:'restored'}]) {
    const h = testMemberRun(opts);
    await assert.rejects(h.execute(),/Paid watch:/);
    assert.equal(h.events.at(-1)[1],false);
    assert.equal(h.writes.length,opts.delayed ? 1 : 2);
    assert.equal(h.sync,0);
  }
});

test('interruption during staff sync cannot produce a completion receipt', async () => {
  const h = testMemberRun({stopDuringSync:true});
  await assert.rejects(h.execute(), { name:'AbortError' });
  assert.deepEqual(h.member.group,['gaaa']);
  assert.equal(h.sync,1);
});
