import assert from "node:assert/strict";
import test from "node:test";
import { readLongAbsenceNativeHolding } from "../lib/long-absence-native-holding.mjs";

const APP = "https://arcpilates.studiomate.kr";
const API = "https://api.studiomate.kr";
const LIST = "/v2/staff/userTickets";
const NOW = new Date("2026-11-04T15:00:00.000Z");
const scope = { studioId: "5330", memberId: "101", memberName: "Fixture Member", memberPhone: "010-0000-0001" };
const identity = { id: 101, studio_id: 5330, name: scope.memberName, mobile: "01000000001" };
const row = (id = 201, fields = {}) => ({ id, studio_id: 5330, member: { id: 101 }, ticket_id: 301,
  ticket: { id: 301, title: `Fixture pass ${id}`, available_class_type: "G", type: "T" },
  created_at: "2026-01-01 09:00:00", updated_at: "2026-10-31 09:00:00",
  availability_start_at: "2026-01-01", expire_at: "2026-12-31", status: "purchase", active: true,
  ticket_usable: true, is_holding: false, now_holding: null, ...fields });
const change = (field, after) => ({ field, before: "내역없음", after });
const issuance = { at: "2026. 01. 01. 09:00", staff: "Fixture Staff", type: "발급",
  changes: [change("이용시작일", "2026-01-01"), change("이용종료일", "2026-12-31")] };
const past = { start: "2026-10-01", end: "2026-10-05" };
const hold = { start: "2026-11-05", end: "2026-11-09" };
const future = { start: "2026-11-15", end: "2026-11-19" };
const history = ranges => [issuance, ...ranges.map(({ start, end }) => ({ at: "2026. 09. 28. 10:00",
  staff: "Fixture Staff", type: "수강권정지", changes: [change("정지시작일", start), change("정지종료일", end)] }))];

function fakeNative(options = {}) {
  const rows = options.rows || [row()];
  const member = options.member || identity;
  let url, selected, archived, request, response, routeHandler, opened = 0, searches = 0, reads = 0;
  const clicks = [], fetched = [];
  const listen = (kind, match) => new Promise((resolve, reject) => {
    const entry = { match, resolve, reject };
    if (kind === "request") request = entry;
    else response = entry;
  });
  function emit(waiter, event) {
    assert.ok(waiter, "a listener must be registered before the read-only navigation/click");
    if (waiter.match(event)) waiter.resolve(event);
    else waiter.reject(new Error("Synthetic native response did not match"));
  }
  function emitResponse(path, body, status = 200) {
    const pending = response;
    response = undefined;
    emit(pending, { url: () => `${API}${path}`, request: () => ({ method: () => "GET" }),
      status: () => status, finished: async () => null, json: async () => structuredClone(body) });
  }
  const selector = cards => ({
    count: async () => cards.length,
    filter(filter) {
      return selector(cards.filter(ticket => filter.has ? ticket.ticket.title === filter.has.name :
        ticket.availability_start_at?.replaceAll("-", ".") === filter.hasText));
    },
    locator(value) {
      assert.equal(value, ".userticket-card__click-listener");
      return { count: async () => cards.length, click: async () => {
        assert.equal(cards.length, 1);
        selected = cards[0];
        clicks.push(selected.id);
        const detail = options.detail ? options.detail(selected) : selected;
        emitResponse(`${LIST}/${detail.pathId ?? selected.id}`, { data: detail }, options.detailStatus);
      } };
    },
  });
  const page = {
    url: () => url,
    async route(pattern, handler) {
      assert.equal(pattern, "**/*");
      assert.equal(routeHandler, undefined);
      routeHandler = handler;
      await options.onRoute?.();
    },
    async unroute(pattern, handler) {
      assert.equal(pattern, "**/*");
      assert.equal(handler, routeHandler);
      routeHandler = undefined;
    },
    waitForRequest: match => listen("request", match),
    waitForResponse: match => listen("response", match),
    async goto(target) {
      assert.ok(routeHandler);
      url = target;
      archived = false;
      selected = undefined;
      if (target === `${APP}/users/contract`) {
        if (options.loginMissing) {
          url = `${APP}/login`;
          request.reject(new Error("private diagnostic must not escape"));
          return;
        }
        emit(request, { url: () => `${API}/v2/staff/contract`, method: () => "GET",
          allHeaders: async () => ({ authorization: "synthetic", "x-sm-signature": "synthetic", "web-version": "synthetic" }) });
        return;
      }
      assert.equal(target, `${APP}/users/detail?id=101`);
      const snapshot = options.uiSnapshots?.[opened++] ?? rows;
      emitResponse(`${LIST}?is_all=true&member_id=101`, snapshot, options.uiStatus);
    },
    locator(value) {
      if (value === ".member-detail__header") return { waitFor: async () => {},
        innerText: async () => options.headerText ?? member.mobile,
        getByRole(role, { name }) {
          assert.equal(role, "heading");
          return { count: async () => Number(name === (options.headerName ?? member.name)) };
        } };
      const ids = options.archivedIds || [];
      if (value === ".member-basic__user-tickets .userticket-card:visible") {
        return selector((options.cards || rows).filter(ticket => !ids.includes(ticket.id)));
      }
      assert.equal(value, ".ticket-expired-modal__product-list .userticket-card:visible");
      assert.equal(archived, true);
      return selector((options.cards || rows).filter(ticket => ids.includes(ticket.id)));
    },
    getByRole(role, props) {
      if (role === "heading") return { name: props.name, waitFor: async () => {
        assert.equal(props.name, `${member.name}님의 수강권`);
        assert.ok(selected);
      } };
      if (role === "button") {
        assert.equal(props.name, "이전 수강권 보기");
        return { count: async () => 1, click: async () => { archived = true; } };
      }
      assert.equal(role, "listitem");
      return { filter: ({ hasText }) => ({ click: async () => {
        assert.ok(["변경이력", "정지기간정보"].some(name => hasText.test(name)));
      } }) };
    },
    waitForFunction: async () => {},
    async evaluate(fn) {
      const view = options.views?.[selected.id] || {};
      if (fn.name === "extractHoldingHistoryDom") return { history: view.history ?? history(view.ranges || []),
        paginationPresent: view.historyPartial ?? false, ticketName: view.title ?? selected.ticket.title };
      assert.equal(fn.name, "extractRegisteredHoldsDom");
      return { activeHolds: view.ranges || [], currentHold: view.currentHold || null,
        paginationPresent: view.holdListPartial ?? false };
    },
  };
  async function fetchImpl(url, init) {
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(url.origin, API);
    fetched.push(`${url.pathname}${url.search}`);
    let body;
    if (url.pathname === "/v2/staff/contract/member-list") {
      assert.equal(url.search, "?search_word=01000000001");
      body = options.envelopes?.[searches++] ?? { members: [member], can_view_members: true, can_view_phone: true };
    } else if (url.pathname === `/staff/member/${scope.memberId}`) {
      body = { member: options.memberDetails?.[reads++] ?? member };
    } else {
      assert.equal(url.pathname, LIST);
      assert.equal(url.search, "?is_all=1&member_id=101");
      if (options.fetchError) throw new Error("private diagnostic must not escape");
      body = options.finalList ?? rows;
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }
  const read = (input = scope, now = NOW) => readLongAbsenceNativeHolding(page, input, { now, fetchImpl });
  const route = (address, method) => routeHandler({ request: () => ({ url: () => address, method: () => method }),
    continue: () => "allowed", abort: () => "blocked" });
  return { read, clicks, fetched, route, isRouted: () => Boolean(routeHandler) };
}

test("purchase rows clear only after exact identity, complete stable issuance, and reconciled DOM reads", async () => {
  const fake = fakeNative({ views: { 201: { ranges: [past, future] } } });
  assert.deepEqual(await fake.read(), { status: "clear", observedAt: NOW.toISOString() });
  assert.deepEqual(fake.clicks, [201]);
  assert.equal(fake.fetched.filter(path => path.startsWith("/v2/staff/contract/member-list")).length, 2);
  assert.equal(fake.fetched.at(-1), `${LIST}?is_all=1&member_id=101`);
  assert.equal(fake.isRouted(), false);
});

test("includes both KST endpoints, regardless of UTC date, and does not treat future or historical holds as current", async () => {
  for (const [instant, expected] of [
    ["2026-11-04T14:59:59.999Z", "clear"], ["2026-11-04T15:00:00.000Z", "holding"],
    ["2026-11-09T14:59:59.999Z", "holding"], ["2026-11-09T15:00:00.000Z", "clear"],
  ]) {
    const fake = fakeNative({ views: { 201: { ranges: [hold] } } });
    assert.equal((await fake.read(scope, new Date(instant))).status, expected, instant);
  }
});

test("checks all potentially current passes including archived held and uncertain rows", async () => {
  const held = row(202, { active: false, ticket_usable: false, is_holding: true, now_holding: { native: true } });
  const unknown = row(203, { status: "unsupported_status" });
  const views = { 202: { currentHold: hold, history: history([hold]) } };
  const fake = fakeNative({ rows: [unknown, held, row()], archivedIds: [202], views });
  assert.deepEqual(await fake.read(), { status: "holding", observedAt: NOW.toISOString() });
  assert.deepEqual(fake.clicks, [201, 202, 203]);
  for (const ticket of [unknown, held, row(204, { now_holding: {} }), row(205, { active: "true" }),
    row(206, { expire_at: "2026-02-31" }), row(207, { active: false, ticket_usable: false })]) {
    const uncertain = fakeNative({ rows: [ticket, row()] });
    assert.equal((await uncertain.read()).reason, "ticket_state_unverified");
    assert.ok(uncertain.clicks.includes(ticket.id));
  }
});

test("clearly canceled/refunded, nonregular, expired and future-start passes do not replace a current regular pass", async () => {
  const skipped = [row(202, { expire_at: "2026-10-30", status: "expired" }),
    row(203, { status: "cancelled", active: false, ticket_usable: false }),
    row(204, { status: "inactive", inactive_reason: "refunded", active: false, ticket_usable: false }),
    row(205, { availability_start_at: "2026-11-10" }),
    row(206, { ticket: { ...row().ticket, title: "Fixture instructor pass", available_class_type: "I" } })];
  const fake = fakeNative({ rows: [...skipped, row()] });
  assert.equal((await fake.read()).status, "clear");
  assert.deepEqual(fake.clicks, [201]);
  assert.equal((await fakeNative({ rows: skipped }).read()).reason, "no_applicable_tickets");
  assert.equal((await fakeNative({ rows: [] }).read()).reason, "no_applicable_tickets");
});

test("a candidate display suffix is allowed only after both exact live reads", async () => {
  const member = {...identity, name:"테스트회원2"};
  const request = {...scope, memberName:"테스트회원"};
  assert.equal((await fakeNative({member}).read(request)).status,"clear");
  assert.equal((await fakeNative({member,views:{201:{ranges:[hold]}}}).read(request)).status,"holding");
  assert.equal((await fakeNative({member}).read({...request,memberName:"다른회원"})).reason,"member_scope_unverified");
});

test("native name mismatch can only withhold; phone collisions, ID swaps and inconsistent names are rejected", async () => {
  const member = { ...identity, name: "Fixture Member2" };
  const fake = fakeNative({ member, views: { 201: { ranges: [hold] } } });
  assert.equal((await fake.read()).status, "holding");
  assert.equal((await fakeNative({ member }).read()).reason, "member_scope_unverified");
  const valid = { members: [member], can_view_members: true, can_view_phone: true };
  for (const options of [
    { member, envelopes: [{ ...valid, members: [member, { ...member }] }] },
    { member, envelopes: [{ ...valid, members: [member, { ...member, id: 102 }] }] },
    { member: { ...member, id: 102 } }, { member: { ...member, studio_id: 9999 } },
    { member, memberDetails: [identity] }, { member, headerName: identity.name },
    { member, headerText: "010-0000-0002" },
    { member, envelopes: [valid, { ...valid, members: [identity] }], memberDetails: [member, identity] },
  ]) {
    const candidate = fakeNative({ ...options, views: { 201: { ranges: [hold] } } });
    assert.equal((await candidate.read()).reason, "member_scope_unverified");
    assert.ok(candidate.fetched.every(path => !path.includes("/staff/member/102")));
  }
});

test("member permissions must both be true in the complete native envelope", async () => {
  for (const envelope of [[], { members: [identity] }, { members: [identity], can_view_members: true, can_view_phone: false },
    { members: [identity], can_view_members: false, can_view_phone: true },
    { members: [identity], can_view_members: true, can_view_phone: true, next_page: 2 },
    { members: [identity, { id: 105 }], can_view_members: true, can_view_phone: true }]) {
    const fake = fakeNative({ envelopes: [envelope] });
    assert.equal((await fake.read()).reason, "member_search_incomplete");
    assert.deepEqual(fake.clicks, []);
  }
});

test("duplicate titles require a unique card and the exact clicked issuance response", async () => {
  const original = row(), duplicate = row(202, { ticket: original.ticket });
  const ambiguous = fakeNative({ rows: [original, duplicate] });
  assert.equal((await ambiguous.read()).reason, "ticket_card_unverified");
  assert.deepEqual(ambiguous.clicks, []);
  const distinct = { ...duplicate, availability_start_at: "2026-01-02" };
  const bound = fakeNative({ rows: [original, distinct], views: { 202: { ranges: [hold] } } });
  assert.equal((await bound.read()).status, "holding");
  assert.deepEqual(bound.clicks, [201, 202]);
  for (const options of [
    { rows: [original], cards: [duplicate] }, { detail: ticket => ({ ...ticket, id: 202 }) },
    { detail: ticket => ({ ...ticket, member: { id: 102 } }) }, { detail: ticket => ({ ...ticket, studio_id: 9999 }) },
    { detail: ticket => ({ ...ticket, ticket_id: 302 }) }, { detailStatus: 206 },
    { views: { 201: { title: "Wrong ticket" } } },
  ]) {
    assert.equal((await fakeNative(options).read()).reason, "ticket_binding_unverified");
  }
});

test("partial source or observation and races cannot be mistaken for a member with no hold", async () => {
  const original = row();
  for (const [options, reason] of [
    [{ uiSnapshots: [{ data: [original], total: 2 }] }, "ticket_list_incomplete"],
    [{ uiStatus: 206 }, "ticket_list_incomplete"],
    [{ rows: [original, original] }, "ticket_list_incomplete"],
    [{ rows: [original, row(202, { member: { id: 102 } })] }, "ticket_list_incomplete"],
    [{ rows: [original, row(202, { studio_id: 9999 })] }, "ticket_scope_unverified"],
    [{ finalList: [] }, "ticket_list_changed"],
    [{ finalList: [row(201, { is_holding: true })] }, "ticket_list_changed"],
    [{ rows: [original, row(202)], uiSnapshots: [[original, row(202)], [original]] }, "ticket_list_changed"],
    [{ views: { 201: { historyPartial: true } } }, "native_read_unverified"],
    [{ views: { 201: { holdListPartial: true } } }, "native_read_unverified"],
    [{ views: { 201: { ranges: [hold], history: [issuance] } } }, "native_read_unverified"],
    [{ fetchError: true }, "native_read_unverified"],
    [{ loginMissing: true }, "native_read_unverified"],
  ]) {
    const fake = fakeNative(options);
    assert.deepEqual(await fake.read(), { status: "unverified", observedAt: NOW.toISOString(), reason });
    assert.equal(fake.isRouted(), false);
  }
  let tick = 0;
  const clock = () => new Date(tick++ < 2 ? "2026-11-04T14:59:59Z" : "2026-11-04T15:00:00Z");
  assert.equal((await fakeNative().read(scope, clock)).reason, "observation_stale");
});

test("uses the supplied page exclusively and blocks browser mutations and unrelated origins", async () => {
  let release, onRoute;
  const started = new Promise(resolve => { onRoute = resolve; });
  const pause = new Promise(resolve => { release = resolve; });
  const fake = fakeNative({ onRoute: () => { onRoute(); return pause; } });
  const operation = fake.read();
  await started;
  try {
    assert.equal((await fake.read()).reason, "source_busy");
    assert.equal(fake.route(`${API}${LIST}`, "GET"), "allowed");
    assert.equal(fake.route(`${APP}/users/contract`, "GET"), "allowed");
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      assert.equal(fake.route(`${API}${LIST}`, method), "blocked");
    }
    assert.equal(fake.route("https://unrelated.test/data", "GET"), "blocked");
  } finally {
    release();
    assert.equal((await operation).status, "clear");
    assert.equal(fake.isRouted(), false);
  }
  for (const invalid of [{ studioId: "9999" }, { memberId: "excel_101" }, { memberPhone: "0001" }, { memberName: " " }]) {
    assert.equal((await fake.read({ ...scope, ...invalid })).reason, "invalid_scope");
  }
});
