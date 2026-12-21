/* Image sources and licences (server/seed/image-credits.json).
   imageSources() lists every image in the media library with its source, licence and how often the site uses it,
   for the read-only CMS page Library > Image sources. Images uploaded in the CMS that the register does not cover
   are flagged "No licence record". */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seed', 'image-credits.json');
let cache = null;
export function register() {
  if (!cache) { try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { cache = { files: {}, rules: [], external: [], licences: {} }; } }
  return cache;
}

export function creditFor(filename) {
  const r = register();
  if (r.files[filename]) return r.files[filename];
  const rule = r.rules.find(x => new RegExp(x.match).test(filename));
  if (rule) { const { match, ...rest } = rule; return rest; }
  return null;
}

export function imageSources() {
  const r = register();
  const media = db.prepare("SELECT filename, mime, size, created_at FROM media WHERE mime LIKE 'image/%' ORDER BY filename").all();
  // How many published or draft entries reference each file (one pass over all content).
  const uses = new Map();
  for (const { data } of db.prepare('SELECT data FROM entries').all())
    for (const m of data.matchAll(/\/uploads\/([\w.-]+\.(?:jpe?g|png|webp|gif|svg))/gi)) uses.set(m[1], (uses.get(m[1]) || 0) + 1);
  const rows = media.map(m => {
    const { url: page, ...c } = creditFor(m.filename) || {};
    return { file: m.filename, url: '/uploads/' + m.filename, size: m.size, added: m.created_at, uses: uses.get(m.filename) || 0,
      ...(Object.keys(c).length ? { ...c, page } : { category: 'Uploaded in the CMS', source: '', licence: '', status: 'missing', notes: 'No licence record. Record its source and licence before using it on the site.' }) };
  });
  for (const e of r.external || []) rows.push({ ...e, url: e.url, external: true, uses: 1 });
  return { rows, licences: r.licences || {} };
}
