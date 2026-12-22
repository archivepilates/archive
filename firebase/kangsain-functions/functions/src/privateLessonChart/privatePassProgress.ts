import { createHash } from "node:crypto";
import type { BookingDoc } from "../types/models";

export type PassBooking = BookingDoc & {
  sourceBookingId?: string;
  emergencySource?: string;
  emergencyImportHash?: string;
  privatePass?: { key: string; total: number; remaining: number; binding: string } | null;
  privatePassRound?: { source: string; round: number } | null;
  privatePassObservedAt?: BookingDoc["syncedAt"];
};

// Only teacher views receive the display fields. A pass key, member ID or
// balance must never become a chart identity, signature or dispatch key.
export function privatePassProgress(booking: PassBooking) {
  const pass = booking.privatePass;
  if (!pass || booking.emergencySource !== "studiomate_reservation_excel" ||
      !["private", "semi_private"].includes(booking.lessonType || "") ||
      booking.appStatus !== "reserved" || booking.supersededByBookingId ||
      booking.sourceBookingId !== booking.bookingId || booking.sessionOrder?.counted === false ||
      ![booking.studioId, booking.memberId, booking.bookingId].every(id => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))) ||
      !/^[a-f0-9]{64}$/.test(pass.key) || !Number.isSafeInteger(pass.total) || pass.total < 1 ||
      !Number.isSafeInteger(pass.remaining) || pass.remaining < 0 || pass.remaining > pass.total) return null;
  const binding = [Number(booking.studioId), Number(booking.memberId), Number(booking.bookingId),
    pass.key, pass.total, pass.remaining];
  if (createHash("sha256").update(JSON.stringify(binding)).digest("hex") !== pass.binding) return null;
  const cache = booking.privatePassRound;
  const round = cache && booking.emergencyImportHash && cache.source === booking.emergencyImportHash &&
    booking.sessionOrder?.counted === true && Number.isSafeInteger(cache.round) &&
    cache.round > 0 && cache.round <= pass.total ? cache.round : null;
  return {
    total: pass.total,
    remaining: pass.remaining,
    round,
    planned: booking.attendanceStatus !== "attended",
    observedAt: (booking.privatePassObservedAt || booking.syncedAt)?.toDate?.().toISOString() ?? null,
  };
}
