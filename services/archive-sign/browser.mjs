import { pinnedPages } from "./pages.mjs";
import { catalog } from "./contracts.mjs";
const blanks = process.argv.includes("--blanks");
import { validate } from "./evidence.mjs";
import { chromium, webkit, devices } from "playwright";
const mobileSafari = process.argv.includes("--webkit");
import { preview } from "./preview.mjs";
import { once } from "node:events";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const server = preview(
  blanks
    ? {
        loadPages: pinnedPages(
          new URL("../../artifacts/archive-sign/blank/", import.meta.url),
          catalog,
        ),
      }
    : {},
).listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;
const out = "../../artifacts/archive-sign/" + (mobileSafari ? "webkit-ios/" : blanks ? "inline/" : "");
await mkdir(out, { recursive: true });
const browser = await (mobileSafari ? webkit : chromium).launch({
  executablePath: mobileSafari ? process.env.WEBKIT_BIN : process.env.CHROME_BIN,
});
const others = [
  "refund",
  "attendance",
  "membership",
  "remote",
  "kids",
  "fixed",
  "freelance",
  "director",
  "employment",
  "employment2026",
];
try {
  for (const [i, width] of [
    [1, 390],
    [2, 1366],
    ...(mobileSafari ? [] : others).map((k) => [k, 390]),
  ]) {
    const instructor = typeof i === "number",
      key = instructor ? "sample" + i : "case-" + i,
      order = instructor ? "TEST-000" + i : "TEST-" + i;
    const context = await browser.newContext({
      viewport: { width, height: 850 },
      hasTouch: i === 1,
      deviceScaleFactor: i === 1 ? 2 : 1,
      isMobile: i === 1,
      ...(mobileSafari && i === 1 ? devices["iPhone 13"] : {}),
      locale: "ko-KR",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    page.on("pageerror", (e) => console.log(e.message));
    page.on("dialog", (d) => d.accept());
    const click = (p, t) => p.getByText(t, { exact: true }).first().click();
    const capture = async (p, n) => {
      await p.screenshot({
        path: out + n + (instructor ? width : i) + ".png",
        fullPage: true,
      });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    };
    await page.goto(base);
    await writeFile(
      out + "demo-public.pem",
      await (await page.request.get(base + "/demo-public.pem")).text(),
    );
    try {
      await page.waitForSelector(".mobile-nav-toggle", { state: "attached" });
      if (await page.locator(".mobile-nav-toggle").isVisible())
        await page.locator(".mobile-nav-toggle").click();
      await page.locator("[data-core-nav-group=members] summary").click();
      await click(page, "전자서명");
      await page.locator("[name=key]").fill(key);
      await click(page, "발급 전 대조");
      await click(page, "문서 생성");
      await click(page, "최초 발송");
      await click(page, "진행 중");
      await page.locator(".row").first().waitFor();
      await capture(page, "progress");
      const member = await page.context().newPage();
      member.setDefaultTimeout(4500);
      member.on("dialog", (d) => d.accept());
      await member.goto(base + "/inbox");
      const target = await member.locator("a").last().getAttribute("href");
      const previewResponse = await member.request.get(base + target);
      assert.equal(previewResponse.status(), 200);
      assert(
        !/010000000|가상회원[12]|TEST-000/.test(await previewResponse.text()),
      );
      const requests = [];
      member.on("request", (req) =>
        requests.push({
          url: req.url(),
          referer: req.headers().referer,
          method: req.method(),
        }),
      );
      await member.locator("a").last().click();
      await member.waitForURL(
        (url) => !url.hash && url.pathname.endsWith("/sign/"),
      );
      assert.equal(await member.locator("#terms").innerText(), "");
      assert.equal(await member.locator("input[name=code]").count(), 0);
      assert(
        requests.every(
          (r) =>
            r.method === "GET" &&
            r.url.startsWith(base + "/") &&
            !r.url.includes(target.split(".").at(-1)),
        ),
      );
      await click(member, "문서 확인하기");
      await member.locator("#document").waitFor();
      assert(
        !/010000000|가상회원[12]|TEST-000/.test(
          await member.locator("#terms").innerText(),
        ),
      );
      for (const field of await member.locator("#fields input").all()) {
        const name = await field.getAttribute("name");
        const type = await field.getAttribute("type");
        if (type === "radio") {
          if ((await field.getAttribute("value")) === "동의")
            await field.check();
          continue;
        }
        if (type === "checkbox") await field.check();
        else if (await field.isEditable())
          await field.fill(
            type === "date"
              ? "1995-01-01"
              : name === "signer"
                ? "가상회원" + i
                : name === "affiliation"
                  ? "가상 필라테스 센터"
                  : name === "experience"
                    ? "3년"
                    : name === "address"
                      ? "가상시 예시로 10"
                      : name === "account"
                        ? "000000000000"
                        : name === "bank"
                          ? "가상은행"
                          : name === "holder"
                            ? "가상인"
                            : "TEST",
          );
      }
      await member.check("#consent");
      if (!instructor) await member.check("#privacy");
      else {
        assert.equal(await member.locator(".original").count(), 3);
        await member
          .locator(".original>img")
          .evaluateAll((imgs) => Promise.all(imgs.map((el) => el.decode())));
        await click(member, "원본 확대");
        await member.locator("#fields.large").waitFor();
        await click(member, "화면에 맞춤");
        await click(member, "서명하기");
      }
      for (const pad of await member.locator("canvas").all()) {
        await pad.scrollIntoViewIfNeeded();
        const { x, y } = await pad.boundingBox();
        if (i === 1)
          await member.screenshot({ path: out + "ARCHIVE-sign-pad.png" });
        await member.mouse.move(x + 30, y + 60);
        await member.mouse.down();
        for (const [a, b] of [
          [60, 25],
          [46, 82],
          [123, 45],
          [180, 70],
        ])
          await member.mouse.move(x + a, y + b, { steps: 6 });
        await member.mouse.up();
      }
      if (instructor) {
        await click(member, "서명 적용");
        await member.locator(".original button img").waitFor();
        if (i === 1)
          for (const n of [1, 2, 3])
            await member
              .locator(".original")
              .nth(n - 1)
              .screenshot({ path: out + "ARCHIVE-page-" + n + ".png" });
      }
      await capture(member, "member");
      await click(member, "서명 완료");
      await member.getByText("PDF 저장").waitFor();
      assert(
        requests.every(
          (r) =>
            r.url.startsWith(base + "/") &&
            !r.url.includes(target.split(".").at(-1)) &&
            (!r.referer || !r.referer.includes("#")),
        ),
      );
      assert.equal(requests.filter((r) => r.method === "POST").length, 2);
      if (i === 1) {
        const copy = member.waitForEvent("download");
        await click(member, "PDF 저장");
        await (await copy).saveAs(out + "ARCHIVE-Instructor-Signed.pdf");
      }
      await click(page, "새로고침");
      await page.locator(".row").first().waitFor({ state: "detached" });
      await click(page, "완료");
      await page.locator("#query").fill(order);
      await page.locator(".row").first().click();
      const dl = page.waitForEvent("download");
      await click(page, "PDF 다운로드");
      await (await dl).saveAs(out + "signup" + i + ".pdf");
      const evidence = page.waitForEvent("download");
      await click(page, "증빙 다운로드");
      const proof = await evidence;
      await proof.saveAs(out + "signup" + i + ".json");
      await writeFile(
        out + "id" + i + ".txt",
        proof.suggestedFilename().slice(0, -5),
      );
      const bundle = JSON.parse(await readFile(out + "signup" + i + ".json"));
      validate(
        bundle,
        await readFile(out + "demo-public.pem"),
        proof.suggestedFilename().slice(0, -5),
      );
      assert.deepEqual(
        await readFile(out + "signup" + i + ".pdf"),
        Buffer.from(bundle.pdf, "base64"),
      );
      if (i === 1)
        assert.deepEqual(
          await readFile(out + "ARCHIVE-Instructor-Signed.pdf"),
          Buffer.from(bundle.pdf, "base64"),
        );
      await capture(page, "complete");
      console.log(key, width, "OK");
      await context.close();
    } catch (e) {
      for (const p of page.context().pages())
        console.log((await p.locator("body").innerText()).slice(0, 430));
      throw e;
    }
  }
} finally {
  await browser.close();
  server.close();
}
