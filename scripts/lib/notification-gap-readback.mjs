import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { archiveAutomationPath } from './archive-automation-paths.mjs';

// Retain timestamps only. Several disruptions before one successful scheduled
// collection share a single comparison of the latest snapshot, not an event replay.
export function recentRecoveries(state, now) {
  const history = Array.isArray(state?.recentRecoveredGaps) ? state.recentRecoveredGaps : [];
  const byFailure = new Map();
  for (const gap of [...history, state?.lastRecoveredGap]) {
    if (!gap) continue;
    const { lastSuccessAt, firstFailureAt, recoveredAt } = gap;
    const recovered = Date.parse(recoveredAt);
    if (!(Date.parse(firstFailureAt) < recovered && recovered <= now && now - recovered < 86400000)) continue;
    byFailure.set(firstFailureAt, { lastSuccessAt: lastSuccessAt || null, firstFailureAt, recoveredAt });
  }
  return [...byFailure.values()].sort((a, b) => Date.parse(a.recoveredAt) - Date.parse(b.recoveredAt)).slice(-32);
}

export function pendingGapReadback(reportDir, now = Date.now()) {
  try {
    const file = archiveAutomationPath('automation/state/studiomate-notification-ingress.json');
    const gaps = recentRecoveries(JSON.parse(readFileSync(file, 'utf8')), now);
    if (!gaps.length) return null;
    const completed = new Set();
    const reports = readdirSync(reportDir).filter(name => name.endsWith('-run-apply.json')).sort().reverse();
    for (const name of reports.slice(0, 32)) {
      const previous = JSON.parse(readFileSync(path.join(reportDir, name), 'utf8'));
      if (Date.parse(previous.finishedAt) < Date.parse(gaps[0].recoveredAt)) break;
      const compared = previous.gapReadback;
      if (!compared || compared.status === 'incomplete') continue;
      completed.add(compared.recoveredAt);
      for (const gap of compared.coveredGaps || []) completed.add(gap.recoveredAt);
    }
    const pending = gaps.filter(gap => !completed.has(gap.recoveredAt));
    if (pending.length < 2) return pending[0] ?? null;
    return { ...pending.at(-1), coveredGaps: pending };
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('알림 공백 대조 시점 확인 필요');
    return null;
  }
}

export function gapReadbackStatus(steps) {
  let review = false;
  for (const name of ['memberProfiles', 'reservations', 'deletedClassLogs']) {
    const step = steps.find(s => s.name === name);
    const counts = step?.stdout?.gapReadback;
    if (!counts || step.exitCode !== 0 || !step.stdout.sourceImportId || counts.unverified ||
        !Number.isSafeInteger(counts.planned) || counts.planned < (name === 'memberProfiles' ? 1 : 0)) return 'incomplete';
    if (counts.matched !== counts.planned || counts.missing || counts.different || counts.duplicate) review = true;
  }
  return review ? 'review' : 'planned_rows_matched';
}

// Recompute from live fields, not the stored import hash. Report counts only.
export async function compareImport(db, collection, expected, idKey, fingerprint) {
  const counts = { planned: expected.length, matched: 0, missing: 0, different: 0, duplicate: 0, unverified: 0 };
  const byId = new Map();
  for (const row of expected) {
    const id = row[idKey];
    if (typeof id !== 'string' || !id || id.includes('/') || row.studioId !== '5330') counts.unverified++;
    else if (byId.has(id)) counts.duplicate++;
    else byId.set(id, row);
  }
  const ids = [...byId.keys()];
  if (ids.length > 2500) counts.unverified += ids.length;
  else {
    try {
      for (let start = 0; start < ids.length; start += 100) {
        const keys = ids.slice(start, start + 100);
        const docs = await db.getAll(...keys.map(id => db.collection(collection).doc(id)));
        const lookup = new Map(docs.map(doc => [doc.id, doc]));
        for (const key of keys) {
          const doc = lookup.get(key);
          if (!doc) counts.unverified++;
          else if (!doc.exists) counts.missing++;
          else {
            const current = doc.data();
            if (current.studioId !== '5330' || fingerprint(current) !== fingerprint(byId.get(key))) counts.different++;
            else counts.matched++;
          }
        }
      }
    } catch {
      counts.unverified = counts.planned - counts.matched - counts.missing - counts.different - counts.duplicate;
    }
  }
  return counts;
}
