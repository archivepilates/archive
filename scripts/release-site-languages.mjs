import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { archiveAutomationPath } from './lib/archive-automation-paths.mjs';
import { makeManifest, assertManifest } from './release-e261017-classroom.mjs';
import { buildLanguageScript, scriptPath, scriptTag, pages, homeFile } from './lib/site-languages.mjs';

const [target, mode, expected, ...extra] = process.argv.slice(2);
assert(['home', 'core'].includes(target) && ['--plan', '--apply'].includes(mode) && !extra.length);
const site = 'archive-pilates-' + target;
const origin = target === 'home' ? 'https://archivepilates.com' : 'https://core.archivepilates.com';
const versionPrefix = 'sites/' + site + '/versions/';
const apply = mode === '--apply';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 30000 }).trim();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const commit = git('rev-parse', 'HEAD');
const baseline = target === 'home' ? 'ccbbfcab80aa055c01323cf16f543575dae7dec6' : 'e7cabc1e30c7789df6d4d311b71a1e4c252137a3';
const previousScript = '/assets/archive-language-20261223.js';
const clean = () => {
  assert.equal(git('branch', '--show-current'), 'main');
  assert.equal(git('rev-parse', 'HEAD'), commit);
  assert.equal(git('rev-parse', 'origin/main'), commit);
  assert.equal(git('status', '--porcelain'), '');
};
if (apply) {
  assert(expected?.startsWith(versionPrefix));
  git('fetch', 'origin', 'main');
  clean();
}

const outputs = [];
function add(resource, url, bytes, old) {
  const compressed = gzipSync(bytes, { level: 9 });
  outputs.push({ resource, url, compressed, hash: sha(compressed), plain: sha(bytes), before: old && sha(old) });
}
if (target === 'home') {
  for (const route of pages) {
    const source = homeFile(route);
    const old = execFileSync('git', ['show', baseline + ':' + source]);
    const bytes = fs.readFileSync(source);
    const previousTag = scriptTag.replace(scriptPath, previousScript);
    assert.equal(old.toString().split(previousTag).length, 2, source);
    assert.equal(sha(old.toString().replace(previousTag, scriptTag)), sha(bytes), source);
    add(source.slice('official-home'.length), origin + route, bytes, old);
  }
  add(scriptPath, origin + scriptPath, buildLanguageScript());
} else {
  const source = 'core/rules/index.html';
  const old = execFileSync('git', ['show', baseline + ':' + source]);
  const bytes = fs.readFileSync(source);
  const note = /^          <div class="rule-note" id="public-languages-20261223"><strong>[^<>\r\n]+<\/strong><span>[^<>\r\n]+<\/span><\/div>\n/gm;
  assert.equal(bytes.toString().match(note)?.length, 1);
  assert.equal(sha(bytes.toString().replace(note, '')), sha(old));
  add('/rules/index.html', origin + '/rules/', bytes, old);
}

const account = 'archive-codex-operator@archive-pilates.iam.gserviceaccount.com';
const token = execFileSync('gcloud', ['auth','print-access-token','--account=' + account],
  { encoding: 'utf8', stdio: 'pipe', timeout: 30000 }).trim();
const api = 'https://firebasehosting.googleapis.com/v1beta1/';
async function request(name, method = 'GET', body) {
  assert(name.startsWith('sites/' + site + '/'));
  const res = await fetch(api + name, { method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw Error('Hosting ' + method + ': ' + res.status);
  return res.json();
}
const latest = async () => (await request('sites/' + site + '/releases?pageSize=1')).releases[0];
async function files(name) {
  const listing = await request(name + '/files?pageSize=1000');
  assert(!listing.nextPageToken && listing.files?.length);
  return listing.files;
}
async function checkLive(before) {
  for (const item of outputs) {
    if (before && !item.before) continue;
    const response = await fetch(item.url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert(response.ok && sha(Buffer.from(await response.arrayBuffer())) === (before ? item.before : item.plain), item.url);
  }
}
const prior = await latest();
const base = await request(prior.version.name);
assert(base.name === prior.version.name && base.name.startsWith(versionPrefix) && base.config);
if (expected) assert.equal(base.name, expected);
const list = await files(base.name);
const manifest = makeManifest(list, outputs[0].hash, outputs[0].resource);
if (target === 'home') {
  assert(Object.hasOwn(manifest, '/assets/imweb-my-classroom-20260723a.js'));
  assert(Object.hasOwn(manifest, previousScript));
}
for (const item of outputs) {
  assert.equal(Object.hasOwn(manifest, item.resource), !!item.before);
  manifest[item.resource] = item.hash;
}
await checkLive(true);
const report = { site, commit, baseline: base.name, fileCount: list.length,
  changes: outputs.map(({ resource, hash, plain, before }) => ({ resource, hash, plain, before })) };
console.log(JSON.stringify({ site, commit, baseline: base.name, count: list.length, resources: outputs.map(i => i.resource) }));
if (!apply) process.exit(0);

const dir = archiveAutomationPath('operations', target === 'home' ? 'imweb-option-language-20261226' : 'site-languages-20261223');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const lock = archiveAutomationPath('automation', 'locks', 'firebase-hosting-' + site + '.lock');
const record = (event, data) => fs.writeFileSync(path.join(dir, target + '-' + event + '.json'),
  JSON.stringify({ ...data, at: new Date().toISOString() }), { mode: 0o600, flag: 'wx', flush: true });
const fd = fs.openSync(lock, 'wx', 0o600);
try {
  fs.writeSync(fd, JSON.stringify({ pid: process.pid, task: 'site-languages' }));
  assert(!fs.existsSync(path.join(dir, target + '-intent.json')), 'Reconcile prior release before further action');
  const unchanged = async () => {
    clean();
    assert.equal((await latest()).name, prior.name);
  };
  await unchanged();
  const version = await request('sites/' + site + '/versions', 'POST', { config: base.config });
  assert(version.name.startsWith(versionPrefix) && version.name !== base.name);
  const fill = await request(version.name + ':populateFiles', 'POST', { files: manifest });
  const needed = fill.uploadRequiredHashes || [];
  assert(needed.every(hash => outputs.some(i => i.hash === hash)));
  for (const hash of new Set(needed)) {
    const url = new URL(fill.uploadUrl);
    assert(url.origin === 'https://upload-firebasehosting.googleapis.com' && !url.username && !url.password && !url.search && !url.hash);
    const res = await fetch(url.href + '/' + hash, { method: 'POST', redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' },
      body: outputs.find(i => i.hash === hash).compressed, signal: AbortSignal.timeout(30000) });
    assert(res.ok);
  }
  assertManifest(await files(version.name), manifest);
  assert.deepEqual((await request(version.name)).config, base.config);
  await unchanged();
  await request(version.name + '?updateMask=status', 'PATCH', { status: 'FINALIZED' });
  await unchanged();
  record('intent', { ...report, version: version.name });
  const release = await request('sites/' + site + '/releases?versionName=' + version.name, 'POST',
    { message: 'ARCHIVE PILATES browser languages: ' + target + ' ' + commit.slice(0, 12) });
  assert.equal(release.version.name, version.name);
  assert.equal((await latest()).name, release.name);
  assertManifest(await files(version.name), manifest);
  await checkLive(false);
  record('verified', { release: release.name, version: version.name, commit });
  console.log({ verified: true, version: version.name, count: Object.keys(manifest).length });
} finally {
  fs.closeSync(fd);
  fs.unlinkSync(lock);
}
