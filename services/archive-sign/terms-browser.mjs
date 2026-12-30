// Drive the actual signing entry point against the isolated emulator and the mock ATA payload.
import { chromium, devices } from "playwright";
import { createRequire } from "node:module";
const { webkit } = createRequire(
  new URL("../../package.json", import.meta.url),
)("playwright");
import { preview } from "./preview.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { hash } from "./pilot.mjs";
import { mkdir } from "node:fs/promises";
export async function exerciseTerms({
  api,
  open,
  spec,
  name,
  width,
  pageDigest,
  selected,
}) {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:48080");
  const server = preview().listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const safari = process.env.TERMS_WEBKIT === "1" && width === 390;
  const browser = await (safari ? webkit : chromium).launch({
    executablePath: safari ? process.env.WEBKIT_BIN : process.env.CHROME_BIN,
  });
  const out = "../../artifacts/archive-sign/terms/";
  await mkdir(out, { recursive: true });
  try {
    const page = await browser.newPage({
      ...(width === 390 ? devices["iPhone 13"] : {}),
      viewport: { width, height: 844 },
      locale: "ko-KR",
    });
    page.setDefaultTimeout(8000);
    page.on("dialog", (d) => d.accept());
    let response, signed;
    const calls = [];
    await page.route("**/*", async (route) => {
      const req = route.request();
      assert(
        req.url().startsWith(base + "/") && !req.url().includes(open.link),
      );
      if (req.url() !== base + "/api/archive-sign") return route.continue();
      const body = req.postDataJSON();
      calls.push(body.op);
      if (body.op === "open") {
        assert.deepEqual(body, open);
        response = await api(body);
        assert.equal(response.lessonDate, selected);
        assert.equal(response.pages.length, 3);
        assert.equal(
          hash(Buffer.from(response.pages[1], "base64")),
          pageDigest,
          selected,
        );
        return route.fulfill({ json: response });
      }
      assert.equal(body.op, "sign");
      assert.equal(body.id, open.id);
      assert.equal(body.sourceHash, response.sourceHash);
      signed = await api(body);
      return route.fulfill({ json: signed });
    });
    const url = new URL(
      spec.buttons[2].linkMo.replace("#{서명키}", open.id + "." + open.link),
    );
    assert.equal(url.origin, "https://core.archivepilates.com");
    await page.goto(base + url.pathname + url.hash);
    assert(!page.url().includes(open.link));
    assert.equal(calls.length, 0);
    await page.locator("#request").click();
    await page.locator("#document").waitFor();
    await page.getByText("수강일 " + selected, { exact: true }).waitFor();
    assert.equal(await page.locator(".original").count(), 3);
    const click = (t) => page.getByText(t, { exact: true }).first().click();
    await page
      .locator(".original>img")
      .evaluateAll((imgs) => Promise.all(imgs.map((el) => el.decode())));
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    for (const [field, value] of Object.entries({
      signer: name,
      birth: "1990-01-01",
      affiliation: "가상센터",
    }))
      await page.locator("input[name=" + field + "]").fill(value);
    for (const k of ["web", "media", "personal"])
      await page.locator("input[name=" + k + "][value=동의]").check();
    await page.check("#consent");
    await click("원본 확대");
    await page.locator("#fields.large").waitFor();
    await click("화면에 맞춤");
    await click("서명하기");
    const pad = page.locator("canvas").first();
    await pad.scrollIntoViewIfNeeded();
    const { x, y } = await pad.boundingBox();
    await page.mouse.move(x + 28, y + 54);
    await page.mouse.down();
    for (const [a, b] of [
      [68, 25],
      [46, 81],
      [125, 44],
      [170, 68],
    ])
      await page.mouse.move(x + a, y + b, { steps: 6 });
    await page.mouse.up();
    await click("서명 적용");
    await page.locator(".original button img").waitFor();
    await page.screenshot({
      path: out + (safari ? "webkit" : "chromium") + width + ".png",
      fullPage: true,
    });
    await click("서명 완료");
    await page.getByText("PDF 저장").waitFor();
    assert.deepEqual(calls, ["open", "sign"]);
    assert.equal(signed.status, "done");
    return signed;
  } finally {
    await browser.close();
    server.close();
  }
}
