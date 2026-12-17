import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { candidateCreatedAfterLongAbsenceCutover, longAbsenceHoldingCutover, longAbsenceMaintenanceCutover, selectLongAbsenceAfterCutover,
  LONG_ABSENCE_HOLDING_ACTIVATION as policy } from "../lib/long-absence-holding-activation.mjs";

const now = Date.parse("2026-12-09T10:40:00.000Z");
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "long-absence-activation-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = path.join(dir, "automation", "state");
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  return { dir, state, file: path.join(state, "long-absence-native-holding.json") };
}
const row = at => ({ policy, activatedAt: new Date(at).toISOString() });

test("only an exact owner-private, non-future activation enables the existing sidecar", t => {
  const { dir, file } = fixture(t);
  assert.equal(longAbsenceHoldingCutover(now, dir), null);
  fs.writeFileSync(file, JSON.stringify(row(now - 1)), { mode: 0o600 });
  assert.equal(longAbsenceHoldingCutover(now, dir), now - 1);
  fs.writeFileSync(file, JSON.stringify(row(now + 1)));
  assert.equal(longAbsenceHoldingCutover(now, dir), null);
  fs.writeFileSync(file, JSON.stringify({ ...row(now - 1), temporary: true }));
  assert.equal(longAbsenceHoldingCutover(now, dir), null);
  fs.writeFileSync(file, JSON.stringify(row(now - 1)));
  fs.chmodSync(file, 0o644);
  assert.equal(longAbsenceHoldingCutover(now, dir), null);
});

test("rollout never follows untrusted file or directory aliases", t => {
  const { dir, state, file } = fixture(t);
  const external = path.join(dir, "other.json");
  fs.writeFileSync(external, JSON.stringify(row(now)), { mode: 0o600 });
  fs.symlinkSync(external, file);
  assert.equal(longAbsenceHoldingCutover(now, dir), null);
  fs.unlinkSync(file);
  fs.renameSync(state, state + "-renamed");
  fs.symlinkSync(state + "-renamed", state);
  assert.equal(longAbsenceHoldingCutover(now, dir), null);
});

test("pre-activation and malformed candidates cannot be picked for dispatch", () => {
  const candidate = value => ({ createdAt: { toMillis: () => value } });
  assert.equal(candidateCreatedAfterLongAbsenceCutover(candidate(now + 1), now), true);
  assert.equal(candidateCreatedAfterLongAbsenceCutover(candidate(now - 1), now), false);
  assert.equal(candidateCreatedAfterLongAbsenceCutover(candidate(now), null), false);
  assert.equal(candidateCreatedAfterLongAbsenceCutover(candidate("invalid"), now), false);
  assert.equal(candidateCreatedAfterLongAbsenceCutover({ createdAt: {} }, now), false);
  assert.equal(candidateCreatedAfterLongAbsenceCutover({ createdAt: { toMillis: () => { throw Error(); } } }, now), false);
});

test("scan past whole pre-cutover pages without modifying rows or exceeding four candidates", async () => {
  const rows = Array.from({ length: 56 }, (_, id) => ({ id, data: () => ({ createdAt: { toMillis: () => id < 50 ? now - 1 : now } }) }));
  const cursors = [];
  const query = (offset = 0) => ({
    startAfter: row => query(rows.indexOf(row) + 1),
    limit: limit => ({ get: async () => { cursors.push(offset); return { docs: rows.slice(offset, offset + limit) }; } }),
  });
  const result = await selectLongAbsenceAfterCutover(query(), { cutover: now });
  assert.deepEqual(cursors, [0, 25, 50]);
  assert.deepEqual(result.picked.map(row => row.id), [50, 51, 52, 53]);
  assert.equal(result.excludedBeforeCutover, 50);
  assert.equal(result.backlog, true);
});

test("ineligible front rows do not starve eligible same-day candidates", async () => {
  const rows = Array.from({length: 9}, (_, id) => ({id, data: () => ({ id, createdAt: { toMillis: () => now } })}));
  const query = { limit: () => ({ get: async () => ({ docs: rows }) }) };
  const result = await selectLongAbsenceAfterCutover(query, { cutover: now,
    eligibilityIssue: data => data.id < 5 ? "not_due" : "" });
  assert.deepEqual(result.picked.map(row => row.id), [5, 6, 7, 8]);
  assert.deepEqual(result.preflight, { not_due: 5 });
  assert.equal(result.backlog, false);
});

test("expired-row maintenance is shadow-only unless its own exact private marker is present", t => {
  const { dir, state, file } = fixture(t);
  fs.writeFileSync(file, JSON.stringify(row(now - 1)), { mode: 0o600 });
  assert.equal(longAbsenceHoldingCutover(now, dir), now - 1);
  assert.equal(longAbsenceMaintenanceCutover(now, dir), null);
  const maintenance = path.join(state, "long-absence-maintenance.json");
  fs.writeFileSync(maintenance, JSON.stringify(row(now - 1)), { mode: 0o600 });
  assert.equal(longAbsenceMaintenanceCutover(now, dir), null);
  fs.writeFileSync(maintenance, JSON.stringify({ policy: "long_absence_maintenance_v1", activatedAt: new Date(now - 1).toISOString() }));
  assert.equal(longAbsenceMaintenanceCutover(now, dir), now - 1);
  fs.chmodSync(maintenance, 0o644);
  assert.equal(longAbsenceMaintenanceCutover(now, dir), null);
});
