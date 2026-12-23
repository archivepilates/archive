import { createHash } from "node:crypto";
import { receiptKey } from "./manual-alimtalk-receipt.mjs";

const check = (condition, reason) => { if (!condition) throw Error("receipt_" + reason); };
const token = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const hash = values => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

function verifiedFields(row) {
  const {messageId, groupId, type, status, statusCode, kakaoOptions, dateCreated, dateProcessed, dateReported} = row;
  const {templateId, pfId} = kakaoOptions ?? {};
  check([messageId, groupId, templateId, pfId].every(token) && type === "ATA" &&
    status === "COMPLETE" && String(statusCode) === "4000" && !row.replacement &&
    Array.isArray(row.replacements) && !row.replacements.length && row.resendCount === 0 &&
    [dateCreated, dateProcessed, dateReported].every(iso) && dateProcessed >= dateCreated && dateReported >= dateCreated,
    "not_delivered");
  return {messageId, groupId, templateId, pfId, createdAt: dateCreated, sentAt: dateProcessed,
    reportedAt: dateReported, status, statusCode: "4000", outcome: "delivered"};
}

// Receipt-only operator entry point. No POST, sender, candidate mutation, or retry of the business action.
// The caller supplies the just-verified native action and the exact approved day. Never infer a
// recipient from a template or from one missing ledger ID alone.
export async function reconcileManualAlimtalk({db, get, day, expectedCount, messageId, actionKey,
  verifyAction, approvedDigest, now = Date.now}) {
  check(db.projectId === "archive-pilates" && token(messageId) && token(actionKey) &&
    Number.isInteger(expectedCount) && expectedCount >= 1 && expectedCount <= 15 &&
    /^\d{4}-\d{2}-\d{2}$/.test(day), "scope");
  const start = new Date(day + "T00:00:00+09:00");
  const end = new Date(+start + 86400000);
  const params = new URLSearchParams({startDate:start.toISOString(), endDate:end.toISOString(),
    type:"ATA", dateType:"CREATED", limit:"500"});
  const result = await get("/messages/v4/list?" + params, "GET");
  const rows = Object.entries(result.messageList ?? {});
  check(!result.nextKey && rows.length === expectedCount, "snapshot_changed");
  const facts = rows.map(([id, row]) => {
    const proof = verifiedFields(row);
    check(id === proof.messageId && Date.parse(proof.createdAt) >= +start &&
      Date.parse(proof.createdAt) < +end, "scope_changed");
    return proof;
  }).sort((a,b) => a.messageId.localeCompare(b.messageId));
  const manual = facts.find(row => row.messageId === messageId);
  check(manual && result.messageList[messageId].kakaoOptions.disableSms === true &&
    facts.filter(row => row.groupId === manual.groupId).length === 1 &&
    facts.filter(row => row.templateId === manual.templateId).length === 1, "manual_scope_changed");
  check(await verifyAction(result.messageList[messageId]) === true, "unverified_action");
  const manualKey = receiptKey(actionKey);
  const reviewDigest = hash([day, manualKey, facts]);
  check(approvedDigest === undefined || approvedDigest === reviewDigest, "approval_changed");
  const keys = [...new Set(facts.flatMap(row => [row.messageId, row.groupId]))];
  const fields = ["solapiMessageId","providerMessageId","solapiGroupId","providerGroupId"];
  const receipts = db.collection("alimtalkProviderReceipts");
  const reference = db.doc("alimtalkProviderReceipts/" + messageId);
  const proof = {version:1, route:"manual_readback", manualKey, reviewDigest, ...manual};
  return db.runTransaction(async tx => {
    const documents = new Map();
    for (const field of fields) {
      const sends = await tx.get(db.collection("alimtalkSends").where(field, "in", keys)
        .select(...fields, "status", "templateCode"));
      for (const doc of sends.docs) documents.set(doc.id, doc.data());
    }
    check(documents.size === expectedCount - 1, "raw_count_changed");
    const owners = new Set();
    for (const fact of facts) {
      const matches = [...documents].filter(([,row]) => fields.some(field =>
        row[field] === fact.messageId || row[field] === fact.groupId));
      if (fact === manual) {
        check(!matches.length, "already_in_send_ledger");
        continue;
      }
      const [owner, row] = matches[0] || [];
      check(matches.length === 1 && !owners.has(owner) && row.status === "done" &&
        row.templateCode === fact.templateId && row.solapiMessageId === fact.messageId &&
        (!row.providerMessageId || row.providerMessageId === fact.messageId) &&
        [row.solapiGroupId, row.providerGroupId].every(id => !id || id === fact.groupId), "other_receipt_changed");
      owners.add(owner);
    }
    for (const path of ["alimtalkSends/" + actionKey, "alimtalkCandidates/" + actionKey, "alimtalkSends/" + messageId])
      check(!(await tx.get(db.doc(path))).exists, "other_work");
    const existing = (await tx.get(reference)).data();
    const claim = (await tx.get(db.doc("alimtalkManualReceiptKeys/" + manualKey))).data();
    if (claim) {
      const claimed = claim.claimedAt?.toMillis?.() ?? claim.claimedAt?.getTime?.();
      check(claim.version === 1 && claim.state === "claimed_no_retry" && !claim.messageId &&
        claim.templateId === manual.templateId && claim.pfId === manual.pfId &&
        Math.abs(claimed - Date.parse(manual.createdAt)) <= 60_000, "claim_conflict");
    }
    for (const [field,value] of [["manualKey",manualKey],["groupId",manual.groupId],["messageId",messageId]]) {
      const linked = await tx.get(receipts.where(field,"==",value).limit(2));
      check(linked.docs.every(doc => doc.id === messageId), "receipt_conflict");
    }
    if (existing) {
      check(Object.entries(proof).every(([key,value]) => existing[key] === value) &&
        (existing.reconciledAt?.toMillis?.() ?? existing.reconciledAt?.getTime?.()) >= Date.parse(manual.reportedAt),
        "existing_changed");
    }
    const insert = !existing && approvedDigest !== undefined;
    if (insert) {
      const reconciledAt = new Date(now());
      check(+reconciledAt >= Date.parse(manual.reportedAt), "time_conflict");
      tx.create(reference, {...proof, reconciledAt});
    }
    return {reviewDigest, vendor: facts.length, raw: documents.size, existing: !!existing,
      inserted: Number(insert), matched: owners.size + Number(!!existing || insert)};
  });
}
