import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import type { AlimtalkCandidateDoc } from "../types/models";
import { stableHash } from "../utils/hash";
import { normalizePhone, ticketExpiryPhoneVariants } from "./dedupe";
import {
  isTicketExpiryNotice, ticketExpiryIdentity, ticketExpiryIdentityConflict,
  ticketExpiryRecent, type TicketExpiryIdentity,
} from "./ticketExpiryIdentity";

type Candidate = AlimtalkCandidateDoc & { queueLeaseId?: string; ticketExpiryTransportClaimedAt?: number;
  ticketExpiryQueueGuarded?: boolean };
type Claim = TicketExpiryIdentity & { transportAt: number; leaseId: string };
export const TICKET_EXPIRY_TRANSPORT_CLAIMS = "alimtalkTicketExpiryTransportClaims";

export class TicketExpiryTransportBlocked extends Error {}

export function unresolvedExpiryCandidate(candidate: Candidate, old: Candidate, now: number): boolean {
  if (candidate.candidateId === old.candidateId || !isTicketExpiryNotice(old.type)
    || candidate.studioId !== old.studioId || normalizePhone(candidate.memberPhone) !== normalizePhone(old.memberPhone)) return false;
  if (!ticketExpiryRecent(old.sentAt?.toMillis?.() || old.updatedAt?.toMillis?.() || 0, now, 30)) return false;
  // Successful rows are normally checked against the send ledger, but an incomplete
  // ledger or a legacy processing/failed attempt must also hold the newer alias.
  const transportUnconfirmed = old.status === "sent" || (!old.ticketExpiryQueueGuarded
    && (old.status === "processing" || old.status === "failed" || (old.attempts || 0) > 0
      || old.reasonCode === "ticket_expiry_legacy_transport_review"));
  return transportUnconfirmed && ticketExpiryIdentityConflict(ticketExpiryIdentity(candidate), ticketExpiryIdentity(old));
}

export async function claimTicketExpiryTransport(candidate: Candidate): Promise<(() => Promise<void>) | undefined> {
  if (!isTicketExpiryNotice(candidate.type)) return;

  const phone = normalizePhone(candidate.memberPhone);
  if (!/^01[016789]\d{7,8}$/.test(phone) || !candidate.studioId || !candidate.queueLeaseId)
    throw new TicketExpiryTransportBlocked("ticket_expiry_identity_unverified");
  const identity = ticketExpiryIdentity(candidate);
  if (!identity.issue && (!identity.product || !identity.expiry))
    throw new TicketExpiryTransportBlocked("ticket_expiry_identity_unverified");
  const history = await refs.alimtalkCandidates().where("memberPhone", "in", ticketExpiryPhoneVariants(candidate.memberPhone)).get();
  if (history.docs.some(doc => unresolvedExpiryCandidate(candidate, doc.data(), Date.now())))
    throw new TicketExpiryTransportBlocked("ticket_expiry_legacy_transport_review");

  // Recipient-scoped transaction: the renewal case and member ID can both change.
  const guard = db.collection(TICKET_EXPIRY_TRANSPORT_CLAIMS).doc(stableHash([candidate.studioId, phone]));
  const target = refs.alimtalkCandidate(candidate.candidateId);
  const leaseId = candidate.queueLeaseId;
  const transportAt = await db.runTransaction(async tx => {
    const state = (await tx.get(guard)).data();
    const current = (await tx.get(target)).data() as Candidate | undefined;
    if (!current || current.status !== "processing" || current.queueLeaseId !== candidate.queueLeaseId
      || current.memberId !== candidate.memberId || current.studioId !== candidate.studioId
      || normalizePhone(current.memberPhone) !== phone || current.type !== candidate.type
      || current.templateCode !== candidate.templateCode || stableHash(current.payload) !== stableHash(candidate.payload))
      throw new TicketExpiryTransportBlocked("ticket_expiry_dispatch_lease_changed");
    if (current.ticketExpiryTransportClaimedAt != null)
      throw new TicketExpiryTransportBlocked("ticket_expiry_prior_transport_review");
    if (state && (!Array.isArray(state.recent) || !state.recent.every(validClaim)))
      throw new TicketExpiryTransportBlocked("ticket_expiry_claim_state_unverified");
    const now = Date.now();
    const recent = ((state?.recent || []) as Claim[]).filter(row => ticketExpiryRecent(row.transportAt, now, 30));
    if (recent.some(row => ticketExpiryIdentityConflict(identity, row)))
      throw new TicketExpiryTransportBlocked("ticket_expiry_possible_duplicate_transport");
    if (recent.length >= 64) throw new TicketExpiryTransportBlocked("ticket_expiry_claim_state_unverified");
    tx.set(guard, { recent: [...recent, { ...identity, transportAt: now, leaseId }] });
    tx.update(target, { ticketExpiryTransportClaimedAt: now });
    return now;
  });
  // Used solely when the post-claim quiet-hours check proves provider I/O did not start.
  return async () => db.runTransaction(async tx => {
    const state = (await tx.get(guard)).data();
    const current = (await tx.get(target)).data() as Candidate | undefined;
    if (!current || current.status !== "processing" || current.queueLeaseId !== leaseId
      || current.ticketExpiryTransportClaimedAt !== transportAt || !Array.isArray(state?.recent)
      || !state.recent.every(validClaim) || state.recent.filter(row => row.leaseId === leaseId && row.transportAt === transportAt).length !== 1) {
      throw new TicketExpiryTransportBlocked("ticket_expiry_prior_transport_review");
    }
    tx.update(guard, { recent: state.recent.filter(row => row.leaseId !== leaseId || row.transportAt !== transportAt) });
    tx.update(target, { ticketExpiryTransportClaimedAt: null });
  });
}

function validClaim(row: unknown): row is Claim {
  if (!row || typeof row !== "object") return false;
  const value = row as Partial<Claim>;
  return typeof value.issue === "string" && typeof value.product === "string" && typeof value.expiry === "string" && typeof value.leaseId === "string"
    && typeof value.transportAt === "number" && Number.isSafeInteger(value.transportAt) && value.transportAt > 0;
}
