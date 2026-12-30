// Server commit time defines the boundary. Never reclassify a legacy job, or
// fall back to eformsign for a record already routed to Archive.
export function signupCutover(
  registration,
  policy,
  hasLegacyJob,
  verifiedOrder,
) {
  if (registration.archiveSignFlow) return registration.archiveSignFlow;
  const cutoff = policy?.activatedAt?.toMillis?.();
  const created = registration.createdAt?.toMillis?.();
  if (
    hasLegacyJob ||
    !policy?.enabled ||
    policy.mode !== "instructor-v1" ||
    !Number.isSafeInteger(cutoff) ||
    !(created >= cutoff) ||
    registration.studioId !== "5330"
  )
    return null;
  const paid = Date.parse(registration.externalOrder?.paymentCompleteTime);
  if (paid < cutoff) return null;
  const supported =
    registration.source?.type === "imweb_paid_order" &&
    paid >= cutoff &&
    !registration.externalOrder?.attendeeResolutionKey &&
    !registration.bookingAutomation &&
    !registration.evidence?.confirmationSolapiMessageId &&
    !registration.evidence?.eformsignDocumentId;
  // Preserve only time evidence from the independent native order read. Never
  // use a lesson date, an order-number prefix or a late queue timestamp.
  const pay =
    verifiedOrder?.payments?.length === 1 ? verifiedOrder.payments[0] : null;
  const utc = (value) => {
    if (
      typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
    )
      return null;
    const ms = Date.parse(value);
    if (!Number.isSafeInteger(ms)) return null;
    const iso = new Date(ms).toISOString();
    return iso.slice(0, 19) === value.slice(0, 19) ? iso : null;
  };
  const submittedAt = utc(verifiedOrder?.wtime),
    paidAt = utc(pay?.paymentCompleteTime);
  const purchase =
    supported &&
    submittedAt &&
    paidAt &&
    Date.parse(paidAt) === paid &&
    pay.paymentStatus === "PAYMENT_COMPLETE" &&
    pay.isCancel === "N" &&
    String(verifiedOrder.orderNo) === registration.externalOrder.orderNo
      ? { orderNo: registration.externalOrder.orderNo, submittedAt, paidAt }
      : null;
  return {
    cutoff,
    mode: supported ? "instructor-v1" : "review",
    ...(purchase ? { purchase } : {}),
  };
}
