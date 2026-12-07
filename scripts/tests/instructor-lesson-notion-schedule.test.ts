import assert from "node:assert/strict";
import test from "node:test";
import { parseNotionAnnualLessonSchedule2027, parseNotionLessonSchedule, resolveNotionLessonSchedule } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonNotionSchedule";
import { renderInstructorLessonCalendar, instructorLessonCalendarApiHandler } from "../../firebase/kangsain-functions/functions/src/instructorLessonRegistration/instructorLessonCalendar";

const rich = (value: string) => [{ plain_text: value }];
const block = (type: string, value: string) => ({ type, [type]: { rich_text: rich(value) } });
function fixture() {
  return {
    page: { id: "3c5d49ea-e4bf-801f-8b82-c9106ee4ce10", parent: { page_id: "198d49ea-e4bf-8001-895b-f0378d58c641" }, properties: { title: { type: "title", title: rich("10월 아카이브 강사레슨") } } },
    blocks: [block("heading_2", "2026년 10월 강사 레슨 일정 안내"), block("heading_3", "ARCHIVE METHOD\n#9 외부 피드백2\n10/24(토), 25(일) 13:00 ~ 15:10"), block("paragraph", "모집 정원 : 총 20명 (하루 10명)"),
      { type: "table", children: [
        { type: "table_row", table_row: { cells: [rich("A팀"), rich("민진쌤 바렐+스틱\n→ 은영쌤 리포머+블럭")] } },
        { type: "table_row", table_row: { cells: [rich("B팀"), rich("은영쌤 리포머+블럭\n→ 민진쌤 바렐+스틱")] } },
      ] }, block("divider", ""), block("paragraph", "ex) 9월 19일 김00 예약합니다 / 9월 20일 김00 예약합니다")],
  };
}

const annualRow = (range: string, program: string) => ({ type: "table_row", table_row: { cells: [rich(range), rich(program)] } });
function annualFixture() {
  const table = { id: "annual-table", type: "table", children: [
    annualRow("시간", "프로그램"),
    annualRow("13:00~13:50", "1부 · 5:1 그룹 레슨"),
    annualRow("14:00~14:50", "2부 · 5:1 그룹 레슨"),
    annualRow("15:00~15:30", "3부 · 아카이브 메소드 이론 및 Q&A"),
  ] };
  return {
    page: { ...fixture().page, id: "3c5d49ea-e4bf-801f-8b82-c9106ee4ce11",
      properties: { title: { type: "title", title: rich("2027' 아카이브 메소드") } } },
    blocks: [block("heading_2", "2027' 아카이브 메소드"),
      block("heading_3", "\u{1F55D}\u00A0레슨 진행 안내"),
      block("paragraph", "진행 시간: 13:00~15:30"), table,
      block("paragraph", "50분씩 두 차례 그룹 레슨 후 이론과 질의응답"),
      block("divider", ""), block("heading_3", "촬영 및 공개 안내")],
    table,
  };
}

test("연간 노션 진행표는 승인된 19개 회차에만 연결되고 시범수업은 제외된다", () => {
  const { page, blocks, table } = annualFixture();
  const dates = ["01-09", "01-10", "02-28", "03-27", "03-28", "04-24", "04-25",
    "05-29", "05-30", "06-26", "06-27", "07-24", "07-25", "08-28", "08-29",
    "09-25", "09-26", "11-27", "11-28"].map(date => `2027-${date}`);
  const schedules = parseNotionAnnualLessonSchedule2027(page, blocks);
  assert.deepEqual(schedules.map(s => s.lessonDate), dates);
  assert.equal(new Set(schedules.map(s => s.managementNumber)).size, dates.length);
  const first = schedules[0];
  assert.equal(first.lessonDateText, "2027년 1월 9일(토)");
  assert.equal(first.lessonTimeText, "13:00~15:30");
  assert.equal(first.lessonComposition, "13:00~13:50 5:1 그룹 레슨\n14:00~14:50 5:1 그룹 레슨\n15:00~15:30 아카이브 메소드 이론 및 Q&A");
  assert.equal(first.icsStart, "20270109T040000Z");
  assert.equal(first.icsEnd, "20270109T063000Z");
  assert.equal(first.capacity, undefined);
  assert.equal(schedules.at(-1)?.lessonDateText, "2027년 11월 28일(일)");
  table.children[3] = annualRow("15:00~15:40", "3부 · 아카이브 메소드 이론 및 Q&A");
  blocks[2] = block("paragraph", "진행 시간: 13:00~15:40");
  const changed = parseNotionAnnualLessonSchedule2027(page, blocks)[0];
  assert.notEqual(changed.sourceFingerprint, first.sourceFingerprint);
  assert.equal(changed.managementNumber, first.managementNumber);
});

test("잘못된 연간 페이지, 누락·중복·역전·겹침 시간표는 확정 안내를 만들지 않는다", () => {
  const { page, blocks, table } = annualFixture();
  for (const invalid of [{ ...page, id: "another" }, { ...page, in_trash: true },
    { ...page, parent: { page_id: "another" } },
    { ...page, properties: { title: { type: "title", title: rich("2026' 아카이브 메소드") } } }]) {
    assert.throws(() => parseNotionAnnualLessonSchedule2027(invalid, blocks));
  }
  for (const invalid of [
    [...blocks, blocks[1]], blocks.filter((_, i) => i !== 3),
    blocks.map((b, i) => i === 2 ? block("paragraph", "진행 시간: 13:00~15:20") : b),
  ]) assert.throws(() => parseNotionAnnualLessonSchedule2027(page, invalid), /시간·구성/);
  for (const invalid of ["13:40~14:50", "14:75~14:50", "14:50~14:30"]) {
    table.children[2] = annualRow(invalid, "2부 · 5:1 그룹 레슨");
    assert.throws(() => parseNotionAnnualLessonSchedule2027(page, blocks), /시간·구성/);
  }
});

test("공식 일정만 추출하고 예시의 이전 날짜를 무시한다", () => {
  const { page, blocks } = fixture();
  const rows = parseNotionLessonSchedule(page, blocks);
  assert.deepEqual(rows.map((r) => r.lessonDate), ["2026-10-24", "2026-10-25"]);
  assert.equal(rows[0].lessonComposition, "민진쌤 바렐+스틱\n은영쌤 리포머+블럭");
  assert.equal(rows[0].icsStart, "20261024T040000Z");
  assert.equal(rows[0].icsEnd, "20261024T061000Z");
  assert.equal(rows[0].capacity, 10);
  assert.equal(rows[0].managementNumber, "notion-261024");
});

test("요일·연도·시간·팀 구성 오류와 모호한 공식 제목은 발송 설정으로 사용하지 않는다", () => {
  for (const transform of [
    (b: any[]) => { b[1] = block("heading_3", "ARCHIVE METHOD\n#9 외부 피드백2\n10/24(일), 25(일) 13:00 ~ 15:10"); },
    (b: any[]) => { b[0] = block("heading_2", "2027년 10월 강사 레슨 일정 안내"); },
    (b: any[]) => { b[1] = block("heading_3", "ARCHIVE METHOD\n#9 외부 피드백2\n10/24(토) 15:00 ~ 13:10"); },
    (b: any[]) => { b[3].children[1].table_row.cells[1] = rich("다른 수업"); },
    (b: any[]) => { b.push(b[1]); },
    (b: any[]) => { b[2] = block("paragraph", "총 20명"); },
  ]) {
    const { page, blocks } = fixture(); transform(blocks);
    assert.throws(() => parseNotionLessonSchedule(page, blocks));
  }
});

test("페이지 이동·폐기는 거부하고 원본 내용 변경 시 지문이 달라진다", () => {
  const { page, blocks } = fixture();
  assert.throws(() => parseNotionLessonSchedule({ ...page, archived: true }, blocks));
  assert.throws(() => parseNotionLessonSchedule({ ...page, parent: { page_id: "unrelated" } }, blocks));
  const first = parseNotionLessonSchedule(page, blocks)[0];
  blocks[1] = block("heading_3", "ARCHIVE METHOD\n#9 외부 피드백2\n10/24(토), 25(일) 14:00 ~ 16:10");
  const second = parseNotionLessonSchedule(page, blocks)[0];
  assert.notEqual(first.sourceFingerprint, second.sourceFingerprint);
  assert.equal(first.managementNumber, second.managementNumber);
});

test("캘린더 시간·한글 UTF-8 줄접기·HTML escaping을 검증한다", () => {
  const { page, blocks } = fixture();
  const schedule = parseNotionLessonSchedule(page, blocks)[0];
  const ics = renderInstructorLessonCalendar(schedule, "ics");
  assert.match(ics, /DTSTART:20261024T040000Z\r\n/);
  assert.match(ics, /DTEND:20261024T061000Z\r\n/);
  assert.ok(ics.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  const html = renderInstructorLessonCalendar({ ...schedule, title: "<script>alert(1)</script>" }, "html");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes(schedule.icsUrl));
});

test("캘린더는 잘못된 경로와 쓰기 요청을 노션 조회 전에 거부한다", async () => {
  for (const [method, path, expected] of [["POST", "/method/notion-261024/calendar/", 405], ["GET", "/method/notion-261024/calendar/archive-method-261025.ics", 404]]) {
    let status = 0;
    const response: any = { set() { return this; }, status(value: number) { status = value; return this; }, send() { return this; } };
    await instructorLessonCalendarApiHandler({ method, path } as any, response);
    assert.equal(status, expected);
  }
});

test("해당 월의 공식 노션 페이지를 찾아 일정과 캘린더를 연결한다", async () => {
  const { page, blocks } = fixture();
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.NOTION_TOKEN;
  process.env.NOTION_TOKEN = "test-only-token";
  let requests = 0;
  globalThis.fetch = (async (url: any) => {
    requests++;
    const path = String(url);
    let payload: any;
    if (path.includes("blocks/198d49")) payload = { results: [{ id: page.id, type: "child_page", child_page: { title: "10월 아카이브 강사레슨" } }], has_more: false };
    else if (path.includes("/pages/")) payload = page;
    else if (path.includes("blocks/table-id/")) payload = { results: (blocks[3] as any).children, has_more: false };
    else payload = { results: blocks.map((b) => b.type === "table" ? { id: "table-id", type: "table", has_children: true } : b), has_more: false };
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;
  try {
    const schedule = await resolveNotionLessonSchedule("2026-10-24");
    assert.equal(schedule.lessonDateText, "2026년 10월 24일(토)");
    assert.equal(requests, 4);
    assert.equal((await resolveNotionLessonSchedule("2026-10-25")).lessonDate, "2026-10-25");
    assert.equal(requests, 5);
    await assert.rejects(resolveNotionLessonSchedule("2026-10-26"), /공식 일정이 없습니다/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.NOTION_TOKEN; else process.env.NOTION_TOKEN = originalToken;
  }
});

test("2027년 일정 페이지와 ICS는 같은 노션 공식 진행표를 사용한다", async () => {
  const { page, blocks, table } = annualFixture();
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.NOTION_TOKEN;
  process.env.NOTION_TOKEN = "test-only-token";
  const requests: string[] = [];
  globalThis.fetch = (async (url: any) => {
    const pathname = new URL(String(url)).pathname;
    requests.push(pathname);
    const data = pathname.includes("/pages/") ? page : { has_more: false, results: pathname.includes("/blocks/3c5d49")
      ? blocks : pathname.includes("/blocks/annual-table") ? table.children : [] };
    return new Response(JSON.stringify(data), { status: 200 });
  }) as typeof fetch;
  const request = async (path: string) => {
    let code = 200, body = "", type = "";
    const response: any = { set() { return this; }, status(value: number) { code = value; return this; },
      type(value: string) { type = value; return this; }, send(value: string) { body = value; return this; } };
    await instructorLessonCalendarApiHandler({ method: "GET", path } as any, response);
    return { code, body, type };
  };
  try {
    const html = await request("/method/notion-270109/calendar/");
    const ics = await request("/method/notion-270109/calendar/archive-method-270109.ics");
    assert.equal(html.code, 200);
    assert.match(html.body, /13:00~15:30/);
    assert.match(html.body, /Q&amp;A/);
    assert.equal(ics.code, 200);
    assert.match(ics.type, /text\/calendar/);
    assert.match(ics.body, /DTSTART:20270109T040000Z\r\nDTEND:20270109T063000Z\r\n/);
    assert.ok(ics.body.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
    assert.equal(requests.length, 3);
    assert.equal((await request("/method/notion-270612/calendar/")).code, 503);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.NOTION_TOKEN; else process.env.NOTION_TOKEN = originalToken;
  }
});
