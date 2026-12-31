import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { archiveAutomationRoot, canonicalAutomationPath } from './lib/archive-automation-paths.mjs';
import {
  RoundExchangeError, parseRoundExchangeArgs, readRoundExchangeImwebEvidence, readRoundExchangeProofFile,
  runInstructorRoundExchange,
} from './lib/instructor-round-exchange-operator.mjs';

const projectId = 'archive-pilates';
const operator = 'archive-codex-operator@archive-pilates.iam.gserviceaccount.com';
const usage = 'Usage: node scripts/reconcile-instructor-round-exchange.mjs --order-no=<order> (--registration-id=<registration> | --registration-ids=<registration1>,<registration2>) --from-date=YYYY-MM-DD --to-date=YYYY-MM-DD --proof=<absolute-private-file> [--manual-approval-id=<approved-private-action-id>] [--apply --digest=<dry-run-digest>]';

async function openOperatorApp(root) {
  const keyPath = path.join(root, 'secrets/google/archive-codex-operator.json');
  const configured = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if ((configured && canonicalAutomationPath(configured) !== keyPath)
    || (await realpath(keyPath)) !== keyPath || process.env.FIRESTORE_EMULATOR_HOST
    || ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT'].some(key => process.env[key] && process.env[key] !== projectId)) {
    throw new RoundExchangeError('OPERATOR_ADC_OR_PROJECT_MISMATCH');
  }
  const { project_id, client_email, type } = JSON.parse(await readFile(keyPath, 'utf8'));
  if (project_id !== projectId || client_email !== operator || type !== 'service_account') {
    throw new RoundExchangeError('OPERATOR_ADC_OR_PROJECT_MISMATCH');
  }
  process.env.GOOGLE_APPLICATION_CREDENTIALS = keyPath;
  const require = createRequire(new URL('../firebase/kangsain-functions/functions/package.json', import.meta.url));
  const admin = require('firebase-admin');
  return admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId });
}

async function main(argv) {
  if (argv.length === 1 && argv[0] === '--help') { console.log(usage); return; }
  let app;
  let stage = 'OPERATOR_RUNTIME_UNAVAILABLE';
  try {
    const scope = parseRoundExchangeArgs(argv);
    const root = archiveAutomationRoot();
    if (root !== path.join(os.homedir(), 'archive-automation')) throw new RoundExchangeError('CANONICAL_AUTOMATION_ROOT_REQUIRED');
    const native = await readRoundExchangeProofFile(canonicalAutomationPath(scope.proofPath), root);
    if (process.env.IMWEB_CLI_BIN && process.env.IMWEB_CLI_BIN !== path.join(os.homedir(), '.local/bin/imweb')) {
      throw new RoundExchangeError('UNAPPROVED_IMWEB_CLI_OVERRIDE');
    }
    app = await openOperatorApp(root);
    const { imwebOrderRead, readImwebOrder } = await import('./lib/imweb-instructor-orders.mjs');
    stage = scope.apply ? 'APPLY_OUTCOME_UNCONFIRMED_READ_BACK_BEFORE_RETRY' : 'READ_ONLY_DIFF_UNAVAILABLE';
    const result = await runInstructorRoundExchange({ db: app.firestore(), scope, native,
      readImweb: orderNo => readRoundExchangeImwebEvidence(orderNo, { readOrder: readImwebOrder, read: imwebOrderRead }) });
    console.log(JSON.stringify({ ok: true, ...result }));
  } catch (error) {
    // Raw provider, Firestore and filesystem errors can include private paths or payloads.
    console.error(JSON.stringify({ ok: false, code: error instanceof RoundExchangeError ? error.code : stage }));
    process.exitCode = 1;
  } finally {
    if (app) {
      try { await app.delete(); } catch { /* Do not obscure a reported transaction outcome. */ }
    }
  }
}

await main(process.argv.slice(2));
