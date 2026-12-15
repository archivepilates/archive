import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import vm from 'node:vm';
import { beforeEach, test } from 'node:test';
import { applySignupProfileV2, splitSignupPostalAddress, SIGNUP_ADDRESS_LOOKUP_APPROVED,
  signupPostalAddressKey, postalReadbackKeys, waitForNativePostalAddress } from '../lib/instructor-signup-profile-v2-writer.mjs';
import { signupProfileMemoPresent } from '../lib/instructor-signup-profile.mjs';
import { instructorCompletionNativeMemo } from '../lib/instructor-signup-professional-summary.mjs';

const NOW = new Date('2026-10-30T03:00:00Z');
const MEMBER = '9000001', DOC = 'a'.repeat(32), REG = 'ilr_' + 'b'.repeat(24);
const BASE = 'https://arcpilates.studiomate.kr';
const ADDRESS = '서울특별시 강남구 테헤란로 123 합성빌딩 704호';
const JIBUN = '서울특별시 강남구 역삼동 123-4';
const ROAD = '서울특별시 강남구 테헤란로 123';
const DETAIL = '합성빌딩 704호';
const clone = structuredClone;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
beforeEach(t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  t.mock.method(globalThis, 'fetch', () => assert.fail('Real network/browser/production writes forbidden'));
  for (const [target, methods] of [[http, ['request', 'get']], [https, ['request', 'get']],
    [net, ['connect', 'createConnection']], [tls, ['connect']]]) {
    for (const method of methods) t.mock.method(target, method, () => assert.fail('Real sockets forbidden in synthetic writer tests'));
  }
});
function job() {
  return { jobId: 'instructor_member_completion_' + DOC, registrationId: REG, profileSourceJobId: REG,
    source: 'instructor_member_eformsign', studioId: '5330', memberId: MEMBER, studiomateMemberId: MEMBER,
    memberName: '합성회원', memberPhone: '01000000001', claimToken: 'synthetic-owned-claim', status: 'processing',
    content: '[ARCHIVE PILATES 강사회원 가입서 완료]\n문서 ID: ' + DOC,
    profileUpdate: { version: 2, documentId: DOC, birthDateRaw: '19900102', addressRaw: ADDRESS } };
}
function nativePage(j, options = {}) {
  const events = [], progress = [];
  let stored = { birthDate: options.birthDate ?? '', address: options.address ?? '', detail: options.detail ?? '',
    phone: options.phone ?? j.memberPhone, name: options.name ?? j.memberName, grade: options.grade ?? '강사회원',
    registrationDate: options.registrationDate ?? '2020-01-02', unrelated: options.unrelated ?? 'preserve-synthetic-value' };
  let draft = clone(stored), url = '', saves = 0, popupClosed = false, closed = false;
  let postalSelected = false, postalWaits = 0, pendingPostal;
  const freshPages = [];
  const optionsPostal = () => options.postal;
  const settlePostal = () => {
    draft.address = pendingPostal;
    pendingPostal = undefined;
    events.push({ operation: 'postal-settle', popupClosed });
  };
  const choiceNode = (text, index) => {
    const leaf = value => ({ textContent: value, querySelectorAll: () => [] });
    const related = optionsPostal().rowTexts?.[index] ?? [text];
    const row = { textContent: related.join(' '), querySelectorAll: selector => {
      assert.equal(selector, '*');
      return related.map(leaf);
    } };
    const label = /(?:동|리|가)\s+\d/u.test(text) ? '지번' : '도로명';
    return { textContent: label + ' ' + text + ' 선택 안내', querySelectorAll: selector => {
      assert.equal(selector, '*');
      return [leaf(text)];
    }, closest: selector => {
      assert.equal(selector, 'dl.list_address');
      events.push({ operation: 'postal-row-read', index });
      return optionsPostal().missingRow ? null : row;
    } };
  };
  const resultChoices=()=>({
    first:()=>({waitFor:async()=>{if(!optionsPostal().choices.length)throw Error('No visible postcode results');events.push({operation:'postal-results'});}}),
    evaluateAll:async fn=>fn(optionsPostal().choices.map(choiceNode)),
    nth:index=>({ evaluate: async fn => fn(choiceNode(optionsPostal().choices[index], index)),
      click:async()=>{
        events.push({operation:'postal-select',index});
        postalSelected = true;
        pendingPostal = optionsPostal().selected ?? optionsPostal().choices[index].replace(/^(도로명|지번)\s*/,'');
        if(optionsPostal().autoClose!==false){popupClosed=true;events.push({operation:'postal-auto-close'});}
        if (!optionsPostal().settleAfterWaits) settlePostal();
        if (optionsPostal().clickError) throw Error(optionsPostal().clickError);
      }}),
  });
  const postalFrame = {
    locator:selector=>{assert.equal(selector,'button.link_post:not(.link_btn_map)');return resultChoices();},
    getByRole: (role, options = {}) => {
      if (role === 'textbox') return { fill: async value => { events.push({ operation: 'postal-query', value }); } };
      if (role === 'heading') assert.fail('Hidden screen-reader heading must not gate postcode readiness');
      assert.equal(role, 'button');
      if (options.name) {
        assert.equal(options.name, '검색');
        return { click: async () => { events.push({ operation: 'postal-search' }); } };
      }
      assert.fail('Map/other buttons cannot be treated as address choices');
    },
  };
  const popup = { frameLocator: selector => { assert.equal(selector, 'iframe'); return postalFrame; },
    isClosed: () => popupClosed, close: async () => { popupClosed = true; events.push({ operation: 'popup-close' }); } };
  const keyFor = { '생년월일 (YYYY-MM-DD)': 'birthDate', '주소를 입력해 주세요': 'address', '도로명주소': 'address',
    '상세 주소를 입력해 주세요': 'detail', '휴대폰 번호': 'phone', '휴대폰 번호를 입력해주세요': 'phone', '이름을 입력해주세요': 'name' };
  const input = placeholder => {
    const key = keyFor[placeholder]; assert(key, placeholder);
    const locator = { filter: opts => { assert.deepEqual(opts, { visible: true }); return locator; },
      inputValue: async () => {
        options.onInputValue?.({ key, draft, events, postalSelected, postalWaits });
        return draft[key];
      }, waitFor: async () => {}, page: () => page,
      click: async () => { events.push({ operation: 'field-click', field: key }); },
      fill: async value => { assert(!options.readOnly); events.push({ operation: 'fill', field: key, value }); assert(['birthDate', 'detail'].includes(key)); draft[key] = value; },
      pressSequentially: async value => {
        assert(!options.readOnly); events.push({ operation: 'type', field: key, value }); assert.equal(key, 'birthDate'); assert.match(value, /^\d{8}$/);
        draft[key] = options.badMask ? value : `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
      }, press: async keyName => { events.push({ operation: 'key', key: keyName }); } };
    return locator;
  };
  const page = {
    goto: async target => { events.push({ operation: 'load', target }); url = options.wrongId ? target.replace(MEMBER, '999') : target; if(options.wrongOrigin)url=url.replace(BASE,'https://other.studiomate.kr'); draft = clone(stored); },
    url: () => url,
    getByPlaceholder: placeholder => input(placeholder),
    getByRole: (role, { name } = {}) => {
      if (role === 'textbox') return { and: locator => locator };
      if (role === 'heading') return { waitFor: async () => assert.equal(draft.name, name) };
      assert.equal(role, 'button');
      if (name === '회원정보 수정') return { click: async () => { events.push({ operation: 'open-editor' }); url=url.replace('/users/detail','/users/create'); } };
      assert.equal(name, '회원 수정 완료');
      return { click: async () => {
        assert(!options.readOnly, 'fresh snapshot page must never save');
        events.push({ operation: 'save' }); saves++;
        if (options.saveThrowsBefore) throw Error('Synthetic save response unknown before persistence');
        if (options.persist !== false) stored = clone(draft);
        url=url.replace('/users/create','/users/detail');
        if (options.changeProtected) stored.registrationDate = '2099-01-01';
        if (options.changeAddress) stored.address = 'changed unexpectedly';
        if (options.saveThrowsAfter) throw Error('Synthetic save response unknown after persistence');
      } };
    },
    locator: selector => {
      if(selector==='.kakao-address-disabled-area') return {getByRole:(role, opts)=>{
        assert.equal(role,'button');assert.deepEqual(opts,{name:'검색',exact:true});
        return {click:async()=>events.push({operation:'postal-search-button'})};
      }};
      assert.equal(selector, 'input');
      return { evaluateAll: async fn => fn([
        ['이름을 입력해주세요',draft.name], [options.newLayout ? '휴대폰 번호를 입력해주세요' : '휴대폰 번호',draft.phone],
        ['등록일을 입력해주세요',draft.registrationDate], ['선택',draft.grade],
        [options.newLayout ? '도로명주소' : '주소를 입력해 주세요',draft.address],
        ...(options.ambiguousPhone ? [['휴대폰 번호',draft.phone]] : []),
        ...(options.ambiguousAddress ? [['주소를 입력해 주세요',draft.address]] : []),
      ].map(([placeholder,value])=>({value,type:'text',maxLength:14,disabled:placeholder==='도로명주소',
        closest:()=>placeholder==='선택' ? {} : null,
        getClientRects:()=>[1],getAttribute:key=>{assert.equal(key,'placeholder');return placeholder;}
      }))) };
    },
    waitForFunction: async (_fn, expected) => {
      assert.equal(typeof expected, 'string', 'Postcode callbacks must poll the same locator with the real canonical helper');
      assert.equal(draft.phone.replace(/\D/g, ''), expected);
    },
    waitForURL: async expected => assert.equal(url, expected),
    waitForTimeout: async milliseconds => {
      assert.equal(milliseconds, 100);
      postalWaits++;
      events.push({ operation: 'postal-wait', popupClosed });
      if (pendingPostal !== undefined && postalWaits >= optionsPostal().settleAfterWaits) settlePostal();
    },
    isClosed: () => closed,
    waitForEvent: async event => {
      events.push({ operation: 'popup', event }); assert.equal(event, 'popup');
      if (options.postal) return popup;
      Object.assign(stored, options.changeLiveOnPostalFailure || {});
      throw Error('Synthetic lookup unavailable; no external service opened');
    },
    context: () => ({ newPage: async () => {
      events.push({ operation: 'fresh-page-open' });
      Object.assign(stored, options.changeLiveBeforeSave || {});
      if (options.latePostalBeforeSave) {
        draft.address = options.latePostalBeforeSave;
        events.push({ operation: 'late-postal-callback' });
      }
      const fresh = nativePage(j, { ...clone(stored), readOnly: true });
      freshPages.push(fresh);
      return { ...fresh.page, close: async () => { await fresh.page.close(); events.push({ operation: 'fresh-page-close' }); } };
    } }),
    close: async () => { closed = true; },
  };
  return { page, events, progress, stored: () => clone(stored), saves: () => saves,
    popupClosed: () => popupClosed,
    freshPages, isClosed: () => closed,
    recordProgress: async value => {
      progress.push(clone(value)); events.push({ operation: 'progress', value: clone(value) });
      if (value.saveIntentAt) options.onSaveIntent?.({ draft, events });
    } };
}
const run = (m, j, options = {}) => applySignupProfileV2(m.page, j, MEMBER, BASE, { recordProgress: m.recordProgress, lookupApproved: false, ...options });

for (const [label, address] of [
  ['full phone embedded before road', '서울특별시 강남구 010-0000-0001 테헤란로 123 704호'],
  ['unit detail before road', '서울특별시 강남구 704호 테헤란로 123'],
]) test('postal privacy rejects ' + label + ' without query or native save', async () => {
  const j = job(); j.profileUpdate.birthDateRaw = ''; j.profileUpdate.addressRaw = address;
  const m = nativePage(j), before = m.stored();
  assert.equal(splitSignupPostalAddress(address), null);
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, 'review'); assert.equal(result.birthDate.status, 'not_provided');
  assert.equal(m.saves(), 0); assert.deepEqual(m.stored(), before);
  assert(!m.events.some(e => ['popup', 'field-click', 'postal-query', 'postal-search', 'postal-select', 'fill', 'type', 'save'].includes(e.operation)));
  assert(!m.progress.some(p => p.saveIntentAt));
});

test('writer fills only an empty DOB, defers address lookup, verifies persisted readback and is replay-idempotent', async () => {
  const j = job(), before = clone(j), m = nativePage(j), result = await run(m, j);
  assert.equal(SIGNUP_ADDRESS_LOOKUP_APPROVED, true);
  assert.equal(result.birthDate.status, 'verified'); assert.equal(result.address.status, 'awaiting_address_lookup_approval');
  assert.equal(m.stored().birthDate, '1990-01-02'); assert.equal(m.stored().address, ''); assert.equal(m.stored().detail, '');
  assert.equal(m.stored().unrelated, 'preserve-synthetic-value');
  assert.deepEqual(m.events.filter(e => ['fill', 'type'].includes(e.operation)).map(e => e.field), ['birthDate', 'birthDate']);
  assert.equal(m.saves(), 1); assert(!m.events.some(e => e.operation === 'popup' || e.operation === 'field-click'));
  assert(m.progress.some(p => p.saveIntentAt));
  const repeat = await run(m, j); assert.equal(repeat.birthDate.status, 'already_equal'); assert.equal(m.saves(), 1);
  assert.deepEqual(j, before);
});

test('existing conflicting DOB is preserved and returns reviewable independent statuses, not an exception', async () => {
  const j = job(), m = nativePage(j, { birthDate: '1989-01-02' }), result = await run(m, j);
  assert.equal(result.birthDate.status, 'conflict'); assert.equal(result.address.status, 'awaiting_address_lookup_approval');
  assert.equal(m.stored().birthDate, '1989-01-02'); assert.equal(m.saves(), 0);
  assert(!m.events.some(e => ['fill', 'type', 'popup', 'save'].includes(e.operation)));
});
test('completion-only mode never writes profile fields or opens postcode even when native fields are empty',async()=>{
  const j=job();j.profileUpdate={version:2,mode:'completion_only',documentId:DOC,fieldReviewReason:'signed_fields_unverified'};
  const m=nativePage(j),r=await run(m,j,{lookupApproved:true});
  assert.equal(r.birthDate.status,'review');assert.equal(r.address.status,'review');assert.equal(m.saves(),0);
  assert(!m.events.some(e=>['fill','type','postal-query','popup','save'].includes(e.operation)));
  const q=memoOrchestrator(j,m);await q.run();assert(q.memos.has(j.content));
});
test('address clash never blocks independent DOB completion or alters the existing address/detail', async () => {
  const j = job(), m = nativePage(j, { address: '서울특별시 강남구 테헤란로 124', detail: '기존 801호' });
  const before = m.stored(), result = await run(m, j);
  assert.equal(result.birthDate.status, 'verified'); assert.equal(result.address.status, 'conflict');
  assert.equal(m.stored().address, before.address); assert.equal(m.stored().detail, before.detail);
  assert.equal(m.saves(), 1); assert(!m.events.some(e => e.operation === 'popup'));
});
test('prospective six-digit DOB fills a blank native date and independently defers a valid address', async () => {
  const j = job(); j.profileUpdate.birthDateRaw = '900102'; const m = nativePage(j), result = await run(m, j);
  assert.equal(result.birthDate.status, 'verified'); assert.equal(result.address.status, 'awaiting_address_lookup_approval');
  assert.equal(m.stored().birthDate, '1990-01-02'); assert.equal(m.saves(), 1);
});

function assertBirthProof(birthDate, { status = 'verified', value, source = 'current_year_rule', now = NOW }) {
  assert.equal(birthDate.status, status);
  assert.equal(birthDate.expectedHash, hash(value), 'Hash must bind the resolved full date, not the raw six digits');
  assert.deepEqual(birthDate.resolution, {
    policy: 'yy_kst_current_year_v1', referenceAt: now.toISOString(), source,
  });
}

for (const [raw, value] of [['000102', '2000-01-02'], ['260102', '2026-01-02'],
  ['270102', '1927-01-02'], ['990102', '1999-01-02'], ['000229', '2000-02-29']]) {
  test('six-digit writer uses eight native keypresses and independent save proof: ' + raw, async () => {
    const j = job(); j.profileUpdate.birthDateRaw = raw; j.profileUpdate.addressRaw = '';
    const originalJob = clone(j), m = nativePage(j), before = m.stored();
    const result = await run(m, j);
    assertBirthProof(result.birthDate, { value });
    assert.equal(result.checkedAt, NOW.toISOString());
    assert.equal(result.address.status, 'not_provided');
    assert.deepEqual(m.stored(), { ...before, birthDate: value }, 'Every other native field is protected');
    assert.deepEqual(j, originalJob, 'Raw signed source must remain immutable');
    assert.deepEqual(m.events.filter(e => e.operation === 'fill'), [{ operation: 'fill', field: 'birthDate', value: '' }]);
    assert.deepEqual(m.events.filter(e => e.operation === 'type'), [{ operation: 'type', field: 'birthDate', value: value.replace(/-/g, '') }]);
    assert.deepEqual(m.events.filter(e => e.operation === 'key'), [{ operation: 'key', key: 'Tab' }]);
    assert.equal(m.freshPages.length, 1);
    assert.deepEqual(m.freshPages[0].stored(), before, 'Fresh page reads persistence, not the edited draft');
    assert.equal(m.freshPages[0].saves(), 0); assert.equal(m.freshPages[0].isClosed(), true);
    assert(m.freshPages[0].events.some(e => e.operation === 'load'));
    const saveIndex = m.events.findIndex(e => e.operation === 'save');
    assert(m.events.findIndex(e => e.operation === 'fresh-page-close') < saveIndex);
    assert(m.events.some((e, i) => i > saveIndex && e.operation === 'load'), 'Persisted profile must be reopened after save');
    const intent = m.events.findIndex(e => e.operation === 'progress' && e.value.saveIntentAt);
    assert(intent > m.events.findIndex(e => e.operation === 'fresh-page-close') && intent < saveIndex);
    assert(m.progress.length >= 3);
    for (const progress of m.progress) {
      assertBirthProof(progress.birthDate, { status: progress.birthDate.status, value });
      assert(['write', 'verified'].includes(progress.birthDate.status));
    }
    assert.equal(m.progress.at(-1).birthDate.status, 'verified');
    assert.equal(m.saves(), 1);
    const repeat = await run(m, j);
    assertBirthProof(repeat.birthDate, { status: 'already_equal', value, source: 'native_full_match' });
    assert.equal(m.saves(), 1);
  });
}

for (const native of ['1920-01-02', '2020-01-02']) {
  test('writer preserves matching native century without typing or saving: ' + native, async () => {
    const j = job(); j.profileUpdate.birthDateRaw = '200102'; j.profileUpdate.addressRaw = '';
    const m = nativePage(j, { birthDate: native }), before = m.stored(), result = await run(m, j);
    assertBirthProof(result.birthDate, { status: 'already_equal', value: native, source: 'native_full_match' });
    assert.deepEqual(m.stored(), before); assert.equal(m.saves(), 0);
    assert(!m.events.some(e => ['fill', 'type', 'save', 'popup', 'fresh-page-open'].includes(e.operation)));
    for (const p of m.progress) assertBirthProof(p.birthDate, { status: 'already_equal', value: native, source: 'native_full_match' });
  });
}

for (const [native, status] of [['1920-01-03', 'conflict'], ['2020-01-03', 'conflict'],
  ['1990-01-02', 'conflict'], ['200102', 'review'], ['1900-02-29', 'review'],
  ['2026-10-30', 'review'], ['not a date', 'review']]) {
  test('six-digit writer never overwrites nonempty differing or unverified native DOB: ' + native, async () => {
    const j = job(); j.profileUpdate.birthDateRaw = '200102'; j.profileUpdate.addressRaw = '';
    const m = nativePage(j, { birthDate: native }), before = m.stored(), result = await run(m, j);
    assert.equal(result.birthDate.status, status); assert.equal(m.saves(), 0);
    assert.deepEqual(m.stored(), before);
    assert(!m.events.some(e => ['fill', 'type', 'save', 'popup'].includes(e.operation)));
    assert(!m.progress.some(p => p.saveIntentAt));
  });
}

for (const raw of ['261030', '261031', '260229', '990229', '000230', '000000', '90010',
  '90-01-02', '900102 extra', '９００１０２', 900102, 102, 229, 0]) {
  test('invalid/today/future/numeric six-digit writer input stays review with zero writes: ' + JSON.stringify(raw), async () => {
    const j = job(); j.profileUpdate.birthDateRaw = raw; j.profileUpdate.addressRaw = '';
    const m = nativePage(j), before = m.stored(), result = await run(m, j);
    assert.equal(result.birthDate.status, 'review'); assert.deepEqual(m.stored(), before); assert.equal(m.saves(), 0);
    assert(!m.events.some(e => ['fill', 'type', 'save', 'popup'].includes(e.operation)));
    assert(!m.progress.some(p => p.saveIntentAt));
  });
}

test('one captured resolution clock survives progress awaits crossing KST New Year', async t => {
  const captured = new Date('2026-12-31T14:59:59.999Z');
  t.mock.timers.setTime(captured.getTime());
  const j = job(); j.profileUpdate.birthDateRaw = '270101'; j.profileUpdate.addressRaw = '';
  const m = nativePage(j), result = await run(m, j, { recordProgress: async progress => {
    await m.recordProgress(progress);
    t.mock.timers.setTime(Date.parse('2026-12-31T15:00:00.001Z'));
  } });
  assertBirthProof(result.birthDate, { value: '1927-01-01', now: captured });
  assert.equal(result.checkedAt, captured.toISOString());
  assert.equal(m.stored().birthDate, '1927-01-01'); assert.equal(m.saves(), 1);
  for (const p of m.progress) assertBirthProof(p.birthDate, { status: p.birthDate.status, value: '1927-01-01', now: captured });
});

test('six-digit writer applies the new KST year at midnight, but refuses today and future dates', async t => {
  t.mock.timers.setTime(Date.parse('2026-12-31T15:00:00.000Z'));
  for (const raw of ['270101', '271231']) {
    const j = job(); j.profileUpdate.birthDateRaw = raw; j.profileUpdate.addressRaw = '';
    const m = nativePage(j), result = await run(m, j);
    assert.equal(result.birthDate.status, 'review'); assert.equal(m.saves(), 0);
  }
  t.mock.timers.setTime(Date.parse('2027-01-01T15:00:00.000Z'));
  const j = job(); j.profileUpdate.birthDateRaw = '270101'; j.profileUpdate.addressRaw = '';
  const m = nativePage(j), result = await run(m, j);
  assertBirthProof(result.birthDate, { value: '2027-01-01', now: new Date() });
  assert.equal(m.stored().birthDate, '2027-01-01'); assert.equal(m.saves(), 1);
});

test('six-digit completion-only job ignores historical resolution metadata and never writes DOB', async () => {
  const j = job();
  j.profileUpdate = { version: 2, mode: 'completion_only', documentId: DOC, fieldReviewReason: 'signed_fields_unverified' };
  j.profileStatus = { birthDate: { status: 'review', expectedHash: hash('1990-01-02'),
    resolution: { policy: 'yy_kst_current_year_v1', referenceAt: NOW.toISOString(), source: 'current_year_rule' } } };
  const m = nativePage(j), before = m.stored(), q = memoOrchestrator(j, m), result = await q.run();
  assert.equal(result.profileStatus.birthDate.status, 'review');
  assert.equal(result.profileStatus.birthDate.reason, 'signed_fields_unverified');
  assert.equal(m.saves(), 0); assert.deepEqual(m.stored(), before);
  assert(!m.events.some(e => ['fill', 'type', 'popup', 'save'].includes(e.operation)));
  assert.equal(q.events.filter(e => e[0] === 'memo-write').length, 1);
});
test('missing fields are not_provided and never clear existing native values', async () => {
  const j = job(); j.profileUpdate.birthDateRaw = ''; j.profileUpdate.addressRaw = '';
  const m = nativePage(j, { birthDate: '1989-01-02', address: '서울특별시 강남구 테헤란로 124', detail: '801호' });
  const before = m.stored(), result = await run(m, j);
  assert.equal(result.birthDate.status, 'not_provided'); assert.equal(result.address.status, 'not_provided');
  assert.deepEqual(m.stored(), before); assert.equal(m.saves(), 0);
});
test('failed mock postcode selection does not block independent empty DOB completion', async () => {
  const j = job(), m = nativePage(j), result = await run(m, j, { lookupApproved: true });
  assert.equal(result.birthDate.status, 'verified'); assert.equal(result.address.status, 'review');
  assert.equal(m.stored().address, ''); assert.equal(m.saves(), 1);
  assert.equal(m.events.filter(e => e.operation === 'popup').length, 1);
});
test('partial native address/detail is never completed speculatively', async () => {
  const j = job(), m = nativePage(j, { detail: '기존 상세주소' }), result = await run(m, j);
  assert.equal(result.birthDate.status, 'verified'); assert.equal(result.address.status, 'review');
  assert.equal(m.stored().detail, '기존 상세주소'); assert.equal(m.stored().address, '');
});
test('a DOB conflict does not trigger address lookup when the existing address already matches', async () => {
  const j = job(), m = nativePage(j, { birthDate: '1989-01-02', address: '서울특별시 강남구 테헤란로 123', detail: '합성빌딩 704호' });
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.birthDate.status, 'conflict'); assert.equal(result.address.status, 'already_equal');
  assert.equal(m.saves(), 0); assert(!m.events.some(e => e.operation === 'popup'));
});
test('native postcode building suffix does not make an already persisted exact address a conflict',async()=>{
  const j=job(),m=nativePage(j,{birthDate:'1990-01-02',address:'서울특별시 강남구 테헤란로 123 (합성건물)',detail:'합성빌딩 704호'});
  const r=await run(m,j,{lookupApproved:true});assert.equal(r.address.status,'already_equal');assert.equal(m.saves(),0);
  assert(!m.events.some(e=>e.operation==='postal-query'));
});

for (const [label, options] of Object.entries({ wrongId: { wrongId: true }, wrongOrigin:{wrongOrigin:true}, wrongName: { name: '다른회원' },
  wrongPhone: { phone: '01000000002' }, wrongGrade: { grade: '일반회원' }, badMask: { badMask: true } })) {
  test('writer rejects ' + label + ' before save', async () => {
    const j = job(), m = nativePage(j, options);
    await assert.rejects(run(m, j)); assert.equal(m.saves(), 0); assert.equal(m.stored().birthDate, '');
  });
}
for (const [label, options] of Object.entries({ noPersistence: { persist: false }, unknownBeforeSave: { saveThrowsBefore: true },
  protectedFieldChanged: { changeProtected: true }, unexpectedAddressChanged: { changeAddress: true } })) {
  test('writer rejects ' + label + ' after exactly one save attempt, never retries', async () => {
    const j = job(), m = nativePage(j, options);
    await assert.rejects(run(m, j)); assert.equal(m.saves(), 1);
  });
}
test('a response error with independently verified persistence is not replayed', async () => {
  const j = job(), m = nativePage(j, { saveThrowsAfter: true }), result = await run(m, j);
  assert.equal(result.saveResponse, 'unknown'); assert.equal(result.birthDate.status, 'verified'); assert.equal(m.saves(), 1);
  assert.equal((await run(m, j)).birthDate.status, 'already_equal'); assert.equal(m.saves(), 1);
});
test('fresh pre-save page reads stored state independently from the draft and always closes', async () => {
  const j = job(), m = nativePage(j), before = m.stored(), result = await run(m, j);
  assert.equal(result.birthDate.status, 'verified');
  assert.equal(m.freshPages.length, 1); assert.deepEqual(m.freshPages[0].stored(), before);
  assert.equal(m.freshPages[0].saves(), 0); assert.equal(m.freshPages[0].isClosed(), true);
  assert.equal(m.stored().birthDate, '1990-01-02');
  assert.equal(result.beforeFieldHashes.birthDate, hash(before.birthDate));
  assert.equal(result.beforeFieldHashes.address, hash(before.address));
  assert.equal(result.beforeFieldHashes.detail, hash(before.detail));
  assert.match(result.beforeFieldHashes.protectedHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(result.beforeFieldHashes).sort(), ['address', 'birthDate', 'detail', 'protectedHash']);
});
test('changed live source before save rejects the stale draft, preserves staff edit and performs zero saves', async () => {
  const j = job(), m = nativePage(j, { changeLiveBeforeSave: { birthDate: '1988-03-04' } });
  await assert.rejects(run(m, j), /Native profile changed while this draft was open/);
  assert.equal(m.saves(), 0); assert.equal(m.stored().birthDate, '1988-03-04');
  assert.equal(m.freshPages.length, 1); assert.equal(m.freshPages[0].isClosed(), true);
  assert(!m.progress.some(p => p.saveIntentAt));
});
test('postal failure discards draft only if the independently reloaded profile is still unchanged', async () => {
  const j = job(), m = nativePage(j, { changeLiveOnPostalFailure: { birthDate: '1988-03-04' } });
  await assert.rejects(run(m, j, { lookupApproved: true }), /Native profile changed while address selection was pending/);
  assert.equal(m.saves(), 0); assert.equal(m.stored().birthDate, '1988-03-04');
  assert(!m.events.some(e => e.operation === 'type'));
});
test('foreign source, member or origin rejects before any mock page interaction', async () => {
  for (const change of [j => { j.source = 'foreign'; }, j => { j.studiomateMemberId = '999'; }, j => { j.profileUpdate.version = 1; }]) {
    const j = job(); change(j); const m = nativePage(j);
    await assert.rejects(run(m, j)); assert.deepEqual(m.events, []);
  }
  const j = job(), m = nativePage(j);
  await assert.rejects(applySignupProfileV2(m.page, j, MEMBER, 'https://example.invalid'));
  assert.deepEqual(m.events, []);
});
test('postal splitter preserves supplied detail and refuses to invent a base for incomplete text', () => {
  assert.deepEqual(splitSignupPostalAddress(ADDRESS), { base: '서울특별시 강남구 테헤란로 123', detail: '합성빌딩 704호' });
  assert.equal(splitSignupPostalAddress('서울 강남구'), null);
  assert.equal(splitSignupPostalAddress('123 Main Street, USA'), null);
});

test('approved default native lookup sends only base address to popup and saves unit details locally with DOB', async () => {
  const j = job(), before = clone(j), base = '서울특별시 강남구 테헤란로 123';
  const m = nativePage(j, { postal: { choices: [base], autoClose: false } });
  const result = await applySignupProfileV2(m.page, j, MEMBER, BASE, { recordProgress: m.recordProgress });
  assert.equal(result.birthDate.status, 'verified'); assert.equal(result.address.status, 'verified');
  assert.equal(m.stored().birthDate, '1990-01-02'); assert.equal(m.stored().address, base);
  assert.equal(m.stored().detail, '합성빌딩 704호'); assert.equal(m.saves(), 1);
  assert.deepEqual(m.events.filter(e => e.operation === 'postal-query'), [{ operation: 'postal-query', value: base }]);
  assert.doesNotMatch(JSON.stringify(m.events.filter(e => e.operation.startsWith('postal-'))), /704|합성빌딩|01000000001|19900102|합성회원/);
  assert.deepEqual(m.events.filter(e => e.operation === 'fill' && e.field === 'detail'),
    [{ operation: 'fill', field: 'detail', value: '합성빌딩 704호' }]);
  assert.equal(m.popupClosed(), true); assert.equal(m.events.filter(e => e.operation === 'popup-close').length, 1);
  const repeat = await run(m, j, { lookupApproved: true });
  assert.equal(repeat.birthDate.status, 'already_equal'); assert.equal(repeat.address.status, 'already_equal');
  assert.equal(m.saves(), 1); assert.deepEqual(j, before);
});
test('DOB conflict preserves DOB while an exact approved popup address independently saves once', async () => {
  const j = job(), base = '서울특별시 강남구 테헤란로 123';
  const m = nativePage(j, { birthDate: '1989-01-02', postal: { choices: [base] } });
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.birthDate.status, 'conflict'); assert.equal(result.address.status, 'verified');
  assert.equal(m.stored().birthDate, '1989-01-02'); assert.equal(m.stored().address, base);
  assert.equal(m.stored().detail, '합성빌딩 704호'); assert.equal(m.saves(), 1);
  assert(!m.events.some(e => ['fill', 'type'].includes(e.operation) && e.field === 'birthDate'));
  assert.equal(m.popupClosed(), true);
});
for (const [label, postal] of Object.entries({
  duplicate: { choices: ['서울특별시 강남구 테헤란로 123', '서울특별시 강남구 테헤란로 123'] },
  equivalentAmbiguity: { choices: ['서울특별시 강남구 테헤란로 123', '서울 강남구 테헤란로 123'] },
  differentNumber: { choices: ['서울특별시 강남구 테헤란로 124'] },
  emptyResults: { choices: [] },
  selectedReadbackMismatch: { choices: ['서울특별시 강남구 테헤란로 123'], selected: '서울특별시 다른구 테헤란로 123' },
})) test('postal ' + label + ' rejects address mutation, closes popup and still permits independent DOB', async () => {
  const j = job(), m = nativePage(j, { postal }), result = await run(m, j, { lookupApproved: true });
  assert.equal(result.birthDate.status, 'verified'); assert.equal(result.address.status, 'review');
  assert.equal(result.address.reason, 'postal_exact_match_unavailable');
  assert.equal(m.stored().address, ''); assert.equal(m.stored().detail, ''); assert.equal(m.saves(), 1);
  assert(!m.events.some(e => e.operation === 'fill' && e.field === 'detail'));
  if (label !== 'selectedReadbackMismatch') assert(!m.events.some(e => e.operation === 'postal-select'));
  assert.equal(m.popupClosed(), true);
});

test('postal readback keys admit only the sole full same-row road alias for a jibun source', () => {
  assert.deepEqual(postalReadbackKeys(JIBUN, ['도로명', ROAD, '지번', JIBUN]),
    [signupPostalAddressKey(JIBUN), signupPostalAddressKey(ROAD)]);
  assert.deepEqual(postalReadbackKeys(JIBUN, [ROAD, '서울 강남구 테헤란로  123 (합성건물)']),
    [signupPostalAddressKey(JIBUN), signupPostalAddressKey(ROAD)]);
  assert.deepEqual(postalReadbackKeys(JIBUN, [ROAD, '서울특별시 강남구 테헤란로 124']),
    [signupPostalAddressKey(JIBUN)]);
  assert.deepEqual(postalReadbackKeys(ROAD, [JIBUN, '서울특별시 강남구 테헤란로 124']),
    [signupPostalAddressKey(ROAD)]);
});

for (const [label, text] of [
  ['unit detail', ROAD + ' 704호'],
  ['building and unit detail', ROAD + ' ' + DETAIL],
  ['instruction suffix', ROAD + ' 선택 안내'],
  ['incomplete region', '테헤란로 123'],
  ['foreign address', '123 Main Street'],
]) test('postal readback keys exclude ' + label + ' rather than guessing an alias', () => {
  assert.deepEqual(postalReadbackKeys(JIBUN, [text]), [signupPostalAddressKey(JIBUN)]);
});

test('native postal helper polls the same locator, normalizes readback and returns the actual native value', async () => {
  const actual = '서울 강남구 테헤란로\u00a0 123 (합성건물)';
  const values = ['', '서울특별시 강남구 테헤란로 124', actual];
  let reads = 0, waits = 0;
  const field = { inputValue: async options => {
    assert.equal(options.timeout, 1000);
    return values[reads++];
  }, page: () => ({ waitForTimeout: async milliseconds => { assert.equal(milliseconds, 100); waits++; } }) };
  assert.equal(await waitForNativePostalAddress(field, postalReadbackKeys(JIBUN, [ROAD])), actual);
  assert.equal(reads, 3); assert.equal(waits, 2);
});

for (const [label, value] of [['blank', ''], ['unrelated', '서울특별시 강남구 테헤란로 1234']]) {
  test('native postal helper bounds ' + label + ' callback to 100 reads without clicking or mutating', async () => {
    let reads = 0, waits = 0;
    const field = { inputValue: async () => { reads++; return value; },
      page: () => ({ waitForTimeout: async milliseconds => { assert.equal(milliseconds, 100); waits++; } }) };
    await assert.rejects(waitForNativePostalAddress(field, postalReadbackKeys(JIBUN, [ROAD])), /callback/i);
    assert.equal(reads, 100); assert.equal(waits, 99);
  });
}

function signedJibunJob() {
  const j = job();
  j.profileUpdate.addressRaw = JIBUN + ' ' + DETAIL;
  return j;
}
const sameRowPostal = overrides => ({ choices: [JIBUN], rowTexts: [[ROAD, JIBUN]], selected: ROAD, ...overrides });

test('exact jibun selection accepts only its same-row native road, preserves source and replays persisted proof without clicking', async () => {
  const j = signedJibunJob(), original = clone(j);
  const actual = ROAD + ' (합성건물)';
  const m = nativePage(j, { postal: sameRowPostal({ selected: actual }) }), before = m.stored();
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, 'verified'); assert.equal(result.birthDate.status, 'verified');
  assert.deepEqual(result.address.lookupEvidence, {
    kind: 'native_exact_result_same_row_v1', sourceBaseHash: hash(signupPostalAddressKey(JIBUN)),
    selectedValueHash: hash(signupPostalAddressKey(actual)), detailHash: hash(DETAIL), match: 'same_row_road',
  });
  assert.deepEqual(m.stored(), { ...before, birthDate: '1990-01-02', address: actual, detail: DETAIL });
  assert.deepEqual(j, original);
  assert.equal(m.saves(), 1);
  assert.equal(m.events.filter(e => e.operation === 'postal-select').length, 1);
  assert.deepEqual(m.events.filter(e => e.operation === 'postal-query'), [{ operation: 'postal-query', value: JIBUN }]);
  assert(!m.events.some(e => ['fill', 'type'].includes(e.operation) && !['birthDate', 'detail'].includes(e.field)));
  assert(!JSON.stringify(result.address.lookupEvidence).includes(ROAD));
  assert(m.progress.some(p => p.saveIntentAt && p.address.lookupEvidence?.match === 'same_row_road'));
  const replayJob = { ...clone(j), profileStatus: clone(result) };
  const replayBefore = clone(replayJob);
  for (let repeat = 0; repeat < 2; repeat++) {
    const replay = await run(m, replayJob, { lookupApproved: true });
    assert.equal(replay.address.status, 'already_equal');
    assert.deepEqual(replay.address.lookupEvidence, result.address.lookupEvidence);
    replayJob.profileStatus = clone(replay);
  }
  assert.deepEqual(replayJob.profileUpdate, replayBefore.profileUpdate);
  assert.equal(m.saves(), 1); assert.equal(m.events.filter(e => e.operation === 'postal-select').length, 1);
});

for (const [label, change] of [
  ['unverified state', j => { j.profileStatus.address.status = 'write'; }],
  ['wrong proof kind', j => { j.profileStatus.address.lookupEvidence.kind = 'other'; }],
  ['different signed source hash', j => { j.profileStatus.address.lookupEvidence.sourceBaseHash = hash('other'); }],
  ['different signed source', j => { j.profileUpdate.addressRaw = JIBUN.replace('123-4', '123-5') + ' ' + DETAIL; }],
  ['different selected value hash', j => { j.profileStatus.address.lookupEvidence.selectedValueHash = hash('other'); }],
  ['different detail hash', j => { j.profileStatus.address.lookupEvidence.detailHash = hash('other'); }],
  ['different signed detail', j => { j.profileUpdate.addressRaw = JIBUN + ' 705호'; }],
]) test('same-row alias replay rejects ' + label + ' and preserves a populated native address', async () => {
  const j = signedJibunJob();
  j.profileStatus = { address: { status: 'verified', lookupEvidence: {
    kind: 'native_exact_result_same_row_v1', sourceBaseHash: hash(signupPostalAddressKey(JIBUN)),
    selectedValueHash: hash(signupPostalAddressKey(ROAD)), detailHash: hash(DETAIL), match: 'same_row_road',
  } } };
  change(j);
  const m = nativePage(j, { birthDate: '1990-01-02', address: ROAD, detail: DETAIL }), before = m.stored();
  const result = await run(m, j, { lookupApproved: true });
  assert.notEqual(result.address.status, 'already_equal');
  assert.equal(result.address.lookupEvidence, undefined);
  assert.deepEqual(m.stored(), before); assert.equal(m.saves(), 0);
  assert(!m.events.some(e => ['popup', 'postal-select', 'fill', 'type'].includes(e.operation)));
});

test('an unrelated manually populated native address stays authoritative pending operator decision', async () => {
  const j = signedJibunJob(), original = clone(j);
  const m = nativePage(j, { birthDate: '1990-01-02', address: '서울특별시 강남구 다른로 987', detail: '' });
  const before = m.stored(), result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, 'conflict'); assert.equal(result.address.lookupEvidence, undefined);
  assert.deepEqual(m.stored(), before); assert.deepEqual(j, original); assert.equal(m.saves(), 0);
  assert(!m.events.some(e => ['popup', 'postal-select', 'fill', 'type'].includes(e.operation)));
});

test('a signed jibun appearing only in related row text is not an exact selectable result', async () => {
  const j = signedJibunJob();
  const m = nativePage(j, { postal: sameRowPostal({ choices: [ROAD] }) });
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, 'review'); assert.equal(result.address.stage, 'exact_result');
  assert.equal(result.address.lookupEvidence, undefined);
  assert(!m.events.some(e => e.operation === 'postal-select'));
  assert.equal(m.stored().address, ''); assert.equal(m.stored().detail, '');
  assert.equal(result.birthDate.status, 'verified'); assert.equal(m.saves(), 1);
});

for (const [label, postal] of [
  ['multiple same-row road aliases', sameRowPostal({ rowTexts: [[JIBUN, ROAD, '서울특별시 강남구 테헤란로 124']] })],
  ['road appearing only in neighboring row', sameRowPostal({ choices: [JIBUN, ROAD], rowTexts: [[JIBUN], [ROAD]] })],
  ['no selected provider row', sameRowPostal({ missingRow: true })],
  ['blank callback', sameRowPostal({ selected: '' })],
  ['road with unapproved detail', sameRowPostal({ rowTexts: [[JIBUN, ROAD + ' 704호']] })],
]) test('exact jibun selection rejects ' + label + ' without attaching proof or saving address', async () => {
  const j = signedJibunJob(), original = clone(j), m = nativePage(j, { postal });
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, 'review'); assert.equal(result.address.lookupEvidence, undefined);
  assert.equal(result.birthDate.status, 'verified'); assert.equal(m.saves(), 1);
  assert.equal(m.stored().address, ''); assert.equal(m.stored().detail, ''); assert.deepEqual(j, original);
  assert.equal(m.events.filter(e => e.operation === 'postal-select').length, 1);
  assert(!m.events.some(e => e.operation === 'fill' && e.field === 'detail'));
  assert.equal(m.popupClosed(), true);
});

for (const autoClose of [true, false]) test('delayed same-row callback settles after popup auto-close=' + autoClose, async () => {
  const j = signedJibunJob(), m = nativePage(j, { postal: sameRowPostal({ autoClose, settleAfterWaits: 3 }) });
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, 'verified'); assert.equal(m.saves(), 1);
  const waits = m.events.filter(e => e.operation === 'postal-wait');
  assert.equal(waits.length, 3); assert(waits.every(e => e.popupClosed === autoClose));
  assert.equal(m.events.find(e => e.operation === 'postal-settle').popupClosed, autoClose);
  assert.equal(m.events.filter(e => e.operation === 'postal-select').length, 1);
  assert.equal(m.popupClosed(), true);
});

test('native signed-base callback with raw spacing is verified without rewriting the base', async () => {
  const j = signedJibunJob(), actual = '서울 강남구 역삼동\u00a0 123-4';
  const m = nativePage(j, { postal: sameRowPostal({ selected: actual }) });
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, 'verified'); assert.equal(m.stored().address, actual);
  assert.equal(result.address.lookupEvidence.match, 'signed_base');
  assert.equal(m.stored().detail, DETAIL); assert.equal(m.saves(), 1);
});

for (const [label, postal, status] of [
  ['closed popup target error', sameRowPostal({ clickError: 'Target page, context or browser has been closed' }), 'verified'],
  ['open popup target error', sameRowPostal({ autoClose: false, clickError: 'Target page, context or browser has been closed' }), 'review'],
  ['unrelated click error', sameRowPostal({ clickError: 'Synthetic permission denied' }), 'review'],
]) test('native selection handles ' + label + ' without a second click', async () => {
  const j = signedJibunJob(), m = nativePage(j, { postal });
  const result = await run(m, j, { lookupApproved: true });
  assert.equal(result.address.status, status); assert.equal(m.saves(), 1);
  assert.equal(m.events.filter(e => e.operation === 'postal-select').length, 1);
  assert.equal(m.stored().address, status === 'verified' ? ROAD : '');
  assert.equal(Boolean(result.address.lookupEvidence), status === 'verified');
});

test('late callback after postal timeout is rejected before the independent DOB save', async () => {
  const j = signedJibunJob(), original = clone(j);
  const m = nativePage(j, { postal: sameRowPostal({ settleAfterWaits: 101 }), latePostalBeforeSave: ROAD });
  const before = m.stored();
  await assert.rejects(run(m, j, { lookupApproved: true }), /Unexpected address draft/);
  assert(m.events.some(e => e.operation === 'late-postal-callback'));
  assert.equal(m.saves(), 0); assert.deepEqual(m.stored(), before); assert.deepEqual(j, original);
  assert(!m.progress.some(p => p.saveIntentAt));
  assert(m.freshPages.every(fresh => fresh.isClosed()));
});

test('late callback during save-intent recording cannot be persisted by a DOB-only fallback', async () => {
  const j = signedJibunJob();
  const m = nativePage(j, { postal: sameRowPostal({ selected: '' }), onSaveIntent: ({ draft, events }) => {
    draft.address = ROAD; events.push({ operation: 'late-postal-callback' });
  } });
  const before = m.stored();
  let failure;
  try { await run(m, j, { lookupApproved: true }); } catch (error) { failure = error; }
  assert(m.events.some(e => e.operation === 'late-postal-callback'));
  assert.equal(m.saves(), 0, 'Late callback must be caught before the native save, not by persisted readback');
  assert.deepEqual(m.stored(), before);
  assert.match(failure?.message || '', /Unexpected address draft/);
});

for (const [label, options, patch, message] of [
  ['selected base changed', { postal: sameRowPostal() }, { address: ROAD + '4' }, /Unexpected address draft/],
  ['signed detail changed', { postal: sameRowPostal() }, { detail: '705호' }, /Unexpected address draft/],
  ['written DOB changed', { postal: sameRowPostal() }, { birthDate: '1988-03-04' }, /Unexpected birth-date draft/],
  ['preserved DOB changed', { birthDate: '1989-01-02', postal: sameRowPostal() },
    { birthDate: '1988-03-04' }, /Unexpected birth-date draft/],
  ['fallback detail changed', { postal: sameRowPostal({ selected: '' }) }, { detail: '705호' }, /Unexpected address draft/],
  ['fallback DOB changed', { postal: sameRowPostal({ selected: '' }) },
    { birthDate: '1988-03-04' }, /Unexpected birth-date draft/],
]) test('post-intent guard blocks ' + label + ' before any native save', async () => {
  const j = signedJibunJob(), original = clone(j);
  const m = nativePage(j, { ...options, onSaveIntent: ({ draft, events }) => {
    Object.assign(draft, patch); events.push({ operation: 'late-draft-change' });
  } });
  const before = m.stored();
  await assert.rejects(run(m, j, { lookupApproved: true }), message);
  assert(m.progress.some(p => p.saveIntentAt));
  assert(m.events.some(e => e.operation === 'late-draft-change'));
  assert.equal(m.saves(), 0); assert.deepEqual(m.stored(), before); assert.deepEqual(j, original);
  assert(m.freshPages.every(fresh => fresh.isClosed()));
});

// Extract only the orchestration function, never import the executable queue processor.
const require = createRequire(new URL('../../firebase/kangsain-functions/functions/package.json', import.meta.url));
const ts = require('typescript');
test('actual native readiness predicate waits for member grade after phone has hydrated',()=>{
  const src=new URL('../lib/instructor-signup-profile-v2-writer.mjs',import.meta.url);
  const ast=ts.createSourceFile(src.pathname,readFileSync(src,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  let predicate;
  const visit=n=>{if(ts.isCallExpression(n)&&n.expression.getText(ast)==='target.waitForFunction')predicate=n.arguments[0].getText(ast);ts.forEachChild(n,visit);};visit(ast);assert(predicate);
  const node=(placeholder,value='',grade=false)=>({value,getClientRects:()=>[1],getAttribute:()=>placeholder,closest:()=>grade?{}:null});
  for(const [phoneLabel,addressLabel] of [['휴대폰 번호','주소를 입력해 주세요'],['휴대폰 번호를 입력해주세요','도로명주소']]){
    const nodes=[node(phoneLabel,'01000000001'),node(addressLabel),node('선택','',true),node('선택','강사회원')];
    const check=vm.runInNewContext('('+predicate+')',{document:{querySelectorAll:()=>nodes}});
    assert.equal(check('01000000001'),false);nodes[2].value='강사회원';assert.equal(check('01000000001'),true);
    assert.equal(check('01000000002'),false);
    nodes.push(node('휴대폰 번호','01000000001'));assert.equal(check('01000000001'),false);nodes.pop();
    nodes.push(node(addressLabel));assert.equal(check('01000000001'),false);nodes.pop();
    nodes[2].value='일반회원';assert.equal(check('01000000001'),false);
  }
});
test('current editor uses the scoped search button and reads back the disabled road address', async () => {
  const j=signedJibunJob(), m=nativePage(j,{newLayout:true,postal:sameRowPostal()});
  const result=await run(m,j,{lookupApproved:true});
  assert.equal(result.address.status,'verified');assert.equal(result.birthDate.status,'verified');
  assert.equal(m.saves(),1);assert.equal(m.events.filter(e=>e.operation==='postal-search-button').length,1);
  assert.equal(m.events.filter(e=>e.operation==='field-click'&&e.field==='address').length,0);
});
for(const flag of ['ambiguousPhone','ambiguousAddress']) test('current editor refuses '+flag+' before any write',async()=>{
  const j=job(),m=nativePage(j,{newLayout:true,[flag]:true});
  await assert.rejects(run(m,j),/identity check failed/);
  assert.equal(m.saves(),0);assert.equal(m.progress.length,0);
});
const worker = new URL('../process-studiomate-memo-write-jobs.mjs', import.meta.url);
const tree = ts.createSourceFile(worker.pathname, readFileSync(worker, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const writeMemoDeclaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'writeMemo');
assert(writeMemoDeclaration, 'writeMemo declaration required');

const memoPresenceDeclarations = ['bodyContainsMemoContent', 'normalizeMemoText'].map(name => {
  const declaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert(declaration, name + ' declaration required');
  return declaration.getText(tree);
}).join('\n');
const bodyContainsMemoContent = vm.runInNewContext(memoPresenceDeclarations + '\nbodyContainsMemoContent', {
  signupProfileMemoPresent,
  holdingMemoContentPresent: () => assert.fail('Signup memo must not use holding matcher'),
}, { timeout: 1000 });
const fullCompletionMemo = '[ARCHIVE PILATES 강사회원 가입서 완료]\n완료 시각: 2025-12-30 15:36:27.123 KST\n문서 ID: ' + DOC;
for (const [label, body] of [
  ['wrong provider completion milliseconds', fullCompletionMemo.replace('15:36:27.123', '15:36:27.124')],
  ['missing provider completion time', fullCompletionMemo.split('\n').filter(line => !line.startsWith('완료 시각:')).join('\n')],
]) test('same completion header and document with ' + label + ' is not an existing full memo', () => {
  assert.equal(bodyContainsMemoContent('회원 메모\n' + body, fullCompletionMemo), false);
});
test('exact full completion memo matches normalized whitespace, including actual completion time', () => {
  const body = '\t회원 메모\r\n' + fullCompletionMemo.replace(/ /g, '\t  ').replace(/\n/g, ' \r\n\t') + '\n기타 메모';
  assert.equal(bodyContainsMemoContent(body, fullCompletionMemo), true);
});

function memoOrchestrator(j, m) {
  const events = [], memos = new Set();
  const ref = path => ({ path, get: async () => ({
    data: () => ({ status: 'done', synthetic: true }), get: key => key === 'claimToken' ? j.claimToken : 'processing',
  }) });
  const db = { collection: name => ({ doc: id => { events.push(['read-reference', name, id]); return ref(name + '/' + id); } }),
    doc: path => ref(path), runTransaction: async action => action({ get: async r => r.get(), update: (_ref,patch) => { events.push(['progress',patch]); } }) };
  const ctx = { db, Date, config: { baseUrl: BASE }, admin: { firestore: { Timestamp: { now: () => NOW } } },
    resolveStudioMateMemberId: async () => MEMBER,
    verifiedMemoMember: async (_page, row) => ({ memberId: MEMBER, name: row.memberName }),
    assertSignupProfileV2Source: () => {}, // The actual validator is covered in the integration suite.
    instructorCompletionNativeMemo,
    applySignupProfileV2: (page, job, memberId, baseUrl, options) => applySignupProfileV2(page, job, memberId, baseUrl, { ...options, lookupApproved: false }),
    studioMateMemoExists: async (_page, _memberId, content) => memos.has(content),
    writeMemoViaBrowserRequest: async () => assert.fail('v2 must use native memo UI only'),
    writeMemoViaUi: async (_page, memberId, content, options) => { assert.equal(memberId, MEMBER); if(options?.beforeSave)await options.beforeSave(); events.push(['memo-write']); memos.add(content); },
    assertSignupProfileSource: () => assert.fail('v1 must not run'), applySignupBirthDate: () => assert.fail('v1 must not run'),
  };
  const writeMemo = vm.runInNewContext(writeMemoDeclaration.getText(tree) + '\nwriteMemo', ctx, { timeout: 1000 });
  return { run: () => writeMemo(m.page, j, 'synthetic-authorization'), events, memos };
}

test('completion memo writes independently of profile conflict/deferred address in a registration-free baseline', async () => {
  const j = job(); j.registrationId = ''; j.profileSourceJobId = 'completed_signup_profile_baseline_v2_' + DOC;
  const m = nativePage(j, { birthDate: '1989-01-02' }), q = memoOrchestrator(j, m), result = await q.run();
  assert.equal(result.profileStatus.birthDate.status, 'conflict');
  assert.equal(result.profileStatus.address.status, 'awaiting_address_lookup_approval');
  assert(q.memos.has(j.content)); assert.equal(m.saves(), 0);
  assert.equal(q.events.filter(e => e[0] === 'memo-write').length, 1);
  const repeat = await q.run(); assert.equal(repeat.alreadyExists, true);
  assert.equal(q.events.filter(e => e[0] === 'memo-write').length, 1);
});
test('regular registration orchestration must read a DocumentSnapshot before data(), then write the independent memo', async () => {
  const j = job(), m = nativePage(j, { birthDate: '1989-01-02' }), q = memoOrchestrator(j, m);
  const result = await q.run();
  assert.equal(result.profileStatus.birthDate.status, 'conflict'); assert(q.memos.has(j.content));
  assert(q.events.some(e => e[0] === 'read-reference' && e[1] === 'instructorLessonRegistrations'));
});
test('six-digit orchestration retains birth proof in profileStatus and progress without duplicate completion notes', async () => {
  const j = job(); j.profileUpdate.birthDateRaw = '000229'; j.profileUpdate.addressRaw = '';
  const original = clone(j), m = nativePage(j), before = m.stored(), q = memoOrchestrator(j, m);
  const result = await q.run();
  assertBirthProof(result.profileStatus.birthDate, { value: '2000-02-29' });
  const progress = q.events.filter(e => e[0] === 'progress' && e[1].profileStatus).map(e => e[1].profileStatus);
  assert(progress.length >= 3);
  for (const p of progress) assertBirthProof(p.birthDate, { status: p.birthDate.status, value: '2000-02-29' });
  assert.equal(progress.at(-1).birthDate.status, 'verified');
  assert.deepEqual(m.stored(), { ...before, birthDate: '2000-02-29' });
  assert.equal(m.saves(), 1); assert.deepEqual([...q.memos], [j.content]);
  const repeat = await q.run();
  assert.equal(repeat.alreadyExists, true);
  assertBirthProof(repeat.profileStatus.birthDate, { status: 'already_equal', value: '2000-02-29', source: 'native_full_match' });
  assert.equal(m.saves(), 1); assert.equal(q.events.filter(e => e[0] === 'memo-write').length, 1);
  assert.deepEqual(j, original);
});

for (const [label, options, saves] of [
  ['bad native date mask', { badMask: true }, 0],
  ['concurrent native edit', { changeLiveBeforeSave: { birthDate: '1988-03-04' } }, 0],
  ['no persisted save', { persist: false }, 1],
  ['protected field changed', { changeProtected: true }, 1],
  ['unknown before persistence', { saveThrowsBefore: true }, 1],
]) test('six-digit orchestration rejects ' + label + ' without a completion note or retry', async () => {
  const j = job(); j.profileUpdate.birthDateRaw = '900102'; j.profileUpdate.addressRaw = '';
  const m = nativePage(j, options), q = memoOrchestrator(j, m);
  await assert.rejects(q.run(), error => error.nonRetryable === true);
  assert.equal(m.saves(), saves); assert.equal(q.memos.size, 0);
  assert.equal(q.events.filter(e => e[0] === 'memo-write').length, 0);
  assert(m.freshPages.every(fresh => fresh.isClosed()), 'Fresh-read pages close on every failure');
});

test('six-digit unknown save response with proved persistence is accepted once, not retried', async () => {
  const j = job(); j.profileUpdate.birthDateRaw = '900102'; j.profileUpdate.addressRaw = '';
  const m = nativePage(j, { saveThrowsAfter: true }), q = memoOrchestrator(j, m);
  const result = await q.run();
  assertBirthProof(result.profileStatus.birthDate, { value: '1990-01-02' });
  assert.equal(result.profileStatus.saveResponse, 'unknown'); assert.equal(m.saves(), 1);
  assert.equal((await q.run()).alreadyExists, true);
  assert.equal(m.saves(), 1); assert.equal(q.events.filter(e => e[0] === 'memo-write').length, 1);
});
test('v2 records native memo intent before its single save and never replays an unresolved intent',async()=>{
  const j=job(),m=nativePage(j,{birthDate:'1989-01-02'}),q=memoOrchestrator(j,m);
  await q.run();
  const intent=q.events.findIndex(e=>e[0]==='progress'&&e[1]?.memoWriteState==='intent');
  assert(intent>=0&&intent<q.events.findIndex(e=>e[0]==='memo-write'));
  const unknown=job();unknown.memoWriteState='intent';
  const blocked=memoOrchestrator(unknown,nativePage(unknown,{birthDate:'1989-01-02'}));
  await assert.rejects(blocked.run(),error=>error.nonRetryable===true);
  assert.equal(blocked.events.filter(e=>e[0]==='memo-write').length,0);
  blocked.memos.add(unknown.content);
  assert.equal((await blocked.run()).alreadyExists,true);
  assert.equal(blocked.events.filter(e=>e[0]==='memo-write').length,0);
});

const declares = (node, name) => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(declaration => declaration.name.getText(tree) === name);
const selectionStart = tree.statements.findIndex(node => declares(node, 'args'));
const selectionEnd = tree.statements.findIndex(node => declares(node, 'config'));
const valueArgDeclaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'valueArg');
const loadJobsDeclaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'loadPendingJobs');
const holdingProjection = tree.statements.find(node => ts.isIfStatement(node) && node.thenStatement.getText(tree).includes('result.holdingMemoProjection'));
assert(selectionStart >= 0 && selectionEnd > selectionStart && valueArgDeclaration && loadJobsDeclaration && holdingProjection);
function boundedSelection(argv, env = {}) {
  // Evaluate only argument declarations/validation and the holding guard expression.
  // No imports, admin initialization, queue worker, scheduler or browser is executed.
  const declarations = tree.statements.slice(selectionStart, selectionEnd).map(node => node.getText(tree)).join('\n');
  return vm.runInNewContext(declarations + '\n' + valueArgDeclaration.getText(tree)
    + `\n({apply,jobId,signupJobIds,holdingProjectionEnabled:(${holdingProjection.expression.getText(tree)})})`,
  { process: { argv: ['node', 'synthetic-worker', ...argv], env } }, { timeout: 1000 });
}
const signupId = i => 'instructor_member_completion_' + i.toString(16).padStart(32, '0');

test('bounded selector accepts 1..10 exact v2 IDs and disables unrelated holding projection', () => {
  for (const count of [1, 10]) {
    const ids = Array.from({ length: count }, (_, i) => signupId(i + 1));
    for (const args of [['--apply', '--signup-job-ids=' + ids.join(',')], ['--apply', '--signup-job-ids', ids.join(',')]]) {
      const selected = boundedSelection(args);
      assert.equal(selected.apply, true); assert.equal(selected.holdingProjectionEnabled, false);
      assert.deepEqual(Array.from(selected.signupJobIds), ids);
    }
  }
});
for (const [label, args, env] of [
  ['over ten', ['--signup-job-ids=' + Array.from({ length: 11 }, (_, i) => signupId(i + 1)).join(',')]],
  ['duplicate ID', ['--signup-job-ids=' + [signupId(1), signupId(1)].join(',')]],
  ['foreign ID', ['--signup-job-ids=holding_delivery_memo_other']],
  ['empty list item', ['--signup-job-ids=' + signupId(1) + ',']],
  ['mixed job-id', ['--job-id=other', '--signup-job-ids=' + signupId(1)]],
  ['environment job-id', ['--signup-job-ids=' + signupId(1)], { STUDIOMATE_MEMO_WRITE_JOB_ID: 'other' }],
  ['empty explicit selector', ['--apply', '--signup-job-ids=']],
  ['missing explicit selector value', ['--apply', '--signup-job-ids']],
  ['multiple selector flags', ['--apply', '--signup-job-ids=' + signupId(1), '--signup-job-ids=' + signupId(2)]],
]) test('bounded selector rejects ' + label + ' instead of falling through to an unscoped run', () => {
  assert.throws(() => boundedSelection(args, env));
});

function boundedLoader(ids, change = () => {}) {
  const calls = [], rows = ids.map(id => ({ id, data: { jobId: id, source: 'instructor_member_eformsign',
    profileUpdate: { version: 2 }, status: 'pending' }, exists: true }));
  change(rows);
  const db = { doc: path => ({ path }), getAll: async (...refs) => {
    calls.push(refs.map(ref => ref.path));
    return rows.map(row => ({ id: row.id, exists: row.exists, ref: { path: 'studiomateMemoWriteJobs/' + row.id },
      data: () => clone(row.data), get: field => row.data?.[field] }));
  }, collection: () => assert.fail('Bounded selection must never scan the general queue') };
  const load = vm.runInNewContext(loadJobsDeclaration.getText(tree) + '\nloadPendingJobs',
    { signupJobIds: ids, jobId: '', db, timestampMillis: () => assert.fail('Unscoped sort must not run') }, { timeout: 1000 });
  return { load, calls };
}
test('bounded loader fetches only exact requested documents, skips terminal statuses and never broadens scope', async () => {
  const ids = Array.from({ length: 4 }, (_, i) => signupId(i + 1));
  const f = boundedLoader(ids, rows => { rows[1].data.status = 'retry'; rows[2].data.status = 'done'; rows[3].data.status = 'failed'; });
  const result = await f.load(1);
  assert.deepEqual(Array.from(result, row => row.data.jobId), ids.slice(0, 2));
  assert.deepEqual(f.calls, [ids.map(id => 'studiomateMemoWriteJobs/' + id)]);
});
test('prospective six-digit policy does not requeue or mutate historical completed jobs', async () => {
  const ids = [signupId(1), signupId(2)];
  let rows, before;
  const f = boundedLoader(ids, seeded => {
    rows = seeded;
    for (const row of rows) Object.assign(row.data, {
      status: 'done', attempts: 2, profileSyncStatus: 'review_required',
      profileUpdate: { version: 2, birthDateRaw: '900102', addressRaw: '' },
      profileStatus: { birthDate: { status: 'review', reason: 'birth_date_century_unverified' } },
    });
    rows[1].data.profileStatus.birthDate = { status: 'already_equal', expectedHash: hash('1990-01-02'),
      resolution: { policy: 'yy_kst_current_year_v1', referenceAt: NOW.toISOString(), source: 'native_full_match' } };
    before = clone(rows);
  });
  for (let repeat = 0; repeat < 2; repeat++) {
    assert.equal((await f.load(10)).length, 0);
    assert.deepEqual(rows, before, 'Historical review/result/attempts must remain untouched');
  }
  assert.deepEqual(f.calls, [ids.map(id => 'studiomateMemoWriteJobs/' + id), ids.map(id => 'studiomateMemoWriteJobs/' + id)]);
});
for (const [label, change] of Object.entries({
  missingDocument: rows => { rows[0].exists = false; }, foreignSource: rows => { rows[0].data.source = 'holding_notice_delivery'; },
  wrongVersion: rows => { rows[0].data.profileUpdate.version = 1; }, wrongStoredId: rows => { rows[0].data.jobId = signupId(9); },
})) test('bounded loader rejects ' + label + ' without replacing it with another queue item', async () => {
  const f = boundedLoader([signupId(1)], change);
  await assert.rejects(f.load(10)); assert.equal(f.calls.length, 1);
});
