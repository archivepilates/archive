import { $, add } from "../common.js";

export function mountInstructor(r, addPad) {
  const {
    layout: { width, height, boxes, optional, limits },
  } = r;
  if (r.pages.length !== 3) throw Error("원본을 확인할 수 없습니다.");
  const root = $("document"),
    fields = $("fields");
  root.classList.add("inline");
  const tools = add($("terms"), "div", "");
  tools.className = "form-tools";
  add(tools, "span", "수강일 " + r.lessonDate);
  const zoom = add(tools, "button", "원본 확대");
  zoom.onclick = () => {
    const large = fields.classList.toggle("large");
    zoom.textContent = large ? "화면에 맞춤" : "원본 확대";
    zoom.setAttribute("aria-pressed", large);
  };
  add(
    $("terms"),
    "p",
    "주황색 칸을 눌러 작성하세요. 강사 경력과 주소는 선택 사항입니다.",
  ).className = "form-hint";
  const sheets = r.pages.map((page, i) => {
    const roll = add(fields, "div", "");
    roll.className = "roll";
    const sheet = add(roll, "div", "");
    sheet.className = "original";
    const image = add(sheet, "img", "");
    image.src = "data:image/png;base64," + page;
    image.alt = [
      "회원 정보 및 가입 상품",
      "이용 약관 및 필수 촬영 동의",
      "개인정보 동의 및 서명",
    ][i];
    return sheet;
  });
  function place(k, tag, txt = "", rect = boxes[k]) {
    const [n, x, y, w, h] = rect;
    const el = add(sheets[n], tag, txt);
    el.className = "slot";
    Object.assign(el.style, {
      left: (x / width) * 100 + "%",
      top: (y / height) * 100 + "%",
      width: (w / width) * 100 + "%",
      height: (h / height) * 100 + "%",
    });
    return el;
  }
  for (const [k, v] of Object.entries(r.fixed)) place(k, "span", v);
  const printed = place("printed", "span", "이름 연동");
  for (const key of [
    "signer",
    "birth",
    "affiliation",
    "experience",
    "address",
  ]) {
    const el = place(key, "input");
    el.name = key;
    el.type = key === "birth" ? "date" : "text";
    el.autocomplete = "off";
    el.required = !optional.includes(key);
    el.placeholder = el.required
      ? key === "signer"
        ? "이름 입력"
        : "소속 센터 입력"
      : "선택 입력";
    el.setAttribute(
      "aria-label",
      key === "signer" ? "이름 및 서명자 성명" : r.fields[key],
    );
    if (limits[key]) el.maxLength = limits[key];
    if (key === "signer")
      el.oninput = () => {
        printed.textContent = el.value || "이름 연동";
      };
  }
  for (const key of r.checks) {
    const [n, x, y] = boxes[key];
    const group = place(
      key,
      "div",
      "",
      key === "web" ? boxes[key] : [n, x, y - 3, 392, 32],
    );
    group.classList.add("choices");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", r.fields[key]);
    for (const yes of [true, false]) {
      const label = add(group, "label", "");
      const el = add(label, "input", "");
      el.name = key;
      el.type = "radio";
      el.value = yes ? "동의" : "미동의";
      el.required = true;
      const name =
        key === "web"
          ? yes
            ? "홈페이지 가입 완료"
            : "미가입"
          : yes
            ? "동의함"
            : "동의하지 않음";
      el.setAttribute("aria-label", r.fields[key] + " · " + name);
      add(label, "span", name);
      el.onchange = () => {
        $("notice").textContent = yes
          ? ""
          : key === "web"
            ? "홈페이지 가입 완료 후 작성할 수 있습니다."
            : "필수 동의가 없으면 서명할 수 없습니다.";
      };
    }
  }
  const trigger = place("signature", "button", "서명하기");
  trigger.setAttribute("aria-label", "서명하기");
  const modal = add(root, "dialog", "");
  modal.className = "ink-dialog";
  modal.setAttribute("aria-label", "서명 작성");
  modal.append($("pads"));
  const ink = addPad("서명");
  const canvas = modal.querySelector("canvas");
  const clear = modal.querySelector("button");
  const close = add(modal, "button", "닫기");
  const apply = add(modal, "button", "서명 적용");
  apply.className = "primary";
  const tip = add(modal, "p", "손가락이나 마우스로 서명하세요.");
  const applied = [];
  trigger.onclick = () => {
    clear.click();
    for (const st of applied) {
      ink.push(st);
      const ctx = canvas.getContext("2d");
      ctx.beginPath();
      ctx.moveTo(...st[0]);
      for (const p of st.slice(1)) ctx.lineTo(...p);
      ctx.stroke();
    }
    modal.showModal();
  };
  close.onclick = () => modal.close();
  apply.onclick = () => {
    if (
      !ink.some((st) =>
        st.some(([x, y]) => Math.hypot(x - st[0][0], y - st[0][1]) > 12),
      )
    ) {
      tip.textContent = "서명을 다시 그려 주세요.";
      return;
    }
    applied.splice(0, applied.length, ...structuredClone(ink));
    trigger.replaceChildren();
    const img = add(trigger, "img", "");
    img.alt = "입력한 서명 · 눌러서 수정";
    img.src = canvas.toDataURL();
    modal.close();
  };
  // The original personal-information consent is the single source for this choice.
  $("privacy").parentElement.hidden = true;
  const answer = () => {
    const a = {};
    for (const el of fields.querySelectorAll("input")) {
      if (el.type === "radio" && !el.checked) continue;
      if (el.required || el.value.trim()) a[el.name] = el.value.trim();
    }
    $("privacy").checked = a.personal === "동의";
    return a;
  };
  return { applied, answer };
}
