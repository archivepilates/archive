import { createHash } from "node:crypto";
import { fixedTemplates } from "./fixed-booking-templates.mjs";

const token = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export const receiptKey = (actionKey) =>
  createHash("sha256")
    .update("ata:v1:" + actionKey)
    .digest("hex");
const values = (rows) => (rows && typeof rows === "object" ? Object.values(rows) : []);

// This is an extra no-replay fence, never a substitute for a business claim or approval.
// All recipients have already been selected and checked by the caller. No PII is persisted.
export async function beginManualReceipts({ db, actionKeys }, body, clock) {
  const messages = body?.messages;
  if (
    db?.projectId !== "archive-pilates" ||
    !Array.isArray(messages) ||
    !messages.length ||
    messages.length > 100 ||
    body.strict !== true ||
    body.allowDuplicates !== false ||
    body.showMessageList !== true ||
    !Array.isArray(actionKeys) ||
    actionKeys.length !== messages.length ||
    new Set(actionKeys).size !== messages.length ||
    !actionKeys.every(token) ||
    new Set(messages.map((m) => m.to)).size !== messages.length
  )
    throw Error("manual_receipt_scope_invalid");
  const plans = messages.map(({ to, type, kakaoOptions }, i) => {
    const { templateId, pfId, disableSms } = kakaoOptions ?? {};
    const key = actionKeys[i];
    if (
      type !== "ATA" ||
      typeof to !== "string" ||
      !/^01[0-9]{8,9}$/.test(to) ||
      !token(templateId) ||
      !token(pfId) ||
      disableSms !== true ||
      (templateId === fixedTemplates.deduction.templateId &&
        (pfId !== fixedTemplates.deduction.channelId || !/^fixed_[a-f0-9]{64}$/.test(key)))
    )
      throw Error("manual_receipt_identity_invalid");
    const manualKey = receiptKey(key);
    return { to, key, ref: db.doc("alimtalkManualReceiptKeys/" + manualKey), manualKey, templateId, pfId };
  });
  await db.runTransaction(async (tx) => {
    for (const { key, ref, manualKey } of plans) {
      if (
        (await tx.get(ref)).exists ||
        (await tx.get(db.doc("alimtalkCandidates/" + key))).exists ||
        (await tx.get(db.doc("alimtalkSends/" + key))).exists ||
        !(await tx.get(db.collection("alimtalkProviderReceipts").where("manualKey", "==", manualKey).limit(1))).empty
      )
        throw Error("manual_receipt_prior_or_unknown");
    }
    for (const { ref, templateId, pfId } of plans)
      tx.create(ref, { version: 1, templateId, pfId, state: "claimed_no_retry", claimedAt: new Date(clock()) });
  });
  return async (response) => {
    const rows = values(response?.messageList);
    const group = response?.groupInfo?.groupId;
    const failed = values(response?.failedMessageList);
    const result = { accepted: 0, failed: 0, review: 0 };
    for (const plan of plans) {
      const matches = rows.filter((row) => row?.to === plan.to);
      const [row] = matches;
      const { ref, manualKey, templateId, pfId } = plan;
      const messageId = row?.messageId;
      const groupId = row?.groupId || group;
      // Never pair a batch by position, rely on a group alone, or convert HTTP 200 to delivery.
      if (!matches.length && failed.filter((item) => item?.to === plan.to).length === 1) {
        try {
          await db.runTransaction(async (tx) => {
            const claim = (await tx.get(ref)).data();
            if (claim?.state !== "claimed_no_retry" || claim.templateId !== templateId || claim.pfId !== pfId)
              throw Error("manual_claim_conflict");
            tx.update(ref, { state: "rejected_no_retry", rejectedAt: new Date(clock()) });
          });
          result.failed++;
        } catch {
          result.review++;
        }
        continue;
      }
      if (
        matches.length !== 1 ||
        !token(messageId) ||
        !token(groupId) ||
        (group && group !== groupId) ||
        rows.filter((item) => item?.messageId === messageId).length !== 1 ||
        failed.some((item) => !item?.to || item.to === plan.to || item.messageId === messageId) ||
        (row.type && row.type !== "ATA") ||
        (row.kakaoOptions?.templateId && row.kakaoOptions.templateId !== templateId) ||
        (row.kakaoOptions?.pfId && row.kakaoOptions.pfId !== pfId) ||
        row.status === "FAILED"
      ) {
        result.review++;
        continue;
      }
      const receipt = db.doc("alimtalkProviderReceipts/" + messageId);
      try {
        await db.runTransaction(async (tx) => {
          const claim = (await tx.get(ref)).data();
          const prior = (await tx.get(receipt)).data();
          if (
            claim?.version !== 1 ||
            claim.templateId !== templateId ||
            claim.pfId !== pfId ||
            !["claimed_no_retry", "accepted"].includes(claim.state)
          )
            throw Error("manual_claim_conflict");
          if (
            claim.state === "accepted" &&
            claim.messageId === messageId &&
            claim.groupId === groupId &&
            prior?.manualKey === manualKey &&
            prior.groupId === groupId &&
            prior.templateId === templateId &&
            prior.pfId === pfId &&
            prior.messageId === messageId &&
            prior.route === "manual"
          )
            return;
          if (prior || claim.state !== "claimed_no_retry") throw Error("manual_receipt_conflict");
          tx.create(receipt, {
            version: 1,
            route: "manual",
            manualKey,
            messageId,
            groupId,
            templateId,
            pfId,
            outcome: "accepted",
            acceptedAt: new Date(clock()),
          });
          tx.update(ref, { state: "accepted", messageId, groupId });
        });
        result.accepted++;
      } catch {
        // A failed acknowledgement is not a failed POST. Preserve the claim and other successes.
        result.review++;
      }
    }
    if (rows.length > plans.length || rows.some((row) => !plans.some((plan) => plan.to === row?.to))) result.review++;
    return result;
  };
}
