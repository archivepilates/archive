import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { assertMethod10BPaidCatalog } from '../release-method10-b-paid-classroom.mjs';
import { METHOD10_B_PAID_PRIVATE_ROOT, privateReleaseStore } from '../release-team-261120-classroom.mjs';

const deployedFile = new URL('../../official-home/assets/imweb-my-classroom-20260723a.js', import.meta.url);
const source = fs.readFileSync(deployedFile, 'utf8');
const before = source.replace(/(    \{"code":"AR7"[^\n]+),\n    \{"code":"ACH10"[^\n]+\n    \{"code":"ACA7"[^\n]+\n/, '$1\n');

test('allows exactly the approved ACH10 and ACA7 catalog additions', () => {
  assert.notEqual(before, source);
  assert.doesNotThrow(() => assertMethod10BPaidCatalog(before, source));
  for (const changed of [
    source.replace('archive-method-watch-aca7', 'wrong-page'),
    source.replace('ARCHIVE METHOD', 'changed'),
    source.replace('private-lesson-method10-b-261128', 'changed'),
    source.replace(/    \{"code":"ACH10"[^\n]+\n/, ''),
  ]) {
    assert.notEqual(source, changed);
    assert.throws(() => assertMethod10BPaidCatalog(before, changed), /only the two approved/);
  }
  assert.throws(() => assertMethod10BPaidCatalog(source, source), /only the two approved/);
});

test('uses its own private classroom journal and the existing site-wide lock', () => {
  const store = privateReleaseStore('classroom', fs, { privateRoot: METHOD10_B_PAID_PRIVATE_ROOT });
  assert.equal(store.file, `${METHOD10_B_PAID_PRIVATE_ROOT}/classroom-release.json`);
  assert.equal(store.lock, privateReleaseStore('classroom').lock);
  assert.throws(() => privateReleaseStore('core-rules', fs, { privateRoot: METHOD10_B_PAID_PRIVATE_ROOT }), /Unknown/);
});
