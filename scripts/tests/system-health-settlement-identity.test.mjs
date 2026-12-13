import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { monthlySettlementArtifacts, monthlySettlementIndexPath } from "../lib/system-health-schedule-evidence.mjs";

const require = createRequire(new URL("../../firebase/kangsain-functions/functions/package.json", import.meta.url));
const ts = require("typescript");
const source = readFileSync(new URL("../run-system-health-check.mjs", import.meta.url), "utf8");
const tree = ts.createSourceFile("health.mjs", source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
const declaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "checkLaunchAgents");
assert.ok(declaration);
const now = new Date("2026-11-03T01:00:00Z");
const home = "/synthetic";
const finalPath = monthlySettlementIndexPath(home, now);
const stamp = "2026-11-02T00:00:00Z";

async function inspect({ finalExists = false, reviewExists = true, exitCode = 1, plistExists = true, loaded = true, state = "not running", runs = 1, finalReadable = finalExists } = {}) {
  const findings = [], checked = [], statuses = [];
  const item = { id: "monthly-settlement-statements", label: "synthetic", title: "월말정산 명세서",
    area: "settlement", resultFile: finalPath, maxAgeMinutes: 40 * 24 * 60, plist: "/synthetic/worker.plist", repair: "none" };
  const context = {
    HOME: home, now, AUTOMATIONS: [item], checked, completedChecks: new Set(),
    existsSync: () => plistExists,
    monthlySettlementArtifacts: (home, date) => monthlySettlementArtifacts(home, date,
      file => file.endsWith("_INDEX_검토본.html") ? reviewExists : finalExists),
    launchAgentState: () => ({ loaded, state, runs, lastExitCode: exitCode }),
    latestEvidence: () => ({ path: finalPath, exists: finalExists, ageMinutes: finalExists ? 10 : null,
      mtimeIso: finalExists ? stamp : null }),
    readFileSync: () => { if (!finalReadable) throw new Error("unreadable"); return Buffer.from("synthetic"); },
    addFinding: finding => findings.push(finding), REPAIR: false, READ_ONLY: false, runId: "synthetic",
    db: {}, recordAutomationStatus: async (_db, status) => { statuses.push(status); },
  };
  const inspect = vm.runInNewContext(`${declaration.getText(tree)}\ncheckLaunchAgents`, context);
  await inspect();
  return { findings, checked, statuses, completedChecks: context.completedChecks };
}

test("review evidence improves explanations without changing legacy settlement finding identities", async () => {
  const result = await inspect();
  assert.equal(result.findings.length, 2);
  assert.equal(result.findings[0].title, "Monthly settlement statements 최근 실행 실패");
  assert.equal(result.findings[0].cause, "LaunchAgent last exit code 1");
  assert.equal(result.findings[1].title, "Monthly settlement statements 실행 결과 최신성 확인 필요");
  assert.equal(result.findings[1].cause, "정상 완료된 실행 결과를 찾지 못했습니다.");
  for (const finding of result.findings) {
    assert.equal(finding.area, "settlement");
    assert.equal(finding.sourceRefs[0], finalPath);
    assert.equal(finding.autoRepairable, false);
  }
  assert.match(result.findings[1].impact, /검토본은 있지만 확정 INDEX는 없습니다/);
  assert.equal(result.checked[0].settlementEvidence.state, "review_only");
  assert.equal(result.statuses[0].lastRunAt, null);
  assert.equal(result.statuses[0].status, "failed");
});

test("missing drafts never manufacture completion and a final artifact cannot erase failed execution", async () => {
  const missing = await inspect({ reviewExists: false });
  assert.equal(missing.findings.length, 2);
  assert.equal(missing.checked[0].settlementEvidence.state, "missing");
  const final = await inspect({ finalExists: true });
  assert.equal(final.findings.length, 1);
  assert.equal(final.findings[0].cause, "LaunchAgent last exit code 1");
  assert.equal(final.statuses[0].status, "failed");
  assert.equal(final.statuses[0].lastRunAt, null);
  assert.equal(final.checked[0].settlementEvidence.finalArtifactModifiedAt, stamp);
  assert.equal(final.checked[0].settlementEvidence.scheduledExit, "failed");
  assert.match(final.statuses[0].lastResult, /정산 확정본 확인 · 마지막 정기 실행 실패/);
});

test("missing or unloaded LaunchAgents also preserve their historical finding identity", async () => {
  const missing = await inspect({ plistExists: false });
  assert.equal(missing.findings.length, 1);
  assert.equal(missing.findings[0].title, "Monthly settlement statements LaunchAgent plist 없음");
  assert.equal(missing.findings[0].cause, "/synthetic/worker.plist 파일이 없습니다.");
  const unloaded = await inspect({ loaded: false });
  assert.equal(unloaded.findings[0].title, "Monthly settlement statements LaunchAgent 미로드");
  assert.equal(unloaded.findings[0].cause, "launchctl print에서 서비스를 찾지 못했습니다.");
});

test("readable final index does not cause a retry or erase the scheduler failure", async () => {
  const confirmed = await inspect({ finalExists: true });
  assert.match(confirmed.findings[0].impact, /2026년 10월 정산 확정본/);
  assert.match(confirmed.findings[0].suggestedAction, /재실행하지 마세요/);
  assert.equal(confirmed.completedChecks.has("settlement:monthly-statements:execution"), false);
  const locked = await inspect({ finalExists: true, finalReadable: false });
  assert.doesNotMatch(locked.findings[0].impact, /확정본을 확인/);
});

test("settlement recovery requires an observed successful scheduled exit", async () => {
  const check = "settlement:monthly-statements:execution";
  for (const state of [{ loaded: false }, { state: "running" }, { runs: 0 }, { exitCode: null }]) {
    const result = await inspect({ finalExists: true, exitCode: 0, ...state });
    assert.equal(result.completedChecks.has(check), false);
  }
  const success = await inspect({ finalExists: true, exitCode: 0 });
  assert.equal(success.completedChecks.has(check), true);
  assert.equal(success.completedChecks.has(finalPath), true);
  assert.equal(success.findings.length, 0);
});
