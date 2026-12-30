import { mountInstructor } from "./inline.js";
let inline;
import { $, add, run, api, download } from "../common.js";
let [, id, link] =
  /^#v1\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(location.hash) || [];
let compact = /^#v1\.([a-f0-9]{24}\.[A-Za-z0-9_-]{22})$/.exec(location.hash)?.[1];
let practiceKey = /^#v1\.OWNER-([a-f0-9]{40})$/.exec(location.hash)?.[1];
const practice = Boolean(practiceKey);
history.replaceState(null, "", location.pathname);
let session,
  sourceHash,
  pads = [];
if (practice) {
  document.querySelector("h1").textContent = "[테스트] 강사회원 가입서";
  const intro = $("identity").querySelectorAll("p");
  intro[0].textContent = "가상 예약입니다. 연습 내용은 서버에 전송하거나 저장하지 않습니다.";
  intro[1].textContent = "실제 개인정보와 서명을 사용하지 마세요. 예시 정보로 작성해 보세요.";
  $("request").textContent = "새 가입서 체험하기";
}
$("request").onclick = () =>
  run(async () => {
    if (practice) {
      if (top !== self || !practiceKey) throw Error("체험 링크를 확인해 주세요.");
      const r = await api({ op: "practice", key: practiceKey });
      if (!r.practice || r.version !== "31-inline-2") throw Error("체험용 양식을 확인해 주세요.");
      practiceKey = null;
      $("identity").remove();
      $("document").hidden = false;
      inline = mountInstructor(r, addPad);
      add($("terms"), "p", "체험용 · 실제 개인정보와 서명은 사용하지 마세요. 작성 내용은 전송되지 않습니다.");
      for (const [k, v] of Object.entries({signer:"연습회원",birth:"2000-01-01",affiliation:"예시센터"})) {
        const el = document.querySelector('input[name="' + k + '"]');
        el.value = v;
        el.dispatchEvent(new Event("input"));
      }
      $("consent").parentElement.hidden = true;
      $("withdraw").remove();
      $("sign").textContent = "체험 완료";
      return;
    }
    if (top !== self || (!link && !compact)) throw Error("전용 링크를 다시 확인해 주세요.");
    const r = await api(compact ? {op:"open",compact} : { op: "open", id, link });
    if (compact) id = r.id;
    compact = null;
    link = null;
    if (r.alreadySigned === true) {
      $("identity").replaceChildren();
      add($("identity"),"p","이미 서명 완료된 가입서입니다.");
      return;
    }
    session = r.session;

    sourceHash = r.sourceHash;
    $("identity").remove();
    $("document").hidden = false;
    document.querySelector("h1").textContent = r.title;
    if (r.layout) {
      inline = mountInstructor(r, addPad);
      pads = [inline.applied];
      return;
    }
    pads = r.signatures.map(addPad);
    for (const [n, page] of r.pages.entries()) {
      const image = add($("terms"), "img", "");
      image.alt = "원문 " + (n + 1) + "쪽";
      image.width = 793;
      image.src = "data:image/png;base64," + page;
    }
    for (const line of r.lines) add($("terms"), "p", line);
    for (const [key, label] of Object.entries(r.fields)) {
      const input = add(add($("fields"), "label", label), "input", "");
      input.name = key;
      input.maxLength = 100;
      input.required = true;
      if (r.dates.includes(key)) input.type = "date";
      if (r.checks.includes(key)) input.type = "checkbox";
      if (key === "account") input.inputMode = "numeric";
      if (label === "주민번호") {
        input.value = "TEST";
        input.readOnly = true;
      }
    }
  });
function addPad(label) {
  let stroke;
  const ink = [];
  add($("pads"), "h2", label);
  const canvas = add($("pads"), "canvas", ""),
    ctx = canvas.getContext("2d");
  canvas.width = 480;
  canvas.height = 160;
  canvas.setAttribute("aria-label", label);
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return [
      Math.max(
        0,
        Math.min(480, Math.round(((e.clientX - r.left) * 480) / r.width)),
      ),
      Math.max(
        0,
        Math.min(160, Math.round(((e.clientY - r.top) * 160) / r.height)),
      ),
    ];
  }
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    stroke = [point(e)];
    ctx.beginPath();
    ctx.lineWidth = 2;
    ctx.moveTo(...stroke[0]);
  };
  canvas.onpointermove = (e) => {
    if (stroke && e.isPrimary) {
      const p = point(e);
      stroke.push(p);
      ctx.lineTo(...p);
      ctx.stroke();
    }
  };
  canvas.onlostpointercapture = () => {
    if (stroke?.length > 1) ink.push(stroke);
    stroke = null;
  };
  add($("pads"), "button", "다시 쓰기").onclick = () => {
    ink.length = 0;
    ctx.clearRect(0, 0, 480, 160);
  };
  return ink;
}
for (const op of ["sign", "withdraw"])
  $(op).onclick = () =>
    run(async () => {
      if (practice) {
        if (op !== "sign" || !inline) return;
        const a = inline.answer();
        if (!a.signer || !a.birth || !a.affiliation || ["web","media","personal"].some(k => a[k] !== "동의") || !inline.applied.length)
          throw Error("예시 정보, 동의 항목, 연습 서명을 확인해 주세요.");
        $("document").remove();
        $("notice").textContent = "체험 완료 · 제출이나 저장 없이 종료했습니다. 실제 예약 및 회원정보는 변경되지 않았습니다.";
        return;
      }
      const answers = inline
        ? inline.answer()
        : Object.fromEntries(
            [...$("fields").querySelectorAll("input")].map((i) => [
              i.name,
              i.type === "checkbox"
                ? i.checked
                  ? "동의"
                  : ""
                : i.value.trim(),
            ]),
          );
      if (
        op === "sign" &&
        ((inline &&
          ["web", "media", "personal"].some((k) => answers[k] !== "동의")) ||
          Object.values(answers).some((v) => !v) ||
          !$("privacy").checked ||
          !$("consent").checked ||
          pads.some((x) => !x.length))
      )
        throw Error("필수 입력과 동의 항목, 서명을 확인하세요.");
      if (
        !confirm(
          op === "sign"
            ? "서명 후에는 변경할 수 없습니다. 제출할까요?"
            : "문서 서명을 거절할까요?",
        )
      )
        return;
      const r = await api({
        op,
        id,
        session,
        sourceHash,
        answers,
        ink: pads[0],
        otherInk: pads.slice(1),
        consent: $("consent").checked,
        privacy: $("privacy").checked,
      });
      $("document").remove();
      $("notice").textContent =
        r.status === "done"
          ? "서명 완료 · 서명 세션이 만료되기 전에 문서를 저장하세요."
          : "서명을 거절했습니다.";
      if (r.status === "done")
        add(document.querySelector("main"), "button", "PDF 저장", async () =>
          download("signup.pdf", await api({ op: "copy", id, session })),
        );
    });
