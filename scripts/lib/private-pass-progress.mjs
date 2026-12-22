import { createHash } from "node:crypto";

function integer(value) {
  // A numeric column with empty cells can come back from pandas as "3.0".
  const text = String(value ?? "").replace(/\.0$/, "");
  return /^(0|[1-9]\d*)$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;
}

const digest = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

// The reservation list alone does not prove ownership. Keep the second
// source in memory only, including any duplicate/ambiguous issue IDs.
export function privatePassOwners(inventory) {
  const owners = new Map();
  if (!inventory?.coverage?.complete ||
      !["single_page_observed", "all_pages_rechecked"].includes(inventory.coverage.stabilityCheck)) return owners;
  for (const profile of inventory.profiles) {
    for (const ticket of profile.activeTickets) {
      const issue = integer(ticket.userTicketId);
      if (!issue) continue;
      const valid = !owners.has(issue) && ticket.sourceClass === "P" && ticket.type === "T" &&
        ticket.shared === false && ticket.ownerVerified === true && ticket.remainingCount !== null;
      owners.set(issue, valid ? { member: integer(profile.memberId), studio: integer(profile.studioId),
        product: integer(ticket.productId), remaining: ticket.remainingCount } : null);
    }
  }
  return owners;
}

export function privatePassColumn(booking, owners) {
  const pass = booking.user_ticket;
  const member = integer(booking.member?.id);
  const issue = integer(booking.user_ticket_id);
  const product = integer(booking.ticket_id);
  const id = integer(booking.id);
  const studio = integer(booking.studio_id);
  const owner = owners?.get(issue);
  const total = integer(pass?.max_coupon);
  const remaining = integer(pass?.remaining_coupon);
  if (!total || remaining === null || remaining > total ||
      (pass.ticket?.available_class_type != null && pass.ticket.available_class_type !== "P")) return "";
  if (owners) {
    if (!owner || owner.member !== member || owner.studio !== studio || owner.product !== product ||
        owner.remaining !== remaining) return "";
  } else if (integer(pass.member_id) !== member || ![false, 0].includes(pass.is_shared) ||
             pass.ticket?.available_class_type !== "P") return "";
  if (!member || !issue || !id || !studio || booking.deleted_at ||
      booking.lecture?.course?.type !== "P" || pass?.ticket?.type !== "T" ||
      !product || integer(pass.ticket_id) !== product || integer(pass.ticket.id) !== product ||
      (pass.is_shared != null && pass.is_shared !== false && integer(pass.is_shared) !== 0) ||
      integer(pass.id) !== issue ||
      [booking.member_id, pass.member_id, pass.member?.id].some(x => x != null && integer(x) !== member) ||
      [pass.studio_id, booking.lecture?.studio_id].some(x => x != null && integer(x) !== studio)) return "";
  const key = digest("private-pass-v2", studio, member, issue);
  return key + ":" + digest(studio, member, id, key, integer(pass.max_coupon), integer(pass.remaining_coupon));
}

// Check the complete traversal across pages before persisting any hint. An
// issue used by multiple attendees is not an individual progress counter.
export function trackPrivatePassUse(index, booking, row) {
  const issue = integer(booking.user_ticket_id);
  if (!issue) return;
  const member = integer(booking.member?.id);
  const prior = index.get(issue);
  const fingerprint = JSON.stringify([booking.studio_id, booking.ticket_id, booking.user_ticket?.max_coupon,
    booking.user_ticket?.remaining_coupon]);
  if (!prior) index.set(issue, { member, fingerprint, rows: [row] });
  else if (!member || prior.member !== member || prior.fingerprint !== fingerprint) {
    for (const seen of prior.rows) seen.프라이빗발급키 = "";
    prior.member = null;
    prior.rows = [];
    row.프라이빗발급키 = "";
  } else prior.rows.push(row);
}

export function readPrivatePass(row, booking) {
  const id = integer(row.예약ID);
  const member = integer(booking.memberId);
  const studio = integer(booking.studioId);
  const total = integer(row.수강권전체횟수);
  const remaining = integer(row.수강권잔여횟수);
  const [key, check, extra] = String(row.프라이빗발급키 || "").split(":");
  if (!id || !member || !studio || String(id) !== booking.bookingId || extra !== undefined ||
      !["private", "semi_private"].includes(booking.lessonType) ||
      !/^[a-f0-9]{64}$/.test(key) || check !== digest(studio, member, id, key, total, remaining) ||
      !total || remaining === null || remaining > total) return null;
  return { key, total, remaining, binding: check };
}

export function verifiedPass(booking) {
  const pass = booking.privatePass;
  if (booking.emergencySource !== "studiomate_reservation_excel" ||
      !["private", "semi_private"].includes(booking.lessonType) ||
      !integer(booking.memberId) || !integer(booking.bookingId) || !booking.emergencyImportHash ||
      booking.sourceBookingId !== booking.bookingId || booking.supersededByBookingId ||
      !/^[a-f0-9]{64}$/.test(pass?.key) ||
      !Number.isSafeInteger(pass.total) || pass.total < 1 ||
      !Number.isSafeInteger(pass.remaining) || pass.remaining < 0 || pass.remaining > pass.total ||
      pass.binding !== digest(integer(booking.studioId), integer(booking.memberId), integer(booking.bookingId),
        pass.key, pass.total, pass.remaining)) return null;
  return pass;
}

// Only canonical attendance advances confirmed progress. Future bookings
// receive a separate projection, never a deduction. A missing prefix must
// not turn the first visible class of an existing pass into session one.
export function passRounds(ordered) {
  const groups = new Map();
  const rounds = new Map();
  const uncertainFrom = new Map();
  for (const row of ordered) {
    if (row.memberId && row.status === "reserved" && (!row.pass || row.passConflict || !row.startsAt)) {
      uncertainFrom.set(row.memberId, Math.min(uncertainFrom.get(row.memberId) ?? Infinity, row.startsAt || 0));
    }
    if (!row.pass || !row.memberId || !row.startsAt) continue;
    const key = row.memberId + ":" + row.pass.key;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const group of groups.values()) {
    const { total } = group[0].pass;
    const latest = Math.max(...group.map(row => row.syncedAt));
    const balances = new Set(group.filter(row => row.syncedAt === latest).map(row => row.pass.remaining));
    if (!latest || balances.size !== 1 || group.some(row => row.pass.total !== total || row.passConflict) ||
        new Set(group.map(row => row.startsAt)).size !== group.length ||
        new Set(group.map(row => row.bookingId)).size !== group.length) continue;
    const attended = group.filter(row => row.status === "attended");
    const upcoming = group.filter(row => row.status === "reserved");
    if (attended.length !== total - [...balances][0]) continue;
    for (const [index, row] of [...attended, ...upcoming].entries()) {
      if (index >= total) break;
      if (row.status === "reserved" && row.startsAt >= (uncertainFrom.get(row.memberId) ?? Infinity)) continue;
      rounds.set(row.bookingId, index + 1);
    }
  }
  return rounds;
}
