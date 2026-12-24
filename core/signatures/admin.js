import { $, add, api, download, run } from "./common.js";
const preview = ["127.0.0.1", "localhost"].includes(location.hostname) && !window.KANGSAIN_FIREBASE_CONFIG;
let auth,
  rows = [],
  filter = "전체";
const call = (op, data = {}) => api({ op, ...data }, auth?.currentUser);
const labels = {
  sent: "서명 대기",
  verified: "문서 열람",
  done: "서명 완료",
  sending: "전송 중",
  ready: "발급 완료",
  failed: "발송 전 실패",
  unknown: "결과 확인 필요",
  expired: "만료",
  withdrawn: "서명 거절",
  cancelled: "취소",
};
const delivery = {
  none: "미발송",
  pending: "접수 중",
  accepted: "발송 접수",
  failed: "미접수",
  unknown: "접수 불명",
};
const date = (t) =>
  new Date(t).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
function render() {
  const root = $("rows");
  root.replaceChildren();
  for (const d of rows) {
    if (
      (filter === "진행 중" &&
        !["sent", "verified", "ready", "sending"].includes(d.status)) ||
      (filter === "완료" && d.status !== "done") ||
      ![d.title, d.order, d.id, d.recipient].some((v) =>
        v.includes($("query").value.trim()),
      )
    )
      continue;
    const row = add(root, "button", "", () => detail(d.id));
    row.className = "row";
    add(row, "span", d.title + " · " + d.order + " · " + d.recipient);
    add(row, "span", delivery[d.delivery]);
    add(row, "strong", labels[d.status]);
  }
  if (!root.children.length) add(root, "p", "해당하는 문서가 없습니다.");
}
async function refresh() {
  rows = await call("list");
  render();
}
async function detail(id) {
  const d = await call("detail", { id }),
    root = $("detail");
  root.replaceChildren();
  add(root, "h2", d.title + " · " + d.order + " · " + labels[d.status]);
  add(root, "p", d.version + " / " + d.id);
  if (d.until) add(root, "p", "링크 만료 " + date(d.until));
  const actions = add(root, "div", "");
  actions.className = "actions";
  if (preview) for (const [op, label] of [
    [
      "send",
      d.status === "failed"
        ? "미접수 건 다시 시도"
        : d.generation
          ? "새 링크 발송"
          : "최초 발송",
    ],
    ["cancel", "문서 취소"],
  ]) {
    if (
      !(
        op === "send"
          ? ["ready", "failed"]
          : ["ready", "sent", "verified", "failed"]
      ).includes(d.status)
    )
      continue;
    add(actions, "button", label, async () => {
      if (!confirm(d.order + " · " + label + "하시겠습니까?")) return;
      await call(op, { id, generation: d.generation });
      await refresh();
      await detail(id);
    }).className = op === "send" ? "primary" : "";
  }
  if (
    preview && ["sent", "verified", "expired"].includes(d.status) &&
    d.title === "강사회원 가입서"
  )
    add(actions, "button", "기존 링크 폐기", async () => {
      if (
        !confirm(
          "열려 있는 서명 화면도 무효화됩니다. 기존 링크를 폐기하고 재발급 대기로 전환할까요? 자동 발송되지 않습니다.",
        )
      )
        return;
      await call("rotate", { id, generation: d.generation, confirm: true });
      await refresh();
      await detail(id);
    });
  if (d.status === "done")
    for (const [label, ext] of [
      ["PDF 다운로드", ".pdf"],
      ["증빙 다운로드", ".json"],
    ])
      add(actions, "button", label, async () =>
        download(id + ext, await call("download", { id })),
      );
  add(root, "p", "원문 SHA-256 " + d.hash);
  for (const e of d.log)
    add(root, "p", date(e.time) + " · " + e.action + " · " + e.actor);
  root.focus();
}
$("issue").onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    const key = new FormData(e.target).get("key").trim(),
      root = $("review");
    root.replaceChildren();
    const p = await call("preflight", { key });
    add(
      root,
      "p",
      [
        p.title,
        p.order,
        p.recipient,
        p.date,
        p.amount && p.amount + "원",
        p.version,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    if (preview) add(root, "button", "문서 생성", async () => {
      const d = await call("create", { key });
      root.replaceChildren();
      await refresh();
      await detail(d.id);
    });
  });
};
$("filters").onclick = (e) => {
  if (e.target.tagName !== "BUTTON") return;
  if (e.target.textContent === "새로고침")
    return run(async () => {
      $("detail").replaceChildren();
      await refresh();
    });
  filter = e.target.textContent;
  for (const b of $("filters").children)
    b.setAttribute("aria-pressed", b === e.target);
  $("detail").replaceChildren();
  render();
};
$("query").oninput = render;
run(async () => {
  if (!window.ARCHIVE_SIGN_ENABLED)
    throw Error("전자서명이 비활성화되어 있습니다.");
  if (window.KANGSAIN_FIREBASE_CONFIG) {
    const base = "https://www.gstatic.com/firebasejs/10.14.1/firebase-";
    const { initializeApp } = await import(base + "app.js"),
      { getAuth, onAuthStateChanged } = await import(base + "auth.js");
    auth = getAuth(initializeApp(window.KANGSAIN_FIREBASE_CONFIG));
    await auth.authStateReady();
    if (!auth.currentUser) throw Error("CORE에서 로그인해 주세요.");
    const uid = auth.currentUser.uid;
    onAuthStateChanged(auth, (u) => {
      if (u?.uid !== uid) location.replace("../");
    });
  } else {
    if (!preview) throw Error("CORE 설정을 확인하세요.");
    const help = add($("issue").parentElement, "details", "");
    add(help, "summary", "개발 전용 · 합성 원장 ID와 수신함");
    add(
      help,
      "p",
      "sample1, sample2 · 강사회원 / case-refund · 환불 / case-attendance · 수강확인 / case-membership · 회원 / case-remote · 비대면 / case-fixed · 고정예약 / case-kids · 키즈 / case-freelance · 프리랜서 / case-director · 부원장 / case-employment, case-employment2026 · 근로",
    );
    const a = add(help, "a", "합성 수신함 열기");
    a.href = "/inbox";
    a.target = "_blank";
    $("issue").before(help);
  }
  await refresh();
  $("issue").hidden = false;
  if (!preview) $("mode").hidden = false;
});
