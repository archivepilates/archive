import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installLanguages, publicShopPage } from '../../official-home/assets/lang/language.mjs';

export const scriptPath = '/assets/archive-language-20261226.js';
export const scriptTag = '<script defer src="https://archivepilates.com' + scriptPath + '"></script>';
export const imwebTag = '<script>if ((' + publicShopPage.toString() + ')()) {' +
  'const s=document.createElement("script");s.src="https://archivepilates.com' + scriptPath +
  '";document.head.appendChild(s);}</script>';
export const pages = ['/', '/instructor-lessons', '/teams', ...['kihyo','minjin','eunyoung','chorim','yuri'].map(x => '/teams/' + x)];
export const homeFile = url => 'official-home' + (url === '/' ? '' : url) + '/index.html';

export function buildLanguageScript() {
  const folder = new URL('../../official-home/assets/lang/', import.meta.url);
  const copy = Object.create(null);
  for (const name of ['home', 'shop', 'videos', 'shared']) {
    const data = JSON.parse(fs.readFileSync(new URL(name + '.json', folder), 'utf8'));
    for (const [key, values] of Object.entries(data)) {
      assert(key && key === key.trim().replace(/\s+/g, ' ') && !['__proto__','constructor','prototype'].includes(key), key);
      assert(Array.isArray(values) && values.length === 2 && values.every(s => typeof s === 'string' && s.trim()), key);
      copy[key] = values;
      // Imweb's catalogue, topic filter and recommendation widget reuse the same title.
      const title = name === 'videos' && key.match(/^(?:ARCHIVE METHOD )?(리포머|체어|캐딜락|바렐) (.+) \((A[A-Z0-9-]+)\)$/);
      if (title) {
        const [, apparatus, topic, code] = title;
        const card = values.map(s => s.replace(/^ARCHIVE METHOD /, ''));
        const short = card.map(s => s.replace(/\s*[（(]A[A-Z0-9-]+[)）]$/, ''));
        copy[apparatus + ' · ' + topic + ' (' + code + ')'] = card;
        copy[apparatus + ' ' + topic] = short;
        copy[topic] ??= short.map(s => s.replace(/^[^:：]+[:：]\s*/, ''));
      }
    }
  }
  const css = fs.readFileSync(new URL('language.css', folder), 'utf8');
  return Buffer.from('(' + installLanguages.toString() + ')(' + JSON.stringify(copy) + ',' + JSON.stringify(css) + ',' + publicShopPage.toString() + ');\n');
}
