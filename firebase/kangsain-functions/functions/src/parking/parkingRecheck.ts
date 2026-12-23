import { formatDateKst } from "../utils/date";
import { normalizeParkingCarNumber, parkingCarLast4, validParkingCarNumber } from "./instructorLessonParkingContract";
import { PARKING_APPLY_AFTER_START_MINUTES } from "./parkingDiscountPolicy";

type RecordData = FirebaseFirestore.DocumentData;

// Only terminal, search-only results qualify. An ambiguous lookup or any
// discount attempt must never be turned into another application.
export function confirmedParkingAbsence(job: RecordData): boolean {
  const result = job.result;
  const plate = normalizeParkingCarNumber(job.expectedCarNumber);
  if (job.status !== "manual_review" || job.dryRun !== false || job.manualParkingRecovery ||
      job.attempts !== 1 || !["core_parking_manual_run", "core_parking_scheduler"].includes(job.source) ||
      !["staff", "member"].includes(job.ownerType) || !validParkingCarNumber(plate) ||
      normalizeParkingCarNumber(job.carNumber) !== plate || job.carNumberLast4 !== parkingCarLast4(plate) ||
      result?.carNumberLast4 !== job.carNumberLast4 || !Array.isArray(result.metrics) ||
      Object.keys(result).some(key => !["carNumberLast4", "metrics", "totalMs", "candidates"].includes(key))) return false;

  const searches = result.metrics.filter((metric: RecordData) => metric?.name === "car_search");
  if (!searches.length || result.metrics.some((metric: RecordData) => !["login", "car_search"].includes(metric?.name)) ||
      searches.slice(0, -1).some((search: RecordData) => search.count !== 0)) return false;
  const count = searches.at(-1).count;
  if (job.reason === "no_entry") return count === 0 && !result.candidates;
  return job.reason === `${job.ownerType}_vehicle_not_in_parking` &&
    Array.isArray(result.candidates) && count > 0 && count === result.candidates.length &&
    result.candidates.every((candidate: RecordData) => {
      const other = normalizeParkingCarNumber(candidate?.carNumber);
      return validParkingCarNumber(other) && other !== plate && parkingCarLast4(other) === job.carNumberLast4;
    });
}

export function canRecheckParking(previous: RecordData, next: RecordData, vehicle: RecordData, nowMs: number): boolean {
  if (!confirmedParkingAbsence(previous) || !vehicle || !next.vehicleId || next.dryRun !== false) return false;
  const ownerKey = previous.ownerType === "staff" ? "staffId" : "memberId";
  const start = next.lectureStartAt?.toMillis?.();
  const before = previous.lectureStartAt?.toMillis?.();
  const completed = previous.completedAt?.toMillis?.();
  const due = start + PARKING_APPLY_AFTER_START_MINUTES * 60_000;
  const plate = normalizeParkingCarNumber(previous.expectedCarNumber);
  return Boolean(before && start && completed && before < start && before < completed && completed < due && due <= nowMs &&
    next.lessonDate === formatDateKst(new Date(nowMs)) && next.lessonDate === previous.lessonDate &&
    next.lessonDate === formatDateKst(new Date(start)) && next.lessonDate === formatDateKst(new Date(before)) &&
    previous.bookingId && next.bookingId && previous.bookingId !== next.bookingId &&
    previous.lectureId && next.lectureId && previous.lectureId !== next.lectureId &&
    previous.studioId && previous.studioId === next.studioId && vehicle.studioId === next.studioId &&
    previous.ownerType === next.ownerType && vehicle.ownerType === next.ownerType &&
    previous[ownerKey] && previous[ownerKey] === next[ownerKey] && next[ownerKey] === vehicle[ownerKey] &&
    vehicle.status === "active" && vehicle.vehicleId === next.vehicleId &&
    (!previous.vehicleId || previous.vehicleId === next.vehicleId) && (!vehicle.validDate || vehicle.validDate === next.lessonDate) &&
    normalizeParkingCarNumber(vehicle.carNumber) === plate && next.carNumber === vehicle.carNumber &&
    next.expectedCarNumber === next.carNumber && next.carNumberLast4 === parkingCarLast4(plate));
}
