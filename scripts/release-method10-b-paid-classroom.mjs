import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { METHOD10_B_PAID_PRIVATE_ROOT, RELEASE_TARGETS, privateReleaseStore,
  releaseArguments, releaseTeamClassroom } from './release-team-261120-classroom.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const anchor = '    {"code":"AR7","path":"/archive-method-watch-ar7","title":"리포머 외부 피드백2 (AR7)"}';
const entries = [
  '    {"code":"ACH10","path":"/archive-method-watch-ach10","title":"체어 전신 통합 움직임 (ACH10)"}',
  '    {"code":"ACA7","path":"/archive-method-watch-aca7","title":"캐딜락 전신 통합 움직임 (ACA7)"}',
];

export function assertMethod10BPaidCatalog(before, source) {
  const needle = `${anchor}\n  ];\n  // <archive-paid-video-classroom-catalog:end>`;
  if (before.split(needle).length !== 2 || /"code":"(?:ACH10|ACA7)"|\/archive-method-watch-(?:ach10|aca7)/.test(before)
    || source !== before.replace(needle, needle.replace(anchor, [anchor, ...entries].join(',\n')))) {
    throw Error('The release must add only the two approved paid classroom entries');
  }
}

async function main(args) {
  const { target, baseCommit } = releaseArguments(args);
  if (target !== 'classroom') throw Error('Only the classroom asset may be released');
  const spec = RELEASE_TARGETS.classroom;
  const before = execFileSync('git', ['show', `${baseCommit}:${spec.source}`], { cwd: root, encoding: 'utf8' });
  const readSource = file => {
    if (file !== spec.source) throw Error('Unexpected release source');
    const bytes = fs.readFileSync(path.join(root, file));
    assertMethod10BPaidCatalog(before, bytes.toString('utf8'));
    return bytes;
  };
  const result = await releaseTeamClassroom({
    args, root, readSource, lessonLabel: '261128',
    store: privateReleaseStore(target, fs, { privateRoot: METHOD10_B_PAID_PRIVATE_ROOT }),
  });
  console.log(JSON.stringify({
    state: result.state, verified: result.verified === true, changedPaths: result.changedPaths,
    baselineVersion: result.baselineVersion, createdVersion: result.createdVersion,
  }));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
