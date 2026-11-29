import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE, UNIT, STAFF_GRADE } from './imweb-staff-video-policy.mjs';
import { LESSON_VIDEO_ELIGIBILITY_POLICY_ID, isRegisteredLessonAttendance } from './lesson-share-registration-policy.mjs';
import { archiveAutomationRoot } from './archive-automation-paths.mjs';

export const STUDENT_SHARE_DAYS = 40;
export const STUDENT_SHARE_WINDOW_MS = STUDENT_SHARE_DAYS * 86400000;
export const E261017_SHARE = Object.freeze({
  policyId: 'e261017-grant-40d-v1', groupCode: 'g2026101715ef28611dff4',
  revocation: 'e_team_group_only', lane: 'student-share-e-261017',
  lessonIds: Object.freeze(['97134045', '97134052']), lessonDate: '2026-10-17',
});
export const A261024_SHARE = Object.freeze({
  policyId: 'a261024-grant-40d-v1', groupCode: 'g20261025ad8ce226150cf',
  revocation: 'a_team_group_only', lane: 'student-share-a-261024',
  lessonIds: Object.freeze(['97134106', '97134121']),
  lessonDate: '2026-10-24',
});
export const B261024_SHARE = Object.freeze({
  policyId: 'b261024-grant-40d-v1', groupCode: 'g20261025ee18a8f4e30b9',
  revocation: 'b_team_group_only', lane: 'student-share-b-261024',
  lessonIds: Object.freeze(['97177049', '97177091']),
  lessonDate: '2026-10-24',
});
export const C261025_SHARE = Object.freeze({
  policyId: 'c261025-grant-40d-v1', groupCode: 'g202610257569d3a4255d5',
  revocation: 'c_team_group_only', lane: 'student-share-c-261025',
  lessonIds: Object.freeze(['97134107', '97134122']), lessonDate: '2026-10-25',
});
export const D261025_SHARE = Object.freeze({
  policyId: 'd261025-grant-40d-v1', groupCode: 'g202610252ef2256e312c1',
  revocation: 'd_team_group_only', lane: 'student-share-d-261025',
  lessonIds: Object.freeze(['97177137', '97177166']), lessonDate: '2026-10-25',
});
export const TEAM261120_SHARE = Object.freeze({
  policyId: 'team261120-grant-40d-v1', groupCode: 'g20261120d135a4dabe93a',
  revocation: 'team261120_group_only', lane: 'student-share-team-261120', storage: 'automation_operations',
  lessonIds: Object.freeze(['98900618', '98900887']), lessonDate: '2026-11-20',
});
export const TEAM261121_SHARE = Object.freeze({
  policyId: 'team261121-grant-40d-v1', groupCode: 'g20261121d29fc91c33b12',
  revocation: 'team261121_group_only', lane: 'student-share-team-261121', storage: 'automation_operations',
  lessonIds: Object.freeze(['98585018', '98585168']), lessonDate: '2026-11-21',
});
export const METHOD10_A261128_SHARE = Object.freeze({
  policyId: 'method10-a261128-grant-40d-v1', groupCode: 'g202611293333afdf6360c',
  revocation: 'method10_a261128_group_only', lane: 'student-share-method10-a-261128', storage: 'automation_operations',
  lessonIds: Object.freeze(['98589860', '98589880']), lessonDate: '2026-11-28',
});
export const METHOD10_B261128_SHARE = Object.freeze({
  policyId: 'method10-b261128-grant-40d-v1', groupCode: 'g2026112916a164bfbc8fe',
  revocation: 'method10_b261128_group_only', lane: 'student-share-method10-b-261128', storage: 'automation_operations',
  lessonIds: Object.freeze(['98589861', '98589879']), lessonDate: '2026-11-28',
});
export const METHOD10_C261129_SHARE = Object.freeze({
  policyId: 'method10-c261129-grant-40d-v1', groupCode: 'g2026113040150c5b5f25b',
  revocation: 'method10_c261129_group_only', lane: 'student-share-method10-c-261129', storage: 'automation_operations',
  lessonIds: Object.freeze(['98589862', '98589882']), lessonDate: '2026-11-29',
});
export const METHOD10_D261129_SHARE = Object.freeze({
  policyId: 'method10-d261129-grant-40d-v1', groupCode: 'g20261130ef017cc954a09',
  revocation: 'method10_d261129_group_only', lane: 'student-share-method10-d-261129', storage: 'automation_operations',
  lessonIds: Object.freeze(['98589863', '98589881']), lessonDate: '2026-11-29',
});
export const STUDENT_SHARE_SOURCES = Object.freeze([
  E261017_SHARE, A261024_SHARE, B261024_SHARE, C261025_SHARE, D261025_SHARE,
  TEAM261120_SHARE, TEAM261121_SHARE, METHOD10_A261128_SHARE, METHOD10_B261128_SHARE,
  METHOD10_C261129_SHARE, METHOD10_D261129_SHARE,
]);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = () => { throw Error('Student-share evidence missing or inconsistent; no staff group removal'); };
const groups = value => Array.isArray(value) && value.every(code => typeof code === 'string' && code.trim() === code && code.length > 0)
  && new Set(value).size === value.length;

export function shareInstant(value) {
  if (typeof value !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) fail();
  const instant = Date.parse(value);
  const date = value.slice(0, 10);
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(instant) || !Number.isFinite(midnight)
      || new Date(midnight).toISOString().slice(0, 10) !== date
      || Number(value.slice(11, 13)) >= 24) fail();
  return instant;
}

export function firstVerifiedShareWindow(grant, groupCode, now) {
  if (!Number.isFinite(now) || !record(grant) || grant.status !== 'group_verified'
      || !groups(grant.beforeGroups) || !groups(grant.afterGroups)
      || !grant.afterGroups.includes(groupCode)
      || !grant.beforeGroups.every(code => typeof code === 'string' && grant.afterGroups.includes(code))
      || grant.existingGroupsPreserved !== true) fail();
  const registeredEvidence = grant.attendanceEvidence?.status === 'both_sessions_registered';
  if (registeredEvidence) {
    const source = STUDENT_SHARE_SOURCES.find(item => item.groupCode === groupCode);
    const evidence = grant.attendanceEvidence;
    if (!source?.lessonIds || evidence.source !== 'studiomate_live_lesson_detail'
        || evidence.eligibilityPolicy !== LESSON_VIDEO_ELIGIBILITY_POLICY_ID
        || !/^m[0-9a-f]+$/.test(evidence.memberCode) || grant.memberCode !== evidence.memberCode
        || evidence.date !== source.lessonDate
        || JSON.stringify(evidence.lessonIds) !== JSON.stringify(source.lessonIds)
        || !Array.isArray(evidence.sessionAttendance) || evidence.sessionAttendance.length !== source.lessonIds.length
        || evidence.sessionAttendance.some((row, index) => row?.lessonId !== source.lessonIds[index]
          || !isRegisteredLessonAttendance(row.status))) fail();
  }
  const operatorManual = grant.kind === 'student_share_operator_confirmed_manual';
  if (operatorManual) {
    const approval = grant.operatorConfirmation;
    if (!registeredEvidence || !Object.hasOwn(grant, 'beforeGrade') || !Object.hasOwn(grant, 'afterGrade')
        || !(grant.beforeGrade === null || typeof grant.beforeGrade === 'string' && grant.beforeGrade.trim() === grant.beforeGrade)
        || grant.beforeGrade === STAFF_GRADE || grant.beforeGrade !== grant.afterGrade
        || JSON.stringify(grant.beforeGroups) !== JSON.stringify(grant.afterGroups)
        || !grant.beforeGroups.includes(groupCode) || !record(approval) || approval.approved !== true
        || approval.source !== 'direct_operator_confirmation' || approval.memberCode !== grant.memberCode
        || approval.groupCode !== groupCode || shareInstant(approval.grantedAt) !== shareInstant(grant.verifiedAt)
        || shareInstant(approval.confirmedAt) < shareInstant(approval.grantedAt)
        || shareInstant(approval.confirmedAt) > now
        || shareInstant(grant.independentVerifiedAt) < shareInstant(approval.confirmedAt)
        || shareInstant(grant.independentVerifiedAt) > now) fail();
  } else if (grant.beforeGroups.includes(groupCode)) {
    const source = STUDENT_SHARE_SOURCES.find(source => source.groupCode === groupCode);
    const evidence = grant.attendanceEvidence;
    if (grant.kind !== 'student_share_existing_staff' || grant.beforeGrade !== STAFF_GRADE
        || grant.afterGrade !== STAFF_GRADE || !source?.lessonIds || source === E261017_SHARE || !record(evidence)
        || evidence.source !== 'studiomate_live_lesson_detail'
        || (!registeredEvidence && evidence.status !== 'both_sessions_attended')
        || !/^m[0-9a-f]+$/.test(evidence.memberCode) || !source.lessonDate || evidence.date !== source.lessonDate
        || JSON.stringify(evidence.lessonIds) !== JSON.stringify(source.lessonIds)
        || grant.beforeGroups.length !== grant.afterGroups.length) fail();
  } else if (grant.kind === 'student_share_existing_staff') fail();
  const start = shareInstant(grant.verifiedAt);
  if (start > now || (grant.grantedAt !== undefined && shareInstant(grant.grantedAt) !== start)) fail();
  return { grantedAt: new Date(start).toISOString(), expiresAt: new Date(start + STUDENT_SHARE_WINDOW_MS).toISOString() };
}

export function assertSharePolicy(state, source) {
  const policy = state?.accessPolicy;
  if (!record(state) || !record(policy) || policy.id !== source.policyId || policy.approved !== true
      || policy.days !== STUDENT_SHARE_DAYS || policy.basis !== 'first_verified_grant'
      || policy.revocation !== source.revocation
      || (state.siteCode !== undefined && state.siteCode !== SITE)
      || (state.unitCode !== undefined && state.unitCode !== UNIT)) fail();
}

function assertShareDirectory(directory, forbiddenMode = 0o077) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & forbiddenMode)) {
    throw Error('Unsafe share ledger');
  }
}

// Resolve existing private directories only; an explicit root remains the test parent override.
export function studentShareSourceDirectory(source, { root } = {}) {
  if (!record(source) || typeof source.lane !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source.lane)
      || (source.storage !== undefined && source.storage !== 'automation_operations')) {
    throw Error('Unsupported student-share source path');
  }
  let parent;
  if (root !== undefined) {
    parent = root;
    assertShareDirectory(parent, 0o022);
  } else if (source.storage === 'automation_operations') {
    const automationRoot = archiveAutomationRoot();
    assertShareDirectory(automationRoot, 0o022);
    parent = path.join(automationRoot, 'operations');
    assertShareDirectory(parent, 0o022);
  } else {
    parent = path.join(os.homedir(), 'Library/Application Support/ARCHIVE PILATES');
    assertShareDirectory(parent, 0o022);
  }
  const directory = path.join(parent, source.lane);
  assertShareDirectory(directory);
  return directory;
}

export function readStudentShareLedgers({ root } = {}) {
  return STUDENT_SHARE_SOURCES.map(source => {
    const directory = studentShareSourceDirectory(source, { root });
    const file = path.join(directory, 'state.json');
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o077) || !stat.isFile()) fail();
    return { source, state: JSON.parse(fs.readFileSync(file, 'utf8')) };
  });
}

export function validatedShareEntries(state, source, now) {
  if (!Number.isFinite(now)) fail();
  assertSharePolicy(state, source);
  if (!record(state.entitlements) || !record(state.manualImmediateGrants)) fail();
  const result = new Map();
  for (const [code, grant] of Object.entries(state.manualImmediateGrants)) {
    if (!/^m[0-9a-f]+$/.test(code)) fail();
    if ((grant.kind === 'student_share_existing_staff' || grant.attendanceEvidence?.status === 'both_sessions_registered')
        && grant.attendanceEvidence?.memberCode !== code) fail();
    const window = firstVerifiedShareWindow(grant, source.groupCode, now);
    result.set(code, { ...window, status: 'active', adopted: false });
  }
  for (const [code, entry] of Object.entries(state.entitlements)) {
    const window = result.get(code);
    if (!window || !record(entry) || entry.memberCode !== code
        || entry.policyId !== source.policyId || entry.groupCode !== source.groupCode
        || !['active', 'revoked', 'removed_externally'].includes(entry.status)
        || shareInstant(entry.grantedAt) !== shareInstant(window.grantedAt)
        || shareInstant(entry.expiresAt) !== shareInstant(window.expiresAt)) fail();
    result.set(code, { ...entry, adopted: true });
  }
  return result;
}

// These are independent access reasons, not new grants or a migration of old timestamps.
export function protectedStudentShareGroups(ledgers, memberCode, now) {
  if (!Number.isFinite(now) || !/^m[0-9a-f]+$/.test(memberCode) || !Array.isArray(ledgers)
      || ledgers.length !== STUDENT_SHARE_SOURCES.length) fail();
  const result = new Set();
  const seen = new Set();
  for (const item of ledgers) {
    const source = STUDENT_SHARE_SOURCES.find(row => row.policyId === item?.source?.policyId);
    if (!source || seen.has(source.policyId) || item.source.groupCode !== source.groupCode
        || item.source.revocation !== source.revocation) fail();
    seen.add(source.policyId);
    const state = item.state;
    for (const [code, entry] of validatedShareEntries(state, source, now)) {
      if (entry.status === 'active' && entry.revocation !== undefined) fail();
      if (code === memberCode && entry.status === 'active' && shareInstant(entry.expiresAt) > now) result.add(source.groupCode);
    }
  }
  return [...result].sort();
}
