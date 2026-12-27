import { readFileSync } from "node:fs";
import { hash, check } from "./pilot.mjs";
export const catalog = JSON.parse(
  readFileSync(new URL("catalog.json", import.meta.url)),
);
const names = {
  kids: ["생년월일", "보호자 성명", "주소", "보호자 서명"],
  employment: [
    "근로자 정보 1",
    "근로자 정보 2",
    "근로자 정보 3",
    "근로자 서명",
  ],
  refund: [
    "이름",
    "생년월일",
    "주소",
    "환불 사유",
    "은행명",
    "계좌번호",
    "환불 신청 회원 서명",
  ],
};
export function contract(form) {
  const fields = {},
    checks = [],
    dates = [],
    signatures = [];
  form.recipient.forEach(([key, type], i) => {
    const label = names[form.kind]?.[i] || key;
    const id =
      label === "계좌번호"
        ? "account"
        : label === "은행명"
          ? "bank"
          : label.includes("생년월일")
            ? "birth"
            : "input" + i;
    fields[id] = label;
    if (type === "SignPad") {
      checks.push(id);
      signatures.push(id);
    }
    if (type === "DateTimePicker" || id === "birth") dates.push(id);
  });
  if (form.kind === "refund") fields.holder = "예금주";
  return {
    kind: form.kind,
    title: form.title,
    version: "draft-" + form.version,
    fields,
    checks,
    dates,
    signatures,
    roles: ["issuer", "recipient"],
    terms:
      "열람과 입력 절차를 확인하는 개발용 문서입니다. 실제 계약이나 지급 효력이 없습니다.",
    privacy:
      "테스트 정보만 입력하세요. 실제 연락처, 주민등록번호, 계좌번호 입력 금지.",
    consent: "문서를 읽고 각 항목에 본인 의사로 서명합니다.",
  };
}
export function answersValid(t, a, s, now) {
  if (
    !a ||
    typeof a !== "object" ||
    Array.isArray(a) ||
    Object.keys(a).some((k) => !Object.hasOwn(t.fields, k))
  )
    return false;
  for (const k of Object.keys(t.fields)) {
    if (t.layout?.optional.includes(k) && (!Object.hasOwn(a, k) || a[k] === ""))
      continue;
    const v = a[k];
    if (t.layout?.limits[k] && v?.length > t.layout.limits[k]) return false;
    if (
      typeof v !== "string" ||
      !v.trim() ||
      !/^[가-힣a-zA-Z0-9 .(),/-]{1,100}$/.test(v)
    )
      return false;
    if (t.checks.includes(k) && v !== "동의") return false;
    if (t.dates.includes(k)) {
      const ms = Date.parse(v);
      if (
        !/^\d{4}-\d\d-\d\d$/.test(v) ||
        !Number.isFinite(ms) ||
        !new Date(ms).toISOString().startsWith(v)
      )
        return false;
      if (k === "birth" && (ms >= now || ms < now - 3162240000000))
        return false;
    }
    if (k === "account" && !/^\d{6,20}$/.test(v.replaceAll("-", "")))
      return false;
    if (["bank", "holder"].includes(k) && !/[가-힣a-zA-Z]/.test(v))
      return false;
    if (t.fields[k] === "주민번호" && v !== "TEST") return false;
  }
  return t.kind !== "instructor" || a.signer === s.name;
}
export function contractPaths(key) {
  return {
    registration: "archiveContractCases/" + key,
    job: "archiveContractClaims/" + key,
    proof: "archiveContractReview/" + key,
  };
}
// The live provider is deliberately not connected until each source ledger and
// signatory authority can be checked independently of the requesting operator.
export function sourceFingerprint(value) {
  return hash(
    JSON.stringify(value, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
          )
        : v,
    ),
  );
}
export function reviewedContracts(approved) {
  return async (tx, key, user, owned = false) => {
    check(typeof key === "string" && /^case-[a-z0-9]+$/.test(key));
    const p = contractPaths(key);
    const [r, j, v] = await Promise.all(Object.values(p).map(tx.get));
    check(
      r &&
        j &&
        v &&
        r.key === key &&
        r.studio === user.studio &&
        !r.hold &&
        !r.cancelled &&
        v.reviewId &&
        v.checkedBy &&
        v.verified === true &&
        v.fingerprint === sourceFingerprint(r.source),
    );
    const s = r.source,
      form = catalog.find((f) => f.kind === s.kind);
    check(
      form &&
        form.kind !== "instructor" &&
        s.key === key &&
        s.studio === r.studio &&
        s.order &&
        s.recipientId &&
        /^010\d{8}$/.test(s.phone),
    );
    check(
      approved.has(hash(JSON.stringify(contract(form)))) &&
        s.version === form.version,
    );
    check(
      form.issuer.every(
        ([name, type]) =>
          s.issuer[name] &&
          (type !== "SignPad" ||
            (s.authority?.fields.includes(name) &&
              s.authority.signer &&
              s.authority.document === s.order &&
              s.authority.valid === true)),
      ),
    );
    if (s.kind === "refund")
      check(
        s.refund &&
          [
            s.refund.payment,
            s.refund.penalty,
            s.refund.used,
            s.refund.expected,
          ].every((x) => Number.isSafeInteger(x) && x >= 0) &&
          s.refund.payment - s.refund.penalty - s.refund.used ===
            s.refund.expected &&
          s.refund.expected >= 0 &&
          s.refund.ticketVerified === true,
      );
    check(
      !j.providerReceipt && !j.externalEffectStarted && !j.externalDocument,
    );
    const id = hash(s.studio + "|" + s.kind + "|" + s.order);
    check(
      owned
        ? j.status === "archive_reserved" &&
            j.archiveSign === id &&
            r.archiveSign?.id === id
        : j.status === "unclaimed" &&
            !r.archiveSign &&
            !(await tx.get("archiveSignDocs/" + id)),
    );
    return { ...s, id };
  };
}
