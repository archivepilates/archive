import { createHash } from "node:crypto";

export function zeroSeatKey(name, phone, date, paymentDate, paymentType) {
  return createHash("sha256").update(JSON.stringify([String(name || "").trim(),
    String(phone || "").replace(/\D/g, "").replace(/^8210(\d{8})$/, "010$1"),
    date, paymentDate, paymentType])).digest("hex");
}

// Match the member importer's KST date parsing for duplicate detection only.
function seatDay(value) {
  const match = String(value ?? "").replace(/\./g, "-").replace(/\s+/g, "")
    .match(/^(20\d{2})-(\d{1,2})-(\d{1,2})/);
  return match ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}` : "";
}

// Imported profiles can turn an empty amount into zero and coalesce duplicate
// rows. Preserve proof of an explicit, unique zero in the local run report only.
export function zeroSeatProofs(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (String(row.수강권명 ?? "").trim() !== "강사레슨 (2T)") continue;
    const phone = String(row.전화번호 || "").replace(/\D/g, "").replace(/^8210(\d{8})$/, "010$1");
    const key = phone + "|" + seatDay(row.수강권시작일);
    if (groups.has(key)) {
      groups.set(key, null);
      continue;
    }
    const paymentDay = String(row.결제일시 || "").slice(0, 10);
    const verified = row.등급 === "스텝" && row.이름 && /^010\d{8}$/.test(phone) &&
      row.수강권종류 === "그룹" && /^2(?:\.0+)?$/.test(row.전체횟수) &&
      /^2027-\d{2}-\d{2}$/.test(row.수강권시작일) && row.수강권시작일 === row.수강권종료일 &&
      /^(사용예정|사용전|사용중)$/.test(row.수강권상태) &&
      /^0(?:\.0+)?$/.test(row.결제금액) && row.결제방법 === "" &&
      /^(신규결제|재결제)$/.test(row.결제구분) && /^20\d\d-\d\d-\d\d$/.test(paymentDay);
    groups.set(key, verified ? zeroSeatKey(row.이름, phone, row.수강권시작일, paymentDay, row.결제구분) : null);
  }
  return [...groups.values()].filter(Boolean);
}
