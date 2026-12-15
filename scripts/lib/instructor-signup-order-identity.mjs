import { sameVerifiedMember } from "./member-display-name.mjs";
import { INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID, normalizeInstructorLessonName as name, normalizeInstructorLessonPhone as phone, instructorLessonRegistrationId } from './instructor-lesson-registration-contract.mjs';
import { assertSamePaidOrder } from './imweb-instructor-order-policy.mjs';

export const ORDER_CONTACT_POLICY = 'imweb_order_verified_recipient_v1';
const fail = () => { throw new Error('가입서 주문·문서·수신자·회원 연결 확인필요'); };
const memberId = value => String(value?.studiomateMemberId || value?.evidence?.studiomateMemberId || '');
const hasSendTimestamp = value => {
  try { return Boolean(value) && Number.isFinite(new Date(value?.toDate ? value.toDate() : value).getTime()); }
  catch { return false; }
};

export function assertOrderContactBinding(binding, job, submittedPhone, registration) {
  if (!binding || binding.policy !== ORDER_CONTACT_POLICY || binding.version !== 1
    || binding.documentId !== job.documentId || !/^[a-f0-9]{32}$/.test(binding.documentId || '')
    || binding.templateId !== INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID
    || binding.studioId !== '5330' || job.studioId !== binding.studioId
    || !/^[1-9]\d*$/.test(binding.memberId || '') || memberId(job) !== binding.memberId
    || !/^010\d{8}$/.test(binding.canonicalPhone || '') || phone(job.memberPhone) !== binding.canonicalPhone
    || binding.recipientPhone !== binding.canonicalPhone || binding.memberName !== name(job.memberName)
    || binding.submittedPhone !== phone(submittedPhone) || !/^010\d{8}$/.test(binding.submittedPhone || '')
    || !hasSendTimestamp(job.sentAt) || binding.registrationId !== job.registrationId || binding.lessonDate !== job.lessonDate
    || binding.registrationId !== instructorLessonRegistrationId('5330', binding.canonicalPhone, binding.lessonDate)
    || !/^\d{15}$/.test(binding.orderNo || '') || !String(binding.itemNo || '').startsWith(`${binding.orderNo}-`)
    || binding.documentStatus !== 'completed' || binding.recipientCount !== 1
    || !Number.isFinite(Date.parse(binding.verifiedAt || ''))) fail();
  if (registration && (registration.registrationId !== binding.registrationId
    || registration.studioId !== binding.studioId || memberId(registration) !== binding.memberId
    || registration.lessonDate !== binding.lessonDate || phone(registration.memberPhone) !== binding.canonicalPhone
    || name(registration.memberName) !== binding.memberName
    || registration.source?.type !== 'imweb_paid_order' || String(registration.source?.sourceId) !== binding.orderNo
    || registration.externalOrder?.orderNo !== binding.orderNo || registration.externalOrder?.itemNo !== binding.itemNo
    || (registration.externalOrder?.attendeeResolutionKey ?? undefined) !== binding.attendeeResolutionKey
    || phone(registration.externalOrder?.memberPhone) !== binding.canonicalPhone
    || name(registration.externalOrder?.memberName) !== binding.memberName
    || registration.externalOrder?.lessonDate !== binding.lessonDate
    || registration.evidence?.eformsignDocumentId !== binding.documentId
    || registration.operatorChecks?.paymentConfirmed !== true || registration.externalOrderReviewRequired
    || ['cancelled', 'canceled', 'rejected'].includes(registration.status))) fail();
  return binding.canonicalPhone;
}

export function buildOrderContactBinding({ job, registration, order, attendeeResolution, member, document, submittedPhone, now = new Date() }) {
  if (!registration?.externalOrder) fail();
  const assessment = assertSamePaidOrder(registration, order, { attendeeResolution, now });
  const canonicalPhone = phone(assessment.memberPhone);
  const canonicalName = name(assessment.memberName);
  if (canonicalName !== name(job.memberName)) fail();
  if (member?.status !== 'verified' || String(member.member?.memberId) !== memberId(job)
    || phone(member.member?.phone) !== canonicalPhone || name(member.member?.name) !== canonicalName
    || document?.documentId !== job.documentId || document?.selectedDocumentId !== job.documentId
    || document?.templateId !== INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID
    || document?.status !== 'completed' || document?.recipients?.length !== 1
    || !Number.isFinite(Date.parse(document.observedAt || ''))
    || now.getTime() - Date.parse(document.observedAt) > 5 * 60000 || Date.parse(document.observedAt) > now.getTime() + 60000
    || phone(document.recipients[0]?.phone) !== canonicalPhone
    || name(document.recipients[0]?.name) !== canonicalName) fail();
  const binding = {
    version: 1, policy: ORDER_CONTACT_POLICY, studioId: job.studioId, registrationId: job.registrationId,
    memberId: memberId(job), memberName: name(job.memberName), lessonDate: job.lessonDate,
    orderNo: String(order.orderNo), itemNo: registration.externalOrder.itemNo,
    ...(assessment.attendeeResolutionKey ? { attendeeResolutionKey: assessment.attendeeResolutionKey } : {}),
    documentId: job.documentId, templateId: document.templateId, documentStatus: document.status,
    recipientCount: 1, recipientPhone: canonicalPhone, canonicalPhone, submittedPhone: phone(submittedPhone),
    verifiedAt: now.toISOString(),
  };
  assertOrderContactBinding(binding, job, submittedPhone, registration);
  return binding;
}

const EFORMSIGN_STATUS_ORIGIN = 'https://kr-service.eformsign.com';
const EFORMSIGN_COMPANY_ID = '848f6dc7fa024a6cb28a2994c0835e53';
const statusPath = documentId => `/v1.0/companies/${EFORMSIGN_COMPANY_ID}/documents/${documentId}/status`;
const noRecipients = value => value == null || (Array.isArray(value) && value.length === 0);

export function parseCompletedRecipientStatus({ responseUrl, method, httpStatus, body, selectedDocumentId, templateId, job, observedAt = new Date().toISOString() }) {
  const url = new URL(responseUrl);
  const state = body?.result?.status;
  if (url.origin !== EFORMSIGN_STATUS_ORIGIN || url.pathname !== statusPath(job.documentId)
    || method !== 'GET' || httpStatus !== 200 || String(body?.code) !== '-1' || String(body?.status) !== '200'
    || templateId !== INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID || selectedDocumentId !== job.documentId
    || state?.document_title !== job.documentName || !Array.isArray(state?.steps) || state.steps.length !== 3
    || !Array.isArray(state?.current_infos) || state.current_infos.length !== 1) fail();
  const [start, participant, complete] = state.steps, current = state.current_infos[0];
  if (start.action !== 'doc_create' || participant.action !== 'doc_accept_participant' || complete.action !== 'doc_complete'
    || Number(start.seq) !== 1 || Number(participant.seq) !== 2
    || Number(current.step_seq) !== Number(complete.seq) || Number(complete.seq) !== 3
    || current.current_writer !== null || current.waitingExternalApproval !== false
    || !Number.isFinite(Number(participant.execute_date)) || Number(participant.execute_date) <= 0
    || !Number.isFinite(Number(complete.execute_date)) || Number(complete.execute_date) <= 0
    || !Array.isArray(participant.owner?.members) || participant.owner.members.length !== 1
    || !noRecipients(participant.owner.groups) || !noRecipients(participant.owner.external_creators)) fail();
  const recipient = String(participant.owner.members[0]).match(/^(.+?)\s*\((\+?[\d\s-]+)\)$/);
  if (!recipient || !/^010\d{8}$/.test(phone(recipient[2]))) fail();
  const completedMs = Number(complete.execute_date), acceptedMs = Number(participant.execute_date);
  if (!Number.isSafeInteger(completedMs) || completedMs < 946684800000 || completedMs < acceptedMs
    || completedMs > Date.parse(observedAt) || !Number.isFinite(Date.parse(observedAt))) fail();
  return { documentId: job.documentId, selectedDocumentId, templateId, status: 'completed',
    recipients: [{ name: name(recipient[1]), phone: phone(recipient[2]) }],
    providerCompletedAt: new Date(completedMs).toISOString(), observedAt };
}

export async function readCompletedRecipientEvidence(page, job) {
  const { EFORMSIGN_COMPLETED_DOCUMENTS_URL } = await import('./instructor-lesson-registration-contract.mjs');
  let captured;
  const matches=response=>{
    const url=new URL(response.url());
    return response.request().method()==='GET'&&url.origin===EFORMSIGN_STATUS_ORIGIN&&url.pathname===statusPath(job.documentId);
  };
  const observe=response=>{if(matches(response))captured=response;};
  page.on('response',observe);
  try {
  await page.goto(EFORMSIGN_COMPLETED_DOCUMENTS_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#simpleSearchKey').waitFor({state:'visible',timeout:15000});
  await page.locator('#simpleSearchKey').fill(job.documentName);
  await page.locator('#simpleSearchButton').click();
  const row = page.locator('#RWDtable tr').filter({ hasText: job.documentName });
  await row.waitFor({ state: 'visible', timeout: 15000 });
  if (await row.count() !== 1 || await row.getAttribute('id') !== job.documentId) fail();
  const href = await row.locator('a[href*="view_service.html"]').getAttribute('href');
  const url = new URL(href || '', 'https://www.eformsign.com');
  if (url.origin !== 'https://www.eformsign.com' || url.searchParams.get('document_id') !== job.documentId
    || url.searchParams.get('form_id') !== INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID) fail();
  // The panel can briefly retain another document's data. Bind the response generated by this
  // row click to the exact company/document URL; never read a stale global panel or reuse a token.
  let response=await row.getAttribute('aria-selected')==='true'?captured:null;
  if(!response) [response] = await Promise.all([
    page.waitForResponse(matches, { timeout: 15000 }),
    row.click({ position: { x: 15, y: 15 } }),
  ]);
  await response.finished();
  await page.waitForFunction(id => document.querySelector('#RWDtable tr[aria-selected="true"]')?.id === id,
    job.documentId, { timeout: 10000 });
  return parseCompletedRecipientStatus({ responseUrl: response.url(), method: response.request().method(), httpStatus: response.status(),
    body: await response.json(), selectedDocumentId: await page.locator('#RWDtable tr[aria-selected="true"]').getAttribute('id'),
    templateId: url.searchParams.get('form_id'), job });
  } finally {page.off('response',observe);}
}

export function canRecheckCompletedSignup(data, { jobId, documentId }) {
  return Boolean(jobId && /^[a-f0-9]{32}$/.test(documentId || '')
    && data?.registrationId === jobId && data?.documentId === documentId && hasSendTimestamp(data?.sentAt)
    && data?.status === 'send_review_required' && !data?.externalEffectStarted
    && String(data?.lastError || '').startsWith('완료 가입서 답변·회원 일치·생년월일 확인필요.'));
}

const nativeMemberOrigin = 'https://arcpilates.studiomate.kr';
const nativeIdentityFailure = stage => Object.assign(new Error('StudioMate 회원정보 확인필요'), {
  code: `instructor_reminder_native_${stage}`,
});

// Uses the supported existing-member editor but never changes or saves a field.
export async function readSignupMemberIdentity(page, job, { requireInstructorGrade = false, memberRead } = {}) {
  const id = memberId(job);
  const expectedPhone = phone(job.memberPhone), expectedName = name(job.memberName);
  if (!/^[1-9]\d*$/.test(id) || job.studioId !== '5330' || !/^010\d{8}$/.test(expectedPhone) || !expectedName)
    throw nativeIdentityFailure('identity_unverified');
  if (memberRead && (memberRead.status !== 'verified' || memberRead.reason !== 'exact_phone_match' ||
      !memberRead.member || !sameVerifiedMember({ memberId:id, phone:expectedPhone, name:expectedName },
        memberRead.member, memberRead.matchCount))) throw nativeIdentityFailure('identity_unverified');
  const nativeName = memberRead ? memberRead.member.name : job.memberName;
  const matchesRoute = (url, paths) => url.origin === nativeMemberOrigin && paths.test(url.pathname)
    && url.searchParams.getAll('id').length === 1 && url.searchParams.get('id') === id;
  try {
    await page.goto(`${nativeMemberOrigin}/users/detail?id=${id}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (!matchesRoute(new URL(page.url()), /^\/users\/detail\/?$/)) throw new Error();
    await page.getByRole('heading', { name: nativeName, exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    await page.getByRole('button', { name: '회원정보 수정', exact: true }).click({ timeout: 15000 });
  } catch {
    throw nativeIdentityFailure('profile_unavailable');
  }

  // The editor hydrates asynchronously; the grade can settle after identity fields.
  const readFields = async waitForInstructor => {
    const handle = await page.waitForFunction(expectInstructor => {
      const visible = [...document.querySelectorAll('input')].filter(input =>
        input.getClientRects().length && getComputedStyle(input).visibility === 'visible');
      const phones = visible.filter(input => ['휴대폰 번호', '휴대폰 번호를 입력해주세요'].includes(input.placeholder));
      const names = visible.filter(input => input.placeholder === '이름을 입력해주세요');
      const grades = visible.filter(input => input.placeholder === '선택'
        && input.closest('.member-form__header__user-grade, .member-form__fields__user-grade'));
      if (!phones.some(input => input.value) || !names.some(input => input.value)
        || (expectInstructor && grades.length < 2 && grades[0]?.value !== '강사회원')) return false;
      const describe = input => ({ value: input.value, placeholder: input.placeholder, type: input.type,
        maxLength: input.maxLength, disabled: input.disabled });
      return { phones: phones.map(describe), names: names.map(describe), grades: grades.map(input => input.value) };
    }, waitForInstructor, { timeout: waitForInstructor ? 10000 : 15000 });
    try { return await handle.jsonValue(); } finally { await handle.dispose().catch(() => {}); }
  };
  let fields;
  try {
    fields = await readFields(false);
  } catch {
    throw nativeIdentityFailure('editor_fields_unavailable');
  }
  if (requireInstructorGrade && fields.grades.length <= 1 && fields.grades[0] !== '강사회원') {
    try { fields = await readFields(true); }
    catch { throw nativeIdentityFailure('member_grade_unverified'); }
  }
  if (!matchesRoute(new URL(page.url()), /^\/users\/(?:detail|create)\/?$/)
    || fields.phones.length !== 1 || fields.names.length !== 1)
    throw nativeIdentityFailure('identity_unverified');
  const [phoneControl] = fields.phones;
  if (!['text', 'tel'].includes(phoneControl.type) || fields.names[0].type !== 'text'
    || (phoneControl.placeholder === '휴대폰 번호를 입력해주세요'
      && (phoneControl.type !== 'text' || phoneControl.maxLength !== 14 || phoneControl.disabled))
    || phone(phoneControl.value) !== expectedPhone || name(fields.names[0].value) !== name(nativeName))
    throw nativeIdentityFailure('identity_unverified');
  if (requireInstructorGrade && (fields.grades.length !== 1 || fields.grades[0] !== '강사회원'))
    throw nativeIdentityFailure('member_grade_unverified');
  return { status: 'verified', member: { memberId: id, phone: expectedPhone, name: name(nativeName),
    ...(requireInstructorGrade ? { memberGrade: fields.grades[0] } : {}) } };
}
