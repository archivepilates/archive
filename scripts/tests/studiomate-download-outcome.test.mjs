import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { confirmMemberDownload, MemberDownloadError, memberResponseFailure } from "../lib/studiomate-download-outcome.mjs";

// Like the cleanup tests, evaluate only named functions, never the CLI's
// filesystem, login, profile, or browser startup. All file operations are fakes.
const source = await readFile(new URL("../emergency-download-studiomate-excels.mjs", import.meta.url), "utf8");
const member = source.slice(source.indexOf("async function downloadMemberExcel("), source.indexOf("async function downloadReservationExcel("));
const confirmation = source.slice(source.indexOf("async function tryEnsureCheckbox("), source.indexOf("async function saveDownload("));
const save = source.slice(source.indexOf("async function saveDownload("), source.indexOf("async function saveGeneratedRows("));
const baseUrl = "https://studio.invalid";
const nativeName = "회원목록_20261217_0000.xlsx";
const privateText = "synthetic-private-detail";
const fail = () => { throw new Error(privateText); };

function fixture(t, { dryRun = false, status = 200, checkboxStuck = false, options = true,
  controls = [{ tag: "button", text: "다운로드" }], onClick, saveAs, stable, archive } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const page = new EventEmitter();
  const frame = { url: () => baseUrl + "/users?x=" + privateText };
  page.mainFrame = () => frame;
  page.url = () => frame.url();
  page.goto = async (url, options) => {
    assert.equal(url, baseUrl + "/users");
    assert.equal(options.waitUntil, "commit");
    return { status: () => status };
  };
  page.waitForFunction = async (_, arg, { timeout }) => assert.ok(timeout > 0 && timeout <= 75_000);
  const item = (name = nativeName, failure = async () => null) => ({
    suggestedFilename: () => name,
    failure,
    saveAs: async () => { calls.push("save"); saveAs?.(); },
  });
  page.waitForTimeout = async (ms) => t.mock.timers.tick(ms);
  const elements = [{ tag: "button", text: "엑셀 다운로드" }, ...controls];
  const candidates = (matches) => ({
    matches,
    or: (other) => candidates([...new Set([...matches, ...other.matches])]),
    first: () => ({ waitFor: async () => { if (!matches.length) fail(); } }),
    count: async () => matches.length,
    async click(options) {
      calls.push("confirm");
      assert.equal(matches.length, 1);
      assert.notEqual(matches[0], elements[0]);
      assert.equal(options.timeout, 10_000);
      if (onClick) return onClick(page, item);
      page.emit("download", item());
    },
  });
  page.locator = (selector) => ({
    filter({ hasText, hasNotText, visible }) {
      if (selector === "label") {
        let checked = hasText === "잔여 포인트";
        return { first: () => ({
          isVisible: async () => options,
          locator: () => ({ first: () => ({ isChecked: async () => checked, count: async () => 1 }) }),
          async click() { calls.push(hasText); checked = !checkboxStuck; },
        }) };
      }
      return candidates(elements.filter(({ tag, text, hidden }) =>
        selector.split(", ").includes(tag) && hasText.test(text) && !hasNotText?.test(text) && !(visible && hidden)));
    },
  });
  const run = runInNewContext(`${member}\n${confirmation}\n${save}\ndownloadMemberExcel`, {
    URL, path, confirmMemberDownload, MemberDownloadError, memberResponseFailure,
    config: { baseUrl, downloadDir: "staging", archiveRoot: "archive" },
    result: { dryRun }, closeNoticeDialog: async () => {}, assertLoggedIn: async () => {},
    hasExcelButton: async () => true,
    locatorByText: () => ({ waitFor: async () => {}, click: async () => { calls.push("open"); } }),
    sanitizeFileName: (name) => name, timestamp: () => "now", startedAt: 0, dateFolder: () => "day",
    waitForStableFile: async () => { calls.push("stable"); stable?.(); },
    sha256File: async () => "a".repeat(64), mkdir: async () => {},
    copyFile: async () => { calls.push("archive"); archive?.(); },
  });
  t.after(() => {
    assert.deepEqual(page.eventNames(), []);
    assert.ok(calls.filter((call) => call === "confirm").length <= 1);
  });
  return { page, frame, item, calls, run: () => run(page) };
}

async function rejects(run, reason) {
  const code = "member_download_" + reason;
  await assert.rejects(run(), (error) => {
    assert.ok(error instanceof MemberDownloadError);
    assert.equal(error.message, code);
    assert.equal(error.code, code);
    assert.ok(!JSON.stringify(error).includes(privateText));
    return true;
  });
}

function response(page, status, { url = page.url(), frame = page.mainFrame(), navigation = true } = {}) {
  page.emit("response", {
    status: () => status, frame: () => frame, url: () => url,
    request: () => ({ isNavigationRequest: () => navigation }),
  });
}

test("one confirmation catches even a synchronous event; returns the existing member archive contract", async (t) => {
  const { run, calls } = fixture(t);
  assert.deepEqual({ ...await run() }, {
    ok: true, kind: "member", suggestedFilename: nativeName, sha256: "a".repeat(64),
    stagingPath: "staging/now-member-" + nativeName, archivePath: "archive/member/day/회원목록_20261217_0000-aaaaaaaaaaaa.xlsx",
  });
  assert.deepEqual(calls, ["open", "만료된 수강권 포함", "confirm", "save", "stable", "archive"]);
});

test("dry run exposes neither member page text nor query and makes no clicks", async (t) => {
  const { run, calls } = fixture(t, { dryRun: true });
  assert.deepEqual({ ...await run() }, {
    ok: true, dryRun: true, kind: "member", currentUrl: baseUrl + "/users", textHint: "", hasExcelButton: true,
  });
  assert.deepEqual(calls, []);
});

for (const [tag, text] of [["button", "확인"], ["button", "내려받기"], ["a", "다운로드"], ["[role=button]", "내려받기"]]) {
  test(`legacy ${tag} ${text} works without a title, dialog wrapper or optional checkboxes`, async (t) => {
    const { run, calls } = fixture(t, { options: false, controls: [{ tag, text }, { tag: "button", text: "확인", hidden: true }] });
    assert.equal((await run()).ok, true);
    assert.deepEqual(calls, ["open", "confirm", "save", "stable", "archive"]);
  });
}

test("opener alone is never a fallback confirmation", async (t) => {
  const { run, calls } = fixture(t, { controls: [] });
  await rejects(run, "dialog_failed");
  assert.deepEqual(calls, ["open"]);
});

test("competing visible confirmations cannot trigger a guess", async (t) => {
  const { run, calls } = fixture(t, { controls: [{ tag: "button", text: "확인" }, { tag: "a", text: "다운로드" }] });
  await rejects(run, "ambiguous");
  assert.ok(!calls.includes("confirm"));
});

test("an available option that stayed unchecked prevents a partial export", async (t) => {
  const { run, calls } = fixture(t, { checkboxStuck: true });
  await rejects(run, "dialog_failed");
  assert.ok(!calls.includes("confirm"));
});

test("member page HTTP outage stops before opening the dialog", async (t) => {
  const { run, calls } = fixture(t, { status: 503 });
  await rejects(run, "provider_unavailable");
  assert.deepEqual(calls, []);
});

for (const [status, code] of [[401, "session_lost"], [403, "access_denied"], [429, "rate_limited"],
  [404, "response_failed"], [502, "provider_unavailable"]]) {
  test(`member main document HTTP ${status} ends the wait without replay`, async (t) => {
    const { run, calls } = fixture(t, { onClick: (page) => response(page, status) });
    await rejects(run, code);
    assert.ok(!calls.includes("save"));
  });
}

test("unrelated errors, subframes, XHR and lookalike origins do not block an ordinary export", async (t) => {
  const { run } = fixture(t, { onClick(page, item) {
    response(page, 401, { navigation: false });
    response(page, 429, { url: baseUrl + "/other" });
    response(page, 403, { url: baseUrl + ".invalid/users" });
    response(page, 503, { frame: {} });
    page.emit("framenavigated", { url: () => baseUrl + "/login" });
    page.emit("download", item("legacy-export.xls"));
  } });
  assert.equal((await run()).ok, true);
});

test("the original click can finish after 120s with the verified native filename", async (t) => {
  const { run, calls } = fixture(t, { onClick(page, item) {
    t.mock.timers.tick(179_999);
    page.emit("download", item());
  } });
  assert.equal((await run()).ok, true);
  assert.equal(calls.filter((call) => call === "save").length, 1);
});

test("the event is not completion: an early ordinary transfer may finish during the grace period", async (t) => {
  const { run, calls } = fixture(t, { onClick(page, item) {
    page.emit("download", item("legacy.csv", async () => {
      t.mock.timers.tick(125_000);
      assert.ok(!calls.includes("save"));
      return null;
    }));
  } });
  assert.equal((await run()).ok, true);
});

for (const [scenario, reason, onClick] of [
  ["session redirect", "session_lost", (page) => {
    page.mainFrame().url = () => baseUrl + "/login?next=" + privateText;
    page.emit("framenavigated", page.mainFrame());
  }],
  ["closed", "page_closed", (page) => page.emit("close")],
  ["crashed", "page_closed", (page) => page.emit("crash")],
  ["uncertain click", "confirmation_failed", fail],
  ["click rejection after event", "confirmation_failed", (page, item) => { page.emit("download", item()); fail(); }],
  ["two events", "ambiguous", (page, item) => { page.emit("download", item()); page.emit("download", item()); }],
  ["error page", "unexpected_file", (page, item) => page.emit("download", item(privateText + ".html"))],
  ["failed transfer", "transfer_failed", (page, item) => page.emit("download", item(nativeName, async () => privateText))],
  ["rejected transfer", "transfer_failed", (page, item) => page.emit("download", item(nativeName, fail))],
  ["unknown transfer state", "transfer_failed", (page, item) => page.emit("download", item(nativeName, async () => undefined))],
  ["outage during transfer", "provider_unavailable", (page, item) => {
    page.emit("download", item(nativeName, () => {
      response(page, 503);
      return new Promise(() => {});
    }));
  }],
]) {
  test(`${scenario} fails safely without saving`, async (t) => {
    const { run, calls } = fixture(t, { onClick });
    await rejects(run, reason);
    assert.ok(!calls.includes("save"));
  });
}

test("unknown filename cannot use the late window", async (t) => {
  const { run, calls } = fixture(t, { onClick(page, item) {
    t.mock.timers.tick(120_001);
    page.emit("download", item("other.xlsx"));
  } });
  await rejects(run, "unexpected_file");
  assert.ok(!calls.includes("save"));
});

test("late native export on a busy page can finish without a second click", async t => {
  const { run, calls } = fixture(t, { async onClick(page, item) {
    page.evaluate = async () => true;
    t.mock.timers.tick(175_000);
    await Promise.resolve();
    t.mock.timers.tick(45_000);
    page.emit("download", item());
  } });
  assert.equal((await run()).ok, true);
  assert.equal(calls.filter(x => x === "confirm").length, 1);
});

test("busy page cannot hold the profile beyond the single bounded extension", async t => {
  const { run, calls } = fixture(t, { async onClick(page) {
    page.evaluate = async () => true;
    t.mock.timers.tick(175_000);
    await Promise.resolve();
    t.mock.timers.tick(5_000);
    t.mock.timers.tick(60_000);
  } });
  await rejects(run, "timeout");
  assert.ok(!calls.includes("save"));
});

test("wrong origin or incomplete shell blocks before opening the dialog", async t => {
  const { run, calls, page } = fixture(t);
  page.waitForFunction = fail;
  await rejects(run, "app_boot_timeout");
  page.url = () => "https://other.invalid/users";
  await rejects(run, "page_failed");
  assert.deepEqual(calls, []);
});

test("no event by 180s fails once; a later event cannot start saving", async (t) => {
  const { run, calls, page, item } = fixture(t, { onClick: () => t.mock.timers.tick(180_000) });
  await rejects(run, "timeout");
  assert.equal(page.emit("download", item()), false);
  assert.ok(!calls.includes("save"));
});

test("late transfer shares the original deadline; late resolution cannot save", async (t) => {
  const transfer = Promise.withResolvers();
  const { run, calls } = fixture(t, { onClick(page, item) {
    t.mock.timers.tick(160_000);
    page.emit("download", item(nativeName, () => {
      t.mock.timers.tick(20_000);
      return transfer.promise;
    }));
  } });
  await rejects(run, "transfer_timeout");
  transfer.resolve(null);
  await Promise.resolve();
  assert.ok(!calls.includes("save"));
});

for (const stage of ["saveAs", "stable", "archive"]) {
  test(`${stage} failure produces no success or raw details`, async (t) => {
    const { run } = fixture(t, { [stage]: fail });
    await rejects(run, "save_failed");
  });
}
