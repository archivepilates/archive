import { IMWEB_LESSON_POLICY as policy, INSTRUCTOR_ORDER_ATTENDEE_POLICY,
  INSTRUCTOR_ORDER_JOINT_HOLD_REASON as holdReason, orderFingerprint, orderLedgerId } from './imweb-instructor-order-policy.mjs';
import { historicalDisplayBinding } from '../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/historicalReviewDisplay.ts';
import { historicalPaidOrderStillClear } from './instructor-order-display-proof.mjs';

const MAX_EXACT_READS = 4;
const fingerprintPattern = /^[a-f0-9]{64}$/;
const registrationPattern = /^ilr_[a-f0-9]{24}$/;
const time = value => typeof value?.toMillis === 'function' ? value.toMillis() : new Date(value ?? NaN).getTime();
const unsettled = row => row?.externalEffectStarted || row?.effectStartedAt || row?.cancellation;

function historicalHoldBinding(ledger, no, storedFingerprint, now) {
  const r = ledger?.attendeeResolution;
  const ids = ledger?.registrationIds;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const lessonTime = Date.parse(r?.lessonDate + 'T00:00:00Z');
  const age = now.getTime() - time(ledger?.updatedAt);
  if (ledger?.status !== 'review_required' || ledger.reason !== holdReason || ledger.orderNo !== no
    || r?.status !== 'blocked' || r.version !== 1 || r.policy !== INSTRUCTOR_ORDER_ATTENDEE_POLICY
    || r.studioId !== policy.studioId || r.orderNo !== no || ledger.itemNo !== r.itemNo
    || !String(r.itemNo || '').startsWith(no + '-') || ledger.paymentAmount !== r.totalPaidAmount
    || !Number.isInteger(r.totalPaidAmount) || r.totalPaidAmount <= 0
    || !fingerprintPattern.test(r.resolutionKey || '') || !fingerprintPattern.test(r.sourceFingerprint || '')
    || ledger.fingerprint !== r.sourceFingerprint || ledger.lastObservedFingerprint !== storedFingerprint
    || !Number.isFinite(age) || age < policy.intervalMs || !Number.isFinite(lessonTime)
    || new Date(lessonTime).toISOString().slice(0, 10) !== r.lessonDate || r.lessonDate >= today
    || !Array.isArray(ids) || ids.length < 2 || ids.length > policy.capacity
    || new Set(ids).size !== ids.length || !ids.every(id => registrationPattern.test(id))
    || !Array.isArray(r.attendees) || r.attendees.length !== ids.length
    || new Set(r.attendees.map(a => a?.registrationId)).size !== ids.length
    || !r.attendees.every(a => ids.includes(a?.registrationId))) return null;
  return r;
}

async function readHeldFamily(db, no, storedFingerprint, now) {
  return db.runTransaction(async tx => {
    const ledger = (await tx.get(db.collection('imwebInstructorLessonOrders').doc(orderLedgerId(no)))).data();
    const resolution = historicalHoldBinding(ledger, no, storedFingerprint, now);
    if (!resolution) return null;
    let memoReviews = 0;
    const bindings = [];
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    for (const { registrationId: id } of resolution.attendees) {
      const [registration, job, forms] = await Promise.all([
        tx.get(db.collection('instructorLessonRegistrations').doc(id)),
        tx.get(db.collection('studiomateInstructorLessonJobs').doc(id)),
        tx.get(db.collection('eformsignInstructorMemberJobs').where('registrationId', '==', id).limit(2)),
      ]);
      const reg = registration.data(), work = job.data();
      const bound = row => row?.registrationId === id && row.studioId === policy.studioId
        && row.lessonDate === resolution.lessonDate && row.externalOrder?.orderNo === no
        && row.externalOrder?.attendeeResolutionKey === resolution.resolutionKey;
      if (!bound(reg) || reg.status !== 'action_required' || reg.lastError !== holdReason
        || reg.source?.type !== 'imweb_paid_order' || reg.source?.sourceId !== no
        || reg.externalOrderReviewRequired !== true || reg.operatorChecks?.paymentConfirmed !== false || unsettled(reg)
        || !['member', 'ticket', 'confirmation'].every(step => reg.steps?.[step]?.status === 'verified')
        || !bound(work) || work.jobId !== id || work.status !== 'done' || work.currentStep !== 'complete' || unsettled(work)
        || !['verified', 'not_required'].includes(reg.steps?.eformsign?.status)
        || forms.docs.length !== (reg.steps.eformsign.status === 'verified' ? 1 : 0)
        || forms.docs.some(form => {
          const f = form.data();
          return f?.status !== 'done' || f.registrationId !== id || f.studioId !== policy.studioId
            || f.lessonDate !== resolution.lessonDate || unsettled(f)
            || !f.documentId || reg.evidence?.eformsignDocumentId !== f.documentId;
        })
        || !['verified', 'not_required', 'review_required'].includes(reg.steps?.memo?.status)) return null;
      if (reg.steps?.memo?.status === 'review_required') memoReviews++;
      const binding = historicalDisplayBinding(id, reg, ledger, policy.studioId, today);
      if (binding) bindings.push(binding);
    }
    return { attendeeCount: resolution.attendees.length, memoReviews, bindings, ledger };
  }, { readOnly: true });
}

// Classify reporting only; neither a historical hold nor a new mismatch releases any work.
export async function classifyInstructorOrderHealthHolds(db, { issues, fingerprints, scannedOrderNos, watch,
  now = new Date(), readOrder, onDisplayVerified, clock = Date.now }) {
  const actionableIssues = { ...issues };
  const historicalHolds = {};
  const candidates = Object.entries(issues).filter(([no, reason]) => /^\d{15}$/.test(no) && reason === holdReason
    && !scannedOrderNos.has(no) && !Object.hasOwn(watch, no) && fingerprintPattern.test(fingerprints[no] || ''));
  for (const [no] of candidates.slice(0, MAX_EXACT_READS)) {
    const held = await readHeldFamily(db, no, fingerprints[no], now);
    if (!held) continue;
    const source = await readOrder(no);
    if (String(source?.orderNo) !== no || orderFingerprint(source) !== fingerprints[no]) {
      actionableIssues[no] = '과거 공동 보류 이후 홈페이지 주문 원본이 변경됐습니다. 운영자 확인 필요';
      continue;
    }
    historicalHolds[no] = { type: 'verified_historical_joint_hold', attendeeCount: held.attendeeCount, memoReviews: held.memoReviews };
    if (onDisplayVerified && historicalPaidOrderStillClear(source, held.ledger)) {
      const checkedAt = clock();
      for (const binding of held.bindings) onDisplayVerified({ binding, checkedAt });
    }
    delete actionableIssues[no];
  }
  return { actionableIssues, historicalHolds };
}
