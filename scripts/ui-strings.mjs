// Every T('literal') in the public site's code (strings with ${…} expressions are skipped: they are built at runtime).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function codeStrings() {
  const dir = path.join(ROOT, 'web', 'src', 'site');
  const set = new Set();
  if (!fs.existsSync(dir)) return []; // release package (no sources): the strings already in the CMS are used
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.jsx') || f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/\bT\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      const s = m[2].replace(/\\(["'`\\])/g, '$1');
      if (s && !s.includes('${')) set.add(s);
    }
  }
  return [...set];
}
