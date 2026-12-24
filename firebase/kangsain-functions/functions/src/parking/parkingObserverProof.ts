import * as policy from "./parkingRecheck";

type Row = FirebaseFirestore.DocumentData;
type Owner = "memberId" | "staffId";
export interface ObserverIO {
  details(job: Row, owner: Owner): Promise<{ vehicle?: Row; bookings: Row[]; dayJobs: Row[] }>;
  readReceipt(attempt: Row, car: Row): Promise<Row[] | null>;
}
interface Times { from: string; lesson: string; rechecked: string | null }
type Reason = "missing" | "source" | "processing" | "booking" | "link" | "outcome" | "receipt";
export interface Observation {
  checked: string;
  eligible?: number; scanned?: number; pending?: number; absent?: number; alreadyCovered?: number;
  lastAbsent?: Times;
  review?: Partial<Times> & {reason: Reason; due?: number; scheduler?: {runs: number} | null};
  verified?: Times & {applied: number; previous: number; count: number};
}
export interface ObserverState extends Observation {
  failures: number; first: number; cursor: number; absentNoted: boolean; done?: boolean; notice?: string;
}

// One-off observer: only the caller can read data; this module never applies a discount.
export const since = Date.parse("2026-12-23T20:29:08+09:00");
export const minute = 60_000;
export const kst = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
const time = (t?: FirebaseFirestore.Timestamp) => t?.toMillis?.() || 0;
const start = (record: Row) => time(record.lectureStartAt);
const created = (record: Row) => time(record.createdAt);
const field = (j: Row): Owner => j.ownerType === "member" ? "memberId" : "staffId";
const isTest = (x: Row) => x.test === true || x.isTest === true || x.testOnly === true ||
  [x.label, x.ownerName, x.memberName, x.staffName, x.lessonTitle].some(s => /테스트|시험차|\btest\b/i.test(s || ""));

function eligible(j: Row) {
  return j.studioId === "5330" && j.jobId === j.id && !j.recheckRootId && !j.manualParkingRecovery &&
    created(j) > since && j.vehicleId && j[field(j)] && j.bookingId && j.lectureId &&
    j.jobId.startsWith(j.ownerType === "staff" ? "parking_auto_s_" : "parking_auto_m_") &&
    !isTest(j) && policy.confirmedParkingAbsence(j);
}

function matches(j: Row, b: Row) {
  return b && b.bookingId === j.bookingId && b.lectureId === j.lectureId && start(b) === start(j) &&
    b.staffId === j.staffId && b[field(j)] === j[field(j)] && b.lectureDate === j.lessonDate &&
    b.studioId === j.studioId && !isTest(b);
}

function activeReceipt(rows: Row[] | null, a: Row, car: Row) {
  const found = rows?.filter(x => x.discount_key === a.product.discountKey);
  if (found?.length !== 1) return null;
  const x = found[0];
  if (x.aply_yn !== "Y" || Number(x.sum_count) !== 1 || !x.purchase_seq ||
      Number(x.stor_seq) !== Number(a.storeSeq) || Number(x.inot_seq) !== Number(car.inotSeq) ||
      x.disc_name !== a.product.discountName || !/^2시간\s*할인$/.test(x.disc_name)) return null;
  return String(x.purchase_seq);
}

export async function receipts(j: Row, readReceipt: ObserverIO['readReceipt']) {
  const r = j.result;
  const car = r?.car;
  if (!car?.inotSeq || !car.parkSeq || !car.enterDatetime || car.carNumber !== j.expectedCarNumber ||
      !Array.isArray(r.attempts) || r.discountUnitHours !== 2 ||
      r.requestedDiscountHours !== j.requestedDiscountHours || ![2, 4].includes(r.requestedDiscountHours) ||
      r.totalSatisfiedHours !== r.requestedDiscountHours) return null;
  const stores = new Set();
  let applied = 0, previous = 0;
  for (const a of r.attempts) {
    if (a.status === "skipped") continue;
    if (!["applied", "already_applied"].includes(a.status) || a.receiptUncertain ||
        a.hours !== 2 || !a.product?.discountKey || !a.storeSeq || stores.has(Number(a.storeSeq))) return null;
    stores.add(Number(a.storeSeq));
    const fresh = a.status === "applied";
    if (fresh && (!Array.isArray(a.appliedDiscountsBefore) ||
        a.appliedDiscountsBefore.some((x: Row) => x.discount_key === a.product.discountKey))) return null;
    const id = activeReceipt(fresh ? a.appliedDiscountsAfter : a.appliedDiscounts, a, car);
    if (!id || activeReceipt(await readReceipt(a, car), a, car) !== id) return null;
    if (fresh) applied += a.hours;
    else previous += a.hours;
  }
  if (applied !== r.appliedHours || previous !== r.alreadyAppliedHours ||
      applied + previous !== r.totalSatisfiedHours || j.reason !== (applied ? "applied" : "already_applied")) return null;
  return { applied, previous, count: stores.size };
}

export async function inspect(jobs: Row[], io: ObserverIO, now: number): Promise<Observation> {
  const roots = jobs.filter(j => eligible(j)).sort((a,b) => created(a) - created(b));
  const state: Observation = { checked: kst(now), eligible: roots.length, pending: 0, absent: 0, alreadyCovered: 0 };
  const reviews: Observation['review'][] = [];
  for (const root of roots) {
    const owner = field(root);
    const {vehicle, bookings, dayJobs} = await io.details(root, owner);
    const onFile = vehicle && vehicle.vehicleId === root.vehicleId && vehicle.status === "active" &&
      vehicle.studioId === root.studioId && vehicle.ownerType === root.ownerType && vehicle[owner] === root[owner] &&
      (!vehicle.validDate || vehicle.validDate === root.lessonDate) && vehicle.carNumber === root.carNumber && !isTest(vehicle);
    const available = bookings.filter(b => b.studioId === root.studioId && b.lectureDate === root.lessonDate &&
      b[owner] === root[owner] && b.appStatus === "reserved" && !isTest(b) &&
      (owner !== "memberId" || !b.parkingVehicleId || b.parkingVehicleId === root.vehicleId));
    if (!onFile || !available.some(b => matches(root, b))) continue;
    const same = dayJobs.filter(j => j.dryRun === false && j.carNumber === root.carNumber && j.lessonDate === root.lessonDate);
    const currentRoot = same.find(j => j.id === root.id);
    if (!currentRoot || currentRoot.manualParkingRecovery || !policy.confirmedParkingAbsence(currentRoot)) continue;
    const children = same.filter(j => j.recheckRootId === root.jobId);
    let prev = root;
    while (policy.confirmedParkingAbsence(prev)) {
      const next = available.filter(b => b.bookingId && b.bookingId !== prev.bookingId && b.lectureId &&
        b.lectureId !== prev.lectureId && start(b) > start(prev) && start(b) + 30 * minute > time(prev.completedAt))
        .sort((a,b) => start(a) - start(b))[0];
      if (!next) break;
      const due = start(next) + 30 * minute;
      const key = root.jobId + "_recheck_" + start(next);
      const linked = children.filter(j => j.previousParkingJobId === prev.jobId);
      const child = linked[0];
      const times = { from: kst(start(prev)), lesson: kst(start(next)), rechecked: child ? kst(created(child)) : null };
      const review = (reason: Reason) => reviews.push({ ...times, reason, due });
      if (due > now) { state.pending!++; break; }
      if (!child || ["pending", "running"].includes(child.status)) {
        // Allow the whole scheduler lookback (75 min) plus processing and log ingestion.
        if (now < due + 90 * minute) state.pending!++;
        else review(child ? "processing" : "missing");
        break;
      }
      if (linked.length !== 1 || child.id !== key || child.jobId !== key || child.attempts !== 1 ||
          child.source !== "core_parking_scheduler" || child.manualParkingRecovery ||
          created(child) > due + 75 * minute || time(child.completedAt) < created(child) ||
          !policy.canRecheckParking(prev, child, vehicle, created(child)) ||
          same.some(x => x.id !== root.id && x.id !== key &&
            (x.recheckRootId !== root.id || start(x) <= start(child) && !policy.confirmedParkingAbsence(x)))) {
        review("link"); break;
      }
      const booking = available.find(b => matches(child, b));
      if (!booking || booking.parkingStatus !== child.status || booking.parkingReason !== child.reason ||
          time(booking.parkingUpdatedAt) < created(child)) { review("booking"); break; }
      if (policy.confirmedParkingAbsence(child)) {
        state.absent!++;
        state.lastAbsent = times;
        prev = child;
        continue;
      }
      if (child.status !== "success" || currentRoot.latestRecheckId !== key ||
          children.some(x => start(x) > start(child))) { review("outcome"); break; }
      let verified;
      try { verified = await receipts(child, io.readReceipt); } catch { /* No raw provider error in state. */ }
      if (!verified) { review("receipt"); break; }
      if (!verified.applied) { state.alreadyCovered!++; break; }
      state.verified = { ...times, ...verified };
      return state;
    }
  }
  if (reviews.length) state.review = reviews[0];
  return state;
}

export function step(prior: Partial<ObserverState>, result: Observation, at: number) {
  const issue = result.review;
  const same = issue && prior.review && prior.review.reason === issue.reason && prior.review.due === issue.due;
  const failures = issue ? (same ? (prior.failures || 0) + 1 : 1) : 0;
  const first = same ? prior.first ?? at : at;
  const state: ObserverState = { ...result, failures, first, cursor: issue ? prior.cursor || since : at,
    absentNoted: Boolean(prior.absentNoted || result.absent) };
  let message;
  if (result.verified) {
    const v = result.verified;
    state.done = true;
    message = v.from + " → " + v.lesson.slice(11,16) + " 수업, " + v.rechecked!.slice(11) +
      " 재확인 1회. 아이파킹 신규 " + v.applied + "시간, 기존 " + v.previous + "시간. 중복 없음.";
  } else if (issue && failures >= 3 && at - first >= 50 * minute) {
    const reasons = { source:"원장 조회 불가", missing:"재확인 기록 미확인", processing:"처리 지연",
      booking:"연결 예약 불일치", link:"중복 또는 연결 불일치", outcome:"할인 결과 확인 필요", receipt:"할인 영수증 확인 불가" };
    state.done = true;
    message = (issue.lesson ? issue.lesson + " 수업, " + (issue.rechecked?.slice(11) || "재조회 미확인") + ". " : "") +
      reasons[issue.reason] + ". " + (issue.scheduler ? "정기 실행 성공 " + issue.scheduler.runs + "회." : "실행 기록 미확인.");
  } else if (!prior.absentNoted && result.lastAbsent && result.absent) {
    const a = result.lastAbsent;
    message = a.lesson + " 수업, " + a.rechecked!.slice(11) + " 재확인 1회. 계속 미입차로 할인 없이 다음 사례를 확인합니다.";
  }
  if (message) state.notice = message;
  return state;
}
