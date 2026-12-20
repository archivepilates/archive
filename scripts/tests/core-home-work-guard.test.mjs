import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { missingCoreHomeWork } from "../validate-core-home-work.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const home = readFileSync(new URL("../../core/index.html", import.meta.url), "utf8");
const rename = text => home.replace(/(<h2\b[^>]*\sid="coreTodayTitle"[^>]*>)[\s\S]*?(<\/h2>)/, `$1${text}$2`);

test("the CORE inbox accepts title edits, but not an empty or missing heading", () => {
  assert.deepEqual(missingCoreHomeWork(home), []);
  assert.deepEqual(missingCoreHomeWork(rename("업무 확인")), []);
  assert.deepEqual(missingCoreHomeWork(rename("  ")), ["coreTodayTitle"]);
  assert.deepEqual(missingCoreHomeWork(home.replace('id="coreTodayTitle"', "")), ["coreTodayTitle"]);
});

test("references, comments or a previous heading cannot substitute for real inbox elements", () => {
  for (const id of ["homeDeskFilters", "homeDecisionList"]) {
    const marker = `id="${id}"`;
    const html = rename("오늘 처리할 일").replace(marker, "") + `<!-- <ol ${marker}></ol> -->`;
    assert.ok(missingCoreHomeWork(html).includes(marker));
    assert.ok(missingCoreHomeWork(home.replace(marker, marker.toLowerCase())).includes(marker));
  }
});

test("every work filter must control the actual work list", () => {
  for (const key of ["all", "messages", "inquiries", "contracts"]) {
    const marker = `data-home-work-filter="${key}"`;
    assert.deepEqual(missingCoreHomeWork(home.replace(marker, "")), [marker]);
  }
  const disconnected = home.replaceAll('aria-controls="homeDecisionList"', 'aria-controls="otherList"');
  assert.equal(missingCoreHomeWork(disconnected).length, 4);
});

// Run the real canary using only checked-in files. Never visit either deployment here.
function checkCanary(brokenHost = "") {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { readFileSync } from "node:fs";
    process.argv.push("fixture", "--surface", "core", "--sha", "fixture");
    globalThis.fetch = async raw => {
      const { hostname, pathname } = new URL(raw);
      const route = pathname.replace(/^\\/core\\//, "/");
      if (route === "/release.json") return Response.json({ source: { head: "fixture" }, runtimeContractVersion: "2026-08-01.1" });
      let html = readFileSync("core" + route + (route.endsWith("/") ? "index.html" : ""), "utf8");
      if (route === "/") {
        html = html.replace(/(<h2[^>]*id="coreTodayTitle"[^>]*>).*?(<\\/h2>)/, "$1업무 확인$2");
        if (hostname === process.env.BROKEN_HOST) html = html.replace('id="homeDecisionList"', "");
      }
      return new Response(html);
    };
    await import("./scripts/validate-live-release-canary.mjs");
  `], { cwd: root, encoding: "utf8", env: { BROKEN_HOST: brokenHost } });
  if (!brokenHost) assert.equal(result.status, 0, result.stderr);
  else assert.equal(result.status, 1);
  return JSON.parse(result.status ? result.stderr.slice(result.stderr.indexOf("{")) : result.stdout);
}

test("both live routes accept new copy and report a missing list only on the affected site", () => {
  assert.equal(checkCanary().ok, true);
  for (const [host, suffix] of [["core.archivepilates.com", "custom-domain"], ["archive-pilates.web.app", "webapp-path"]]) {
    const { failures } = checkCanary(host);
    assert.deepEqual(failures.map(item => item.id), ["core-home-actions-" + suffix]);
    assert.deepEqual(failures[0].missing, ['id="homeDecisionList"']);
  }
});
