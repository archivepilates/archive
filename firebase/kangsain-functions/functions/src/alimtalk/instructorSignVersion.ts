import { createHash } from "node:crypto";
import original from "./instructorSignForm.json";
import terms from "./instructorSignTerms.json";

const revised = {
  form: { ...original.form, version: terms.version, cancellation: terms.cancellation },
  attachments: [original.attachments[0], terms.page2, original.attachments[2]],
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const legacy = { formBundle: original, formHash: digest(original) };
const updated = { formBundle: revised, formHash: digest(revised) };
export const originalHash = legacy.formHash;
export const updatedHash = updated.formHash;
type Row = Record<string, any>;
function instant(iso: unknown) {
  if (typeof iso !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(iso)) return NaN;
  const ms = Date.parse(iso);
  return Number.isSafeInteger(ms) && new Date(ms).toISOString() === iso ? ms : NaN;
}

// The existing provider switch and original form hash stay in force. An optional
// nested approval authorizes only the second version, never a blanket replacement.
export function signupVersion(policy: Row, registration: Row, now: number) {
  if (policy.formHash !== originalHash) return null;
  const grant = policy.termsRevision;
  if (grant === undefined || registration.mode === "returning_member") return legacy;
  if (grant?.version !== terms.version || grant.formHash !== updatedHash || grant.previousFormHash !== originalHash)
    return null;
  const paid = instant(registration.externalOrder?.paymentCompleteTime);
  const start = grant.holdFrom?.toMillis?.();
  if (!Number.isSafeInteger(start) || start < policy.activatedAt?.toMillis?.() || !Number.isFinite(paid) || paid > now)
    return null;
  if (grant.state === "staged") return paid < start ? legacy : "wait";
  // Imweb supplies editTime to one second. Exclude both the save second
  // and the entire server publication second from automatic selection.
  const published = grant.publishedAt?.toMillis?.();
  if (!Number.isSafeInteger(published) || published % 1000 !== 0 || start !== published - 1000) return null;
  const effective = published + 1000;
  if (grant.state !== "approved" || !Number.isSafeInteger(effective) || effective < start || effective > now)
    return null;
  // The later of ticket issue, queue claim and signature must never set the terms.
  const created = registration.createdAt?.toMillis?.();
  if (paid < start || created < start) return legacy;
  if (!Number.isSafeInteger(created) || paid < effective || created < effective) return null;
  const purchase = registration.archiveSignFlow?.purchase;
  const applied = instant(purchase?.submittedAt);
  if (
    !Number.isFinite(applied) ||
    applied > now ||
    purchase.orderNo !== registration.externalOrder.orderNo ||
    instant(purchase.paidAt) !== paid
  )
    return null;
  if (applied < start) return legacy;
  if (applied < effective || applied > paid) return null;
  return { ...updated, termsBinding: { applied, paid, effective, formHash: updatedHash } };
}
