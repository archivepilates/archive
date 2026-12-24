import { createHash } from "node:crypto";
import type { Transaction } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { db } from "../config/firebase";
import { requireManager, requireStaff } from "../security/authGuards";
import type { StaffDoc } from "../types/models";
import { nowTimestamp, todayKst } from "../utils/date";
import { AppError } from "../utils/errors";
import { parseInstructorCourseInput, sameInstructorCourse, teamIntakeFields,
  type InstructorCourseInput } from "./instructorLessonTeamIntake";
import { INSTRUCTOR_CANCELLATIONS, assertInstructorCancellationIdle, cancellationBlocksRegistration, completedInstructorLessonIssuance,
  instructorCancellationId, parseInstructorCancellation, instructorCancellationNeedsManualRefund, INSTRUCTOR_IMWEB_MANUAL_REFUND_MESSAGE } from "./instructorLessonCancellationPolicy";
import { isInstructorLessonWaitlist, instructorLessonWaitlistFields } from "./instructorLessonWaitlist";
import { hasVerifiedPairedInstructorBooking } from "./instructorLessonRegistrationState";
import { hasInstructorRoundCorrectionClaim, instructorRoundCorrectionSeatClaim } from "./instructorLessonRoundCorrection";
import {
  historicalDisplayBinding, historicalDisplayOrderNumber, readHistoricalDisplayProof,
} from "./historicalReviewDisplay";
import { INTERNAL_ROSTER_POLICY, internalStaffIdentity, isInternalStaffRound, isProgramSaturday, officialStaffRoundDates,
  projectInstructorInternalRoster } from "./instructorLessonInternalRoster";
import {
  buildInstructorLessonRegistrationCounts,
  buildInstructorLessonScheduleSummaries,
  INSTRUCTOR_LESSON_DEFAULT_CAPACITY,
  INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT,
  instructorLessonScheduleDateRange,
  isInstructorLessonSyntheticTest,
  isInstructorLesson,
} from "./instructorLessonSchedule";

const REGISTRATIONS = "instructorLessonRegistrations";
const STUDIOMATE_JOBS = "studiomateInstructorLessonJobs";
const TICKET_NAME = "강사레슨 (2T)";
const MAX_DASHBOARD_ITEMS = 100;
const MAX_DASHBOARD_QUERY_ITEMS = 200;
const DASHBOARD_STATUSES = [
  "queued",
  "processing",
  "retry",
  "waiting_signature",
  "memo_pending",
  "booking_pending",
  "confirmation_pending",
  "action_required",
  "review_required",
  "failed",
  "completed",
  "cancellation_pending",
  "cancellation_review",
  "cancelled",
  "waitlisted",
] as const;

type RegistrationStepStatus =
  | "not_required"
  | "pending"
  | "processing"
  | "queued"
  | "sent"
  | "waiting_external"
  | "verified"
  | "review_required"
  | "failed";

type RegistrationStep = {
  status: RegistrationStepStatus;
  label: string;
  detail?: string | null;
  updatedAt?: unknown;
};

type RegistrationInput = InstructorCourseInput & {
  memberName: string;
  memberPhone: string;
  lessonDate: string;
  paymentMethod: "card" | "cash" | "wiretransfer" | "none";
  paymentConfirmed: boolean;
  seatConfirmed: boolean;
};

export async function operatorCreateInstructorLessonRegistrationHandler(
  request: CallableRequest,
): Promise<Record<string, unknown>> {
  const staff = await manager(request);
  const requestedWaitlistId = request.data?.waitlistRegistrationId;
  const fromRoster = requestedWaitlistId !== undefined;
  const bookingDailyLimitAcknowledged = fromRoster && request.data?.bookingDailyLimitAcknowledged === true;
  if (fromRoster && (typeof requestedWaitlistId !== "string" || !/^ilr_[a-f0-9]{24}$/.test(requestedWaitlistId))) {
    throw new AppError("INVALID_ARGUMENT", "현재 대기 명단에서 회원을 다시 선택하세요.");
  }
  if (fromRoster && (request.data?.bookingPolicy !== "same_group_pair_v1"
    || typeof request.data?.bookingDailyLimitAcknowledged !== "boolean")) {
    throw new AppError("INVALID_ARGUMENT", "화면을 새로고침하고 StudioMate 예약 확인창에서 다시 요청하세요.");
  }
  const rosterRegistration = fromRoster ? await db.collection(REGISTRATIONS).doc(requestedWaitlistId).get() : null;
  const rosterRow = rosterRegistration?.data();
  if (fromRoster && (rosterRow?.studioId !== staff.studioId || rosterRow?.lessonDate !== request.data?.lessonDate)) {
    throw new AppError("INVALID_ARGUMENT", "현재 대기 명단에서 회원을 다시 선택하세요.");
  }
  const input = parseRegistrationInput(fromRoster ? {
    memberName: rosterRow?.memberName, memberPhone: rosterRow?.memberPhone, lessonDate: rosterRow?.lessonDate,
    paymentMethod: request.data?.paymentMethod, paymentConfirmed: request.data?.paymentConfirmed,
    seatConfirmed: request.data?.seatConfirmed, courseKind: "standard",
  } : request.data);
  const registrationId = instructorLessonRegistrationId(staff.studioId, input.memberPhone, input.lessonDate);
  if (fromRoster && registrationId !== requestedWaitlistId) {
    throw new AppError("INVALID_ARGUMENT", "대기 접수의 연결을 확인하세요.");
  }
  const registrationRef = db.collection(REGISTRATIONS).doc(registrationId);
  const jobRef = db.collection(STUDIOMATE_JOBS).doc(registrationId);
  const now = nowTimestamp();

  const result = await db.runTransaction(async (transaction) => {
    const [registrationSnapshot, jobSnapshot] = await Promise.all([
      transaction.get(registrationRef),
      transaction.get(jobRef),
    ]);
    const existing = registrationSnapshot.data() || {};
    const existingStatus = cleanText(existing.status, 40);
    if (fromRoster && (!registrationSnapshot.exists || existing.studioId !== staff.studioId
      || normalizePhone(existing.memberPhone) !== input.memberPhone
      || cleanText(existing.memberName, 40) !== input.memberName || existing.lessonDate !== input.lessonDate
      || (!isInstructorLessonWaitlist(existing) && existing.waitlistHistory?.conversionSource !== "core_roster"))) {
      throw new AppError("INVALID_ARGUMENT", "대기 상태가 변경됐습니다. 현재 명단을 확인하세요.");
    }
    if (cancellationBlocksRegistration(existing)) {
      throw new AppError("INVALID_ARGUMENT", "취소 요청·이력이 있는 접수입니다. 기존 수강권과 취소 결과를 먼저 확인하세요.");
    }
    const corrected = await transaction.get(db.collection(REGISTRATIONS)
      .where("roundCorrection.toLessonDate", "==", input.lessonDate).limit(INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT));
    if (corrected.size >= INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT) {
      throw new AppError("INVALID_ARGUMENT", "회차 정정 내역을 모두 확인해야 합니다.");
    }
    if (hasInstructorRoundCorrectionClaim(corrected.docs.map(doc => doc.data()),
      { studioId: staff.studioId, lessonDate: input.lessonDate, memberPhone: input.memberPhone }, normalizePhone)) {
      throw new AppError("INVALID_ARGUMENT", "회차를 정정한 수강권입니다. 새로 접수하지 말고 연결된 수강권을 확인하세요.");
    }
    const promotingWaitlist = registrationSnapshot.exists && isInstructorLessonWaitlist(existing)
      && input.courseKind !== "waitlist";
    if (promotingWaitlist && (jobSnapshot.exists || normalizePhone(existing.memberPhone) !== input.memberPhone
      || cleanText(existing.memberName, 40) !== input.memberName || existing.lessonDate !== input.lessonDate)) {
      throw new AppError("INVALID_ARGUMENT", "기존 대기자 신원·자동 처리 이력을 먼저 확인하세요.");
    }
    if (promotingWaitlist && input.courseKind === "standard") {
      const { lessonDate } = input;
      // Read the other same-date waitlist rows so two promotions cannot take the same last seat.
      const [dayLectures, dayBookings, holders, dayRegistrations] = await Promise.all([
        transaction.get(db.collection("lectures").where("studioId", "==", staff.studioId).where("date", "==", lessonDate)),
        transaction.get(db.collection("bookings").where("studioId", "==", staff.studioId).where("lectureDate", "==", lessonDate)
          .where("ticketName", "in", [TICKET_NAME, "Team 강사레슨"])),
        transaction.get(db.collection("memberProfiles").where("studioId", "==", staff.studioId)
          .where("activeTicketNames", "array-contains", TICKET_NAME)),
        transaction.get(db.collection(REGISTRATIONS).where("lessonDate", "==", lessonDate)),
      ]);
      const rows = (snapshot: typeof dayLectures) => snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      const lectures = rows(dayLectures);
      const mayReserveInternal = staff.studioId === INTERNAL_ROSTER_POLICY.studioId && isProgramSaturday(lessonDate);
      const officialDates = mayReserveInternal ? officialStaffRoundDates(lessonDate) : [];
      const internalStaff = mayReserveInternal && isInternalStaffRound({ date: lessonDate }, lectures, officialDates)
        ? await loadInternalRosterStaff(staff.studioId, transaction) : null;
      const schedules = buildInstructorLessonScheduleSummaries({
        startDate: lessonDate, endDate: lessonDate, studioId: staff.studioId, now: Date.now(),
        lectures, bookings: rows(dayBookings),
        ticketHolders: rows(holders), registrations: rows(dayRegistrations)
          .filter(row => (row as Record<string, unknown>).studioId === staff.studioId),
        correctionRegistrations: rows(corrected),
        ...(internalStaff ? { promotionStaffIdentity: internalStaff } : {}),
      });
      const [schedule] = mayReserveInternal
        ? projectInstructorInternalRoster({ items: schedules, staff: internalStaff, lectures, officialDates })
        : schedules;
      const waitlist = schedule?.waitlist.filter(row => row.registrationId === registrationId);
      if (!schedule?.startAt || Date.parse(schedule.startAt) <= Date.now() || schedule.waitlistPromotionCapacity < 1
        || waitlist?.length !== 1 || waitlist[0].alreadyOnRoster) {
        throw new AppError("INVALID_ARGUMENT", "시작 전 정규 레슨의 잔여석과 기존 수강권·예약을 확인하세요. 대기 상태는 그대로입니다.");
      }
    }
    if (registrationSnapshot.exists && existingStatus !== "cancelled" && !promotingWaitlist) {
      assertSameRegistration(existing, input);
      return {
        duplicate: true,
        registrationId,
        status: existingStatus || "queued",
        ...(existing.intakeOnly === true ? { intakeOnly: true } : {}),
        ...(isInstructorLessonWaitlist(existing) ? { waitlistOnly: true } : {}),
      };
    }

    if (input.courseKind === "waitlist") {
      if (jobSnapshot.exists) throw new AppError("INVALID_ARGUMENT", "기존 발급 작업이 있는 건은 수강대기로 바꾸지 않습니다.");
      transaction.set(registrationRef, {
        registrationId, idempotencyKey: registrationId, studioId: staff.studioId,
        memberName: input.memberName, memberPhone: input.memberPhone, phoneLast4: input.memberPhone.slice(-4),
        lessonDate: input.lessonDate, ...instructorLessonWaitlistFields(now),
        source: { type: "archive_core_operator", sourceId: registrationId },
        createdBy: { staffId: staff.staffId, name: staff.name, email: staff.email || null },
        createdAt: now, updatedAt: now,
      });
      return { duplicate: false, registrationId, status: "waitlisted", waitlistOnly: true };
    }
    const waitlistHistory = promotingWaitlist ? { waitlistOnly: false,
      waitlistHistory: { registeredAt: existing.waitlistedAt || existing.createdAt, convertedAt: now,
      convertedByStaffId: staff.staffId, ...(fromRoster ? { conversionSource: "core_roster" } : {}) } } : {};

    if (input.courseKind === "team") {
      if (jobSnapshot.exists) throw new AppError("INVALID_ARGUMENT", "기존 발급 작업을 먼저 확인하세요.");
      const [dayRegistrations, dayLectures] = await Promise.all([
        transaction.get(db.collection(REGISTRATIONS).where("studioId", "==", staff.studioId)
          .where("lessonDate", "==", input.lessonDate)),
        transaction.get(db.collection("lectures").where("studioId", "==", staff.studioId)
          .where("date", "==", input.lessonDate)),
      ]);
      const conflictingIntake = dayRegistrations.docs.some(doc => {
        const row = doc.data();
        return !isInstructorLessonWaitlist(row) && !["cancelled", "canceled", "rejected"].includes(String(row.status || ""))
          && !sameInstructorCourse(row, input);
      });
      if (conflictingIntake || dayLectures.docs.some(doc => isInstructorLesson(doc.data()))) {
        throw new AppError("INVALID_ARGUMENT", "같은 날짜의 기존 강사레슨 일정·접수를 먼저 대조하세요.");
      }
      transaction.set(registrationRef, {
        registrationId, idempotencyKey: registrationId, studioId: staff.studioId,
        memberName: input.memberName, memberPhone: input.memberPhone,
        phoneLast4: input.memberPhone.slice(-4), lessonDate: input.lessonDate,
        paymentMethod: input.paymentMethod, ...teamIntakeFields(input),
        ...waitlistHistory,
        operatorChecks: { paymentConfirmed: true, seatConfirmed: true },
        source: { type: "archive_core_operator", sourceId: registrationId },
        createdBy: { staffId: staff.staffId, name: staff.name, email: staff.email || null },
        lastError: null, createdAt: now, updatedAt: now,
      });
      return { duplicate: false, registrationId, status: "action_required", intakeOnly: true };
    }

    const steps: Record<string, RegistrationStep> = {
      member: step("pending", "회원·등급 확인"),
      ticket: step("pending", `${TICKET_NAME} 발급`),
      bookings: fromRoster ? step("pending", "StudioMate 반배정·예약") : {
        ...step("not_required", "반배정·예약(수동)"),
        detail: "수강권 발급 후 운영자가 StudioMate에서 직접 처리",
      },
      eformsign: step("pending", "강사회원 가입서 판정"),
      memo: step("pending", "가입서 완료 메모"),
      confirmation: {
        ...step("pending", "예약확정 안내"),
        detail: fromRoster ? "StudioMate 두 세션 예약 확인 후 자동 1회 발송" : "수강권 발급 검증 후 승인 템플릿으로 자동 1회 발송",
      },
    };
    const source = {
      type: "archive_core_operator",
      sourceId: registrationId,
    };
    transaction.set(registrationRef, {
      registrationId,
      idempotencyKey: registrationId,
      studioId: staff.studioId,
      memberName: input.memberName,
      memberPhone: input.memberPhone,
      phoneLast4: input.memberPhone.slice(-4),
      lessonDate: input.lessonDate,
      paymentMethod: input.paymentMethod,
      courseKind: "standard",
      ...(fromRoster ? { bookingAutomation: "same_group_pair_v1", bookingDailyLimitAcknowledged } : {}),
      ...waitlistHistory,
      ticketName: TICKET_NAME,
      mode: "unresolved",
      status: "queued",
      operatorChecks: {
        paymentConfirmed: true,
        seatConfirmed: true,
      },
      steps,
      source,
      createdBy: {
        staffId: staff.staffId,
        name: staff.name,
        email: staff.email || null,
      },
      lastError: null,
      nextAction: "StudioMate 회원·등급 확인",
      createdAt: now,
      updatedAt: now,
    });
    transaction.set(
      jobRef,
      {
        jobId: registrationId,
        registrationId,
        studioId: staff.studioId,
        memberName: input.memberName,
        memberPhone: input.memberPhone,
        lessonDate: input.lessonDate,
        paymentMethod: input.paymentMethod,
        ticketName: TICKET_NAME,
        ...(fromRoster ? { bookingAutomation: "same_group_pair_v1", bookingDailyLimitAcknowledged } : {}),
        status: "pending",
        currentStep: "member",
        attempts: jobSnapshot.exists ? Number(jobSnapshot.data()?.attempts || 0) : 0,
        maxAttempts: 3,
        externalEffectStarted: false,
        createdAt: now,
        updatedAt: now,
      },
      { merge: true },
    );
    return { duplicate: false, registrationId, status: "queued" };
  });

  return {
    ok: true,
    ...result,
    phoneLast4: input.memberPhone.slice(-4),
    lessonDate: input.lessonDate,
  };
}

export async function getInstructorLessonRegistrationDashboardHandler(
  request: CallableRequest,
): Promise<Record<string, unknown>> {
  const staff = await manager(request);
  const requestedLimit = Math.max(1, Math.min(MAX_DASHBOARD_ITEMS, Number(request.data?.limit || 50)));
  const registrations = db.collection(REGISTRATIONS).where("studioId", "==", staff.studioId);
  const [snapshot, schedule] = await Promise.all([
    registrations.orderBy("updatedAt", "desc").limit(MAX_DASHBOARD_QUERY_ITEMS).get(),
    loadInstructorLessonSchedule(staff.studioId, true),
  ]);
  const productionRows = snapshot.docs
    .map((doc) => ({ id: doc.id, data: doc.data() }))
    .filter((item) => !isInstructorLessonSyntheticTest(item.data));
  const historical = await loadHistoricalDisplayProjection(productionRows, staff.studioId);
  const allItems = productionRows.map((item) => ({
    ...safeRegistration(item.id, item.data),
    ...(historical?.ids.has(item.id) ? { displayStatus: "historical_hold_completed" } : {}),
  }));
  const counts = buildInstructorLessonRegistrationCounts(
    productionRows.map((item) => item.data),
    DASHBOARD_STATUSES,
  );
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    counts,
    countsLimited: snapshot.size === MAX_DASHBOARD_QUERY_ITEMS,
    ...(historical && historical.ids.size ? {
      historicalHoldDisplay: { count: historical.ids.size, validUntil: new Date(historical.validUntil).toISOString() },
    } : {}),
    items: allItems.slice(0, requestedLimit),
    schedule,
  };
}

async function loadHistoricalDisplayProjection(
  rows: Array<{ id: string; data: Record<string, unknown> }>, studioId: string,
): Promise<{ ids: Set<string>; validUntil: number } | null> {
  if (!/^\d+$/.test(studioId)) return null;
  const candidates = rows.flatMap(row => {
    const order = historicalDisplayOrderNumber(row.id, row.data, studioId);
    return order ? [{ ...row, order }] : [];
  });
  if (!candidates.length || candidates.length > 40) return null;
  const orders = [...new Set(candidates.map(row => row.order))];
  if (orders.length > 4) return null;
  try {
    return await db.runTransaction(async tx => {
      const proofRef = db.doc(`instructorLessonReviewDisplayProofs/${studioId}`);
      const proof = readHistoricalDisplayProof((await tx.get(proofRef)).data(), studioId, Date.now());
      if (!proof) return null;
      const current = await tx.getAll(...candidates.map(row => db.doc(`${REGISTRATIONS}/${row.id}`)));
      const ledgers = await tx.getAll(...orders.map(order => db.doc(`imwebInstructorLessonOrders/imweb_${order}`)));
      const ledgerByOrder = new Map(ledgers.map((doc, index) => [orders[index], doc.data()]));
      const today = todayKst();
      const ids = new Set<string>();
      candidates.forEach((row, index) => {
        const ledger = ledgerByOrder.get(row.order);
        const latest = current[index].data();
        if (!ledger || !latest) return;
        const binding = historicalDisplayBinding(row.id, latest, ledger, studioId, today);
        if (binding && proof.bindings.has(binding)
          && historicalDisplayBinding(row.id, row.data, ledger, studioId, today) === binding) ids.add(row.id);
      });
      return Date.now() < proof.validUntil ? { ids, validUntil: proof.validUntil } : null;
    }, { readOnly: true });
  } catch {
    return null;
  }
}

async function loadInstructorLessonSchedule(studioId: string, includeInternal = false): Promise<Record<string, unknown>> {
  const { startDate, endDate } = instructorLessonScheduleDateRange();
  const withStaff = includeInternal && studioId === INTERNAL_ROSTER_POLICY.studioId && startDate <= "2027-12-31";
  const officialDates = withStaff ? officialStaffRoundDates(startDate) : [];
  const extraDates = officialDates.filter(date => date > endDate);
  const extraDateSet = new Set(extraDates);
  const lectures = db.collection("lectures").where("studioId", "==", studioId);
  const bookings = db.collection("bookings").where("studioId", "==", studioId)
    .where("ticketName", "in", [TICKET_NAME, "Team 강사레슨"]);
  const registrations = db.collection(REGISTRATIONS);
  // Read only the published Saturday dates beyond the existing dashboard window.
  const [lecturesSnapshot, bookingsSnapshot, holdersSnapshot, registrationsSnapshot, extraLectures, extraBookings,
    extraRegistrations, corrections, extraCorrections, staff] = await Promise.all([
    lectures.where("date", ">=", startDate).where("date", "<=", endDate).get(),
    bookings.where("lectureDate", ">=", startDate).where("lectureDate", "<=", endDate).get(),
    db
      .collection("memberProfiles")
      .where("studioId", "==", studioId)
      .where("activeTicketNames", "array-contains", TICKET_NAME)
      .get(),
    registrations.where("lessonDate", ">=", startDate).where("lessonDate", "<=", endDate).get(),
    extraDates.length ? lectures.where("date", "in", extraDates).get() : null,
    extraDates.length ? bookings.where("lectureDate", "in", extraDates).get() : null,
    extraDates.length ? registrations.where("lessonDate", "in", extraDates).get() : null,
    registrations.where("roundCorrection.toLessonDate", ">=", startDate).where("roundCorrection.toLessonDate", "<=", endDate)
      .limit(INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT).get(),
    extraDates.length ? registrations.where("roundCorrection.toLessonDate", "in", extraDates)
      .limit(INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT).get() : null,
    withStaff ? loadInternalRosterStaff(studioId) : null,
  ]);
  if (corrections.size >= INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT
    || (extraCorrections?.size ?? 0) >= INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT) {
    throw new AppError("INVALID_ARGUMENT", "회차 정정 내역을 모두 확인해야 합니다.");
  }
  const lectureRows = [...lecturesSnapshot.docs, ...(extraLectures?.docs || [])]
    .map((doc) => ({ id: doc.id, ...doc.data() }));
  const registrationRows = [...registrationsSnapshot.docs, ...(extraRegistrations?.docs || [])]
    .map((doc) => ({ id: doc.id, ...doc.data() } as Record<string, any>))
    .filter((item) => cleanText(item.studioId, 80) === studioId);
  const scheduleEnd = extraDates.at(-1) || endDate;
  const items = buildInstructorLessonScheduleSummaries({
    startDate,
    endDate: scheduleEnd,
    studioId,
    defaultCapacity: INSTRUCTOR_LESSON_DEFAULT_CAPACITY,
    officialDates,
    ...(staff ? { promotionStaffIdentity: staff } : {}),
    lectures: lectureRows,
    bookings: [...bookingsSnapshot.docs, ...(extraBookings?.docs || [])].map((doc) => ({ id: doc.id, ...doc.data() })),
    ticketHolders: holdersSnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    registrations: registrationRows,
    correctionRegistrations: [...corrections.docs, ...(extraCorrections?.docs || [])].map(doc => ({ id: doc.id, ...doc.data() })),
  }).filter(item => item.date <= endDate || extraDateSet.has(item.date)).map((item) => ({ ...item, roster: item.roster?.map((row) => {
    const registration = registrationRows.find((r) => row.registrationId === r.id);
    const cancellation = registration?.cancellation;
    return { ...row, canCancel: row.canCancel !== false && item.courseKind !== "team" && /^[1-9]\d{0,15}$/.test(row.memberId || "")
      && row.issuedTicketVerified === true
      && !cancellation && !cancellationBlocksRegistration(registration),
      ...(cancellation ? { cancellation: { jobId: cancellation.jobId, status: cancellation.status,
        lastError: cleanText(cancellation.lastError, 300) } } : {}) };
  }) }));
  return {
    startDate,
    endDate: scheduleEnd,
    defaultCapacity: INSTRUCTOR_LESSON_DEFAULT_CAPACITY,
    ...(withStaff && !staff ? { internalRosterStatus: "identity_unverified" } : {}),
    items: withStaff ? projectInstructorInternalRoster({ items, staff, lectures: lectureRows, officialDates }) : items,
  };
}

async function loadInternalRosterStaff(studioId: string, transaction?: Transaction) {
  const { staffId, memberId } = INTERNAL_ROSTER_POLICY;
  const memberFields = ["name", "studioId", "phone", "memberId", "studiomateMemberId"];
  const [staff, exact] = await (transaction || db).getAll(db.doc(`staffs/${staffId}`), db.doc(`memberProfiles/${memberId}`),
    { fieldMask: [...memberFields, "active", "role", "studiomateStaffId"] });
  if (!staff.exists) return null;
  // Excel profiles keep their document key even after a native member ID is verified.
  const aliasQuery = db.collection("memberProfiles").where("studiomateMemberId", "==", memberId)
    .select(...memberFields).limit(2);
  const linked = exact.exists ? null : await (transaction ? transaction.get(aliasQuery) : aliasQuery.get());
  return internalStaffIdentity(studioId, staff.data(), exact.data() || (linked?.size === 1 ? linked.docs[0].data() : undefined));
}

export async function operatorQueueInstructorLessonCancellationHandler(request: CallableRequest): Promise<Record<string, unknown>> {
  const staff = await manager(request);
  const input = parseInstructorCancellation(request.data, todayKst());
  const jobId = instructorCancellationId(staff.studioId, input.memberId, input.lessonDate);
  const cancellationRef = db.collection(INSTRUCTOR_CANCELLATIONS).doc(jobId);
  // A lost response must return the durable request, never mint another action.
  const prior = await cancellationRef.get();
  if (prior.exists) return { ok: true, jobId, status: prior.data()?.status, duplicate: true };
  const schedule = await loadInstructorLessonSchedule(staff.studioId);
  const rows = (schedule.items as any[]).filter((item) => item.date === input.lessonDate)
    .flatMap((item) => item.roster || []).filter((row: any) => row.memberId === input.memberId);
  if (rows.length !== 1 || rows[0].canCancel !== true
    || (input.registrationId && rows[0].registrationId !== input.registrationId)) {
    throw new AppError("INVALID_ARGUMENT", "현재 수강 명단의 정확한 회원을 다시 선택하세요.");
  }
  const observedRegistrationId = String(rows[0].registrationId || "");
  if (/^ilr_[a-f0-9]{24}$/.test(observedRegistrationId)) {
    const exactInput = { ...input, registrationId: observedRegistrationId };
    const [registration, issuance] = await Promise.all([db.doc(`${REGISTRATIONS}/${observedRegistrationId}`).get(),
      db.doc(`${STUDIOMATE_JOBS}/${observedRegistrationId}`).get()]);
    if (registration.data()?.source?.type === "imweb_paid_order") {
      const message = instructorCancellationNeedsManualRefund(registration.data(), issuance.data(), exactInput, staff.studioId)
        ? INSTRUCTOR_IMWEB_MANUAL_REFUND_MESSAGE
        : "아임웹 주문과 StudioMate 발급 내역을 먼저 대조하세요. 수강권이나 예약은 변경하지 않았습니다.";
      throw new AppError("INVALID_ARGUMENT", message);
    }
  }
  let profileRef = db.doc(`memberProfiles/${input.memberId}`);
  let profile = await profileRef.get();
  let issuedIdentityFallback = false;
  if (!profile.exists) {
    const linked = await db.collection("memberProfiles").where("studiomateMemberId", "==", input.memberId).limit(2).get();
    if (linked.size > 1) throw new AppError("INVALID_ARGUMENT", "원본 회원 ID가 여러 프로필에 연결되어 있습니다.");
    if (linked.size === 1) {
      profile = linked.docs[0]; profileRef = profile.ref;
    } else {
      const sourceId = rows[0].registrationId;
      if (!/^ilr_[a-f0-9]{24}$/.test(String(sourceId || ""))) {
        throw new AppError("INVALID_ARGUMENT", "원본 회원 ID 연결을 확인하세요.");
      }
      const source = (await db.doc(`${REGISTRATIONS}/${sourceId}`).get()).data() || {};
      const sourcePhone = normalizePhone(source.memberPhone);
      if (source.studioId !== staff.studioId || source.lessonDate !== input.lessonDate
        || source.memberName !== rows[0].memberName || !/^010\d{8}$/.test(sourcePhone)) {
        throw new AppError("INVALID_ARGUMENT", "접수 원본의 회원·회차 연결을 확인하세요.");
      }
      const matches = await db.collection("memberProfiles").where("phone", "==", sourcePhone).limit(2).get();
      if (matches.size !== 1 || !matches.docs[0].id.startsWith("excel_")) {
        throw new AppError("INVALID_ARGUMENT", "회원 전화번호로 원본 프로필 한 건을 확인할 수 없습니다.");
      }
      profile = matches.docs[0]; profileRef = profile.ref;
      issuedIdentityFallback = true;
    }
  }
  const person = profile.data() || {};
  const phone = normalizePhone(person.phone);
  const name = cleanText(person.name || person.memberName, 40);
  if (person.studioId !== staff.studioId || !/^010\d{8}$/.test(phone) || !name || name !== rows[0].memberName) {
    throw new AppError("INVALID_ARGUMENT", "명단과 원본 회원 이름·연락처를 확인하세요.");
  }
  const registrationId = instructorLessonRegistrationId(staff.studioId, phone, input.lessonDate);
  if (rows[0].registrationId && rows[0].registrationId !== registrationId) {
    throw new AppError("INVALID_ARGUMENT", "회원과 접수 원본 연결이 다릅니다.");
  }
  const registrationRef = db.doc(`${REGISTRATIONS}/${registrationId}`);
  const registrationJobRef = db.doc(`${STUDIOMATE_JOBS}/${registrationId}`);
  return db.runTransaction(async (tx) => {
    const eformRef = db.doc(`eformsignInstructorMemberJobs/${registrationId}`);
    const [existing, freshProfile, registration, job, eform, corrections] = await Promise.all([
      tx.get(cancellationRef), tx.get(profileRef), tx.get(registrationRef), tx.get(registrationJobRef), tx.get(eformRef),
      tx.get(db.collection(REGISTRATIONS).where("roundCorrection.toLessonDate", "==", input.lessonDate)
        .limit(INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT)),
    ]);
    if (existing.exists) return { ok: true, jobId, status: existing.data()?.status, duplicate: true };
    if (corrections.size >= INSTRUCTOR_ROUND_CORRECTION_QUERY_LIMIT || corrections.docs.some(doc => {
      const claim = instructorRoundCorrectionSeatClaim(doc.data());
      return claim?.studioId === staff.studioId && claim.toLessonDate === input.lessonDate && claim.memberId === input.memberId;
    })) {
      throw new AppError("INVALID_ARGUMENT", "회차를 정정한 수강권입니다. 연결된 수강권을 먼저 확인하세요.");
    }
    const current = freshProfile.data() || {};
    if (current.studioId !== staff.studioId || normalizePhone(current.phone) !== phone
      || cleanText(current.name || current.memberName, 40) !== name) throw new AppError("INVALID_ARGUMENT", "회원 원본이 변경됐습니다.");
    const r = registration.data() || {};
    if (r.source?.type === "imweb_paid_order") {
      const message = instructorCancellationNeedsManualRefund(r, job.data(), { ...input, registrationId }, staff.studioId)
        ? INSTRUCTOR_IMWEB_MANUAL_REFUND_MESSAGE
        : "아임웹 주문과 StudioMate 발급 내역을 먼저 대조하세요. 수강권이나 예약은 변경하지 않았습니다.";
      throw new AppError("INVALID_ARGUMENT", message);
    }

    if (registration.exists && (r.studioId !== staff.studioId || normalizePhone(r.memberPhone) !== phone
      || r.lessonDate !== input.lessonDate || cancellationBlocksRegistration(r))) {
      throw new AppError("INVALID_ARGUMENT", "접수 원본이나 취소 상태가 변경됐습니다.");
    }
    if (issuedIdentityFallback) {
      const issue = job.data() || {};
      const d = db.collection("memberProfiles");
      const [phoneMatches, conflictingLinks, nativeProfile] = await Promise.all([
        tx.get(d.where("phone", "==", phone).limit(2)),
        tx.get(d.where("studiomateMemberId", "==", input.memberId).limit(2)),
        tx.get(db.doc(`memberProfiles/${input.memberId}`)),
      ]);
      const ticketId = String(r.evidence?.ticketId || "");
      if (nativeProfile.exists || conflictingLinks.size !== 0 || phoneMatches.size !== 1
        || phoneMatches.docs[0].ref.path !== profileRef.path || current.studiomateMemberId
        || r.memberName !== name || !completedInstructorLessonIssuance(issue, r)
        || issue.registrationId !== registrationId || issue.studioId !== staff.studioId
        || issue.lessonDate !== input.lessonDate || issue.memberName !== name
        || String(issue.studiomateMemberId) !== input.memberId || !/^[1-9]\d*$/.test(ticketId)
        || String(issue.ticketId) !== ticketId) {
        throw new AppError("INVALID_ARGUMENT", "고유 회원 및 발급된 수강권의 원본 연결을 확인하세요.");
      }
      // This proof is scoped to this cancellation; do not change the global member linkage.
    }
    const candidateId = cleanText(r.evidence?.confirmationCandidateId, 160);
    const candidate = candidateId ? await tx.get(db.doc(`alimtalkCandidates/${candidateId}`)) : null;
    const recipientCandidates = await tx.get(db.collection("alimtalkCandidates").where("memberPhone", "==", phone).limit(501));
    if (recipientCandidates.size > 500) throw new AppError("INVALID_ARGUMENT", "기존 안내 원장을 모두 확인해야 합니다.");
    const affectedCandidates = recipientCandidates.docs.filter(doc => {
      const c = doc.data();
      return ["instructor_lesson_material", "instructor_lesson_confirmation"].includes(String(c.type))
        && c.studioId === staff.studioId && (c.sourceDate === input.lessonDate || c.payload?.lessonDate === input.lessonDate);
    });
    if (affectedCandidates.some(doc => doc.data().status === "processing")) {
      throw new AppError("INVALID_ARGUMENT", "해당일 강사레슨 안내가 발송 중입니다. 결과 확인 후 취소하세요.");
    }
    assertInstructorCancellationIdle(r, job.data(), candidate?.data());
    const finishedIssue = completedInstructorLessonIssuance(job.data(), r) ? job.data() : null;
    if (finishedIssue && (finishedIssue.registrationId !== registrationId || finishedIssue.studioId !== staff.studioId
      || String(finishedIssue.studiomateMemberId) !== input.memberId || finishedIssue.lessonDate !== input.lessonDate
      || (r.evidence?.ticketId && finishedIssue.ticketId && String(r.evidence.ticketId) !== String(finishedIssue.ticketId)))) {
      throw new AppError("INVALID_ARGUMENT", "완료된 수강권 발급 이력이 현재 회원과 일치하지 않습니다.");
    }
    if (["processing", "sending", "checking_completion"].includes(String(eform.data()?.status || ""))) {
      throw new AppError("INVALID_ARGUMENT", "가입서 발송이 실행 중입니다. 결과 확인 후 취소하세요.");
    }
    const memoId = cleanText(eform.data()?.profileMemoJobId, 160);
    const memo = memoId ? await tx.get(db.doc(`studiomateMemoWriteJobs/${memoId}`)) : null;
    if (memo?.data()?.status === "processing") throw new AppError("INVALID_ARGUMENT", "가입서 정보 반영 중입니다. 완료 후 취소하세요.");
    const memoJobs = await tx.get(db.collection("studiomateMemoWriteJobs").where("registrationId", "==", registrationId).limit(21));
    if (memoJobs.size > 20 || memoJobs.docs.some(doc => doc.data().source === "instructor_member_eformsign" && doc.data().status === "processing")) {
      throw new AppError("INVALID_ARGUMENT", "가입서 정보 반영 작업을 먼저 확인하세요.");
    }
    const now = nowTimestamp();
    tx.create(cancellationRef, { schemaVersion: 1, jobId, registrationId, studioId: staff.studioId,
      memberId: input.memberId, memberName: name, memberPhone: phone, profilePath: profileRef.path,
      lessonDate: input.lessonDate, ticketName: TICKET_NAME,
      expectedTicketId: cleanText(r.evidence?.ticketId || finishedIssue?.ticketId, 80) || null,
      reason: input.reason, status: "pending", externalEffectStarted: false,
      requestedBy: { staffId: staff.staffId, uid: staff.uid || "", name: staff.name },
      paymentRefundAllowed: false, createdAt: now, updatedAt: now });
    tx.set(registrationRef, { registrationId, studioId: staff.studioId, memberName: name, memberPhone: phone,
      lessonDate: input.lessonDate, ticketName: TICKET_NAME, status: "cancellation_pending",
      cancellation: { jobId, status: "pending", reason: input.reason, memberId: input.memberId }, nextAction: "StudioMate 수강권·예약 취소 확인 대기",
      updatedAt: now, ...(registration.exists ? {} : { createdAt: now, source: { type: "archive_core_cancellation", sourceId: jobId } }) }, { merge: true });
    if (job.exists && !finishedIssue) tx.update(registrationJobRef, { status: "cancelled", cancellationJobId: jobId, updatedAt: now });
    if (eform.exists && ["pending", "retry"].includes(String(eform.data()?.status || ""))) {
      tx.update(eformRef, { status: "cancelled", cancellationJobId: jobId, updatedAt: now });
    }
    if (memo?.exists && ["pending", "retry"].includes(String(memo.data()?.status))) {
      tx.update(memo.ref, { status: "cancelled", cancellationJobId: jobId, updatedAt: now });
    }
    for (const doc of memoJobs.docs) {
      if (doc.id !== memoId && doc.data().source === "instructor_member_eformsign" && ["pending", "retry"].includes(String(doc.data().status))) {
        tx.update(doc.ref, { status: "cancelled", cancellationJobId: jobId, updatedAt: now });
      }
    }
    if (candidate?.exists && ["queued", "pending"].includes(String(candidate.data()?.status))) {
      tx.update(candidate.ref, { status: "skipped", reasonCode: "instructor_lesson_cancellation_requested",
        lastError: "수강 취소 요청으로 미발송 안내 차단", updatedAt: now });
    }
    for (const doc of affectedCandidates) {
      if (doc.id === candidateId || !["candidate", "reviewed", "queued", "pending"].includes(String(doc.data().status))) continue;
      tx.update(doc.ref, { status: "skipped", reasonCode: "instructor_lesson_cancellation_requested",
        lastError: "수강 취소 요청으로 해당일 미발송 안내 차단", updatedAt: now });
    }
    return { ok: true, jobId, status: "pending", duplicate: false };
  });
}

export function instructorLessonRegistrationId(studioId: string, phone: string, lessonDate: string): string {
  return `ilr_${createHash("sha256")
    .update(`${cleanText(studioId, 80)}|${normalizePhone(phone)}|${cleanText(lessonDate, 10)}`)
    .digest("hex")
    .slice(0, 24)}`;
}

export function parseRegistrationInput(data: unknown): RegistrationInput {
  const value = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const memberName = cleanText(value.memberName, 40);
  const memberPhone = normalizePhone(value.memberPhone);
  const lessonDate = cleanText(value.lessonDate, 10);
  const paymentMethod = cleanText(value.paymentMethod, 20);
  if (memberName.length < 2) throw new AppError("INVALID_ARGUMENT", "강사 이름을 두 글자 이상 입력하세요.");
  if (!/^010\d{8}$/.test(memberPhone)) throw new AppError("INVALID_ARGUMENT", "010 휴대폰번호 11자리를 입력하세요.");
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(lessonDate) || Number.isNaN(Date.parse(`${lessonDate}T00:00:00+09:00`))) {
    throw new AppError("INVALID_ARGUMENT", "강사레슨 수강일을 확인하세요.");
  }
  const course = parseInstructorCourseInput(value);
  if (course.courseKind === "waitlist") {
    if ((paymentMethod && paymentMethod !== "none") || (value.paymentConfirmed !== undefined && value.paymentConfirmed !== false)
      || (value.seatConfirmed !== undefined && value.seatConfirmed !== false)
      || new Date(`${lessonDate}T00:00:00Z`).toISOString().slice(0, 10) !== lessonDate || lessonDate < todayKst()) {
      throw new AppError("INVALID_ARGUMENT", "수강대기는 오늘 이후 일정에 미입금·좌석 미확정으로만 접수합니다.");
    }
    return { memberName, memberPhone, lessonDate, paymentMethod: "none", paymentConfirmed: false, seatConfirmed: false, ...course };
  }
  if (!isPaymentMethod(paymentMethod)) {
    throw new AppError("INVALID_ARGUMENT", "StudioMate에 기록할 결제수단을 선택하세요.");
  }
  if (value.paymentConfirmed !== true || value.seatConfirmed !== true) {
    throw new AppError("INVALID_ARGUMENT", "입금과 수강 접수를 확인한 뒤 등록을 확정하세요.");
  }
  if (course.courseKind === "team" && (new Date(`${lessonDate}T00:00:00Z`).toISOString().slice(0, 10) !== lessonDate
    || lessonDate < todayKst())) {
    throw new AppError("INVALID_ARGUMENT", "팀레슨 수강일은 오늘 이후의 유효한 날짜여야 합니다.");
  }
  return { memberName, memberPhone, lessonDate, paymentMethod, paymentConfirmed: true, seatConfirmed: true,
    ...course };
}

function safeRegistration(id: string, data: Record<string, unknown>): Record<string, unknown> {
  const steps =
    data.steps && typeof data.steps === "object"
      ? Object.fromEntries(
          Object.entries(data.steps as Record<string, unknown>).map(([key, value]) => [key, safeStep(value)]),
        )
      : {};
  const phoneLast4 = cleanText(data.phoneLast4, 4) || normalizePhone(data.memberPhone).slice(-4);
  return {
    registrationId: id,
    memberName: cleanText(data.memberName, 40),
    phoneLast4,
    lessonDate: cleanText(data.lessonDate, 10),
    paymentMethod: cleanText(data.paymentMethod, 20),
    ...(isInstructorLessonWaitlist(data) ? { courseKind: "waitlist", waitlistOnly: true,
      waitlistedAt: timestampIso(data.waitlistedAt || data.createdAt) } : {}),
    ticketName: cleanText(data.ticketName, 80),
    ...(data.courseKind === "team" ? { courseKind: "team", intakeOnly: data.intakeOnly === true,
      teamFulfillmentStarted: Boolean(data.teamFulfillment && typeof data.teamFulfillment === "object"
        && (data.teamFulfillment as any).approval?.scope === "six_existing_20261120_team_registrations_member_ticket_signup_confirmation"),
      lessonTime: cleanText(data.lessonTime, 5), lessonTopic: cleanText(data.lessonTopic, 100),
      paymentAmount: data.paymentAmount } : {}),
    mode: cleanText(data.mode, 40),
    status: cleanText(data.status, 40),
    nativeRosterSynchronized: (data.nativeRosterReconciliation as { status?: string } | undefined)?.status === "confirmed_existing",
    ...(data.bookingAutomation === "same_group_pair_v1" ? { pairedBookingRequired: true,
      pairedBookingGroup: hasVerifiedPairedInstructorBooking(data) ? (data.nativeBooking as { group: string }).group : null } : {}),
    nextAction: cleanText(data.nextAction, 160),
    lastError: cleanText(data.lastError, 300),
    steps,
    evidence: safeEvidence(data.evidence),
    cancellation: data.cancellation ? { jobId: cleanText((data.cancellation as any).jobId, 80),
      status: cleanText((data.cancellation as any).status, 40), lastError: cleanText((data.cancellation as any).lastError, 300) } : null,
    createdAt: timestampIso(data.createdAt),
    updatedAt: timestampIso(data.updatedAt),
  };
}

function safeStep(value: unknown): Record<string, unknown> {
  const data = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    status: cleanText(data.status, 40),
    label: cleanText(data.label, 80),
    detail: cleanText(data.detail, 200),
    updatedAt: timestampIso(data.updatedAt),
  };
}

function safeEvidence(value: unknown): Record<string, unknown> {
  const data = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    studiomateMemberId: cleanText(data.studiomateMemberId, 80),
    ticketId: cleanText(data.ticketId, 80),
    bookingIds: Array.isArray(data.bookingIds)
      ? data.bookingIds
          .map((item) => cleanText(item, 80))
          .filter(Boolean)
          .slice(0, 10)
      : [],
    eformsignDocumentId: cleanText(data.eformsignDocumentId, 160),
    confirmationCandidateId: cleanText(data.confirmationCandidateId, 160),
    confirmationManagementNumber: cleanText(data.confirmationManagementNumber, 160),
    confirmationSolapiMessageId: cleanText(data.confirmationSolapiMessageId, 160),
  };
}

function assertSameRegistration(existing: Record<string, unknown>, input: RegistrationInput): void {
  if (
    cleanText(existing.memberName, 40) !== input.memberName ||
    normalizePhone(existing.memberPhone) !== input.memberPhone ||
    cleanText(existing.lessonDate, 10) !== input.lessonDate ||
    cleanText(existing.paymentMethod, 20) !== input.paymentMethod || !sameInstructorCourse(existing, input)
  ) {
    throw new AppError("INVALID_ARGUMENT", "같은 중복키의 등록 정보가 다릅니다. 기존 건을 먼저 확인하세요.");
  }
}

function isPaymentMethod(value: string): value is RegistrationInput["paymentMethod"] {
  return ["card", "cash", "wiretransfer"].includes(value);
}

function step(status: RegistrationStepStatus, label: string): RegistrationStep {
  return { status, label, detail: null };
}

async function manager(request: CallableRequest): Promise<StaffDoc> {
  const staff = await requireStaff(request);
  requireManager(staff);
  return staff;
}

function normalizePhone(value: unknown): string {
  const digits = String(value || "").replace(/\D/g, "");
  return /^8210\d{8}$/.test(digits) ? `0${digits.slice(2)}` : digits;
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value || "")
    .trim()
    .slice(0, maxLength);
}

function timestampIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  const data = value as { seconds?: number; _seconds?: number };
  const seconds = Number(data.seconds ?? data._seconds);
  if (Number.isFinite(seconds)) return new Date(seconds * 1000).toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}
