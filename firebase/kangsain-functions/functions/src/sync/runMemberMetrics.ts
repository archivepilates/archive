import { logger } from "firebase-functions";
import { db } from "../config/firebase";
import { DelegatedGoogleClient } from "../google/delegatedGoogleClient";
import { freshMetricRows, mergeMetricRows, metricMonths, nextMonth, summarizeBookingMemberMetric, ticketMemberCounts } from "./businessMemberMetricRules";

const sheet = "1yEU2lDM_hTKQ-qT8UNj1PsiL7fsBwAgkzsKOzfXVsKg";
const source = sheet + "/월별 유효회원";
const fields = ["수강권보유회원수", "예약이용회원수", "출석회원수"];
type Row = FirebaseFirestore.DocumentData;

export async function computeMetrics(snapshot: Row, now: string) {
  const months = metricMonths(snapshot, new Date(now).toLocaleDateString("sv-SE", {timeZone:"Asia/Seoul"}).slice(0, 7));
  const google = new DelegatedGoogleClient(["https://www.googleapis.com/auth/spreadsheets.readonly"]);
  const result = await google.request<{values: unknown[][]}>("https://sheets.googleapis.com/v4/spreadsheets/" + sheet +
    "/values/" + encodeURIComponent("'월별 유효회원'!A1:C1000") + "?valueRenderOption=UNFORMATTED_VALUE");
  const counts = ticketMemberCounts(result.values, months);
  const rows = [];
  for (const month of months) {
    const docs = await db.collection("bookings").where("lectureDate", ">=", month + "-01")
      .where("lectureDate", "<", nextMonth(month)).select(
        "id","bookingId","canonicalBookingKey","bookingCanonicalKey","memberId","studioMateMemberId",
        "memberPhone","phone","memberName","name","lectureDate","startTime","lectureStartTime","time",
        "lectureStartAt","startsAt","startAt","staffId","staffName","title","lessonTitle","ticketName",
        "appStatus","attendanceStatus","status","sourceStatus","importStatus","syncStatus","excludedReason",
        "supersededBy","canonicalStatus","lessonType","classType","ticketClassType","memo","updatedAt","importedAt","syncedAt"
      ).get();
    if (docs.empty) throw Error("Booking source missing");
    const bookings = docs.docs.map(d => {
      const row: Row = {id: d.id, ...d.data()};
      for (const key of ["lectureStartAt","startsAt","startAt","updatedAt","importedAt","syncedAt"]) {
        if (row[key]?.toDate) row[key] = row[key].toDate().toISOString();
      }
      return row;
    });
    rows.push({...summarizeBookingMemberMetric(month, bookings, counts.get(month)!),
      집계시각: now, 집계상태: "complete", 수강권원천: source,
      수강권산출기준: "정산 시트 월별 유효회원 수와 전화번호 고유회원 목록 일치 검증"});
  }
  return rows;
}

export function metricPatch(current: Row, rows: Row[], now: string, slot: number) {
  if (Date.parse(current.memberMetricsUpdatedAt || "") >= slot) return null;
  const fresh = freshMetricRows(current.월별회원지표, rows);
  if (fresh.length !== rows.length || !fresh.length) return null;
  return {월별회원지표: mergeMetricRows(current.월별회원지표, fresh),
    memberMetricsUpdatedAt: now, memberMetricsSource: source};
}

export function dailySlot(slot: number, now: number) {
  if (!Number.isFinite(slot) || slot > now || now - slot >= 30 * 60000) return false;
  return new Date(slot + 9 * 3600000).toISOString().slice(11,16) === "23:30";
}

// Off-cycle invocations compare aggregates only. The 23:30 slot commits at most once.
export async function runMemberMetrics(slot: number) {
  const now = new Date().toISOString();
  const ref = db.doc("dashboardSnapshots/current");
  const before = (await ref.get()).data();
  if (!before) throw Error("Dashboard missing");
  const apply = dailySlot(slot, Date.parse(now));
  if (apply && Date.parse(before.memberMetricsUpdatedAt || "") >= slot) return;
  const rows = await computeMetrics(before, now);
  if (!apply) {
    logger.info("Member metrics preview", {rows: rows.map(({수강권원천, 수강권산출기준, 산출기준, 집계시각, ...counts}) => counts)});
    return;
  }
  const wrote = await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!current || !dailySlot(slot, Date.now())) throw Error("Dashboard unavailable or stale slot");
    const patch = metricPatch(current, rows, now, slot);
    if (!patch) return false;
    tx.update(ref, patch);
    return true;
  });
  if (wrote) {
    const saved: Row[] = (await ref.get()).get("월별회원지표") || [];
    for (const row of rows) {
      const matches = saved.filter(r => r.월 === row.월 && r.집계시각 === now);
      if (matches.length !== 1 || fields.some(key => matches[0][key] !== (row as Row)[key])) {
        throw Error("Dashboard member metric readback mismatch");
      }
    }
  }
  logger.info("Member metrics completed", {wrote, months: rows.map(r => r.월)});
}
