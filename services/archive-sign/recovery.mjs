import { check, paths } from "./pilot.mjs";
// A server-only reconciliation. No delivery call or automatic retry is reachable here.
export async function reconcile(db, id, reviewer, now = Date.now()) {
  check(/^[a-f0-9]{64}$/.test(id) && reviewer.manager && reviewer.uid);
  return db.run(async (tx) => {
    const path = "archiveSignDocs/" + id,
      proofPath = "archiveSignReceipts/" + id;
    const d = await tx.get(path),
      proof = await tx.get(proofPath);
    check(
      d?.studio === reviewer.studio &&
        ["sending", "unknown"].includes(d.status) &&
        d.id === id,
    );
    const p = paths(d.key),
      r = await tx.get(p.registration),
      j = await tx.get(p.job);
    check(
      j?.archiveSign === id &&
        j.status === "archive_reserved" &&
        r?.archiveSign?.id === id &&
        !r.cancellation &&
        !r.externalOrderReviewRequired,
    );
    check(
      proof?.id === id &&
        proof.sourceHash === d.sourceHash &&
        proof.attempt === d.attempt &&
        proof.checkedBy &&
        proof.checkedBy !== reviewer.uid &&
        proof.checkedAt <= now &&
        now - proof.checkedAt < 300000,
    );
    if (proof.result === "accepted") {
      check(
        proof.messageId &&
          proof.recipientVerified === true &&
          proof.templateVerified === true,
      );
      d.delivery = "accepted";
      d.status = "sent";
    } else {
      check(
        proof.result === "never_submitted" &&
          proof.pretransportOnly === true &&
          !proof.messageId,
      );
      d.delivery = "failed";
      d.status = "failed";
      d.link = null;
    }
    d.log.push({
      time: now,
      actor: reviewer.uid,
      action:
        "접수 재대조 " +
        d.delivery +
        " " +
        (proof.messageId || "") +
        " / " +
        proof.checkedBy,
    });
    tx.set(path, d);
    tx.update(p.registration, {
      archiveSign: { id, status: d.status, delivery: d.delivery },
    });
    return d.status;
  });
}
