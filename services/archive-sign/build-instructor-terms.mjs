// Offline form compiler. Use the approved master and the existing application font.
// The master stays private. Never render a signed document as a new template.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";
import { hash } from "./pilot.mjs";
const { PNG } = createRequire(import.meta.url)(
  "playwright-core/lib/utilsBundle",
);
const root = new URL("../../artifacts/archive-sign/blank/", import.meta.url);
const src = new URL(
  "../../firebase/kangsain-functions/functions/src/",
  import.meta.url,
);
const load = (name) =>
  JSON.parse(readFileSync(new URL("alimtalk/" + name + ".json", src)));
const master = load("instructorSignForm"),
  revision = load("instructorSignTerms");
assert.equal(
  hash(JSON.stringify(master)),
  "78ac84d0bf354b519653e66e5d4834fb399a50a5bcb9051ffb0e3d74eae26340",
);
assert.equal(revision.version, "31-inline-2");
const pages = master.attachments.map((h, i) => {
  const bytes = readFileSync(new URL("8-" + i + ".png", root));
  assert.equal(hash(bytes), h);
  return bytes;
});
const { width, height, data } = PNG.sync.read(pages[1]);
assert.equal(width, 793);
assert.equal(height, 1123);
const font = readFileSync(new URL("assets/NotoSansKR.ttf", src));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
});
try {
  const context = await browser.newContext({
    offline: true,
    viewport: { width: 656, height: 55 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.setContent(`<meta charset="utf-8"><style>
    @font-face{font-family:Archive;src:url(data:font/ttf;base64,${font.toString("base64")})}
    body{margin:0;background:white;color:#171717;font:13px/18px Archive;white-space:nowrap}
    div:last-of-type{font-size:12px;color:#333}
  </style>`);
  const fits = await page.evaluate(async (rows) => {
    rows.forEach((text, i) => {
      const el = document.createElement("div");
      el.textContent = (i === 2 ? "※ " : "- ") + text;
      document.body.append(el);
    });
    await document.fonts.load("13px Archive");
    await document.fonts.ready;
    return (
      document.fonts.check("13px Archive") &&
      document.body.scrollWidth <= innerWidth &&
      document.body.scrollHeight <= innerHeight
    );
  }, revision.cancellation);
  assert(fits);
  const terms = PNG.sync.read(await page.screenshot());
  const output = new PNG({ width, height });
  data.copy(output.data);
  PNG.bitblt(terms, output, 0, 0, 656, 55, 72, 195);
  const bytes = PNG.sync.write(output);
  const digest = hash(bytes);
  console.log("page2", digest);
  assert.equal(digest, revision.page2);
  const target = new URL("8-1-31-inline-2.png", root);
  if (existsSync(target)) assert.equal(hash(readFileSync(target)), digest);
  else writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
  const back = PNG.sync.read(readFileSync(target));
  let changed = 0;
  for (let i = 0; i < width * height; i++) {
    if (data.readUInt32BE(i * 4) === back.data.readUInt32BE(i * 4)) continue;
    const y = Math.floor(i / width),
      x = i % width;
    assert(y >= 195 && y < 250 && x >= 72 && x < 728);
    changed++;
  }
  assert(changed > 0);
  console.log({ changed, unchanged: width * height - changed });
} finally {
  await browser.close();
}
