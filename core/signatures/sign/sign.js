import { mountInstructor } from "./inline.js";
let inline;
import { $, add, run, api, download } from "../common.js";
let [, id, link] =
  /^#v1\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(location.hash) || [];
history.replaceState(null, "", location.pathname);
let session,
  sourceHash,
  pads = [];
$("request").onclick = () =>
  run(async () => {
    if (top !== self || !link) throw Error("전용 링크를 다시 확인해 주세요.");
    const r = await api({ op: "open", id, link });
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
