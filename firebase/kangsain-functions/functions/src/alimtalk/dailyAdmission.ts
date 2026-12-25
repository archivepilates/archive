import { db } from "../config/firebase";
import type { AlimtalkCandidateDoc } from "../types/models";
import { alimtalkApprovalSnapshotKey, type ApprovalBatchSnapshot } from "./approvalPolicy";

export const APPROVAL_THRESHOLD = 10;

// A reservation is neither an operator approval nor evidence of a send. Only
// the first nine automatic admissions can ever occupy this per-studio KST day.
interface Admission {
  candidateId: string;
  snapshotKey: string;
  issuanceHash?: string;
}

function dailyRef(rootId: string) {
  return db.doc(`alimtalkSendApprovals/${rootId}/dailyAdmission/v1`);
}

export async function readDailyAdmissions(tx: FirebaseFirestore.Transaction, rootId: string): Promise<Admission[]> {
  const doc = (await tx.get(dailyRef(rootId))).data();
  if (!doc) return [];
  const rows: Admission[] = doc.targets;
  const digest = /^[a-f0-9]{64}$/;
  if (doc.rootId !== rootId || !Array.isArray(rows) || !rows.length || rows.length >= APPROVAL_THRESHOLD
    || rows.some(row => !row?.candidateId || !digest.test(row.snapshotKey)
      || (row.issuanceHash !== undefined && !digest.test(row.issuanceHash)))
    || new Set(rows.map(row => row.candidateId)).size !== rows.length
    || new Set(rows.map(row => row.snapshotKey)).size !== rows.length) {
    throw new Error("daily_admission_invalid");
  }
  return rows;
}

export async function hasDailyAdmission(tx: FirebaseFirestore.Transaction, rootId: string,
  candidate: AlimtalkCandidateDoc, batches: ApprovalBatchSnapshot[]): Promise<boolean> {
  const key = alimtalkApprovalSnapshotKey(candidate);
  if (batches.some(batch => batch.snapshotVersion !== 1 || !batch.targets?.length
    || batch.targets.some(t => t.candidateId === candidate.candidateId || t.snapshotKey === key))) return false;
  return (await readDailyAdmissions(tx, rootId)).some(t =>
    t.candidateId === candidate.candidateId && t.snapshotKey === key);
}

// The caller reads the root and this journal in the same transaction. A race
// with a new root, a delta, or a small batch must retry the whole decision.
export function partitionDailyAdmissions(tx: FirebaseFirestore.Transaction, rootId: string, prior: Admission[],
  batches: ApprovalBatchSnapshot[], additions: AlimtalkCandidateDoc[], issuanceHashes: Map<string, string>) {
  const frozen = batches.flatMap(batch => batch.targets || []);
  const legacy = batches.some(batch => batch.snapshotVersion !== 1 || !batch.targets?.length);
  const automatic: AlimtalkCandidateDoc[] = [];
  const fresh: AlimtalkCandidateDoc[] = [];
  const held: AlimtalkCandidateDoc[] = [];
  const seen = new Set<string>();
  for (const row of additions) {
    const key = alimtalkApprovalSnapshotKey(row);
    const match = prior.find(t => t.candidateId === row.candidateId || t.snapshotKey === key);
    if (seen.has(row.candidateId)) throw new Error("daily_candidate_conflict");
    seen.add(row.candidateId);
    if (!match) fresh.push(row);
    else if (!legacy && match.candidateId === row.candidateId && match.snapshotKey === key
      && match.issuanceHash === issuanceHashes.get(row.candidateId)
      && !frozen.some(t => t.candidateId === row.candidateId)) automatic.push(row);
    else held.push(row);
  }
  const total = prior.length + new Set(frozen.map(t => t.snapshotKey)).size + fresh.length;
  if (!legacy && total < APPROVAL_THRESHOLD) {
    // Never free a frozen target just because a previous version used a lower limit.
    const admitted = fresh.filter(row => !frozen.some(t => t.candidateId === row.candidateId));
    held.push(...fresh.filter(row => !admitted.includes(row)));
    if (admitted.length) {
      const targets = admitted.map(row => {
        const issuanceHash = issuanceHashes.get(row.candidateId);
        return { candidateId: row.candidateId, snapshotKey: alimtalkApprovalSnapshotKey(row),
          ...(issuanceHash ? { issuanceHash } : {}) };
      });
      tx.set(dailyRef(rootId), { rootId, targets: [...prior, ...targets] });
      automatic.push(...admitted);
    }
    return { automatic, held, review: [], total };
  }
  return { automatic, held, review: fresh, total };
}
