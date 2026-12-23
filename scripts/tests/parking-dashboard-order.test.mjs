import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildSync } from "esbuild";

test("parking shows today's full discount before yesterday's unresolved review and error", () => {
  const app = new URL("../../core/assets/app.js", import.meta.url);
  const source = readFileSync(app, "utf8");
  const startup = source.lastIndexOf("\nenhanceNav();");
  assert.ok(startup > 0);
  // Exercise the real renderer without browser startup, event handlers or Firebase.
  const bundle = buildSync({
    stdin: {
      contents: source.slice(0, startup) + "\nstate.parkingJobs = fixtureJobs; renderParkingDashboard();",
      resolveDir: fileURLToPath(new URL(".", app)),
      sourcefile: "app.js",
    },
    bundle: true,
    format: "cjs",
    write: false,
    define: { "import.meta.url": JSON.stringify(app.href) },
    external: ["https://*"],
  }).outputFiles[0].text;

  const now = new Date(2030, 4, 16, 12).getTime();
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const fixtureJobs = [
    {
      ownerName: "fixture-review", status: "manual_review", reason: "partial_discount_applied",
      updatedAt: new Date(2030, 4, 15, 11).toISOString(),
      requestedDiscountHours: 4, result: { totalSatisfiedHours: 2 },
    },
    {
      ownerName: "fixture-error", status: "error", reason: "api_error", lastError: "provider-fault",
      createdAt: new Date(2030, 4, 15, 9).toISOString(),
    },
    {
      ownerName: "fixture-applied", status: "success", reason: "applied",
      updatedAt: new Date(2030, 4, 16, 10).toISOString(),
      requestedDiscountHours: 4, result: { appliedHours: 4, totalSatisfiedHours: 4 },
    },
  ];
  const list = { innerHTML: "" };
  vm.runInNewContext(bundle, {
    fixtureJobs, Date: Clock, URL, TextEncoder,
    document: {
      body: { dataset: {} },
      getElementById: (id) => id === "parkingJobList" ? list : null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  });

  const visible = list.innerHTML.replace(/<details\b(?![^>]*\bopen\b)[^>]*>[\s\S]*?<\/details>/gi, "");
  const rows = visible.split(/(?=fixture-)/).slice(1);
  assert.deepEqual(rows.map(row => row.match(/^fixture-\w+/)[0]), [
    "fixture-applied", "fixture-review", "fixture-error",
  ]);
  assert.match(rows[0], /\b4\s*\/\s*4\b/);
  assert.match(rows[2], /provider-fault/);
});
