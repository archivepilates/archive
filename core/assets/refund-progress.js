// Display only. A calculation hash does not identify a member, ticket or request date.
function validEstimate(calculation) {
  return /^[a-f0-9]{32}$/.test(calculation?.calculationHash || "") &&
    Number.isSafeInteger(calculation.refundAmount) && calculation.refundAmount >= 0;
}

export function refundNoticePreview(input, response) {
  const calculation = response?.calculation;
  const date = input.requestedAt?.slice(0, 10);
  if (response?.ok !== true || !input.memberId || !input.ticketKey ||
      response.member?.memberId !== input.memberId || response.ticket?.ticketKey !== input.ticketKey ||
      !validEstimate(calculation) || typeof calculation.message !== "string" || !calculation.message.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(input.requestedAt).getTime() !== Date.parse(date + "T00:00:00+09:00") ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return null;
  return {
    requestedOn: date,
    amount: calculation.refundAmount,
    body: calculation.message,
    button: "환불 내역 확인·서명",
  };
}

export function refundProgress(item, timestampMs) {
  const calculation = item.calculation;
  const matched = validEstimate(calculation) && calculation.calculationHash === item.calculationHash;
  const sms = item.smsNotice;
  const review = "원본 확인 필요";
  const hasId = value => typeof value === "string" && value.trim().length > 0;
  let notice = "기록 없음";
  if (sms) {
    notice = review;
    if (matched && sms.calculationHash === item.calculationHash) {
      if (sms.status === "sent" && sms.provider === "solapi" && hasId(sms.providerMessageId) &&
          timestampMs(sms.sentAt) > 0) notice = "SOLAPI 접수";
      else if (!sms.providerMessageId && !sms.sentAt && !sms.sendClickedAt) {
        if (["queued", "pending"].includes(sms.status)) notice = "발송 대기";
        if (["sending", "processing"].includes(sms.status)) notice = "처리 중";
        if (sms.status === "failed") notice = "실패 · 확인 필요";
      }
    }
  }

  // The case may contain a newer SMS calculation. Never attribute a document to
  // the displayed estimate or infer the member signature from dispatch evidence.
  let request = review;
  if (item.status === "agreement_sent" && hasId(item.eformsignDocumentId) && timestampMs(item.agreementSentAt) > 0) {
    request = "요청 발송 기록";
  } else if (!item.eformsignDocumentId && !item.agreementSentAt) {
    if (item.status === "calculated") request = "기록 없음";
    if (item.status === "agreement_queued") request = "요청 대기";
    if (item.status === "sending") request = "처리 중";
    if (item.status === "failed") request = "실패 · 확인 필요";
  }
  const receipt = item.agreementCompletion;
  const verified = matched && item.status === "agreement_sent" &&
    receipt?.source === "eformsign_recipient_readback_v1" &&
    hasId(item.caseId) && receipt.caseId === item.caseId && (!item.id || item.id === item.caseId) &&
    hasId(item.eformsignDocumentId) && receipt.documentId === item.eformsignDocumentId &&
    hasId(item.eformsignTemplateId) && receipt.templateId === item.eformsignTemplateId &&
    receipt.calculationHash === item.calculationHash && timestampMs(item.agreementSentAt) > 0 &&
    timestampMs(receipt.signedAt) >= timestampMs(item.agreementSentAt) &&
    timestampMs(receipt.completedAt) >= timestampMs(receipt.signedAt) &&
    timestampMs(receipt.verifiedAt) >= timestampMs(receipt.completedAt) &&
    timestampMs(receipt.verifiedAt) <= Date.now();
  return [
    ["계산 확인", matched ? "예상액 산정" : review],
    ["안내 문자", notice],
    ["서명 요청", request],
    ["서명 완료", verified ? "이폼싸인 서명 확인" : "이폼싸인 확인 필요"],
    ["실제 환불 완료", "결제 내역 확인 필요"],
  ];
}
