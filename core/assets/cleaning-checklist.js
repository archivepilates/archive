const timeZone = "Asia/Seoul";
const time = new Intl.DateTimeFormat("ko-KR", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});
const seoulDay = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
const dutyWeek = [
  ["Mon", "월요일"], ["Tue", "화요일"], ["Wed", "수요일"], ["Thu", "목요일"],
  ["Fri", "금요일"], ["Sat", "토요일"], ["Sun", "일요일"],
];
const dutyRosterCleanup = new WeakMap();
const offsetDay = (date, days) => new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
const areaIconPaths = {
  trash: "M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7",
  coffee: "M4 8h13v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8Zm13 1h2a2 2 0 0 1 0 4h-2M3 21h15M8 3v2m5-2v2",
  sink: "M9 11V6a3 3 0 0 1 6 0v1M6 11h12M3 14h18v1a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5v-1Z",
  locker: "M8 4 3 7l2 5 3-1v9h8v-9l3 1 2-5-5-3a4 4 0 0 1-8 0Z",
  shower: "M4 5h3l4 4m-4 4 6-6 4 4-6 6Zm7 4 1 1m2-4 1 1m-2 5 1 1m2-4 2 2",
  "shower-supplies": "M10 3h6l2 2m-5-2v5m-3 3V8h6v3m-6 0h6a2 2 0 0 1 2 2v7a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-7a2 2 0 0 1 2-2Zm1 5h4",
  laundry: "M3 5h18m-15 0v14a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V5M6 15h11m0-4h2a1 1 0 0 0 1-1V5",
  robot: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-2 5h4m-8 7h12",
  window: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM12 4v16M4 12h16",
  floor: "M14 3 9 13m-2-1 6 3-2 6-8-4 4-5Zm0 7 2-4",
  heater: "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM13 6l-5 7h4l-1 5 5-7h-4Z",
  aircon: "M5 4h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 14v-3h12v3m-2-6h2M8 17q0 3-3 3m7-3v4m4-4q0 3 3 3",
  general: "M9 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M9 3h6v4H9Zm0 9h6m-6 4h4",
};
const defaultAreaIds = new Set(["coffee", "sink", "locker", "shower", "shower-supplies", "laundry", "robot"]);
const shutdownChecks = new Map([["전기판넬 종료 확인", "heater"], ["에어컨 종료 확인", "aircon"]]);
const customAreaIcons = [
  [/쓰레기|휴지통|분리수거/, "trash"], [/로봇/, "robot"], [/세탁|수건/, "laundry"],
  [/비품|샴푸|바디워시/, "shower-supplies"], [/커피/, "coffee"], [/세면|수전/, "sink"],
  [/탈의/, "locker"], [/샤워/, "shower"], [/유리|창문/, "window"], [/바닥|현관/, "floor"],
];
function areaIconPath(id, label) {
  if (shutdownChecks.has(label)) return areaIconPaths[shutdownChecks.get(label)];
  if (id.startsWith("trash-")) return areaIconPaths.trash;
  if (defaultAreaIds.has(id)) return areaIconPaths[id];
  const kind = customAreaIcons.find(([pattern]) => pattern.test(label))?.[1] ?? "general";
  return areaIconPaths[kind];
}
function cardTint(hex) {
  const channels = [1, 3, 5].map(offset =>
    Math.round(parseInt(hex.slice(offset, offset + 2), 16) * .36 + 255 * .64));
  return `rgb(${channels.join(", ")})`;
}
const terminal = new Set(["functions/invalid-argument", "functions/permission-denied", "functions/unauthenticated"]);
function lineIcon(path) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(ns, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}
const make = (tag, value, cls) => {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (cls) node.className = cls;
  return node;
};
function button(value, handler, primary = false) {
  const node = make("button", value);
  node.type = "button";
  if (primary) node.dataset.primary = "";
  node.addEventListener("click", handler);
  return node;
}

function isDutyRoster(roster) {
  return Array.isArray(roster) && roster.length === dutyWeek.length && dutyWeek.every(([weekday], index) => {
    const entry = roster[index];
    return entry && typeof entry === "object" && !Array.isArray(entry) && entry.weekday === weekday &&
      typeof entry.name === "string" && entry.name.trim() &&
      typeof entry.role === "string" && entry.role.trim() &&
      typeof entry.color === "string" && /^#[0-9a-f]{6}$/i.test(entry.color);
  });
}

function mountDutyRoster(host, anchor, roster, { today, manager, alive, select, rollover }) {
  const section = make("section", null, "cleaning-duty");
  const days = make("ol", null, "cleaning-duty-days");
  days.setAttribute("role", "list");
  let timer;
  const todayIndex = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7;
  roster.forEach(({ name, role, color }, index) => {
    const date = offsetDay(today, index - todayIndex);
    const current = date === today;
    const available = current || (manager && date < today);
    const item = make("li", null, "cleaning-duty-day");
    const pick = button("", () => select(date));
    pick.dataset.day = date;
    pick.disabled = !available;
    pick.setAttribute("aria-pressed", String(current));
    const reason = date > today ? "예정" : !available ? "오늘만 조회 가능" : current ? "오늘 당번" : "기록 조회";
    pick.title = `${date} ${dutyWeek[index][1]} · ${name} ${role} · ${reason}`;
    pick.setAttribute("aria-label", pick.title);
    const person = make("span", name, "cleaning-duty-person");
    person.append(" ", make("span", role, "cleaning-duty-role"));
    const weekday = make("span", dutyWeek[index][1][0], "cleaning-duty-weekday");
    weekday.append(make("span", "요일", "cleaning-duty-long"));
    pick.append(weekday, make("span", String(Number(date.slice(-2))), "cleaning-duty-number"), person);
    if (current) {
      item.setAttribute("aria-current", "date");
      const marker = make("span", "오늘", "cleaning-duty-today");
      marker.append(make("span", " 당번", "cleaning-duty-long"));
      pick.insertBefore(marker, weekday);
    }
    item.append(pick);
    item.style.setProperty("--cleaning-duty-color", color);
    item.style.setProperty("--cleaning-duty-tint", cardTint(color));
    days.append(item);
  });
  section.append(make("h3", "요일별 청소 당번"), days);
  anchor.before(section);
  function dispose() {
    clearTimeout(timer);
    section.remove();
    document.removeEventListener("core-instructor-signed-out", dispose);
    window.removeEventListener("pagehide", dispose);
    dutyRosterCleanup.delete(host);
  }
  function refresh() {
    if (!section.isConnected || !alive()) {
      dispose();
      return;
    }
    const now = Date.now();
    // Recheck at the start of each minute, including Seoul midnight.
    timer = setTimeout(refresh, 60_000 - now % 60_000);
    if (seoulDay.format(now) !== today) rollover();
  }
  dutyRosterCleanup.set(host, dispose);
  document.addEventListener("core-instructor-signed-out", dispose);
  window.addEventListener("pagehide", dispose);
  timer = setTimeout(refresh, 60_000 - Date.now() % 60_000);
}

export function mountCleaningChecklist(host, runtime, access) {
  const uid = runtime.authClient.currentUser?.uid;
  const manager = access.role === "manager";
  const call = runtime.httpsCallable(runtime.functionsClient, "coreCleaningChecklist");
  const board = make("section", null, "cleaning-board");
  const alive = () => board.isConnected && Boolean(uid) && runtime.authClient.currentUser?.uid === uid;
  const header = make("header", null, "cleaning-bar cleaning-heading");
  const day = make("span", null, "cleaning-date");
  const summary = make("p", null, "cleaning-summary");
  const message = make("p", null, "cleaning-status");
  message.setAttribute("role", "status");
  const list = make("section", null, "cleaning-cards");
  list.setAttribute("aria-label", "청소구역");
  const catalog = make("section", null, "cleaning-catalog");
  const pending = new Map();
  const open = new Set();
  let model;
  let busy = false;
  let historyDate;
  let readVersion = 0;
  const reload = button("새로고침", () => read(historyDate));
  reload.className = "cleaning-refresh";
  reload.setAttribute("aria-label", "새로고침");
  reload.title = "새로고침";
  reload.replaceChildren(lineIcon("M20 11a8 8 0 1 0-2.34 5.66M20 4v7h-7"));
  header.append(make("h1", "센터관리"), reload);
  const checklistHeading = make("div", null, "cleaning-bar cleaning-section-heading");
  checklistHeading.append(make("h2", "청소 체크리스트"), day);
  board.append(header, summary, checklistHeading, message, catalog, list);
  dutyRosterCleanup.get(host)?.();
  host.replaceChildren(board);
  function status(text, error = false) {
    message.textContent = text;
    message.toggleAttribute("data-error", error);
  }
  function setBusy(value) {
    busy = value;
    board.setAttribute("aria-busy", String(value));
    for (const control of board.querySelectorAll("button:not([data-day]), input")) control.disabled = value;
    for (const control of board.querySelectorAll("[data-day]")) {
      control.disabled = value || (control.dataset.day !== model.today && (!manager || control.dataset.day > model.today));
    }
  }
  function writable() {
    return !busy && alive() && !historyDate && model && model.date === model.today && model.date === seoulDay.format(Date.now());
  }
  function paint() {
    if (!alive() || !model) return;
    const past = model.date !== model.today;
    day.textContent = model.date.replaceAll("-", ".");
    const active = new Map(model.items.map(item => [item.id, item]));
    const todayByItem = new Map(model.items.map(item => [item.id, []]));
    const yesterdayByItem = new Map(model.items.map(item => [item.id, []]));
    for (const record of model.records) todayByItem.get(record.itemId)?.push(record);
    for (const record of model.previousRecords) {
      if (record.status === "done") yesterdayByItem.get(record.itemId)?.push(record);
    }
    const items = model.items.map(item => ({ item, history: todayByItem.get(item.id), prior: yesterdayByItem.get(item.id) }));
    const done = items.filter(({ history }) => history[0]?.status === "done").length;
    const needs = items.filter(({ history }) => history[0]?.status === "needs-attention").length;
    summary.textContent = past
      ? `지난 기록 · 완료 ${done}곳 · 확인 필요 ${needs}곳 · 읽기 전용`
      : `오늘 완료 ${done}/${items.length} · 기록 없음 ${items.length - done - needs} · 확인 필요 ${needs} · 한국시간`;
    const rank = record => record?.status === "needs-attention" ? 0 : record?.status === "done" ? 2 : 1;
    items.sort((a, b) => rank(a.history[0]) - rank(b.history[0]));
    if (manager) paintCatalog(active);
    list.replaceChildren(...items.map(({ item: { id, label, help }, history, prior }) => {
      const card = make("article", null, "cleaning-card");
      const row = make("div", null, "cleaning-row");
      const title = make("div", null, "cleaning-identity");
      const completions = history.filter(record => record.status === "done");
      const count = completions.length;
      const lastCompleted = completions[0] ?? prior[0];
      const latest = history[0];
      const describe = record => `${time.format(new Date(record.recordedAt))} ${record.actorName} · ${record.status === "done" ? "완료" : "확인 필요"}${record.note ? ` (${record.note})` : ""}`;
      const state = latest?.status || "unrecorded";
      card.dataset.state = state;
      const accent = lastCompleted?.actorColor;
      if (typeof accent === "string" && /^#[0-9a-f]{6}$/i.test(accent)) {
        card.style.setProperty("--cleaning-actor-color", accent);
        card.style.setProperty("--cleaning-card-tint", cardTint(accent));
        card.dataset.hasActorColor = "";
      }
      const symbol = make("span", null, "cleaning-symbol");
      symbol.append(lineIcon(areaIconPath(id, label)));
      symbol.setAttribute("aria-hidden", "true");
      title.append(make("h3", label), make("p", help, "cleaning-help"));
      const badge = make("span", state === "done" ? "완료" : state === "needs-attention" ?
        "확인 필요" : "미기록", "cleaning-badge");
      row.append(symbol, title, badge);
      card.append(row, make("p", latest ? `최근 ${describe(latest)} · 완료 ${count}회` : "오늘 기록 없음", "cleaning-latest"));
      if (lastCompleted && lastCompleted !== latest) {
        card.append(make("p", `최근 완료: ${time.format(new Date(lastCompleted.recordedAt))} ${lastCompleted.actorName}`, "cleaning-latest-completion"));
      }
      if (model.date === model.today) {
        const actions = make("div", null, "cleaning-actions");
        const retry = pending.get(id);
        const noteForm = make("form", null, "cleaning-note");
        noteForm.hidden = true;
        const labelNode = make("label", "메모 ");
        const input = make("input");
        input.maxLength = 160; input.required = true;
        input.placeholder = "예: 바디워시 재고 없음";
        labelNode.append(input);
        const submit = make("button", "확인 필요 저장"); submit.type = "submit";
        noteForm.append(labelNode, submit);
        noteForm.addEventListener("submit", event => {
          event.preventDefault();
          if (input.value.trim()) void record(id, "needs-attention", input.value.trim());
        });
        if (retry) actions.append(button("같은 기록 다시 확인", () => record(id, retry.status, retry.note), true));
        else {
          actions.append(button(shutdownChecks.has(label) ? "확인 완료" : "청소완료", () => record(id, "done", ""), true),
            button("확인 필요", () => { noteForm.hidden = !noteForm.hidden; if (!noteForm.hidden) input.focus(); }));
        }
        card.append(actions, noteForm);
      }
      const completionHistory = past ? history : [...completions, ...prior];
      if (completionHistory.length) {
        const detail = make("details");
        if (!past) {
          detail.open = open.has(id);
          detail.addEventListener("toggle", () => { if (detail.open) open.add(id); else open.delete(id); });
        }
        const log = make("ul", null, "cleaning-history");
        log.append(...completionHistory.map(record => make("li", describe(record) + (record.itemLabel !== label ? ` · 당시 구역: ${record.itemLabel}` : ""))));
        detail.append(make("summary", past ? `이날 기록 ${history.length}건` :
          `완료기록 ${completionHistory.length}건 · ${manager ? "최근 2일" : "오늘"}`), log);
        card.append(detail);
      }
      return card;
    }));
  }
  let catalogExpanded = false;
  function paintCatalog(active) {
    catalog.replaceChildren();
    if (model.date !== model.today) return;
    const panel = make("details");
    panel.open = catalogExpanded;
    panel.addEventListener("toggle", () => { catalogExpanded = panel.open; });
    panel.append(make("summary", "청소구역 관리"));
    panel.append(make("p", "변경 사항은 오늘 목록부터 적용돼요. 기존 완료 이력은 유지돼요.", "cleaning-help"));
    const form = make("form", null, "cleaning-area-form");
    const name = make("input"), help = make("input");
    name.required = true; name.maxLength = 50;
    help.maxLength = 160;
    const nameLabel = make("label", "구역 이름 "), helpLabel = make("label", "작업 안내 ");
    nameLabel.append(name); helpLabel.append(help);
    let editing = "";
    const submit = make("button", "구역 추가"); submit.type = "submit";
    const cancel = button("수정 취소", () => {
      editing = ""; name.value = ""; help.value = ""; submit.textContent = "구역 추가"; cancel.hidden = true;
    });
    cancel.hidden = true;
    form.append(nameLabel, helpLabel, submit, cancel);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!name.value.trim()) return;
      void changeCatalog({ operation: editing ? "edit" : "add", ...(editing ? { itemId: editing } : {}),
        label: name.value.trim(), help: help.value.trim() });
    });
    panel.append(form);
    const zoneList = make("ul", null, "cleaning-zones");
    for (const {id, label, help: instructions} of active.values()) {
      const zone = make("li");
      const deletion = make("span", null, "cleaning-actions");
      deletion.hidden = true;
      const remove = button("삭제", () => { deletion.hidden = false; confirm.focus(); });
      const confirm = button("삭제 확인", () => changeCatalog({ operation: "delete", itemId: id }));
      deletion.append(make("span", "목록에서 삭제할까요?"), confirm,
        button("취소", () => { deletion.hidden = true; remove.focus(); }));
      zone.append(make("span", label), button("수정", () => {
        editing = id; name.value = label; help.value = instructions; submit.textContent = "변경 저장";
        cancel.hidden = false; name.focus();
      }), remove, deletion);
      zoneList.append(zone);
    }
    panel.append(zoneList);
    catalog.append(panel);
  }
  async function changeCatalog(change) {
    if (!manager || !writable()) return;
    setBusy(true);
    status("청소구역을 저장하는 중이에요.");
    let saved = false;
    try {
      await call({ action: "catalog", revision: model.revision, ...change });
      saved = true;
      if (!alive()) return;
      const complete = await fetchBoard();
      if (alive()) status(complete ? "청소구역을 반영했어요." : "청소구역을 반영했어요. 어제 완료기록은 새로고침해 주세요.", !complete);
    } catch (error) {
      if (!alive()) return;
      status(saved ? "저장했어요. 새로고침해 반영 내용을 확인해 주세요."
        : terminal.has(error?.code) ? error.message : "저장 결과를 확인하지 못했어요. 새로고침 후 목록을 확인해 주세요.", true);
    } finally { if (alive()) setBusy(false); }
  }
  async function fetchBoard() {
    dutyRosterCleanup.get(host)?.();
    const { data } = await call({ action: "read" });
    if (!alive()) return false;
    if (data.date !== data.today || data.today !== seoulDay.format(Date.now())) throw new Error("Expected today's cleaning checklist");
    let previousRecords = [];
    let historyReady = true;
    if (manager) {
      const date = offsetDay(data.today, -1);
      try {
        const { data: previous } = await call({ action: "read", date });
        if (previous.today !== data.today || previous.date !== date || !Array.isArray(previous.records)) {
          throw new Error("Different checklist date");
        }
        previousRecords = previous.records;
      } catch {
        historyReady = false;
        // Keep a known-good readback on transient failures, without mixing calendar dates.
        if (model?.date === data.today) previousRecords = model.previousRecords;
      }
    }
    if (!alive()) return false;
    if (model?.today !== data.today) open.clear();
    for (const [itemId, request] of pending) if (request.date !== data.today) pending.delete(itemId);
    const { dutyRoster, ...checklist } = data;
    model = { ...checklist, previousRecords };
    paint();
    if (isDutyRoster(dutyRoster)) mountDutyRoster(host, message, dutyRoster, {
      today: data.today, manager, alive, select: read, rollover: () => read(),
    });
    return historyReady;
  }
  async function read(date) {
    if (busy || !alive()) return;
    const today = seoulDay.format(Date.now());
    const past = date && model?.today === today && date < today;
    if (date && model?.today === today && (date > today || (past && !manager))) return;
    const version = ++readVersion;
    const switching = historyDate || past || model?.today !== today;
    const restoreFocus = board.querySelector("[data-day]:focus") != null;
    historyDate = past ? date : undefined;
    if (switching) {
      list.replaceChildren();
      catalog.replaceChildren();
      summary.textContent = "";
      day.textContent = (historyDate || today).replaceAll("-", ".");
      for (const pick of board.querySelectorAll("[data-day]")) {
        pick.setAttribute("aria-pressed", String(pick.dataset.day === (historyDate || today)));
      }
    }
    if (past) {
      board.setAttribute("aria-busy", "true");
      status("기록을 불러오는 중이에요.");
      try {
        const { data } = await call({ action: "read", date });
        if (!alive() || version !== readVersion) return;
        if (data.today !== today || data.date !== date || seoulDay.format(Date.now()) !== today ||
            !Array.isArray(data.records)) throw new Error("Different checklist date");
        // Past labels belong to the saved records, not today's editable catalog.
        const areas = new Map();
        const records = [...data.records].sort((a, b) => b.recordedAt - a.recordedAt);
        for (const row of records) {
          if (!row.itemId || !row.itemLabel || !Number.isFinite(row.recordedAt) ||
              seoulDay.format(row.recordedAt) !== date || !["done", "needs-attention"].includes(row.status)) {
            throw new Error("Invalid cleaning record");
          }
          if (!areas.has(row.itemId)) areas.set(row.itemId, { id: row.itemId, label: row.itemLabel, help: row.itemHelp });
        }
        model = { date, today, records, previousRecords: [], items: [...areas.values()] };
        paint();
        status(areas.size ? "" : "이날 등록된 청소 기록이 없어요.");
      } catch {
        if (alive() && version === readVersion) status("기록을 불러오지 못했어요. 새로고침해 주세요.", true);
      } finally {
        if (alive() && version === readVersion) board.setAttribute("aria-busy", "false");
      }
      return;
    }
    setBusy(true);
    status("기록을 불러오는 중이에요.");
    try {
      const complete = await fetchBoard();
      if (alive()) status(complete ? "" : "어제 완료기록을 다시 확인하지 못했어요. 새로고침해 주세요.", !complete);
    } catch {
      if (!alive()) return;
      status("기록을 불러오지 못했어요. 새로고침해 주세요.", true);
    } finally {
      if (alive()) {
        setBusy(false);
        if (restoreFocus) board.querySelector('[aria-current="date"] button')?.focus({ preventScroll: true });
      }
    }
  }
  async function record(itemId, nextStatus, note) {
    if (!writable() || !model.items.some(item => item.id === itemId)) return;
    const request = pending.get(itemId) || { action: "record", date: model.date, itemId,
      status: nextStatus, note, revision: model.revision, requestId: crypto.randomUUID() };
    pending.set(itemId, request);
    setBusy(true);
    status("기록을 저장하는 중이에요.");
    let saved = false;
    try {
      await call(request);
      saved = true;
      pending.delete(itemId);
      if (!alive()) return;
      const complete = await fetchBoard();
      if (alive()) status(complete ? "기록했어요." : "기록했어요. 어제 완료기록은 새로고침해 주세요.", !complete);
    } catch (error) {
      if (!alive()) return;
      const denied = terminal.has(error?.code);
      if (denied) pending.delete(itemId);
      paint();
      status(saved ? "저장했어요. 화면에 반영하려면 새로고침해 주세요." : denied
        ? "저장할 수 없어요. 새로고침해 오늘 날짜와 권한을 확인해 주세요."
        : "저장 결과를 확인하지 못했어요. ‘같은 기록 다시 확인’을 눌러 주세요.", true);
    } finally { if (alive()) setBusy(false); }
  }
  void read();
}
