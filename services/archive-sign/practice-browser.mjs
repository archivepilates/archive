import { hash, check } from "./pilot.mjs";
import { readFileSync } from "node:fs";
const terms = JSON.parse(
  readFileSync(
    new URL(
      "../../firebase/kangsain-functions/functions/src/alimtalk/instructorSignTerms.json",
      import.meta.url,
    ),
  ),
);
export async function verifyPractice(browser, sign, simulate) {
  for (const width of [390, 1366]) {
    const p = await browser.newPage({
      viewport: { width, height: 844 },
      serviceWorkers: "block",
    });
    p.setDefaultTimeout(7000);
    const { origin, pathname, hash: fragment } = new URL(sign);
    let calls = 0,
      unexpected = 0;
    await p.route("**/*", async (route) => {
      const x = route.request(),
        url = new URL(x.url());
      if (
        url.origin === origin &&
        x.method() === "GET" &&
        (url.pathname.startsWith("/signatures/") ||
          url.pathname === "/assets/core-desk-theme.css") &&
        !url.search
      )
        return route.continue();
      if (
        url.href === origin + "/api/archive-sign" &&
        x.method() === "POST" &&
        ++calls === 1 &&
        x.postData() ===
          JSON.stringify({ op: "practice", key: fragment.slice(10) })
      ) {
        if (simulate)
          return route.fulfill({ json: simulate(x.postDataJSON()) });
        return route.continue();
      }
      unexpected++;
      return route.abort();
    });
    await p.goto(sign, { waitUntil: "networkidle" });
    check(p.url() === origin + pathname && calls === 0);
    await p.locator("#request").click();
    await p.locator("#document").waitFor();
    const images = await p
      .locator(".original>img")
      .evaluateAll(async (imgs) => {
        await Promise.all(imgs.map((img) => img.decode()));
        return imgs.map((img) => img.src.split(",")[1]);
      });
    check(
      images.length === 3 &&
        hash(Buffer.from(images[1], "base64")) === terms.page2,
    );
    check(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    for (const k of ["web", "media", "personal"])
      await p.locator("input[name=" + k + "][value=동의]").check();
    const click = (text) => p.getByText(text, { exact: true }).first().click();
    await click("서명하기");
    const pad = p.locator("canvas").first();
    await pad.scrollIntoViewIfNeeded();
    const { x, y } = await pad.boundingBox();
    await p.mouse.move(x + 28, y + 54);
    await p.mouse.down();
    for (const [a, b] of [
      [68, 25],
      [46, 81],
      [125, 44],
      [170, 68],
    ])
      await p.mouse.move(x + a, y + b, { steps: 6 });
    await p.mouse.up();
    await click("서명 적용");
    await p.locator(".original button img").waitFor();
    await click("체험 완료");
    await p.getByText(/제출이나 저장 없이 종료/).waitFor();
    check(calls === 1 && unexpected === 0);
    await p.close();
  }
}
