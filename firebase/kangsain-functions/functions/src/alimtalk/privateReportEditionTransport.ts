import { PRIVATE_LESSON_REPORT_NONWELCOME_CONTRACT as contract } from "./templates";
import { targetEligibilityIssue } from "./targetValidationChecks";
import { assertMemberDispatchRequestAllowed } from "./memberDispatchRequests";
import { alimtalkTemplateReadiness } from "./templateStatus";
import { normalizePhone } from "./dedupe";
import { solapiAuthHeader } from "./processAlimtalkQueue";
import { db } from "../config/firebase";
import { assertMemberDispatchAllowed } from "../memberSignup/memberDispatchWindow";
import { lookupPrivateReportReceipt } from "../privateLessonChart/privateReportDelivery";
import type { AlimtalkCandidateDoc } from "../types/models";
import { todayKst } from "../utils/date";
import { AppError } from "../utils/errors";

export async function checkEditionTemplate(edition: AlimtalkCandidateDoc) {
  const { approved, state } = await alimtalkTemplateReadiness(edition.templateCode);
  const button = state?.buttons?.[0], expected = contract.buttons[0];
  if (!approved || !state || state.source !== "solapi" || state.templateCode !== contract.templateId ||
      state.channelId !== contract.channelId || state.messageType !== contract.messageType ||
      state.emphasizeType !== contract.emphasizeType || state.imageId !== contract.imageId ||
      state.content !== contract.content || state.buttons?.length !== 1 || !button ||
      button.type !== expected.buttonType || button.name !== expected.buttonName ||
      button.mobileUrl !== expected.linkMo || button.desktopUrl !== expected.linkPc ||
      await targetEligibilityIssue(edition, todayKst(), { readOnly: true }))
    throw new AppError("PERMISSION_DENIED", "수신 조건 또는 승인된 리포트 양식을 확인해 주세요.");
  await assertMemberDispatchRequestAllowed({ db }, edition);
}

export async function postClaimedEdition(to: string, variables: Record<string, string>) {
  const options = {
    method: "POST", headers: { Authorization: solapiAuthHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [{ type: "ATA", to: normalizePhone(to), kakaoOptions: {
        pfId: contract.channelId, templateId: contract.templateId, disableSms: true, variables,
      } }],
      strict: true, allowDuplicates: false, showMessageList: true,
    }), signal: AbortSignal.timeout(20_000),
  };
  assertMemberDispatchAllowed();
  const response = await fetch("https://api.solapi.com/messages/v4/send-many/detail", options);
  const body = await response.json();
  const id = body?.messageList?.[0]?.messageId;
  if (!response.ok || body?.failedMessageList?.length || !Array.isArray(body?.messageList) ||
      body.messageList.length !== 1 || typeof id !== "string" || !id.trim()) return null;
  return id;
}

export function editionReceipt(id: string, phone: string) {
  return lookupPrivateReportReceipt(id, phone, contract.templateId, solapiAuthHeader);
}
