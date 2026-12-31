import { sameMemberDisplayName } from "./member-display-name.mjs";
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  INSTRUCTOR_LESSON_TICKET_NAME as ticketName, INSTRUCTOR_MEMBER_EFORMSIGN_TEMPLATE_ID as formTemplate,
  instructorLessonRegistrationId, isInstructorMemberGrade, normalizeInstructorLessonPhone,
} from './instructor-lesson-registration-contract.mjs';
import { IMWEB_LESSON_POLICY as policy, expectedInstructorOrderUnitPrice, orderFingerprint, orderLedgerId,
  INSTRUCTOR_ORDER_JOINT_HOLD_REASON, hasIntactInstructorOrderAttendeeResolution } from './imweb-instructor-order-policy.mjs';

export const ROUND_CORRECTION_POLICY = 'imweb_instructor_round_correction_v1';
export const ROUND_EXCHANGE_PROOF_MAX_AGE_MS = 120_000;
export const VERIFIED_MANUAL_ROUND_BASIS = 'manual_native_date_with_original_paid_order_v1';
const returningOriginal = r => r?.mode === 'returning_member' && r.status === 'completed'
  && !r.externalOrderReviewRequired && !r.lastError && r.operatorChecks?.paymentConfirmed === true;
const kstDate = value => {
  if (day(value)) return value;
  const at = instant(value);
  return Number.isFinite(at) ? new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(at) : '';
};
const holdReason = '\ud648\ud398\uc774\uc9c0 \uc8fc\ubb38 \uc218\uac15\uc790\u00b7\ub0a0\uc9dc \ubcc0\uacbd: \uae30\uc874 \ubc1c\uae09 \ubc0f \uc0c8 \uc77c\uc815 \uc6b4\uc601\uc790 \ud655\uc778';
const nativeProofSource = 'current native browser-bound read-only source';
const offlineProduct = /^\[\uc624\ud504\ub77c\uc778\].*ARCHIVE METHOD.*\uac15\uc0ac\ub808\uc2a8/;
const dateOption = '수강일';
const id = /^[1-9]\d{0,15}$/;
const orderNoPattern = /^\d{15}$/;
const registrationIdPattern = /^ilr_[a-f0-9]{24}$/;
const hex = /^[a-f0-9]{64}$/;
const codePattern = /^[a-zA-Z0-9_-]{1,128}$/;
const documentId = /^[a-f0-9]{32}$/;
const clock = value => value instanceof Date ? value.getTime() : NaN;
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const one = rows => Array.isArray(rows) && rows.length === 1;
const pair = rows => Array.isArray(rows) && rows.length === 2;
const amount = (value, expected) => value === expected || value === String(expected);
const phone = value => matches(/^[+\d ().-]+$/, value) ? normalizeInstructorLessonPhone(value) : '';
const name = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const noFlags = (value, keys) => keys.every(key => !value?.[key]);
const noCancellation = value => noFlags(value, ['cancellation', 'cancellationJobId', 'refund', 'refunded', 'cancelled', 'canceled']);
const noAllocation = value => noFlags(value, ['attendeeResolution', 'attendeeResolutionKey', 'operatorOrderAllocation', 'orderAllocation']);
const idle = value => noFlags(value, ['claimToken', 'externalEffectStarted', 'effectStartedAt']);
const sha = value => createHash('sha256').update(value).digest('hex');

export class RoundExchangeError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function requireEvidence(ok, code) {
  if (!ok) throw new RoundExchangeError(code);
}

function instant(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value?.toMillis === 'function') return value.toMillis();
  return matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/, value)
    ? Date.parse(value) : NaN;
}

function isoInstant(value) {
  const ms = instant(value);
  return typeof value === 'string' && Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

function day(value) {
  if (!matches(/^2027-\d{2}-\d{2}$/, value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(clock(date)) && date.toISOString().slice(0, 10) === value;
}

function validateScope(scope, now) {
  const solo = matches(registrationIdPattern, scope?.registrationId) && scope.registrationIds === undefined;
  const joint = scope?.registrationId === undefined && pair(scope?.registrationIds)
    && scope.registrationIds.every(value => matches(registrationIdPattern, value))
    && scope.registrationIds[0] !== scope.registrationIds[1];
  requireEvidence(matches(orderNoPattern, scope?.orderNo) && (solo || joint)
    && day(scope.fromLessonDate) && day(scope.toLessonDate) && scope.fromLessonDate !== scope.toLessonDate
    && (scope.manualApprovalId === undefined || (solo && matches(/^Sentinel_[a-f0-9]{32}$/, scope.manualApprovalId))),
  'EXACT_SCOPE_REQUIRED');
  if (now !== undefined) {
    requireEvidence(Number.isFinite(clock(now)), 'INVALID_CLOCK');
    const kstToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now);
    requireEvidence(scope.toLessonDate > kstToday, 'DESTINATION_NOT_FUTURE_KST');
  }
}

export function parseRoundExchangeArgs(argv) {
  const keys = new Map([
    ['order-no', 'orderNo'], ['registration-id', 'registrationId'], ['registration-ids', 'registrationIds'],
    ['from-date', 'fromLessonDate'],
    ['to-date', 'toLessonDate'], ['proof', 'proofPath'], ['digest', 'digest'], ['manual-approval-id', 'manualApprovalId'],
  ]);
  const parsed = { apply: false };
  for (const arg of argv) {
    if (arg === '--apply' && !parsed.apply) { parsed.apply = true; continue; }
    const match = /^--([a-z-]+)=(.+)$/.exec(arg);
    const key = keys.get(match?.[1]);
    requireEvidence(key && !Object.hasOwn(parsed, key), 'INVALID_OR_DUPLICATE_FLAG');
    parsed[key] = key === 'registrationIds' ? match[2].split(',').sort() : match[2];
  }
  validateScope(parsed);
  requireEvidence(path.isAbsolute(parsed.proofPath ?? ''), 'ABSOLUTE_PROOF_PATH_REQUIRED');
  requireEvidence(parsed.apply ? matches(hex, parsed.digest) : !Object.hasOwn(parsed, 'digest'), 'APPLY_REQUIRES_EXACT_DRY_RUN_DIGEST');
  return parsed;
}

const samePath = (a, b) => a.dev === b.dev && a.ino === b.ino;
const sameFile = (a, b) => samePath(a, b) && a.size === b.size && a.mode === b.mode
  && a.nlink === b.nlink && a.uid === b.uid && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
const proofFile = stat => stat.isFile() && stat.nlink === 1 && (stat.mode & 0o7777) === 0o600
  && stat.uid === process.getuid() && stat.size > 0 && stat.size <= 4 * 1024 * 1024;
const fresh = (ms, now) => Number.isFinite(ms) && ms <= now && now - ms <= ROUND_EXCHANGE_PROOF_MAX_AGE_MS;

// The caller resolves only the verified top-level ArchiveIN alias before this check.
export async function readRoundExchangeProofFile(file, root, now = new Date()) {
  let handle;
  try {
    const operations = path.join(root, 'operations');
    requireEvidence(path.isAbsolute(file) && path.resolve(file) === file && file.startsWith(operations + path.sep),
      'PROOF_OUTSIDE_CANONICAL_OPERATIONS');
    const parents = [];
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
      const stat = await lstat(dir);
      requireEvidence(stat.isDirectory() && stat.uid === process.getuid() && (stat.mode & 0o022) === 0, 'UNSAFE_PROOF_DIRECTORY');
      parents.push([dir, stat]);
      if (dir === root) break;
    }
    requireEvidence(await realpath(file) === file, 'UNSAFE_PROOF_PATH');
    const before = await lstat(file);
    requireEvidence(proofFile(before) && fresh(before.mtimeMs, clock(now)), 'UNSAFE_OR_STALE_PROOF_FILE');
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const opened = await handle.stat();
    requireEvidence(proofFile(opened) && sameFile(before, opened), 'PROOF_FILE_CHANGED');
    const bytes = Buffer.alloc(opened.size);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    requireEvidence(bytesRead === bytes.length && sameFile(opened, await handle.stat())
      && sameFile(opened, await lstat(file)), 'PROOF_FILE_CHANGED');
    for (const [dir, previous] of parents) {
      const stat = await lstat(dir);
      requireEvidence(stat.isDirectory() && samePath(previous, stat) && previous.mode === stat.mode
        && previous.uid === stat.uid, 'PROOF_DIRECTORY_CHANGED');
    }
    const proof = JSON.parse(bytes.toString('utf8'));
    requireEvidence(isoInstant(proof?.checkedAt) <= opened.mtimeMs + 1, 'PROOF_FILE_TIME_MISMATCH');
    return { proof, proofDigest: sha(bytes) };
  } catch (error) {
    if (error instanceof RoundExchangeError) throw error;
    throw new RoundExchangeError('PROOF_FILE_UNAVAILABLE_OR_INVALID');
  } finally {
    await handle?.close();
  }
}

function sectionKeys(order, orderNo) {
  const section = order?.sections?.[0], item = section?.sectionItems?.[0];
  requireEvidence(record(order) && String(order.orderNo) === orderNo
    && one(order.sections) && record(section) && one(section.sectionItems) && record(item)
    && matches(codePattern, section.orderSectionCode) && matches(codePattern, item.orderItemCode)
    && matches(/^\d{15}-\d+$/, item.orderSectionItemNo) && item.orderSectionItemNo.startsWith(orderNo + '-'),
  'ORDER_SECTION_OR_ITEM_IDENTITY');
  return { section, item };
}

export async function readRoundExchangeImwebEvidence(orderNo, { readOrder, read }) {
  requireEvidence(matches(orderNoPattern, orderNo), 'EXACT_SCOPE_REQUIRED');
  try {
    const order = await readOrder(orderNo);
    const { section, item } = sectionKeys(order, orderNo);
    const code = section.orderSectionCode;
    const sectionRead = (await read(['order', 'sections', 'get', orderNo, code]))?.data;
    const itemRead = (await read(['order', 'items', 'get', orderNo, code, item.orderSectionItemNo]))?.data;
    return { order, sectionRead, itemRead };
  } catch (error) {
    if (error instanceof RoundExchangeError) throw error;
    throw new RoundExchangeError('EXACT_IMWEB_READ_FAILED');
  }
}

const nonRefund = value => value === undefined || value === null || value === 'N';
const exchangeComplete = 'EXCHANGE_SHIPPING_COMPLETE';
const completeExchange = section => section?.orderSectionStatus === exchangeComplete
  && section.deliveryType === 'NO_DELIVERY' && section.exchangeInfo?.deliveryStatus === null
  && section.exchangeInfo.isRetrieved === 'Y';
const itemExchangeConsistent = item => (item.deliveryType === undefined || item.deliveryType === 'NO_DELIVERY')
  && [item.orderSectionStatus, item.orderSectionItemStatus].every(status => status === undefined || status === exchangeComplete);
const optionBinding = item => ({
  productNo: item?.productInfo?.prodNo,
  productName: item?.productInfo?.prodName,
  dateOption: item?.productInfo?.optionInfo?.[dateOption],
});

function orderBinding(evidence, scope, now) {
  const quantity = scope.registrationIds ? 2 : 1;
  const manual = Boolean(scope.manualApprovalId);
  const orderLessonDate = manual ? scope.fromLessonDate : scope.toLessonDate;
  const isUnexchanged = row => !row.exchangeInfo && nonRefund(row.returnInfo?.isExchange) && nonRefund(row.isExchange)
    && (row.exchangeCount === undefined || amount(row.exchangeCount, 0));
  const completeOrdinary = row => row?.orderSectionStatus === 'PURCHASE_CONFIRMATION'
    && row.deliveryType === 'NO_DELIVERY' && amount(row.exchangeCount, 0);
  const itemStatusMatches = row => manual ? (row.deliveryType === undefined || row.deliveryType === 'NO_DELIVERY')
    && [row.orderSectionStatus, row.orderSectionItemStatus].every(s => s === undefined || s === 'PURCHASE_CONFIRMATION')
    : itemExchangeConsistent(row);
  const { order, sectionRead, itemRead } = evidence || {};
  const { section, item } = sectionKeys(order, scope.orderNo);
  const expected = optionBinding(item);
  const sameItem = (other, exactItemEndpoint = false) => {
    const read = optionBinding(other);
    // The exact item endpoint omits prodNo; both the order and section must independently agree on it.
    const sameProduct = read.productNo === expected.productNo || (exactItemEndpoint && read.productNo === undefined);
    return other?.orderSectionItemNo === item.orderSectionItemNo && other.orderItemCode === item.orderItemCode
      && (other.orderSectionCode == null || other.orderSectionCode === section.orderSectionCode)
      && other.qty === item.qty && itemStatusMatches(other) && sameProduct
      && read.productName === expected.productName && read.dateOption === expected.dateOption;
  };
  requireEvidence(record(sectionRead) && sectionRead.orderSectionCode === section.orderSectionCode
    && (sectionRead.orderNo == null || String(sectionRead.orderNo) === scope.orderNo)
    && one(sectionRead.sectionItems) && sameItem(sectionRead.sectionItems[0])
    && record(itemRead) && sameItem(itemRead, true) && itemStatusMatches(item)
    && (itemRead.orderNo == null || String(itemRead.orderNo) === scope.orderNo),
  'SECONDARY_IMWEB_READ_MISMATCH');
  requireEvidence((manual
    ? order.orderStatus === 'CLOSED' && completeOrdinary(section) && completeOrdinary(sectionRead)
      && [order, section, sectionRead, item, itemRead].every(isUnexchanged)
    : completeExchange(section) && completeExchange(sectionRead))
    && ['OPEN', 'CLOSED'].includes(order.orderStatus) && order.saleChannel === 'IMWEB'
    && order.orderType === 'SHOPPING' && order.currency === 'KRW' && order.isGift === 'N'
    && [order, section, sectionRead, item, itemRead].every(row =>
      nonRefund(row.returnInfo?.isRefund) && nonRefund(row.isCancel) && nonRefund(row.isRefund))
    && ['totalDeliveryPrice', 'totalPoint', 'totalRefundPendingPrice', 'totalRefundedPrice',
      'totalRefundPendingPoint', 'totalRefundedPoint'].every(key => amount(order[key], 0)),
  manual ? 'ORIGINAL_PAID_ORDER_NOT_UNCHANGED' : 'ORDER_NOT_CLEAN_COMPLETED_OFFLINE_EXCHANGE');
  const { productNo, productName, dateOption: option } = optionBinding(item);
  const optionMatch = /^2027년\s*(\d{1,2})월\s*(\d{1,2})일(?:\(([월화수목금토일])\))?$/.exec(option);
  const toDate = optionMatch && `2027-${optionMatch[1].padStart(2, '0')}-${optionMatch[2].padStart(2, '0')}`;
  const expectedWeekday = '일월화수목금토'[new Date(orderLessonDate + 'T00:00:00Z').getUTCDay()];
  requireEvidence(item.qty === quantity && policy.productNos.some(no => amount(productNo, no))
    && matches(offlineProduct, productName) && toDate === orderLessonDate
    && (!optionMatch[3] || optionMatch[3] === expectedWeekday), 'OFFLINE_PRODUCT_OR_DESTINATION_MISMATCH');
  const payment = order.payments?.[0], paidAt = instant(payment?.paymentCompleteTime);
  const price = expectedInstructorOrderUnitPrice(scope.toLessonDate, policy);
  requireEvidence(price === 80_000 && expectedInstructorOrderUnitPrice(scope.fromLessonDate, policy) === price
    && one(order.payments) && payment?.paymentStatus === 'PAYMENT_COMPLETE' && payment.isCancel === 'N'
    && ['CARD', 'KAKAOPAY_DIRECT'].includes(payment.method)
    && amount(payment.paidPrice, price * quantity) && amount(order.totalPaymentPrice, price * quantity)
    && paidAt >= Date.parse(policy.activatedAt) && paidAt <= clock(now), 'ORDER_PAYMENT_MISMATCH');
  const memberPhone = phone(order.ordererCall), memberName = name(order.ordererName);
  requireEvidence(/^010\d{8}$/.test(memberPhone) && memberName && memberName.length <= 40
    && (scope.registrationIds || [scope.registrationId]).includes(
      instructorLessonRegistrationId(policy.studioId, memberPhone, scope.fromLessonDate)),
  'ORDER_MEMBER_OR_ORIGIN_MISMATCH');
  return { memberPhone, memberName, price, paidAt, method: payment.method, productNo: Number(productNo),
    productName, quantity, itemNo: item.orderSectionItemNo, sourceFingerprint: orderFingerprint(order) };
}

function canonical(value) {
  return JSON.stringify(value, (_key, item) => record(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item);
}

function validateNativeProof(proof, scope, binding, memberId, ticketId, now) {
  const checked = isoInstant(proof?.checkedAt);
  const people = (Array.isArray(proof?.members) ? proof.members : []).filter(p => p?.registrationId === scope.registrationId);
  const person = people[0];
  const started = isoInstant(person?.checkedAt);
  requireEvidence(proof?.source === nativeProofSource && proof.members?.length === binding.quantity && one(people)
    && fresh(checked, clock(now)) && fresh(started, clock(now)) && started <= checked, 'NATIVE_PROOF_STALE_OR_WRONG_SCOPE');
  const identity = person.member, member = identity?.member;
  requireEvidence(identity?.status === 'verified' && identity.reason === 'exact_phone_match' && identity.matchCount === 1
    && member?.memberId === memberId && phone(member.phone) === binding.memberPhone && sameMemberDisplayName(name(member.name), binding.memberName)
    && member.inactive === false && isInstructorMemberGrade(member.memberGrade), 'NATIVE_MEMBER_NOT_VERIFIED');
  const read = person.ticketRead, tickets = read?.tickets;
  requireEvidence(read?.status === 'verified' && read.reason === 'complete_native_ticket_list' && Array.isArray(tickets)
    && tickets.every(ticket => ticket?.source === 'studiomate_native_ticket' && ticket.complete === true
      && ticket.verified === true && ticket.memberId === memberId && matches(id, ticket.userTicketId))
    && new Set(tickets.map(ticket => ticket.userTicketId)).size === tickets.length, 'NATIVE_TICKET_LIST_INCOMPLETE');
  const relevant = tickets.filter(ticket => ticket.title === ticketName
    && (ticket.availabilityStartAt === scope.toLessonDate || ticket.expireAt === scope.toLessonDate));
  const ticket = relevant[0];
  requireEvidence(one(relevant) && ticket.userTicketId === ticketId && ticket.studioId === policy.studioId
    && ticket.availabilityStartAt === scope.toLessonDate && ticket.expireAt === scope.toLessonDate
    && ticket.status === 'active' && ticket.active === true && ticket.usable === true
    && ticket.cancelled === false && ticket.refunded === false && ticket.isShared === false,
  'NATIVE_TICKET_NOT_UNIQUE_ACTIVE_ON_DESTINATION');
  if (binding.quantity === 2 || scope.manualApprovalId) requireEvidence(!tickets.some(other => other.title === ticketName
    && other.availabilityStartAt <= scope.fromLessonDate && other.expireAt >= scope.fromLessonDate
    && other.cancelled !== true && other.refunded !== true && other.status !== 'cancelled' && other.status !== 'refunded'),
  'NATIVE_ORIGIN_TICKET_STILL_PRESENT');
  const payment = ticket.payment, transaction = payment?.transactions?.[0];
  requireEvidence(payment?.verified === true && payment.complete === true && payment.status === 'paid'
    && payment.paidAmount === binding.price && payment.totalAmount === binding.price
    && payment.outstandingAmount === 0 && payment.refundedAmount === 0
    && one(payment.transactions) && transaction.method === 'card' && transaction.status === 'paid'
    && transaction.amount === binding.price && Number.isFinite(instant(transaction.paidAt))
    && instant(transaction.paidAt) <= checked, 'NATIVE_TICKET_PAYMENT_MISMATCH');
}

export function roundExchangeRefs(db, scope, memberPhone) {
  const toId = instructorLessonRegistrationId(policy.studioId, memberPhone, scope.toLessonDate);
  const refs = registrationId => ({
    registration: db.doc('instructorLessonRegistrations/' + registrationId),
    job: db.doc('studiomateInstructorLessonJobs/' + registrationId),
    form: db.doc('eformsignInstructorMemberJobs/' + registrationId),
    formClaims: db.collection('eformsignInstructorMemberJobs').where('registrationId', '==', registrationId).limit(2),
  });
  return { source: refs(scope.registrationId), destination: refs(toId), ledger: db.doc('imwebInstructorLessonOrders/' + orderLedgerId(scope.orderNo)) };
}

function boundOriginalAttendee({ scope, binding, registration: r, job, form, destinationExists, resolutionKey }) {
  requireEvidence(destinationExists === false, 'DESTINATION_RECORD_EXISTS_OR_UNVERIFIED');
  const grouped = binding.quantity === 2;
  if (grouped) requireEvidence(matches(hex, resolutionKey), 'JOINT_PROOF_OR_BINDING_INCOMPLETE');
  const hold = grouped ? INSTRUCTOR_ORDER_JOINT_HOLD_REASON : holdReason;
  const { memberName, memberPhone, itemNo, price, paidAt, method } = binding;
  const sameMember = row => name(row?.memberName) === memberName && phone(row?.memberPhone) === memberPhone;
  const original = row => row?.registrationId === scope.registrationId && row.lessonDate === scope.fromLessonDate && sameMember(row);
  const allocation = row => grouped ? row?.attendeeResolutionKey === resolutionKey
    && row.totalPaidAmount === price * 2 && row.quantity === 2 && !row.attendeeResolution : noAllocation(row);
  const originalOrder = row => original(row) && allocation(row) && row.orderNo === scope.orderNo && row.itemNo === itemNo
    && row.productNo === binding.productNo && row.productName === binding.productName && row.paidAmount === price
    && row.paymentMethod === 'card' && row.sourcePaymentMethod === method && instant(row.paymentCompleteTime) === paidAt;
  const memberId = r?.evidence?.studiomateMemberId, ticketId = r?.evidence?.ticketId;
  const manual = Boolean(scope.manualApprovalId);
  const returning = (grouped || manual) && r?.mode === 'returning_member';
  const originalStatus = manual ? returningOriginal(r) : r?.status === 'action_required'
    && (r.mode === 'new_member' || returning) && r.externalOrderReviewRequired === true && r.lastError === hold
    && r.operatorChecks?.paymentConfirmed === false;
  requireEvidence(original(r) && r.studioId === policy.studioId && originalStatus
    && r.operatorChecks?.seatConfirmed === true
    && noCancellation(r) && (grouped ? r.orderAllocation?.resolutionKey === resolutionKey : noAllocation(r)) && idle(r) && !r.intakeOnly && !r.newMemberSimulation && !r.evidence?.newMemberSimulation
    && (!r.courseKind || r.courseKind === 'standard') && r.source?.type === 'imweb_paid_order'
    && r.source.sourceId === scope.orderNo && r.source.itemNo === itemNo && r.source.siteCode === policy.siteCode
    && originalOrder(r.externalOrder) && r.ticketPrice === price && r.paymentMethod === 'card' && r.ticketName === ticketName
    && r.evidence.ticketPaymentAmount === price && matches(id, memberId) && matches(id, ticketId)
    && ['member', 'ticket', 'confirmation'].every(step => r.steps?.[step]?.status === 'verified')
    && r.steps?.eformsign?.status === (returning ? 'not_required' : 'verified')
    && matches(codePattern, r.evidence.confirmationCandidateId) && matches(codePattern, r.evidence.confirmationSolapiMessageId),
  'ORIGINAL_HELD_REGISTRATION_MISMATCH');
  const receipt = job?.ticketIssueReceipt;
  requireEvidence(original(job) && job.jobId === scope.registrationId && job.studioId === policy.studioId
    && job.mode === r.mode && job.status === 'done' && job.currentStep === 'complete'
    && noCancellation(job) && noAllocation(job) && idle(job) && !job.externalOrderReviewRequired
    && originalOrder(job.externalOrder) && job.studiomateMemberId === memberId && job.ticketId === ticketId
    && job.ticketPrice === price && job.paymentMethod === 'card' && job.ticketName === ticketName
    && receipt?.version === 1 && receipt.ticketId === ticketId && receipt.memberId === memberId
    && receipt.lessonDate === scope.fromLessonDate && receipt.orderNo === scope.orderNo && receipt.paidAmount === price
    && ((receipt.status === 'accepted_pending_readback' && Number.isFinite(instant(receipt.receivedAt)))
      || (receipt.status === 'verified_by_operator_readback' && Number.isFinite(instant(receipt.checkedAt)))),
  'ORIGINAL_JOB_OR_ISSUE_RECEIPT_MISMATCH');
  const completion = form?.completionProof;
  requireEvidence(returning ? form === undefined && !r.evidence.eformsignDocumentId && !r.evidence.eformsignJobId
    : original(form) && form.jobId === scope.registrationId && form.studioId === policy.studioId
    && form.status === 'done' && idle(form) && noCancellation(form) && form.ticketName === ticketName && form.ticketPrice === price
    && form.studiomateMemberId === memberId && matches(documentId, form.documentId)
    && form.documentId === r.evidence.eformsignDocumentId && Number.isFinite(instant(form.completedAt))
    && (form.templateId == null || form.templateId === formTemplate)
    && (r.evidence.eformsignJobId == null || r.evidence.eformsignJobId === form.jobId)
    && (completion === undefined || (completion?.status === 'completed' && completion.documentId === form.documentId
      && completion.templateId === formTemplate && one(completion.recipients)
      && phone(completion.recipients[0].phone) === memberPhone && name(completion.recipients[0].name) === memberName)),
  'ORIGINAL_COMPLETED_FORM_MISMATCH');
  return { memberId, ticketId };
}

export function planInstructorRoundExchange({ scope, imweb, native, state, now = new Date() }) {
  validateScope(scope, now);
  requireEvidence(!scope.registrationIds, 'EXACT_SCOPE_REQUIRED');
  const binding = orderBinding(imweb, scope, now);
  const { registration: r, job, form, ledger, destinationExists, mirror } = state || {};
  const manual = Boolean(scope.manualApprovalId);
  const { memberId, ticketId } = boundOriginalAttendee({ scope, binding, registration: r, job, form, destinationExists });
  const { itemNo, price, sourceFingerprint } = binding;
  requireEvidence(ledger?.orderNo === scope.orderNo && ledger.registrationId === scope.registrationId && ledger.itemNo === itemNo
    && ledger.paymentAmount === price
    && (manual ? ledger.status === 'queued' && !Object.hasOwn(ledger, 'jointRoundCorrection')
      : ledger.status === 'review_required' && ledger.reason === holdReason)
    && noCancellation(ledger) && noAllocation(ledger) && ledger.fingerprint === sourceFingerprint
    && (ledger.lastObservedFingerprint == null || ledger.lastObservedFingerprint === sourceFingerprint),
  'ORDER_LEDGER_HOLD_OR_FINGERPRINT_MISMATCH');
  validateNativeProof(native?.proof, scope, binding, memberId, ticketId, now);
  requireEvidence(matches(hex, native.proofDigest), 'NATIVE_PROOF_HASH_REQUIRED');

  if (manual) requireEvidence(mirror?.ok === true, 'MANUAL_DESTINATION_NOT_CONFIRMED_IN_CURRENT_MIRROR');
  const marker = { policy: ROUND_CORRECTION_POLICY, status: 'verified', studioId: policy.studioId,
    ...(manual ? { basis: VERIFIED_MANUAL_ROUND_BASIS, approvalDigest: sha(scope.manualApprovalId) } : {}),
    registrationId: scope.registrationId, orderNo: scope.orderNo, itemNo,
    fromLessonDate: scope.fromLessonDate, toLessonDate: scope.toLessonDate, sourceFingerprint, memberId, ticketId };
  const alreadyApplied = Object.hasOwn(r, 'roundCorrection') || Object.hasOwn(ledger, 'roundCorrection');
  let verifiedAt = now.toISOString();
  if (alreadyApplied) {
    verifiedAt = r.roundCorrection?.verifiedAt;
    const sourceObservedAt = r.roundCorrection?.sourceObservedAt;
    requireEvidence(sourceObservedAt === undefined || (isoInstant(sourceObservedAt) >= isoInstant(verifiedAt)
      && isoInstant(sourceObservedAt) <= clock(now)), 'EXISTING_CORRECTION_MISMATCH');
    const expected = canonical({ ...marker, verifiedAt, ...(sourceObservedAt ? { sourceObservedAt } : {}) });
    requireEvidence(isoInstant(verifiedAt) <= clock(now) && canonical(r.roundCorrection) === expected
      && canonical(ledger.roundCorrection) === expected, 'EXISTING_CORRECTION_MISMATCH');
  }
  const unmarked = ({ roundCorrection: _marker, ...rest }) => rest;
  // Only our own marker writes are ignored; changed original records or exact provider evidence need a new dry run.
  const digest = sha(canonical({ marker, registration: unmarked(r), ledger: unmarked(ledger), job, form,
    proofDigest: native.proofDigest, sectionRead: imweb.sectionRead, itemRead: imweb.itemRead,
    ...(manual ? { mirrorBinding: mirror.binding } : {}) }));
  return { marker: { ...marker, verifiedAt }, digest, alreadyApplied };
}

export async function runInstructorRoundExchange({ db, scope, native, readImweb, now = () => new Date() }) {
  validateScope(scope, now());
  requireEvidence(scope.apply === true ? matches(hex, scope.digest) : scope.digest === undefined, 'APPLY_REQUIRES_EXACT_DRY_RUN_DIGEST');
  const imweb = await readImweb(scope.orderNo);
  const binding = orderBinding(imweb, scope, now());
  if (scope.registrationIds) return runJointInstructorRoundExchange({ db, scope, imweb, binding, native, now });
  const refs = roundExchangeRefs(db, scope, binding.memberPhone);
  return db.runTransaction(async tx => {
    const { source, destination, ledger } = refs;
    const [r, job, form, fClaims, orderLedger, dReg, dJob, dForm, dClaims] = await Promise.all(
      [source.registration, source.job, source.form, source.formClaims, ledger,
        destination.registration, destination.job, destination.form, destination.formClaims].map(ref => tx.get(ref)),
    );
    const manual = Boolean(scope.manualApprovalId);
    requireEvidence(manual ? fClaims.empty && !form.exists : one(fClaims.docs) && fClaims.docs[0].id === scope.registrationId,
      'ORIGINAL_FORM_NOT_UNIQUE');
    const src = r.data();
    const markerScope = { memberId: src?.evidence?.studiomateMemberId, ticketId: src?.evidence?.ticketId,
      fromLessonDate: scope.fromLessonDate, toLessonDate: scope.toLessonDate };
    const mirror = manual && await readManualRoundMirror(db, tx, markerScope, src, now());
    const corrections = manual && await dbManualRoundConflicts(db, tx, markerScope, src);
    const plan = planInstructorRoundExchange({ scope, imweb, native, now: now(), state: {
      registration: r.data(), job: job.data(), form: form.data(), ledger: orderLedger.data(),
      destinationExists: dReg.exists || dJob.exists || dForm.exists || !dClaims.empty || Boolean(corrections),
      mirror,
    } });
    if (scope.apply === true) {
      requireEvidence(plan.digest === scope.digest, 'DRY_RUN_DIGEST_MISMATCH');
      if (!plan.alreadyApplied) {
        tx.update(source.registration, { roundCorrection: plan.marker });
        tx.update(ledger, { roundCorrection: plan.marker });
      }
    }
    return {
      status: plan.alreadyApplied ? 'already_applied' : scope.apply ? 'applied' : 'dry_run',
      fromLessonDate: scope.fromLessonDate, toLessonDate: scope.toLessonDate, digest: plan.digest,
      changes: plan.alreadyApplied ? [] : ['registration', 'orderLedger'].map(record => ({
        record, field: 'roundCorrection', from: 'absent', to: 'verified',
      })),
    };
  }, scope.apply === true ? { maxAttempts: 1 } : { readOnly: true });
}

// A joint resolution is an immutable allocation of one paid order, not two payments.
// Re-check its original identity and payment binding independently of any corrected date.
export function jointRoundExchangeAttendees(ledger, scope, binding) {
  const r = ledger?.attendeeResolution, ids = scope.registrationIds;
  requireEvidence(pair(ids) && hasIntactInstructorOrderAttendeeResolution(r)
    && !Object.hasOwn(ledger, 'roundCorrection') && noCancellation(ledger)
    && ledger.status === 'review_required' && ledger.reason === INSTRUCTOR_ORDER_JOINT_HOLD_REASON
    && ledger.orderNo === scope.orderNo && r.orderNo === scope.orderNo
    && ledger.itemNo === binding.itemNo && r.itemNo === binding.itemNo
    && r.lessonDate === scope.fromLessonDate && r.status === 'blocked'
    && ledger.paymentAmount === binding.price * 2 && r.totalPaidAmount === ledger.paymentAmount
    && ledger.fingerprint === r.sourceFingerprint && r.sourceFingerprint !== binding.sourceFingerprint
    && ledger.lastObservedFingerprint === binding.sourceFingerprint
    && pair(ledger.registrationIds) && ids.every(key => ledger.registrationIds.includes(key))
    && pair(r.attendees) && r.attendees.every(a => matches(registrationIdPattern, a?.registrationId)
      && ids.includes(a.registrationId) && a.memberName === name(a.memberName)
      && !!a.memberName && a.memberName.length <= 40 && matches(/^010\d{8}$/, a.memberPhone)
      && a.paidAmount === binding.price
      && a.registrationId === instructorLessonRegistrationId(policy.studioId, a.memberPhone, r.lessonDate))
    && new Set(r.attendees.map(a => a.registrationId)).size === 2
    && r.attendees.some(a => a.registrationId === ledger.registrationId && a.memberPhone === binding.memberPhone
      && a.memberName === binding.memberName)
    && r.approval?.actor && r.approval.basis && Number.isFinite(isoInstant(r.approval.approvedAt)),
  'JOINT_ORDER_LEDGER_HOLD_OR_ALLOCATION_MISMATCH');
  return [...r.attendees].sort((a, b) => a.registrationId.localeCompare(b.registrationId));
}

// The native collector can read only the two already-issued records of the exact blocked paid order.
export function jointRoundNativeProofScope(ledger, orderNo, registrationIds, rows) {
  const r = ledger?.attendeeResolution;
  return matches(orderNoPattern, orderNo) && pair(registrationIds)
    && registrationIds.every(id => matches(registrationIdPattern, id))
    && new Set(registrationIds).size === 2 && pair(rows)
    && hasIntactInstructorOrderAttendeeResolution(r) && r.status === 'blocked' && pair(r.attendees)
    && ledger.orderNo === orderNo && r.orderNo === orderNo && r.itemNo === ledger.itemNo
    && ledger.status === 'review_required' && ledger.reason === INSTRUCTOR_ORDER_JOINT_HOLD_REASON
    && ledger.fingerprint === r.sourceFingerprint && noCancellation(ledger)
    && ledger.paymentAmount === 160000 && r.totalPaidAmount === 160000
    && pair(ledger.registrationIds) && registrationIds.every(id => ledger.registrationIds.includes(id)
      && rows.some(row => row?.registrationId === id) && r.attendees.some(a => a?.registrationId === id))
    && rows.every(row => {
      const a = r.attendees.find(a => a?.registrationId === row?.registrationId);
      return a && a.paidAmount === 80000 && row.studioId === policy.studioId && row.lessonDate === r.lessonDate
        && row.ticketPrice === 80000 && row.status === 'action_required' && row.lastError === INSTRUCTOR_ORDER_JOINT_HOLD_REASON
        && row.externalOrderReviewRequired === true && noCancellation(row) && !row.newMemberSimulation && !row.intakeOnly
        && !row.evidence?.newMemberSimulation && ['new_member', 'returning_member'].includes(row.mode)
        && row.source?.type === 'imweb_paid_order' && row.source.sourceId === orderNo && row.source.itemNo === r.itemNo
        && row.orderAllocation?.resolutionKey === r.resolutionKey && row.externalOrder?.attendeeResolutionKey === r.resolutionKey
        && row.memberName === a.memberName && phone(row.memberPhone) === a.memberPhone
        && matches(id, row.evidence?.studiomateMemberId) && matches(id, row.evidence?.ticketId);
    });
}

const unmark = ({ roundCorrection: _one, jointRoundCorrection: _joint, ...rest }) => rest;
export const JOINT_ROUND_CORRECTION_POLICY = 'imweb_instructor_joint_round_correction_v1';

export function planJointInstructorRoundExchange({ scope, imweb, native, state, now = new Date() }) {
  validateScope(scope, now);
  const binding = orderBinding(imweb, scope, now);
  const { ledger, rows: records } = state || {};
  const attendees = jointRoundExchangeAttendees(ledger, scope, binding);
  requireEvidence(pair(records) && matches(hex, native?.proofDigest), 'JOINT_PROOF_OR_BINDING_INCOMPLETE');
  const resolutionKey = ledger.attendeeResolution.resolutionKey;
  const common = {
    studioId: policy.studioId, orderNo: scope.orderNo, itemNo: binding.itemNo,
    fromLessonDate: scope.fromLessonDate, toLessonDate: scope.toLessonDate,
    sourceFingerprint: binding.sourceFingerprint, attendeeResolutionKey: resolutionKey,
  };
  const rows = attendees.map(a => {
    const matching = records.filter(row => row?.registration?.registrationId === a.registrationId);
    requireEvidence(one(matching), 'JOINT_PROOF_OR_BINDING_INCOMPLETE');
    const row = matching[0], { registration, job, form, destinationExists } = row;
    const memberScope = { ...scope, registrationId: a.registrationId };
    const memberBinding = { ...binding, memberName: a.memberName, memberPhone: a.memberPhone };
    const needsForm = registration.mode === 'new_member';
    requireEvidence(needsForm ? one(row.formClaims) && row.formClaims[0] === a.registrationId
      : Array.isArray(row.formClaims) && row.formClaims.length === 0, 'ORIGINAL_FORM_NOT_UNIQUE');
    const ids = boundOriginalAttendee({ scope: memberScope, binding: memberBinding,
      registration, job, form, destinationExists, resolutionKey });
    validateNativeProof(native.proof, memberScope, memberBinding, ids.memberId, ids.ticketId, now);
    return { marker: { policy: ROUND_CORRECTION_POLICY, status: 'verified',
      ...common, registrationId: a.registrationId, ...ids },
    registration, job, form };
  });
  requireEvidence(new Set(rows.map(row => row.marker.memberId)).size === 2
    && new Set(rows.map(row => row.marker.ticketId)).size === 2, 'JOINT_NATIVE_IDENTITIES_NOT_DISTINCT');
  const joint = { policy: JOINT_ROUND_CORRECTION_POLICY, status: 'verified', ...common,
    attendees: rows.map(({ marker: { registrationId, memberId, ticketId } }) => ({ registrationId, memberId, ticketId })) };
  const alreadyApplied = Object.hasOwn(ledger, 'jointRoundCorrection')
    || rows.some(row => Object.hasOwn(row.registration, 'roundCorrection'));
  let dates = { verifiedAt: now.toISOString() };
  if (alreadyApplied) {
    const { verifiedAt, sourceObservedAt } = ledger.jointRoundCorrection || {};
    requireEvidence(isoInstant(verifiedAt) <= clock(now) && (sourceObservedAt === undefined
      || (isoInstant(sourceObservedAt) >= isoInstant(verifiedAt) && isoInstant(sourceObservedAt) <= clock(now))),
    'EXISTING_CORRECTION_MISMATCH');
    dates = { verifiedAt, ...(sourceObservedAt !== undefined ? { sourceObservedAt } : {}) };
    requireEvidence(canonical(ledger.jointRoundCorrection) === canonical({ ...joint, ...dates })
      && rows.every(row => canonical(row.registration.roundCorrection) === canonical({ ...row.marker, ...dates })),
    'EXISTING_CORRECTION_MISMATCH');
  }
  const digest = sha(canonical({ joint, ledger: unmark(ledger), proofDigest: native.proofDigest,
    sectionRead: imweb.sectionRead, itemRead: imweb.itemRead,
    rows: rows.map(row => ({ marker: row.marker, registration: unmark(row.registration), job: row.job, form: row.form })) }));
  return { digest, alreadyApplied, ledgerMarker: { ...joint, ...dates },
    markers: rows.map(row => ({ ...row.marker, ...dates })) };
}

async function runJointInstructorRoundExchange({ db, scope, imweb, binding, native, now }) {
  return db.runTransaction(async tx => {
    const ledgerRef = db.doc('imwebInstructorLessonOrders/' + orderLedgerId(scope.orderNo));
    const ledger = (await tx.get(ledgerRef)).data();
    const attendees = jointRoundExchangeAttendees(ledger, scope, binding);
    const corrected = await tx.get(db.collection('instructorLessonRegistrations').where('roundCorrection.toLessonDate', '==', scope.toLessonDate).limit(101));
    requireEvidence(corrected.docs.length <= 100, 'DESTINATION_CORRECTION_QUERY_LIMIT');
    const rows = await Promise.all(attendees.map(async a => {
      const { source, destination } = roundExchangeRefs(db, { ...scope, registrationId: a.registrationId }, a.memberPhone);
      const [r, job, form, formClaims, dReg, dJob, dForm, dClaims] = await Promise.all(
        [source.registration, source.job, source.form, source.formClaims,
          destination.registration, destination.job, destination.form, destination.formClaims].map(ref => tx.get(ref)),
      );
      return { ref: source.registration, registration: r.data(), job: job.data(), form: form.data(),
        formClaims: formClaims.docs.map(d => d.id),
        destinationExists: dReg.exists || dJob.exists || dForm.exists || !dClaims.empty
          || corrected.docs.some(d => d.id !== a.registrationId && d.data()?.studioId === policy.studioId
            && phone(d.data()?.memberPhone) === a.memberPhone) };
    }));
    const plan = planJointInstructorRoundExchange({ scope, imweb, native, now: now(), state: { ledger, rows } });
    if (scope.apply === true) {
      requireEvidence(plan.digest === scope.digest, 'DRY_RUN_DIGEST_MISMATCH');
      if (!plan.alreadyApplied) {
        rows.forEach((row, i) => tx.update(row.ref, { roundCorrection: plan.markers[i] }));
        tx.update(ledgerRef, { jointRoundCorrection: plan.ledgerMarker });
      }
    }
    return { status: plan.alreadyApplied ? 'already_applied' : scope.apply ? 'applied' : 'dry_run',
      fromLessonDate: scope.fromLessonDate, toLessonDate: scope.toLessonDate, attendeeCount: 2,
      digest: plan.digest, changes: plan.alreadyApplied ? [] : [
        { record: 'registrations', count: 2, field: 'roundCorrection', from: 'absent', to: 'verified' },
        { record: 'orderLedger', count: 1, field: 'jointRoundCorrection', from: 'absent', to: 'verified' },
      ] };
  }, scope.apply === true ? { maxAttempts: 1 } : { readOnly: true });
}

export function manualRoundNativeProofScope(ledger, orderNo, row) {
  return matches(orderNoPattern, orderNo) && matches(registrationIdPattern, row?.registrationId)
    && returningOriginal(row) && row.studioId === policy.studioId && noCancellation(row) && noAllocation(row)
    && !row.intakeOnly && !row.newMemberSimulation && !row.evidence?.newMemberSimulation && idle(row)
    && row.source?.type === 'imweb_paid_order' && row.source.sourceId === orderNo
    && ledger?.status === 'queued' && ledger.orderNo === orderNo && ledger.registrationId === row.registrationId
    && ledger.itemNo === row.source.itemNo && ledger.paymentAmount === 80000 && row.ticketPrice === 80000
    && row.externalOrder?.orderNo === orderNo && row.externalOrder.itemNo === ledger.itemNo
    && row.externalOrder.paidAmount === 80000 && matches(id, row.evidence?.studiomateMemberId)
    && matches(id, row.evidence?.ticketId) && matches(hex, ledger.fingerprint) && noCancellation(ledger) && noAllocation(ledger);
}

// Keep capacity safe when existing mirror rows contradict this date correction.
// Exact native ticket ID was independently verified at application; Excel may not carry that ID.
export async function readManualRoundMirror(db, tx, scope, row, now) {
  if (!matches(id, scope.memberId) || !matches(id, scope.ticketId) || !day(scope.fromLessonDate) || !day(scope.toLessonDate)) return { ok: false };
  const [profiles, originBookings, sync] = await Promise.all([
    tx.get(db.collection('memberProfiles').where('studiomateMemberId', '==', scope.memberId).limit(2)),
    tx.get(db.collection('bookings').where('studioId', '==', policy.studioId)
      .where('lectureDate', '==', scope.fromLessonDate).limit(501)),
    tx.get(db.collection('automationStatus').doc('studiomate-excel-sync')),
  ]);
  const profile = profiles.docs[0]?.data();
  const run = sync.data(), lastRun = instant(run?.lastRunAt);
  // Unchanged member records intentionally keep their earlier timestamp. Independently verify
  // the relevant applied imports of the recent report, not unrelated Help/contract steps.
  const ids = run?.sourceImportIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 6
    || new Set(ids).size !== ids.length || !ids.every(key => matches(/^[a-f0-9]{32}$/, key))
    || !Number.isFinite(lastRun) || lastRun > clock(now) || clock(now) - lastRun > 95 * 60_000
    || !['healthy', 'warning'].includes(run.status)) return { ok: false };
  const imports = (await Promise.all(ids.map(key => tx.get(db.collection('sourceImports').doc(key))))).map(doc => doc.data());
  const current = kind => imports.filter(row => {
    const seen = instant(row?.importedAt);
    return row?.sourceKind === kind && row.status === 'applied' && row.studioId === policy.studioId
      && row.rowCount > 0 && seen <= lastRun && lastRun - seen <= 30 * 60_000;
  });
  const memberImport = current('studiomate_member_excel');
  const reservationImport = current('studiomate_reservation_excel');
  const window = /^예약내역_(20\d{2}-\d{2}-\d{2})_(20\d{2}-\d{2}-\d{2})(?:-[a-f0-9]+)?\.xlsx$/.exec(reservationImport[0]?.sourceFileName);
  const originStillFuture = scope.fromLessonDate >= kstDate(now);
  if (!one(memberImport) || (originStillFuture && !(one(reservationImport) && window
    && window[1] <= scope.fromLessonDate && scope.fromLessonDate <= window[2]))) return { ok: false };
  if (!one(profiles.docs) || profile.studioId !== policy.studioId
    || phone(profile.phone) !== phone(row.memberPhone) || !sameMemberDisplayName(name(profile.name), name(row.memberName))
    || originBookings.docs.length > 500 || originBookings.docs.some(d => {
      const b = d.data();
      return (String(b.studiomateMemberId || b.memberId || '') === scope.memberId || phone(b.memberPhone || b.phone) === phone(row.memberPhone))
        && b.appStatus === 'reserved' && b.active !== false && b.archiveBooking?.isCanonical !== false
        && !b.supersededByBookingId && !/(missing_from_latest_reservation_import|superseded|duplicate|stale|lecture_deleted|deleted|cancel)/i
          .test(String(b.sourceStatus || b.reconcileStatus || ''));
    })) return { ok: false };
  const lessons = (Array.isArray(profile.activeTickets) ? profile.activeTickets : []).filter(t => t.name === ticketName);
  const dated = date => lessons.filter(t => kstDate(t.availableFrom) <= date && kstDate(t.expiresAt) >= date);
  const target = dated(scope.toLessonDate), pass = target[0];
  const ok = !dated(scope.fromLessonDate).length && one(target) && kstDate(pass.availableFrom) === scope.toLessonDate
    && kstDate(pass.expiresAt) === scope.toLessonDate && ['사용예정', '사용중', '사용 중'].includes(pass.status)
    && amount(pass.paymentAmount, 80000) && (!pass.userTicketId || String(pass.userTicketId) === scope.ticketId);
  return { ok, ...(ok ? { binding: { profileId: profiles.docs[0].id, to: scope.toLessonDate, price: 80000 } } : {}) };
}

export async function dbManualRoundConflicts(db, tx, scope, row) {
  if (!row?.registrationId || !matches(id, scope.memberId)) return true;
  const found = await tx.get(db.collection('instructorLessonRegistrations')
    .where('roundCorrection.toLessonDate', '==', scope.toLessonDate).limit(101));
  return found.docs.length > 100 || found.docs.some(d => d.id !== row.registrationId && d.data().studioId === policy.studioId
    && (d.data().roundCorrection?.memberId === scope.memberId || phone(d.data().memberPhone) === phone(row.memberPhone)));
}
