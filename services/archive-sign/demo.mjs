import { existsSync } from "node:fs";
import { pinnedPages } from "./pages.mjs";
const originalDir = new URL(
  "../../artifacts/archive-sign/blank/",
  import.meta.url,
);
export const demoPages = (kind,version) =>
  kind !== "instructor"
    ? []
    : existsSync(originalDir)
      ? pinnedPages(originalDir, catalog)(kind,version)
      : Array(3).fill(
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
            "base64",
          ),
        );
import { sourceFingerprint } from "./contracts.mjs";
import {
  catalog,
  contract,
  contractPaths,
  reviewedContracts,
} from "./contracts.mjs";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { hash, template, paths, ledgerPath } from "./pilot.mjs";
import { memory } from "./database.mjs";
import { service } from "./engine.mjs";
export const manager = {
  uid: "sample-admin",
  scopes: catalog.map((f) => f.kind),
  manager: true,
  studio: "5330",
};
export function demo(override = {}) {
  const seed = {},
    allowed = [],
    inbox = [];
  let time = Date.parse("2027-01-01T03:00:00Z");
  for (const i of [1, 2]) {
    const key = "sample" + i,
      p = paths(key),
      orderNo = "TEST-000" + i;
    allowed.push(hash(orderNo));
    const shared = {
      registrationId: key,
      studioId: "5330",
      memberPhone: "0100000000" + i,
      memberName: "가상회원" + i,
      lessonDate: "2027-01-10",
    };
    const itemNo = "line-" + i,
      siteCode = "demo-site",
      memberId = "fake-member-" + i,
      ticketId = "fake-ticket-" + i,
      confirmationId = "fake-receipt-" + i,
      ticketName = "테스트 강사레슨";
    const fingerprint = hash(orderNo + "-proof");
    seed[ledgerPath(orderNo)] = {
      registrationId: key,
      orderNo,
      itemNo,
      paymentAmount: 80000,
      status: "queued",
      fingerprint,
    };
    seed[p.registration] = {
      ...shared,
      mode: "new_member",
      source: { type: "imweb_paid_order", sourceId: orderNo, itemNo, siteCode },
      ticketName,
      ticketPrice: 80000,
      externalOrder: { orderNo, itemNo, paidAmount: 80000 },
      status: "action_required",
      operatorChecks: { paymentConfirmed: true, seatConfirmed: true },
      steps: {
        confirmation: { status: "verified" },
        member: { status: "verified" },
        ticket: { status: "verified" },
        eformsign: { status: "queued" },
      },
      evidence: {
        studiomateMemberId: memberId,
        ticketId,
        confirmationCandidateId: "fake-notice-" + i,
        confirmationSolapiMessageId: confirmationId,
      },
    };
    seed[p.job] = {
      ...shared,
      status: "retry",
      studiomateMemberId: memberId,
      ticketName,
      ticketPrice: 80000,
    };
    seed[p.proof] = {
      fingerprint,
      ...shared,
      itemNo,
      siteCode,
      memberId,
      ticketId,
      ticketName,
      orderNo,
      amount: 80000,
      uniquePhone: true,
      scopeVerified: true,
      paid: true,
      seat: true,
      eligible: true,
      confirmationId,
      pendingMatches: 0,
      completedMatches: 0,
      otherClaims: 0,
      checkedAt: time,
      checkedBy: "fixture",
      reviewId: "test-" + i,
    };
  }
  const approved = new Set();
  for (const [index, f] of catalog.entries()) {
    if (f.kind === "instructor") continue;
    const key = "case-" + f.kind,
      p = contractPaths(key),
      order = "TEST-" + f.kind;
    approved.add(hash(JSON.stringify(contract(f))));
    const issuer = Object.fromEntries(
      f.issuer.map(([field, type]) => [
        field,
        type === "SignPad"
          ? "모의 승인"
          : type === "DateTimePicker"
            ? "2027-01-01"
            : "TEST",
      ]),
    );
    const source = {
      key,
      kind: f.kind,
      version: f.version,
      studio: "5330",
      order,
      name: "가상서명인",
      phone: "010000000" + String(index + 10),
      recipientId: "synthetic-" + index,
      issuer,
      authority: {
        signer: "sample-issuer",
        valid: true,
        fields: Object.keys(issuer),
        document: order,
      },
    };
    if (f.kind === "refund")
      source.refund = {
        payment: 100000,
        penalty: 10000,
        used: 20000,
        expected: 70000,
        ticketVerified: true,
      };
    seed[p.registration] = { key, studio: source.studio, source };
    seed[p.job] = { status: "unclaimed" };
    seed[p.proof] = {
      reviewId: "test-review",
      checkedAt: time,
      checkedBy: "sample-reviewer",
      verified: true,
      fingerprint: sourceFingerprint(source),
    };
  }
  const db = memory(seed),
    keys = generateKeyPairSync("ed25519");
  const api = service({
    db,
    keys,
    loadPages: demoPages,
    allowed,
    syntheticContracts: true,
    contracts: reviewedContracts(approved),
    enabled: true,
    secret: randomBytes(32),
    approved: hash(JSON.stringify(template)),
    now: () => time,
    transport: async (row) => {
      inbox.push(row);
      return { accepted: true, messageId: "mock-" + inbox.length };
    },
    ...override,
  });
  return {
    db,
    keys,
    inbox,
    api,
    fixtures: structuredClone(seed),
    allowlist: allowed,
    advance: (ms) => (time += ms),
    admin: (op, data) => api({ op, ...data }, manager),
  };
}
