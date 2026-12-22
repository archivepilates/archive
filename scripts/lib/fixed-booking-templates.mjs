import { isDeepStrictEqual } from "node:util";

const channelId = "KA01PF260511123220162lk0NUjstpVl";
export const fixedTemplates = Object.freeze({
  deduction: Object.freeze({
    templateId: "KA01TP261217092127961wUqQ5AwoRJg", channelId,
    name: "고정예약 차감 안내", imageId: "ST01FZ2612180741475778q7MG4hRlQi",
    content: `안녕하세요, 아카이브필라테스 명지점이에요.

앱에서 직접 취소하신 수업
#{수업일시}

차감 내역: #{차감내역}
차감 후: #{차감후정보}

다른 예약과 고정예약 일정은
그대로 유지돼요.

궁금한 점은 데스크에 문의해 주세요.`,
  }),
  unbooked: Object.freeze({
    templateId: "KA01TP261217094029438rtIZhvNJXqG", channelId,
    name: "고정예약 미등록 안내 v3", imageId: "ST01FZ261218074150802d2DkkMMUg9H",
    content: `안녕하세요,
아카이브필라테스 명지점이에요.

#{대상월} 고정예약 중
아래 수업은 예약되지 않았어요.

미등록 수업
#{미등록수업}

미등록 사유
#{미등록사유}

예약 완료: #{예약완료횟수}회

이미 예약된 수업은
그대로 이용하실 수 있어요.

궁금한 점은
데스크에 문의해 주세요.`,
  }),
});

const entries = Object.entries(fixedTemplates);
function snapshot(spec) {
  const { templateId, ...fields } = spec;
  return { ...fields, templateCode: templateId, label: spec.name, status: "APPROVED", source: "solapi",
    lastError: null, messageType: "BA", emphasizeType: "IMAGE", buttons: [], buttonUrls: [] };
}

export async function auditFixedTemplates(request) {
  const verified = [];
  for (const [kind, spec] of entries) {
    const remote = await request("/kakao/v2/templates/" + spec.templateId, "GET");
    if (!remote || Object.entries(spec).some(([k, v]) => remote[k] !== v) ||
        remote.status !== "APPROVED" || remote.messageType !== "BA" || remote.emphasizeType !== "IMAGE" ||
        !isDeepStrictEqual(remote.buttons, []) || !isDeepStrictEqual(remote.quickReplies, []) ||
        ["extra", "ad", "title", "subtitle"].some(k => remote[k] != null && remote[k] !== ""))
      throw Error("fixed_template_mismatch_" + kind);
    verified.push(kind);
  }
  return verified;
}

function refs(db) {
  return entries.map(([, spec]) => db.doc("alimtalkTemplateStates/" + spec.templateId));
}

export function fixedConnection(rows) {
  if (rows.length !== entries.length) throw Error("fixed_template_pair_required");
  const activation = rows[0]?.fixedBookingConnectedAt?.toMillis?.();
  for (const [i, [, spec]] of entries.entries()) {
    const row = rows[i];
    if (!Number.isSafeInteger(activation) || activation <= 0 ||
        row?.fixedBookingConnectedAt?.toMillis?.() !== activation ||
        Object.entries(snapshot(spec)).some(([key, value]) => !isDeepStrictEqual(row[key], value)))
      throw Error("fixed_template_state_unverified");
  }
  return activation;
}

export async function readFixedConnection(db) {
  return fixedConnection((await db.getAll(...refs(db))).map(doc => doc.data()));
}

// Only the two approved template records. No jobs, recipients, activation flag or queue writes.
export async function connectFixedTemplates({ db, request, serverTimestamp }) {
  await auditFixedTemplates(request);
  const pair = refs(db);
  const result = await db.runTransaction(async tx => {
    const current = await tx.getAll(...pair);
    if (current.some(doc => doc.exists)) {
      fixedConnection(current.map(doc => doc.data()));
      return "already_connected";
    }
    const stamp = serverTimestamp();
    for (const [i, [, spec]] of entries.entries()) {
      tx.create(pair[i], { ...snapshot(spec), syncedAt: stamp, updatedAt: stamp, fixedBookingConnectedAt: stamp });
    }
    return "connected";
  });
  return { result, connectedAt: new Date(await readFixedConnection(db)).toISOString() };
}
