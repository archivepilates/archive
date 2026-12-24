import { uiIcon } from "./ui-icons.js";

const APPROVED_HOSTS = new Set(["in.archivepilates.com", "core.archivepilates.com"]);
const CORE_BASE = new URL("../", import.meta.url).pathname;
const ROUTES = [
  ["private", `${CORE_BASE}private/`, "프라이빗", "clipboard-check"],
  ["inquiries", `${CORE_BASE}inquiries/`, "회원 문의", "messages-square"],
  ["sequence", `${CORE_BASE}sequence/`, "시퀀스 노트", "notebook-pen"],
  ["cleaning", `${CORE_BASE}center-management/`, "센터관리", "clipboard-check"],
  ["climate", `${CORE_BASE}climate/`, "에어컨", "air-vent"],
];
const STATUS_LABELS = {
  pending: "기록 대기", waiting: "대기", recording: "기록 중", submitted: "기록 제출",
  report_review: "리포트 확인", completed: "완료", done: "완료",
  report_queued: "발송 대기", report_processing: "발송 처리 중", report_accepted: "발송 접수 · 전달 미확인",
  report_failed: "전달 실패", report_review_needed: "결과 확인 필요",
  sent: "발송 완료", delivered: "전달 완료", approved: "리포트 승인",
  cancelled: "취소", canceled: "취소",
};
const hiddenNodes = new Map();
let root;
let observer;
let stylesheet;
let activeSession;
let generation = 0;
let prepareJob;
let cancelFirstLogin;
let authUnsubscribe;
let observedRuntime;
let pageHideRegistered = false;
let sequenceFrame;
let sequenceParent;
let sequenceNext;
let accountBar;
let climateDashboard;
let disposeClimate;
let cancelChartReturn;
let closeEdition;

function clearAccessMarkers() {
  closeEdition?.();
  cancelChartReturn?.();
  delete document.documentElement.dataset.coreAccess;
  delete document.documentElement.dataset.coreInstructorUid;
  delete document.documentElement.dataset.coreInstructorStaffId;
}

function markInstructor(runtime, session) {
  if (activeSession?.session !== session || activeSession.runtime !== runtime
    || activeSession.uid !== runtime.authClient.currentUser?.uid
    || session.role !== "instructor" || session.mustChangePassword !== false) return;
  document.documentElement.dataset.coreInstructorUid = activeSession.uid;
  document.documentElement.dataset.coreInstructorStaffId = session.staffId;
  document.documentElement.dataset.coreAccess = "instructor";
}

function resetClimate() {
  disposeClimate?.();
  disposeClimate = null;
  if (!climateDashboard) return;
  const { node, parent, next, hadMain } = climateDashboard;
  node.hidden = true;
  node.classList.toggle("main", hadMain);
  if (parent?.isConnected) parent.insertBefore(node, next?.parentNode === parent ? next : null);
  climateDashboard = null;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function loadStyles() {
  if (!stylesheet) {
    stylesheet = new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = new URL("./core-instructor-access.css", import.meta.url).href;
      link.onload = resolve;
      link.onerror = () => {
        link.remove();
        stylesheet = null;
        reject(new Error("강사 화면 스타일을 불러오지 못했습니다."));
      };
      document.head.append(link);
    });
  }
  return stylesheet;
}

function hideNode(node) {
  if (!(node instanceof HTMLElement) || node === root || ["coreLoginGate", "coreAccessLoading"].includes(node.id)
    || ["SCRIPT", "STYLE", "LINK"].includes(node.tagName)) return;
  if (!hiddenNodes.has(node)) {
    hiddenNodes.set(node, {
      hadStyle: node.hasAttribute("style"),
      hidden: node.hidden, inert: node.inert, ariaHidden: node.getAttribute("aria-hidden"),
      display: node.style.getPropertyValue("display"), priority: node.style.getPropertyPriority("display"),
    });
    observer?.observe(node, { attributes: true, attributeFilter: ["hidden", "inert", "aria-hidden", "style"] });
  }
  if (!node.hidden) node.hidden = true;
  if (!node.inert) node.inert = true;
  if (node.getAttribute("aria-hidden") !== "true") node.setAttribute("aria-hidden", "true");
  if (node.style.getPropertyValue("display") !== "none" || node.style.getPropertyPriority("display") !== "important") {
    node.style.setProperty("display", "none", "important");
  }
}

// Quarantine operator DOM before awaiting access, including late-added operator overlays.
function isolateOperatorContent() {
  window.archiveCoreNavigation?.dispose();
  clearAccessMarkers();
  resetClimate();
  if (!root?.isConnected) {
    root = document.createElement("div");
    root.className = "core-instructor-access";
    root.id = "coreInstructorAccess";
    document.body.append(root);
  }
  if (!observer) {
    observer = new MutationObserver(() => {
      for (const child of document.body.children) hideNode(child);
    });
    observer.observe(document.body, { childList: true });
  }
  for (const child of document.body.children) hideNode(child);
  root.hidden = false;
  return root;
}

function resetSequence() {
  if (!sequenceFrame) return;
  sequenceFrame.hidden = true;
  sequenceFrame.removeAttribute("src");
  delete sequenceFrame.dataset.authReady;
  if (sequenceParent?.isConnected) {
    sequenceParent.insertBefore(sequenceFrame, sequenceNext?.parentNode === sequenceParent ? sequenceNext : null);
  }
  sequenceFrame = sequenceParent = sequenceNext = null;
}

function restoreManagerContent() {
  observer?.disconnect();
  observer = null;
  resetSequence();
  resetClimate();
  root?.remove();
  root = null;
  for (const [node, previous] of hiddenNodes) {
    node.hidden = previous.hidden;
    node.inert = previous.inert;
    if (previous.ariaHidden === null) node.removeAttribute("aria-hidden");
    else node.setAttribute("aria-hidden", previous.ariaHidden);
    if (previous.display) node.style.setProperty("display", previous.display, previous.priority);
    else node.style.removeProperty("display");
    if (!previous.hadStyle && !node.style.cssText) node.removeAttribute("style");
  }
  hiddenNodes.clear();
  clearAccessMarkers();
  document.documentElement.dataset.coreAccess = "manager";
}

function suspendAccess() {
  window.archiveCoreNavigation?.dispose();
  clearAccessMarkers();
  resetClimate();
  generation += 1;
  activeSession = null;
  accountBar?.remove();
  accountBar = null;
  cancelFirstLogin?.();
  resetSequence();
  if (root) {
    root.replaceChildren();
    root.hidden = true;
  }
}

function renderManagerAccount(runtime, session, error = "") {
  accountBar?.remove();
  accountBar = null;
  const main = document.querySelector(".main");
  if (!main) return;
  accountBar = document.createElement("div");
  accountBar.className = "core-account-bar";
  accountBar.setAttribute("aria-label", "로그인 사용자");
  accountBar.innerHTML = `${uiIcon("user-round", "core-account-icon")}<span data-core-login-name></span>
    <button type="button" class="core-account-logout" data-core-account-logout aria-label="로그아웃" title="로그아웃">${uiIcon("log-out", "core-account-icon")}</button>
    <span class="core-account-status" role="alert"${error ? "" : " hidden"}></span>`;
  accountBar.querySelector("[data-core-login-name]").textContent = String(session.staffName || "사용자").trim() || "사용자";
  accountBar.querySelector(".core-account-status").textContent = error;
  const button = accountBar.querySelector("[data-core-account-logout]");
  button.addEventListener("click", async () => {
    const uid = runtime.authClient.currentUser?.uid;
    const ticket = ++generation;
    button.disabled = true;
    isolateOperatorContent();
    root.replaceChildren();
    try {
      await signOut(runtime);
    } catch {
      if (generation !== ticket || runtime.authClient.currentUser?.uid !== uid) return;
      restoreManagerContent();
      renderManagerAccount(runtime, session, "로그아웃하지 못했습니다. 다시 시도하세요.");
    }
  });
  main.prepend(accountBar);
}

function observeAuth(runtime) {
  if (!pageHideRegistered) {
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) window.location.reload();
    });
    window.addEventListener("pagehide", () => {
      suspendAccess();
      authUnsubscribe?.();
      observedRuntime = null;
    });
    pageHideRegistered = true;
  }
  if (observedRuntime === runtime) return;
  authUnsubscribe?.();
  observedRuntime = runtime;
  authUnsubscribe = runtime.auth?.onAuthStateChanged?.(runtime.authClient, (user) => {
    if (!user || (activeSession?.uid && activeSession.uid !== user.uid)) {
      isolateOperatorContent();
      suspendAccess();
      document.dispatchEvent(new Event("core-instructor-signed-out"));
    }
  });
}

async function signOut(runtime) {
  await runtime.auth.signOut(runtime.authClient);
  suspendAccess();
}

function currentRoute() {
  const path = window.location.pathname.replace(/\/index\.html$/, "/").replace(/\/+$/, "") || "/";
  if (path === (CORE_BASE.replace(/\/+$/, "") || "/")) return "home";
  return ROUTES.find(([, href]) => path === (href.replace(/\/+$/, "") || "/"))?.[0] || "blocked";
}

function safeUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !APPROVED_HOSTS.has(url.hostname)
      || url.username || url.password || url.port) return null;
    return url.href;
  } catch {
    return null;
  }
}

function bindLogout(runtime) {
  const button = root.querySelector("[data-core-instructor-logout]");
  button?.addEventListener("click", async () => {
    button.disabled = true;
    // Clear member data immediately, even if the network sign-out later fails.
    generation += 1;
    activeSession = null;
    clearAccessMarkers();
    resetClimate();
    resetSequence();
    root.querySelector("[data-core-instructor-content]")?.replaceChildren();
    const status = root.querySelector("[data-core-instructor-status]");
    try {
      await signOut(runtime);
    } catch {
      status.textContent = "로그아웃하지 못했습니다. 다시 시도하세요.";
      button.disabled = false;
    }
  });
}

function renderShell(runtime, session, route) {
  cancelChartReturn?.();
  isolateOperatorContent();
  root.classList.remove("core-instructor-access--gate");
  root.innerHTML = `
    <header class="cia-header">
      <a class="cia-brand" href="${escapeHtml(ROUTES[0][1])}">ARCHIVE CORE</a>
      <div class="cia-account" aria-label="로그인 사용자"><span data-core-login-name>${escapeHtml(session.staffName || "강사")}</span>
        <button class="cia-button" type="button" aria-label="로그아웃" title="로그아웃" data-core-instructor-logout>${uiIcon("log-out", "cia-icon")}<span>로그아웃</span></button>
      </div>
      <nav class="cia-nav" aria-label="강사 메뉴">${ROUTES.filter(([key]) => key !== "climate").map(([key, href, label, icon]) => `
        <a href="${href}"${key === "cleaning" ? " data-core-center-entry" : ""}${key === route || key === "cleaning" && route === "climate" ? ' aria-current="page"' : ""}>${uiIcon(icon, "cia-icon")}<span>${label}</span></a>
      `).join("")}</nav>
    </header>
    <${route === "climate" ? "div" : "main"} class="cia-main" aria-label="강사 업무">
      ${["cleaning", "climate"].includes(route) ? `<nav class="core-center-nav" data-core-center-nav aria-label="센터관리 업무">
        ${ROUTES.filter(([key]) => ["cleaning", "climate"].includes(key)).map(([key, href, label, icon]) => `
          <a href="${href}"${route === key ? ' aria-current="page"' : ""}>${uiIcon(icon, "cia-icon")}<span>${key === "cleaning" ? "청소 체크리스트" : label}</span></a>`).join("")}
      </nav>` : `<div data-core-center-nav hidden><a href="${CORE_BASE}climate/" tabindex="-1">에어컨</a></div>`}
      <p class="cia-status" role="status" data-core-instructor-status></p>
      <div data-core-instructor-content></div>
    </${route === "climate" ? "div" : "main"}>`;
  markInstructor(runtime, session);
  bindLogout(runtime);
  return root.querySelector("[data-core-instructor-content]");
}

function renderAccessNotice(runtime, session, pending = false) {
  const content = renderShell(runtime, session, "blocked");
  content.innerHTML = `<section class="cia-notice" aria-labelledby="ciaAccessTitle">
    ${uiIcon("user-round", "cia-notice-icon")}
    <h1 id="ciaAccessTitle">${pending ? "접근 권한 확인 필요" : "접근할 수 없는 페이지"}</h1>
    <p>${pending ? "강사 계정 연결을 확인해 주세요." : "이 계정에는 페이지 접근 권한이 없습니다."}</p>
    <a class="cia-button" href="${escapeHtml(ROUTES[0][1])}">${uiIcon("clipboard-check", "cia-icon")}<span>프라이빗으로</span></a>
  </section>`;
}

function firstLogin(runtime) {
  isolateOperatorContent();
  root.classList.add("core-instructor-access--gate");
  root.innerHTML = `<div class="cia-gate">
    <section class="cia-password-panel" role="dialog" aria-modal="true" aria-labelledby="ciaPasswordTitle" aria-describedby="ciaPasswordDescription">
      <p class="cia-eyebrow">ARCHIVE CORE</p>
      <h1 id="ciaPasswordTitle">새 비밀번호 설정</h1>
      <p id="ciaPasswordDescription">첫 로그인 시 비밀번호를 변경해 주세요. 변경 후 다시 로그인합니다.</p>
      <form class="cia-password-form">
        <label for="ciaNewPassword">새 비밀번호</label>
        <input id="ciaNewPassword" name="newPassword" type="password" autocomplete="new-password" minlength="8" maxlength="64" required aria-describedby="ciaPasswordHint ciaPasswordError" />
        <p id="ciaPasswordHint" class="cia-hint">8~64자</p>
        <label for="ciaConfirmPassword">새 비밀번호 확인</label>
        <input id="ciaConfirmPassword" name="confirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="64" required aria-describedby="ciaPasswordError" />
        <p id="ciaPasswordError" class="cia-error" role="alert"></p>
        <button class="cia-button cia-button--primary" type="submit">변경 후 다시 로그인</button>
        <button class="cia-button" type="button" data-core-first-logout>${uiIcon("x", "cia-icon")}<span>로그아웃</span></button>
      </form>
    </section>
  </div>`;
  const panel = root.querySelector(".cia-password-panel");
  const form = root.querySelector("form");
  const passwordInput = form.elements.newPassword;
  const confirmInput = form.elements.confirmPassword;
  const error = root.querySelector("#ciaPasswordError");
  const submit = form.querySelector('[type="submit"]');
  const logout = form.querySelector("[data-core-first-logout]");
  const loginGate = document.getElementById("coreLoginGate");
  const loginGateState = loginGate && { inert: loginGate.inert, ariaHidden: loginGate.getAttribute("aria-hidden") };
  if (loginGate) {
    loginGate.inert = true;
    loginGate.setAttribute("aria-hidden", "true");
  }
  let busy = false;
  let passwordChanged = false;
  passwordInput.focus();

  return new Promise((resolve) => {
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      passwordInput.value = confirmInput.value = "";
      document.removeEventListener("keydown", trapFocus, true);
      document.removeEventListener("focusin", keepFocus, true);
      if (loginGateState) {
        loginGate.inert = loginGateState.inert;
        if (loginGateState.ariaHidden === null) loginGate.removeAttribute("aria-hidden");
        else loginGate.setAttribute("aria-hidden", loginGateState.ariaHidden);
      }
      if (cancelFirstLogin === finish) cancelFirstLogin = null;
      resolve(null);
    }
    cancelFirstLogin = finish;
    function keepFocus(event) {
      if (!panel.contains(event.target)) (busy ? panel : passwordChanged ? submit : passwordInput).focus();
    }
    function trapFocus(event) {
      if (event.key === "Escape") event.preventDefault();
      if (event.key !== "Tab") return;
      const controls = [...panel.querySelectorAll("input, button")].filter((node) => !node.disabled && !node.hidden);
      if (!controls.length) { event.preventDefault(); return; }
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!panel.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", trapFocus, true);
    document.addEventListener("focusin", keepFocus, true);
    function setBusy(value) {
      busy = value;
      submit.disabled = logout.disabled = value;
      passwordInput.disabled = confirmInput.disabled = value || passwordChanged;
      form.setAttribute("aria-busy", String(value));
      if (value) {
        panel.setAttribute("tabindex", "-1");
        panel.focus();
      }
    }
    async function finishSignOut(changed) {
      await signOut(runtime);
      finish();
      if (changed) document.dispatchEvent(new CustomEvent("core-password-changed", { bubbles: true }));
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy || finished) return;
      error.textContent = "";
      if (!passwordChanged) {
        if (passwordInput.value === "111111" || passwordInput.value.length < 8 || passwordInput.value.length > 64) {
          error.textContent = "공용 비밀번호가 아닌 8~64자의 새 비밀번호를 입력하세요.";
          passwordInput.focus();
          return;
        }
        if (passwordInput.value.trim() !== passwordInput.value) {
          error.textContent = "비밀번호 앞뒤의 공백을 제거하세요.";
          passwordInput.focus();
          return;
        }
        if (passwordInput.value !== confirmInput.value) {
          error.textContent = "새 비밀번호가 일치하지 않습니다.";
          confirmInput.focus();
          return;
        }
      }
      setBusy(true);
      try {
        if (!passwordChanged) {
          await runtime.httpsCallable(runtime.functionsClient, "completeCoreFirstLogin")({ password: passwordInput.value });
          passwordChanged = true;
          passwordInput.value = confirmInput.value = "";
        }
        if (finished) return;
        await finishSignOut(true);
      } catch {
        if (finished) return;
        error.textContent = passwordChanged
          ? "비밀번호는 변경되었습니다. 로그아웃을 다시 시도하세요."
          : "비밀번호를 변경하지 못했습니다. 다시 시도하세요.";
        if (passwordChanged) submit.textContent = "로그아웃 후 다시 로그인";
        setBusy(false);
        (passwordChanged ? submit : passwordInput).focus();
      }
    });
    logout.addEventListener("click", async () => {
      if (busy || finished) return;
      setBusy(true);
      try {
        await finishSignOut(passwordChanged);
      } catch {
        if (finished) return;
        error.textContent = "로그아웃하지 못했습니다. 다시 시도하세요.";
        setBusy(false);
        logout.focus();
      }
    });
  });
}

/** Call before any existing CORE reads; null means the caller must show its login gate. */
export async function prepareCoreAccess(runtime, user) {
  if (prepareJob?.runtime === runtime && prepareJob?.uid === user?.uid) return prepareJob.promise;
  window.archiveCoreNavigation?.dispose();
  cancelFirstLogin?.();
  const ticket = ++generation;
  activeSession = null;
  accountBar?.remove();
  accountBar = null;
  isolateOperatorContent();
  resetSequence();
  root.replaceChildren();
  if (!user) {
    suspendAccess();
    return null;
  }
  observeAuth(runtime);
  const promise = (async () => {
    try {
      const [, response] = await Promise.all([
        loadStyles(),
        runtime.httpsCallable(runtime.functionsClient, "getCoreAccessSession")({}),
      ]);
      if (generation !== ticket || runtime.authClient.currentUser?.uid !== user.uid) return null;
      const session = response?.data;
      if (session?.role === "manager") {
        activeSession = { session, uid: user.uid, runtime };
        restoreManagerContent();
        renderManagerAccount(runtime, session);
        return session;
      }
      if (session?.role !== "instructor") {
        renderAccessNotice(runtime, {}, true);
        return null;
      }
      if (typeof session.mustChangePassword !== "boolean" || !String(session.staffId || "").trim()) {
        throw new Error("강사 접근 정보 확인이 필요합니다.");
      }
      activeSession = { session, uid: user.uid, runtime };
      if (session.mustChangePassword) return await firstLogin(runtime);
      markInstructor(runtime, session);
      return session;
    } catch (error) {
      if (generation !== ticket || runtime.authClient.currentUser?.uid !== user.uid) return null;
      if (["functions/unauthenticated", "auth/user-token-expired", "auth/id-token-revoked", "auth/invalid-user-token"].includes(error?.code)) {
        await signOut(runtime);
        return null;
      }
      renderAccessNotice(runtime, {}, true);
      const failure = new Error("ARCHIVE CORE 접근 권한을 확인하지 못했습니다.");
      if (["functions/unavailable", "functions/deadline-exceeded", "functions/resource-exhausted"].includes(error?.code)) {
        failure.code = "core/access-unavailable";
      }
      throw failure;
    }
  })();
  prepareJob = { runtime, uid: user.uid, promise };
  try {
    return await promise;
  } finally {
    if (prepareJob?.promise === promise) prepareJob = null;
  }
}

function isoMillis(value) {
  if (typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  const date = new Date(value.slice(0, 10) + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().startsWith(value.slice(0, 10)) ? Date.parse(value) : NaN;
}

function deliveryTime(value) {
  const ms = isoMillis(value);
  if (!Number.isFinite(ms)) return "";
  const kst = new Date(ms + 9 * 3600_000).toISOString();
  return `${kst.slice(0, 10).replaceAll("-", ".")} ${kst.slice(11, 16)} KST`;
}

function canOpenEdition(task, session) {
  return task.status === "delivered" && task.canCreateEdition === true && Boolean(deliveryTime(task.deliveredAt)) &&
    typeof task.id === "string" && Boolean(task.id.trim()) &&
    (task.staffId === undefined || task.staffId === session.staffId);
}

const EDITION_STATUS = {
  draft: "작성 중", processing: "발송 처리 중", submitted: "발송 접수 · 전달 미확인",
  delivered: "전달 완료", failed: "발송 실패", unknown: "결과 확인 필요",
};

function editionText(value) {
  return value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function editionHistory(data) {
  const versions = data?.versions;
  if (!Array.isArray(versions) || versions[0]?.version !== 1 || versions[0].status !== "delivered" ||
    typeof data.canCreate !== "boolean" || versions.some((item, index) =>
      !Number.isSafeInteger(item?.version) || (index && item.version <= versions[index - 1].version) ||
      !Object.hasOwn(EDITION_STATUS, item.status) || (item.status === "delivered" && !deliveryTime(item.deliveredAt)) ||
      (index < versions.length - 1 && item.status !== "delivered"))) return null;
  const latest = versions.at(-1);
  const draft = data.draft;
  if (draft === null) return latest.status === "draft" ? null : versions;
  if (!Number.isSafeInteger(draft?.version) || draft.version < 2 ||
    typeof draft.revision !== "string" || !draft.revision.trim() ||
    typeof draft.summary !== "string" || typeof draft.nextDirection !== "string") return null;
  if (latest.status === "draft" && latest.version === draft.version) return versions;
  if (latest.status === "delivered" && draft.version === latest.version + 1)
    return [...versions, { version: draft.version, status: "draft" }];
  return null;
}

function openReportEdition(content, task, runtime, current) {
  const actor = activeSession;
  const staffId = actor.session.staffId;
  // Retain only the unresolved version for this session, including after closing and reopening the panel.
  const pending = actor.pendingEditions ??= new Map();
  const panel = document.createElement("dialog");
  panel.className = "cia-edition";
  panel.setAttribute("aria-labelledby", "ciaEditionTitle");
  panel.innerHTML = `<header>
    <div><h1 id="ciaEditionTitle">리포트 수정본</h1>
      <p class="cia-hint">${escapeHtml(task.memberName)} · ${escapeHtml(task.date)} ${escapeHtml(task.startTime)}</p></div>
    <button type="button" class="cia-button" aria-label="닫기" title="닫기" data-edition-close>${uiIcon("x", "cia-icon")}</button>
  </header>
  <p class="cia-edition-message" role="status" tabindex="-1" autofocus></p>
  <div class="cia-edition-body"></div>`;
  content.append(panel);
  const body = panel.querySelector(".cia-edition-body");
  const message = panel.querySelector('[role="status"]');
  const close = panel.querySelector("[data-edition-close]");
  let busy = false;
  let expiryTimer;
  const live = () => panel.open && panel.isConnected && current() && actor === activeSession &&
    staffId === actor.session.staffId && canOpenEdition(task, actor.session);
  function dispose() {
    clearTimeout(expiryTimer);
    panel.querySelector("dialog[open]")?.close();
    panel.close();
    panel.replaceChildren();
    panel.remove();
    if (closeEdition === dispose) closeEdition = null;
  }
  closeEdition = dispose;
  panel.addEventListener("close", dispose, { once: true });
  close.addEventListener("click", dispose);
  panel.addEventListener("cancel", event => { if (busy) event.preventDefault(); });

  function action(label, run, primary = false, parent = body) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `cia-button${primary ? " cia-button--primary" : ""}`;
    button.textContent = label;
    button.addEventListener("click", event => {
      if (live() && button.isConnected && !busy && !button.disabled && event.detail < 2) run();
    });
    parent.append(button);
    return button;
  }

  function showEditor(draft, saved) {
    const { version, revision } = draft;
    const form = document.createElement("form");
    form.method = "dialog";
    form.autocomplete = "off";
    form.setAttribute("aria-label", `${version}판 수정`);
    form.innerHTML = `<label for="ciaEditionSummary">오늘의 핵심 (필수)<span></span></label>
      <textarea id="ciaEditionSummary" name="summary" rows="5" required maxlength="900"></textarea>
      <label for="ciaEditionDirection">다음 수업 방향 (필수)<span></span></label>
      <textarea id="ciaEditionDirection" name="nextDirection" rows="5" required maxlength="1200"></textarea>
      <div class="cia-edition-actions"><button class="cia-button cia-button--primary" type="submit">수정본 저장</button></div>`;
    body.append(form);
    const save = form.querySelector('[type="submit"]');
    const preview = action("발송 미리보기", () => request("preview", { version, revision }), saved, form.lastElementChild);
    const inputs = [...form.querySelectorAll("textarea")];
    function update() {
      for (const input of inputs) {
        input.previousElementSibling.querySelector("span").textContent = `${input.value.length} / ${input.maxLength}자`;
        input.setCustomValidity(!input.value.trim() ? "내용을 입력해 주세요." :
          input.value.length > input.maxLength ? `${input.maxLength}자 이내로 입력해 주세요.` : "");
      }
      save.disabled = saved;
      preview.disabled = !saved || inputs.some(input => !input.validity.valid);
      preview.classList.toggle("cia-button--primary", !preview.disabled);
      save.classList.toggle("cia-button--primary", !saved);
    }
    for (const input of inputs) input.value = draft[input.name];
    update();
    form.addEventListener("input", () => {
      saved = false;
      message.textContent = "저장 전 변경사항이 있어요.";
      update();
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!live() || busy || saved || !form.isConnected || !form.reportValidity()) return;
      request("save", { version, revision, summary: editionText(inputs[0].value), nextDirection: editionText(inputs[1].value) });
    });
    if (saved && !preview.disabled) preview.focus();
    else inputs[0].focus();
  }

  function showPreview(data) {
    const { preview, draft } = data;
    const { version, revision, memberName, lessonDate, confirmation } = preview;
    const heading = `${memberName} · ${lessonDate} 수업 · ${version}판`;
    const section = document.createElement("section");
    section.className = "cia-edition-preview";
    section.innerHTML = `<h2 tabindex="-1">발송 미리보기</h2><p>${escapeHtml(heading)}</p>
      <p class="cia-hint">${escapeHtml(preview.staffName)} 강사 · 첨부 자료 ${preview.mediaCount}개</p>
      <h3>오늘의 핵심</h3><p>${escapeHtml(preview.summary)}</p>
      <h3>다음 수업 방향</h3><p>${escapeHtml(preview.nextDirection)}</p>
      <h3>과제</h3><p>${escapeHtml(preview.homework || "없음")}</p>
      <p class="cia-error" role="status"></p><div class="cia-edition-actions"></div>`;
    body.append(section);
    const controls = section.lastElementChild;
    const notice = section.querySelector(".cia-error");
    const expires = isoMillis(preview.expiresAt);
    const allowed = () => preview.sendAllowed === true && expires > Date.now() && !pending.has(task.id);
    action("다시 편집", () => {
      clearTimeout(expiryTimer);
      section.remove();
      showEditor(draft, true);
    }, false, controls);
    const send = action("발송 확인", () => {
      if (!allowed()) return expire();
      const confirm = document.createElement("dialog");
      confirm.className = "cia-edition-confirm";
      confirm.setAttribute("aria-labelledby", "ciaConfirmTitle");
      confirm.setAttribute("aria-describedby", "ciaConfirmTarget");
      confirm.innerHTML = `<h1 id="ciaConfirmTitle">수정본을 발송할까요?</h1>
        <p id="ciaConfirmTarget">${escapeHtml(heading)}</p>
        <div class="cia-edition-actions"><button class="cia-button" type="button" autofocus>취소</button></div>`;
      section.append(confirm);
      confirm.addEventListener("close", () => confirm.remove(), { once: true });
      confirm.querySelector("button").addEventListener("click", () => confirm.close());
      action("수정본 발송", () => {
        if (!confirm.open) return;
        confirm.close();
        if (!allowed()) return expire();
        request("send", { version, revision, confirmation, confirm: true });
      }, true, confirm.lastElementChild);
      confirm.showModal();
    }, true, controls);
    function expire() {
      section.querySelector("dialog[open]")?.close();
      send.disabled = true;
      notice.textContent = preview.sendAllowed ? "미리보기 유효시간이 지났어요. 다시 미리보기해 주세요." : "현재 발송할 수 없어요.";
    }
    if (!allowed()) expire();
    else if (expires - Date.now() <= 2_147_483_647) expiryTimer = setTimeout(expire, expires - Date.now());
    section.querySelector("h2").focus();
  }

  function display(data, kind, fields) {
    const versions = editionHistory(data);
    const latest = versions?.at(-1);
    if (!latest) return false;
    const draft = data.draft && { ...data.draft, summary: editionText(data.draft.summary),
      nextDirection: editionText(data.draft.nextDirection) };
    if ((kind === "create" && draft?.version !== fields.baseVersion + 1) ||
        (kind === "save" && (draft?.version !== fields.version || draft.summary !== fields.summary ||
          draft.nextDirection !== fields.nextDirection)) ||
        (kind === "send" && (latest.version !== fields.version || latest.status === "draft"))) return false;
    if (kind === "preview") {
      const p = data.preview;
      if (!p || draft?.version !== fields.version || draft.revision !== fields.revision ||
          p.version !== fields.version || p.revision !== fields.revision || p.memberName !== task.memberName ||
          !p.memberName || !p.staffName || !p.lessonDate || p.lessonDate !== task.date ||
          !draft.summary || !draft.nextDirection || draft.summary.length > 900 || draft.nextDirection.length > 1200 ||
          editionText(p.summary) !== draft.summary || editionText(p.nextDirection) !== draft.nextDirection ||
          typeof p.homework !== "string" || !Number.isSafeInteger(p.mediaCount) || p.mediaCount < 0 ||
          typeof p.sendAllowed !== "boolean" || !Number.isFinite(isoMillis(p.expiresAt)) ||
          (p.sendAllowed && (typeof p.confirmation !== "string" || !p.confirmation.trim()))) return false;
    }
    const unresolved = pending.get(task.id);
    if (versions.some(item => item.version === unresolved && item.status === "delivered")) pending.delete(task.id);
    const waiting = pending.has(task.id);
    message.textContent = waiting && (latest.version < unresolved || latest.status === "draft") ?
      "발송 결과 확인이 필요해요. 다시 발송하지 마세요." :
      kind === "save" ? "수정본을 저장했어요." : `${latest.version}판 · ${EDITION_STATUS[latest.status]}`;
    body.innerHTML = `<ol class="cia-edition-history" aria-label="리포트 버전">${versions.map(item => `<li>
      <strong>${item.version}판 · ${item.version === 1 ? "원본" : "수정본"}</strong>
      <span>${EDITION_STATUS[item.status]}${item.status === "delivered" ? ` · ${deliveryTime(item.deliveredAt)}` : ""}</span>
      </li>`).join("")}</ol>`;
    if (!waiting && draft) {
      if (kind === "preview") showPreview({ draft, preview: { ...data.preview,
        summary: draft.summary, nextDirection: draft.nextDirection } });
      else showEditor(draft, kind !== "create");
    } else {
      const controls = document.createElement("div");
      controls.className = "cia-edition-actions";
      body.append(controls);
      action("상태 확인", () => request("read"), false, controls);
      if (!waiting && latest.status === "delivered" && data.canCreate)
        action(`${latest.version + 1}판 만들기`, () => request("create", { baseVersion: latest.version }), true, controls);
      message.focus();
    }
    return true;
  }

  async function request(kind, fields = {}) {
    if (busy || !live() || (kind !== "read" && pending.has(task.id))) return;
    busy = true;
    if (kind === "send") pending.set(task.id, fields.version);
    clearTimeout(expiryTimer);
    close.disabled = true;
    body.replaceChildren();
    body.setAttribute("aria-busy", "true");
    message.textContent = { read: "상태 확인 중", create: "수정본 생성 중", save: "저장 중", preview: "미리보기 준비 중", send: "발송 요청 중" }[kind];
    message.focus();
    try {
      const result = await runtime.httpsCallable(runtime.functionsClient, "managePrivateReportEdition")({
        action: kind, recordId: task.id, ...fields,
      });
      if (!live()) return;
      if (!display(result?.data, kind, fields)) throw new Error("Invalid edition state");
    } catch {
      if (!live()) return;
      message.textContent = pending.has(task.id) ? "발송 결과가 불확실해요. 다시 발송하지 말고 상태를 확인해 주세요." :
        "처리 결과를 확인하지 못했어요. 최신 상태를 확인해 주세요.";
      body.replaceChildren();
      action("상태 확인", () => request("read"));
      message.focus();
    } finally {
      busy = false;
      close.disabled = false;
      body.removeAttribute("aria-busy");
      if (!live() && panel.isConnected) dispose();
    }
  }
  panel.showModal();
  request("read");
}

function taskMarkup(task, session, index) {
  const delivered = task.status === "delivered" && deliveryTime(task.deliveredAt);
  const actions = [["recordUrl", task.recordSubmitted ? "기록 보기" : "기록 작성", "notebook-pen"], ["surveyUrl", "설문", "file-text"], ["reportUrl", "리포트 확인", "clipboard-check"]]
    .flatMap(([field, label, icon]) => {
      const href = safeUrl(task[field]);
      return href ? [`<a class="cia-button" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${uiIcon(icon, "cia-icon")}<span>${label}</span></a>`] : [];
    });
  if (canOpenEdition(task, session)) actions.push(`<button type="button" class="cia-button cia-edition-entry"
      data-edition-open="${index}" aria-haspopup="dialog">${uiIcon("notebook-pen", "cia-icon")}<span>수정본 만들기</span></button>`);
  return `<li class="cia-row">
    <div class="cia-row-detail"><strong>${escapeHtml(task.memberName || "회원")}</strong>
      <span>${escapeHtml(task.date || "날짜 확인 필요")} ${escapeHtml(task.startTime || "")}</span>
      ${delivered ? `<span class="cia-delivered-at">전달 · <time datetime="${escapeHtml(task.deliveredAt)}">${delivered}</time></span>` : ""}</div>
    <span class="cia-task-status">${escapeHtml(STATUS_LABELS[task.status] || "확인 필요")}</span>
    <div class="cia-task-actions">${actions.length ? actions.join("") : '<span class="cia-hint">연결된 기록 없음</span>'}</div>
  </li>`;
}

function renderWorkspace(content, workspace, session, view = {}) {
  if (!workspace || !/^\d{4}-\d{2}-\d{2}$/.test(workspace.date)
    || !Array.isArray(workspace.lessons) || !Array.isArray(workspace.privateTasks)
    || workspace.lessons.some((item) => !item || typeof item !== "object")
    || workspace.privateTasks.some((item) => !item || typeof item !== "object")) {
    throw new Error("Invalid instructor workspace");
  }
  const tasks = workspace.privateTasks.filter(task =>
    view.filter === "records" ? task.recordSubmitted === true : view.filter === "reports" ? Boolean(safeUrl(task.reportUrl)) || canOpenEdition(task, session) : true);
  const sortedTasks = [...tasks].sort((a, b) => `${b.date || ""} ${b.startTime || ""}`.localeCompare(`${a.date || ""} ${a.startTime || ""}`));
  content.innerHTML = `<header class="cia-page-heading">
    <p class="cia-eyebrow">${escapeHtml(workspace.staffName || session.staffName || "강사")} · ${escapeHtml(workspace.date)}</p>
    <h1>프라이빗 기록·리포트</h1>
  </header>
  <div class="cia-private-toolbar">
    <div class="cia-view-options" role="group" aria-label="내 프라이빗 보기">
      ${[["all", "전체"], ["records", "기록"], ["reports", "리포트"]].map(([key, label]) => `<button type="button" class="cia-button" data-private-filter="${key}" aria-pressed="${(view.filter || "all") === key}">${label}</button>`).join("")}
    </div>
    <div class="cia-private-period"><input type="month" aria-label="조회 월" value="${escapeHtml(view.month || workspace.date.slice(0, 7))}" data-private-month>
      <button type="button" class="cia-button" aria-label="새로고침" title="새로고침" data-private-refresh>${uiIcon("refresh-cw", "cia-icon")}</button></div>
  </div>
  <section class="cia-section" aria-labelledby="ciaTasksTitle">
    <div class="cia-section-heading"><h2 id="ciaTasksTitle">내 기록</h2><span>${tasks.length}건</span></div>
    ${tasks.length ? `<ul class="cia-list">${sortedTasks.map((task, index) => taskMarkup(task, session, index)).join("")}</ul>` : '<p class="cia-empty">연결된 프라이빗 기록이 없습니다.</p>'}
  </section>`;
  return sortedTasks;
}

/** true handles/blocks the route; false leaves manager UI or the sequence store to the caller. */
export async function renderInstructorCore(runtime, session, view = {}) {
  if (session?.role === "manager") return false;
  if (!session || session.role !== "instructor" || session.mustChangePassword !== false
    || activeSession?.session !== session || activeSession.runtime !== runtime
    || activeSession.uid !== runtime.authClient.currentUser?.uid) {
    isolateOperatorContent();
    if (!cancelFirstLogin) renderAccessNotice(runtime, {}, true);
    return true;
  }
  await loadStyles();
  if (activeSession?.session !== session || activeSession.uid !== runtime.authClient.currentUser?.uid) return true;
  const route = currentRoute();
  const ticket = ++generation;
  if (route === "home") {
    window.location.replace(ROUTES[0][1]);
    return true;
  }
  if (route === "blocked") {
    renderAccessNotice(runtime, session);
    return true;
  }
  if (route === "cleaning") {
    resetSequence();
    resetClimate();
    const content = renderShell(runtime, session, route);
    root.classList.remove("core-instructor-access--sequence");
    const { mountCleaningChecklist } = await import("./cleaning-checklist.js");
    if (generation !== ticket || activeSession?.session !== session || !content.isConnected
      || activeSession.uid !== runtime.authClient.currentUser?.uid) return true;
    mountCleaningChecklist(content, runtime, session);
    await view.onReady?.();
    return true;
  }
  if (route === "climate") {
    resetSequence();
    resetClimate();
    const dashboard = document.querySelector("[data-climate-dashboard]");
    const content = renderShell(runtime, session, route);
    root.classList.remove("core-instructor-access--sequence");
    if (!dashboard) {
      renderAccessNotice(runtime, session);
      return true;
    }
    climateDashboard = { node: dashboard, parent: dashboard.parentNode, next: dashboard.nextSibling,
      hadMain: dashboard.classList.contains("main") };
    // Move the original main, not the operator shell, into a non-main instructor container.
    dashboard.classList.remove("main");
    // The full entry page already supplies the same center links inside the moved dashboard.
    if (dashboard.querySelector(":scope > nav[data-core-center-nav]")) {
      root.querySelector(".cia-main > nav[data-core-center-nav]")?.remove();
    }
    content.append(dashboard);
    const { mountClimate } = await import("./climate.js");
    if (generation !== ticket || activeSession?.session !== session || !content.isConnected
      || activeSession.uid !== runtime.authClient.currentUser?.uid) return true;
    disposeClimate = mountClimate(dashboard, () => runtime);
    return true;
  }
  if (route === "sequence") {
    const frame = document.querySelector("[data-sequence-studio]");
    if (!frame) {
      renderAccessNotice(runtime, session);
      return true;
    }
    if (!sequenceFrame) {
      sequenceFrame = frame;
      sequenceParent = frame.parentNode;
      sequenceNext = frame.nextSibling;
    }
    // Move, never clone: the existing createSequenceStore still owns this iframe.
    frame.remove();
    const content = renderShell(runtime, session, route);
    content.append(frame);
    root.classList.add("core-instructor-access--sequence");
    return false;
  }
  resetSequence();
  const content = renderShell(runtime, session, route);
  root.classList.remove("core-instructor-access--sequence");
  const status = root.querySelector("[data-core-instructor-status]");
  status.textContent = "프라이빗 기록을 불러오는 중";
  content.setAttribute("aria-busy", "true");
  await view.onReady?.();
  if (generation !== ticket || activeSession?.session !== session || !content.isConnected
    || activeSession.uid !== runtime.authClient.currentUser?.uid) return true;
  const month = view.month || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit" });
  try {
    const response = await runtime.httpsCallable(runtime.functionsClient, "getCoreInstructorWorkspace")(month ? { month } : {});
    const current = () => generation === ticket && activeSession?.session === session && activeSession.runtime === runtime &&
      session.role === "instructor" && session.mustChangePassword === false && Boolean(activeSession.uid) &&
      activeSession.uid === runtime.authClient.currentUser?.uid && content.isConnected;
    if (!current()) return true;
    const paint = (filter = view.filter || "all") => {
      if (!current()) return;
      closeEdition?.();
      const tasks = renderWorkspace(content, response?.data, session, { month, filter });
      content.querySelectorAll("[data-edition-open]").forEach(button => {
        const task = tasks[Number(button.dataset.editionOpen)];
        button.addEventListener("click", () => {
          if (current() && button.isConnected && !closeEdition && canOpenEdition(task, session)) {
            openReportEdition(content, task, runtime, current);
          }
        });
      });
      content.querySelectorAll("[data-private-filter]").forEach(button => button.addEventListener("click", () => paint(button.dataset.privateFilter)));
      content.querySelector("[data-private-month]")?.addEventListener("change", event => {
        if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(event.target.value)) renderInstructorCore(runtime, session, { month: event.target.value, filter });
      });
      content.querySelector("[data-private-refresh]")?.addEventListener("click", () => renderInstructorCore(runtime, session, { month, filter }));
      // Refresh once after a chart opened in a separate tab, never on unrelated window focus.
      content.querySelectorAll(".cia-task-actions a").forEach(link => link.addEventListener("click", () => {
        cancelChartReturn?.();
        const onReturn = () => {
          if (document.visibilityState === "hidden") return;
          cancelChartReturn();
          if (generation === ticket && activeSession?.session === session && content.isConnected &&
              activeSession.uid === runtime.authClient.currentUser?.uid && link.isConnected) {
            void renderInstructorCore(runtime, session, { month, filter });
          }
        };
        cancelChartReturn = () => {
          window.removeEventListener("focus", onReturn);
          document.removeEventListener("visibilitychange", onReturn);
          cancelChartReturn = null;
        };
        window.addEventListener("focus", onReturn);
        document.addEventListener("visibilitychange", onReturn);
      }));
    };
    paint();
    status.textContent = "";
  } catch {
    if (generation !== ticket || !content.isConnected) return true;
    content.replaceChildren();
    status.textContent = "프라이빗 기록을 불러오지 못했습니다.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "cia-button";
    retry.innerHTML = `${uiIcon("refresh-cw", "cia-icon")}<span>다시 시도</span>`;
    retry.addEventListener("click", () => renderInstructorCore(runtime, session, { ...view, month }));
    content.append(retry);
  } finally {
    content.removeAttribute("aria-busy");
  }
  return true;
}

