import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { archiveAutomationRoot } from './archive-automation-paths.mjs';
import { acceptedMemberSmsMarker } from './member-sms-solapi.mjs';
import { acquireStudioMateBrowserLock } from './studiomate-browser-lock.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash = /^[a-f0-9]{64}$/;
const exactDocumentId = /^[a-f0-9]{32}$/;
const deliveryStates = new Set(['confirmed', 'not_started', 'unconfirmed']);
const neverSpawned = new Set(['EACCES', 'EAGAIN', 'EMFILE', 'ENFILE', 'ENOENT', 'ENOMEM', 'ENOTDIR', 'EPERM']);
const code = value => typeof value === 'string' && value.trim().toLowerCase().replace(/[\s-]+/g, '_');

function reportOutcome(result) {
  if (result?.status === null && !result.pid && !result.signal && neverSpawned.has(result.error?.code)) return 'not_started';
  if (result?.status !== 0 || result.error || result.signal) return 'unconfirmed';
  try {
    const receipt = JSON.parse(result.stdout);
    return receipt?.ok === true && !receipt.notFound && typeof receipt.messageId === 'string' && receipt.messageId.trim()
      ? 'confirmed' : 'unconfirmed';
  } catch { return 'unconfirmed'; }
}

function syncDirectory(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function stateDirectory(root) {
  const parts = ['automation', 'state', 'instructor-signature-reminder-alerts'];
  let directory = root;
  for (const part of ['', ...parts]) {
    if (part) {
      const parent = directory;
      directory = path.join(directory, part);
      try {
        fs.mkdirSync(directory, { mode: 0o700 });
        syncDirectory(parent);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || stat.mode & 0o022
      || part === parts.at(-1) && (stat.mode & 0o777) !== 0o700) throw new Error('Unsafe reminder alert directory');
  }
  return directory;
}

function readState(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, generation: 0, incidents: {}, recovery: null };
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid()
      || (stat.mode & 0o777) !== 0o600) throw new Error('Unsafe reminder alert state');
    const state = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (state?.version !== 1 || !Number.isSafeInteger(state.generation) || state.generation < 0
      || !state.incidents || Array.isArray(state.incidents) || typeof state.incidents !== 'object'
      || Object.entries(state.incidents).some(([key, value]) => !hash.test(key) || !deliveryStates.has(value))
      || (state.recovery !== null && !deliveryStates.has(state.recovery)))
      throw new Error('Invalid reminder alert state');
    return state;
  } finally { fs.closeSync(fd); }
}

function writeState(file, state) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(state));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
    syncDirectory(path.dirname(file));
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

export async function reportInstructorSignatureReminder({ reminder, documentId, send, automationRoot }) {
  if (reminder?.status !== 'review' && reminder?.status !== 'accepted') return 'ignored';
  if (typeof documentId !== 'string' || !exactDocumentId.test(documentId)
    || (reminder.documentId != null && reminder.documentId !== documentId)) return 'identity_unverified';
  const recovery = reminder.status === 'accepted';
  if (recovery && (reminder.documentId !== documentId || reminder.provider !== 'solapi'
    || !acceptedMemberSmsMarker({ ...reminder, key: `instructor_signature_reminder_${documentId}` })))
    return 'recovery_unverified';

  const reason = code(reminder.reason), stage = code(reminder.stage), candidate = code(reminder.sourceCode);
  if (!recovery && (!['preclaim', 'postclaim'].includes(stage) || !/^[a-z][a-z0-9_]{0,95}$/.test(reason)))
    return 'incident_unverified';
  const sourceCode = /^(?:instructor_(?:signature_reminder|reminder)_[a-z_]+|contract_reminder_[a-z_]+|member_sms_[a-z_]+|instructor_order_[a-z_]+)$/.test(candidate)
    ? candidate : 'unverified';
  const documentKey = digest(['instructor-signature-reminder-document', documentId]);
  const incident = digest([stage, reason, sourceCode]);

  let release, outcome;
  try {
    const directory = stateDirectory(automationRoot ?? archiveAutomationRoot());
    const file = path.join(directory, `${documentKey}.json`);
    release = await acquireStudioMateBrowserLock({ lockPath: path.join(directory, `${documentKey}.lock`),
      owner: 'instructor-signature-reminder-alert', waitMs: 0, staleMs: 180_000 });
    const state = readState(file);
    if (recovery && state.recovery === null && !Object.keys(state.incidents).length) return 'ignored';
    if (!recovery && state.recovery !== null) {
      state.generation += 1;
      state.incidents = {};
      state.recovery = null;
    }
    const prior = recovery ? state.recovery : state.incidents[incident];
    if (prior === 'confirmed') return 'deduplicated';
    if (prior === 'unconfirmed') return 'unconfirmed';
    const persist = status => {
      if (recovery) state.recovery = status;
      else state.incidents[incident] = status;
      writeState(file, state);
    };
    const eventId = digest(['instructor-signature-reminder-report', documentKey, state.generation,
      recovery ? 'recovery' : incident]);
    // A crash or ambiguous child exit after this write cannot authorize a new send.
    persist('unconfirmed');
    try { outcome = reportOutcome(send({ eventId, recovery, reason, stage, sourceCode })); }
    catch { outcome = 'unconfirmed'; }
    if (outcome !== 'unconfirmed') persist(outcome);
    return outcome;
  } catch {
    return outcome ? 'unconfirmed' : 'state_unavailable';
  } finally { await release?.().catch(() => {}); }
}
