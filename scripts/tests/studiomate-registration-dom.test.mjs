import assert from "node:assert/strict";
import test from "node:test";
import { readFile, mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { observeMemberSave, assertNewMemberForm } from "../lib/studiomate-registration-flow.mjs";
import { assertInstructorWebsitePaymentForm } from "../lib/instructor-lesson-registration-contract.mjs";
import { issuedInstructorTicketId, isStudioMateInstructorTicketIssueResponse } from "../lib/instructor-ticket-issue-evidence.mjs";

const BASE = "https://arcpilates.studiomate.kr";
const guide = '<div class="el-dialog" role="dialog"><span class="el-dialog__title">회원 등록 완료 및 이용권 등록 안내</span><p>회원 등록이 완료되었습니다. 이어서 수강권을 등록해주세요.</p><button>취소</button><button>확인</button></div>';

test("real Chromium synthetic DOM: legacy, split, unknown and edit form boundaries", async t => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    // Every URL is fulfilled locally: never contact StudioMate or use its profile.
    await context.route("**/*", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
    const page = await context.newPage();
    for (const [label, pathname, html, expected] of [
      ["legacy", "/users/detail?id=1234567", "<p>Saved</p>", "legacy_detail"],
      ["split without redirect", "/users/create", guide, "split_registration_ticket_guide"],
      ["split with redirect", "/users/detail?id=1234567", guide, "split_registration_ticket_guide"],
      ["hidden old modal", "/users/detail?id=1234567", `<div style="display:none">${guide}</div>`, "legacy_detail"],
    ]) await t.test(label, async () => {
      await page.goto(`${BASE}${pathname}`);
      await page.setContent(html);
      await page.evaluate(() => { window.clicks = 0; document.addEventListener("click", () => window.clicks++); });
      assert.equal((await observeMemberSave(page, BASE)).layout, expected);
      assert.equal(await page.evaluate(() => window.clicks), 0);
    });
    await t.test("unknown popup fails closed", async () => {
      await page.goto(`${BASE}/users/create`);
      await page.setContent(guide.replace("회원 등록 완료 및 이용권 등록 안내", "추가 확인 필요"));
      await assert.rejects(observeMemberSave(page, BASE), /Unknown StudioMate registration dialog/);
    });
    await t.test("exact new form accepted but existing-member edit rejected", async () => {
      const identity = { baseUrl: BASE, memberName: "Synthetic Member", memberPhone: "01000000001" };
      const form = '<input placeholder="이름을 입력해주세요" value="Synthetic Member"><input placeholder="휴대폰 번호를 입력해주세요" maxlength="14" value="010-0000-0001"><div class="member-form__fields__user-grade"><input placeholder="선택" value="강사회원" readonly></div><button>회원 등록 완료</button>';
      await page.goto(`${BASE}/users/create`);
      await page.setContent(form);
      await assertNewMemberForm(page, identity);
      await page.setContent(form.replace("member-form__fields__user-grade", "member-form__header__user-grade"));
      await assertNewMemberForm(page, identity);
      await page.setContent(form.replace('value="강사회원"', 'value="일반회원"'));
      await assert.rejects(assertNewMemberForm(page, identity), /form identity or controls changed/);
      await page.goto(`${BASE}/users/create?id=1234567`);
      await page.setContent(form);
      await assert.rejects(assertNewMemberForm(page, identity), /edit pages/);
    });
    await t.test("observed payment labels still require the exact paid total, card allocation and all zero adjustments", async () => {
      const latest = { 판매가: "80,000", "결제 금액": "80,000", 카드: "80,000", 현금: "0",
        계좌이체: "0", "포인트 사용": "0", "포인트 적립": "0", 미수금: "0", "할인 금액": "0" };
      const legacy = { ...latest, 결제금액: "80,000", 포인트: "0", 할인금액: "0" };
      for (const key of ["결제 금액", "포인트 사용", "할인 금액"]) delete legacy[key];
      const read = async source => {
        await page.setContent(Object.entries(source).map(([label, value]) =>
          `<div class="price-input"><label>${label}</label><input value="${value}"></div>`).join(""));
        return page.locator(".price-input").evaluateAll(nodes => nodes.map(node => ({
          label: node.querySelector("label").textContent.trim(), value: node.querySelector("input").value,
          inputCount: node.querySelectorAll("input").length, visible: Boolean(node.querySelector("input").getClientRects().length),
        })));
      };
      const legacyFields = await read(legacy), latestFields = await read(latest);
      assert.doesNotThrow(() => assertInstructorWebsitePaymentForm(legacyFields, 80_000));
      assert.doesNotThrow(() => assertInstructorWebsitePaymentForm(latestFields, 80_000));
      const { "포인트 사용": _points, ...noPoints } = latest;
      for (const [form, mismatch] of [
        [{ ...latest, 결제금액: "80,000" }, /결제금액/],
        [{ ...latest, "결제 금액": "70,000" }, /결제금액/],
        [{ ...latest, "결제 금액": "8,0000" }, /결제금액/],
        [{ ...latest, 카드: "70,000", 현금: "10,000" }, /카드/],
        [{ ...latest, "포인트 사용": "1,000" }, /포인트/],
        [{ ...latest, "할인 금액": "1" }, /할인금액/],
        [{ ...latest, 미수금: "" }, /미수금/],
        [noPoints, /포인트/],
      ]) {
        const bad = await read(form);
        assert.throws(() => assertInstructorWebsitePaymentForm(bad, 80_000), mismatch);
      }
    });
  } finally { await browser.close(); }
});

test("real Chromium observes the current and legacy issue POST, not lookup, sale, or other origins", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", async route => {
      const main = route.request().isNavigationRequest();
      const json = route.request().url().includes("user-tickets") ? { data: [{ id: 7654321 }] } : { id: 1234567 };
      await route.fulfill(main ? { contentType: "text/html", body: "<title>Synthetic native issue route</title>" }
        : { headers: { "access-control-allow-origin": "*" }, json });
    });
    const page = await context.newPage();
    await page.goto(BASE);
    for (const [path, expected] of [["userTickets", "1234567"], ["user-tickets", "7654321"]]) {
      const accepted = page.waitForResponse(isStudioMateInstructorTicketIssueResponse);
      await page.evaluate(async path => {
        for (const [method, url] of [
          ["GET", "https://api.studiomate.kr/v2/staff/userTickets"],
          ["POST", "https://api.studiomate.kr/v2/staff/userTickets/active-toggle/1234567"],
          ["POST", "https://api.studiomate.kr.invalid/v2/staff/userTickets"],
          ["POST", `https://api.studiomate.kr/v2/staff/${path}?test=1`],
        ]) await fetch(url, { method });
      }, path);
      assert.equal(issuedInstructorTicketId(await (await accepted).json()), expected);
    }
  } finally { await browser.close(); }
});

test("new CORE rule fits its container and introduces no additional page overflow", async t => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const html = await readFile(new URL("../../core/rules/index.html", import.meta.url), "utf8");
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://core.archivepilates.com") return route.abort();
      if (url.pathname === "/rules/") return route.fulfill({ contentType: "text/html", body: html });
      if (["/assets/styles.css", "/assets/interface.css"].includes(url.pathname)) {
        return route.fulfill({ contentType: "text/css", body: await readFile(new URL(`../../core${url.pathname}`, import.meta.url), "utf8") });
      }
      return route.abort();
    });
    await mkdir(new URL("../../artifacts/studiomate-registration-revamp-20261102/", import.meta.url), { recursive: true });
    for (const width of [320, 390, 768, 1440]) await t.test(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("https://core.archivepilates.com/rules/", { waitUntil: "load" });
      // This local visual fixture omits the authenticated app, not production access control.
      await page.evaluate(() => document.documentElement.dataset.coreAccess = "manager");
      await page.locator("#coreAccessLoading").evaluate(element => element.remove());
      const rule = page.locator('[data-studiomate-registration-revamp="notice225-v1"]');
      assert.equal(await rule.count(), 1);
      assert.ok(await rule.isVisible());
      const layout = await rule.evaluate(element => ({ width: innerWidth, pageScroll: document.documentElement.scrollWidth,
        right: element.getBoundingClientRect().right, scroll: element.scrollWidth, client: element.clientWidth }));
      assert.ok(layout.right <= width && layout.scroll <= layout.client, JSON.stringify(layout));
      await rule.scrollIntoViewIfNeeded();
      await page.screenshot({ path: new URL(`../../artifacts/studiomate-registration-revamp-20261102/rules-${width}.png`, import.meta.url).pathname });
      await rule.evaluate(element => element.remove());
      const baselineScroll = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(layout.pageScroll <= baselineScroll, "new rule must not increase pre-existing page overflow");
      if (baselineScroll > width) t.diagnostic(`Existing unrelated rule content overflows at ${width}px (${baselineScroll}px); unchanged by this rule.`);
    });
  } finally { await browser.close(); }
});
