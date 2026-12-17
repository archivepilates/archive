#!/usr/bin/env node
import { archiveAutomationPath } from './lib/archive-automation-paths.mjs';
import { readFile, mkdir, writeFile, rename, lstat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLiveReader } from '../services/archivepilates-mcp/src/live-browser.mjs';
import { acquireStudioMateBrowserLock } from './lib/studiomate-browser-lock.mjs';
import { recentRecoveries } from './lib/notification-gap-readback.mjs';
import { notificationHint, observeNotificationHints, planNotificationRefresh,
  enqueueNotificationRefresh, acknowledgeNotificationRefresh } from './lib/studiomate-notification-ingress.mjs';

const stateDir = archiveAutomationPath('automation/state');
const statePath = path.join(stateDir, 'studiomate-notification-ingress.json');
const healthPath = archiveAutomationPath('automation/reports/notification-ingress/query-alert-state.json');
const require = createRequire(import.meta.url);

// Failures must not advance the hint cursor. Throttle from the existing local
// health receipt instead, even if the cloud status write was unavailable.
export function notificationReadDelay(health, now) {
  const count = health?.consecutiveFailures;
  const at = Date.parse(health?.lastRunFinishedAt);
  if (health?.lastOutcome !== 'read_failure' || !Number.isSafeInteger(count) || count < 3 ||
      !Number.isFinite(at) || at > now) return 0;
  const delay = count === 3 ? 120000 : count === 4 ? 240000 : 300000;
  return Math.max(0, at + delay - now);
}

async function lastHealth() {
  try {
    const stat = await lstat(healthPath);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077 || stat.size > 32768)
      throw new Error('notification_health_review_required');
    return JSON.parse(await readFile(healthPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export async function observeStudioMateNotifications({ apply = false, forceRead = false,
  readOnly = false, now = Date.now(), read = null, db = null } = {}) {
  let release, reader, continuityLost = false;
  try {
    try { release = await acquireStudioMateBrowserLock({ owner: 'notification-ingress-state',
      lockPath: archiveAutomationPath('automation/locks/studiomate-notification-ingress.lock'), waitMs: 0 }); }
    catch (error) {
      if (String(error?.message).includes('profile is locked by')) return { ok: true, status: 'busy' };
      throw error;
    }
    const previous = await readState();
    continuityLost = !!previous?.continuityLost;
    if (!forceRead && previous?.nextPollAt > now) return { ok: true, status: 'not_due' };
    const health = apply && !readOnly ? await lastHealth() : null;
    const delay = notificationReadDelay(health, now);
    if (!forceRead && delay) return { ok: true, status: 'not_due', retryAfterMs: delay };
    reader = read ? null : createLiveReader({ budgetMs: 60_000,
      acquire: () => acquireStudioMateBrowserLock({ owner: 'notification-ingress-read', waitMs: 0 }) });
    const source = await (read ? read() : reader.getNotifications());
    const observed = observeNotificationHints(previous, source.rows.map(notificationHint), now);
    continuityLost = !!observed.state.continuityLost;
    // Never emit names, message bodies, credentials, or raw browser errors.
    if (readOnly) return { ok: true, status: 'read_only', received: observed.received,
      hints: source.rows.map(notificationHint), checkedAt: source.checkedAt,
      coverage: source.coverage, continuityLost, currentContinuityLost: observed.continuityLost,
      livePushVerified: false, externalActions: 0 };
    let next = observed.state;
    if (health?.lastOutcome === 'read_failure' && health.consecutiveFailures >= 3) {
      // A rendered list is a bounded window, never a proof of full coverage.
      next.continuityLost = continuityLost = true;
      if (health.firstFailureAt && next.lastRecoveredGap?.firstFailureAt !== health.firstFailureAt) {
        next.recentRecoveredGaps = recentRecoveries(previous, now);
        next.lastRecoveredGap = { lastSuccessAt: previous?.observedAt || null,
          firstFailureAt: health.firstFailureAt, recoveredAt: source.checkedAt };
        next.recentRecoveredGaps = recentRecoveries(next, Date.parse(source.checkedAt));
      }
    }
    const plan = planNotificationRefresh(next, now);
    let routing = { status: apply ? plan.status : 'shadow' };
    if (apply && plan.status === 'ready') {
      if (!db) {
        const admin = require('../firebase/kangsain-functions/functions/node_modules/firebase-admin');
        const projectId = process.env.GOOGLE_CLOUD_PROJECT || 'archive-pilates';
        if (projectId !== 'archive-pilates') throw new Error('notification_project_mismatch');
        if (!admin.apps.length) admin.initializeApp({ projectId });
        db = admin.firestore();
      }
      routing = await enqueueNotificationRefresh({ db, plan, timestamp: new Date(now) });
      if (['queued', 'duplicate', 'coalesced'].includes(routing.status)) {
        next = acknowledgeNotificationRefresh(next, plan, now);
        next.lastRequestId = routing.requestId;
      }
    }
    await saveState(next);
    return { ok: true, status: observed.baseline ? 'baseline' : 'observed',
      received: observed.received, newHints: observed.newHints, actionable: observed.actionable,
      kinds: observed.kinds, continuityLost, currentContinuityLost: observed.continuityLost, routing,
      transport: next.transport, livePushVerified: false, checkedAt: source.checkedAt,
      externalActions: 0 };
  } catch (error) {
    if (error?.code === 'LIVE_BUSY') return { ok: true, status: 'browser_busy', externalActions: 0 };
    return { ok: false, status: 'review', code: /^LIVE_[A-Z_]+$/.test(error?.code || '') ? error.code : 'NOTIFICATION_INGRESS_FAILED',
      ...(error?.notificationReason && !read ? { reason: error.notificationReason } : {}),
      continuityLost, externalActions: 0 };
  } finally {
    try {
      await reader?.close();
    } catch {
      return { ok: false, status: 'review', code: 'LIVE_CLEANUP_REQUIRED', continuityLost, externalActions: 0 };
    } finally {
      await release?.();
    }
  }
}

async function readState() {
  try { return JSON.parse(await readFile(statePath, 'utf8')); }
  catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
}
async function saveState(value) {
  await mkdir(stateDir, { recursive: true });
  const temporary = `${statePath}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, statePath);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = new Set(process.argv.slice(2));
  if ([...args].some(arg => !['--apply', '--force-read', '--read-only'].includes(arg)) || (args.has('--apply') && args.has('--read-only')))
    throw new Error('Use --apply, --force-read, or --read-only');
  const result = await observeStudioMateNotifications({ apply: args.has('--apply'), forceRead: args.has('--force-read'), readOnly: args.has('--read-only') });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
