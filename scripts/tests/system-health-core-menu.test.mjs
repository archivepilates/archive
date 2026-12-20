import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { coreMenuFiles, missingCoreMenu, missingPrivateStages } from "../validate-core-menu.mjs";

const source = file => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const pages = new Map(coreMenuFiles.map(file => [file, source(file)]));

test("every CORE page has a structural check independent of its headings", () => {
  const files = readdirSync(new URL("../../core/", import.meta.url), { recursive: true });
  assert.deepEqual([...pages.keys()].sort(), files.filter(p => p.endsWith(".html")).map(p => "core/" + p).sort());
  for (const [file, html] of pages) {
    assert.deepEqual(missingCoreMenu(file, html), [], file);
    const rewritten = html
      .replace(/(<title\b[^>]*>)[\s\S]*?<\/title>/i, "$1바뀐 화면 제목</title>")
      .replace(/(<h[123]\b[^>]*>)([^<]+)(<\/h[123]>)/gi, "$1새 제목$3")
      .replace(/(<summary>\s*<span><strong>)[^<]+/g, "$1수정한 항목")
      .replace(/(<(?:button|summary|th|legend|label)\b[^>]*>)([^<]*[가-힣][^<]*)(<\/\w+>)/g, "$1다른 문구$3");
    assert.notEqual(rewritten, html, file);
    assert.deepEqual(missingCoreMenu(file, rewritten), [], file);
    assert.ok(missingCoreMenu(file, html.replace(/<title>.*?<\/title>/, "<title> </title>")).includes("title"), file);
  }
});

test("no other CORE page can take the place of the expected route", () => {
  for (const file of pages.keys()) {
    for (const [other, html] of pages) {
      if (file !== other) assert.ok(missingCoreMenu(file, html).length, file + " returned " + other);
    }
  }
});

function fails(route, before, after) {
  const file = "core/" + route + "index.html";
  const html = pages.get(file);
  const changed = html.replace(before, after);
  assert.notEqual(changed, html, "fixture not changed: " + file + " " + before);
  assert.ok(missingCoreMenu(file, changed).length, file + " accepted " + after);
}

test("text cannot replace real controls, correct script paths or linked destinations", () => {
  fails("members/", 'id="membersTable"', 'data-id="membersTable"');
  fails("messages/", /<[^>]*\sid="messagesSendList"[^>]*>/, '<!-- $& --><script>$&</script><template>$&</template>');
  fails("inquiries/", "assets/member-inquiries.js", "assets/app.js");
  fails("sequence/", 'data-src="./studio.html', 'data-src="./missing.html');
  fails("", 'href="https://archivepilates.imweb.me/admin"', 'href="https://example.org/"');
  fails("", 'aria-controls="pricingInquiryHistoryPanel"', 'aria-controls="anotherPanel"');
  fails("", /(id="recommendedMealProgram"[^>]*>\s*<summary>\s*<span><strong>)[^<]+/, "$1 ");
  fails("rules/", 'href="https://arcpilates.studiomate.kr/users/create"', 'href="#"');
  fails("member-registration/", 'data-member-registration-type="renewal"', 'data-member-registration-type="first"');
  fails("recommended-meals/", /(id="mealSendButton"[^>]*>).*?<\/button>/, "$1 &nbsp; </button>");
  fails("video-analytics/", 'data-video-content-type="paid"', 'data-video-content-type="other"');
  fails("video-analytics/", /(data-video-content-type="paid"[^>]*aria-pressed=)"true"/, '$1"false"');
});

test("mandatory confirmations, submit ownership and read-only financial fields remain checked", () => {
  fails("instructor-lessons/", /(id="instructorLessonPaymentConfirmed"[^>]*?) required/, "$1");
  fails("instructor-lessons/", /<label>(<input id="instructorLessonSeatConfirmed")/, "$1");
  fails("instructor-lessons/", /(<button [^>]*id="instructorLessonRegistrationSubmit")/, "</form>$1");
  fails("staff/evaluation/", /(id="evaluationQuizSubmit"[^>]*?)type="submit"/, '$1type="button"');
  fails("refunds/", /(id="refundTicketKind"[^>]*?) disabled/, "$1");
  fails("refunds/", '<strong id="refundCountUsage"', '<input id="refundCountUsage"');
  fails("business/", /<th\b[^>]*>.*?<\/th>/, "");
});

test("private report stage captions can change but not the status groups they render", () => {
  const app = source("core/assets/app.js");
  const renamed = app.replace(/(\["(?:recording|preparing|report_review|delivered)",\s*)"[^"]+"/g, '$1"다른 단계명"');
  assert.notEqual(renamed, app);
  assert.deepEqual(missingPrivateStages(renamed), []);
  assert.deepEqual(missingPrivateStages(renamed.replaceAll("...groups.needs_review", "...groups.recording")), ["preparing"]);
  assert.deepEqual(missingPrivateStages(renamed.replaceAll("groups.delivered", "groups.report_review")), ["delivered"]);
});
