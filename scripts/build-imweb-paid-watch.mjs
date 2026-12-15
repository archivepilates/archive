import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { archiveAutomationPath } from './lib/archive-automation-paths.mjs';
import { paidSourceCheck, renderPaidWatch } from './lib/imweb-paid-watch.mjs';
import { staffImweb, staffPages } from './lib/imweb-staff-video-sync.mjs';

export function buildPaidWatch(file, { read = staffImweb, root = archiveAutomationPath('operations') } = {}) {
  const input = path.resolve(file);
  const folder = path.dirname(input);
  const stat = fs.lstatSync(input);
  const dir = fs.lstatSync(folder);
  if (!input.startsWith(root + path.sep) || fs.realpathSync(input) !== input || !stat.isFile()
      || stat.uid !== process.getuid() || stat.mode & 0o077 || stat.nlink !== 1
      || dir.uid !== process.getuid() || dir.mode & 0o077) throw Error('Private operations input required');
  const row = JSON.parse(fs.readFileSync(input, 'utf8'));
  const { pageTitle, html } = renderPaidWatch(row);
  paidSourceCheck([row], read, staffPages, { published: false });
  const output = path.join(folder, row.code + '-watch-widget.html');
  // A fresh fragment only: never copy, append to, or overwrite an existing lesson.
  fs.writeFileSync(output, html, { flag: 'wx', mode: 0o600 });
  return { code: row.code, pageTitle, output, published: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw Error('Use one private manifest');
    console.log(JSON.stringify(buildPaidWatch(process.argv[2])));
  } catch (error) {
    console.error(error.message.startsWith('Paid watch:') ? error.message : 'No widget created: ' + (error.code || 'check private manifest'));
    process.exitCode = 1;
  }
}
