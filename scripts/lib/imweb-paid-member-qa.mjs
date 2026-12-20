import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { archiveAutomationPath } from './archive-automation-paths.mjs';
import { acquireStudioMateBrowserLock } from './studiomate-browser-lock.mjs';
import { SITE, UNIT, STAFF_GROUP, assertMemberPreserved } from './imweb-staff-video-policy.mjs';
import { MEMBER_GROUP_LOCK, staffImweb, staffPages } from './imweb-staff-video-sync.mjs';
import { checkPaidInputs, checkPaidReadback, paidSourceCheck } from './imweb-paid-watch.mjs';
import { isLocalImwebWriteQuotaFailure } from './imweb-read-failure.mjs';
import { withOrdinaryMember } from './imweb-paid-browser.mjs';

const testMember = 'b02ab869ee61ba63e3ebc5bd4b974cd765f7a02392dd94207adc32cfd14dcfdf';
const requireQA = (ok, reason) => { if (!ok) throw Error('Paid watch: ' + reason); };
const equal = (a,b) => isDeepStrictEqual([...a].sort(), [...b].sort());
const hash = s => createHash('sha256').update(s).digest('hex');
const stamp = () => new Date().toISOString();

function journal() {
  const dir = archiveAutomationPath('operations', 'paid-test-member');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  const stat = fs.lstatSync(dir);
  requireQA(fs.realpathSync(dir) === dir && stat.isDirectory() && stat.uid === process.getuid()
    && !(stat.mode & 0o077), 'private journal required');
  const file = path.join(dir, 'pending.json');
  requireQA(!fs.lstatSync(file, { throwIfNoEntry: false }), 'prior test membership unresolved; reconcile before retry');
  return (record, done = false) => {
    const temp = path.join(dir, randomUUID() + '.tmp');
    fs.writeFileSync(temp, JSON.stringify(record) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temp, file);
    if (done) fs.renameSync(file, path.join(dir, record.id + '.json'));
  };
}

function checkContext(run) {
  const c = run(['config','context']);
  requireQA(c.effective_profile === 'default' && c.resolved_profile?.site_code === SITE
    && c.resolved_profile.unit_code === UNIT && c.remote_context?.write_ready === true
    && c.token?.status === 'healthy', 'wrong profile or auth');
}

function member(run, uid, pin) {
  const m = run(['member','get',uid,'--unit-code',UNIT]).data;
  requireQA(m?.siteCode === SITE && m.unitCode === UNIT && m.uid === uid && m.name === 'Codex 테스트'
    && hash([SITE,UNIT,m.memberCode,m.uid].join('|')) === pin && !m.grade && Array.isArray(m.group)
    && m.group.every(g => typeof g === 'string' && /^g[0-9a-f]+$/.test(g) && g !== STAFF_GROUP)
    && new Set(m.group).size === m.group.length, 'ordinary test member identity');
  return m;
}

function prepare(run, uid, groups) {
  const body = { unitCode: UNIT, groupCodes: groups };
  const args = ['member','update','groups',uid,'--data',JSON.stringify(body)];
  const d = run([...args,'--dry-run']);
  requireQA(d.dry_run === true && d.method === 'PUT' && d.profile === 'default'
    && d.base_url === 'https://openapi.imweb.me/' && d.path === '/member-info/members/' + uid + '/groups'
    && d.command_path === 'member update groups' && isDeepStrictEqual(d.body,body)
    && d.confirmation_token && Number.isSafeInteger(d.bulk_units) && d.bulk_units > 0, 'unexpected group preparation');
  args.push('--yes','--confirm-token',d.confirmation_token);
  if (d.safety?.bulk_confirmation_required_for_execute) {
    const bulk = d.bulk_confirmation_token || d.safety.bulk_confirmation_token;
    requireQA(bulk, 'missing group confirmation');
    args.push('--bulk-confirm-token',bulk);
  }
  return { args, units: d.bulk_units };
}

function checkRoom(run, cost) {
  const day = 'kst-day-' + Math.floor((Date.now() + 9 * 3600000) / 86400000);
  const log = run(['safety','write-log','--limit','101']);
  requireQA(log.profile === 'default' && Array.isArray(log.records)
    && log.records.every(r => /^kst-day-\d+$/.test(r.day_key) && Number.isSafeInteger(r.units) && r.units > 0),
  'local quota unknown');
  const used = log.records.filter(r => r.day_key === day).reduce((sum,r) => sum + r.units, 0);
  requireQA(used + cost <= 100, 'insufficient local allowance for grant and restoration');
}

function checkDenial(views) {
  for (const v of [views?.desktop, views?.mobile]) {
    requireQA(v?.blocked === true && v.mediaCount === 0 && v.exposesVideoId === false, 'access not denied');
  }
}

// Hold the existing member writer lock only for a single product, not during STAFF sync.
async function checkOne(row, uid, observe, { run, pin, save, signal, fresh }) {
  const get = () => member(run, uid, pin);
  const source = () => paidSourceCheck([row],run,staffPages,{ requireClosed:true });
  source();
  const before = get();
  requireQA(!before.group.includes(row.groupCode) && before.group.length < 50, 'existing access or group limit');
  const signedOut = await observe(row,'signedOut');
  checkDenial(signedOut);
  const nonBuyer = await observe(row,'nonBuyer');
  checkDenial(nonBuyer);
  source();
  checkContext(run);
  const target = [...before.group, row.groupCode];
  const grant = prepare(run, uid, target);
  const restoreCost = prepare(run, uid, before.group).units;
  checkRoom(run, grant.units + restoreCost);
  assertMemberPreserved(before, get(), before.group);
  const record = { id: randomUUID(), code: row.code, productNo: row.productNo, group: row.groupCode,
    baseline: before.group, began: stamp(), events: [] };
  const mark = (state, done) => {
    record.events.push({ state, at: stamp() });
    save(record, done);
  };
  fresh();
  signal?.throwIfAborted();
  mark('grant_intent');
  let grantVerified = false, cleared = false, result;
  try {
    try {
      run(grant.args);
    } catch (e) {
      if (isLocalImwebWriteQuotaFailure(e)) {
        assertMemberPreserved(before, get(), before.group);
        mark('grant_blocked_before_dispatch',true);
        cleared = true;
        throw Object.assign(Error('Paid watch: native test grant required'), { code:'IMWEB_NATIVE_ADMIN_REQUIRED' });
      }
      throw Error('Paid watch: grant result uncertain');
    }
    assertMemberPreserved(before, get(), target);
    grantVerified = true;
    mark('grant_verified');
    signal?.throwIfAborted();
    const buyer = await observe(row,'buyer');
    requireQA(buyer.desktop.classroomTitle === buyer.mobile.classroomTitle, 'different classroom titles');
    const device = key => ({ ...buyer[key], signedOut:signedOut[key], nonBuyer:nonBuyer[key] });
    result = { hidden: true, classroomTitle: buyer.desktop.classroomTitle, classroomPath: row.watchPath,
      desktop: device('desktop'), mobile: device('mobile') };
    checkPaidReadback([{ ...row, paidPage:result }]);
    signal?.throwIfAborted();
    record.devices = Object.fromEntries(['desktop','mobile'].map(key => [key, {
      signedOutBlocked: signedOut[key].blocked, nonBuyerBlocked: nonBuyer[key].blocked,
      playbackSeconds: buyer[key].endSeconds - buyer[key].startSeconds,
    }]));
  } finally {
    if (!cleared) {
      // Never replay a timed-out update or overwrite unrelated concurrent changes.
      checkContext(run);
      const live = get();
      if (live.group.includes(row.groupCode)) {
        const remaining = live.group.filter(g => g !== row.groupCode);
        const restore = prepare(run, uid, remaining);
        assertMemberPreserved(live, get(), live.group);
        mark('restore_intent');
        try { run(restore.args); }
        catch (e) {
          if (isLocalImwebWriteQuotaFailure(e)) {
            mark('restore_blocked_before_dispatch');
            throw Object.assign(Error('Paid watch: native test restoration required'), { code:'IMWEB_NATIVE_ADMIN_REQUIRED' });
          }
          mark('restore_uncertain');
        }
        assertMemberPreserved(live, get(), remaining);
      } else {
        requireQA(grantVerified, 'unknown grant; check pending record before any retry');
      }
      assertMemberPreserved(before, get(), before.group);
      mark('restored');
      checkDenial(await observe(row,'restored'));
      assertMemberPreserved(before, get(), before.group);
      record.restorationVerifiedAt = stamp();
      mark('denial_reverified', true);
    }
  }
  signal?.throwIfAborted();
  return { paidPage:result, receipt: { id:record.id, code:row.code, restored:true,
    denialReverified:true, verifiedAt:record.restorationVerifiedAt } };
}

export async function runPaidMemberQA(rows, { run = staffImweb, login = withOrdinaryMember,
  acquire = acquireStudioMateBrowserLock, openJournal = journal, pin = testMember, signal, fresh } = {}) {
  checkPaidInputs(rows);
  try {
    return await login(async (uid, observe) => {
      const results = [];
      for (const row of rows) {
        fresh();
        signal?.throwIfAborted();
        const release = await acquire({ lockPath:MEMBER_GROUP_LOCK, owner:'paid-test-member', waitMs:0, staleMs:600000 });
        try {
          const save = openJournal();
          results.push(await checkOne(row,uid,observe,{ run, pin, save, signal, fresh }));
        } finally { await release(); }
      }
      return results;
    });
  } catch (error) {
    if (error.code === 'IMWEB_NATIVE_ADMIN_REQUIRED' || error.message?.startsWith('Paid watch: ')) throw error;
    throw Error('Paid watch: check test login, member and restoration journal; no automatic retry');
  }
}
