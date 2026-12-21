// Translation check for all published public content and the site's interface wording.
//   npm run i18n:check            → coverage per content type and language; exits 1 if anything is missing
//   npm run i18n:check -- --list  → also lists every incomplete item
import { coverageReport, TARGET_LANGS } from '../server/translate.js';
import { entries } from '../server/db.js';
import { codeStrings } from './ui-strings.mjs';

const list = process.argv.includes('--list');
const rows = coverageReport();
const by = {};
for (const r of rows) {
  const b = by[r.collection] = by[r.collection] || {};
  const c = b[r.lang] = b[r.lang] || { fields: 0, done: 0, machine: 0, items: 0, incomplete: [] };
  c.fields += r.total; c.done += r.done; c.machine += r.machine; c.items++;
  if (r.done < r.total) c.incomplete.push(`${r.id} (${r.total - r.done})`);
}
let missing = 0, machine = 0;
const pad = (s, n) => String(s).padEnd(n);
console.log(pad('Content', 22) + TARGET_LANGS.map(l => pad(l.toUpperCase(), 9)).join(''));
for (const [col, b] of Object.entries(by)) {
  console.log(pad(col === '_singleton' ? 'pages' : col, 22) + TARGET_LANGS.map(l => { const c = b[l]; missing += c.fields - c.done; machine += c.machine; return pad(c.fields ? Math.floor(c.done / c.fields * 100) + '%' : '—', 9); }).join(''));
  if (list) for (const l of TARGET_LANGS) if (b[l].incomplete.length) console.log(`    ${l}: ${b[l].incomplete.slice(0, 12).join(', ')}${b[l].incomplete.length > 12 ? ` … +${b[l].incomplete.length - 12}` : ''}`);
}
const D = entries.get('_singleton', 'i18n')?.data || {};
const keys = [...new Set([...Object.keys(D.en || {}), ...codeStrings()])];
const ui = Object.fromEntries(TARGET_LANGS.map(l => [l, keys.filter(k => !(D[l] || {})[k]).length]));
console.log(pad('interface strings', 22) + TARGET_LANGS.map(l => pad(ui[l] ? `${ui[l]} missing` : '100%', 13)).join(''));
const uiMissing = Object.values(ui).reduce((a, b) => a + b, 0);
console.log(`\n${missing + uiMissing ? `${missing} content field(s) and ${uiMissing} interface string(s) still need translating.` : 'All public content and interface strings are translated.'} ${machine} field(s) are machine-translated and awaiting review in the CMS.`);
process.exit(missing + uiMissing ? 1 : 0);
