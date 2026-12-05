import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { imwebJson, readReferralMembers, IMWEB_REFERRAL_SCOPE } from './lib/imweb-referral-source.mjs';
import { STAFF_GRADE, protectedPurchaseGroups } from './lib/imweb-staff-video-policy.mjs';
import { MEMBER_GROUP_LOCK, staffPages } from './lib/imweb-staff-video-sync.mjs';
import { acquireStudioMateBrowserLock } from './lib/studiomate-browser-lock.mjs';
import { sanitizeImwebFailureDetails, TRANSIENT_READ_CODE } from './lib/imweb-read-failure.mjs';
import { E261017_SHARE, STUDENT_SHARE_SOURCES, STUDENT_SHARE_DAYS, STUDENT_SHARE_WINDOW_MS, shareInstant,
  firstVerifiedShareWindow, assertSharePolicy, validatedShareEntries, studentShareSourceDirectory } from './lib/imweb-student-share-policy.mjs';

export const GROUP = E261017_SHARE.groupCode;
export const POLICY_ID = E261017_SHARE.policyId;
export const DAYS = STUDENT_SHARE_DAYS;
export const EXPIRY_RATE_LIMIT_CODE = 'EXPIRY_PROVIDER_RATE_LIMIT';
const MEMBER_FIELDS = ['uid', 'memberCode', 'name', 'unitCode', 'siteCode', 'callnum', 'email', 'grade', 'point', 'coupon'];
const memberHash = member => createHash('sha256').update(JSON.stringify(MEMBER_FIELDS.map(key => member[key]))).digest('hex');
const expiryImwebJson = args => imwebJson(args, { retryRateLimit: false });
const readExpiryMembers = run => readReferralMembers({ run, maxPages: 100 }).members;

function expiryRead(phase, read) {
  try { return read(); }
  catch (error) {
    const details = sanitizeImwebFailureDetails(error.failureDetails);
    if (![TRANSIENT_READ_CODE, 'IMWEB_REQUEST_FAILED'].includes(error.code)
        || details.statusCode !== 429 || details.failureKind) throw error;
    throw Object.assign(Error('Imweb expiry read rate limited before any new write intent'), {
      code: EXPIRY_RATE_LIMIT_CODE, failureDetails: { ...details, phase },
    });
  }
}

export function groupCodes(member) {
  if (!Array.isArray(member.group)) throw Error('Missing member groups');
  const values = member.group.map(value => typeof value === 'string' ? value : value?.groupCode || value?.code);
  if (values.some(value => typeof value !== 'string' || !value)) throw Error('Invalid member group');
  return [...new Set(values)];
}

function instant(value) {
  return shareInstant(value);
}

export function entitlementFromGrant(memberCode, grant, now, source = E261017_SHARE) {
  const GROUP = source.groupCode, POLICY_ID = source.policyId;
  if (!/^m[0-9a-f]+$/.test(memberCode) || grant.status !== 'group_verified'
      || ((grant.kind === 'student_share_existing_staff' || grant.attendanceEvidence?.status === 'both_sessions_registered')
        && grant.attendanceEvidence?.memberCode !== memberCode)
      || !Array.isArray(grant.beforeGroups)
      || !grant.afterGroups?.includes(GROUP) || grant.existingGroupsPreserved !== true) {
    throw Error('First verified student-share grant evidence required');
  }
  if (grant.grantedAt !== undefined && instant(grant.grantedAt) !== instant(grant.verifiedAt)) throw Error('Conflicting first grant timestamps');
  if (instant(grant.verifiedAt) > now) throw Error('Grant timestamp is in the future');
  const window = firstVerifiedShareWindow(grant, GROUP, now);
  return { policyId: POLICY_ID, memberCode, groupCode: GROUP,
    ...window,
    status: 'active', grantEvidence: grant.kind === 'student_share_operator_confirmed_manual'
      ? 'manualImmediateGrants:operator_confirmed_manual_grant'
      : grant.kind === 'student_share_existing_staff'
      ? 'manualImmediateGrants:independent_attendance_share_on_staff'
      : 'manualImmediateGrants:first_verified_transition' };
}

export function removalPlan(member, entitlement, now, source = E261017_SHARE) {
  const GROUP = source.groupCode, POLICY_ID = source.policyId;
  if (member.memberCode !== entitlement.memberCode || member.siteCode !== IMWEB_REFERRAL_SCOPE.siteCode
      || member.unitCode !== IMWEB_REFERRAL_SCOPE.unitCode || entitlement.policyId !== POLICY_ID
      || entitlement.groupCode !== GROUP || !['active', 'revoked', 'removed_externally'].includes(entitlement.status)
      || instant(entitlement.expiresAt) !== instant(entitlement.grantedAt) + STUDENT_SHARE_WINDOW_MS) {
    throw Error('Member or entitlement scope mismatch');
  }
  const beforeGroups = groupCodes(member);
  if (entitlement.status === 'revoked' || entitlement.status === 'removed_externally') return { action: 'terminal' };
  if (instant(entitlement.expiresAt) > now) return { action: 'not_due' };
  if (entitlement.revocation?.status === 'intent' || entitlement.revocation?.status === 'result_unknown') {
    if (!beforeGroups.includes(GROUP)) return { action: 'reconcile_absent_unknown' };
    return { action: 'review_unknown_result' };
  }
  if (!beforeGroups.includes(GROUP)) return { action: 'already_absent' };
  if (member.grade === STAFF_GRADE) return { action: 'staff_access_preserved' };
  return { action: 'remove_group_only', beforeGroups, afterGroups: beforeGroups.filter(code => code !== GROUP) };
}

export function verifyRemoval(before, after, expected) {
  if (MEMBER_FIELDS.some(key => !isDeepStrictEqual(before[key], after[key]))) throw Error('Unrelated member field changed');
  if (!isDeepStrictEqual([...groupCodes(after)].sort(), [...expected].sort())) throw Error('Group-only removal readback mismatch');
}

export function reconcile(state, { now = Date.now(), apply = false, adopt = false,
  run = expiryImwebJson, readMembers = () => readExpiryMembers(run), save = () => {}, source = E261017_SHARE } = {}) {
  if (!STUDENT_SHARE_SOURCES.includes(source)) throw Error('Unregistered share source');
  const GROUP = source.groupCode;
  if (!apply) state = structuredClone(state);
  try { assertSharePolicy(state, source); } catch { throw Error('Approved access policy required'); }
  validatedShareEntries({ ...state, entitlements: state.entitlements === undefined ? {} : state.entitlements }, source, now);
  let members;
  state.entitlements ??= {};
  const outcomes = [];
  const memberFor = (code, preWrite = false) => {
    const read = (phase, load) => preWrite ? expiryRead(phase, load) : load();
    members ??= read('expiry_member_list', readMembers);
    const matches = members.filter(member => member.memberCode === code);
    if (matches.length !== 1) throw Error('Recorded member not uniquely found');
    const member = read('expiry_member_detail', () => run(['member', 'get', matches[0].uid]).data);
    if (member?.memberCode !== code || member.siteCode !== IMWEB_REFERRAL_SCOPE.siteCode
        || member.unitCode !== IMWEB_REFERRAL_SCOPE.unitCode) throw Error('Member detail scope mismatch');
    return member;
  };
  const verifyGroupAbsence = code => {
    const groupMembers = run(['member', 'groups', 'members', GROUP]).data;
    const rows = Array.isArray(groupMembers) ? groupMembers : groupMembers?.list;
    if (!Array.isArray(rows) || (groupMembers?.totalCount !== undefined && groupMembers.totalCount !== rows.length)
        || rows.some(row => row.memberCode === code)) throw Error('Independent group readback failed');
  };
  if (adopt) {
    for (const [code, grant] of Object.entries(state.manualImmediateGrants || {})) {
      if (state.entitlements[code]) continue;
      const entry = entitlementFromGrant(code, grant, now, source);
      if (!groupCodes(memberFor(code)).includes(GROUP)) throw Error('Recorded grant is not currently present');
      outcomes.push({ memberCode: code, action: 'adopt_verified_grant', expiresAt: entry.expiresAt });
      if (apply) { state.entitlements[code] = entry; save(state); }
    }
  }
  for (const [code, entry] of Object.entries(state.entitlements)) {
    if (code !== entry.memberCode) throw Error('Entitlement key mismatch');
    const localAction = entry.status !== 'active' ? 'terminal' : instant(entry.expiresAt) > now ? 'not_due' : null;
    if (localAction) {
      outcomes.push({ memberCode: code, action: localAction, expiresAt: entry.expiresAt });
      continue;
    }
    const unknown = ['intent', 'result_unknown'].includes(entry.revocation?.status);
    const before = memberFor(code, !unknown);
    const plan = removalPlan(before, entry, now, source);
    outcomes.push({ memberCode: code, action: plan.action, expiresAt: entry.expiresAt });
    if (plan.action === 'review_unknown_result') throw Error('Prior removal result unresolved; do not repeat write');
    if (plan.action === 'staff_access_preserved') continue;
    if (plan.action === 'reconcile_absent_unknown') {
      if (!apply) continue;
      const receipt = entry.revocation;
      if (!Array.isArray(receipt.beforeGroups) || !Array.isArray(receipt.afterGroups)
          || !isDeepStrictEqual(receipt.beforeGroups.filter(group => group !== GROUP), receipt.afterGroups)
          || receipt.afterGroups.some(group => !groupCodes(before).includes(group))
          || receipt.memberInvariantHash !== memberHash(before)) {
        throw Error('Unknown removal requires preservation reconciliation; unrelated member data may have changed');
      }
      verifyGroupAbsence(code);
      entry.status = 'revoked'; entry.revocation.status = 'verified_reconciled';
      entry.verifiedAt = new Date(now).toISOString(); save(state); continue;
    }
    if (plan.action === 'already_absent') {
      if (!apply) continue;
      expiryRead('expiry_member_detail', () => verifyGroupAbsence(code));
      entry.status = 'removed_externally';
      entry.verifiedAt = new Date(now).toISOString(); save(state); continue;
    }
    const orders = expiryRead('expiry_purchase_scan',
      () => staffPages(run, ['order', 'list', '--unit-code', IMWEB_REFERRAL_SCOPE.unitCode]));
    try {
      if (protectedPurchaseGroups(orders, code, now, { onlyGroup: GROUP }).includes(GROUP)) {
        outcomes.at(-1).action = 'purchased_access_preserved'; continue;
      }
    } catch (error) {
      // Isolate only member-local purchase ambiguity, before any write intent.
      // Provider/pagination, scope and unexpected failures still stop the run.
      if (error.code !== 'ERR_ASSERTION' || !/^Ambiguous (?!now\b)/.test(error.message)) throw error;
      outcomes.at(-1).action = 'purchase_review_required'; continue;
    }
    if (!apply) continue;
    const args = ['member', 'update', 'groups', before.uid, '--data', JSON.stringify({
      unitCode: IMWEB_REFERRAL_SCOPE.unitCode, groupCodes: plan.afterGroups,
    })];
    const dry = run([...args, '--dry-run']);
    if (typeof dry.confirmation_token !== 'string' || !dry.confirmation_token) throw Error('Missing confirmation token');
    const fresh = memberFor(code, true);
    verifyRemoval(before, fresh, plan.beforeGroups);
    entry.revocation = { status: 'intent', attemptedAt: new Date(now).toISOString(),
      beforeGroups: plan.beforeGroups, afterGroups: plan.afterGroups, memberInvariantHash: memberHash(before) };
    save(state);
    let phase = 'expiry_write';
    try {
      run([...args, '--yes', '--confirm-token', dry.confirmation_token]);
      phase = 'expiry_readback';
      const after = memberFor(code);
      verifyRemoval(before, after, plan.afterGroups);
      verifyGroupAbsence(code);
      entry.status = 'revoked'; entry.revocation.status = 'verified';
      entry.verifiedAt = new Date(now).toISOString(); save(state);
    } catch (error) {
      entry.revocation.status = 'result_unknown'; save(state);
      throw Object.assign(Error('Group removal or readback failed; reconcile live state before retry'), {
        code: 'EXPIRY_UNKNOWN_RESULT',
        failureDetails: sanitizeImwebFailureDetails({ ...error.failureDetails, phase }),
      });
    }
  }
  if (apply && members) {
    state.accessPolicy.lastCheckedAt = new Date(now).toISOString();
    state.accessPolicy.lastRun = { adopted: outcomes.filter(x => x.action === 'adopt_verified_grant').length,
      due: outcomes.filter(x => x.action === 'remove_group_only').length,
      active: Object.values(state.entitlements).filter(x => x.status === 'active').length };
    save(state);
  }
  return outcomes;
}

export async function runStudentShareAccess({ args = [], onResult = () => {} } = {}) {
  if (args.some(arg => !['--apply', '--adopt-verified-grants'].includes(arg))) throw Error('Unsupported argument; time override is forbidden');
  const release = await acquireStudioMateBrowserLock({ lockPath: MEMBER_GROUP_LOCK,
    owner: 'imweb-student-share-access', waitMs: 0, staleMs: 600000 });
  try {
    const results = [];
    let members;
    const readMembers = () => members ??= readExpiryMembers(expiryImwebJson);
    for (const source of STUDENT_SHARE_SOURCES) {
      const directory = studentShareSourceDirectory(source);
      const file = path.join(directory, 'state.json');
      const lock = path.join(directory, 'run.lock');
      let fd;
      try {
        for (const [name, folder] of [[directory, true], [file, false]]) {
          const stat = fs.lstatSync(name);
          if (stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o077)
              || (folder ? !stat.isDirectory() : !stat.isFile())) throw Error('Unsafe share ledger');
        }
        fd = fs.openSync(lock, 'wx', 0o600);
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, operation: source.lane, startedAt: new Date().toISOString() }));
        const state = JSON.parse(fs.readFileSync(file, 'utf8'));
        const save = data => {
          const temporary = `${file}.${process.pid}.tmp`;
          const writer = fs.openSync(temporary, 'wx', 0o600);
          try { fs.writeSync(writer, JSON.stringify(data, null, 2) + '\n'); fs.fsyncSync(writer); }
          finally { fs.closeSync(writer); }
          fs.renameSync(temporary, file);
          const parent = fs.openSync(directory, 'r');
          try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
        };
        const result = { ok: true, source: source.policyId, mode: args.includes('--apply') ? 'apply' : 'read_only',
          outcomes: reconcile(state, { apply: args.includes('--apply'), adopt: args.includes('--adopt-verified-grants'),
            readMembers, save, source }) };
        results.push(result);
        onResult(result);
      } finally {
        if (fd !== undefined) { fs.closeSync(fd); fs.unlinkSync(lock); }
      }
    }
    return results;
  } finally { await release(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await runStudentShareAccess({ args: process.argv.slice(2), onResult: result => console.log(JSON.stringify(result, null, 2)) }); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
