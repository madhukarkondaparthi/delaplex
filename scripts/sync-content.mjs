// Brings an existing CMS database up to date with server/seed/content.json without a full reset.
//
//   npm run content:sync              – dry run: lists what would change
//   npm run content:sync -- --apply   – applies the changes
//
// An item is updated only if nobody changed it in the CMS since the previous seed (it still equals the committed
// server/seed/content.json, or the file given with --base). Items edited in the CMS are skipped and listed.
// Every update is saved as a revision (by "content sync"), so it can be rolled back from the CMS.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { db, entries, tx } from '../server/db.js';
import { config, ROOT } from '../server/config.js';
import { collections, singletons as singletonSchemas } from '../shared/schema.js';
import { mergeTranslations } from '../server/translate.js';
const singletonFields = id => singletonSchemas[id]?.fields;

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const baseArg = args[args.indexOf('--base') + 1];
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'seed', 'content.json'), 'utf8'));
// Baseline = the seed this database was last loaded from: --base, else the committed seed (git), else the previous
// release's seed shipped as server/seed/baseline.json (production servers have no git). Items still equal to the
// baseline were not edited in the CMS and are updated; without any baseline only NEW items are added.
let base;
try {
  base = JSON.parse(args.includes('--base') ? fs.readFileSync(baseArg, 'utf8')
    : execFileSync('git', ['show', 'HEAD:server/seed/content.json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }));
} catch {
  const shipped = path.join(ROOT, 'server', 'seed', 'baseline.json');
  if (fs.existsSync(shipped)) {
    base = JSON.parse(fs.readFileSync(shipped, 'utf8'));
    console.log(`Baseline: release ${base.version || '(previous)'} seed. Items edited in the CMS since then are left as they are.\n`);
  } else {
    base = { collections: {}, singletons: {} };
    console.log('No baseline (no git history): adding new items only; existing items are left as they are.\n');
  }
}

// Saving in the CMS adds blank ("") fields and empty lists; they don't count as an edit.
const norm = v => Array.isArray(v) ? v.map(norm) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null && !(Array.isArray(x) && !x.length)).map(([k, x]) => [k, norm(x)]).sort(([x], [y]) => x.localeCompare(y))) : v;
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
// English content only: translations (_i18n) are not edits of the page; they are merged separately below.
const en = d => { const { _i18n, ...r } = d || {}; return r; };
const report = { added: [], updated: [], reordered: [], removed: [], skipped: [] };
const plan = [];

// Older releases' seeds (shipped in baseline.json as "older"): a server that skipped a release still has items equal
// to an older seed. Those were not edited in the CMS either.
const olderBases = base.older || [];
const olderItem = (collection, id) => olderBases.map(b => collection === '_singleton' ? b.singletons?.[id]
  : (b.collections?.[collection] || []).find(x => x[collections[collection].idField] === id)).filter(Boolean).map(({ _status, ...x }) => x);

function consider(collection, id, next, prev, sort, newStatus = 'published', prevStatus = newStatus, sortWas = []) {
  const cur = entries.get(collection, id);
  const label = `${collection === '_singleton' ? 'page' : collection}/${id}`;
  if (!cur) { if (next) { report.added.push(label + (newStatus === 'draft' ? ' (draft)' : '')); plan.push(() => entries.upsert(collection, id, next, { sort, status: newStatus, user: 'content sync' })); } return; }
  if (!next) {
    if (prev && same(cur.data, prev)) { report.removed.push(label); plan.push(() => entries.remove(collection, id)); }
    else if (prev) report.skipped.push(label + ' (edited in the CMS — not removed)');
    return;
  }
  // A seed item that went from draft to published is published too, unless it was edited in the CMS.
  const publish = prevStatus === 'draft' && newStatus !== 'draft' && cur.status === 'draft';
  if (same(en(cur.data), en(next)) && !publish) {
    // Unchanged content but a new position in the seed (e.g. a team reordered): follow it, unless the item was
    // moved in the CMS (its position no longer matches any earlier release).
    if (sort != null && cur.sort !== sort && sortWas.includes(cur.sort)) { report.reordered.push(label); plan.push(() => db.prepare('UPDATE entries SET sort = ? WHERE collection = ? AND id = ?').run(sort, collection, id)); }
    return;
  }
  if (prev && !same(en(cur.data), en(prev)) && !olderItem(collection, id).some(o => same(en(cur.data), en(o)))) { report.skipped.push(label + ' (edited in the CMS)'); return; }
  // Not in the previous seed: only replace what content sync itself wrote last (never a person's edits).
  if (!prev && cur.updated_by && !/^(content sync|translation)/.test(String(cur.updated_by))) { report.skipped.push(label + ` (last saved by ${String(cur.updated_by).replace(/@.*/, '@…')})`); return; }
  report.updated.push(label + (publish ? ' (now published)' : ''));
  // Translations already in the CMS are kept (their bookkeeping notices if the English changed).
  let merged = { ...next, _i18n: { ...(next._i18n || {}), ...(cur.data._i18n || {}) } };
  // …except out-of-date machine translations, which give way to the seed's translation of the new English.
  const fields = collection === '_singleton' ? singletonFields(id) : collections[collection]?.fields;
  if (fields && next._i18n?._meta) merged = mergeTranslations(fields, merged, next).data || merged;
  if (!Object.keys(merged._i18n).length) delete merged._i18n;
  plan.push(() => entries.upsert(collection, id, merged, { status: publish ? 'published' : cur.status, sort, user: 'content sync' }));
}

for (const [name, items] of Object.entries(seed.collections)) {
  const idf = collections[name].idField;
  const prevById = new Map((base.collections[name] || []).map(({ _status, ...x }) => [x[idf], x]));
  const prevStatus = new Map((base.collections[name] || []).map(x => [x[idf], x._status || 'published']));
  const nextIds = new Set(items.map(x => x[idf]));
  const positions = id => [base, ...olderBases].map(b => (b.collections?.[name] || []).findIndex(x => x[idf] === id)).filter(n => n >= 0);
  items.forEach((item, i) => { const { _status, ...data } = item; consider(name, data[idf], data, prevById.get(data[idf]), i, _status, prevStatus.get(data[idf]), positions(data[idf])); });
  for (const [id, prev] of prevById) if (!nextIds.has(id)) consider(name, id, null, prev);
}
for (const [name, data] of Object.entries(seed.singletons)) consider('_singleton', name, data, base.singletons?.[name]);

// Seed images that are not in uploads/ yet.
const mediaDir = path.join(ROOT, 'server', 'seed', 'media');
const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const newMedia = fs.readdirSync(mediaDir).filter(f => !f.startsWith('logo') && !fs.existsSync(path.join(config.uploadsDir, f)));

// Translations: filled into existing items where they have none yet and the English is the text that was translated
// (also on the live server, where existing items are otherwise left alone). Nothing is overwritten.
{
  const { singletons } = await import('../shared/schema.js');
  report.translations = [];
  const merge = (collection, id, fields, seedItem) => {
    if (!seedItem?._i18n?._meta || !fields) return;
    const cur = entries.get(collection, id);
    const label = `${collection === '_singleton' ? 'page' : collection}/${id}`;
    if (!cur || [...report.added, ...report.updated].some(l => l === label || l.startsWith(label + ' '))) return; // already being replaced by the seed version
    const { data, added } = mergeTranslations(fields, cur.data, seedItem);
    if (!added) return;
    report.translations.push(`${collection === '_singleton' ? 'page' : collection}/${id}: ${added} field(s)`);
    plan.push(() => entries.upsert(collection, id, data, { status: cur.status, sort: cur.sort, user: 'content sync (translations)' }));
  };
  for (const [name, items] of Object.entries(seed.collections)) for (const it of items) merge(name, it[collections[name].idField], collections[name].fields, it);
  for (const [name, data] of Object.entries(seed.singletons)) merge('_singleton', name, singletons[name]?.fields, data);
}
// House style (1.8.2): no long dashes in translations. server/seed/copyedit-i18n.json maps old translated sentences to
// their rewrites; applied to translation text nobody saved in the CMS (no bookkeeping, or still machine-made).
{
  const file = path.join(ROOT, 'server', 'seed', 'copyedit-i18n.json');
  if (fs.existsSync(file)) {
    const M = JSON.parse(fs.readFileSync(file, 'utf8'));
    const pairs = Object.fromEntries(Object.entries(M).map(([l, m]) => [l, Object.entries(m).sort((a, b) => b[0].length - a[0].length)]));
    const edit = (v, lang, meta, at = []) => {
      if (typeof v === 'string') {
        if (!/[—–]/.test(v) || meta?.[at.join('.')]?.m === 0) return v;
        return pairs[lang].reduce((t, [a, b]) => t.includes(a) ? t.split(a).join(b) : t, v);
      }
      if (Array.isArray(v)) return v.map((x, i) => edit(x, lang, meta, [...at, i]));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, edit(x, lang, meta, [...at, k])]));
      return v;
    };
    const fixTranslations = d => {
      const out = structuredClone(d);
      for (const lang of Object.keys(pairs)) {
        if (out._i18n?.[lang]) out._i18n[lang] = edit(out._i18n[lang], lang, out._i18n._meta?.[lang]);
        if (out[lang] && typeof out[lang] === 'object' && !out._i18n) out[lang] = edit(out[lang], lang, null); // interface strings page
      }
      return out;
    };
    report.translationStyle = [];
    for (const r of db.prepare("SELECT collection, id FROM entries").all()) {
      const cur = entries.get(r.collection, r.id);
      if (!cur?.data || (r.id !== 'i18n' && !cur.data._i18n)) continue;
      if (JSON.stringify(fixTranslations(cur.data)) === JSON.stringify(cur.data)) continue;
      report.translationStyle.push(`${r.collection === '_singleton' ? 'page' : r.collection}/${r.id}`);
      plan.push(() => { // re-read: earlier steps may have replaced the item
        const now = entries.get(r.collection, r.id), next = fixTranslations(now.data);
        if (JSON.stringify(next) !== JSON.stringify(now.data)) entries.upsert(r.collection, r.id, next, { status: now.status, sort: now.sort, user: 'content sync (translations)' });
      });
    }
  }
}
for (const [k, v] of Object.entries(report)) if (v.length) console.log(`${k} (${v.length}):\n  ` + v.join('\n  '));
console.log(`new images: ${newMedia.length}`);
if (!apply) { console.log('\nDry run. Re-run with --apply to make these changes.'); process.exit(0); }

fs.mkdirSync(config.uploadsDir, { recursive: true });
for (const f of newMedia) {
  const dest = path.join(config.uploadsDir, f);
  fs.copyFileSync(path.join(mediaDir, f), dest);
  db.prepare('INSERT OR IGNORE INTO media (filename, original, mime, size) VALUES (?, ?, ?, ?)').run(f, f, mime[path.extname(f)] || 'application/octet-stream', fs.statSync(dest).size);
}
tx(() => plan.forEach(fn => fn()));
console.log(`\nApplied ${plan.length} change(s), copied ${newMedia.length} image(s).`);
