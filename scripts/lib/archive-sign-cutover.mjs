// Server commit time defines the boundary. Never reclassify a legacy job, or
// fall back to eformsign for a record already routed to Archive.
export function signupCutover(registration, policy, hasLegacyJob) {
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
  return { cutoff, mode: supported ? "instructor-v1" : "review" };
}
