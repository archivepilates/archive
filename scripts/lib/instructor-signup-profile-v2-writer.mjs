import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { normalizeInstructorLessonName as name,normalizeInstructorLessonPhone as phone } from './instructor-lesson-registration-contract.mjs';
import { resolveSignupBirthDateV2,normalizeSignupAddressV2,decideSignupProfileFieldV2 } from './instructor-signup-profile-v2-policy.mjs';

// Operator approved only base road/lot lookup on 2026-10-30; unit details stay local.
export const SIGNUP_ADDRESS_LOOKUP_APPROVED = true;
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clean=value=>String(value||'').normalize('NFC').replace(/\s+/g,' ').trim();
export const signupPostalAddressKey=value=>clean(value).replace(/^대한민국\s+/,'').replace(/\s*\([^)]*\)\s*$/,'')
  .replace(/^(서울|부산|대구|인천|광주|대전|울산)(?:특별시|광역시|시)\s/,'$1 ')
  .replace(/^경기도\s/,'경기 ').replace(/^세종특별자치시\s/,'세종 ')
  .replace(/^(강원특별자치도|강원도|충청북도|충청남도|전북특별자치도|전라북도|전라남도|경상북도|경상남도|제주특별자치도|제주도)\s/,
    (_,region)=>({'강원특별자치도':'강원','강원도':'강원','충청북도':'충북','충청남도':'충남','전북특별자치도':'전북','전라북도':'전북','전라남도':'전남','경상북도':'경북','경상남도':'경남','제주특별자치도':'제주','제주도':'제주'}[region])+' ');
const postalKey=signupPostalAddressKey;
export function splitSignupPostalAddress(value) {
  const checked=normalizeSignupAddressV2(value);if(checked.status!=='verified')return null;
  const match=checked.value.match(/^(.+?(?:대로|번길|길|로|동|리|가)\s+\d+(?:-\d+)?)(?:\s*[,，]?\s*)(.*)$/u);
  if(!match)return null;
  if(/\d{6}|\d{4}[./-]\d{1,2}[./-]\d{1,2}|(?:\+?82[\s().-]*)?0?1[016789][\s().-]*\d{3,4}[\s().-]*\d{4}|생년|전화|연락|이름|회원|건강|상세|\d+\s*(?:동|호|층)(?:\s|$)/u.test(match[1]))return null;
  return {base:match[1],detail:match[2]};
}
export function postalReadbackKeys(base,relatedTexts=[]) {
  const source=splitSignupPostalAddress(base);
  assert(source&&!source.detail,'Exact base address required');
  assert(Array.isArray(relatedTexts)&&relatedTexts.length<=4096,'Bounded selected postal row required');
  const keys=[postalKey(base)];
  if(/(?:대로|번길|길|로)\s+\d/u.test(base))return keys;
  const roads=new Set();
  for(const text of relatedTexts){
    if(typeof text!=='string'||text.length>500)continue;
    const value=clean(text).replace(/^(?:도로명|지번)\s*/,'');
    const parts=splitSignupPostalAddress(value);
    if(!parts||parts.detail&&!/^\([^()]*\)$/.test(clean(parts.detail))
      ||!/(?:대로|번길|길|로)\s+\d/u.test(parts.base))continue;
    roads.add(postalKey(value));
  }
  // A native jibun selection may return its road address, but never borrow a
  // neighboring result or guess among multiple road addresses for the same lot.
  if(roads.size===1)keys.push(...roads);
  return [...new Set(keys)];
}
export async function waitForNativePostalAddress(field,keys) {
  assert(Array.isArray(keys)&&keys.length>=1&&keys.length<=2&&keys.every(x=>typeof x==='string'&&x),'Exact postal keys required');
  for(let attempt=0;attempt<100;attempt++){
    const value=await field.inputValue({timeout:1000});
    if(value&&keys.includes(postalKey(value)))return value;
    if(attempt<99)await field.page().waitForTimeout(100);
  }
  throw Error('Native postcode callback did not match the selected result');
}
export async function choosePostalAddress(page,field,parts,opener=field) {
  let popup,stage='popup';
  try{
    [popup]=await Promise.all([page.waitForEvent('popup',{timeout:15000}),opener.click()]);
    const frame=popup.frameLocator('iframe');
    stage='search_input';
    await frame.getByRole('textbox').fill(parts.base);
    stage='search_button';
    await frame.getByRole('button',{name:'검색',exact:true}).click();
    stage='visible_results';
    const choices=frame.locator('button.link_post:not(.link_btn_map)');
    await choices.first().waitFor({state:'visible',timeout:20000});
    const lines=await choices.evaluateAll(nodes=>nodes.map(node=>({
      texts:[node.textContent,...[...node.querySelectorAll('*')].map(child=>child.textContent)],
      related:[...(node.closest?.('dl.list_address')?.querySelectorAll('*')||[])].map(child=>child.textContent),
    })));
    const matches=lines.map((row,index)=>({index,exact:row.texts.some(text=>postalKey(clean(text).replace(/^(?:도로명|지번)\s*/,''))===postalKey(parts.base))})).filter(x=>x.exact);
    stage='exact_result';
    assert(matches.length===1,'Postal address is not an exact unique match');
    stage='select_result';
    const keys=postalReadbackKeys(parts.base,lines[matches[0].index].related);
    try{await choices.nth(matches[0].index).click();}
    catch(error){
      if(!popup.isClosed()||page.isClosed()||!(/Target page, context or browser has been closed/.test(error.message||'')
        ||error.name==='TargetClosedError'))throw error;
    }
    stage='native_callback';
    const selected=await waitForNativePostalAddress(field,keys);
    return {value:selected,lookupEvidence:{kind:'native_exact_result_same_row_v1',sourceBaseHash:sha(postalKey(parts.base)),
      selectedValueHash:sha(postalKey(selected)),detailHash:sha(clean(parts.detail)),
      match:postalKey(selected)===postalKey(parts.base)?'signed_base':'same_row_road'}};
  }catch(error){error.postalStage=stage;throw error;
  }finally{if(popup&&!popup.isClosed())try{await popup.close();}catch(error){if(!popup.isClosed())throw error;}}
}
export function signupPostalSelectionMatches(prior,parts,native) {
  return !!(parts&&native.address&&['verified','already_equal'].includes(prior?.status)
    &&prior.lookupEvidence?.kind==='native_exact_result_same_row_v1'
    &&prior.lookupEvidence.sourceBaseHash===sha(postalKey(parts.base))
    &&prior.lookupEvidence.selectedValueHash===sha(postalKey(native.address))
    &&prior.lookupEvidence.detailHash===sha(clean(parts.detail))&&clean(native.detail)===clean(parts.detail));
}
const signupProfileField=(page,placeholder)=>page.getByRole('textbox').and(page.getByPlaceholder(placeholder,{exact:true})).filter({visible:true});

// Both labels were verified on StudioMate's member editor. A mixed/ambiguous
// form is a review, not permission to pick a control or save another member.
export async function readSignupProfileEditor(target,job,memberId,baseUrl) {
  const detailUrl=new URL(`/users/detail?id=${memberId}`,baseUrl);
  assert(detailUrl.origin==='https://arcpilates.studiomate.kr'&&/^[1-9]\d*$/.test(memberId)
    &&String(job.studiomateMemberId)===memberId&&name(job.memberName)&&phone(job.memberPhone),'Exact member identity is required');
  await target.goto(detailUrl.href,{waitUntil:'domcontentloaded',timeout:60000});
  assert(new URL(target.url()).href===detailUrl.href,'Unexpected native member detail route');
  await target.getByRole('heading',{name:job.memberName,exact:true}).waitFor({state:'visible'});
  await target.getByRole('button',{name:'회원정보 수정',exact:true}).click();
  await target.waitForFunction(expected=>{
    const controls=[...document.querySelectorAll('input')].filter(x=>x.getClientRects().length);
    const phones=controls.filter(x=>['휴대폰 번호','휴대폰 번호를 입력해주세요'].includes(x.getAttribute('placeholder')));
    const grades=controls.filter(x=>x.getAttribute('placeholder')==='선택'&&x.closest?.('.member-form__header__user-grade, .member-form__fields__user-grade'));
    const addresses=controls.filter(x=>['주소를 입력해 주세요','도로명주소'].includes(x.getAttribute('placeholder')));
    return phones.length===1&&String(phones[0].value||'').replace(/\D/g,'')===expected
      &&grades.length===1&&grades[0].value==='강사회원'&&addresses.length===1;
  },phone(job.memberPhone),{timeout:20000});
  const url=new URL(target.url());
  assert(url.origin===detailUrl.origin&&url.pathname==='/users/create'&&url.searchParams.getAll('id').length===1
    &&url.searchParams.get('id')===memberId,'Unexpected native member editor route');
  const controls=await target.locator('input').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>({
    placeholder:n.getAttribute('placeholder'),value:n.value,grade:!!n.closest?.('.member-form__header__user-grade, .member-form__fields__user-grade'),
    type:n.type,maxLength:n.maxLength,disabled:n.disabled,
  })).filter(x=>['이름을 입력해주세요','휴대폰 번호','휴대폰 번호를 입력해주세요','등록일을 입력해주세요','선택','주소를 입력해 주세요','도로명주소'].includes(x.placeholder)));
  const phones=controls.filter(x=>['휴대폰 번호','휴대폰 번호를 입력해주세요'].includes(x.placeholder));
  const grades=controls.filter(x=>x.placeholder==='선택'&&x.grade);
  const addresses=controls.filter(x=>['주소를 입력해 주세요','도로명주소'].includes(x.placeholder));
  const field=p=>signupProfileField(target,p);
  assert(phones.length===1&&grades.length===1&&grades[0].value==='강사회원'&&addresses.length===1
    &&phone(await field(phones[0].placeholder).inputValue())===phone(job.memberPhone)
    &&name(await field('이름을 입력해주세요').inputValue())===name(job.memberName),'Native member input identity check failed');
  if(phones[0].placeholder==='휴대폰 번호를 입력해주세요'){
    assert(phones[0].type==='text'&&phones[0].maxLength===14&&!phones[0].disabled,'Unexpected native phone control');
  }
  const protectedFields=controls.filter(x=>!addresses.includes(x))
    .map(({placeholder,value})=>({placeholder:placeholder==='휴대폰 번호를 입력해주세요'?'휴대폰 번호':placeholder,value}));
  const addressField=field(addresses[0].placeholder);
  let postalOpener=addressField;
  if(addresses[0].placeholder==='도로명주소'){
    assert(addresses[0].disabled===true,'Unexpected road-address control');
    postalOpener=target.locator('.kakao-address-disabled-area').getByRole('button',{name:'검색',exact:true});
  }
  return {addressField,postalOpener,snapshot:{birthDate:await field('생년월일 (YYYY-MM-DD)').inputValue(),
    address:await addressField.inputValue(),detail:await field('상세 주소를 입력해 주세요').inputValue(),
    protectedHash:sha(protectedFields)}};
}

export async function applySignupProfileV2(page,job,memberId,baseUrl,{recordProgress=async()=>{},lookupApproved=SIGNUP_ADDRESS_LOOKUP_APPROVED}={}) {
  assert((job.source==='instructor_member_eformsign' ||
    (job.source==='instructor_member_archive_sign' && job.provider==='archive' && /^[a-f0-9]{64}$/.test(job.profileSourceJobId)
      && job.profileUpdate?.documentId===job.profileSourceJobId && job.jobId==='instructor_archive_completion_'+job.profileSourceJobId))
    &&job.profileUpdate?.version===2&&job.studioId==='5330'
    &&/^[1-9]\d*$/.test(memberId)&&memberId===String(job.studiomateMemberId)&&new URL(baseUrl).origin==='https://arcpilates.studiomate.kr');
  const detailUrl=new URL(`/users/detail?id=${memberId}`,baseUrl).href;
  const field=p=>signupProfileField(page,p);
  let addressField,postalOpener;
  const openEditor=async(target=page)=>{
    const editor=await readSignupProfileEditor(target,job,memberId,baseUrl);
    if(target===page)({addressField,postalOpener}=editor);
    return editor.snapshot;
  };
  const before=await openEditor(),expected=job.profileUpdate;
  if(expected.mode==='completion_only'){
    assert(expected.fieldReviewReason==='signed_fields_unverified'&&!('birthDateRaw'in expected)&&!('addressRaw'in expected));
    const result={version:2,birthDate:{status:'review',reason:'signed_fields_unverified'},address:{status:'review',reason:'signed_fields_unverified'},
      checkedAt:new Date().toISOString(),beforeFieldHashes:{birthDate:sha(before.birthDate),address:sha(before.address),detail:sha(before.detail),protectedHash:before.protectedHash}};
    await recordProgress(result);return result;
  }
  const now=new Date();
  const birthDate=resolveSignupBirthDateV2({expected:expected.birthDateRaw,current:before.birthDate,now});
  const birthDecision=decideSignupProfileFieldV2({field:'birthDate',current:before.birthDate,expected:expected.birthDateRaw,now});
  const combined=clean([before.address,before.detail].filter(Boolean).join(' '));
  let addressDecision=decideSignupProfileFieldV2({field:'address',current:combined,expected:expected.addressRaw});
  const parts=splitSignupPostalAddress(expected.addressRaw);
  if(parts&&before.address&&postalKey(before.address)===postalKey(parts.base)&&clean(before.detail)===clean(parts.detail))addressDecision='already_equal';
  const prior=job.profileStatus?.address;
  const sameVerifiedSelection=signupPostalSelectionMatches(prior,parts,before);
  if(sameVerifiedSelection)addressDecision='already_equal';
  if(addressDecision==='write'&&(!parts||before.address||before.detail))addressDecision='review';
  if(addressDecision==='write'&&!lookupApproved)addressDecision='awaiting_address_lookup_approval';
  const result={version:2,birthDate:{status:birthDecision,...(birthDate.resolution
    ? {resolution:birthDate.resolution,expectedHash:sha(birthDate.value)} : {})},address:{status:addressDecision,
      ...(sameVerifiedSelection?{lookupEvidence:prior.lookupEvidence}:{})},checkedAt:now.toISOString(),
    beforeFieldHashes:{birthDate:sha(before.birthDate),address:sha(before.address),detail:sha(before.detail),protectedHash:before.protectedHash}};
  await recordProgress(result);
  let selectedAddress;
  if(addressDecision==='write'){
    try{
      const selected=await choosePostalAddress(page,addressField,parts,postalOpener);
      selectedAddress=selected.value;result.address.lookupEvidence=selected.lookupEvidence;
      await field('상세 주소를 입력해 주세요').fill(parts.detail);
    }catch(error){
      addressDecision='review';result.address={status:'review',reason:'postal_exact_match_unavailable',stage:error.postalStage || 'unknown'};
      assert(sha(await openEditor())===sha(before),'Native profile changed while address selection was pending');
    }
  }
  if(birthDecision==='write'){
    const n=field('생년월일 (YYYY-MM-DD)');await n.fill('');await n.pressSequentially(birthDate.value.replace(/-/g,''));await n.press('Tab');
    assert(await n.inputValue()===birthDate.value);
  }
  const writes=birthDecision==='write'||addressDecision==='write';
  if(writes){
    // Reopen the server profile separately immediately before saving a draft.
    const fresh=await page.context().newPage();
    try{assert(sha(await openEditor(fresh))===sha(before),'Native profile changed while this draft was open');}
    finally{await fresh.close();}
    const assertDraft=async()=>{
      assert(await addressField.inputValue()===(addressDecision==='write'?selectedAddress:before.address)
        &&await field('상세 주소를 입력해 주세요').inputValue()===(addressDecision==='write'?parts.detail:before.detail),
      'Unexpected address draft; no member save');
      assert(await field('생년월일 (YYYY-MM-DD)').inputValue()===(birthDecision==='write'?birthDate.value:before.birthDate),
        'Unexpected birth-date draft; no member save');
    };
    await assertDraft();
    await recordProgress({...result,saveIntentAt:new Date().toISOString(),beforeHash:sha(before),expectedHash:sha({birthDate:birthDate.value,address:selectedAddress,detail:parts?.detail})});
    await assertDraft();
    try{await page.getByRole('button',{name:'회원 수정 완료',exact:true}).click();await page.waitForURL(detailUrl,{timeout:30000});}
    catch{result.saveResponse='unknown';}
    const after=await openEditor();assert(after.protectedHash===before.protectedHash,'Unrelated member fields changed during verification');
    if(birthDecision==='write')result.birthDate.status=after.birthDate===birthDate.value?'verified':'unknown';
    if(addressDecision==='write')result.address.status=after.address===selectedAddress&&after.detail===parts.detail?'verified':'unknown';
    if(birthDecision!=='write')assert(after.birthDate===before.birthDate,'Existing birth date changed unexpectedly');
    if(addressDecision!=='write')assert(after.address===before.address&&after.detail===before.detail,'Existing address changed unexpectedly');
    await recordProgress(result);assert(!Object.values(result).some(x=>x?.status==='unknown'),'Profile save outcome requires source review');
  }
  return result;
}
