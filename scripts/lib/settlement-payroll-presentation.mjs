import { renderSettlementRecipientDetail, renderSettlementRecipientDocument } from './settlement-recipient-template.mjs';

export const PAYROLL_TERMS = Object.freeze({
  regularHeading: '정규직 급여', freelanceHeading: '프리랜서 보수', totalsHeading: '지급액 합계',
  regularGross: '급여 지급총액(세전)', regularDeductions: '급여 공제합계', regularNet: '급여 실지급액',
  regularGrossMetric: '정규직 급여(세전)',
  freelanceGross: '프리랜서 보수총액(세전)', freelanceDeductions: '원천징수 합계', freelanceNet: '프리랜서 실지급액',
  freelanceIncomeTax: '소득세(3%)', freelanceLocalTax: '지방소득세(0.3%)', total: '총 지급액',
});
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

// Values are already formatted canonical inputs. This layer never calculates pay or deductions.
export function renderPayrollTable(title, rows) {
  if (!Array.isArray(rows) || !rows.length || rows.some(row => !row.label || typeof row.value !== 'string' || !row.value.trim()))
    throw new Error('PAYROLL_PRESENTATION_SOURCE_REQUIRED');
  return `<table aria-label="${escape(title)}"><thead><tr><th>항목</th><th>금액</th></tr></thead><tbody>${rows.map(row =>
    `<tr><td><strong>${escape(row.label)}</strong>${row.description ? `<br><span class="muted">${escape(row.description)}</span>` : ''}</td><td class="amount${row.highlight ? ' accent' : ''}">${escape(row.value)}</td></tr>`
  ).join('')}</tbody></table>`;
}

export function readSettlementRegularGross(headerRows, row, regularNet, lastPayoutColumn) {
  if (!Number.isSafeInteger(regularNet) || regularNet < 0
    || !Number.isSafeInteger(lastPayoutColumn) || lastPayoutColumn < 0) return null;
  const columns = new Set();
  for (const headers of headerRows) {
    headers.forEach((label, index) => {
      if (String(label).trim().normalize('NFC') === PAYROLL_TERMS.regularGross) columns.add(index);
    });
  }
  if (columns.size !== 1) return null;
  const [column] = columns;
  if (column <= lastPayoutColumn) return null;
  const gross = row[column];
  return Number.isSafeInteger(gross) && gross > 0 && gross >= regularNet ? gross : null;
}

function payrollPresentation({ regularRows = [], freelanceRows, payoutRows, ...document }) {
  if (!Array.isArray(regularRows) || !Array.isArray(document.metrics) || document.metrics.length !== 4
    || typeof document.payout !== 'string' || !document.payout.trim()
    || !Array.isArray(payoutRows) || payoutRows.at(-1)?.label !== PAYROLL_TERMS.total || payoutRows.at(-1)?.value !== document.payout)
    throw new Error('PAYROLL_PRESENTATION_SOURCE_REQUIRED');
  const sections = [
    ...(regularRows.length ? [{ heading: PAYROLL_TERMS.regularHeading, html: renderPayrollTable(PAYROLL_TERMS.regularHeading, regularRows) }] : []),
    { heading: PAYROLL_TERMS.freelanceHeading, html: renderPayrollTable(PAYROLL_TERMS.freelanceHeading, freelanceRows) },
    { heading: PAYROLL_TERMS.totalsHeading, html: renderPayrollTable(PAYROLL_TERMS.totalsHeading, payoutRows) },
  ];
  const grossRows = regularRows.filter(row => row.label === PAYROLL_TERMS.regularGross);
  const gross = grossRows.length === 1 && /^[1-9][0-9]{0,2}(,[0-9]{3})*원$/.test(grossRows[0].value)
    ? grossRows[0].value : '확인 필요';
  const [group, privateMetric, average, freelance] = document.metrics;
  return { ...document, sections, payoutLabel: PAYROLL_TERMS.total,
    payoutDescription: regularRows.length ? `${PAYROLL_TERMS.regularNet} + ${PAYROLL_TERMS.freelanceNet}` : PAYROLL_TERMS.freelanceNet,
    metrics: [group, privateMetric, regularRows.length ? { label: PAYROLL_TERMS.regularGrossMetric, value: gross } : average,
      { ...freelance, label: PAYROLL_TERMS.freelanceGross }],
  };
}

export function renderStandardPayrollDocument(input) {
  return renderSettlementRecipientDocument(payrollPresentation(input));
}

export function renderInlinePayrollStatement(input, { excludedOwner = false } = {}) {
  return `<details class="inline-statement"><summary>${escape(input.name)}${excludedOwner ? ' <span class="muted">· 사업주 · 송금 제외</span>' : ''}</summary>
<div class="inline-statement-body">${renderSettlementRecipientDetail(payrollPresentation(input))}</div></details>`;
}

export function settlementInlineStatementsCss() {
  return '.inline-statement{border-block-start:1px solid var(--line);padding:4px 0}'
    + '.inline-statement:last-child{border-block-end:1px solid var(--line)}'
    + '.inline-statement>summary{min-block-size:44px;padding:10px 8px;cursor:pointer;font-weight:800}'
    + '.inline-statement>summary:focus-visible{outline:2px solid var(--accent-dark);outline-offset:-2px}'
    + '.inline-statement[open]>summary{color:var(--accent-dark)}'
    + '.inline-statement-body{padding-block:4px 20px}.inline-statement-body>.person{margin-block-start:8px}'
    + '@media(max-width:360px){.inline-statement-body .panel{padding:16px}.inline-statement-body td,.inline-statement-body th{padding-inline:6px}}';
}
