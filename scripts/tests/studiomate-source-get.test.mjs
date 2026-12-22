import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { readStudioMateExportPage } from "../lib/studiomate-source-get.mjs";
import { trackPrivatePassUse } from "../lib/private-pass-progress.mjs";

const stage = "reservations";
const page = { bookings: { data: [{ id: 1 }], last_page: 2 } };
const detail = "synthetic-private-detail";
const transport = code => new TypeError(detail, { cause: Object.assign(new Error(detail), { code }) });
const stalled = () => new Promise(() => {});

// Execute the real export traversal without running the CLI, login or an import.
const cli = await readFile(new URL("../emergency-download-studiomate-excels.mjs", import.meta.url), "utf8");
const traversal = cli.slice(cli.indexOf("async function reservationRows("), cli.indexOf("function reservationRow("));
function toExport(fetch) {
  return runInNewContext(traversal + "\n({ reservationRows, deletedClassRows })", {
    URL, fetch, capturedAuthorization: "fake", reservationRow: row => row.id, deletedClassRow: () => 1,
    trackPrivatePassUse,
    readStudioMateExportPage: (get, options) => readStudioMateExportPage(get, { ...options, sleep() {} }),
  });
}
const range = { startDate: "2026-12-16", endDate: "2026-12-27" };
const first = { current_page: 1, total: 101, last_page: 2, data: Array.from({ length: 100 }, (_, i) => ({ id: i + 1 })) };
const second = { current_page: 2, total: 101, last_page: 2, data: [{ id: 101 }] };

test("export resumes at the failing GET only, with the same range and validated identities", async () => {
  const calls = [];
  const subject = toExport(async (address, options) => {
    const url = new URL(address);
    assert.equal(url.searchParams.get("start_date"), range.startDate);
    assert.equal(url.searchParams.get("end_date"), range.endDate);
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.method ?? "GET", "GET");
    calls.push(url.searchParams.get("page") ?? "deleted");
    if (calls.length === 2) throw transport("ECONNRESET");
    if (url.pathname === "/staff/lecture") return Response.json({ lectures: [{}] });
    return Response.json({ bookings: calls.length === 1 ? first : second });
  });
  assert.equal((await subject.reservationRows(range)).length, 101);
  assert.equal((await subject.deletedClassRows(range)).length, 1);
  assert.deepEqual(calls, ["1", "2", "2", "deleted"]);
});

test("changed totals, replay, missing or duplicate rows cannot pass as a successful export", async () => {
  for (const invalid of [first, { ...second, total: 102 }, { ...second, data: [] },
    { ...second, data: [{ id: 1 }] }, { ...second, data: [{}] }]) {
    let calls = 0;
    const subject = toExport(async () => Response.json({ bookings: ++calls === 1 ? first : invalid }));
    await assert.rejects(subject.reservationRows(range), /reservations_get_(pagination|identity)/);
    assert.equal(calls, 2);
  }
});

function run(fetchOnce, options = {}) {
  const signals = [], delays = [];
  const result = readStudioMateExportPage(signal => {
    signals.push(signal);
    return fetchOnce(signals.length, signal);
  }, { stage, sleep: ms => delays.push(ms), ...options });
  return { signals, delays, result };
}

async function rejects(result, code) {
  await assert.rejects(result, error => {
    assert.equal(error.code, code);
    assert.equal(error.message, code);
    assert.equal(error.cause, undefined);
    assert.equal(JSON.stringify(error), JSON.stringify({ code }));
    assert.ok(!error.stack.includes(detail));
    return true;
  });
}

function retried({ signals, delays }) {
  assert.equal(signals.length, 2);
  assert.notEqual(signals[0], signals[1]);
  assert.equal(signals[0].aborted, true);
  assert.equal(delays.length, 1);
  assert.ok(delays[0] >= 250 && delays[0] <= 500);
}

test("returns the original parsed page for each export, including empty lists", async () => {
  for (const [name, value] of [
    [stage, page], [stage, { bookings: { data: [], last_page: "1" } }],
    ["deleted_classes", { lectures: [] }], ["deleted_classes", { lectures: [{ bookings: [{}] }] }],
  ]) {
    const job = run(async () => Response.json(value), { stage: name });
    assert.deepEqual(await job.result, value);
    assert.equal(job.signals.length, 1);
    assert.ok(job.signals[0] instanceof AbortSignal);
    assert.equal(job.signals[0].aborted, false);
    assert.deepEqual(job.delays, []);
  }
});

test("unrecognized stage is rejected before invoking the GET", async () => {
  const job = run(stalled, { stage: detail });
  await rejects(job.result, "studiomate_source_invalid_stage");
  assert.equal(job.signals.length, 0);
  await rejects(readStudioMateExportPage(stalled), "studiomate_source_invalid_stage");
});

test("only gateway 502/503/504 retry, releasing the failed body without reading it", async () => {
  for (const status of [502, 503, 504]) {
    let cancelled = false;
    const job = run(async n => n === 1
      ? new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status })
      : Response.json(page));
    assert.deepEqual(await job.result, page);
    assert.ok(cancelled);
    retried(job);
  }
});

test("no retry for access, rate limit, other HTTP statuses, redirects or partial content", async () => {
  for (const status of [206, 301, 302, 307, 308, 400, 401, 403, 404, 408, 429, 500, 501, 505]) {
    const job = run(async () => new Response(detail, { status }));
    await rejects(job.result, "reservations_get_" + (status >= 300 && status < 400 ? "redirect" : "http_" + status));
    assert.equal(job.signals.length, 1);
    assert.deepEqual(job.delays, []);
  }
  const followed = Object.defineProperty(Response.json(page), "redirected", { value: true });
  const job = run(async () => followed);
  await rejects(job.result, "reservations_get_redirect");
  assert.equal(job.signals.length, 1);
  const malformed = run(async () => Object.defineProperty(Response.json(page), "status", { value: detail }));
  await rejects(malformed.result, "reservations_get_invalid_response");
  assert.equal(malformed.signals.length, 1);
});

test("recognized transport failures retry once, including a reset while consuming the body", async () => {
  for (const error of [
    ...["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].map(transport),
    Object.assign(new Error(detail), { code: "ECONNRESET" }), new DOMException(detail, "TimeoutError"),
  ]) {
    const job = run(async n => {
      if (n === 1) throw error;
      return Response.json(page);
    });
    assert.deepEqual(await job.result, page);
    retried(job);
  }
  const job = run(async n => n === 1
    ? new Response(new ReadableStream({ start(c) { c.error(transport("ECONNRESET")); } }))
    : Response.json(page));
  assert.deepEqual(await job.result, page);
  retried(job);
});

test("unknown errors, caller aborts and status-bearing errors never retry or leak details", async () => {
  for (const error of [
    new Error("ECONNRESET " + detail), new DOMException(detail, "AbortError"),
    transport("ENOTFOUND"), transport("CERT_HAS_EXPIRED"), transport("UND_ERR_SOCKET"),
    Object.assign(transport("ECONNRESET"), { status: 403 }),
    Object.assign(transport("ECONNRESET"), { code: "EACCES" }),
    new TypeError(detail, { cause: { code: "ECONNRESET", statusCode: 429 } }), detail,
  ]) {
    const job = run(async () => { throw error; });
    await rejects(job.result, "reservations_get_request_failed");
    assert.equal(job.signals.length, 1);
    assert.deepEqual(job.delays, []);
  }
});

test("mixed failures share one retry budget and only expose the final phase code", async () => {
  const job = run(async n => {
    if (n === 1) throw transport("ECONNRESET");
    return new Response(detail, { status: 503 });
  }, { stage: "deleted_classes" });
  await rejects(job.result, "deleted_classes_get_http_503");
  retried(job);
  const reset = run(async () => { throw transport("ECONNRESET"); });
  await rejects(reset.result, "reservations_get_reset");
  retried(reset);
});

test("invalid JSON and malformed pages never become empty successes or trigger retries", async () => {
  const invalid = run(async () => new Response(detail));
  await rejects(invalid.result, "reservations_get_invalid_json");
  assert.equal(invalid.signals.length, 1);
  for (const [name, values] of [
    [stage, [null, {}, { bookings: { data: [] } }, { bookings: { data: {}, last_page: 1 } },
      { bookings: { data: [null], last_page: 1 } }, ...[0, -1, 1.5, true, detail, 1e20].map(last_page =>
        ({ bookings: { data: [], last_page } }))]],
    ["deleted_classes", [page, { lectures: {} }, { lectures: [detail] }, { lectures: [{ bookings: {} }] }]],
  ]) {
    for (const value of values) {
      const job = run(async () => Response.json(value), { stage: name });
      await rejects(job.result, name + "_get_schema");
      assert.equal(job.signals.length, 1);
      assert.deepEqual(job.delays, []);
    }
  }
});

test("one deadline per attempt covers stalled fetch and stalled body even if abort is ignored", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const secondBody = Promise.withResolvers();
  const job = run(async n => {
    if (n === 1) return stalled();
    const response = new Response(new ReadableStream());
    const read = response.json.bind(response);
    response.json = () => { secondBody.resolve(); return read(); };
    return response;
  });
  t.mock.timers.tick(15_000);
  await secondBody.promise;
  retried(job);
  t.mock.timers.tick(15_000);
  await rejects(job.result, "reservations_get_timeout");
  assert.ok(job.signals.every(signal => signal.aborted));
  retried(job);
});

test("failed or stalled sleep fails closed without a second GET", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const transient = async () => new Response(detail, { status: 502 });
  const failed = run(transient, { sleep() { throw new Error(detail); } });
  await rejects(failed.result, "reservations_get_delay_failed");
  assert.equal(failed.signals.length, 1);
  const sleeping = Promise.withResolvers();
  const job = run(transient, { sleep() { sleeping.resolve(); return stalled(); } });
  await sleeping.promise;
  t.mock.timers.tick(1_000);
  await rejects(job.result, "reservations_get_delay_failed");
  assert.equal(job.signals.length, 1);
});
