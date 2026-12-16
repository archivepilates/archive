#!/usr/bin/env node
import { archiveAutomationPath } from "./lib/archive-automation-paths.mjs";
import { compareImport } from "./lib/notification-gap-readback.mjs";
import { zeroSeatProofs } from "./lib/internal-seat-evidence.mjs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { qualityIssuesFromSummary, recordDataQualityIssues, recordSourceImport } from "./lib/archive-core-ops-logging.mjs";
import { cleanupImportedSourceFiles } from "./lib/imported-source-retention.mjs";
import { observeMembershipContractHints } from "./lib/studiomate-membership-contract-observer.mjs";
import { loadPendingContractDiscovery } from "./lib/studiomate-membership-contract-pending.mjs";
import { runStudioMateMembershipContractCandidates } from "./lib/studiomate-membership-contract-processor.mjs";
import { observeHoldingRoster } from "./lib/studiomate-holding-roster.mjs";
import { runStudioMateReferralPoints } from "./lib/studiomate-referral-worker.mjs";
import { preserveNotificationContactPlans } from "./lib/studiomate-notification-ingress.mjs";
import {
  buildInstructorLessonContactGroupNames,
  formatExcelMemberContactDisplayName,
  INSTRUCTOR_MEMBER_GRADE,
  normalizeMemberGrade,
  resolveInstructorLessonDates,
  resolveMemberGrade,
} from "./lib/member-contact-display-name-policy.mjs";

const require = createRequire(import.meta.url);
const admin = require("../firebase/kangsain-functions/functions/node_modules/firebase-admin");

const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "archive-pilates";
const STUDIO_ID = process.env.STUDIOMATE_STUDIO_ID || process.env.MANAGER_STUDIO_ID || "5330";
const PYTHON =
  process.env.ARCHIVEIN_PYTHON ||
  "/Users/archivepilates/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3";
const MEMBER_EXPORT_ROOTS = [
  archiveAutomationPath("emergency/archive/member"),
  archiveAutomationPath("emergency/downloads"),
  "/Users/archivepilates/Library/CloudStorage/GoogleDrive-home@archivepilates.com/내 드라이브/아카이브 정산/회원원본데이터",
  "/Users/archivepilates/Library/CloudStorage/GoogleDrive-home@archivepilates.com/내 드라이브/아카이브 정산/회원원본데이터",
];
const PROTECTED_STAFF_CONTACTS = [
  { name: "김기효", phone: "01086488585", role: "owner" },
  { name: "김민지", phone: "01075594765", role: "instructor" },
  { name: "김아영", phone: "01032510242", role: "instructor" },
  { name: "배민진", phone: "01044033249", role: "owner" },
  { name: "이초림", phone: "01040381248", role: "instructor" },
  { name: "정은영", phone: "01040180513", role: "staff" },
];

const args = new Set(process.argv.slice(2));
const fileArg = valueArg("--file");
const apply = args.has("--apply");
const keepSourceFile = args.has("--keep-source-file");
const allowNewExcelProfiles = args.has("--allow-new-excel-profiles");
const legacyNewExcelProfileMaxAgeDays = valueArg("--new-excel-profile-max-age-days") || process.env.ARCHIVEIN_NEW_EXCEL_PROFILE_MAX_AGE_DAYS || "";
const queueContactSync = args.has("--queue-contact-sync");
const maxWrites = Number(valueArg("--max-writes") || process.env.ARCHIVEIN_EMERGENCY_MAX_WRITES || "5000");
const today = kstDate(new Date());

if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const sourceFile = fileArg || latestMemberExportPath();
if (!sourceFile) {
  throw new Error("StudioMate member Excel export not found. Pass --file <xlsx|xls|csv> or check the Drive folder.");
}

const rows = readMemberRows(sourceFile);
const groupedMembers = groupRows(rows);
const [existingProfiles, existingContacts, activeStaffContacts] = await Promise.all([
  loadExistingProfiles(),
  loadExistingContacts(),
  loadActiveStaffContacts(),
]);
const builtPlans = buildPlans(groupedMembers, existingProfiles, existingContacts, activeStaffContacts);
const plans = args.has('--preserve-contact-sync') ? preserveNotificationContactPlans(builtPlans.plans) : builtPlans.plans;
const skipped = builtPlans.skipped;
const plannedProfileWrites = plans.filter((plan) => plan.profileDoc && plan.writeProfile).length;
const plannedContactIndexWrites = plans.filter((plan) => plan.writeContactIndex).length;
const plannedContactSyncJobs = plans.filter((plan) => plan.contactSyncJobDoc).length;
const plannedInstructorMemberContactSyncJobs = plans.filter(
  (plan) => plan.contactSyncJobDoc && plan.memberGrade === INSTRUCTOR_MEMBER_GRADE,
).length;
const plannedOtherContactSyncJobs = plannedContactSyncJobs - plannedInstructorMemberContactSyncJobs;
const plannedStudiomateMemberIdLookupJobs = plans.filter((plan) => plan.studiomateMemberIdLookupJobDoc).length;
const plannedWrites =
  plannedProfileWrites +
  plannedContactIndexWrites +
  plannedContactSyncJobs +
  plannedStudiomateMemberIdLookupJobs;
const summary = {
  ok: true,
  mode: apply ? "apply" : "dry-run",
  source: "studiomate_excel_emergency",
  sourceFile,
  studioId: STUDIO_ID,
  readRows: rows.length,
  groupedMembers: groupedMembers.length,
  plannedMembers: plans.length,
  plannedWrites,
  plannedProfileWrites,
  plannedContactIndexWrites,
  unchangedProfiles: plans.filter((plan) => plan.profileDoc && !plan.writeProfile).length,
  unchangedContactIndexes: plans.filter((plan) => !plan.writeContactIndex).length,
  plannedContactSyncJobs,
  plannedInstructorMemberContactSyncJobs,
  plannedOtherContactSyncJobs,
  plannedStudiomateMemberIdLookupJobs,
  matchedExistingProfiles: plans.filter((plan) => plan.matchType === "existing").length,
  temporaryExcelProfiles: plans.filter((plan) => plan.matchType === "temporary_excel_id").length,
  skipped,
  allowNewExcelProfiles,
  newExcelProfileRule: "active_ticket_required_registered_at_not_limited",
  legacyNewExcelProfileMaxAgeDays,
  queueContactSync,
  maxWrites,
};

if (plannedWrites > maxWrites) {
  throw new Error(`Planned writes ${plannedWrites} exceeds --max-writes ${maxWrites}.`);
}

if (apply) {
  await applyPlans(plans);
  if (args.has("--verify-notification-gap")) {
    summary.gapReadback = await compareImport(db, "memberProfiles",
      plans.filter(p => p.profileDoc).map(p => p.profileDoc), "memberId", memberProfileImportHash);
  }
  await db.collection("opsState").doc("studiomateExcelEmergency").set(
    {
      active: true,
      sourceFile,
      studioId: STUDIO_ID,
      importedRows: rows.length,
      importedMembers: plans.length,
      changedProfiles: plannedProfileWrites,
      changedContactIndexes: plannedContactIndexWrites,
      skippedMembers: skipped,
      queueContactSync,
      updatedAt: admin.firestore.Timestamp.now(),
    },
    { merge: true },
  );
}

const { importId } = await recordSourceImport(db, {
  sourceKind: "studiomate_member_excel",
  sourceFilePath: sourceFile,
  mode: summary.mode,
  status: apply ? "applied" : "dry_run",
  rowCount: summary.readRows,
  normalizedRows: summary.groupedMembers,
  appliedRows: apply ? summary.plannedWrites : 0,
  skippedRows: Object.values(summary.skipped || {}).reduce((sum, value) => sum + Number(value || 0), 0),
  notes: [
    `matchedExistingProfiles=${summary.matchedExistingProfiles}`,
    `temporaryExcelProfiles=${summary.temporaryExcelProfiles}`,
    `queueContactSync=${summary.queueContactSync}`,
  ],
});
await recordDataQualityIssues(db, qualityIssuesFromSummary(summary, importId));
if (apply && process.env.STUDIOMATE_MEMBERSHIP_CONTRACT_OBSERVER === "shadow" && valueArg("--contract-source-downloaded-at")) {
  try {
    const contractSource = {
        sourceImportId: importId,
        downloadedAt: valueArg("--contract-source-downloaded-at"),
        applied: true,
        // Profile exclusions (staff, expired passes) do not make the raw export partial.
        complete: rows.length > 0 && rows.every((row) => Object.hasOwn(row, "전화번호") && Object.hasOwn(row, "수강권명")),
      };
    summary.membershipContractDiscovery = await observeMembershipContractHints({
      db,
      rows,
      source: contractSource,
    });
    summary.membershipContractDiscovery = await loadPendingContractDiscovery({
      db, discovery: summary.membershipContractDiscovery, source: contractSource,
    });
  } catch (error) {
    summary.membershipContractDiscovery = { ok: false, mode: "shadow", reason: error.message, sends: 0 };
  }
}
if (
  apply &&
  summary.membershipContractDiscovery?.ok === true &&
  summary.membershipContractDiscovery?.candidates > 0
) {
  try {
    summary.membershipContractProcessing =
      await runStudioMateMembershipContractCandidates({
        db,
        rows,
        discovery: summary.membershipContractDiscovery,
      });
  } catch (error) {
    summary.membershipContractProcessing = {
      status: "review",
      reason: error instanceof Error ? error.message : "processing_failed",
      studioMateWrites: 0,
      alimtalkSends: 0,
    };
  }
}
// Reuse parsed raw rows before retention cleanup; paused-only members may not have a profile.
if (apply && valueArg("--contract-source-downloaded-at")) {
  try {
    summary.referralPoints = await runStudioMateReferralPoints({ db, rows, source: {
      sourceImportId: importId, downloadedAt: valueArg("--contract-source-downloaded-at"), applied: true,
      complete: rows.length > 0 && rows.every(row => ["이름", "전화번호", "수강권명"].every(key => Object.hasOwn(row, key))),
    } });
  } catch {
    summary.referralPoints = { status: "review", reason: "referral_processing_unverified", memberMessages: 0 };
  }
}
if (apply && process.env.STUDIOMATE_HOLDING_ROSTER_OBSERVER === "shadow" && valueArg("--holding-source-downloaded-at")) {
  try {
    summary.holdingRosterDiscovery = await observeHoldingRoster({ db, rows,
      profiles: [...existingProfiles.values()].flat().map(profile => ({ ...profile.data, memberId: profile.id })),
      source: { sourceImportId: importId, studioId: STUDIO_ID, applied: true, recentTicketChanges: true,
        downloadedAt: valueArg("--holding-source-downloaded-at"),
        complete: rows.length > 0 && rows.every(row => ["전화번호", "수강권명", "수강권상태"].every(key => Object.hasOwn(row, key))) } });
  } catch (error) {
    summary.holdingRosterDiscovery = { ok: false, mode: "discovery_only", reason: error.message, sends: 0 };
  }
}
summary.sourceFileRetention = await cleanupImportedSourceFiles({
  apply,
  db,
  importId,
  kind: "memberProfiles",
  paths: [sourceFile],
  keep: keepSourceFile,
});

console.log(JSON.stringify({ ...summary, sourceImportId: importId,
  ...(apply && STUDIO_ID === "5330" ? { internalSeatProofs: zeroSeatProofs(rows) } : {}),
}, null, 2));

function valueArg(name) {
  const prefix = `${name}=`;
  const inline = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}

function latestMemberExportPath() {
  const py = String.raw`
from pathlib import Path
import json
roots = ${JSON.stringify(MEMBER_EXPORT_ROOTS)}
files = []
for root in roots:
    p = Path(root)
    if not p.exists():
        continue
    for item in p.rglob("*"):
        if item.is_file() and item.suffix.lower() in {".xlsx", ".xls", ".csv"} and "회원목록" in item.name and not item.name.startswith("~$"):
            files.append(item)
files.sort(key=lambda p: p.stat().st_mtime)
print(json.dumps(str(files[-1]) if files else ""))
`;
  const result = spawnSync(PYTHON, ["-c", py], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Failed to find member export");
  const found = JSON.parse(result.stdout || "\"\"");
  return found && existsSync(found) ? found : "";
}

function readMemberRows(filePath) {
  const py = String.raw`
from pathlib import Path
import json
import pandas as pd
source = Path(${JSON.stringify(filePath)})
if source.suffix.lower() == ".csv":
    df = pd.read_csv(source)
else:
    df = pd.read_excel(source, sheet_name=0)
df = df.where(pd.notna(df), "")
rows = []
for row in df.to_dict(orient="records"):
    rows.append({str(k): ("" if v is None else str(v).strip()) for k, v in row.items()})
print(json.dumps(rows, ensure_ascii=False))
`;
  const result = spawnSync(PYTHON, ["-c", py], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Failed to parse member export");
  return JSON.parse(result.stdout || "[]");
}

function groupRows(rows) {
  const groups = new Map();
  let skippedNoPhone = 0;
  for (const row of rows) {
    const name = cleanText(row["이름"]);
    const phone = normalizePhone(row["전화번호"]);
    if (!name || !phone) {
      skippedNoPhone += 1;
      continue;
    }
    const key = `${phone}|${normalizeName(name)}`;
    const current = groups.get(key) || { name, normalizedName: normalizeName(name), phone, rows: [] };
    current.rows.push(row);
    groups.set(key, current);
  }
  const out = [...groups.values()];
  out.skippedNoPhone = skippedNoPhone;
  return out;
}

async function loadExistingProfiles() {
  const snap = await db.collection("memberProfiles").where("studioId", "==", STUDIO_ID).get();
  const byPhone = new Map();
  for (const doc of snap.docs) {
    const data = doc.data();
    const phone = normalizePhone(data.phone || "");
    if (!phone) continue;
    const list = byPhone.get(phone) || [];
    list.push({ id: doc.id, data });
    byPhone.set(phone, list);
  }
  return byPhone;
}

async function loadExistingContacts() {
  const snap = await db.collection("memberContactIndex").where("studioId", "==", STUDIO_ID).get();
  const out = new Map();
  for (const doc of snap.docs) out.set(doc.id, doc.data());
  return out;
}

async function loadActiveStaffContacts() {
  const snap = await db
    .collection("staffs")
    .where("studioId", "==", STUDIO_ID)
    .where("active", "==", true)
    .get();
  return {
    phones: new Set(snap.docs.map((doc) => normalizePhone(doc.data().phone || "")).filter(Boolean)),
    names: new Set(snap.docs.map((doc) => normalizeName(doc.data().name || "")).filter(Boolean)),
  };
}

function buildPlans(groups, existingProfiles, existingContacts, activeStaffContacts) {
  let skippedNoActiveTicket = 0;
  let skippedAmbiguousPhone = 0;
  let skippedNoExistingProfile = 0;
  let skippedProtectedStaffContact = 0;
  let skippedNewProfileNoActiveTicket = 0;
  let skippedNewProfileTooOld = 0;
  let consultationContacts = 0;
  let skippedNoPhone = groups.skippedNoPhone || 0;
  const plans = [];
  for (const group of groups) {
    const protectedStaffContact = isProtectedStaffContact(group, activeStaffContacts);
    if (protectedStaffContact) skippedProtectedStaffContact += 1;
    const activeTickets = buildActiveTickets(group.rows);
    const ticketStatusSummary = buildTicketStatusSummary(group.rows);
    const registeredAt = parseKstTimestamp(bestDate(group.rows, "등록일"));
    const latestAttendance = bestDate(group.rows, "최근출석일");
    const email = firstNonEmpty(group.rows, "이메일");
    const gender = firstNonEmpty(group.rows, "성별");
    const birthDate = firstNonEmpty(group.rows, "생년월일");
    const contactMemo = cleanContactMemo(firstNonEmpty(group.rows, "메모"));
    const memberGrade = resolveMemberGrade(group.rows);
    const memoPreview = contactMemo.slice(0, 120);
    if (isConsultationGroup(group, activeTickets)) {
      if (protectedStaffContact) continue;
      const consultationDate = parseKstTimestamp(consultationDateText(group.rows));
      const memberId = `consultation_excel_${hash(`${group.phone}|${group.normalizedName}`).slice(0, 16)}`;
      const contactDisplayName = [group.name, "상담", compactDate(consultationDate)].filter(Boolean).join(" ");
      const contactHash = hash({
        name: group.name,
        contactDisplayName,
        contactMemo,
        phone: group.phone,
        consultationDate: consultationDate?.toMillis() || null,
        source: "studiomate_excel_consultation_v2",
      });
      const previousContact = existingContacts.get(memberId);
      const shouldQueueHomeSync =
        queueContactSync &&
        (!previousContact ||
          previousContact.contactHash !== contactHash ||
          previousContact.contactTargets?.home_archivepilates !== "synced");
      const jobId = `contact_${memberId}_home_${contactHash.slice(0, 16)}`;
      const contactIndexDoc = {
        memberId,
        studioId: STUDIO_ID,
        name: group.name,
        contactDisplayName,
        contactMemo,
        phone: group.phone,
        phoneLast4: group.phone.slice(-4),
        registeredAt: consultationDate,
        activeTicketCount: 0,
        activeTicketNames: [],
        source: "studiomate_excel_emergency",
        contactHash,
        contactTargets: {
          archivepilates_gmail: previousContact?.contactTargets?.archivepilates_gmail || "skipped",
          home_archivepilates: shouldQueueHomeSync
            ? "pending"
            : previousContact?.contactTargets?.home_archivepilates || "skipped",
        },
        homeContactResourceName: previousContact?.homeContactResourceName || "",
        lastContactSyncJobId: shouldQueueHomeSync ? jobId : previousContact?.lastContactSyncJobId || "",
        contactLastError: shouldQueueHomeSync ? null : previousContact?.contactLastError || null,
        contactUpdatedAt: previousContact?.contactUpdatedAt || null,
        syncedAt: admin.firestore.Timestamp.now(),
        updatedAt: admin.firestore.Timestamp.now(),
      };
      const contactSyncJobDoc = shouldQueueHomeSync
        ? {
            jobId,
            studioId: STUDIO_ID,
            memberId,
            memberName: group.name,
            contactDisplayName,
            contactMemo,
            memberPhone: group.phone,
            target: "home_archivepilates",
            status: "pending",
            attempts: 0,
            maxAttempts: 5,
            nextRunAt: admin.firestore.Timestamp.now(),
            lastError: null,
            sourceReason: "consultation_member_excel",
            createdAt: admin.firestore.Timestamp.now(),
            updatedAt: admin.firestore.Timestamp.now(),
          }
        : null;
      consultationContacts += 1;
      const writeContactIndex =
        !previousContact ||
        previousContact.contactHash !== contactHash ||
        shouldQueueHomeSync;
      plans.push({
        memberId,
        matchType: "consultation_excel",
        contactIndexDoc,
        writeContactIndex,
        contactSyncJobDoc,
      });
      continue;
    }
    const existing = existingProfiles.get(group.phone) || [];
    const exact = existing.filter((item) => normalizeName(item.data.name || "") === group.normalizedName);
    let memberId = "";
    let matchType = "temporary_excel_id";
    let matchedProfile = null;
    if (exact.length === 1) {
      matchedProfile = exact[0];
      memberId = exact[0].id;
      matchType = "existing";
    } else if (existing.length === 1) {
      matchedProfile = existing[0];
      memberId = existing[0].id;
      matchType = "existing";
    } else if (existing.length > 1) {
      skippedAmbiguousPhone += 1;
      continue;
    } else if (allowNewExcelProfiles) {
      if (!activeTickets.length) {
        skippedNewProfileNoActiveTicket += 1;
        continue;
      }
      memberId = `excel_${hash(`${group.phone}|${group.normalizedName}`).slice(0, 16)}`;
    } else {
      skippedNoExistingProfile += 1;
      continue;
    }
    const activeTicketsWithPreservedPayment = preserveActiveTicketPaymentMetadata(
      activeTickets,
      matchedProfile?.data?.activeTickets || [],
    );
    const instructorLessonDates =
      memberGrade === INSTRUCTOR_MEMBER_GRADE
        ? resolveInstructorLessonDates(group.rows, matchedProfile?.data?.instructorLessonDates || [])
        : [];
    const contactGroupNames = buildInstructorLessonContactGroupNames(instructorLessonDates);
    if (!activeTickets.length) skippedNoActiveTicket += 1;
    const profileDoc = {
      memberId,
      studioId: STUDIO_ID,
      name: group.name,
      normalizedName: group.normalizedName,
      phone: group.phone,
      phoneLast4: group.phone.slice(-4),
      email,
      birthDate,
      gender,
      memberGrade,
      instructorLessonDates,
      memoPreview,
      activeTicketNames: activeTicketsWithPreservedPayment.map((ticket) => ticket.name),
      activeTicketCount: activeTicketsWithPreservedPayment.length,
      activeTickets: activeTicketsWithPreservedPayment,
      ticketStatusSummary,
      isNewMember: registeredAt ? daysBetween(kstDate(registeredAt.toDate()), today) <= 3 : false,
      newMemberBasis: registeredAt ? "registered_at" : "unknown",
      registeredAt,
      sourceUpdatedAt: null,
      syncedAt: admin.firestore.Timestamp.now(),
      updatedAt: admin.firestore.Timestamp.now(),
      emergencySource: "studiomate_excel",
      emergencySourceFile: sourceFile,
      emergencyLastAttendance: latestAttendance,
    };
    profileDoc.emergencyImportHash = memberProfileImportHash(profileDoc);
    const writeProfile =
      !matchedProfile ||
      matchedProfile.data.emergencyImportHash !== profileDoc.emergencyImportHash ||
      normalizeMemberGrade(matchedProfile.data.memberGrade || "") !== memberGrade ||
      JSON.stringify(matchedProfile.data.instructorLessonDates || []) !== JSON.stringify(instructorLessonDates);
    const contactDisplayName = formatExcelMemberContactDisplayName({
      name: group.name,
      compactRegisteredAt: compactDate(registeredAt),
      memberGrade,
      activeStaff: protectedStaffContact,
    });
    const contactHash = hash({
      name: group.name,
      contactDisplayName,
      contactMemo,
      phone: group.phone,
      registeredAt: registeredAt?.toMillis() || null,
      activeTicketNames: profileDoc.activeTicketNames,
      contactGroupNames,
    });
    const previousContact = existingContacts.get(memberId);
    const shouldQueueHomeSync =
      !protectedStaffContact &&
      queueContactSync &&
      (!previousContact ||
        previousContact.contactHash !== contactHash ||
        previousContact.contactTargets?.home_archivepilates !== "synced");
    const contactTargets = {
      archivepilates_gmail: previousContact?.contactTargets?.archivepilates_gmail || "skipped",
      home_archivepilates: shouldQueueHomeSync
        ? "pending"
        : protectedStaffContact
          ? "skipped"
          : previousContact?.contactTargets?.home_archivepilates || "skipped",
    };
    const jobId = `contact_${memberId}_home_${contactHash.slice(0, 16)}`;
    const contactIndexDoc = {
      memberId,
      studioId: STUDIO_ID,
      name: group.name,
      contactDisplayName,
      contactMemo,
      memberGrade,
      contactGroupNames,
      phone: group.phone,
      phoneLast4: group.phone.slice(-4),
      registeredAt,
      activeTicketCount: activeTicketsWithPreservedPayment.length,
      activeTicketNames: profileDoc.activeTicketNames,
      source: "studiomate_excel_emergency",
      contactHash,
      contactTargets,
      homeContactResourceName: previousContact?.homeContactResourceName || "",
      lastContactSyncJobId: shouldQueueHomeSync ? jobId : previousContact?.lastContactSyncJobId || "",
      contactLastError: shouldQueueHomeSync ? null : previousContact?.contactLastError || null,
      contactUpdatedAt: previousContact?.contactUpdatedAt || null,
      syncedAt: admin.firestore.Timestamp.now(),
      updatedAt: admin.firestore.Timestamp.now(),
    };
    const writeContactIndex =
      !previousContact ||
      previousContact.contactHash !== contactHash ||
      normalizeMemberGrade(previousContact.memberGrade || "") !== memberGrade ||
      shouldQueueHomeSync;
    const contactSyncJobDoc = shouldQueueHomeSync
      ? {
          jobId,
          studioId: STUDIO_ID,
          memberId,
          memberName: group.name,
          contactDisplayName,
          contactMemo,
          contactGroupNames,
          memberPhone: group.phone,
          target: "home_archivepilates",
          status: "pending",
          attempts: 0,
          maxAttempts: 5,
          nextRunAt: admin.firestore.Timestamp.now(),
          lastError: null,
          sourceReason: profileDoc.isNewMember ? "notice_member_signup" : "member_profile_refresh",
          createdAt: admin.firestore.Timestamp.now(),
          updatedAt: admin.firestore.Timestamp.now(),
        }
      : null;
    const studiomateMemberIdLookupJobDoc =
      matchType === "temporary_excel_id"
        ? {
            jobId: `studiomate_member_id_lookup_${memberId}`,
            studioId: STUDIO_ID,
            memberId,
            memberName: group.name,
            memberPhone: group.phone,
            phoneLast4: group.phone.slice(-4),
            status: "pending",
            attempts: 0,
            maxAttempts: 5,
            source: "studiomate_excel_new_member",
            sourceFile,
            createdAt: admin.firestore.Timestamp.now(),
            updatedAt: admin.firestore.Timestamp.now(),
            lastError: null,
          }
        : null;
    plans.push({
      memberId,
      matchType,
      profileDoc,
      writeProfile,
      contactIndexDoc,
      writeContactIndex,
      contactSyncJobDoc,
      memberGrade,
      studiomateMemberIdLookupJobDoc,
    });
  }
  return {
    plans,
    skipped: {
      rowsWithoutNameOrPhone: skippedNoPhone,
      ambiguousExistingPhone: skippedAmbiguousPhone,
      noExistingProfile: skippedNoExistingProfile,
      profilesWithoutActiveTicket: skippedNoActiveTicket,
      newProfileNoActiveTicket: skippedNewProfileNoActiveTicket,
      newProfileTooOld: skippedNewProfileTooOld,
      protectedStaffContact: skippedProtectedStaffContact,
      consultationContacts,
    },
  };
}

function buildActiveTickets(rows) {
  const active = [];
  for (const row of rows) {
    const status = cleanText(row["수강권상태"]);
    if (!isUsableTicketStatus(status)) continue;
    const name = cleanText(row["수강권명"]);
    if (!name) continue;
    const expiresAt = parseKstTimestamp(row["수강권종료일"]);
    const availableFrom = parseKstTimestamp(row["수강권시작일"]);
    const paymentAt = parseKstTimestamp(row["결제일시"]);
    const remainingCount = nullableNumber(row["잔여횟수"]);
    if (expiresAt && kstDate(expiresAt.toDate()) < today) continue;
    if (remainingCount != null && Number.isFinite(Number(remainingCount)) && Number(remainingCount) <= 0) continue;
    active.push({
      userTicketId: "",
      ticketId: "",
      name,
      remainingCount,
      usableCount: nullableNumber(row["예약가능횟수"]),
      maxCount: nullableNumber(row["전체횟수"]),
      availableFrom,
      expiresAt,
      expiryLevel: ticketExpiryLevel(expiresAt),
      status,
      classType: cleanText(row["수강권종류"]),
      paymentAmount: moneyValue(row["결제금액"]),
      paymentAt,
      paymentMethod: cleanText(row["결제방법"]),
      paymentType: cleanText(row["결제구분"]),
    });
  }
  const byKey = new Map();
  for (const ticket of active) {
    const key = `${ticket.name}|${ticket.expiresAt?.toMillis() || ""}|${ticket.remainingCount ?? ""}`;
    byKey.set(key, ticket);
  }
  return [...byKey.values()].sort(
    (a, b) =>
      (a.expiresAt?.toMillis() || Number.MAX_SAFE_INTEGER) - (b.expiresAt?.toMillis() || Number.MAX_SAFE_INTEGER) ||
      memberTicketSortKey(a).localeCompare(memberTicketSortKey(b)),
  );
}

function buildTicketStatusSummary(rows) {
  const holdingTickets = [];
  for (const row of rows) {
    const status = cleanText(row["수강권상태"]);
    const name = cleanText(row["수강권명"]);
    if (!name || !isHoldingTicketStatus(status)) continue;
    holdingTickets.push({
      name,
      status,
      availableFrom: parseKstTimestamp(row["수강권시작일"]),
      expiresAt: parseKstTimestamp(row["수강권종료일"]),
      updatedAtText: cleanText(row["수강권최종수정일"]),
    });
  }
  return {
    hasHoldingTicket: holdingTickets.length > 0,
    holdingTicketCount: holdingTickets.length,
    holdingTickets: holdingTickets.sort((a, b) => memberTicketSortKey(a).localeCompare(memberTicketSortKey(b))),
  };
}

function preserveActiveTicketPaymentMetadata(activeTickets, previousTickets = []) {
  if (!activeTickets.length || !previousTickets.length) return activeTickets;
  const previousByStrictKey = new Map(previousTickets.map((ticket) => [activeTicketPaymentKey(ticket, true), ticket]));
  const previousByLooseKey = new Map(previousTickets.map((ticket) => [activeTicketPaymentKey(ticket, false), ticket]));
  return activeTickets.map((ticket) => {
    if (hasPaymentMetadata(ticket)) return ticket;
    const previous = previousByStrictKey.get(activeTicketPaymentKey(ticket, true)) || previousByLooseKey.get(activeTicketPaymentKey(ticket, false));
    if (!previous || !hasPaymentMetadata(previous)) return ticket;
    return {
      ...ticket,
      paymentAmount: moneyValue(ticket.paymentAmount) || moneyValue(previous.paymentAmount ?? previous.amountTotal ?? previous.price),
      paymentAt: ticket.paymentAt || previous.paymentAt || previous.paymentDate || previous.purchasedAt || null,
      paymentMethod: ticket.paymentMethod || previous.paymentMethod || "",
      paymentType: ticket.paymentType || previous.paymentType || previous.category || "",
      purchaseId: ticket.purchaseId || previous.purchaseId || "",
    };
  });
}

function activeTicketPaymentKey(ticket, strict) {
  return [
    normalizeName(ticket.name || ticket.ticketName || ""),
    cleanText(ticket.classType || ticket.lessonType || ""),
    strict ? timestampKey(ticket.availableFrom || ticket.startDate || ticket.issuedAt) : "",
    timestampKey(ticket.expiresAt || ticket.endDate || ticket.expireAt),
    strict ? nullableNumber(ticket.maxCount ?? ticket.totalCount ?? ticket.usableCount) ?? "" : "",
  ].join("|");
}

function hasPaymentMetadata(ticket) {
  return Boolean(
    moneyValue(ticket.paymentAmount ?? ticket.amountTotal ?? ticket.price) ||
      ticket.paymentAt ||
      ticket.paymentDate ||
      ticket.purchasedAt ||
      ticket.paymentMethod ||
      ticket.paymentType ||
      ticket.category,
  );
}

function timestampKey(value) {
  if (!value) return "";
  if (typeof value.toDate === "function") return compactDate(value);
  if (typeof value === "object" && typeof value.seconds === "number") return compactDate(admin.firestore.Timestamp.fromMillis(value.seconds * 1000));
  const parsed = parseKstTimestamp(value);
  return parsed ? compactDate(parsed) : cleanText(value).slice(0, 10);
}

function isHoldingTicketStatus(status) {
  return /정지|중지|홀딩/.test(cleanText(status));
}

async function applyPlans(plans) {
  let batch = db.batch();
  let count = 0;
  for (const plan of plans) {
    if (plan.profileDoc && plan.writeProfile) {
      batch.set(db.collection("memberProfiles").doc(plan.memberId), plan.profileDoc, { merge: true });
      count += 1;
    }
    if (plan.writeContactIndex) {
      batch.set(db.collection("memberContactIndex").doc(plan.memberId), plan.contactIndexDoc, { merge: true });
      count += 1;
    }
    if (plan.contactSyncJobDoc) {
      batch.set(db.collection("contactSyncJobs").doc(plan.contactSyncJobDoc.jobId), plan.contactSyncJobDoc, {
        merge: true,
      });
      count += 1;
    }
    if (plan.studiomateMemberIdLookupJobDoc) {
      batch.set(
        db.collection("studiomateMemberIdLookupJobs").doc(plan.studiomateMemberIdLookupJobDoc.jobId),
        plan.studiomateMemberIdLookupJobDoc,
        { merge: true },
      );
      count += 1;
    }
    if (count >= 450) {
      await batch.commit();
      batch = db.batch();
      count = 0;
    }
  }
  if (count) await batch.commit();
}

function memberProfileImportHash(profile) {
  return hash({
    memberId: profile.memberId,
    studioId: profile.studioId,
    name: profile.name,
    normalizedName: profile.normalizedName,
    phone: profile.phone,
    email: profile.email,
    birthDate: profile.birthDate,
    gender: profile.gender,
    memoPreview: profile.memoPreview,
    activeTicketNames: profile.activeTicketNames,
    activeTicketCount: profile.activeTicketCount,
    activeTickets: (profile.activeTickets || []).map((ticket) => ({
      userTicketId: ticket.userTicketId || "",
      ticketId: ticket.ticketId || "",
      name: ticket.name || "",
      remainingCount: ticket.remainingCount ?? null,
      usableCount: ticket.usableCount ?? null,
      maxCount: ticket.maxCount ?? null,
      availableFrom: timestampKey(ticket.availableFrom),
      expiresAt: timestampKey(ticket.expiresAt),
      expiryLevel: ticket.expiryLevel || "",
      status: ticket.status || "",
      classType: ticket.classType || "",
      paymentAmount: ticket.paymentAmount || 0,
      paymentAt: timestampKey(ticket.paymentAt),
      paymentMethod: ticket.paymentMethod || "",
      paymentType: ticket.paymentType || "",
      purchaseId: ticket.purchaseId || "",
    })),
    ticketStatusSummary: {
      hasHoldingTicket: Boolean(profile.ticketStatusSummary?.hasHoldingTicket),
      holdingTicketCount: Number(profile.ticketStatusSummary?.holdingTicketCount || 0),
      holdingTickets: (profile.ticketStatusSummary?.holdingTickets || []).map((ticket) => ({
        name: ticket.name || "",
        status: ticket.status || "",
        availableFrom: timestampKey(ticket.availableFrom),
        expiresAt: timestampKey(ticket.expiresAt),
        updatedAtText: ticket.updatedAtText || "",
      })),
    },
    isNewMember: Boolean(profile.isNewMember),
    newMemberBasis: profile.newMemberBasis || "",
    registeredAt: timestampKey(profile.registeredAt),
    emergencyLastAttendance: profile.emergencyLastAttendance || "",
  });
}

function memberTicketSortKey(ticket) {
  return [
    ticket.name || "",
    ticket.status || "",
    ticket.classType || "",
    timestampKey(ticket.availableFrom),
    timestampKey(ticket.expiresAt),
    ticket.remainingCount ?? "",
    ticket.maxCount ?? "",
  ].join("|");
}

function isUsableTicketStatus(status) {
  if (!status) return false;
  if (/만료|환불|취소|정지|양도/.test(status)) return false;
  return /사용|이용|정상|예정/.test(status);
}

function isConsultationGroup(group, activeTickets) {
  if (activeTickets.length) return false;
  return group.rows.some((row) => cleanText(row["등급"]) === "상담회원");
}

function consultationDateText(rows) {
  const memoDate = rows.map((row) => consultationDateFromMemo(row["메모"])).find(Boolean);
  return memoDate || bestDate(rows, "등록일");
}

function consultationDateFromMemo(value) {
  const text = cleanText(value);
  const bracketDate = text.match(/\[(20\d{2}[-.]\d{1,2}[-.]\d{1,2})\]\[[^\]]*상담[^\]]*\]/);
  if (bracketDate) return bracketDate[1];
  const plainDate = text.match(/(20\d{2}[-.]\d{1,2}[-.]\d{1,2}).{0,20}상담|상담.{0,20}(20\d{2}[-.]\d{1,2}[-.]\d{1,2})/);
  return plainDate?.[1] || plainDate?.[2] || "";
}

function parseKstTimestamp(value) {
  const text = cleanText(value);
  if (!text) return null;
  const normalized = text.replace(/\./g, "-").replace(/\s+/g, "");
  const match = normalized.match(/^(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (!match) return null;
  const [, y, m, d] = match;
  return admin.firestore.Timestamp.fromDate(new Date(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T00:00:00+09:00`));
}

function ticketExpiryLevel(expiresAt) {
  if (!expiresAt) return "unknown";
  const days = daysBetween(today, kstDate(expiresAt.toDate()));
  if (days < 0) return "expired";
  if (days <= 14) return "soon";
  return "normal";
}

function daysBetween(start, end) {
  return Math.round((new Date(`${end}T00:00:00+09:00`).getTime() - new Date(`${start}T00:00:00+09:00`).getTime()) / 86400000);
}

function kstDate(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function compactDate(timestamp) {
  if (!timestamp) return "";
  return kstDate(timestamp.toDate()).replace(/^20/, "").replaceAll("-", "");
}

function firstNonEmpty(rows, key) {
  for (const row of rows) {
    const value = cleanText(row[key]);
    if (value) return value;
  }
  return "";
}

function bestDate(rows, key) {
  return rows.map((row) => cleanText(row[key])).filter(Boolean).sort().at(-1) || "";
}

function cleanText(value) {
  return String(value ?? "").trim();
}

function cleanContactMemo(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 1000);
}

function normalizeName(value) {
  return cleanText(value).replace(/\s+/g, "").toLowerCase();
}

function normalizePhone(value) {
  let digits = cleanText(value).replace(/\D+/g, "");
  if (digits.startsWith("82") && digits.length >= 11) digits = `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith("10")) digits = `0${digits}`;
  if (digits.length % 2 === 0) {
    const half = digits.length / 2;
    if (digits.slice(0, half) === digits.slice(half)) digits = digits.slice(0, half);
  }
  return digits;
}

function isProtectedStaffContact(input, activeStaffContacts) {
  const phone = normalizePhone(input.phone || "");
  const name = normalizeName(input.name || "");
  if (activeStaffContacts) {
    if (phone) return activeStaffContacts.phones.has(phone);
    return Boolean(name && activeStaffContacts.names.has(name));
  }
  if (phone) return PROTECTED_STAFF_CONTACTS.some((contact) => phone === contact.phone);
  if (!name) return false;
  return PROTECTED_STAFF_CONTACTS.some((contact) => name === normalizeName(contact.name));
}

function nullableNumber(value) {
  const cleaned = cleanText(value).replace(/,/g, "");
  if (!cleaned) return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

function moneyValue(value) {
  const cleaned = cleanText(value).replace(/[^0-9.-]+/g, "");
  if (!cleaned) return 0;
  const number = Number(cleaned);
  return Number.isFinite(number) ? Math.round(number) : 0;
}

function hash(value) {
  return createHash("sha256").update(typeof value === "string" ? value : stableStringify(value)).digest("hex");
}

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}
