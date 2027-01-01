import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import XLSX from 'xlsx';

function workbook(file, sheets) {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets))
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  XLSX.writeFile(book, file);
}

function mockReferenceFetch() {
  const courses = ['급여 검증 A', '급여 검증 B', '프리랜서 검증'];
  globalThis.fetch = async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token' && options?.method === 'POST')
      return Response.json({ access_token: 'mock-access-token' });
    const request = new URL(url);
    if (request.origin !== 'https://sheets.googleapis.com') throw new Error('Unexpected fixture request');
    const range = decodeURIComponent(request.pathname.split('/').at(-1));
    const values = {
      "'Sheet1'!A:C": [['번호', '수강권명', '차감금액'], [1, '샘플 그룹', 25_000]],
      "'그룹'!A:Z": [['이름', 0, 1], ...courses.map(name => [name, 0, 50])],
      "'프라이빗'!A:Z": [['이름', 0], ...courses.map(name => [name, 50])],
    }[range];
    if (!values) throw new Error('Unexpected fixture range');
    return Response.json({ values });
  };
}

test('monthly CLI defaults to the approved offline payroll format without rewriting source workbooks', async t => {
  const root = mkdtempSync(join(tmpdir(), 'archive-payroll-format-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const month = '202611', dir = join(root, month), sourceDir = join(root, '수업매출원본데이터');
  mkdirSync(dir);
  mkdirSync(sourceDir);
  const title = `아카이브 정산명세서 ${month}`;
  const statement = join(dir, title + '.xlsx'), calculation = join(dir, `아카이브 정산 ${month}.xlsx`);
  const names = ['급여 검증 A', '급여 검증 B', '프리랜서 검증'];
  const ledgerRow = (index, regular, combined, gross) => [index + 1, names[index], '강사',
    1, 0, 0, 1, 100_000, 0, '', '', 100_000, 3_300, 3_000, 300, 96_700, combined, regular, gross];
  workbook(statement, {
    '강사정보': [['기초 정보'], [], [], [], [1, names[0], '강사', '', '', '가상은행', 'TEST-ACCOUNT', names[0]]],
    '정산대장': [['2026년 11월 정산'], [],
      ['순번', '성 명', '직 책', '그룹', '프라이빗', '강사레슨'],
      [...Array(15).fill(''), '지급액', '실지급 합산', '정규직 실지급', '급여 지급총액(세전)'],
      ledgerRow(0, 900_000, 996_700, 1_100_000),
      ledgerRow(1, 850_000, 946_700, ''),
      ledgerRow(2, '', '', '')],
  });
  workbook(calculation, { '정산보조': [['강사명', '최종수업구분'], ...names.map(name => [name, '그룹'])] });
  const source = join(sourceDir, '수업매출_현황2026-11-01~2026-11-30.xlsx');
  workbook(source, { Sheet1: [['날짜', '수업시작', '수업종료', '수업 강사', '회원명', '수업', '출결', '수강권명', '차감 금액'],
    ...names.map((name, i) => ['2026-11-02', `1${i}:00`, `1${i}:50`, name, '가상 회원', '그룹', '출석', '샘플 그룹', 25_000])] });
  const before = [statement, calculation, source].map(file => readFileSync(file));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const credentials = join(root, 'mock-credentials.json');
  writeFileSync(credentials, JSON.stringify({ client_email: 'test@example.invalid', private_key: privateKey }), { mode: 0o600 });
  const mock = 'data:text/javascript,' + encodeURIComponent(`(${mockReferenceFetch})();`);
  const runner = fileURLToPath(new URL('../generate-monthly-settlement-statements.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, ['--import', mock, runner, '--apply', `--month=${month}`,
    `--root=${root}`, `--settlement-drive-root=${root}`, `--credentials=${credentials}`, '--delegated-user=test@example.invalid'],
  { encoding: 'utf8', env: {...process.env, ARCHIVE_PAYROLL_HIRE_DATES_FILE: datesFile} });
  const datesFile = join(root, 'dates.json');
  writeFileSync(datesFile, JSON.stringify([{name:names[0],hireDate:'2025-06-01'}]), {mode:0o600});
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  for (const [index, file] of [statement, calculation, source].entries()) assert(readFileSync(file).equals(before[index]));
  const payoutIndex = join(dir, title + '_INDEX.html');
  const individual = names.map(name => join(dir, `${title} ${name}.html`));
  const [indexHtml, first, second, freelance] = [payoutIndex, ...individual].map(file => readFileSync(file, 'utf8'));
  assert.equal((indexHtml.match(/<details class="inline-statement">/g) || []).length, 3);
  assert.match(indexHtml, /송금 대상 합계<\/span><strong>2,040,100원<\/strong>/);
  assert(!/href=|TEST-ACCOUNT|가상 회원/.test(indexHtml));
  assert.match(first, /정규직 급여\(세전\)<\/div><div class="value money">1,100,000원/);
  assert.match(second, /정규직 급여\(세전\)<\/div><div class="value">확인 필요/);
  assert(!freelance.includes('정규직 급여(세전)'));
  assert(first.includes('TEST-ACCOUNT'));
  assert(first.includes('입사일 2025-06-01'));
  assert(second.includes('입사일 확인 필요') && !second.includes('2025-06-01'));
  assert(!freelance.includes('입사일'));
  assert.equal(indexHtml.split('입사일 2025-06-01').length, 2);
  for (const html of [indexHtml, first, second, freelance]) {
    assert(html.includes('96,700원'));
    assert(!html.includes('가상 회원'));
  }
  for (const html of [first, second, freelance]) {
    assert(indexHtml.includes(html.match(/<section class="grid">.*?<\/section>/s)[0]));
  }

  if (process.env.ARCHIVE_SETTLEMENT_BROWSER_QA === '1')
    await checkBrowserLayouts(payoutIndex, individual);

  const collision = XLSX.readFile(statement);
  const layout = collision.Sheets['정산대장'];
  delete layout.S4;
  layout.R3 = { t: 's', v: '급여 지급총액(세전)' };
  XLSX.writeFile(collision, statement);
  const collisionRun = run();
  assert.equal(collisionRun.status, 0, collisionRun.stderr);
  const ambiguousPayroll = readFileSync(individual[0], 'utf8');
  assert.match(ambiguousPayroll, /정규직 급여\(세전\)<\/div><div class="value">확인 필요/);
  assert(ambiguousPayroll.includes('996,700원'));

  const outputPaths = [payoutIndex, ...individual];
  const existing = outputPaths.map(file => readFileSync(file));
  const wrongMonth = XLSX.readFile(statement);
  wrongMonth.Sheets['정산대장'].A1 = { t: 's', v: '2026년 10월 정산' };
  XLSX.writeFile(wrongMonth, statement);
  const rerun = run();
  assert.notEqual(rerun.status, 0);
  assert.match(rerun.stderr, /SETTLEMENT_STATEMENT_MONTH_MISMATCH/);
  for (const [i, file] of outputPaths.entries()) assert(readFileSync(file).equals(existing[i]));
});

async function checkBrowserLayouts(payoutIndex, individual) {
  const { chromium, webkit } = await import('playwright');
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const width of [320, 390, 768, 1440]) {
        const page = await browser.newPage({ viewport: { width, height: 860 } });
        try {
          await page.route(/^https?:/, route => route.abort());
          for (const file of [payoutIndex, ...individual]) {
            await page.goto(pathToFileURL(file).href);
            for (const item of await page.locator('details > summary').all()) {
              await item.focus();
              await item.press('Enter');
            }
            const layout = await page.evaluate(() => ({
              noOverflow: document.documentElement.scrollWidth <= innerWidth + 1,
              fullLogo: document.querySelector('.brand-mark')?.naturalWidth > 0,
              detailsOpened: document.querySelectorAll('details[open]').length,
              summariesFit: [...document.querySelectorAll('.metric .label, .metric .value')]
                .every(el => el.clientWidth + 1 >= el.scrollWidth),
            }));
            assert.deepEqual(layout, { noOverflow: true, fullLogo: true, detailsOpened: file === payoutIndex ? 3 : 0, summariesFit: true });
          }
        } finally {
          await page.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
}
