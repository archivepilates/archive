import assert from "node:assert/strict";
import { after, before, test as nodeTest } from "node:test";
import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// NODE_PATH may point at the runtime checkout; no package or lockfile changes are needed.
const require = createRequire(import.meta.url);
const { chromium, webkit } = require("playwright");
const html = await readFile(new URL("../../archivein/private-chart/index.html", import.meta.url), "utf8");
const origin = "https://private-chart.test";
const url = `${origin}/archivein/private-chart/?r=synthetic-request&t=synthetic-token`;

const outputDirectory = path.join(tmpdir(), `private-chart-status-refresh-${process.pid}`);
let browser;
before(async () => {
  await mkdir(outputDirectory, { recursive: true });
  browser = await (process.env.CHART_BROWSER === "webkit" ? webkit : chromium).launch({ headless: true });
});
after(async () => { await browser?.close(); });

function test(name, run, mobile = false) {
  nodeTest(name, { timeout: 30_000 }, async () => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block",
      isMobile: mobile, hasTouch: mobile, timezoneId: "America/Los_Angeles" });
    try {
      const page = await context.newPage();
      await run({ page }, { outputPath: (file) => path.join(outputDirectory, file) });
    } finally {
      await context.close();
    }
  });
}

async function eventually(check) {
  const deadline = Date.now() + 5_000;
  for (;;) {
    try { return await check(); }
    catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(10);
    }
  }
}

async function disabled(control, expected = true) {
  await control.waitFor({ state: "visible" });
  await eventually(async () => assert.equal(await control.isDisabled(), expected));
}

async function value(control, expected) {
  await eventually(async () => assert.equal(await control.inputValue(), expected));
}

async function text(control, expected) {
  await control.waitFor({ state: "visible" });
  await eventually(async () => assert.ok((await control.textContent()).includes(expected)));
}

async function fixture(page, options = {}) {
  const source = {
    ok: true, mode: "post", memberName: "합성 회원", staffName: "합성 강사",
    sessionNumber: 1, lessonDate: "2026-10-20", postStatus: "submitted", locked: false,
    existingAnswers: { post: { focusAreas: ["어깨"], changes: ["호흡 연결 개선"], nextDirection: "저장된 기록" } },
    media: { files: [] },
    report: {
      status: "draft_created", url: `${origin}/report`, summary: "저장된 핵심", reviewRevision: "reviewed",
      nextDirection: "저장된 방향", canEdit: true, postSubmitted: true,
    },
  };
  const model = { source, gets: 0, posts: [], requests: [], getMode: "ok", postMode: "ok", errors: [] };
  Object.assign(source, options.chart);
  Object.assign(source.report, options.report);
  if (options.unsubmitted) {
    source.postStatus = "pending";
    source.report.postSubmitted = false;
    source.report.url = "";
  }
  page.on("pageerror", (error) => model.errors.push(error.message));
  await page.addInitScript(() => {
    const nativeFetch = window.fetch;
    window.__fetchOptions = [];
    window.fetch = (url, options) => {
      window.__fetchOptions.push({ cache: options?.cache, signal: Boolean(options?.signal) });
      return nativeFetch(url, options);
    };
    window.__unhandled = [];
    window.addEventListener("unhandledrejection", (event) => window.__unhandled.push(String(event.reason)));
    // Do not report an unloading WebKit document as visible and start a fetch during navigation.
    const nativeVisibility = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState").get;
    window.__visible = true;
    Object.defineProperty(document, "visibilityState", { configurable: true,
      get: () => window.__visible ? nativeVisibility.call(document) : "hidden" });
  });
  await page.clock.install({ time: new Date("2026-10-20T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-10-20T00:00:01Z"));
  await page.route("**/*", async (route) => {
    const request = route.request();
    model.requests.push({ url: request.url(), method: request.method(), headers: request.headers() });
    if (request.url().startsWith(`${origin}/archivein/private-chart/`)) {
      return route.fulfill({ contentType: "text/html", body: html });
    }
    if (request.url().startsWith(`${origin}/archivein/api/privateChart`)) {
      if (request.method() === "GET") {
        model.gets += 1;
        if (options.onGet && await options.onGet(model, route)) return;
        if (model.getMode === "hang") return;
        if (model.getMode === "error") return route.fulfill({ status: 503, json: { ok: false, error: "합성 조회 오류" } });
        return route.fulfill({ json: structuredClone(source) });
      }
      const body = request.postDataJSON();
      model.posts.push(body);
      if (options.onPost) {
        const handled = await options.onPost(body, model, route);
        if (handled) return;
      }
      if (body.action === "editReport") Object.assign(source.report, {
        summary: body.summary, nextDirection: body.nextDirection, reviewRevision: "edited" });
      if (body.action === "approveReport") {
        source.report.status = "queued";
        if (source.report.delivery) source.report.delivery = { status: "queued" };
      }
      if (body.mode === "post") {
        source.postStatus = "submitted";
        source.report.postSubmitted = true;
      }
      if (model.postMode === "hang") return;
      if (model.postMode === "error") return route.fulfill({ status: 409, json: { ok: false, error: "합성 변경 오류" } });
      if (body.action === "editReport") return route.fulfill({ json: { ok: true, ...source.report } });
      return route.fulfill({ json: { ok: true, uploadId: "synthetic-upload", bytesUploaded: 3 } });
    }
    if (request.url().startsWith(`${origin}/report`)) {
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><h1>합성 리포트</h1>" });
    }
    model.errors.push(`Unexpected network: ${request.method()} ${request.url()}`);
    return route.abort();
  });
  await page.goto(options.url || url);
  if (options.denied) {
    await page.getByRole("alert").waitFor();
    return model;
  }
  await page.locator("#form").waitFor({ state: "visible" });
  await idle(page);
  if (!options.collapsed) await expandEditors(page);
  return model;
}

async function expandEditors(page) {
  await page.locator("#form").waitFor({ state: "visible" });
  for (const section of ["#recordDetails", ".report-edit"]) {
    const toggle = page.locator(section + ":not([open]) > summary");
    if (await toggle.count()) await toggle.click();
  }
}

async function confirmSend(page) {
  await page.getByRole("button", { name: "발송 전 확인", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "검토 완료 · 회원에게 발송" }).click();
}

async function idle(page) {
  await eventually(async () => assert.equal(await page.evaluate(() => !state.loading && !state.refreshPromise), true));
}

async function tick(page, model, milliseconds = 10_000) {
  const before = model.gets;
  await page.clock.runFor(milliseconds);
  await eventually(() => assert.ok(model.gets > before));
  await idle(page);
}

async function visibility(page, visible) {
  await page.evaluate((value) => {
    window.__visible = value;
    document.dispatchEvent(new Event("visibilitychange"));
  }, visible);
}

async function cleanErrors(page, model) {
  assert.deepEqual(model.errors, []);
  assert.deepEqual(await page.evaluate(() => window.__unhandled), []);
}

for (const width of [320, 390, 768, 1440]) {
  test(`queued -> processing -> sent preserves drafts, ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const model = await fixture(page);
    await page.getByRole("textbox", { name: "오늘의 핵심", exact: true }).fill("승인할 문장");
    await confirmSend(page);
    await disabled(page.getByRole("button", { name: "발송 대기 중", exact: true }));
    await idle(page);
    await page.getByRole("textbox", { name: "오늘의 핵심", exact: true }).fill("아직 저장하지 않은 문장");
    await page.getByLabel("다음 방향", { exact: true }).fill("아직 저장하지 않은 기록");
    await page.getByRole("group", { name: "진행 부위", exact: true }).getByLabel("고관절", { exact: true }).check();
    const focusedEditor = page.getByRole("textbox", { name: "오늘의 핵심", exact: true });
    await focusedEditor.focus();
    await visibility(page, false);
    const hiddenGets = model.gets;
    await page.clock.runFor(60_000);
    assert.equal(model.gets, hiddenGets);
    model.source.report.status = "processing";
    await visibility(page, true);
    await disabled(page.getByRole("button", { name: "발송 처리 중", exact: true }));
    await idle(page);
    await disabled(page.getByRole("button", { name: "기록 수정 · 리포트 다시 확인" }));
    await value(focusedEditor, "아직 저장하지 않은 문장");
    await value(page.getByLabel("다음 방향", { exact: true }), "아직 저장하지 않은 기록");
    assert.equal(await page.getByRole("group", { name: "진행 부위", exact: true }).getByLabel("고관절", { exact: true }).isChecked(), true);
    model.source.report.status = "sent";
    model.source.report.sent = true;
    model.source.locked = true;
    await tick(page, model);
    await disabled(page.getByRole("button", { name: "발송 결과 확인 필요", exact: true }));
    await value(focusedEditor, "아직 저장하지 않은 문장");
    await disabled(page.getByLabel("다음 방향", { exact: true }));
    assert.match(await page.getByTestId("unsaved-report-note").textContent(), /회원에게 발송되지 않았습니다/);
    assert.equal(await page.getByTestId("unsaved-report-note").evaluate((note) => {
      const editor = document.getElementById("reportSummaryEdit").closest(".report-edit");
      return note.parentElement === editor.parentElement && Boolean(note.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), true, "the unsaved warning must precede the retained editor");
    assert.deepEqual(model.posts.map((post) => post.action), ["editReport", "approveReport"]);
    const sentGets = model.gets;
    await page.clock.runFor(90_000);
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    assert.equal(model.gets, sentGets);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: testInfo.outputPath(`sent-${width}.png`), fullPage: true });
    await cleanErrors(page, model);
    assert.equal(await page.evaluate(() => window.__fetchOptions.every((options) => options.cache === "no-store" && options.signal)), true);
  });
}

test("pageshow and failed refresh preserve drafts, media queue and active upload", async ({ page }) => {
  let releaseUpload;
  const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
  const model = await fixture(page, { onPost: async (body, _model, route) => {
    if (body.action !== "initMediaUpload") return false;
    await uploadGate;
    await route.fulfill({ json: { ok: true, uploadId: "synthetic-upload" } });
    return true;
  } });
  await page.getByRole("textbox", { name: "오늘의 핵심", exact: true }).fill("보존할 편집");
  await page.getByLabel("다음 방향", { exact: true }).fill("보존할 답변");
  await page.getByLabel("사진/영상 선택").evaluate((input) => { input.closest("details").open = true; });
  await page.getByLabel("사진/영상 선택").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: Buffer.from([1, 2, 3]) });
  await eventually(() => assert.equal(model.posts.length, 1));
  await page.getByLabel("사진/영상 선택").evaluate((input) => { window.__picker = input; window.__queue = document.getElementById("mediaUploadQueue"); });
  model.getMode = "error";
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await text(page.getByRole("alert"), "합성 조회 오류");
  model.getMode = "ok";
  const before = model.gets;
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await eventually(() => assert.ok(model.gets > before));
  await idle(page);
  assert.equal(await page.getByLabel("사진/영상 선택").evaluate((input) => input === window.__picker && document.getElementById("mediaUploadQueue") === window.__queue), true);
  await value(page.getByRole("textbox", { name: "오늘의 핵심", exact: true }), "보존할 편집");
  await value(page.getByLabel("다음 방향", { exact: true }), "보존할 답변");
  releaseUpload();
  await eventually(() => assert.equal(model.posts.length, 2));
  await disabled(page.getByLabel("사진/영상 선택"), false);
  assert.deepEqual(model.posts.map((post) => post.action), ["initMediaUpload", "uploadMediaChunk"]);
  await cleanErrors(page, model);
});

for (const action of ["approveReport", "editReport", "submit", "convertReport"]) {
  test(`${action} rejection reconciles sent state without another POST`, async ({ page }) => {
    const model = await fixture(page, {
      report: action === "convertReport" ? { url: "" } : {},
      onPost: async (_body, current, route) => {
        current.source.locked = true;
        current.source.report.status = "sent";
        current.source.report.sent = true;
        await route.fulfill({ status: 409, json: { ok: false, error: "이미 발송됨" } });
        return true;
      },
    });
    if (action === "editReport") await page.getByRole("textbox", { name: "오늘의 핵심", exact: true }).fill("수정 문장");
    const name = action === "submit" ? "기록 수정 · 리포트 다시 확인"
      : action === "convertReport" ? "리포트 생성 다시 시도" : "검토 완료 · 회원에게 발송";
    if (name === "검토 완료 · 회원에게 발송") await confirmSend(page);
    else await page.getByRole("button", { name, exact: true }).click();
    await idle(page);
    await text(page.getByRole("alert"), "현재 원본 상태: 전달 미확인");
    await disabled(page.getByRole("button", { name: "기록 수정 잠김", exact: true }));
    assert.equal(model.posts.length, 1);
    assert.equal(model.posts[0].action || "submit", action);
    await cleanErrors(page, model);
  });
}

test("POST timeout is ambiguous, releases busy, reconciles queued and never retries POST", async ({ page }) => {
  const model = await fixture(page);
  model.postMode = "hang";
  await confirmSend(page);
  await eventually(() => assert.equal(model.posts.length, 1));
  await page.clock.runFor(45_000);
  await idle(page);
  await text(page.getByRole("alert"), "서버 처리는 계속될 수 있습니다");
  await text(page.getByRole("alert"), "현재 원본 상태: 발송 대기 중");
  await text(page.getByRole("alert"), "요청 성공 여부는 응답만으로 확인되지 않았습니다");
  await disabled(page.getByRole("button", { name: "발송 대기 중", exact: true }));
  await disabled(page.getByRole("textbox", { name: "오늘의 핵심", exact: true }), false);
  model.source.report.status = "sent";
  model.source.locked = true;
  await tick(page, model);
  await disabled(page.getByRole("button", { name: "발송 결과 확인 필요", exact: true }));
  assert.equal(model.posts.length, 1);
  await cleanErrors(page, model);
});

test("follow-up GET timeout releases busy; pageshow later reconciles", async ({ page }) => {
  const model = await fixture(page, { onPost: async (_body, current) => {
    current.getMode = "hang";
    return false;
  } });
  await confirmSend(page);
  await eventually(() => assert.equal(model.gets, 2));
  await page.clock.runFor(15_000);
  await idle(page);
  await text(page.getByRole("alert"), "상태 조회 시간이 초과");
  await disabled(page.getByRole("textbox", { name: "오늘의 핵심", exact: true }), false);
  model.getMode = "ok";
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await disabled(page.getByRole("button", { name: "발송 대기 중", exact: true }));
  assert.equal(model.posts.length, 1);
  await cleanErrors(page, model);
});

test("polling is bounded, coalesces resume requests and can resume after cap", async ({ page }) => {
  const model = await fixture(page, { report: { status: "queued" } });
  for (let index = 0; index < 90; index += 1) await tick(page, model);
  await text(page.locator("#status"), "자동 상태 확인을 잠시 멈췄습니다");
  const capped = model.gets;
  await page.clock.runFor(60_000);
  assert.equal(model.gets, capped);
  model.getMode = "hang";
  await page.evaluate(() => {
    window.dispatchEvent(new Event("pageshow"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
  });
  await eventually(() => assert.equal(model.gets, capped + 1));
  model.getMode = "ok";
  await page.clock.runFor(15_000);
  await idle(page);
  await tick(page, model);
  assert.equal(model.posts.length, 0);
  await cleanErrors(page, model);
});

test("queued polling continues past 321 seconds and observes delayed delivery", async ({ page }) => {
  const model = await fixture(page, { report: { status: "queued" } });
  for (let index = 0; index < 33; index += 1) await tick(page, model);
  await disabled(page.getByRole("button", { name: "발송 대기 중", exact: true }));
  model.source.report.status = "sent";
  model.source.locked = true;
  await tick(page, model);
  await disabled(page.getByRole("button", { name: "발송 결과 확인 필요", exact: true }));
  assert.equal(model.posts.length, 0);
  await cleanErrors(page, model);
});

for (const action of ["submit", "editReport"]) {
  test(`${action} success reloads same-URL preview, unchanged polling retains it`, async ({ page }) => {
    const model = await fixture(page, { report: action === "submit" ? { status: "queued" } : {} });
    const previewRequests = () => model.requests.filter((request) => request.url.startsWith(`${origin}/report`)).length;
    await eventually(() => assert.equal(previewRequests(), 1));
    await page.getByRole("heading", { name: "회원용 리포트", exact: true }).evaluate((heading) => {
      window.__initialPreview = heading.closest("#reportPanel").querySelector("iframe");
    });
    if (action === "editReport") {
      await page.getByRole("textbox", { name: "오늘의 핵심", exact: true }).fill("미리보기 갱신 문장");
      await confirmSend(page);
    } else {
      await page.getByRole("button", { name: "기록 수정 · 리포트 다시 확인", exact: true }).click();
    }
    await eventually(() => assert.equal(model.posts.length, action === "submit" ? 1 : 2));
    await idle(page);
    await eventually(() => assert.equal(previewRequests(), 2));
    assert.equal(await page.getByRole("heading", { name: "회원용 리포트", exact: true }).evaluate((heading) => {
      const preview = heading.closest("#reportPanel").querySelector("iframe");
      window.__refreshedPreview = preview;
      return preview !== window.__initialPreview && preview.dataset.sourceUrl === "https://private-chart.test/report";
    }), true, "content changes must reload the preview even when the source URL is unchanged");
    model.source.report.status = "queued";
    const getsBeforeResume = model.gets;
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await eventually(() => assert.ok(model.gets > getsBeforeResume));
    await idle(page);
    await tick(page, model);
    assert.equal(previewRequests(), 2, "unchanged status polling must not request the preview again");
    assert.equal(await page.getByRole("heading", { name: "회원용 리포트", exact: true }).evaluate((heading) =>
      heading.closest("#reportPanel").querySelector("iframe") === window.__refreshedPreview), true);
    assert.deepEqual(model.posts.map((post) => post.action || "submit"), action === "submit" ? ["submit"] : ["editReport", "approveReport"]);
    await cleanErrors(page, model);
  });
}

test("stale GET rejection cannot overwrite newer queued approval success", async ({ page }) => {
  let staleRoute;
  const model = await fixture(page, { onGet: async (current, route) => {
    if (current.gets !== 2) return false;
    staleRoute = route;
    return true;
  } });
  await page.locator("#status").evaluate((status) => {
    window.__statusMessages = [];
    window.__statusObserver = new MutationObserver(() => window.__statusMessages.push(status.textContent));
    window.__statusObserver.observe(status, { childList: true, characterData: true, subtree: true });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await eventually(() => assert.ok(staleRoute));
  await confirmSend(page);
  await text(page.locator("#status"), "검토한 리포트를 발송 대기열에 등록했습니다");
  await staleRoute.fulfill({ status: 503, json: { ok: false, error: "과거 조회 실패" } });
  await idle(page);
  await disabled(page.getByRole("button", { name: "발송 대기 중", exact: true }));
  assert.equal(await page.getByRole("alert").count(), 0);
  await text(page.locator("#status"), "검토한 리포트를 발송 대기열에 등록했습니다");
  assert.equal(await page.evaluate(() => window.__statusMessages.some((message) => message.includes("과거 조회 실패"))), false);
  assert.equal(model.gets, 3);
  assert.deepEqual(model.posts.map((post) => post.action), ["approveReport"]);
  await cleanErrors(page, model);
});

test("JSON HTTP 503 POST remains ambiguous and continues GET reconciliation without POST retry", async ({ page }) => {
  const model = await fixture(page, { onPost: async (_body, _current, route) => {
    await route.fulfill({ status: 503, json: { ok: false, error: "합성 서버 처리 오류" } });
    return true;
  } });
  await confirmSend(page);
  await eventually(() => assert.equal(model.posts.length, 1));
  await idle(page);
  await text(page.getByRole("alert"), "합성 서버 처리 오류");
  await text(page.getByRole("alert"), "요청 성공 여부는 응답만으로 확인되지 않았습니다");
  await text(page.getByRole("alert"), "기록 저장됨 · 발송 확인 안 됨");
  assert.equal(model.source.report.status, "draft_created");
  await eventually(() => assert.equal(model.requests.filter((request) => request.url.startsWith(`${origin}/report`)).length, 2));
  await tick(page, model);
  model.source.report.status = "queued";
  await tick(page, model);
  await disabled(page.getByRole("button", { name: "발송 대기 중", exact: true }));
  model.source.report.status = "sent";
  model.source.locked = true;
  await tick(page, model);
  await disabled(page.getByRole("button", { name: "발송 결과 확인 필요", exact: true }));
  assert.deepEqual(model.posts.map((post) => post.action), ["approveReport"]);
  await cleanErrors(page, model);
});

test("ambiguous content POST reloads again when delayed same-URL source changes, then retains stable preview", async ({ page }) => {
  const model = await fixture(page, { onPost: async (_body, _current, route) => {
    await route.fulfill({ status: 503, json: { ok: false, error: "저장 응답 미확인" } });
    return true;
  } });
  const previewRequests = () => model.requests.filter((request) => request.url.startsWith(`${origin}/report`)).length;
  await eventually(() => assert.equal(previewRequests(), 1));
  await page.getByLabel("다음 방향", { exact: true }).fill("서버에서 늦게 저장되는 기록");
  await page.getByRole("button", { name: "기록 수정 · 리포트 다시 확인", exact: true }).click();
  await eventually(() => assert.equal(model.posts.length, 1));
  await idle(page);
  await text(page.getByRole("alert"), "요청 성공 여부는 응답만으로 확인되지 않았습니다");
  await eventually(() => assert.equal(previewRequests(), 2));
  await value(page.getByRole("textbox", { name: "오늘의 핵심", exact: true }), "저장된 핵심");
  assert.equal(await page.evaluate(() => state.previewRefreshNeeded), false, "the immediate old-source GET must consume the one-shot refresh flag");
  await page.getByRole("heading", { name: "회원용 리포트", exact: true }).evaluate((heading) => {
    window.__oldSourcePreview = heading.closest("#reportPanel").querySelector("iframe");
  });
  model.source.report.summary = "서버 처리가 끝난 뒤 달라진 핵심";
  await tick(page, model);
  await eventually(() => assert.equal(previewRequests(), 3));
  await value(page.getByRole("textbox", { name: "오늘의 핵심", exact: true }), "서버 처리가 끝난 뒤 달라진 핵심");
  assert.equal(await page.getByRole("heading", { name: "회원용 리포트", exact: true }).evaluate((heading) => {
    const preview = heading.closest("#reportPanel").querySelector("iframe");
    window.__eventualSourcePreview = preview;
    return preview !== window.__oldSourcePreview && preview.dataset.sourceUrl === "https://private-chart.test/report";
  }), true, "eventually changed source must reload even after the immediate refresh flag was consumed");
  await tick(page, model);
  assert.equal(previewRequests(), 3, "unchanged source polling must retain the eventual preview");
  assert.equal(await page.getByRole("heading", { name: "회원용 리포트", exact: true }).evaluate((heading) =>
    heading.closest("#reportPanel").querySelector("iframe") === window.__eventualSourcePreview), true);
  assert.equal(model.posts.length, 1);
  assert.equal(model.posts[0].mode, "post");
  assert.equal(model.posts[0].answers.nextDirection, "서버에서 늦게 저장되는 기록");
  await cleanErrors(page, model);
});

test("refresh restores text and choices in the same chart without submitting", async ({ page }) => {
  const model = await fixture(page);
  await page.locator('textarea[name="nextDirection"]').fill("작성 중 남긴 다음 방향");
  await page.locator('input[name="focusAreas"][value="목"]').check();
  await page.locator('input[name="changes"][value="기타"]').check();
  await page.locator('textarea[name="changesOther"]').fill("기타 메모 이어 쓰기");
  await page.locator("#reportSummaryEdit").fill("저장 전 회원용 문장");
  await text(page.locator("#draftStatus"), "이 탭에 임시저장");
  await page.reload();
  await value(page.locator('textarea[name="nextDirection"]'), "작성 중 남긴 다음 방향");
  assert.equal(await page.locator('input[name="focusAreas"][value="목"]').isChecked(), true);
  await value(page.locator('textarea[name="changesOther"]'), "기타 메모 이어 쓰기");
  await value(page.locator("#reportSummaryEdit"), "저장 전 회원용 문장");
  assert.equal(model.posts.length, 0);
  const keys = await page.evaluate(() => Object.keys(sessionStorage));
  assert.ok(keys.every(key => /^archive-private-draft:v1:[0-9a-f]{64}:(post|report)$/.test(key)));
  await page.goto(url.replace("synthetic-token", "another-token"));
  await expandEditors(page);
  await value(page.locator('textarea[name="nextDirection"]'), "저장된 기록");
  await value(page.locator("#reportSummaryEdit"), "저장된 핵심");
  assert.equal(model.posts.length, 0);
  await cleanErrors(page, model);
});

test("a newer server record and expired drafts are not overwritten on refresh", async ({ page }) => {
  const model = await fixture(page);
  await page.locator('textarea[name="nextDirection"]').fill("이전 로컬 초안");
  await page.locator("#reportSummaryEdit").fill("만료될 문장");
  await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(value => value.endsWith(":report"));
    const data = JSON.parse(sessionStorage.getItem(key));
    data.time = Date.now() - 13 * 3600000;
    sessionStorage.setItem(key, JSON.stringify(data));
  });
  model.source.existingAnswers.post.nextDirection = "새로 저장된 원본";
  await page.reload();
  await expandEditors(page);
  await value(page.locator('textarea[name="nextDirection"]'), "새로 저장된 원본");
  await value(page.locator("#reportSummaryEdit"), "저장된 핵심");
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  assert.equal(model.posts.length, 0);
  await cleanErrors(page, model);
});

test("confirmed record save removes temporary text but does not approve or send", async ({ page }) => {
  const model = await fixture(page);
  await page.locator('textarea[name="nextDirection"]').fill("정식 저장할 내용");
  await text(page.locator("#draftStatus"), "이 탭에 임시저장");
  await page.locator("#submitButton").click();
  await idle(page);
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  assert.deepEqual(model.posts.map(p => p.mode || p.action), ["post"]);
  await cleanErrors(page, model);
});

test("save area stays below the form when a phone viewport shrinks during typing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const model = await fixture(page);
  const field = page.locator('textarea[name="nextDirection"]');
  await field.fill("화면 이동 없이 입력");
  await page.setViewportSize({ width: 390, height: 430 });
  const layout = await page.evaluate(() => {
    const actions = document.querySelector(".actions");
    const rect = actions.getBoundingClientRect();
    const sections = document.querySelector("#sections").getBoundingClientRect();
    return { position: getComputedStyle(actions).position, actionTop: rect.top, fieldsBottom: sections.bottom,
      focused: document.activeElement?.getAttribute("name") };
  });
  assert.equal(layout.position, "static");
  assert.ok(layout.actionTop >= layout.fieldsBottom);
  assert.equal(layout.focused, "nextDirection");
  assert.equal(model.posts.length, 0);
  await cleanErrors(page, model);
});

test("a stale queued approval with an actual exclusion shows terminal status beside the action", async ({ page }) => {
  const model = await fixture(page, { report: { status: "queued", delivery: {
    status: "blocked", reason: "수신 제외 설정으로 알림톡을 보내지 않아요.",
  } } });
  await text(page.locator("[data-report-delivery]"), "미발송");
  await text(page.locator("[data-report-delivery]"), "수신 제외 설정");
  await disabled(page.getByRole("button", { name: "발송할 수 없음" }));
  const refresh = page.getByRole("button", { name: "발송 상태 확인" });
  model.source.report.delivery = { status: "retry_available", reason: "이전 요청은 미발송됐어요." };
  await refresh.click();
  await disabled(page.getByRole("button", { name: "발송 다시 요청" }), false);
  assert.equal(model.posts.length, 0, "GET status checks never re-send");
});

test("saved approval survives a failed readback, checks at 2s and 5s, never repeats the POST", async ({ page }) => {
  const model = await fixture(page, { onPost: async (body, current, route) => {
    if (body.action !== "approveReport") return false;
    current.getMode = "error";
    await route.fulfill({ json: { ok: true, reportStatus: "queued", message: "발송 요청을 저장했어요." } });
    return true;
  } });
  await confirmSend(page);
  await text(page.getByRole("alert"), "합성 조회 오류");
  await disabled(page.getByRole("button", { name: "발송 대기 중", exact: true }));
  await idle(page);
  model.getMode = "";
  Object.assign(model.source.report, { status: "sent", sent: true, delivery: { status: "submitted" } });
  await tick(page, model, 2000);
  await text(page.locator("[data-report-delivery]"), "전달 확인 중");
  model.source.report.delivery = { status: "delivered", at: "2026-12-09T06:00:00Z" };
  await tick(page, model, 3000);
  await text(page.locator("[data-report-delivery]"), "카카오 전달 완료");
  assert.deepEqual(model.posts.map(post => post.action), ["approveReport"]);
});

test("provider acceptance remains pending until a separate delivery readback", async ({ page }) => {
  const model = await fixture(page, { report: { status: "sent", sent: true, delivery: { status: "submitted" } } });
  await text(page.locator("[data-report-delivery]"), "전달 확인 중");
  await disabled(page.getByRole("button", { name: "전달 확인 중" }));
  model.source.report.delivery = { status: "delivered", at: "2026-12-09T06:00:00Z" };
  await page.getByRole("button", { name: "발송 상태 확인" }).click();
  await text(page.locator("[data-report-delivery]"), "카카오 전달 완료");
  assert.equal(await page.locator("[data-approve-report]").isDisabled(), true);
  assert.equal(await page.locator("[data-approve-report]").isVisible(), false);
  assert.equal(await page.locator("#editionLink").isVisible(), true);
  assert.equal(model.posts.length, 0);
});

async function checkLayout(page) {
  const layout = await page.evaluate(() => {
    const visible = el => el.getBoundingClientRect().height > 0;
    const controls = [...document.querySelectorAll("summary,button,.primary")].filter(visible);
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      clipped: controls.some(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1),
      small: controls.some(el => el.getBoundingClientRect().height < 44),
      orange: controls.filter(el => getComputedStyle(el).backgroundColor === "rgb(239, 75, 35)").length,
    };
  });
  assert.deepEqual(layout, { overflow: false, clipped: false, small: false, orange: 1 });
}

for (const width of [320, 390, 768, 1440]) {
  test(`instructor chart · mobile folds, approval dialog, receipts and keyboard at ${width}px`, async ({ page }) => {
    const height = width === 320 ? 640 : 844;
    await page.setViewportSize({ width, height });
    page.setDefaultTimeout(4500);
    const model = await fixture(page, { collapsed: true,
      chart: {
        memberName: "예시 회원", sessionNumber: 8, staffName: "예시 강사", lessonTime: "12월 17일(목) 11:00",
        passProgress: { total: 10, round: 3, remaining: 7, planned: false, observedAt: "2026-12-17T02:35:00Z" },
        existingAnswers: { post: { focusAreas: ["흉곽", "어깨"], equipment: ["리포머"], changes: ["호흡 연결 개선"], nextDirection: "합성 기록" } },
      },
      report: { summary: "흉곽과 어깨 움직임을 연결해 호흡이 한결 편안해졌어요.",
        nextDirection: "다음 수업에서는 날숨에 갈비뼈를 부드럽게 닫는 연습을 이어갈게요.", delivery: { status: "ready" } },
    });
    const capture = async stage => {
      if (process.env.PRIVATE_REPORT_BROWSER_QA === "1" && width === 390) {
        await page.screenshot({ path: `artifacts/report-editions/chart-${browser.browserType().name()}-${stage}-390.png` });
      }
    };
    const review = page.locator("[data-approve-report]");
    const link = page.locator("#editionLink");
    assert.equal(await page.locator(".brand").innerText(), "ARCHIVE");
    await text(page.locator("#meta"), "예시 회원님");
    await text(page.locator("#meta .pass-line"), "10회권 · 3회차 · 잔여 7회");
    await text(page.locator("#meta"), "누적 8회차");
    await text(page.locator("[aria-current=step]"), "미리보기");
    assert.equal(await page.locator("details.fold[open]").count(), 0);
    assert.equal(await link.isVisible(), false);
    await checkLayout(page);
    await capture("review");
    await page.locator("[data-toggle-preview]").click();
    assert.equal(await page.locator("#fullPreview").isVisible(), true);
    await page.locator("[data-toggle-preview]").click();
    await page.locator("#references > summary").click();
    await text(page.locator("#summary"), "직전회차");
    await page.locator("#references > summary").click();
    await page.locator(".report-edit > summary").click();
    const editor = page.locator("#reportNextDirectionEdit");
    const nextDirection = "다음 시간에는 호흡에 맞춰 팔을 움직이는 연습을 이어갈게요.";
    await editor.fill(nextDirection);
    await page.setViewportSize({ width, height: 380 });
    await editor.evaluate(el => el.scrollIntoView({ block: "center" }));
    assert.deepEqual(await editor.evaluate(el => {
      const dock = document.getElementById("reportDock");
      const box = el.getBoundingClientRect();
      return [document.activeElement === el, getComputedStyle(dock).position, box.bottom <= dock.getBoundingClientRect().top,
        box.top >= 0 && box.bottom <= innerHeight, getComputedStyle(el).fontSize];
    }), [true, "static", true, true, "16px"]);
    await page.setViewportSize({ width, height });
    await page.locator(".report-edit > summary").click();
    await text(page.locator("[data-preview-direction]"), nextDirection);
    await review.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await text(dialog, nextDirection);
    assert.equal(await page.evaluate(() => document.activeElement.id), "cancelApproval");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.hasAttribute("data-approve-report")), true);
    assert.equal(model.posts.length, 0);
    if (width <= 390) await review.tap();
    else await review.click();
    await dialog.waitFor();
    await capture("confirm");
    await page.locator("#confirmApproval").evaluate(el => { el.click(); el.click(); });
    await idle(page);
    assert.deepEqual(model.posts.map(p => p.action), ["editReport", "approveReport"]);
    assert.equal(model.posts[0].nextDirection, nextDirection);
    assert.deepEqual(model.posts.map(p => p.reviewRevision), ["reviewed", "edited"]);
    await text(page.locator("[data-report-delivery]"), "발송 승인이 저장됐어요");
    await disabled(review);
    assert.equal(await link.isVisible(), false);
    model.source.locked = true;
    Object.assign(model.source.report, { status: "sent", sent: true, canEdit: false, delivery: { status: "submitted" } });
    await page.locator("[data-refresh-report]").click();
    await text(page.locator("[data-report-delivery]"), "발송 접수 · 전달 확인 중");
    assert.equal(await link.isVisible(), false);
    await disabled(review);
    model.source.report.delivery = { status: "delivered", at: "2026-12-17T09:35:00.000Z" };
    await tick(page, model);
    await text(page.locator("[data-report-delivery]"), "카카오 전달 완료");
    assert.match(await page.locator("[data-delivery-detail]").innerText(), /오후\s*6:35/);
    assert.equal(await link.isVisible(), true);
    assert.equal(await link.getAttribute("href"), "https://core.archivepilates.com/private/");
    assert.equal(await link.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(await page.locator("#reportSummaryEdit").count(), 0);
    await checkLayout(page);
    await page.evaluate(() => scrollTo(0, 0));
    await capture("delivered");
    assert.equal(model.posts.length, 2);
    await cleanErrors(page, model);
  }, width <= 390);
}

test("legacy records are not presented as pass one, and zero is distinct from unknown", async ({ page }) => {
  await fixture(page, { chart: { sessionNumber: 21, passProgress: null } });
  await text(page.locator("#meta"), "누적 21회차");
  await text(page.locator("#meta .pass-line"), "수강권 회차·잔여 확인 필요");
  for (const [remaining, label] of [[null, "수강권 회차·잔여 확인 필요"], [0, "10회권 · 회차 확인 필요 · 잔여 0회"]]) {
    assert.equal(await page.evaluate(value => passLine({ passProgress: { total: 10, round: null, remaining: value } }), remaining), label);
  }
});

test("invalid chart access never exposes a report, action or correction route", async ({ page }) => {
  const model = await fixture(page, { denied: true, onGet: async (_model, route) => {
    await route.fulfill({ status: 403, json: { ok: false, error: "차트 링크를 확인할 수 없습니다." } });
    return true;
  }});
  await text(page.getByRole("alert"), "차트 링크를 확인");
  assert.equal(await page.locator("button:visible,a:visible,iframe,#form:visible").count(), 0);
  assert.equal(model.posts.length, 0);
});

test("a failed delivery received during review cannot authorize another send", async ({ page }) => {
  const model = await fixture(page, { collapsed: true });
  await page.locator("[data-approve-report]").click();
  await page.getByRole("dialog").waitFor();
  Object.assign(model.source.report, { sent: true, status: "sent", delivery: { status: "failed", reason: "전달 실패" } });
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await idle(page);
  await text(page.locator("[data-report-delivery]"), "발송 실패");
  assert.equal(await page.locator("#confirmation").isVisible(), false);
  await disabled(page.locator("[data-approve-report]"));
  assert.equal(await page.locator("#editionLink").isVisible(), false);
  assert.equal(model.posts.length, 0);
});

for (const status of [400, 403]) {
  test(`access rejected (${status}) after opening confirmation hides chart and stops all approvals`, async ({ page }) => {
    const model = await fixture(page, { collapsed: true, onGet: async (current, route) => {
      if (current.gets === 1) return false;
      await route.fulfill({ status, json: { ok: false, error: "접근 불가" } });
      return true;
    }});
    await page.locator("[data-approve-report]").click();
    await page.getByRole("dialog").waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await idle(page);
    await text(page.getByRole("alert"), "차트 접근");
    assert.equal(await page.locator("#confirmation:visible,#reportDock:visible,#meta:visible,#form:visible,#reportPanel:visible").count(), 0);
    await page.locator("#confirmApproval").evaluate(button => button.click());
    assert.equal(model.posts.length, 0);
  });
}

test("an unavailable edit readback never falls through to approval", async ({ page }) => {
  const model = await fixture(page, { onPost: async (body, _model, route) => {
    assert.equal(body.action, "editReport");
    await route.fulfill({ json: { ok: true } });
    return true;
  }});
  await page.locator("#reportSummaryEdit").fill("");
  await page.locator("[data-approve-report]").click();
  await text(page.getByRole("alert"), "핵심 문장");
  assert.equal(model.posts.length, 0);
  await page.locator("#reportSummaryEdit").fill("수정   내용");
  await confirmSend(page);
  await idle(page);
  await text(page.getByRole("alert"), "발송은 승인하지 않았습니다");
  assert.equal(model.posts[0].summary, "수정 내용");
  assert.deepEqual(model.posts.map(p => p.action), ["editReport"]);
  await cleanErrors(page, model);
});

test("no approval without the preview revision and no edition without a delivery timestamp", async ({ page }) => {
  const model = await fixture(page, { collapsed: true, report: { reviewRevision: "" } });
  await disabled(page.locator("[data-approve-report]"));
  await text(page.locator("#dockNote"), "최신 미리보기");
  Object.assign(model.source.report, { sent: true, status: "sent", delivery: { status: "delivered" } });
  await page.locator("[data-refresh-report]").click();
  await text(page.locator("[data-report-delivery]"), "카카오 전달 완료");
  assert.equal(await page.locator("#editionLink").isVisible(), false);
  assert.equal(model.posts.length, 0);
});

test("a mobile media deep link opens both folds, not an approval", async ({ page }) => {
  const model = await fixture(page, { url: url + "&focus=media", collapsed: true });
  await page.clock.runFor(100);
  assert.equal(await page.locator("#mediaFiles").isVisible(), true);
  assert.equal(model.posts.length, 0);
}, true);
