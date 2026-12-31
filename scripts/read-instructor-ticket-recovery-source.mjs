import { readFile, mkdir, open, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { archiveAutomationRoot, canonicalAutomationPath } from './lib/archive-automation-paths.mjs';
import { jointRoundNativeProofScope, manualRoundNativeProofScope } from './lib/instructor-round-exchange-operator.mjs';
import { orderLedgerId } from './lib/imweb-instructor-order-policy.mjs';
import { acquireStudioMateBrowserLock } from './lib/studiomate-browser-lock.mjs';
import { ensureStudioMateLoggedIn } from './lib/studiomate-login.mjs';
import { captureStudioMateNativeApiClient, readExactStudioMateMember, readStudioMateUserTickets } from './lib/studiomate-native-contract-source.mjs';

const require = createRequire('/Users/archivepilates/dev/archive-in-runtime/package.json');
const { chromium } = require('playwright');
const admin = require('./firebase/kangsain-functions/functions/node_modules/firebase-admin');
const args = process.argv.slice(2);
const ids = args.filter(a => a.startsWith('--registration-id=')).map(a => a.slice(18));
const outputArg = args.find(a => a.startsWith('--output='))?.slice(9);
const jointArgs = args.filter(a => a.startsWith('--for-joint-round-order='));
const jointOrder = jointArgs[0]?.slice('--for-joint-round-order='.length);
const manualArgs = args.filter(a => a.startsWith('--for-manual-round-order='));
const manualOrder = manualArgs[0]?.slice('--for-manual-round-order='.length);
const root = archiveAutomationRoot();
const operations = path.join(root, 'operations');
const output = outputArg && canonicalAutomationPath(outputArg);
if (!ids.length || ids.length > 2 || new Set(ids).size !== ids.length || ids.some(id => !/^ilr_[a-f0-9]{24}$/.test(id))
  || jointArgs.length > 1 || (jointArgs.length === 1 && (!/^\d{15}$/.test(jointOrder) || ids.length !== 2))
  || manualArgs.length > 1 || (manualArgs.length === 1 && (!/^\d{15}$/.test(manualOrder) || ids.length !== 1 || jointArgs.length))
  || args.length !== ids.length + jointArgs.length + manualArgs.length + 1 || !output?.startsWith(operations + path.sep)
  || !path.isAbsolute(outputArg) || path.resolve(outputArg) !== outputArg || path.resolve(output) !== output) throw Error('Exact registration IDs and private output are required.');
const app = admin.initializeApp({ credential: admin.credential.cert(JSON.parse(await readFile('/Users/archivepilates/ArchiveIN/secrets/google/archive-codex-operator.json', 'utf8'))), projectId: 'archive-pilates' });
let context, release;
try {
  const db = app.firestore();
  const registrations = [];
  for (const id of ids) {
    const snap = await db.doc('instructorLessonRegistrations/' + id).get();
    const r = snap.data();
    if (!snap.exists || r.studioId !== '5330' || r.status !== (manualOrder ? 'completed' : 'action_required') || (!jointOrder && !manualOrder && r.mode !== 'new_member')
      || r.cancellation || !/^[1-9]\d+$/.test(r.evidence?.studiomateMemberId)) throw Error('Current source is outside the authorized ticket-review scope.');
    registrations.push({ id, r });
  }
  if (jointOrder) {
    const ledger = (await db.doc('imwebInstructorLessonOrders/' + orderLedgerId(jointOrder)).get()).data();
    if (!jointRoundNativeProofScope(ledger, jointOrder, ids, registrations.map(item => item.r))) throw Error('Current source is outside the authorized joint correction scope.');
  }
  if (manualOrder) {
    const ledger = (await db.doc('imwebInstructorLessonOrders/' + orderLedgerId(manualOrder)).get()).data();
    if (!manualRoundNativeProofScope(ledger, manualOrder, registrations[0].r)) throw Error('Current source is outside the authorized manual correction scope.');
  }
  release = await acquireStudioMateBrowserLock({ owner: 'instructor-ticket-recovery-readonly-20261029', waitMs: 120000 });
  context = await chromium.launchPersistentContext('/Users/archivepilates/ArchiveIN/automation/browser-profile', { headless: true });
  const page = await context.newPage();
  await page.route('**/*', route => {
    const req = route.request();
    if (req.url().includes('studiomate') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return route.abort('blockedbyclient');
    return route.continue();
  });
  await page.goto('https://arcpilates.studiomate.kr/users/detail?id=' + registrations[0].r.evidence.studiomateMemberId, { waitUntil: 'networkidle', timeout: 60000 });
  await ensureStudioMateLoggedIn(page, { headless: true, waitForLogin: false });
  const api = await captureStudioMateNativeApiClient(page);
  const result = { source: 'current native browser-bound read-only source', members: [], checkedAt: null };
  for (const { id, r } of registrations) {
    const checkedAt = new Date().toISOString();
    const member = await readExactStudioMateMember(api, r.memberPhone);
    const ticketRead = await readStudioMateUserTickets(api, r.evidence.studiomateMemberId);
    result.members.push({ registrationId: id, checkedAt, member, ticketRead });
  }
  result.checkedAt = new Date().toISOString();
  // Check each existing/new directory before traversing it, not after following a possible alias.
  const dirs = path.relative(root, path.dirname(output)).split(path.sep);
  let cursor = root;
  for (const entry of ['', ...dirs]) {
    cursor = path.join(cursor, entry);
    try { await mkdir(cursor, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = await lstat(cursor);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0 || await realpath(cursor) !== cursor) {
      throw Error('Private proof directory not verified.');
    }
  }
  const handle = await open(output, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(result, null, 2)); await handle.sync(); } finally { await handle.close(); }
  if (jointOrder || manualOrder) console.log(JSON.stringify({ ok: true, checkedAt: result.checkedAt,
    memberCount: result.members.length, verifiedTicketListCount: result.members.filter(m => m.ticketRead.status === 'verified').length }));
  else console.log(JSON.stringify({ ok: true, checkedAt: result.checkedAt, members: result.members.map(m => ({
    registrationId: m.registrationId, identity: m.member.status, ticketRead: m.ticketRead.status,
    tickets: m.ticketRead.tickets.filter(t => t.title === '강사레슨 (2T)').map(t => ({ userTicketId: t.userTicketId,
      availableFrom: t.availabilityStartAt, expiresAt: t.expireAt, issuedAt: t.issuedAt, active: t.active,
      cancelled: t.cancelled, refunded: t.refunded, paymentVerified: t.payment?.verified, paymentStatus: t.payment?.status,
      paidAmount: t.payment?.paidAmount, totalAmount: t.payment?.totalAmount })) })) }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error.code || 'NATIVE_SOURCE_READ_STOPPED', message: 'Read-only source check stopped; no ticket/member writes.' }));
  process.exitCode = 1;
} finally { await context?.close(); await release?.(); await app.delete(); }
