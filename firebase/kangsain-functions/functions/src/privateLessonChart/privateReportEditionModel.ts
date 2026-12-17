import type { PrivateLessonChartRecordDoc, PrivateLessonReportSnapshot } from "../types/models";
import { stableHash } from "../utils/hash";

export type Edition = {
  version: number;
  recordId: string;
  owner: string;
  createdByUid: string;
  originalMessageId: string;
  claimedAt?: FirebaseFirestore.Timestamp;
  ledgerPending?: boolean;
  snapshot: PrivateLessonReportSnapshot;
  status: "draft" | "processing" | "submitted" | "delivered" | "failed" | "unknown";
  preview?: { digest: string; expires: number } | null;
  tokenHash?: string;
  linkId?: string;
  messageId?: string;
  receipt?: { revision: string; status: "delivered" | "failed"; at: string };
};

export function originalDeliveryTime(record?: Pick<PrivateLessonChartRecordDoc, "sentRevision" | "publicReportApproval"> | null): string {
  const approval = record?.publicReportApproval;
  const receipt = approval?.receipt;
  return record?.sentRevision && approval?.status === "sent" && receipt?.status === "delivered" &&
    receipt.revision === record.sentRevision && Number.isFinite(Date.parse(receipt.at)) &&
    new Date(receipt.at).toISOString() === receipt.at ? receipt.at : "";
}

export function editionOwner(record: PrivateLessonChartRecordDoc): string {
  const { recordId, studioId, bookingId, memberId, memberPhone, staffId, sentReportSnapshot } = record;
  return stableHash({ recordId, studioId, bookingId, memberId, memberPhone, staffId, sentReportSnapshot });
}

export function editionRevision(owner: string, version: number, snapshot: PrivateLessonReportSnapshot) {
  const { revision: _revision, ...fields } = snapshot;
  return stableHash({ owner, version, fields });
}

export function validEdition(row: Edition, record: PrivateLessonChartRecordDoc, version: number) {
  return row?.recordId === record.recordId && row.version === version && row.owner === editionOwner(record) &&
    !!row.snapshot?.revision && row.snapshot.revision === editionRevision(row.owner, version, row.snapshot);
}

export function editionForView(row: Edition | undefined, record: PrivateLessonChartRecordDoc, version: number,
  token: string, revision: string) {
  if (!row || !validEdition(row, record, version) || !row.messageId || !row.linkId ||
      !["submitted", "delivered"].includes(row.status) || revision !== row.snapshot.revision ||
      !/^[a-f0-9]{64}$/.test(token) || row.tokenHash !== stableHash(token)) return null;
  return row.snapshot;
}
