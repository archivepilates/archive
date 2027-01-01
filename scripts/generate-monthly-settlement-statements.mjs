#!/usr/bin/env node
import { archiveAutomationRoot } from "./lib/archive-automation-paths.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import XLSX from "xlsx";
import { googleAccessToken, sheetsRequest } from "./dashboard-export-utils.mjs";
import {
  calculateSplitCompensation,
  readRegularCompensationCarryForward,
} from "./lib/monthly-settlement-compensation.mjs";
import {
  assertSettlementRateCoverage,
  requireGroupRates,
  requirePrivateRate,
} from "./lib/monthly-settlement-rate-policy.mjs";
import { summarizeCurrentSettlementOperation } from "./lib/monthly-settlement-operation.mjs";
import { dedupeSettlementSourceRows } from "./lib/monthly-settlement-source.mjs";
import { readSettlementSheetPointerFile, loadCanonicalSettlementReferences } from "./lib/monthly-settlement-reference-reader.mjs";
import { prepareMonthlySettlementFinalization, applyMonthlySettlementFinalization } from "./lib/monthly-settlement-finalization.mjs";
import { settlementLogoDataUrl, settlementRecipientCss } from "./lib/settlement-recipient-template.mjs";
import {
  PAYROLL_TERMS, readSettlementRegularGross, renderInlinePayrollStatement, renderStandardPayrollDocument,
  settlementInlineStatementsCss,
} from "./lib/settlement-payroll-presentation.mjs";
import { buildSettlementClassCounts, reconcileSettlementClassCounts, settlementClassCountPresentation } from "./lib/settlement-class-counts.mjs";
import { buildSettlementPayoutIndex, readSettlementPayoutComponents, renderSettlementPayoutIndex, settlementPayoutIndexCss, PAYOUT_EXCLUDED_OWNER_NAME } from "./lib/settlement-payout-index.mjs";

const HOME = os.homedir();
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUTOMATION_REPORT_SCRIPT = path.join(REPO_ROOT, "firebase/kangsain-functions/macmini-studiomate/send-automation-report.mjs");
const DEFAULT_ROOT = path.join(
  HOME,
  "Library/CloudStorage/GoogleDrive-home@archivepilates.com/내 드라이브/아카이브필라테스/아카이브필라테스/03_재무_대출_정산/아카이브 월말정산",
);
const DEFAULT_BACKUP_ROOT = path.join(HOME, "Library/CloudStorage/GoogleDrive-home@archivepilates.com/내 드라이브/아카이브 정산/월별정산백업");
const DEFAULT_SETTLEMENT_DRIVE_ROOT = path.dirname(DEFAULT_BACKUP_ROOT);
const DEFAULT_CREDENTIALS = path.join(archiveAutomationRoot(HOME), "secrets/google/archive-codex-operator.json");
const args = parseArgs(process.argv.slice(2));
const ym = String(args.month || previousMonthYyyyMm());
const rootDir = expandHome(String(args.root || process.env.ARCHIVE_MONTHLY_SETTLEMENT_ROOT || DEFAULT_ROOT));
const backupRoot = expandHome(String(args["backup-root"] || process.env.ARCHIVE_SETTLEMENT_BACKUP_ROOT || DEFAULT_BACKUP_ROOT));
const settlementDriveRoot = expandHome(String(args["settlement-drive-root"] || process.env.ARCHIVE_SETTLEMENT_DRIVE_ROOT || DEFAULT_SETTLEMENT_DRIVE_ROOT));
const credentialsPath = expandHome(String(args.credentials || process.env.GOOGLE_APPLICATION_CREDENTIALS || DEFAULT_CREDENTIALS));
const delegatedUser = String(args["delegated-user"] || process.env.GOOGLE_DELEGATED_USER || "home@archivepilates.com");
const targetDir = path.join(rootDir, ym);
const statementXlsx = path.join(targetDir, `아카이브 정산명세서 ${ym}.xlsx`);
const settlementXlsx = path.join(targetDir, `아카이브 정산 ${ym}.xlsx`);
const apply = Boolean(args.apply);
const rebuildFromRaw = Boolean(args["rebuild-from-raw"]);
const reportedFailures = new Set([
  "MISSING_SETTLEMENT_RATE", "SETTLEMENT_REFERENCE_UNAVAILABLE", "SETTLEMENT_REFERENCE_LAYOUT",
  "SETTLEMENT_REGULAR_PAYROLL_REVIEW_REQUIRED",
]);

main().catch(async (error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  if (apply && reportedFailures.has(error?.code)) {
    try {
      sendSettlementFailureReport(error);
    } catch (reportError) {
      console.error(`보수기준 누락 실패 메일 전송 실패: ${reportError.message}`);
    }
  }
  process.exitCode = 1;
});

async function main() {
  // Corrected actual-payroll artifacts must never enter the legacy raw-data rebuild.
  if (args["finalize-reviewed"]) {
    if (rebuildFromRaw) throw new Error("finalization_cannot_rebuild_payroll");
    const evidencePath = expandHome(String(args["finalize-reviewed"]));
    const stat = lstatSync(evidencePath);
    if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) || stat.uid !== process.getuid())
      throw new Error("private_finalization_evidence_required");
    const evidenceBytes = readFileSync(evidencePath);
    const evidenceHash = createHash("sha256").update(evidenceBytes).digest("hex");
    if (evidenceHash !== args["finalization-evidence-sha256"]) throw new Error("finalization_evidence_hash_mismatch");
    const options = JSON.parse(evidenceBytes);
    if (options.month !== ym || path.resolve(options.reviewDirectory) !== path.resolve(targetDir))
      throw new Error("finalization_target_mismatch");
    const plan = apply ? applyMonthlySettlementFinalization(options, {
      expectedPlanSha256: args["expected-finalization-plan"], intentPath: args["finalization-intent"],
    }) : prepareMonthlySettlementFinalization(options);
    console.log(JSON.stringify({ ok: true, mode: apply ? "verified_artifact_finalization" : "plan",
      month: ym, planSha256: plan.planSha256, checks: plan.checks,
      outputCount: plan.outputs.length, state: plan.state || "prepared", payrollPaid: false, staffSent: false }, null, 2));
    return;
  }
  const reviewIndex = path.join(targetDir, `아카이브 정산명세서 ${ym}_INDEX_검토본.html`);
  const canonicalIndex = path.join(targetDir, `아카이브 정산명세서 ${ym}_INDEX.html`);
  const reviewStatement = path.join(targetDir, `아카이브 정산명세서 ${ym}_검토본.xlsx`);
  const archivedStatement = path.join(rootDir, '정산 근거보관', ym, `아카이브 정산명세서 ${ym}.xlsx`);
  if (existsSync(canonicalIndex) && existsSync(archivedStatement))
    throw new Error('archived_finalization_legacy_overwrite_forbidden');
  if ([reviewIndex, canonicalIndex, reviewStatement, statementXlsx].every(existsSync) &&
    readFileSync(reviewIndex).equals(readFileSync(canonicalIndex)) &&
    readFileSync(reviewStatement).equals(readFileSync(statementXlsx)))
    throw new Error("reviewed_finalization_legacy_overwrite_forbidden");
  if (existsSync(statementXlsx)) readStatementWorkbook(statementXlsx, ym);
  if (rebuildFromRaw || !existsSync(statementXlsx)) checkPreviousReviewedPayroll(rootDir, shiftYyyyMm(ym, -1));
  mkdirSync(targetDir, { recursive: true });
  await ensureInputWorkbooks();
  const statement = readStatementWorkbook(statementXlsx, ym);
  const lessonSource = findMonthlySourceFile('수업매출원본데이터', '수업매출_현황', monthDateRange(ym));
  if (!lessonSource) throw new Error('SETTLEMENT_CLASS_COUNTS_SOURCE_MISSING');
  const classCounts = buildSettlementClassCounts(readWorkbookObjects(lessonSource).map(row => mapRawLessonRow(row, path.basename(lessonSource))), ym);
  for (const instructor of statement.instructors)
    instructor.classCounts = reconcileSettlementClassCounts(classCounts.get(instructor.name), instructor);
  const previous = readPreviousSummary(rootDir, ym);
  const operation = existsSync(settlementXlsx) ? readOperationWorkbook(settlementXlsx) : null;
  const summary = buildSummary(statement.instructors, previous?.totalPayout || 0, operation);
  summary.groupTotal = statement.instructors.reduce((sum, row) => sum + row.classCounts.totalGroupSessions, 0);
  summary.privateTotal = statement.instructors.reduce((sum, row) => sum + row.classCounts.privateSessions, 0);
  summary.totalClassCount = summary.groupTotal + summary.privateTotal;
  summary.ordinaryGroupTotal = statement.instructors.reduce((sum, row) => sum + row.classCounts.groupSessions, 0);
  summary.lessonTotal = statement.instructors.reduce((sum, row) => sum + row.classCounts.lessonSessions, 0);
  summary.privateSettlementUnits = statement.instructors.reduce((sum, row) => sum + row.classCounts.privateSettlementUnits, 0);
  const payoutIndex = buildSettlementPayoutIndex(statement.instructors, ym);
  const generatedAt = new Date();
  // Optional private HR input; never infer employment from a first lesson or a payout.
  const privateDates = path.join(archiveAutomationRoot(HOME), 'secrets', 'payroll-hire-dates.json');
  const datesFile = process.env.ARCHIVE_PAYROLL_HIRE_DATES_FILE ||
    (rootDir === DEFAULT_ROOT && existsSync(privateDates) ? privateDates : null);
  const dates = new Map();
  if (datesFile) {
    const info = lstatSync(datesFile);
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0)
      throw new Error('UNSAFE_PAYROLL_HIRE_DATES');
    for (const { name, hireDate } of JSON.parse(readFileSync(datesFile, 'utf8'))) {
      const key = clean(name).normalize('NFC');
      if (!key || dates.has(key) || typeof hireDate !== 'string' || !/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(hireDate)
        || !Number.isFinite(Date.parse(hireDate)) || new Date(hireDate).toISOString().slice(0, 10) !== hireDate)
        throw new Error('INVALID_PAYROLL_HIRE_DATE');
      dates.set(key, hireDate);
    }
  }
  const files = statement.instructors.map((instructor) => {
    const document = instructorPayrollDocument({ ym, instructor, generatedAt });
    const key = clean(instructor.name).normalize('NFC');
    const hireDate = dates.get(key);
    if (hireDate && hireDate.slice(0, 7).replace('-', '') <= ym) {
      if (statement.instructors.filter(i => clean(i.name).normalize('NFC') === key).length !== 1)
        throw new Error('AMBIGUOUS_PAYROLL_HIRE_DATE');
      document.hireDate = hireDate;
    } else if (document.regularRows?.length) document.hireDate = '확인 필요';
    const fileName = `아카이브 정산명세서 ${ym} ${instructor.name}.html`;
    return {
      fileName, html: renderStandardPayrollDocument(document),
      detail: renderInlinePayrollStatement(document, { excludedOwner: instructor.name.normalize('NFC') === PAYOUT_EXCLUDED_OWNER_NAME }),
    };
  });
  const indexHtml = renderIndexHtml({ ym, summary, files, payoutIndex, generatedAt });
  const indexPath = path.join(targetDir, `아카이브 정산명세서 ${ym}_INDEX.html`);
  if (apply) {
    for (const { fileName, html } of files) writeFileSync(path.join(targetDir, fileName), html);
    writeFileSync(indexPath, indexHtml);
  }

  const result = {
    ok: true,
    mode: apply ? "apply" : "dry-run",
    month: ym,
    rebuildFromRaw,
    targetDir,
    statementXlsx,
    settlementXlsx: existsSync(settlementXlsx) ? settlementXlsx : "",
    indexPath,
    instructorFiles: files.length,
    summary,
  };
  console.log(JSON.stringify(result, null, 2));
}

function checkPreviousReviewedPayroll(root, previousMonth) {
  const filename = `아카이브 정산명세서 ${previousMonth}.xlsx`;
  for (const dir of [path.join(root, previousMonth), path.join(root, "정산 근거보관", previousMonth)]) {
    const file = path.join(dir, filename);
    if (!existsSync(file)) continue;
    const wb = XLSX.readFile(file, { bookSheets: true });
    if ((wb.SheetNames || []).includes("근로급여산정")) {
      throw Object.assign(new Error("Reviewed payroll requires a current, verified statement rather than legacy carry-forward."), {
        code: "SETTLEMENT_REGULAR_PAYROLL_REVIEW_REQUIRED",
      });
    }
  }
}

async function ensureInputWorkbooks() {
  if (rebuildFromRaw) {
    if (!apply) throw new Error("--rebuild-from-raw는 --apply와 함께 사용해야 합니다.");
    await createSettlementWorkbookFromRaw(settlementXlsx);
    createStatementWorkbookFromSettlement(settlementXlsx, statementXlsx);
    return;
  }

  if (!existsSync(settlementXlsx)) {
    await exportSettlementBackupWorkbook(settlementXlsx);
  }

  await validateSettlementWorkbookRateCoverage(settlementXlsx);

  if (!existsSync(statementXlsx)) {
    createStatementWorkbookFromSettlement(settlementXlsx, statementXlsx);
  }
}

async function exportSettlementBackupWorkbook(outputPath) {
  const gsheetPath = path.join(backupRoot, `아카이브 정산_${yyyyMmHyphen(ym)}.gsheet`);
  if (!existsSync(gsheetPath)) {
    console.warn(`월별정산백업 파일이 없어 수업매출원본데이터에서 정산 workbook을 생성합니다: ${gsheetPath}`);
    await createSettlementWorkbookFromRaw(outputPath);
    return;
  }

  const docId = await readSettlementSheetPointerFile(gsheetPath);

  const token = await googleAccessToken({
    credentialsPath,
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    delegatedUser,
  });
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(docId)}/export?mimeType=${encodeURIComponent(
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  )}`;
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`정산 백업 export 실패 (${response.status}): ${await response.text()}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  writeFileSync(outputPath, buffer);
}

async function createSettlementWorkbookFromRaw(outputPath) {
  const range = monthDateRange(ym);
  const lessonSource = findMonthlySourceFile("수업매출원본데이터", "수업매출_현황", range);
  if (!lessonSource) {
    throw new Error(`수업매출원본데이터에서 ${range.start}~${range.end} 원본 엑셀을 찾을 수 없습니다.`);
  }

  const refs = await loadReferenceTables();
  const mappedRows = readWorkbookObjects(lessonSource).map((row) => mapRawLessonRow(row, path.basename(lessonSource)));
  const deduped = dedupeSettlementSourceRows(mappedRows);
  const rawRows = deduped.rows;
  if (deduped.removedCount) {
    console.warn(`정산 원천의 완전 중복 ${deduped.removedCount}행을 제외하고 원천중복검수 시트에 기록합니다.`);
  }
  assertSettlementRateCoverage(rawRows, refs);
  const auxRows = buildAuxRows(rawRows, refs);
  const payroll = buildPayrollRows(auxRows, refs);
  const report = buildMonthlyReportRows(auxRows, payroll.rows);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildRawSheetRows(rawRows)), "Sheet1");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildSessionSheetRows(payroll.groupSessions)), "Sheet2");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildLegacySummarySheetRows(payroll, report)), "Sheet3");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildAuxSheetRows(auxRows)), "정산보조");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildPayrollSheetRows(payroll.rows)), "정산대장");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildReportSheetRows(report)), "월간리포트");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildDuplicateAuditSheetRows(deduped.duplicates)), "원천중복검수");
  XLSX.writeFile(wb, outputPath);
}

async function loadReferenceTables() {
  const token = googleAccessToken({
    credentialsPath,
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    delegatedUser,
  });
  const reference = await loadCanonicalSettlementReferences(async (id, range) => readSheetValues(await token, id, range));
  const priceMap = {};
  const groupMap = {};
  const privateMap = {};

  for (const row of reference.deduction) {
    const ticketName = clean(row[1]);
    if (ticketName) priceMap[ticketName] = money(row[2]);
  }
  for (const row of reference.group) {
    const name = clean(row[0]);
    if (name) groupMap[name] = row.slice(1).map(number);
  }
  for (const row of reference.private) {
    const name = clean(row[0]);
    if (name) privateMap[name] = number(row[1]);
  }

  return { priceMap, groupMap, privateMap };
}

async function validateSettlementWorkbookRateCoverage(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: true });
  const auxSheet = wb.Sheets["정산보조"];
  const sourceSheet = wb.Sheets["Sheet1"];
  const sourceRows = auxSheet
    ? XLSX.utils.sheet_to_json(auxSheet, { defval: "" }).map((row) => ({
      instructorName: clean(row["강사명"]),
      finalType: clean(row["최종수업구분"]),
    }))
    : sourceSheet
      ? XLSX.utils.sheet_to_json(sourceSheet, { defval: "" }).map((row) => mapRawLessonRow(row, path.basename(filePath)))
      : [];
  if (!sourceRows.length) throw new Error(`정산 보수기준 검증용 원천 시트를 찾을 수 없습니다: ${filePath}`);
  assertSettlementRateCoverage(sourceRows, await loadReferenceTables());
}

async function readSheetValues(token, spreadsheetId, range) {
  const result = await sheetsRequest(token, "GET", `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`);
  return result.values || [];
}

function sendSettlementFailureReport(error) {
  const missing = Array.isArray(error.missing) ? error.missing : [];
  const details = missing.map((item) => `- ${item.instructorName}: ${item.rateType} 탭 기준 없음`);
  const payrollReview = error.code === "SETTLEMENT_REGULAR_PAYROLL_REVIEW_REQUIRED";
  const referenceFailure = /^SETTLEMENT_REFERENCE_/.test(error.code);
  const title = payrollReview ? "정규직 급여 검토 필요" : referenceFailure ? "정산 기준표 조회 실패" : "강사 보수기준 누락";
  const next = payrollReview ? "이번 달 급여 원본과 프리랜서 배분을 확인한 검토본이 필요합니다." :
    referenceFailure ? "기존 정산 계정으로 공식 시트와 열을 읽을 수 있는지 확인합니다." : "공식 보수기준표의 해당 탭에서 누락 강사 기준을 확인합니다.";
  const result = spawnSync(process.execPath, [AUTOMATION_REPORT_SCRIPT], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      AUTOMATION_REPORT_SUBJECT: `[월말정산][${payrollReview ? "확인필요" : "실패"}] ${title} · ${ym}`,
      AUTOMATION_REPORT_BODY: [
        "주체: ARCHIVE CORE / 월말 정산 자동화",
        `결론: ${title}. 정산 생성을 중단했습니다.`,
        "",
        "핵심:",
        ...details,
        "- 추정 요율이나 기본값은 적용하지 않았습니다.",
        "",
        `실패 분류: ${error.code}`,
        "주의: 정산 파일은 갱신되지 않았습니다.",
        `다음: ${next}`,
      ].join("\n"),
      AUTOMATION_REPORT_FROM: "home@archivepilates.com",
      AUTOMATION_REPORT_TO: "home@archivepilates.com",
      AUTOMATION_REPORT_LABEL: payrollReview ? "자동화 확인필요" : "자동화 실패",
    },
  });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || "실패 메일 전송 오류").trim());
  }
}

function findMonthlySourceFile(dirName, prefix, range) {
  const dir = path.join(settlementDriveRoot, dirName);
  if (!existsSync(dir)) return "";
  const expected = `${prefix}${range.start}~${range.end}.xlsx`;
  const exact = path.join(dir, expected);
  if (existsSync(exact)) return exact;
  const candidates = readdirSync(dir)
    .filter((name) => name.endsWith(".xlsx") && normalizeFileName(name).includes(normalizeFileName(prefix)) && name.includes(`${range.start}~${range.end}`))
    .map((name) => path.join(dir, name));
  return candidates[0] || "";
}

function readWorkbookObjects(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: true });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { defval: "" });
}

function mapRawLessonRow(row, sourceFileName) {
  const ticketName = clean(row["수강권명"]);
  const classDate = normalizeDate(row["날짜"]);
  const classTime = normalizeTime(row["수업시작"]);
  const instructorName = clean(row["수업 강사"] || row["강사"]);
  return {
    sourceFileName,
    classId: clean(row.classId),
    classDate,
    weekday: clean(row["요일"]) || getWeekdayKorean(classDate),
    classTime,
    endTime: normalizeTime(row["수업종료"]),
    memberName: clean(row["회원명"]),
    instructorName,
    originalType: clean(row["수업"]),
    finalType: ticketName.includes("강사레슨") ? "강사레슨" : clean(row["수업"]),
    ticketName,
    attendance: clean(row["출결"]),
    revenue: money(row["차감 금액"] || row["차감금액"]),
    sessionKey: `${classDate}_${classTime}_${instructorName}`,
  };
}

function buildAuxRows(rawRows, refs) {
  return rawRows.map((row) => {
    const attendanceFlag = row.attendance === "출석" ? 1 : 0;
    const settlementCount = settlementCountForAttendance(row.attendance);
    const baseRevenue = row.revenue > 0 ? row.revenue : refs.priceMap[row.ticketName] || 0;
    const settlementRevenue = baseRevenue * settlementCount;
    let appliedRate = 0;
    let linePay = 0;
    if (row.finalType === "프라이빗") {
      appliedRate = requirePrivateRate(refs.privateMap, row.instructorName);
      linePay = settlementCount ? (settlementRevenue / 1.1) * appliedRate : 0;
    } else if (row.finalType === "강사레슨") {
      appliedRate = requirePrivateRate(refs.privateMap, row.instructorName);
      linePay = settlementCount ? (settlementRevenue / 1.1) * appliedRate : 0;
    }
    return {
      ...row,
      attendanceFlag,
      settlementCount,
      settlementRevenue,
      appliedRate,
      linePay: Math.round(linePay),
    };
  });
}

function buildPayrollRows(auxRows, refs) {
  const byInstructor = new Map();
  const groupSessions = new Map();
  const lessonSessions = new Map();

  for (const row of auxRows) {
    if (!row.instructorName) continue;
    if (!byInstructor.has(row.instructorName)) {
      byInstructor.set(row.instructorName, {
        name: row.instructorName,
        groupCount: 0,
        privateCount: 0,
        lessonCount: 0,
        groupPay: 0,
        privatePay: 0,
        lessonPay: 0,
        groupRevenue: 0,
        privateRevenue: 0,
        lessonRevenue: 0,
      });
    }
    const instructor = byInstructor.get(row.instructorName);
    if (row.finalType === "그룹") {
      if (!groupSessions.has(row.sessionKey)) {
        groupSessions.set(row.sessionKey, { instructorName: row.instructorName, weekday: row.weekday, classTime: row.classTime, booked: 0, attended: 0, revenue: 0 });
      }
      const session = groupSessions.get(row.sessionKey);
      session.booked += 1;
      if (row.attendanceFlag) {
        session.attended += 1;
        session.revenue += row.settlementRevenue;
      }
      continue;
    }
    if (row.finalType === "프라이빗") {
      if (!row.settlementCount) continue;
      instructor.privateCount += row.settlementCount;
      instructor.privateRevenue += row.settlementRevenue;
      instructor.privatePay += row.linePay;
      continue;
    }
    if (row.finalType === "강사레슨") {
      if (!lessonSessions.has(row.sessionKey)) {
        lessonSessions.set(row.sessionKey, { instructorName: row.instructorName, attended: 0, revenue: 0, pay: 0 });
      }
      if (!row.settlementCount) continue;
      const session = lessonSessions.get(row.sessionKey);
      session.attended += row.settlementCount;
      session.revenue += row.settlementRevenue;
      session.pay += row.linePay;
    }
  }

  for (const session of groupSessions.values()) {
    const instructor = byInstructor.get(session.instructorName);
    instructor.groupCount += 1;
    instructor.groupRevenue += session.revenue;
    const rates = requireGroupRates(refs.groupMap, session.instructorName);
    instructor.groupPay += Math.round(rates[session.attended] ?? rates[rates.length - 1] ?? 0);
  }

  for (const session of lessonSessions.values()) {
    if (session.attended <= 0) continue;
    const instructor = byInstructor.get(session.instructorName);
    instructor.lessonCount += 1;
    instructor.lessonRevenue += session.revenue;
    instructor.lessonPay += session.pay;
  }

  const rows = [...byInstructor.values()].sort((a, b) => a.name.localeCompare(b.name, "ko")).map((row, index) => {
    const totalRevenue = Math.round(row.groupRevenue + row.privateRevenue + row.lessonRevenue);
    const totalPay = Math.round(row.groupPay + row.privatePay + row.lessonPay);
    const withholding = Math.floor(totalPay * 0.033);
    return {
      no: index + 1,
      name: row.name,
      groupCount: row.groupCount,
      privateCount: row.privateCount,
      lessonCount: row.lessonCount,
      groupPay: Math.round(row.groupPay),
      privatePay: Math.round(row.privatePay),
      lessonPay: Math.round(row.lessonPay),
      totalPay,
      withholding,
      netPay: totalPay - withholding,
      totalRevenue,
      marginRate: totalRevenue > 0 ? (totalRevenue - totalPay) / totalRevenue : 0,
      groupRevenue: Math.round(row.groupRevenue),
      privateRevenue: Math.round(row.privateRevenue),
      lessonRevenue: Math.round(row.lessonRevenue),
    };
  });

  return { rows, groupSessions, lessonSessions };
}

function buildMonthlyReportRows(auxRows, payrollRows) {
  const groupSessions = new Map();
  for (const row of auxRows.filter((item) => item.finalType === "그룹")) {
    if (!groupSessions.has(row.sessionKey)) groupSessions.set(row.sessionKey, { instructorName: row.instructorName, weekday: row.weekday, time: row.classTime, booked: 0, attended: 0 });
    const session = groupSessions.get(row.sessionKey);
    session.booked += 1;
    if (row.attendanceFlag) session.attended += 1;
  }
  const sessions = [...groupSessions.values()];
  const totalSessions = sessions.length;
  const totalBooked = sessions.reduce((sum, row) => sum + row.booked, 0);
  const totalAttended = sessions.reduce((sum, row) => sum + row.attended, 0);
  const instructorMap = new Map();
  for (const session of sessions) {
    if (!instructorMap.has(session.instructorName)) instructorMap.set(session.instructorName, { sessions: 0, booked: 0, attended: 0 });
    const row = instructorMap.get(session.instructorName);
    row.sessions += 1;
    row.booked += session.booked;
    row.attended += session.attended;
  }
  return {
    summary: {
      totalSessions,
      totalBooked,
      totalAttended,
      avgBooked: totalSessions ? totalBooked / totalSessions : 0,
      avgAttended: totalSessions ? totalAttended / totalSessions : 0,
      avgBookingRate: totalSessions ? totalBooked / (totalSessions * 5) : 0,
      avgAttendanceRate: totalBooked ? totalAttended / totalBooked : 0,
    },
    instructorStats: [...instructorMap.entries()].sort((a, b) => a[0].localeCompare(b[0], "ko")).map(([name, row]) => ({
      name,
      avgBooked: row.sessions ? row.booked / row.sessions : 0,
      avgAttended: row.sessions ? row.attended / row.sessions : 0,
      bookingRate: row.sessions ? row.booked / (row.sessions * 5) : 0,
      attendanceRate: row.booked ? row.attended / row.booked : 0,
    })),
    payrollRows,
  };
}

function buildRawSheetRows(rawRows) {
  return [
    ["수업", "날짜", "수업시작", "수업종료", "요일", "회원명", "수강권명", "차감 금액", "수업 강사", "출결"],
    ...rawRows.map((row) => [row.originalType, row.classDate, row.classTime, row.endTime, row.weekday, row.memberName, row.ticketName, row.revenue, row.instructorName, row.attendance]),
  ];
}

function buildAuxSheetRows(auxRows) {
  return [
    ["원본파일명", "수업일자", "요일", "수업시간", "회원명", "강사명", "원래수업구분", "최종수업구분", "수강권명", "출결", "차감금액", "세션키", "정산대상", "정산매출", "적용요율", "행보수"],
    ...auxRows.map((row) => [row.sourceFileName, row.classDate, row.weekday, row.classTime, row.memberName, row.instructorName, row.originalType, row.finalType, row.ticketName, row.attendance, row.revenue, row.sessionKey, row.settlementCount, row.settlementRevenue, row.appliedRate, row.linePay]),
  ];
}

function buildPayrollSheetRows(rows) {
  return [
    ["순번", "성명", "그룹횟수", "프라이빗횟수", "강사레슨횟수", "그룹보수합계", "프라이빗보수합계", "강사레슨보수합계", "세전총액", "공제(3.3%)", "실지급액", "총매출", "수업 마진률"],
    ...rows.map((row) => [row.no, row.name, row.groupCount, row.privateCount, row.lessonCount, row.groupPay, row.privatePay, row.lessonPay, row.totalPay, row.withholding, row.netPay, row.totalRevenue, row.marginRate]),
  ];
}

function buildSessionSheetRows(groupSessions) {
  return [
    ["수업", "날짜/시간/강사", "수업예약인원", "수업출석인원", "수업매출"],
    ...[...groupSessions.entries()].map(([key, row]) => ["그룹", key, row.booked, row.attended, row.revenue]),
  ];
}

function buildLegacySummarySheetRows(payroll, report) {
  const names = payroll.rows.map((row) => row.name);
  const rowByName = new Map(payroll.rows.map((row) => [row.name, row]));
  const valueRow = (label, getter, totalValue = null) => [
    label,
    ...names.map((name) => getter(rowByName.get(name))),
    totalValue ?? names.reduce((sum, name) => sum + number(getter(rowByName.get(name))), 0),
  ];
  return [
    [`아카이브 ${Number(ym.slice(4, 6))}월 정산표`, "", "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", ""],
    ["구분", ...names, "합계", "그룹 출석총인원", "그룹 예약총인원"],
    [...valueRow("강사 그룹 횟수", (row) => row.groupCount), report.summary.totalAttended, report.summary.totalBooked],
    valueRow("강사 그룹 매출", (row) => row.groupRevenue || 0),
    valueRow("강사 그룹 보수", (row) => row.groupPay),
    valueRow("그룹 출석 인원 평균", (row) => report.instructorStats.find((item) => item.name === row.name)?.avgAttended || 0, report.summary.avgAttended),
    valueRow("강사 프라이빗 횟수", (row) => row.privateCount),
    valueRow("강사 프라이빗 매출", (row) => row.privateRevenue || 0),
    valueRow("강사 프라이빗 보수", (row) => row.privatePay),
  ];
}

function buildReportSheetRows(report) {
  return [
    ["아카이브 월간 운영 리포트"],
    [],
    ["전체 그룹 세션 수", "그룹 예약총인원", "그룹 출석총인원", "그룹 예약평균", "그룹 출석평균", "전체 그룹 예약률", "전체 그룹 출석률"],
    [report.summary.totalSessions, report.summary.totalBooked, report.summary.totalAttended, report.summary.avgBooked, report.summary.avgAttended, report.summary.avgBookingRate, report.summary.avgAttendanceRate],
    [],
    [],
    ["강사명", "그룹 예약평균", "그룹 출석평균", "그룹 예약률", "그룹 출석률"],
    ...report.instructorStats.map((item) => [item.name, item.avgBooked, item.avgAttended, item.bookingRate, item.attendanceRate]),
  ];
}

function buildDuplicateAuditSheetRows(duplicates) {
  return [
    ["중복키", "원본행수", "제외행수", "수업일자", "수업시간", "회원명", "강사명", "수업구분", "수강권명", "출결", "차감금액"],
    ...duplicates.map((item) => [
      item.key,
      item.sourceCount,
      item.removedCount,
      item.row.classDate,
      item.row.classTime,
      item.row.memberName,
      item.row.instructorName,
      item.row.finalType,
      item.row.ticketName,
      item.row.attendance,
      item.row.revenue,
    ]),
  ];
}

function createStatementWorkbookFromSettlement(settlementPath, outputPath) {
  const settlementWb = XLSX.readFile(settlementPath, { cellDates: true });
  const previousInfo = readPreviousInstructorInfo(rootDir, ym);
  const payroll = readCurrentPayrollRows(settlementWb, previousInfo);
  const infoRows = buildInstructorInfoSheetRows(payroll, previousInfo);
  const ledgerRows = buildStatementLedgerRows(payroll);
  const statementRows = buildSimpleStatementSheetRows(payroll);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(infoRows), "강사정보");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ledgerRows), "정산대장");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(statementRows), "정산명세서");
  XLSX.writeFile(wb, outputPath);
}

function readPreviousInstructorInfo(root, currentYm) {
  for (let offset = -1; offset >= -12; offset -= 1) {
    const previousYm = shiftYyyyMm(currentYm, offset);
    const previousFile = path.join(root, previousYm, `아카이브 정산명세서 ${previousYm}.xlsx`);
    if (!existsSync(previousFile)) continue;
    const wb = XLSX.readFile(previousFile, { cellDates: true });
    const infoRows = rows(wb, "강사정보");
    const ledgerRows = rows(wb, "정산대장");
    const result = new Map();

    for (const row of infoRows.slice(4)) {
      const name = clean(row[1]);
      if (!name) continue;
      result.set(name, {
        name,
        role: clean(row[2]),
        groupGrade: clean(row[3]),
        privateGrade: clean(row[4]),
        bank: clean(row[5]),
        account: clean(row[6]),
        accountHolder: clean(row[7]),
      });
    }

    for (const row of ledgerRows.slice(4)) {
      const name = clean(row[1]);
      if (!name) continue;
      const current = result.get(name) || { name };
      const compensation = readRegularCompensationCarryForward(ledgerRows, row);
      current.regularPayout = compensation.regularPayout;
      current.regularGrossDeduction = compensation.regularGrossDeduction;
      result.set(name, current);
    }

    return result;
  }

  return new Map();
}

function readCurrentPayrollRows(wb, previousInfo) {
  const payrollRows = rows(wb, "정산대장");
  if (payrollRows.length) return readPayrollRowsFromCurrentSettlement(payrollRows, wb, previousInfo);

  const legacyRows = rows(wb, "Sheet3");
  if (legacyRows.length) return readPayrollRowsFromLegacyOperation(legacyRows, previousInfo);

  throw new Error("정산대장 또는 Sheet3 시트를 찾을 수 없어 정산명세서 원본을 생성할 수 없습니다.");
}

function readPayrollRowsFromCurrentSettlement(payrollRows, wb, previousInfo) {
  const header = payrollRows[0].map(clean);
  const index = Object.fromEntries(header.map((name, idx) => [name, idx]));
  const groupAverageByName = readGroupAverageByName(wb);

  return payrollRows
    .slice(1)
    .filter((row) => clean(row[index["성명"]]))
    .map((row, idx) => normalizeStatementRow({
      no: number(row[index["순번"]]) || idx + 1,
      name: clean(row[index["성명"]]),
      groupCount: number(row[index["그룹횟수"]]),
      privateCount: number(row[index["프라이빗횟수"]]),
      lessonCount: number(row[index["강사레슨횟수"]]),
      groupAverage: groupAverageByName.get(clean(row[index["성명"]])) || 0,
      groupPay: money(row[index["그룹보수합계"]]),
      privatePay: money(row[index["프라이빗보수합계"]]),
      lessonPay: money(row[index["강사레슨보수합계"]]),
    }, previousInfo));
}

function readPayrollRowsFromLegacyOperation(values, previousInfo) {
  const names = (values[2] || []).slice(1, 7).map(clean);
  const byLabel = new Map();
  for (const row of values) {
    const label = clean(row[0]);
    if (label) byLabel.set(label, row);
  }

  return names
    .filter(Boolean)
    .map((name, idx) => normalizeStatementRow({
      no: idx + 1,
      name,
      groupCount: number(byLabel.get("강사 그룹 횟수")?.[idx + 1]),
      privateCount: number(byLabel.get("강사 프라이빗 횟수")?.[idx + 1]),
      lessonCount: 0,
      groupAverage: number(byLabel.get("그룹 출석 인원 평균")?.[idx + 1]),
      groupPay: money(byLabel.get("강사 그룹 보수")?.[idx + 1]),
      privatePay: money(byLabel.get("강사 프라이빗 보수")?.[idx + 1]),
      lessonPay: 0,
    }, previousInfo));
}

function normalizeStatementRow(raw, previousInfo) {
  const info = previousInfo.get(raw.name) || { name: raw.name };
  const regularGrossDeduction = info.regularPayout ? info.regularGrossDeduction || 0 : 0;
  const lessonPay = raw.lessonPay || 0;
  const compensation = calculateSplitCompensation({
    groupPay: raw.groupPay,
    privatePay: raw.privatePay,
    lessonPay,
    regularPayout: info.regularPayout || 0,
    regularGrossDeduction,
  });
  const { adjustmentAmount } = compensation;
  const adjustmentText = buildAdjustmentText({ regularGrossDeduction, lessonPay });

  return {
    ...raw,
    role: instructorRole(raw.name, info.role),
    groupGrade: info.groupGrade || "",
    privateGrade: info.privateGrade || "",
    bank: info.bank || "",
    account: info.account || "",
    accountHolder: info.accountHolder || raw.name,
    adjustmentAmount,
    adjustmentText,
    ...compensation,
  };
}

function defaultInstructorRole(name) {
  return clean(name) === "정은영" ? "부원장" : "강사";
}

function instructorRole(name, role) {
  return clean(name) === "정은영" ? "부원장" : clean(role) || defaultInstructorRole(name);
}

function readGroupAverageByName(wb) {
  const result = new Map();
  const reportRows = rows(wb, "월간리포트");
  for (let i = 0; i < reportRows.length; i += 1) {
    const row = reportRows[i].map(clean);
    if (row[0] !== "강사명") continue;
    for (const valueRow of reportRows.slice(i + 1)) {
      const name = clean(valueRow[0]);
      if (!name) break;
      result.set(name, number(valueRow[2]));
    }
    break;
  }
  return result;
}

function buildInstructorInfoSheetRows(instructors, previousInfo) {
  return [
    [" 기초 정보", "", "", "", "", "", "", "", ""],
    ["회사명 : 아카이브필라테스", "", "", "", "", "", "", "", ""],
    ["순번", "성 명", "직 책", "그룹보수", "프라이빗보수", "계 좌 번 호", "", "", ""],
    ["", "", "", "", "", "은행", "계좌번호", "예금주", ""],
    ...instructors.map((row, idx) => {
      const info = previousInfo.get(row.name) || row;
      return [idx + 1, row.name, instructorRole(row.name, row.role || info.role), row.groupGrade || "", row.privateGrade || "", row.bank || "", row.account || "", row.accountHolder || row.name, ""];
    }),
  ];
}

function buildStatementLedgerRows(instructors) {
  const total = instructors.reduce(
    (acc, row) => {
      for (const key of ["groupCount", "privateCount", "lessonCount", "groupPay", "privatePay", "adjustmentAmount", "pretaxPay", "deductionTotal", "incomeTax", "localTax", "freelancerPayout"]) {
        acc[key] += number(row[key]);
      }
      return acc;
    },
    { groupCount: 0, privateCount: 0, lessonCount: 0, groupPay: 0, privatePay: 0, adjustmentAmount: 0, pretaxPay: 0, deductionTotal: 0, incomeTax: 0, localTax: 0, freelancerPayout: 0 },
  );
  return [
    [`${ym.slice(0, 4)}년 ${Number(ym.slice(4, 6))}월 정산`, "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["순번", "성 명", "직 책", "그룹", "프라이빗", "강사레슨", "그룹평균", "수업보수\n(그룹)", "수업보수\n(프라이빗)", "조정금액", "조정내용", "세전 보수총액", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", "공제합계", "소득세(3%)", "주민세(0.3%)", "지급액", "실지급 합산", "정규직 실지급"],
    ...instructors.map((row) => [
      row.no,
      row.name,
      row.role,
      row.groupCount,
      row.privateCount,
      row.lessonCount,
      row.groupAverage,
      row.groupPay,
      row.privatePay,
      row.adjustmentAmount || "",
      row.adjustmentText,
      row.pretaxPay,
      row.deductionTotal,
      row.incomeTax,
      row.localTax,
      row.freelancerPayout,
      row.combinedPayout || "",
      row.regularPayout || "",
    ]),
    ["", "합  계", "", total.groupCount, total.privateCount, total.lessonCount, total.groupCount + total.privateCount + total.lessonCount, total.groupPay, total.privatePay, total.adjustmentAmount || "", "", total.pretaxPay, total.deductionTotal, total.incomeTax, total.localTax, total.freelancerPayout, "", ""],
  ];
}

function buildSimpleStatementSheetRows(instructors) {
  return [
    ["", `${ym.slice(0, 4)}년 ${Number(ym.slice(4, 6))}월 정산`, "정산명세서", "", "", `${Number(ym.slice(4, 6))}월`, "", ""],
    ...instructors.flatMap((row) => [
      ["", "이 름", `${row.name} ${row.role || "강사"} 님`, "지급일", "", row.name, row.no, row.role],
      ["", "그룹보수", row.groupPay, "", "", "", "", ""],
      ["", "프라이빗 보수", row.privatePay, "", "", "", "", ""],
      ["", "그룹", row.groupCount, "", "", "", "", ""],
      ["", "프라이빗", row.privateCount, "", "", "", "", ""],
      ["", "강사레슨", row.lessonCount, "", "", "", "", ""],
      ["", "조정금액", row.adjustmentAmount || 0, row.adjustmentText || "", "", "", "", ""],
      ["", "세전 보수총액", row.pretaxPay, "", "", "", "", ""],
      ["", "지급액", row.finalPayout, "", "", "", "", ""],
      ["", "", "", "", "", "", "", ""],
    ]),
  ];
}

function buildAdjustmentText({ regularGrossDeduction, lessonPay }) {
  const lines = [];
  if (regularGrossDeduction) lines.push(`정규직급여 (${Math.round(regularGrossDeduction).toLocaleString("ko-KR")})`);
  if (lessonPay) lines.push(`강사 레슨 ${Math.round(lessonPay).toLocaleString("ko-KR")}`);
  return lines.join("\n");
}

function readStatementWorkbook(filePath, settlementMonth) {
  const wb = XLSX.readFile(filePath, { cellDates: true });
  const info = rows(wb, "강사정보");
  const ledger = rows(wb, "정산대장");
  const period = /^(20\d{2})년\s*(\d{1,2})월(?:\s|$)/.exec(clean(ledger[0]?.[0]));
  if (period && period[1] + period[2].padStart(2, "0") !== settlementMonth)
    throw new Error("SETTLEMENT_STATEMENT_MONTH_MISMATCH");
  const ledgerHeaders = period ? ledger.slice(2, 4) : [];
  const infoByName = new Map();
  for (const row of info.slice(4)) {
    const name = clean(row[1]);
    if (!name) continue;
    infoByName.set(name, {
      name,
      role: clean(row[2]),
      groupGrade: clean(row[3]),
      privateGrade: clean(row[4]),
      bank: clean(row[5]),
      account: clean(row[6]),
      accountHolder: clean(row[7]),
    });
  }
  const instructors = ledger
    .slice(4)
    .filter((row) => /^\d+$/.test(clean(row[0])) && clean(row[1]))
    .map((row) => {
      const hasLessonCountColumn = clean(ledger[2]?.[5]) === "강사레슨";
      const groupAverageIndex = hasLessonCountColumn ? 6 : 5;
      const groupPayIndex = hasLessonCountColumn ? 7 : 6;
      const privatePayIndex = hasLessonCountColumn ? 8 : 7;
      const adjustmentAmountIndex = hasLessonCountColumn ? 9 : 8;
      const adjustmentTextIndex = hasLessonCountColumn ? 10 : 9;
      const pretaxPayIndex = hasLessonCountColumn ? 11 : 10;
      const deductionTotalIndex = hasLessonCountColumn ? 12 : 11;
      const incomeTaxIndex = hasLessonCountColumn ? 13 : 12;
      const localTaxIndex = hasLessonCountColumn ? 14 : 13;
      const freelancerPayoutIndex = hasLessonCountColumn ? 15 : 14;
      const combinedPayoutIndex = hasLessonCountColumn ? 16 : 15;
      const regularPayoutIndex = hasLessonCountColumn ? 17 : 16;
      readSettlementPayoutComponents({regular:row[regularPayoutIndex],freelance:row[freelancerPayoutIndex],
        combined:row[combinedPayoutIndex],adjustmentText:clean(row[adjustmentTextIndex]),
        columnsPresent:[regularPayoutIndex,freelancerPayoutIndex,combinedPayoutIndex]
          .every(index => ledger.slice(0,4).some(header => clean(header[index])))});
      const name = clean(row[1]);
      const base = infoByName.get(name) || { name, role: clean(row[2]) };
      const freelancerPayout = money(row[freelancerPayoutIndex]);
      const combinedPayout = money(row[combinedPayoutIndex]);
      const regularPayout = money(row[regularPayoutIndex]);
      const regularGross = readSettlementRegularGross(ledgerHeaders, row, row[regularPayoutIndex], regularPayoutIndex);
      const finalPayout = combinedPayout || freelancerPayout;
      return {
        ...base,
        role: instructorRole(name, base.role),
        groupCount: number(row[3]),
        privateCount: number(row[4]),
        lessonCount: hasLessonCountColumn ? number(row[5]) : 0,
        groupAverage: number(row[groupAverageIndex]),
        groupPay: money(row[groupPayIndex]),
        privatePay: money(row[privatePayIndex]),
        adjustmentAmount: money(row[adjustmentAmountIndex]),
        adjustmentText: clean(row[adjustmentTextIndex]),
        pretaxPay: money(row[pretaxPayIndex]),
        deductionTotal: money(row[deductionTotalIndex]),
        incomeTax: money(row[incomeTaxIndex]),
        localTax: money(row[localTaxIndex]),
        freelancerPayout,
        combinedPayout,
        regularPayout,
        regularGross,
        finalPayout,
        payoutSourceVerified: true,
      };
    });
  return { instructors };
}

function readPreviousSummary(root, currentYm) {
  const previousYm = shiftYyyyMm(currentYm, -1);
  const previousFile = path.join(root, previousYm, `아카이브 정산명세서 ${previousYm}.xlsx`);
  if (!existsSync(previousFile)) return null;
  const statement = readStatementWorkbook(previousFile, previousYm);
  return {
    month: previousYm,
    totalPayout: statement.instructors.reduce((sum, row) => sum + row.finalPayout, 0),
  };
}

function readOperationWorkbook(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: true });
  const current = readCurrentOperationWorkbook(wb);
  if (current) return current;
  const sheet3 = rows(wb, "Sheet3");
  if (!sheet3.length) return null;
  const byLabel = new Map();
  for (const row of sheet3) {
    const label = clean(row[0]);
    if (label) byLabel.set(label, row);
  }
  return {
    groupAttendanceAverage: number(byLabel.get("그룹 출석 인원 평균")?.[7]),
    groupReservationAverage: number(byLabel.get("그룹 예약 인원 평균")?.[7]),
    groupRevenue: money(byLabel.get("강사 그룹 매출")?.[7]),
    groupPay: money(byLabel.get("강사 그룹 보수")?.[7]),
    privateCount: number(byLabel.get("강사 프라이빗 횟수")?.[7]),
    privateRevenue: money(byLabel.get("강사 프라이빗 매출")?.[7]),
    privatePay: money(byLabel.get("강사 프라이빗 보수")?.[7]),
  };
}

function readCurrentOperationWorkbook(wb) {
  const auxRows = rows(wb, "정산보조");
  const payrollRows = rows(wb, "정산대장");
  const reportRows = rows(wb, "월간리포트");
  return summarizeCurrentSettlementOperation({ auxRows, payrollRows, reportRows });
}

function buildSummary(instructors, previousTotalPayout, operation) {
  const totalPayout = instructors.reduce((sum, row) => sum + row.finalPayout, 0);
  const groupTotal = instructors.reduce((sum, row) => sum + row.groupCount, 0);
  const privateTotal = instructors.reduce((sum, row) => sum + row.privateCount, 0);
  const weightedGroupAverage = groupTotal
    ? instructors.reduce((sum, row) => sum + row.groupAverage * row.groupCount, 0) / groupTotal
    : 0;
  return {
    totalPayout,
    previousTotalPayout,
    diffFromPrevious: totalPayout - previousTotalPayout,
    groupTotal,
    privateTotal: operation?.privateCount || privateTotal,
    totalClassCount: groupTotal + (operation?.privateCount || privateTotal),
    monthlyGroupAverage: operation?.groupAttendanceAverage || weightedGroupAverage,
    groupRevenue: operation?.groupRevenue || 0,
    groupPay: operation?.groupPay || instructors.reduce((sum, row) => sum + row.groupPay, 0),
    privateRevenue: operation?.privateRevenue || 0,
    privatePay: operation?.privatePay || instructors.reduce((sum, row) => sum + row.privatePay, 0),
  };
}

function renderIndexHtml({ ym, summary, files, payoutIndex, generatedAt }) {
  const title = `${formatYm(ym)} 정산명세서`;
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ARCHIVE PILATES ${title}</title>
  <style>${baseCss()}.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:14px;margin-top:24px}.summary-card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:18px}.summary-card b{display:block;font-size:26px;margin-top:6px}.summary-card .sub{color:var(--muted);font-size:13px}.section-title{margin:30px 0 0;font-size:22px}${settlementInlineStatementsCss()}</style>
</head>
<body><main><article class="statement">
  <img class="brand-mark" src="${settlementLogoDataUrl}" alt="ARCHIVE PILATES 공식 로고" width="62" height="62">
  <div class="eyebrow">ARCHIVE PILATES</div>
  <h1>${escapeHtml(title)}</h1>
  <p class="muted">${escapeHtml(title)} · 생성일 ${formatDate(generatedAt)}</p>
  <style>${settlementPayoutIndexCss()}</style>
  ${renderSettlementPayoutIndex(payoutIndex)}
  <h2 class="section-title">수업 실적 참고 (사업주 포함)</h2>
  <section class="summary">
    <div class="summary-card"><span class="label">그룹수업 합계</span><b>${formatCount(summary.groupTotal)}회</b><span class="sub">일반 그룹 ${formatCount(summary.ordinaryGroupTotal)}회 · 강사레슨 ${formatCount(summary.lessonTotal)}회<br>그룹 보수 ${formatWon(summary.groupPay)}</span></div>
    <div class="summary-card"><span class="label">프라이빗 수업 합계</span><b>${formatCount(summary.privateTotal)}회</b><span class="sub">회원별 정산 ${formatCount(summary.privateSettlementUnits)}건<br>프라이빗 보수 ${formatWon(summary.privatePay)}</span></div>
    <div class="summary-card"><span class="label">총수업 수</span><b>${formatCount(summary.totalClassCount)}회</b><span class="sub">그룹 + 프라이빗</span></div>
    <div class="summary-card"><span class="label">월 그룹 평균</span><b>${formatNumber(summary.monthlyGroupAverage, 2)}명</b><span class="sub">출석 인원 기준</span></div>
  </section>
  <section aria-labelledby="instructor-statements">
    <h2 id="instructor-statements" class="section-title">강사별 명세서</h2>
    ${files.map((file) => file.detail).join("")}
  </section>
</article></main></body></html>`;
}

function instructorPayrollDocument({ ym, instructor, generatedAt }) {
  const displayRole = instructorRole(instructor.name, instructor.role);
  const classes = settlementClassCountPresentation(instructor.classCounts);
  const adjustmentRows = parseAdjustmentRows(instructor);
  const rows = [
    payrollRow("일반 그룹 보수", `${formatCount(instructor.groupCount)}회 · 평균 ${formatNumber(instructor.groupAverage, 2)}명`, instructor.groupPay),
    payrollRow("프라이빗 보수", classes.privateDetail, instructor.privatePay),
    ...adjustmentRows,
    payrollRow(PAYROLL_TERMS.freelanceGross, "원천징수 전", instructor.pretaxPay),
    payrollRow(PAYROLL_TERMS.freelanceIncomeTax, "원천징수", instructor.incomeTax),
    payrollRow(PAYROLL_TERMS.freelanceLocalTax, "원천징수", instructor.localTax),
    payrollRow(PAYROLL_TERMS.freelanceDeductions, "소득세 + 지방소득세", instructor.deductionTotal),
    payrollRow(PAYROLL_TERMS.freelanceNet, "보수총액 - 원천징수 합계", instructor.freelancerPayout, true),
  ];
  const hasRegular = instructor.regularPayout > 0 || instructor.regularGross !== null;
  const regularNetRow = payrollRow(PAYROLL_TERMS.regularNet, "", instructor.regularPayout, true);
  const regularRows = hasRegular ? [
    ...(instructor.regularGross === null ? [] : [payrollRow(PAYROLL_TERMS.regularGross, "", instructor.regularGross)]),
    regularNetRow,
  ] : [];
  const payoutRows = [
    ...(hasRegular ? [regularNetRow] : []),
    payrollRow(PAYROLL_TERMS.freelanceNet, "", instructor.freelancerPayout),
    payrollRow(PAYROLL_TERMS.total, "", instructor.finalPayout, true),
  ];
  return {
    month: ym, name: instructor.name, role: displayRole,
    issuedAt: formatDate(generatedAt), totalClasses: classes.totalClasses,
    payout: formatWon(instructor.finalPayout),
    regularRows, freelanceRows: rows, payoutRows,
    metrics: [
      classes.groupMetric,
      classes.privateMetric,
      { label: '그룹 평균', value: `${formatNumber(instructor.groupAverage, 2)}명` },
      { label: PAYROLL_TERMS.freelanceGross, value: formatWon(instructor.pretaxPay) },
    ],
    notes: [
      instructor.combinedPayout ? '급여 실지급액과 프리랜서 실지급액을 구분하여 합산합니다.' : '프리랜서 보수총액에서 원천징수를 반영한 실지급액입니다.',
      ...(instructor.bank ? [`지급 계좌: ${instructor.bank} · ${String(instructor.account || '')} · ${instructor.accountHolder || instructor.name}`] : []),
      '본 명세서는 ARCHIVE PILATES 내부 정산 기준에 따라 작성되었습니다.',
    ],
  };
}

function payrollRow(label, description, value, highlight = false) {
  return { label, description, value: formatWon(value), highlight };
}

function parseAdjustmentRows(instructor) {
  if (!instructor.adjustmentAmount && !instructor.adjustmentText) return [];
  const text = instructor.adjustmentText || "정산 조정 반영";
  const rows = [];
  const salary = text.match(/정규직급여\s*\(([-,\d]+)\)/);
  const lesson = text.match(/강사\s*레슨\s*([-,\d]+)/);
  if (salary) rows.push(payrollRow("정규직 급여 반영액", "프리랜서 보수 산정 시 반영", -Math.abs(money(salary[1]))));
  if (lesson) rows.push(payrollRow("강사레슨 보수", "기존 정산 반영액", money(lesson[1])));
  if (!rows.length) rows.push(payrollRow("조정금액", "계약 조건에 따른 보수 조정", instructor.adjustmentAmount));
  return rows;
}

function baseCss() {
  return settlementRecipientCss();
}

function rows(wb, name) {
  const sheet = wb.Sheets[name];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
}

function parseArgs(argv) {
  const parsed = {};
  for (const arg of argv) {
    if (arg.startsWith("--") && arg.includes("=")) {
      const [key, ...rest] = arg.slice(2).split("=");
      parsed[key] = rest.join("=");
    } else if (arg.startsWith("--")) {
      parsed[arg.slice(2)] = true;
    }
  }
  return parsed;
}

function previousMonthYyyyMm() {
  const date = new Date();
  date.setMonth(date.getMonth() - 1);
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function shiftYyyyMm(ym, diff) {
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(4, 6));
  const date = new Date(Date.UTC(year, month - 1 + diff, 1));
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function yyyyMmHyphen(value) {
  return `${value.slice(0, 4)}-${value.slice(4, 6)}`;
}

function monthDateRange(value) {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const lastDay = new Date(year, month, 0).getDate();
  return {
    start: `${year}-${String(month).padStart(2, "0")}-01`,
    end: `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
  };
}

function normalizeDate(value) {
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  const text = clean(value);
  const matched = text.match(/(20\d{2})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/);
  return matched ? `${matched[1]}-${matched[2].padStart(2, "0")}-${matched[3].padStart(2, "0")}` : text;
}

function normalizeTime(value) {
  if (value instanceof Date) {
    return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
  }
  const text = clean(value);
  const matched = text.match(/(\d{1,2}):(\d{2})/);
  return matched ? `${matched[1].padStart(2, "0")}:${matched[2]}` : text;
}

function getWeekdayKorean(dateStr) {
  const date = new Date(`${dateStr}T00:00:00`);
  return ["일", "월", "화", "수", "목", "금", "토"][date.getDay()] || "";
}

function settlementCountForAttendance(value) {
  const attendance = clean(value);
  if (attendance === "출석") return 1;
  if (attendance === "노쇼") return 0.5;
  return 0;
}

function normalizeFileName(value) {
  return String(value || "").normalize("NFC").replace(/\s+/g, "");
}

function formatYm(ym) {
  return `${ym.slice(0, 4)}년 ${Number(ym.slice(4, 6))}월`;
}

function formatDate(date) {
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function clean(value) {
  return String(value ?? "").trim();
}

function number(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? "").replace(/[,%원\\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value) {
  return number(value);
}

function formatWon(value) {
  return `${Math.round(number(value)).toLocaleString("ko-KR")}원`;
}

function formatCount(value) {
  const n = number(value);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

function formatNumber(value, digits = 1) {
  return number(value).toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function expandHome(value) {
  return value.startsWith("~/") ? path.join(HOME, value.slice(2)) : value;
}
