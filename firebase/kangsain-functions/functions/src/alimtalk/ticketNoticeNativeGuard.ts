import { db } from "../config/firebase";
import { refs } from "../firestore/refs";
import type { AlimtalkCandidateDoc } from "../types/models";
import { isTicketFactNotice } from "./ticketNoticePolicy";
import { readVerifiedTicketNoticeEvidence, nativeTicketNoticeKey, TICKET_NOTICE_NATIVE_EVIDENCE,
  NATIVE_TRANSPORT_AGE_MS, type TicketNoticeNativeEvidence } from "./ticketNoticeNativeEvidence";
import { stableHash } from "../utils/hash";
import { alimtalkApprovalSnapshotKey } from "./approvalPolicy";
import type { Transaction } from "firebase-admin/firestore";

export async function ticketNoticeProof(candidate: AlimtalkCandidateDoc, maxAge?: number, tx?: Transaction) {
  if (!isTicketFactNotice(candidate.type)) return;
  const ref = db.collection(TICKET_NOTICE_NATIVE_EVIDENCE).doc(candidate.candidateId);
  return readVerifiedTicketNoticeEvidence(candidate, (await (tx ? tx.get(ref) : ref.get())).data(), Date.now(), maxAge);
}

// Use the independently observed issuance, not a legacy Excel ID or renewalCaseId.
export function selectVerifiedTicketNoticeCohort(candidates: AlimtalkCandidateDoc[],
  proofs: ReadonlyMap<string, TicketNoticeNativeEvidence>, occupied: ReadonlySet<string> = new Set()) {
  const held = new Set<string>();
  const groups = new Map<string, AlimtalkCandidateDoc[]>(), identities = new Map<string,string>();
  for (const row of candidates) {
    if (!isTicketFactNotice(row.type)) continue;
    const proof = proofs.get(row.candidateId);
    if (!proof) { held.add(row.candidateId); continue; }
    const key = nativeTicketNoticeKey(row, proof);
    identities.set(row.candidateId, key);
    if (occupied.has(key)) { held.add(row.candidateId); continue; }
    const group = groups.get(key) || []; group.push(row); groups.set(key, group);
  }
  for (const group of groups.values()) {
    const sorted = group.slice().sort((a,b) => {
      const rank = (row: AlimtalkCandidateDoc) => /count_low|remaining_low/.test(row.type) ? 1 : 0;
      return rank(b)-rank(a) || Number(b.memberId === proofs.get(b.candidateId)?.nativeMemberId)
        - Number(a.memberId === proofs.get(a.candidateId)?.nativeMemberId) || a.candidateId.localeCompare(b.candidateId);
    });
    for (const row of sorted.slice(1)) held.add(row.candidateId);
  }
  return { selected: candidates.filter(row => !held.has(row.candidateId)), held, identities };
}

export async function screenNativeTicketNotices(candidates: AlimtalkCandidateDoc[]) {
  const proofs = new Map<string, TicketNoticeNativeEvidence>(), occupied = new Set<string>();
  for (const row of candidates) {
    if (!isTicketFactNotice(row.type)) continue;
    const proof = await ticketNoticeProof(row).catch(() => undefined);
    if (!proof) continue;
    const key = nativeTicketNoticeKey(row,proof);
    const existing = await db.collection("alimtalkTicketNoticeNativeClaims").doc(stableHash(key)).get().catch(()=>null);
    if (!existing || existing.exists) occupied.add(key);
    else proofs.set(row.candidateId,proof);
  }
  return selectVerifiedTicketNoticeCohort(candidates,proofs,occupied);
}

export class TicketNoticeNativeTransportBlocked extends Error {}

// One issuance per day across count/expiry, candidate aliases and parallel approval batches.
// Never replay a claimed transport; a lost reply must be reconciled by the operator.
export async function claimNativeTicketNoticeTransport(candidate: AlimtalkCandidateDoc): Promise<void> {
  if (!isTicketFactNotice(candidate.type)) return;
  const lease = (candidate as AlimtalkCandidateDoc & {queueLeaseId?: string}).queueLeaseId;
  await db.runTransaction(async tx => {
    const current = (await tx.get(refs.alimtalkCandidate(candidate.candidateId))).data() as (AlimtalkCandidateDoc & {queueLeaseId?: string}) | undefined;
    const proof = await ticketNoticeProof(candidate, NATIVE_TRANSPORT_AGE_MS, tx);
    if (!current || !lease || current.queueLeaseId !== lease || current.status !== "processing"
      || alimtalkApprovalSnapshotKey(current) !== alimtalkApprovalSnapshotKey(candidate) || !proof)
      throw new TicketNoticeNativeTransportBlocked("ticket_notice_native_source_unverified");
    const key = stableHash(nativeTicketNoticeKey(candidate, proof));
    const ref = db.collection("alimtalkTicketNoticeNativeClaims").doc(key);
    if ((await tx.get(ref)).exists) throw new TicketNoticeNativeTransportBlocked("ticket_notice_native_issuance_already_claimed");
    tx.create(ref, { candidateId: candidate.candidateId, binding: proof.binding, lease, claimedAt: new Date().toISOString() });
  });
}
