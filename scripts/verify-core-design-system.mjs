#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";

const root = fileURLToPath(new URL("../core/", import.meta.url));
const output = process.env.ARCHIVE_CORE_DESIGN_QA_DIR;
if (output) await fs.mkdir(output, { recursive: true });
const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
async function htmlFiles(dir) {
  const found = await Promise.all((await fs.readdir(dir, { withFileTypes: true })).map((item) => {
    const file = path.join(dir, item.name);
    return item.isDirectory() ? htmlFiles(file) : /(?:index|studio)\.html$/.test(item.name) ? [file] : [];
  }));
  return found.flat();
}
const routes = (await htmlFiles(root)).map((f) => "/" + path.relative(root, f).replace(/index\.html$/, "")).sort();
const knownRgb = { deep: "rgb(96, 53, 31)", accent: "rgb(247, 201, 166)", accentInk: "rgb(69, 39, 21)", selected: "rgb(255, 236, 222)", canvas: "rgb(250, 247, 243)" };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const relative = url.pathname.replace(/^\/+/, "") + (url.pathname.endsWith("/") ? "index.html" : "");
    const file = path.resolve(root, relative);
    if (!file.startsWith(path.resolve(root) + path.sep)) throw new Error("out of root");
    const content = await fs.readFile(file);
    res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
    res.end(content);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
const base = `http://127.0.0.1:${server.address().port}`;
const failures = [];
let checks = 0;
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const width of [320, 390, 768, 1440]) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width <= 768, javaScriptEnabled: false, serviceWorkers: "block", reducedMotion: "reduce" });
        await ctx.route("**/*", (r) => new URL(r.request().url()).origin === base && r.request().method() === "GET" ? r.continue() : r.abort());
        const page = await ctx.newPage();
        try {
          for (const route of routes) {
            try {
              assert.equal((await page.goto(base + route)).status(), 200);
              const actual = await page.evaluate((active) => {
                const root = document.documentElement;
                // Reveal static operator layout only; JavaScript is disabled, no authentication or data are mocked.
                root.dataset.coreAccess = "manager";
                document.querySelector("#coreAccessLoading")?.remove();
                document.querySelector(".sidebar")?.classList.add("is-open");
                const sheet = [...document.styleSheets].find((s) => s.href?.includes("/design-tokens.css?"));
                const read = (selector, prop) => {
                  const element = document.querySelector(selector);
                  return element && getComputedStyle(element)[prop];
                };
                const activeLink = document.querySelector(".nav a");
                activeLink?.setAttribute("aria-current", "page");
                return {
                  linked: Boolean(sheet?.cssRules.length),
                  token: getComputedStyle(root).getPropertyValue("--core-accent-fill").trim(),
                  primaryFill: read(active === "studio" ? ".btn.main" : active === "inbox" ? "button:not(.secondary,.queue-item,#reject)" : ".primary-action", "backgroundColor"),
                  primaryInk: read(active === "studio" ? ".btn.main" : active === "inbox" ? "button:not(.secondary,.queue-item,#reject)" : ".primary-action", "color"),
                  surface: read(active === "studio" ? ".top" : active === "inbox" ? "body > header" : ".sidebar", "backgroundColor"),
                  selected: read(".nav a[aria-current='page']", "backgroundColor"),
                  target: read(".nav a[aria-current='page']", "minHeight"),
                  title: read(".topbar h1,.command-hero h1,.page-hero h1,.intro h1,.cleaning-board h1,.climate-heading h1", "color"),
                  overflow: root.scrollWidth - root.clientWidth,
                };
              }, route.endsWith("/studio.html") ? "studio" : route === "/inquiries/" ? "inbox" : "shell");
              assert.ok(actual.linked);
              assert.equal(actual.token, "#f7c9a6");
              if (actual.primaryFill) {
                assert.equal(actual.primaryFill, knownRgb.accent);
                assert.equal(actual.primaryInk, knownRgb.accentInk);
              }
              assert.equal(actual.surface, route.endsWith("/studio.html") ? knownRgb.accent : knownRgb.canvas);
              if (actual.selected) {
                assert.equal(actual.selected, knownRgb.selected);
                assert.equal(actual.target, "44px");
              }
              if (actual.title) assert.equal(actual.title, knownRgb.deep);
              if (output && [390, 1440].includes(width) && ["/", "/members/", "/private/", "/messages/", "/inquiries/", "/sequence/studio.html"].includes(route)) {
                await page.screenshot({ path: path.join(output, `${engine.name()}-${width}-${route.replace(/[^a-z]/g, "-")}.png`), fullPage: true });
              }
              // Existing table scrolling is checked by the operational responsive suite.
              if (["/", "/inquiries/", "/sequence/studio.html"].includes(route)) assert.ok(actual.overflow <= 1, `overflow of ${actual.overflow}px`);
              await page.emulateMedia({ media: "print" });
              assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--core-brand").trim()), "", "print independent");
              await page.emulateMedia({ media: "screen" });
              checks++;
            } catch (error) {
              await page.emulateMedia({ media: "screen" });
              failures.push(`${engine.name()} ${width} ${route}: ${error.message}`);
            }
          }
        } finally { await ctx.close(); }
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise((resolve) => server.close(resolve)); }
console.log(JSON.stringify({ routeCount: routes.length, checks, failures }, null, 2));
if (failures.length) process.exitCode = 1;
