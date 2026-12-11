import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, test } from 'node:test';
import { signupProfileV2Id, parseSignupProfileV2, readCompletedSignupProfileV2,
  signupV2Projection, assertSignupProfileV2Source,completionOnlySignupProfileV2 } from '../lib/instructor-signup-profile-v2.mjs';
import { parseCompletedRecipientStatus } from '../lib/instructor-signup-order-identity.mjs';
import { SIGNUP_PROFILE_FIELDS } from '../lib/instructor-signup-profile.mjs';
import { INSTRUCTOR_SIGNUP_MEMO_FORMAT, instructorProfessionalSummaryLines, instructorCompletionNativeMemo } from '../lib/instructor-signup-professional-summary.mjs';
import { planInstructorSummaryBackfill } from '../lib/instructor-signup-professional-backfill.mjs';

const NOW = new Date('2026-10-30T03:00:00Z');
const DOC = 'a'.repeat(32), OTHER_DOC = 'c'.repeat(32);
const REG = 'ilr_' + 'b'.repeat(24), OTHER_REG = 'ilr_' + 'd'.repeat(24);
const TEMPLATE = 'a5b5ea6b85ec44c8bcb4af1e980e94eb';
const PROVIDER_COMPLETED = '2025-12-30T06:36:27.123Z';
const clone = structuredClone;
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const sha = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
beforeEach(t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  t.mock.method(globalThis, 'fetch', () => assert.fail('No live network permitted'));
});

function fixture({ baseline = false } = {}) {
  const source = { jobId: baseline ? 'completed_signup_profile_baseline_v2_' + DOC : REG,
    registrationId: baseline ? '' : REG, studioId: '5330', studiomateMemberId: '9000001',
    memberName: '합성회원', memberPhone: '01000000001', documentId: DOC,
    documentName: '2025-12-30_강사회원가입서_합성회원', status: 'done', externalEffectStarted: true,
    ...(baseline ? { source: 'completed_signup_profile_baseline_v2', sendAllowed: false, baselineOnly: true } : {}) };
  const fields = { memberName: source.memberName, memberPhone: '+82 10-0000-0001', birthDate: '900102',
    address: '서울특별시 강남구 테헤란로 123 합성빌딩 704호', career: '5년', affiliation: '프리랜서' };
  const profile = { version: 2, documentId: DOC, templateId: TEMPLATE, memberName: source.memberName,
    memberPhone: source.memberPhone, birthDateRaw: fields.birthDate, addressRaw: fields.address,
    career: fields.career, affiliation: fields.affiliation };
  const completedMs = Date.parse(PROVIDER_COMPLETED);
  const statusInput = { responseUrl: `https://kr-service.eformsign.com/v1.0/companies/848f6dc7fa024a6cb28a2994c0835e53/documents/${DOC}/status`,
    method: 'GET', httpStatus: 200, selectedDocumentId: DOC, templateId: TEMPLATE, job: source,
    observedAt: NOW.toISOString(), body: { code: '-1', status: '200', result: { status: {
      document_title: source.documentName,
      steps: [{ seq: 1, action: 'doc_create' }, { seq: 2, action: 'doc_accept_participant', execute_date: completedMs - 60000,
        owner: { members: [source.memberName + '(+821000000001)'], groups: null, external_creators: null } },
      { seq: 3, action: 'doc_complete', execute_date: String(completedMs) }],
      current_infos: [{ step_seq: 3, current_writer: null, waitingExternalApproval: false }],
    } } } };
  const completion = parseCompletedRecipientStatus(statusInput);
  const projection = signupV2Projection({ job: source, profile, completion, memberId: source.studiomateMemberId,
    registrationId: source.registrationId, now: NOW });
  Object.assign(source, { submittedProfile: profile, profileMemoJobId: projection.memoId, completionProof: completion });
  const job = { jobId: projection.memoId, registrationId: source.registrationId, profileSourceJobId: source.jobId,
    source: 'instructor_member_eformsign', studioId: '5330', memberId: '9000001', studiomateMemberId: '9000001',
    memberName: source.memberName, memberPhone: source.memberPhone, content: projection.content, profileUpdate: projection.profileUpdate };
  const registration = baseline ? undefined : { registrationId: REG, studioId: '5330', studiomateMemberId: '9000001',
    memberName: source.memberName, memberPhone: source.memberPhone, lessonDate: '2026-11-28' };
  const evidence = { found: true, documentId: DOC, text: '완료 ' + source.documentName,
    href: `https://www.eformsign.com/eform/document/view_service.html?document_id=${DOC}&form_id=${TEMPLATE}` };
  return { source, fields, profile, completion, projection, statusInput, job, registration, evidence };
}

test('actual completed status parser supplies exact recipient and provider milliseconds to v2 projection', () => {
  const f = fixture();
  assert.equal(f.completion.providerCompletedAt, PROVIDER_COMPLETED);
  assert.deepEqual(f.completion.recipients, [{ name: '합성회원', phone: '01000000001' }]);
  assert.equal(f.projection.memoId, 'instructor_member_completion_' + DOC);
  assert.equal(f.projection.profileUpdate.sourceHash, sha(f.profile));
  assert.equal(f.projection.completionProof, f.completion);
  assert.match(f.projection.content, /완료 시각: 2025-12-30 15:36:27\.123 KST/);
  assert.doesNotMatch(f.projection.content, /900102|테헤란로|01000000001|동의|건강/);
});

test('v2 parse preserves unguessed raw field values, document identity and source without mutation', () => {
  const f = fixture(), before = clone(f);
  assert.equal(parseSignupProfileV2(f.profile, f.source, DOC), f.profile);
  assert.equal(f.profile.birthDateRaw, '900102');
  assert.deepEqual(f, before);
});
test('new format extends the StudioMate memo only and accepts unchanged legacy queue content', () => {
  const f = fixture();
  assert.equal(instructorCompletionNativeMemo(f.projection.content,f.profile),f.projection.content);
  const updated = signupV2Projection({job:f.source,profile:f.profile,completion:f.completion,memberId:f.job.memberId,
    registrationId:f.source.registrationId,now:NOW,memoFormat:INSTRUCTOR_SIGNUP_MEMO_FORMAT});
  assert.equal(updated.content,f.projection.content);
  assert.equal(updated.memoId,f.projection.memoId);
  assert.equal(updated.profileUpdate.sourceHash,f.projection.profileUpdate.sourceHash);
  const job = {...f.job,profileUpdate:updated.profileUpdate};
  const profile = assertSignupProfileV2Source(job,f.source,f.registration);
  const native = instructorCompletionNativeMemo(job.content,profile,job.profileUpdate.memoFormat);
  assert(native.endsWith('소속: 프리랜서\n강사 경력 요약: 5년'));
  assert.doesNotMatch(native,/900102|테헤란로|01000000001|동의|건강/);
  assert.throws(() => assertSignupProfileV2Source({...job,content:native},f.source,f.registration));
  assert.throws(() => instructorCompletionNativeMemo(job.content,profile,'unknown'));
});

test('professional text omits sensitive, blank and overlong fields independently', () => {
  const f = fixture();
  assert.deepEqual(instructorProfessionalSummaryLines({...f.profile,affiliation:'해당 없음',career:'개인 수업  \n  5년'}),
    ['강사 경력 요약: 개인 수업 5년']);
  for (const value of ['010.1111.2222','(010) 1111-2222','900102','2001년 3월 9일','주소: 예시구 예시로 540','<script>',
    'http://example.invalid','contact@example.invalid','병력 있음','수술 이력 있는 센터','센터\u202e아이디','가'.repeat(101)]) {
    assert.deepEqual(instructorProfessionalSummaryLines({...f.profile,affiliation:value}),['강사 경력 요약: 5년']);
  }
  for (const affiliation of ['당뇨가 있습니다 필라테스','합성 센터']) {
    assert.deepEqual(instructorProfessionalSummaryLines({...f.profile,affiliation}),
      ['소속: 가입서 원본 확인 필요','강사 경력 요약: 5년']);
  }
  assert.deepEqual(instructorProfessionalSummaryLines({...f.profile,career:'강사 5년; 임의 문장'}),
    ['소속: 프리랜서']);
  assert.deepEqual(instructorProfessionalSummaryLines({...f.profile,career:'개인 수업 5년 3개월, 그룹 수업 2년'}),
    ['소속: 프리랜서','강사 경력 요약: 개인 수업 5년 3개월 · 그룹 수업 2년']);
  assert.deepEqual(instructorProfessionalSummaryLines(completionOnlySignupProfileV2(f.source)),[]);
});

test('bounded historical plan preserves original sync and stores only the metadata in CORE', () => {
  const f = fixture();
  const source = {...f.source,profileReadStatus:'verified'};
  const completionMs = Date.parse(f.completion.providerCompletedAt);
  const originalMemo = {memoId:f.job.jobId,syncStatus:'synced',visibility:'manager_only',studioId:'5330',memberId:f.job.memberId,
    content:f.job.content};
  const input = {source,originalMemo,originalJob:{...f.job,status:'done',memoWriteState:'verified'},
    registration:{...f.registration,evidence:{eformsignDocumentId:DOC}},signedProfile:f.profile,completion:f.completion,
    start:completionMs,end:completionMs,now:NOW.getTime()};
  const snapshot = clone(input), plan = planInstructorSummaryBackfill(input);
  assert.equal(plan.memoId,'instructor_member_summary_'+DOC);
  assert.notEqual(plan.originalMemoId,plan.memoId);
  assert.deepEqual(input,snapshot);
  assert(!plan.journalContent.includes('프리랜서'));
  assert(plan.nativeContent.endsWith('소속: 프리랜서\n강사 경력 요약: 5년'));
  assert.throws(() => planInstructorSummaryBackfill({...input,start:completionMs+1}));
  assert.throws(() => planInstructorSummaryBackfill({...input,start:completionMs-33*86400_000}));
  assert.throws(() => planInstructorSummaryBackfill({...input,end:completionMs-1}));
  assert.throws(() => planInstructorSummaryBackfill({...input,now:NOW.getTime()+30*60_000+1}));
  assert.throws(() => planInstructorSummaryBackfill({...input,originalJob:{...input.originalJob,memoWriteState:'intent'}}));
  assert.throws(() => planInstructorSummaryBackfill({...input,signedProfile:{...f.profile,career:'다른 경력'}}));
  assert.throws(() => planInstructorSummaryBackfill({...input,registration:{...input.registration,externalOrderReviewRequired:true}}));
  assert.throws(() => planInstructorSummaryBackfill({...input,registration:{...input.registration,cancellation:{jobId:'test'}}}));
  const orderNo = '202612110000001', itemNo = orderNo+'-1', fromLessonDate = '2027-01-09';
  const correction = {policy:'imweb_instructor_round_correction_v1',status:'verified',verifiedAt:NOW.toISOString(),
    studioId:'5330',registrationId:REG,orderNo,itemNo,fromLessonDate,toLessonDate:'2027-02-28',
    sourceFingerprint:'e'.repeat(64),memberId:f.job.memberId,ticketId:'12345678'};
  const registration = {...input.registration,status:'action_required',externalOrderReviewRequired:true,roundCorrection:correction,
    source:{type:'imweb_paid_order',sourceId:orderNo,itemNo},
    externalOrder:{orderNo,itemNo,registrationId:REG,lessonDate:fromLessonDate},lessonDate:fromLessonDate,
    evidence:{...input.registration.evidence,studiomateMemberId:correction.memberId,ticketId:correction.ticketId},
    steps:{member:{status:'verified'},ticket:{status:'verified'},confirmation:{status:'verified'}}};
  const orderProof = {checkedAt:NOW.toISOString(),registrationId:REG,memberId:correction.memberId,sourceFingerprint:correction.sourceFingerprint};
  assert.equal(planInstructorSummaryBackfill({...input,registration,orderProof}).memoId,plan.memoId);
  assert.throws(() => planInstructorSummaryBackfill({...input,registration,orderProof:{...orderProof,sourceFingerprint:'changed'}}));
  assert.throws(() => planInstructorSummaryBackfill({...input,registration,orderProof:{...orderProof,checkedAt:'2026-10-30T02:54:59.000Z'}}));
});
for (const [label, change] of Object.entries({
  version: f => { f.profile.version = 1; }, document: f => { f.profile.documentId = OTHER_DOC; },
  sourceDocument: f => { f.source.documentId = OTHER_DOC; }, template: f => { f.profile.templateId = 'wrong'; },
  nativeId: f => { f.source.studiomateMemberId = 'excel_synthetic'; }, studio: f => { f.source.studioId = 'wrong'; },
  name: f => { f.profile.memberName = '다른회원'; }, phone: f => { f.profile.memberPhone = '01000000002'; },
  maskedPhone: f => { f.profile.memberPhone = '010****0001'; }, missingRaw: f => { delete f.profile.addressRaw; },
  longRaw: f => { f.profile.career = 'a'.repeat(1001); },
})) test('parse rejects ' + label, () => {
  const f = fixture(); change(f); assert.throws(() => parseSignupProfileV2(f.profile, f.source, DOC));
});

function mockReader(f, { duplicateField, fields = f.fields } = {}) {
  const events = [], selectors = [];
  const field = selector => {
    const key = Object.keys(SIGNUP_PROFILE_FIELDS).find(k => '#' + SIGNUP_PROFILE_FIELDS[k] === selector);
    assert(key, selector); selectors.push(selector);
    return { waitFor: async () => {}, count: async () => key === duplicateField ? 2 : 1, inputValue: async () => fields[key] };
  };
  const page = { goto: async url => events.push(['goto', url]),
    locator: selector => {
      assert.equal(selector, '#viewer_frame');
      return { waitFor: async () => {}, elementHandle: async () => ({ contentFrame: async () => ({
        waitForFunction: async (_fn, { id, expected }) => {
          assert.equal(id, SIGNUP_PROFILE_FIELDS.memberName);
          assert.equal(fields.memberName.replace(/\s+/g, ''), expected);
        },
      }) }) };
    }, frameLocator: selector => { assert.equal(selector, '#viewer_frame'); return { locator: field }; } };
  return { page, events, selectors };
}
test('completed-form extraction reads exactly the six mapped fields through a mock viewer only', async () => {
  const f = fixture(), m = mockReader(f);
  const profile = await readCompletedSignupProfileV2(m.page, f.source, f.evidence);
  assert.deepEqual(profile, f.profile);
  for (const id of Object.values(SIGNUP_PROFILE_FIELDS)) assert(m.selectors.includes('#' + id));
  assert.deepEqual(m.events, [['goto', f.evidence.href]]);
});
for (const [label, change] of Object.entries({
  notFound: e => { e.found = false; }, unsigned: e => { e.text = 'In progress'; },
  otherDocument: e => { e.documentId = OTHER_DOC; }, wrongOrigin: e => { e.href = e.href.replace('www.eformsign.com', 'example.invalid'); },
  wrongUrlDocument: e => { e.href = e.href.replace(DOC, OTHER_DOC); }, wrongTemplate: e => { e.href = e.href.replace(TEMPLATE, OTHER_DOC); },
})) test('reader rejects ' + label + ' before navigation', async () => {
  const f = fixture(), m = mockReader(f); change(f.evidence);
  await assert.rejects(readCompletedSignupProfileV2(m.page, f.source, f.evidence));
  assert.deepEqual(m.events, []);
});
test('reader rejects duplicate viewer fields and mismatched full phone without calling external verification', async () => {
  const f = fixture();
  await assert.rejects(readCompletedSignupProfileV2(mockReader(f, { duplicateField: 'address' }).page, f.source, f.evidence));
  const fields = { ...f.fields, memberPhone: '01000000002' };
  await assert.rejects(readCompletedSignupProfileV2(mockReader(f, { fields }).page, f.source, f.evidence));
});

for (const [label, change] of Object.entries({
  wrongDocument: f => { f.completion.documentId = OTHER_DOC; },
  wrongTemplate: f => { f.completion.templateId = OTHER_DOC; },
  wrongRecipient: f => { f.completion.recipients[0].phone = '01000000002'; },
  wrongName: f => { f.completion.recipients[0].name = '다른회원'; },
  twoRecipients: f => { f.completion.recipients.push(clone(f.completion.recipients[0])); },
  noRecipient: f => { f.completion.recipients = []; },
  incomplete: f => { f.completion.status = 'in_progress'; },
  noProviderTime: f => { delete f.completion.providerCompletedAt; },
  futureProviderTime: f => { f.completion.providerCompletedAt = '2099-01-01T00:00:00Z'; },
})) test('projection rejects ' + label, () => {
  const f = fixture(); change(f);
  assert.throws(() => signupV2Projection({ job: f.source, profile: f.profile, completion: f.completion,
    memberId: '9000001', registrationId: REG, now: NOW }));
});

test('regular source validation returns the exact signed profile without mutation', () => {
  const f = fixture(), before = clone(f);
  assert.equal(assertSignupProfileV2Source(f.job, f.source, f.registration), f.profile);
  assert.deepEqual(f, before);
});
test('Firestore field-order normalization preserves exact source hashes and completed proof',()=>{
  const f=fixture();
  f.source.submittedProfile=Object.fromEntries(Object.entries(f.profile).sort(([a],[b])=>a.localeCompare(b)));
  assert.equal(assertSignupProfileV2Source(f.job,f.source,f.registration),f.source.submittedProfile);
});
test('completion-only metadata never fabricates signed answers and still requires exact recipient source proof',()=>{
  const f=fixture({baseline:true});f.profile=completionOnlySignupProfileV2(f.source);f.source.submittedProfile=f.profile;
  const p=signupV2Projection({job:f.source,profile:f.profile,completion:f.completion,memberId:f.job.memberId,now:NOW});
  f.job.profileUpdate=p.profileUpdate;
  assert.equal(assertSignupProfileV2Source(f.job,f.source,undefined),f.profile);
  assert.equal(p.profileUpdate.mode,'completion_only');
  for(const key of ['birthDateRaw','addressRaw','career','affiliation'])assert(!Object.hasOwn(f.profile,key)&&!Object.hasOwn(p.profileUpdate,key));
  f.completion.recipients[0].phone='01000000002';
  assert.throws(()=>signupV2Projection({job:f.source,profile:f.profile,completion:f.completion,memberId:f.job.memberId,now:NOW}));
});
test('completion-only source cannot smuggle profile answers or turn itself into field-write mode',()=>{
  for(const key of ['birthDateRaw','addressRaw','career','affiliation','health']){
    const f=fixture({baseline:true}),p=completionOnlySignupProfileV2(f.source);p[key]='DO_NOT_COPY';
    assert.throws(()=>parseSignupProfileV2(p,f.source,DOC));
  }
});
test('backfill baseline is document-keyed with empty registration IDs, never a fabricated ilr', () => {
  const f = fixture({ baseline: true }), before = clone(f);
  assert.equal(assertSignupProfileV2Source(f.job, f.source, undefined), f.profile);
  assert.equal(f.job.registrationId, ''); assert.equal(f.source.registrationId, '');
  assert.equal(f.job.profileSourceJobId, 'completed_signup_profile_baseline_v2_' + DOC);
  assert.deepEqual(f, before);
});
for (const [label, change] of Object.entries({
  sourceHash: f => { f.job.profileUpdate.sourceHash = 'bad'; }, rawDob: f => { f.job.profileUpdate.birthDateRaw = '20000101'; },
  rawAddress: f => { f.job.profileUpdate.addressRaw = 'changed'; }, content: f => { f.job.content += 'changed'; },
  missingRegistration: f => { f.registration = undefined; }, member: f => { f.registration.studiomateMemberId = '999'; },
  sourceMember: f => { f.source.studiomateMemberId = '999'; }, memberPhone: f => { f.registration.memberPhone = '01000000002'; },
  memberName: f => { f.registration.memberName = '다른회원'; }, cancelled: f => { f.registration.cancellation = {}; },
  pendingSource: f => { f.source.status = 'pending'; }, staleSource: f => { f.source.completionProof.observedAt = '2026-10-29T02:59:59.999Z'; },
  futureSource: f => { f.source.completionProof.observedAt = '2026-10-30T03:00:00.001Z'; },
  missingTime: f => { delete f.source.completionProof.observedAt; },
})) test('assertV2Source rejects ' + label + ' without changing inputs', () => {
  const f = fixture(); change(f); const before = clone(f);
  assert.throws(() => assertSignupProfileV2Source(f.job, f.source, f.registration));
  assert.deepEqual(f, before);
});

// These strict regressions intentionally expose missing source/registration binding guards.
// Do not weaken them to accommodate an implementation that selects the wrong canonical job.
for (const [label, change] of Object.entries({
  wrongMemoRegistration: f => { f.job.registrationId = OTHER_REG; },
  wrongCanonicalRegistration: f => { f.registration.registrationId = OTHER_REG; },
  missingSourceRegistration: f => { delete f.source.registrationId; },
  missingMemoRegistration: f => { delete f.job.registrationId; },
  missingCanonicalRegistrationId: f => { delete f.registration.registrationId; },
  wrongSourceJob: f => { f.job.profileSourceJobId = 'other_source_job'; },
})) test('assertV2Source must reject binding mismatch: ' + label, () => {
  const f = fixture(); change(f);
  assert.throws(() => assertSignupProfileV2Source(f.job, f.source, f.registration));
});
test('projection must bind an explicitly supplied regular registration ID to its source', () => {
  const f = fixture();
  assert.throws(() => signupV2Projection({ job: f.source, profile: f.profile, completion: f.completion,
    memberId: '9000001', registrationId: OTHER_REG, now: NOW }));
});
test('baseline validation must reject a memo job carrying a fabricated registration ID', () => {
  const f = fixture({ baseline: true }); f.job.registrationId = REG;
  assert.throws(() => assertSignupProfileV2Source(f.job, f.source, undefined));
});
