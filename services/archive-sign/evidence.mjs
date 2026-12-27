import { paintInstructor } from "./instructor-layout.mjs";
import subsetFont from "subset-font";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "node:fs";
import { sign, verify } from "node:crypto";
import { hash, check } from "./pilot.mjs";
const font = readFileSync(
  new URL(
    "../../firebase/kangsain-functions/functions/src/assets/NotoSansKR.ttf",
    import.meta.url,
  ),
);
export function lines({
  template: t,
  name,
  phone,
  product,
  date,
  amount,
  order,
  issuer,
  refund,
}) {
  if (issuer)
    return [
      t.title + " · " + t.version,
      "문서 " + order,
      name + " / " + phone,
      ...Object.entries(issuer).map(([k, v]) => k + "   " + v),
      ...(refund
        ? [
            "결제 " +
              refund.payment +
              "원 / 위약금 " +
              refund.penalty +
              "원 / 공제 " +
              refund.used +
              "원 / 예상 환불 " +
              refund.expected +
              "원",
          ]
        : []),
      t.terms,
      t.privacy,
      t.consent,
    ];
  return [
    t.title + " · " + t.version,
    "주문 " + order + "   /   수강일 " + date,
    product + "   /   " + amount.toLocaleString("ko-KR") + "원",
    name + "   /   " + phone,
    t.terms,
    t.privacy,
    t.consent,
  ];
}
export async function seal(record, key, pages = []) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  for (const bytes of pages) {
    const image = await pdf.embedPng(bytes);
    const page = pdf.addPage([595, 842]);
    page.drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  }
  const alphabet =
    JSON.stringify(record) +
    lines(record.source).join("") +
    "공식 홈페이지 가입 완료ARCHIVE PILATES전용 링크 열람 및 전자서명 동의 (별도 본인인증 없음) 본인 서명 작성일 한국시간 ID SHA-256 0123456789abcdefTZ.:-/";
  const embedded = await subsetFont(font, alphabet, {
    targetFormat: "truetype",
  });
  const f = await pdf.embedFont(embedded, { subset: false });
  const { source, answers, ink, at, id } = record;
  if (source.template.kind === "instructor" && source.template.layout) {
    check(
      pages.length === 3 &&
        pages.every((p, i) => hash(p) === source.attachments[i]),
      "가입서 원본 3쪽 확인 필요",
    );
    paintInstructor(pdf, f, record);
  } else {
    let page, y;
    function next() {
      page = pdf.addPage([595, 842]);
      y = 786;
    }
    next();
    function draw(s, size = 11) {
      if (y < 55) next();
      page.drawText(s, {
        x: 42,
        y,
        size,
        font: f,
        color: rgb(0.16, 0.13, 0.11),
      });
      y -= size + 9;
    }
    function paragraph(s) {
      let line = "";
      for (const c of s) {
        if (f.widthOfTextAtSize(line + c, 11) > 500) {
          draw(line);
          line = "";
        }
        line += c;
      }
      draw(line);
      y -= 6;
    }
    draw("ARCHIVE PILATES", 14);
    for (const l of lines(source)) paragraph(l);
    for (const [k, v] of Object.entries(source.template.fields))
      paragraph(v + "   " + (answers[k] || "-"));
    if (y < 260) next();
    draw(
      "전용 링크 열람 및 전자서명 동의 (별도 본인인증 없음) · " +
        new Date(at).toISOString(),
    );
    draw(
      "작성일   " +
        new Date(at + 32400000).toISOString().slice(0, 10) +
        "   한국시간",
    );
    for (const [index, pad] of [ink, ...record.otherInk].entries()) {
      if (y < 245) next();
      const label = source.template.signatures[index];
      draw((source.template.fields[label] || label) + "   " + source.name);
      for (const stroke of pad)
        for (let i = 1; i < stroke.length; i++) {
          const point = ([x, b]) => ({ x: 50 + x * 0.55, y: y - b * 0.55 });
          page.drawLine({
            start: point(stroke[i - 1]),
            end: point(stroke[i]),
            thickness: 1.25,
          });
        }
      y -= 108;
    }
    draw("ID   " + id, 9);
    draw("SHA-256   " + record.sourceHash, 9);
  }
  const bytes = Buffer.from(await pdf.save());
  check(bytes.length < 7500000);
  const manifest = JSON.stringify({ ...record, pdfHash: hash(bytes) });
  return {
    manifest,
    signature: sign(null, Buffer.from(manifest), key).toString("base64"),
    pdf: bytes.toString("base64"),
  };
}
export function validate(bundle, key, id) {
  const m = JSON.parse(bundle.manifest);
  check(
    m.id === id &&
      verify(
        null,
        Buffer.from(bundle.manifest),
        key,
        Buffer.from(bundle.signature, "base64"),
      ) &&
      m.pdfHash === hash(Buffer.from(bundle.pdf, "base64")) &&
      m.sourceHash === hash(JSON.stringify(m.source)) &&
      m.inkHash ===
        hash(JSON.stringify(m.otherInk ? [m.ink, ...m.otherInk] : m.ink)),
    "증빙 검증 실패",
  );
  return m;
}
