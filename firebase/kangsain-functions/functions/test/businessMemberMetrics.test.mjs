import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {summarizeBookingMemberMetric as manual} from "../../../../scripts/sync-archive-dashboard-db-export.mjs";
import * as local from "../../../../scripts/lib/business-member-metrics.mjs";

const require = createRequire(import.meta.url);
const cloud = require("../src/sync/businessMemberMetricRules.ts");
const {dailySlot, metricPatch} = require("../src/sync/runMemberMetrics.ts");
const month = "2030-01";
const day = "2030-01-01";
const now = day + "T23:31:00+09:00";
const slot = Date.parse(day + "T23:30:00+09:00");

test("same booking identity, attendance, exclusions and counters as the manual export", () => {
  const base = {memberId:"A", lectureDate:day, appStatus:"reserved", startTime:"09:00"};
  const rows = [base, {...base, attendanceStatus:"attended"}, {...base, memberId:"B", title:"강사레슨"},
    {...base,memberId:"C", attendanceStatus:"absent"}, {...base, memberId:"D", appStatus:"cancelled"},
    {...base,memberId:"E", supersededBy:"duplicate"}, {...base,memberId:"F", appStatus:"wait"}];
  assert.deepEqual(cloud.summarizeBookingMemberMetric(month, rows, 2), manual(month, rows, 2));
});

test("sheet validation cannot invent counts for empty, repeated or inconsistent groups", () => {
  const headers = ["기준월","회원수","회원목록"];
  const row = [month,1,"010-0000-0000"];
  for (const rows of [[],[headers],[headers,row,row],[headers,[month,2,row[2]]]]) {
    assert.throws(() => cloud.ticketMemberCounts(rows, [month]));
  }
  assert.deepEqual(cloud.ticketMemberCounts([headers,row],[month]), local.ticketMemberCounts([headers,row],[month]));
  const snapshot = { summary:[{월:"2029-01"}, {월:"2030-02"}] };
  assert.deepEqual(cloud.metricMonths(snapshot,month),local.metricMonths(snapshot,month));
});

test("only the KST night slot, not an ad hoc preview or stale replay, may publish", () => {
  assert.ok(dailySlot(slot,slot + 10000));
  assert.ok(!dailySlot(slot,slot+1800000));
  assert.ok(!dailySlot(slot-60000,slot));
  assert.ok(!dailySlot(NaN,slot));
});
test("only the three metrics fields change, with no late overwrite or same slot replay", () => {
  const rows = [{월:month, 집계시각: now}];
  const h = {월:"2029-04"};
  const patch = metricPatch({revenue:9,월별회원지표:[h]}, rows, now, slot);
  assert.deepEqual(Object.keys(patch).sort(), ["memberMetricsUpdatedAt","memberMetricsSource","월별회원지표"].sort());
  assert.deepEqual(patch.월별회원지표,[h,...rows]);
  assert.equal(metricPatch(patch,rows,now,slot),null);
  assert.equal(metricPatch({월별회원지표:[{월:month, 집계시각:"2031-01-01"}]},rows,now,slot),null);
});
