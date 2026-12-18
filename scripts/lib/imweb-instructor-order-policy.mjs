import { createHash } from 'node:crypto';
import { instructorLessonRegistrationId, normalizeInstructorLessonPhone } from './instructor-lesson-registration-contract.mjs';

export const IMWEB_LESSON_POLICY = Object.freeze({
  siteCode: 'S20260516852c71a014d08', unitCode: 'u2026051698c99ea234719', studioId: '5330',
  activatedAt: '2026-09-27T12:22:00.000Z', productNos: [1], expectedPrice: 70000,
  expectedPriceByYear: Object.freeze({ 2027: 80000 }),
  intervalMs: 10 * 60 * 1000, capacity: 10,
});
export function expectedInstructorOrderUnitPrice(lessonDate, policy = IMWEB_LESSON_POLICY) {
  const year = /^(\d{4})-\d{2}-\d{2}$/.exec(lessonDate || '')?.[1];
  return policy.expectedPriceByYear?.[year] ?? policy.expectedPrice;
}
export const orderFingerprint = order => createHash('sha256').update(JSON.stringify(order)).digest('hex');
export function matchesApprovedInstructorOrderSource(order, approvedFingerprint) {
  if (!order || typeof order !== 'object' || !/^[a-f0-9]{64}$/.test(approvedFingerprint || '')) return false;
  if (approvedFingerprint === orderFingerprint(order)) return true;
  const orderStates = ['OPEN', 'CLOSED'];
  const sectionStates = ['SHIPPING_READY', 'SHIPPING_COMPLETE', 'PURCHASE_CONFIRMATION'];
  if (!order || !Array.isArray(order.sections) || order.sections.length !== 1) return false;
  const orderIndex = orderStates.indexOf(order.orderStatus);
  const sectionIndex = sectionStates.indexOf(order.sections[0]?.orderSectionStatus);
  if (orderIndex < 0 || sectionIndex < 0) return false;
  // Reconstruct only earlier lifecycle states. Every other raw field remains hash-bound.
  for (let i = 0; i <= orderIndex; i++) {
    for (let j = 0; j <= sectionIndex; j++) {
      const previous = structuredClone(order);
      previous.orderStatus = orderStates[i];
      previous.sections[0].orderSectionStatus = sectionStates[j];
      if (orderFingerprint(previous) === approvedFingerprint) return true;
    }
  }
  return false;
}
// Imweb auto-confirms a completed, non-shipping exchange without changing its allocation.
// Reconstruct only the immediate pre-confirmation lifecycle fields. Every other raw field,
// including payment, refund flags, item, quantity, option and buyer, must still match.
export function matchesApprovedJointInstructorExchangeSource(order, approvedFingerprint) {
  if (!order || typeof order !== 'object' || !/^[a-f0-9]{64}$/.test(approvedFingerprint || '')) return false;
  if (orderFingerprint(order) === approvedFingerprint) return true;
  if (!['OPEN', 'CLOSED'].includes(order.orderStatus) || !Array.isArray(order.sections) || order.sections.length !== 1
    || order.sections[0]?.orderSectionStatus !== 'EXCHANGE_PURCHASE_CONFIRMATION') return false;
  for (const orderStatus of order.orderStatus === 'CLOSED' ? ['OPEN', 'CLOSED'] : ['OPEN']) {
    const prior = structuredClone(order);
    prior.orderStatus = orderStatus;
    prior.sections[0].orderSectionStatus = 'EXCHANGE_SHIPPING_COMPLETE';
    if (orderFingerprint(prior) === approvedFingerprint) return true;
  }
  return false;
}
export const orderLedgerId = orderNo => `imweb_${String(orderNo).replace(/[^0-9]/g, '')}`;
export const LEGACY_PAYMENT_METHOD_REVIEW = '홈페이지 결제수단 매핑 확인필요';
export const needsPaymentMethodReassessment = reason => reason === LEGACY_PAYMENT_METHOD_REVIEW;

export function assessInstructorOrder(order, { now = new Date(), policy = IMWEB_LESSON_POLICY } = {}) {
  return assessOrderQuantity(order, { now, policy, quantity: 1 });
}

function assessOrderQuantity(order, { now, policy, quantity }) {
  const items = (order.sections || []).flatMap(section => (section.sectionItems || []).map(item => ({ ...item, section })));
  const targets = items.filter(item => policy.productNos.includes(Number(item.productInfo?.prodNo))
    && /^\[오프라인\].*ARCHIVE METHOD.*강사레슨/.test(item.productInfo?.prodName || ''));
  if (!targets.length) return { status: 'ignored', reason: '오프라인 강사레슨 대상 상품 아님' };
  const paid = (order.payments || []).filter(p => p.paymentStatus === 'PAYMENT_COMPLETE' && p.isCancel === 'N');
  const paidAt = Math.max(0, ...paid.map(p => Date.parse(p.paymentCompleteTime) || 0));
  if (paidAt && paidAt < Date.parse(policy.activatedAt)) return { status: 'ignored', reason: '자동화 시작 전 결제' };
  const item = targets[0];
  const dateText = String(item.productInfo?.optionInfo?.['수강일'] || '');
  const match = dateText.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\([월화수목금토일]\))?$/);
  const lessonDate = match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : '';
  const memberPhone = normalizeInstructorLessonPhone(order.ordererCall);
  const memberName = String(order.ordererName || '').trim().slice(0, 40);
  const input = {
    orderNo: String(order.orderNo || ''), itemNo: String(item.orderSectionItemNo || ''),
    productNo: Number(item.productInfo?.prodNo), productName: String(item.productInfo?.prodName || ''),
    memberName, memberPhone, lessonDate, paidAmount: Number(order.totalPaymentPrice),
    paymentMethod: 'card', paymentCompleteTime: paidAt ? new Date(paidAt).toISOString() : null,
    sourcePaymentMethod: paid.length === 1 ? String(paid[0].method || '') : null,
    registrationId: /^010\d{8}$/.test(memberPhone) && lessonDate
      ? instructorLessonRegistrationId(policy.studioId, memberPhone, lessonDate) : orderLedgerId(order.orderNo),
  };
  const review = reason => ({ status: 'review_required', reason, ...input });
  if (!/^\d{15}$/.test(input.orderNo) || !input.itemNo.startsWith(`${input.orderNo}-`)) return review('주문 식별자 확인필요');
  if (items.length !== 1 || targets.length !== 1 || item.qty !== quantity || order.isGift !== 'N') return review('복수 상품·인원 또는 선물 주문은 실제 수강자 확인필요');
  if (order.currency !== 'KRW' || order.saleChannel !== 'IMWEB' || order.orderType !== 'SHOPPING') return review('주문 원천·통화 확인필요');
  if (!['OPEN', 'CLOSED'].includes(order.orderStatus)
    || !['SHIPPING_READY', 'SHIPPING_COMPLETE', 'PURCHASE_CONFIRMATION'].includes(item.section.orderSectionStatus)
    || ['totalRefundPendingPrice', 'totalRefundedPrice', 'totalRefundPendingPoint', 'totalRefundedPoint'].some(k => Number(order[k]) !== 0)
    || item.section.returnInfo?.isRefund === 'Y' || item.section.returnInfo?.isExchange === 'Y') return review('취소·환불·교환 상태 확인필요');
  if (paid.length !== 1 || (order.payments || []).length !== 1 || !paidAt) return review('결제 완료 원본 확인필요');
  if (!memberName || !/^010\d{8}$/.test(memberPhone)) return review('수강자 이름·휴대폰 확인필요');
  if (!lessonDate || !Number.isFinite(Date.parse(`${lessonDate}T00:00:00Z`))
    || new Date(`${lessonDate}T00:00:00Z`).toISOString().slice(0, 10) !== lessonDate
    || lessonDate <= new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)) return review('미래 수강일 옵션 확인필요');
  if (input.paidAmount !== expectedInstructorOrderUnitPrice(lessonDate, policy) * quantity
    || Number(paid[0].paidPrice) !== input.paidAmount
    || Number(order.totalDeliveryPrice) !== 0 || Number(order.totalPoint) !== 0) return review('할인·포인트·금액 변경 주문은 구매조건 확인필요');
  return { status: 'ready', reason: '홈페이지 결제·수강일 확인 / StudioMate 신용카드 분류', ...input };
}

export function assertSamePaidOrder(job, order, { attendeeResolution, now = new Date() } = {}) {
  if (job.externalOrder?.attendeeResolutionKey) {
    const assessment = validateInstructorOrderAttendeeResolution(order, attendeeResolution, { now });
    const attendee = attendeeResolution.attendees.find(a => a.registrationId === job.registrationId);
    const lessonDate = attendee?.lessonDate ?? attendeeResolution.lessonDate;
    const itemNo = attendee?.itemNo ?? attendeeResolution.itemNo;
    if (!attendee || job.studioId !== attendeeResolution.studioId
      || job.memberName !== attendee.memberName || normalizeInstructorLessonPhone(job.memberPhone) !== attendee.memberPhone
      || job.lessonDate !== lessonDate
      || job.externalOrder.attendeeResolutionKey !== attendeeResolution.resolutionKey
      || job.externalOrder.orderNo !== attendeeResolution.orderNo || job.externalOrder.itemNo !== itemNo
      || job.externalOrder.memberName !== attendee.memberName || job.externalOrder.memberPhone !== attendee.memberPhone
      || job.externalOrder.registrationId !== attendee.registrationId
      || job.externalOrder.lessonDate !== lessonDate
      || job.externalOrder.paidAmount !== attendee.paidAmount
      || job.externalOrder.totalPaidAmount !== attendeeResolution.totalPaidAmount) {
      throw new Error('다인 주문 수강자·개인별 결제 연결 확인필요');
    }
    if (attendeeResolution.version === 2 && lessonDate <= kstDate(now)) throw new Error('이미 시작일이 지난 회차의 자동 처리 금지');
    return { ...assessment, ...attendee, paidAmount: attendee.paidAmount,
      totalPaidAmount: attendeeResolution.totalPaidAmount, attendeeResolutionKey: attendeeResolution.resolutionKey };
  }
  const current = assessInstructorOrder(order, { now });
  for (const key of ['orderNo', 'itemNo', 'memberName', 'memberPhone', 'lessonDate', 'paidAmount']) {
    if (current.status !== 'ready' || current[key] !== job.externalOrder?.[key]) {
      throw new Error(`홈페이지 주문 재검증 중단: ${current.reason}; ${key} 확인필요`);
    }
  }
  return current;
}

export const INSTRUCTOR_ORDER_ATTENDEE_POLICY = 'imweb_instructor_attendees_v1';
export const INSTRUCTOR_ORDER_JOINT_HOLD_REASON = '다인 주문 변경·환불·취소 또는 수강자 연결 불일치: 공동 처리 보류';
const resolutionBinding = value => ({
  policy: value.policy, version: value.version, studioId: value.studioId,
  orderNo: value.orderNo, itemNo: value.itemNo, lessonDate: value.lessonDate,
  sourceFingerprint: value.sourceFingerprint, totalPaidAmount: value.totalPaidAmount,
  attendees: value.attendees,
});

export const INSTRUCTOR_ORDER_SAME_BUYER_ROUNDS_POLICY = 'imweb_instructor_same_buyer_rounds_v2';
const kstDate = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// Only an operator-confirmed buyer may be expanded into independent dated line allocations.
export function createInstructorOrderSameBuyerRounds(order, confirmedBuyer, { actor, basis, now = new Date() } = {}) {
  if (!String(actor || '').trim() || !String(basis || '').trim()) throw new Error('동일 수강자 운영자 확인 근거 필요');
  const { sections, payments } = order;
  const items = sections?.[0]?.sectionItems;
  if (sections?.length !== 1 || !Array.isArray(items) || items.length < 2 || items.length > IMWEB_LESSON_POLICY.capacity
    || !Array.isArray(payments) || payments.length !== 1 || order.isGift !== 'N'
    || Number(order.totalDiscountPrice ?? 0) !== 0 || Number(order.totalDeliveryPrice) !== 0
    || Number(order.totalPoint) !== 0) throw new Error('동일 수강자 다회차 주문 구조 확인필요');
  const buyerName = String(order.ordererName || '').replace(/\s+/g, ' ').trim();
  const buyerPhone = normalizeInstructorLessonPhone(order.ordererCall);
  if (!buyerName || buyerName.length > 40 || !/^010\d{8}$/.test(buyerPhone)
    || buyerName !== String(confirmedBuyer?.memberName || '').replace(/\s+/g, ' ').trim()
    || buyerPhone !== normalizeInstructorLessonPhone(confirmedBuyer?.memberPhone)) {
    throw new Error('운영자가 확인한 실제 수강자와 주문자 불일치');
  }

  const rows = items.map(item => {
    const price = Number(item.productInfo?.itemPrice);
    if (item.qty !== 1 || !Number.isSafeInteger(price) || price <= 0
      || ['gradeDiscount', 'itemCouponDiscount', 'itemPromotionDiscount', 'itemPointAmount'].some(key => Number(item[key] ?? 0) !== 0)
      || !String(item.orderSectionItemNo || '').match(/^\d{15}-\d+$/)) throw new Error('회차별 품목·수량·결제금액 확인필요');
    // A projection is only used to reuse all per-line eligibility checks; the exact original is hash-bound below.
    const assessment = assessInstructorOrder({ ...order, ordererName: buyerName, totalPaymentPrice: price,
      payments: [{ ...payments[0], paidPrice: price }],
      sections: [{ ...sections[0], sectionItems: [item] }] }, { now });
    if (assessment.status !== 'ready') throw new Error('회차별 주문 조건 확인필요: ' + assessment.reason);
    return { memberName: assessment.memberName, memberPhone: assessment.memberPhone,
      paidAmount: assessment.paidAmount, registrationId: assessment.registrationId,
      itemNo: assessment.itemNo, lessonDate: assessment.lessonDate };
  });
  const total = rows.reduce((sum, row) => sum + row.paidAmount, 0);
  if (total !== Number(order.totalPaymentPrice) || total !== Number(payments[0].paidPrice)
    || new Set(rows.map(r => r.lessonDate)).size !== rows.length || new Set(rows.map(r => r.itemNo)).size !== rows.length) {
    throw new Error('다회차 중복 또는 원결제·품목 금액 불일치');
  }
  const anchor = rows[0];
  const result = { version: 2, policy: INSTRUCTOR_ORDER_SAME_BUYER_ROUNDS_POLICY, status: 'approved',
    studioId: IMWEB_LESSON_POLICY.studioId, orderNo: String(order.orderNo),
    itemNo: anchor.itemNo, lessonDate: anchor.lessonDate, sourceFingerprint: orderFingerprint(order),
    totalPaidAmount: total, attendees: rows.sort((a, b) => a.registrationId.localeCompare(b.registrationId)),
    approval: { actor: String(actor).trim(), basis: String(basis).trim(), approvedAt: now.toISOString() } };
  result.resolutionKey = orderFingerprint(resolutionBinding(result));
  return result;
}

export function hasIntactInstructorOrderAttendeeResolution(resolution) {
  return ((resolution?.policy === INSTRUCTOR_ORDER_ATTENDEE_POLICY && resolution.version === 1)
    || (resolution?.policy === INSTRUCTOR_ORDER_SAME_BUYER_ROUNDS_POLICY && resolution.version === 2))
    && resolution.studioId === IMWEB_LESSON_POLICY.studioId
    && /^[a-f0-9]{64}$/.test(resolution.sourceFingerprint || '')
    && resolution.resolutionKey === orderFingerprint(resolutionBinding(resolution));
}

export function createInstructorOrderAttendeeResolution(order, attendees, { actor, basis, now = new Date() } = {}) {
  if (!String(actor || '').trim() || !String(basis || '').trim()) throw new Error('실제 수강자 확인자·승인 근거 필요');
  if (!Array.isArray(attendees) || attendees.length < 2 || attendees.length > IMWEB_LESSON_POLICY.capacity) {
    throw new Error('다인 주문 수강자 수 확인필요');
  }
  const assessment = assessOrderQuantity(order, { now, policy: IMWEB_LESSON_POLICY, quantity: attendees.length });
  if (assessment.status !== 'ready') throw new Error(`다인 주문 원본 확인필요: ${assessment.reason}`);
  const unitPrice = assessment.paidAmount / attendees.length;
  const normalized = attendees.map(a => {
    const memberName = String(a.memberName || '').replace(/\s+/g, ' ').trim();
    const memberPhone = normalizeInstructorLessonPhone(a.memberPhone);
    if (!memberName || memberName.length > 40 || !/^010\d{8}$/.test(memberPhone)) throw new Error('실제 수강자 신원 확인필요');
    if (a.paidAmount != null && a.paidAmount !== unitPrice) throw new Error('개인별 금액 확인필요');
    return { memberName, memberPhone, paidAmount: unitPrice,
      registrationId: instructorLessonRegistrationId(IMWEB_LESSON_POLICY.studioId, memberPhone, assessment.lessonDate) };
  }).sort((a, b) => a.registrationId.localeCompare(b.registrationId));
  if (new Set(normalized.map(a => a.memberPhone)).size !== normalized.length
    || !normalized.some(a => a.memberPhone === assessment.memberPhone && a.memberName === assessment.memberName)) {
    throw new Error('중복 수강자 또는 구매자 연결 확인필요');
  }
  const result = {
    version: 1, policy: INSTRUCTOR_ORDER_ATTENDEE_POLICY, status: 'approved', studioId: IMWEB_LESSON_POLICY.studioId,
    orderNo: assessment.orderNo, itemNo: assessment.itemNo, lessonDate: assessment.lessonDate,
    sourceFingerprint: orderFingerprint(order), totalPaidAmount: assessment.paidAmount,
    attendees: normalized, approval: { actor: String(actor).trim(), basis: String(basis).trim(), approvedAt: now.toISOString() },
  };
  result.resolutionKey = orderFingerprint(resolutionBinding(result));
  return result;
}

export function validateInstructorOrderAttendeeResolution(order, resolution, { now = new Date() } = {}) {
  if (resolution?.version === 2) {
    const approvedAt = Date.parse(resolution.approval?.approvedAt || '');
    if (resolution.status !== 'approved' || !hasIntactInstructorOrderAttendeeResolution(resolution)
      || !matchesApprovedInstructorOrderSource(order, resolution.sourceFingerprint)
      || !Number.isFinite(approvedAt) || approvedAt > now.getTime() + 60000) throw new Error('동일 수강자 다회차 승인·원본 변경 확인필요');
    const expected = createInstructorOrderSameBuyerRounds(order, resolution.attendees?.[0],
      { ...resolution.approval, now: new Date(approvedAt) });
    expected.sourceFingerprint = resolution.sourceFingerprint;
    if (orderFingerprint(resolutionBinding(expected)) !== resolution.resolutionKey) throw new Error('회차별 결제 배분 확인필요');
    return { status: 'ready', reason: '동일 수강자 회차별 승인', orderNo: expected.orderNo,
      paymentMethod: 'card', productNo: IMWEB_LESSON_POLICY.productNos[0], paidAmount: expected.totalPaidAmount,
      paymentCompleteTime: new Date(Date.parse(order.payments[0].paymentCompleteTime)).toISOString() };
  }
  if (!resolution || resolution.status !== 'approved' || resolution.policy !== INSTRUCTOR_ORDER_ATTENDEE_POLICY
    || resolution.version !== 1 || resolution.studioId !== IMWEB_LESSON_POLICY.studioId
    || resolution.resolutionKey !== orderFingerprint(resolutionBinding(resolution))
    || !matchesApprovedInstructorOrderSource(order, resolution.sourceFingerprint)
    || !Number.isFinite(Date.parse(resolution.approval?.approvedAt || ''))
    || Date.parse(resolution.approval.approvedAt) > now.getTime() + 60000) throw new Error('다인 주문 승인·원본 변경 확인필요');
  const expected = createInstructorOrderAttendeeResolution(order, resolution.attendees,
    { ...resolution.approval, now });
  expected.sourceFingerprint = resolution.sourceFingerprint;
  expected.resolutionKey = orderFingerprint(resolutionBinding(expected));
  if (expected.resolutionKey !== resolution.resolutionKey) throw new Error('다인 주문 금액·수강자 배분 확인필요');
  return assessOrderQuantity(order, { now, policy: IMWEB_LESSON_POLICY, quantity: resolution.attendees.length });
}

function hasVerifiedTicketFollowupAttention(registration) {
  const steps = registration.steps || {};
  return registration.status === 'action_required'
    && steps.member?.status === 'verified' && steps.ticket?.status === 'verified'
    && ['eformsign', 'memo', 'confirmation'].some(name => ['failed', 'review_required'].includes(steps[name]?.status));
}

export function assertInstructorOrderAttendeeFamily(resolution, registrations) {
  if (!resolution || resolution.status !== 'approved' || !Array.isArray(resolution.attendees)
    || resolution.attendees.length !== registrations.length) throw new Error('다인 주문 공동 원장 확인필요');
  let progressBlocked = false;
  for (const attendee of resolution.attendees) {
    const lessonDate = attendee.lessonDate ?? resolution.lessonDate, itemNo = attendee.itemNo ?? resolution.itemNo;
    const r = registrations.find(r => r?.registrationId === attendee.registrationId);
    if (!r || r.studioId !== resolution.studioId || r.memberName !== attendee.memberName
      || normalizeInstructorLessonPhone(r.memberPhone) !== attendee.memberPhone || r.lessonDate !== lessonDate
      || r.source?.type !== 'imweb_paid_order' || r.source?.sourceId !== resolution.orderNo
      || r.externalOrder?.orderNo !== resolution.orderNo || r.externalOrder?.itemNo !== itemNo
      || r.externalOrder?.attendeeResolutionKey !== resolution.resolutionKey
      || r.externalOrder?.memberName !== attendee.memberName || r.externalOrder?.memberPhone !== attendee.memberPhone
      || r.externalOrder?.registrationId !== attendee.registrationId || r.externalOrder?.lessonDate !== lessonDate
      || r.externalOrder?.totalPaidAmount !== resolution.totalPaidAmount
      || r.externalOrder?.paidAmount !== attendee.paidAmount || r.ticketPrice !== attendee.paidAmount
      || r.operatorChecks?.paymentConfirmed !== true || r.operatorChecks?.seatConfirmed !== true
      || r.externalOrderReviewRequired || r.cancellation
      || ['cancelled', 'canceled', 'rejected'].includes(r.status)
      || !['queued', 'pending', 'processing', 'action_required', 'review_required', 'failed',
        'confirmation_pending', 'waiting_signature', 'memo_pending', 'completed'].includes(r.status)) {
      throw new Error('다인 주문 수강자 중 취소·변경·미확인 건이 있어 공동 처리 중단');
    }
    if (['review_required', 'failed'].includes(r.status)
      || (r.status === 'action_required' && !hasVerifiedTicketFollowupAttention(r))) {
      progressBlocked = true;
    }
  }
  if (progressBlocked) throw Object.assign(new Error('다인 주문 수강자 중 취소·변경·미확인 건이 있어 공동 처리 중단'), {
    code: 'INSTRUCTOR_ORDER_FAMILY_PROGRESS_BLOCKED',
  });
  return true;
}
