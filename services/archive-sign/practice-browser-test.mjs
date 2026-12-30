import { chromium } from "playwright";
import { preview } from "./preview.mjs";
import { practice } from "./practice.mjs";
import { verifyPractice } from "./practice-browser.mjs";
import { demoPages } from "./demo.mjs";
import { hash } from "./pilot.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
const key = "a".repeat(40),
  env = {
    ARCHIVE_PRACTICE_HASH: hash(key),
    ARCHIVE_PRACTICE_UNTIL: Date.now() + 300000,
  };
const body = { op: "practice", key };
for (const patch of [
  { key: "b".repeat(40) },
  { op: "open" },
  { id: "bad" },
  { session: "bad" },
])
  assert.throws(() => practice({ ...body, ...patch }, demoPages, env));
assert.throws(() => practice(body, demoPages, env, env.ARCHIVE_PRACTICE_UNTIL));
const server = preview().listen(0, "127.0.0.1");
await once(server, "listening");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
});
try {
  await verifyPractice(
    browser,
    "http://127.0.0.1:" +
      server.address().port +
      "/signatures/sign/#v1.OWNER-" +
      key,
    (b) => practice(b, demoPages, env),
  );
  console.log(
    "practice only, 390/1366, v2 page hash and no submission verified",
  );
} finally {
  await browser.close();
  server.close();
}
