// Top-left coordinates in the measured 777 x 1100 reference frame of v31.
// Included in the frozen source. Browser and PDF consume the same rectangles.
export const layout = {
  width: 777,
  height: 1100,
  boxes: {
    signer: [0, 75, 205, 240, 30],
    birth: [0, 400, 205, 241, 30],
    phone: [0, 75, 298, 240, 30],
    affiliation: [0, 400, 298, 241, 30],
    experience: [0, 75, 390, 240, 30],
    address: [0, 400, 390, 295, 30],
    web: [0, 71, 517, 626, 32],
    product: [0, 75, 703, 298, 30],
    amount: [0, 400, 703, 242, 30],
    media: [1, 69, 687, 154, 24],
    personal: [2, 69, 307, 154, 24],
    written: [2, 110, 373, 117, 24],
    printed: [2, 312, 373, 118, 24],
    signature: [2, 527, 365, 118, 32],
  },
  optional: ["experience", "address"],
  limits: { signer: 14, affiliation: 32, experience: 32, address: 64 },
};
export const kstDay = (ms) =>
  new Date(ms + 32400000).toISOString().slice(0, 10);
export function fixedFields(s, at, mask = true) {
  return {
    phone: mask
      ? "010-****-" + s.phone.slice(-4)
      : s.phone.replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3"),
    product: s.product,
    amount: s.amount.toLocaleString("ko-KR") + "원",
    written: kstDay(at),
  };
}
export function paintInstructor(pdf, font, record) {
  const { source: s, answers: a, at, ink } = record;
  const { width, height, boxes } = s.template.layout;
  const sx = 595 / width,
    sy = 842 / height;
  const values = {
    ...a,
    ...fixedFields(s, at, false),
    printed: a.signer,
    web: "공식 홈페이지 가입 완료",
  };
  const page = (n) => pdf.getPage(n);
  function line(n, x, y, u, v, thickness = 1) {
    page(n).drawLine({
      start: { x: x * sx, y: 842 - y * sy },
      end: { x: u * sx, y: 842 - v * sy },
      thickness,
    });
  }
  for (const [key, [n, x, y, w, h]] of Object.entries(boxes)) {
    if (key === "signature") {
      const pt = ([u, v]) => [
        x + 2 + (u * (w - 4)) / 480,
        y + 1 + (v * (h - 2)) / 160,
      ];
      for (const stroke of ink)
        for (let i = 1; i < stroke.length; i++)
          line(n, ...pt(stroke[i - 1]), ...pt(stroke[i]), 1.15);
      continue;
    }
    if (key === "media" || key === "personal") {
      const cy = y + h / 2;
      line(n, x + 1, cy, x + 5, cy + 4, 1.35);
      line(n, x + 5, cy + 4, x + 12, cy - 6, 1.35);
      continue;
    }
    const text = values[key];
    if (!text) continue;
    const available = (w - 6) * sx;
    let size = Math.min(11.5, available / font.widthOfTextAtSize(text, 1));
    let rows = [text];
    if (size < 7.5) {
      const mid = Math.ceil(text.length / 2);
      rows = [text.slice(0, mid), text.slice(mid)];
      size = Math.min(
        9,
        ...rows.map((r) => available / font.widthOfTextAtSize(r, 1)),
      );
    }
    if (size < 6)
      throw Error("입력 내용이 원본 칸보다 깁니다. 내용을 줄여 주세요.");
    rows.forEach((r, i) =>
      page(n).drawText(r, {
        x: (x + 3) * sx,
        y:
          842 -
          (y + h / 2) * sy -
          size * 0.33 +
          ((rows.length - 1) / 2 - i) * (size + 1),
        size,
        font,
      }),
    );
  }
}
