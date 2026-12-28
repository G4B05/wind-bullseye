// Writes a hash of the app shell into sw.js so installed apps see the new release.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const at = f => new URL(f, import.meta.url);
export function shellVersion() {
  const sw = readFileSync(at('sw.js'), 'utf8').replace(/const VERSION = '.*?'/, '');
  const files = [...sw.match(/const SHELL = \[([\s\S]*?)\]/)[1].matchAll(/'(.*?)'/g)].map(m => m[1]).filter(f => f !== './');
  const h = createHash('sha256').update(sw);
  for (const f of files) h.update(f).update(readFileSync(at(f)));
  return h.digest('hex').slice(0, 10);
}
export const stampedVersion = () => readFileSync(at('sw.js'), 'utf8').match(/const VERSION = '(.*?)'/)[1];

if (process.argv[1] && import.meta.url.endsWith('/' + process.argv[1].split('/').pop())) {
  const v = shellVersion();
  writeFileSync(at('sw.js'), readFileSync(at('sw.js'), 'utf8').replace(/const VERSION = '.*?'/, `const VERSION = '${v}'`));
  console.log('Stamped', v);
}
