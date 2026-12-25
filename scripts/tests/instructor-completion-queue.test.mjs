import test from "node:test";
import assert from "node:assert/strict";
import { selectUnblockedCompletionChecks } from "../lib/instructor-completion-queue.mjs";
const rows = (...ids) => ids.map((id) => ({ ref: { id } }));
const reader = (data) => async (ids) => ids.map((id) => ({ id, data: () => data[id] }));
test("expired or in-flight cancellations do not starve the next signature check", async () => {
  const candidates = rows("cancelled", "cancelling", "active", "later");
  const read = reader({ cancelled: { status: "cancelled" },
    cancelling: { status: "waiting_signature", cancellation: { jobId: "cancel-job" } },
    active: { status: "waiting_signature" }, later: { status: "waiting_signature" } });
  assert.deepEqual(await selectUnblockedCompletionChecks(candidates, 1, read), [candidates[2]]);
});
test("missing registrations stay blocked; long blocked prefixes do not consume the limit", async () => {
  const candidates = [...rows(...Array.from({ length: 21 }, (_, i) => String(i))), ...rows("one", "two")];
  assert.deepEqual(await selectUnblockedCompletionChecks(candidates, 2,
    reader({ one: { status: "waiting_signature" }, two: { status: "waiting_signature" } })), candidates.slice(-2));
});
test("provider read failures propagate instead of opening eligibility", async () => {
  await assert.rejects(selectUnblockedCompletionChecks(rows("one"), 1, async () => { throw Error("Unavailable"); }), /Unavailable/);
});
