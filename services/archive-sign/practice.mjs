// Only the blank master and synthetic display fields. No DB, signer or transport.
import { check, hash, template } from "./pilot.mjs";
export function practice(body, load, env, now = Date.now()) {
  const expires = Number(env.ARCHIVE_PRACTICE_UNTIL);
  check(
    body.op === "practice" &&
      Object.keys(body).length === 2 &&
      typeof body.key === "string" &&
      /^[a-f0-9]{40}$/.test(body.key) &&
      hash(body.key) === env.ARCHIVE_PRACTICE_HASH &&
      Number.isSafeInteger(expires) &&
      now < expires &&
      expires - now <= 86400000,
  );
  const version = "31-inline-2";
  return {
    practice: true,
    version,
    title: "[테스트] 강사회원 가입서",
    lessonDate: "가상 예약",
    layout: template.layout,
    checks: template.checks,
    fields: template.fields,
    fixed: {
      phone: "010-****-0000",
      written: "체험용",
      product: "강사레슨 체험",
      amount: "0원",
    },
    pages: load("instructor", version).map((b) => b.toString("base64")),
  };
}
