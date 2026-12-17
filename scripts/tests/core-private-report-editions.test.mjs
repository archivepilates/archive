import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium, webkit } from "playwright";

const root = new URL("../../core/", import.meta.url);
const origin = "https://fixture.invalid";
const assets = new Map();
for (const file of ["assets/core-instructor-access.js", "assets/ui-icons.js", "assets/core-instructor-access.css",
  "assets/styles.css", "private/private.css", "assets/design-tokens.css", "assets/interface.css", "assets/core-desk-theme.css"]) {
  assets.set(`/core/${file}`, await readFile(new URL(file, root), "utf8"));
}
const styles = (await readFile(new URL("private/index.html", root), "utf8"))
  .match(/<link rel="stylesheet"[^>]+>/g).join("");
const fixture = `<!doctype html><html lang="ko" data-core-desk-theme><head>
  <meta name="viewport" content="width=device-width, initial-scale=1">${styles}</head>
  <body class="private-page"><main class="main">관리자 전용</main></body></html>`;

async function mount(page) {
  await page.goto(origin + "/core/private/");
  await page.evaluate(async () => {
    const { prepareCoreAccess, renderInstructorCore } = await import("../assets/core-instructor-access.js");
    const staff = { role: "instructor", staffId: "staff-a", staffName: "합성 강사", mustChangePassword: false };
    const task = { id: "fixture-task", date: "2026-12-16", startTime: "14:30", memberName: "합성 회원",
      deliveredAt: "2026-12-16T15:05:00.000Z", status: "delivered", canCreateEdition: true };
    const privateTasks = [task, ...[
      { status: "report_accepted" }, { status: "report_processing" }, { status: "sent" }, { status: "report_failed" },
      { canCreateEdition: false }, { canCreateEdition: "true" }, { deliveredAt: "" }, { deliveredAt: "2026-02-30T01:02:03Z" },
      { deliveredAt: "2026-12-16" }, { staffId: "other" }, { id: "" },
    ].map((patch, index) => ({ ...task, id: "ineligible-" + index, memberName: "다른 행", ...patch }))];
    const state = window.fixture = {
      calls: [], draft: null, versions: [{ version: 1, status: "delivered", deliveredAt: task.deliveredAt }],
      sendAllowed: true, expiry: 60_000, sendStatus: "submitted",
    };
    const authClient = { currentUser: { uid: "fixture-user" } };
    const runtime = {
      authClient, functionsClient: {},
      auth: {
        onAuthStateChanged(client, listener) { state.listener = listener; return () => {}; },
        async signOut() { state.switchTo(null); },
      },
      httpsCallable(client, name) {
        if (client !== runtime.functionsClient) throw new Error("Wrong client");
        return async payload => {
          if (name === "getCoreAccessSession") return { data: staff };
          if (name === "getCoreInstructorWorkspace") return { data: { date: task.date, lessons: [], privateTasks } };
          if (name !== "managePrivateReportEdition") throw new Error("Unexpected callable");
          state.calls.push(structuredClone(payload));
          const { action, version, revision } = payload;
          if (state.hold === action) await new Promise(resolve => { state.release = resolve; });
          if (state.fail === action) throw new Error("synthetic-private-error");
          let preview;
          if (action === "create") {
            state.draft = { version: payload.baseVersion + 1, revision: "initial", summary: "기존 요약", nextDirection: "기존 방향" };
            state.versions.push({ version: state.draft.version, status: "draft" });
          } else if (action === "save") {
            state.draft = { version, revision: "saved", summary: payload.summary, nextDirection: payload.nextDirection };
          } else if (action === "preview") {
            preview = { ...state.draft, version, revision, memberName: task.memberName, staffName: staff.staffName,
              lessonDate: task.date, homework: "합성 과제", mediaCount: 2, confirmation: "synthetic-confirmation",
              expiresAt: new Date(Date.now() + state.expiry).toISOString(), sendAllowed: state.sendAllowed, ...state.patch };
          } else if (action === "send") {
            if (state.malformed) return { data: {} };
            state.draft = null;
            state.versions.at(-1).status = state.sendStatus;
          }
          return { data: structuredClone({ versions: state.versions, draft: state.draft,
            canCreate: state.versions.at(-1).status === "delivered", preview }) };
        };
      },
    };
    state.switchTo = uid => {
      authClient.currentUser = uid ? { uid } : null;
      state.listener(authClient.currentUser);
    };
    const session = await prepareCoreAccess(runtime, authClient.currentUser);
    await renderInstructorCore(runtime, session, { month: "2026-12" });
  });
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const calls = page => page.evaluate(() => window.fixture.calls);
const change = (page, patch) => page.evaluate(patch => { Object.assign(window.fixture, patch); }, patch);
const summaryText = '합성 요약\n\n</textarea><img src=x onerror="window.injected=true">';
const expected = (action, body = {}) => ({ action, recordId: "fixture-task", ...body });

async function checkLayout(page) {
  assert.deepEqual(await page.evaluate(() => {
    const nodes = [...document.querySelectorAll(".cia-row, dialog[open], .cia-edition-body, .cia-edition-actions, .cia-edition-preview, .cia-edition button, .cia-edition textarea")];
    return {
      overflow: document.documentElement.scrollWidth > innerWidth || nodes.some(n => n.scrollWidth > n.clientWidth + 1),
      short: [...document.querySelectorAll(".cia-edition button, .cia-edition-entry")].some(n => n.offsetHeight < 44),
      injected: Boolean(window.injected || document.querySelector(".cia-edition img")),
      stored: localStorage.length + sessionStorage.length,
    };
  }), { overflow: false, short: false, injected: false, stored: 0 });
  assert.ok((await page.screenshot()).length > 1000);
}

async function editAndSave(page) {
  await button(page, "수정본 만들기").click();
  await button(page, "2판 만들기").click();
  const summary = page.getByLabel(/오늘의 핵심/);
  const direction = page.getByLabel(/다음 수업 방향/);
  for (const [field, limit] of [[summary, 900], [direction, 1200]]) {
    assert.equal(await field.getAttribute("maxlength"), String(limit));
    assert.equal(await field.evaluate(input => input.required), true);
    await field.fill("   ");
    await button(page, "수정본 저장").click();
    assert.equal(await field.evaluate(node => document.activeElement === node), true);
    await field.fill("임시");
  }
  assert.equal(await button(page, "발송 미리보기").isDisabled(), true);
  await summary.fill("   합성 \t  요약\r\n\r\n\r\n" + summaryText.split("\n\n")[1] + " ");
  await direction.fill("  다음     수업\t 방향  ");
  await checkLayout(page);
  await button(page, "수정본 저장").click();
  await page.getByText("수정본을 저장했어요.").waitFor();
  assert.equal(await button(page, "수정본 저장").isDisabled(), true);
  assert.equal(await summary.inputValue(), summaryText);
  assert.equal(await direction.inputValue(), "다음 수업 방향");
}

async function exercise(page) {
  assert.equal(await page.locator(".cia-edition-entry").count(), 1);
  assert.equal(await page.locator(".cia-row").first().locator("time").innerText(), "2026.12.17 00:05 KST");
  assert.equal(await page.locator("textarea").count(), 0);
  await checkLayout(page);
  await editAndSave(page);
  assert.deepEqual(await calls(page), [expected("read"), expected("create", { baseVersion: 1 }),
    expected("save", { version: 2, revision: "initial", summary: summaryText, nextDirection: "다음 수업 방향" })]);
  await button(page, "닫기").click();
  await button(page, "수정본 만들기").click();
  assert.equal(await page.getByLabel(/오늘의 핵심/).inputValue(), summaryText);
  await button(page, "발송 미리보기").click();
  await page.getByText("합성 과제").waitFor();
  await checkLayout(page);
  await button(page, "발송 확인").focus();
  await page.keyboard.press("Enter");
  const popup = page.getByRole("dialog", { name: "수정본을 발송할까요?" });
  await popup.waitFor();
  assert.match(await popup.innerText(), /합성 회원 · 2026-12-16 수업 · 2판/);
  assert.equal(await button(page, "취소").evaluate(node => node === document.activeElement), true);
  await checkLayout(page);
  await page.keyboard.press("Enter");
  await popup.waitFor({ state: "hidden" });
  assert.equal(await button(page, "발송 확인").evaluate(node => node === document.activeElement), true);
  assert.deepEqual((await calls(page)).slice(3), [expected("read"), expected("preview", { version: 2, revision: "saved" })]);
  await change(page, { hold: "send" });
  await button(page, "발송 확인").click();
  await button(page, "수정본 발송").evaluate(node => { node.click(); node.click(); });
  await page.waitForFunction(() => Boolean(window.fixture.release));
  await page.evaluate(() => window.fixture.release());
  await page.getByText("2판 · 발송 접수 · 전달 미확인", { exact: true }).waitFor();
  assert.deepEqual((await calls(page)).slice(5), [expected("send", { version: 2, revision: "saved",
    confirmation: "synthetic-confirmation", confirm: true })]);
  assert.equal(await button(page, "3판 만들기").count(), 0);
  await page.evaluate(() => Object.assign(window.fixture.versions[1], { status: "delivered", deliveredAt: "2026-12-17T01:20:00Z" }));
  await button(page, "상태 확인").click();
  await button(page, "3판 만들기").click();
  assert.deepEqual((await calls(page)).slice(-2), [expected("read"), expected("create", { baseVersion: 2 })]);
  assert.equal(await page.locator(".cia-edition-history li").count(), 3);
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await page.locator(".cia-edition").waitFor({ state: "detached" });
}

async function uncertain(page, malformed) {
  await editAndSave(page);
  await change(page, { malformed, fail: malformed ? null : "send" });
  await button(page, "발송 미리보기").click();
  await button(page, "발송 확인").click();
  await button(page, "수정본 발송").click();
  await page.getByText(/발송 결과가 불확실/).waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /synthetic-private-error|synthetic-confirmation/);
  await button(page, "닫기").click();
  await button(page, "수정본 만들기").click();
  await page.getByText(/다시 발송하지 마세요/).waitFor();
  for (const status of ["processing", "unknown", "failed"]) {
    await page.evaluate(status => {
      window.fixture.draft = null;
      window.fixture.versions.at(-1).status = status;
    }, status);
    await button(page, "상태 확인").click();
    await button(page, "상태 확인").waitFor();
    assert.equal(await page.locator(".cia-edition-body button").count(), 1);
    assert.equal(await page.locator(".cia-edition textarea").count(), 0);
  }
  assert.deepEqual((await calls(page)).slice(4).map(c => c.action), ["send", "read", "read", "read", "read"]);
}

async function boundaries(page) {
  await page.clock.install({ time: new Date("2026-12-17T15:04:00Z") });
  await editAndSave(page);
  await change(page, { sendAllowed: false });
  await button(page, "발송 미리보기").click();
  assert.equal(await button(page, "발송 확인").isDisabled(), true);
  await button(page, "다시 편집").click();
  await change(page, { sendAllowed: true, expiry: -1 });
  await button(page, "발송 미리보기").click();
  assert.equal(await button(page, "발송 확인").isDisabled(), true);
  await button(page, "다시 편집").click();
  for (const patch of [{ memberName: "불일치" }, { lessonDate: "2026-12-15" }, { version: 1 }, { revision: "stale" }]) {
    await change(page, { expiry: 60000, patch });
    await button(page, "발송 미리보기").click();
    await button(page, "상태 확인").click();
  }
  await change(page, { patch: {} });
  await button(page, "발송 미리보기").click();
  await button(page, "발송 확인").click();
  await page.clock.fastForward(61_000);
  await page.getByText(/미리보기 유효시간/).waitFor();
  assert.equal(await page.locator(".cia-edition-confirm[open]").count(), 0);
  assert.equal(await button(page, "발송 확인").isDisabled(), true);
  await button(page, "다시 편집").click();
  await button(page, "발송 미리보기").click();
  await button(page, "발송 확인").click();
  await page.evaluate(() => window.fixture.switchTo("different-user"));
  assert.equal(await page.locator("dialog, textarea").count(), 0);
  assert.equal((await calls(page)).some(c => c.action === "send"), false);
  await mount(page);
  await change(page, { hold: "read" });
  await button(page, "수정본 만들기").click();
  await page.waitForFunction(() => Boolean(window.fixture.release));
  await page.evaluate(() => {
    window.fixture.switchTo(null);
    window.fixture.release();
  });
  assert.equal(await page.locator("dialog, .cia-row, textarea").count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /합성 회원/);
  await mount(page);
  await page.evaluate(() => { window.fixture.versions.push({ version: 2, status: "draft" });
    window.fixture.draft = { version: 1, revision: "invalid", summary: "원본", nextDirection: "원본" }; });
  await button(page, "수정본 만들기").click();
  await button(page, "상태 확인").waitFor();
  assert.equal(await page.locator("textarea").count(), 0);
  assert.deepEqual(await calls(page), [expected("read")]);
}

for (const engine of [chromium, webkit]) {
  test(`private report editions · ${engine.name()} · synthetic only`, async t => {
    const browser = await engine.launch({ headless: true });
    try {
      for (const width of [320, 390, 768, 1440]) {
        await t.test(String(width), async () => {
          const context = await browser.newContext({ viewport: { width, height: 840 }, timezoneId: "America/Los_Angeles",
            serviceWorkers: "block" });
          const errors = [];
          try {
            await context.route("**/*", route => {
              const url = new URL(route.request().url());
              if (url.origin !== origin || route.request().method() !== "GET") {
                errors.push("unexpected request");
                return route.abort();
              }
              if (url.pathname === "/core/private/") return route.fulfill({ contentType: "text/html", body: fixture });
              if (!assets.has(url.pathname)) return route.abort();
              return route.fulfill({ contentType: url.pathname.endsWith(".css") ? "text/css" : "text/javascript",
                body: assets.get(url.pathname) });
            });
            const page = await context.newPage();
            page.setDefaultTimeout(4000);
            page.on("pageerror", err => errors.push(err.message));
            await mount(page);
            await exercise(page);
            await mount(page);
            await uncertain(page, width === 320 || width === 768);
            if (width === 390) {
              await mount(page);
              await boundaries(page);
            }
            assert.deepEqual(errors, []);
          } finally {
            await context.close();
          }
        });
      }
    } finally {
      await browser.close();
    }
  });
}
