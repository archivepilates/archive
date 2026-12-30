import { confirmationContract } from "./confirmation.mjs";
import { check, hash } from "./pilot.mjs";
import { TEAM_EVENT } from "../../scripts/build-team-261121-calendar.mjs";
import { assertMemberDispatchAllowed } from "../../scripts/lib/member-dispatch-window.mjs";
export const action = "archive_sign_combined_owner_sample_261230_inline2";
export const templateId = "KA01TP261224083550357lGLOcldpjNu";
const channel = "KA01PF260511123407631PSoAflYAVXs";
const fixed = Object.freeze({
  "#{이름}": "[테스트] 김기효",
  "#{수업일}": TEAM_EVENT.dateText,
  "#{수업시간}": TEAM_EVENT.timeText,
  "#{수업구성}":
    "가상 예약 테스트 · 실제 예약 없음 (새 가입서 체험용, 제출·저장 안 됨)",
  "#{관리번호}": "team-261121",
});
export function checkOwner(t, { native, detail, list }) {
  // CLI pins the owner ID and name against the canonical test registry before this comparison.
  check(/^010\d{8}$/.test(t.phone));
  const m = native?.member;
  check(
    native?.status === "verified" &&
      native.matchCount === 1 &&
      m?.memberId === t.memberId &&
      m.name === t.name &&
      m.phone === t.phone,
  );
  check(
    list?.can_view_members === true &&
      list.can_view_phone === true &&
      Object.keys(list).length === 3 &&
      Array.isArray(list.members),
  );
  check(
    list.members.every((row) =>
      /^01\d{8,9}$/.test(String(row.mobile).replace(/-/g, "")),
    ),
  );
  const matches = list.members.filter(
    (row) => String(row.mobile).replace(/-/g, "") === t.phone,
  );
  check(
    matches.length === 1 &&
      String(detail?.studio_id) === "5330" &&
      detail.deleted_at === null,
  );
  for (const row of [matches[0], detail])
    check(
      String(row.id) === t.memberId &&
        row.name === t.name &&
        String(row.mobile).replace(/-/g, "") === t.phone &&
        !row.deleted_at &&
        row.inactiveMember !== true &&
        (row.studio_id == null || String(row.studio_id) === "5330"),
    );
}
export function plan(remote, key) {
  check(typeof key === "string" && /^[a-f0-9]{40}$/.test(key));
  const variables = { ...fixed, "#{서명키}": "OWNER-" + key };
  confirmationContract(remote, channel);
  const fill = (text) =>
    text.replace(/#\{[^}]+\}/g, (k) => {
      check(variables[k]);
      return variables[k];
    });
  const links = remote.buttons.map((b) => {
    check(b.linkPc === b.linkMo);
    return fill(b.linkMo);
  });
  check(
    links.every((url) => url.length <= 100) &&
      links[0] === TEAM_EVENT.url &&
      links[1] === "https://archivepilates.notion.site/visitin" &&
      links[2] ===
        "https://core.archivepilates.com/signatures/sign/#v1.OWNER-" + key,
  );
  const text = fill(remote.content);
  check(
    text.startsWith("[테스트]") &&
      text.includes("실제 예약 없음") &&
      text.includes("새 가입서 체험용"),
  );
  return { links, text, variables };
}
export function matchesHistory(data) {
  return (
    [
      data.candidateId,
      data.sendId,
      data.sourceActionKey,
      data.customFields?.archiveActionKey,
    ].includes(action) ||
    [
      data.templateId,
      data.templateCode,
      data.providerTemplateCode,
      data.kakaoOptions?.templateId,
    ].includes(templateId)
  );
}
export function records(response) {
  check(
    !response?.nextKey &&
      response?.messageList &&
      typeof response.messageList === "object",
  );
  const rows = Object.values(response.messageList);
  check(rows.length < 500);
  return rows
    .filter(matchesHistory)
    .filter(
      (row) =>
        !(
          row.messageId === "M4V202612272001563SYHXB3EP0PGJFW" &&
          row.customFields?.archiveActionKey ===
            "archive_sign_combined_owner_sample_261226_v1" &&
          String(row.statusCode) === "4000" &&
          row.kakaoOptions?.templateId === templateId
        ),
    );
}
export async function oneShot({
  recipient: t,
  key,
  remote,
  verifyLinks,
  identity,
  prior,
  history,
  claim,
  record,
  post,
  now = Date.now,
  apply = false,
}) {
  const { links, text, variables } = plan(remote, key);
  await verifyLinks(links);
  const start = now();
  checkOwner(t, await identity());
  check(!(await prior()));
  check(!records(await history()).length);
  const fresh = () => {
    const at = now();
    check(at >= start && at - start < 90000);
    assertMemberDispatchAllowed(new Date(at));
  };
  if (!apply)
    return {
      mode: "review",
      prior: false,
      approved: true,
      recipientVerified: true,
      linksVerified: true,
    };
  const payload = {
    messages: [
      {
        to: t.phone,
        type: "ATA",
        kakaoOptions: {
          pfId: channel,
          templateId,
          disableSms: true,
          variables,
        },
        customFields: { archiveActionKey: action, purpose: "owner_sample" },
      },
    ],
    strict: true,
    allowDuplicates: false,
    showMessageList: true,
  };
  fresh();
  await claim(
    {
      action,
      templateId,
      recipientHash: hash(t.phone),
      textHash: hash(text),
      isTest: true,
      attempts: 1,
      status: "claimed",
    },
    fresh,
  );
  // No API exists to release the claim. A timeout or process interruption requires readback only.
  let messageId;
  try {
    fresh();
    const response = await post(payload);
    const msg = response?.messageList?.[0];
    check(
      !response.failedMessageList?.length &&
        response.messageList?.length === 1 &&
        /^M[a-zA-Z0-9]+$/.test(msg?.messageId || "") &&
        (!msg.to || msg.to === t.phone) &&
        (!msg.kakaoOptions?.templateId ||
          msg.kakaoOptions.templateId === templateId),
    );
    messageId = msg.messageId;
  } catch {
    await record({ status: "review_required" });
    throw Error("no replay");
  }
  await record({ status: "accepted", messageId });
  return { mode: "accepted", messageId };
}
