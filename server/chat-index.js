// Knowledge index for the website assistant: published website content split into ~300-word passages, each with its title
// and site address, searched with BM25 (in memory — no extra service, no embeddings). One index per language: the
// visitor's language plus English. Rebuilt at start-up and shortly after any content change (markStale).
import { entries } from './db.js';
import { collections, singletons } from '../shared/schema.js';
import { localize, BASE_LANG } from '../shared/i18n.js';

const SKIP_KEY = /^(_i18n|id|sort|status|img|image|images|photo|logo|icon|pdf|file|url|href|to|link|linkedin|video|notifyEmails|email|privacyEmail|entityId|regions|group|pillar|caps|tags|color|theme|seo|lang|code|hidden|sample|featured)$/i;
const SKIP_VAL = /^(\/uploads\/|https?:\/\/|mailto:|tel:|#)/;
const WORDS_PER_CHUNK = 300;

/** Which content is searchable, its title and the page it lives on (path inside a region: /services/…). */
const SOURCES = [
  ['pillars', d => d.name, d => `/services/${d.id}`],
  ['capabilities', d => d.name, d => `/services/${d.pillar}/${d.id}`],
  ['industries', d => d.name, d => `/industries/${d.id}`],
  ['partners', d => d.name, d => `/partners/${d.id}`],
  ['insights', d => d.title, d => `/insights/${d.id}`],
  ['events', d => d.title, d => `/events/${d.id}`],
  ['awards', d => d.title || d.name, () => '/awards'],
  ['leaders', d => d.name, () => '/about'],
  ['offices', d => `Delaplex office: ${d.city}`, () => '/contact'],
  ['jobs', d => d.title, () => '/careers']
];
const PAGES = [['home', 'Delaplex home page', '/'], ['about', 'About Delaplex', '/about'], ['contact', 'Contact Delaplex', '/contact'], ['ai', 'AI at Delaplex', '/ai-readiness'], ['awardsPage', 'Awards and certifications', '/awards']];

function flatten(v, out = [], key = '') {
  if (v == null || SKIP_KEY.test(key)) return out;
  if (typeof v === 'string') { const s = v.trim(); if (s && !SKIP_VAL.test(s) && s.length > 2) out.push(s.replace(/[#*_>`]+/g, ' ')); }
  else if (typeof v === 'number') { /* numbers alone carry no meaning */ }
  else if (Array.isArray(v)) v.forEach(x => flatten(x, out, ''));
  else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) flatten(x, out, k);
  return out;
}
const loc = (fields, data, lang) => { const { _i18n, ...base } = data || {}; return lang !== BASE_LANG && fields ? localize(fields, base, _i18n?.[lang]) : base; };

/** Words for search: lower-case letters and digits; Japanese/Chinese text as overlapping 2-character pieces. */
export function tokens(text) {
  const out = [];
  for (const m of String(text).toLowerCase().normalize('NFKC').matchAll(/[\p{L}\p{N}]+/gu)) {
    const w = m[0];
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w)) { for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2)); if (w.length === 1) out.push(w); }
    else if (w.length > 1 && !STOP.has(w)) out.push(w);
  }
  return out;
}
const STOP = new Set('the and for with that this from are was our you your can how what who why when which into have has will not but all any its their them they also about more than just very we us of to in on at by is it be as or an a'.split(' '));

function chunks(title, path, text, kind) {
  const words = text.split(/\s+/).filter(Boolean), out = [];
  for (let i = 0; i < words.length; i += WORDS_PER_CHUNK) out.push({ title, path, kind, text: words.slice(i, i + WORDS_PER_CHUNK + 30).join(' ') }); // small overlap
  return out;
}

function build(lang) {
  const docs = [];
  for (const [name, title, path] of SOURCES) {
    if (!collections[name]) continue;
    for (const e of entries.list(name, { includeDrafts: false })) {
      const d = loc(collections[name].fields, e.data, lang);
      if (name === 'capabilities' && !d.pillar) continue;
      const t = title(d) || e.id;
      docs.push(...chunks(t, path(d), [t, ...flatten(d)].join('. '), name));
    }
  }
  for (const [name, title, path] of PAGES) {
    const e = entries.get('_singleton', name);
    if (e?.data) docs.push(...chunks(title, path, flatten(loc(singletons[name]?.fields, e.data, lang)).join('. '), 'page'));
  }
  // BM25 statistics
  const df = new Map();
  for (const d of docs) { d.tf = new Map(); const tk = tokens(d.title + ' ' + d.title + ' ' + d.text); d.len = tk.length; for (const w of tk) d.tf.set(w, (d.tf.get(w) || 0) + 1); for (const w of d.tf.keys()) df.set(w, (df.get(w) || 0) + 1); }
  const avg = docs.reduce((s, d) => s + d.len, 0) / (docs.length || 1);
  return { docs, df, avg, builtAt: Date.now() };
}

const cache = new Map();
let stale = false;
/** Call after content changes; the next search rebuilds (at most once a minute). */
export function markStale() { stale = true; }
function index(lang) {
  let ix = cache.get(lang);
  if (!ix || (stale && Date.now() - ix.builtAt > 60e3)) { ix = build(lang); cache.set(lang, ix); if (cache.size >= 2) stale = false; }
  return ix;
}

/** Best passages for a question: BM25 over the visitor's language, with English added for languages other than English. */
export function search(query, { lang = BASE_LANG, limit = 8 } = {}) {
  const q = [...new Set(tokens(query))];
  if (!q.length) return [];
  const langs = lang === BASE_LANG ? [BASE_LANG] : [lang, BASE_LANG];
  const scored = [];
  for (const l of langs) {
    const { docs, df, avg } = index(l), N = docs.length;
    for (const d of docs) {
      let s = 0;
      for (const w of q) { const f = d.tf.get(w); if (!f) continue; const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5)); s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.len / avg)); }
      if (s > 0) scored.push({ s: l === lang ? s : s * 0.9, d });
    }
  }
  scored.sort((a, b) => b.s - a.s);
  const out = [], seen = new Set();
  for (const { d } of scored) { const k = d.path + d.text.slice(0, 40); if (seen.has(k)) continue; seen.add(k); out.push({ title: d.title, path: d.path, kind: d.kind, text: d.text }); if (out.length >= limit) break; }
  return out;
}

/** Short company facts always given to the assistant (names of services, industries, offices). */
export function companyFacts(lang = BASE_LANG) {
  const names = (c, f = d => d.name) => entries.list(c, { includeDrafts: false }).map(e => f(loc(collections[c].fields, e.data, lang))).filter(Boolean);
  const caps = entries.list('capabilities', { includeDrafts: false }).map(e => e.data);
  const pillars = entries.list('pillars', { includeDrafts: false }).map(e => loc(collections.pillars.fields, e.data, lang));
  return [
    'Service areas and services: ' + pillars.map(p => `${p.name} (/services/${p.id}): ${caps.filter(c => c.pillar === p.id).map(c => `${c.name} (/services/${p.id}/${c.id})`).join(', ')}`).join(' | '),
    'Industries: ' + names('industries').join(', '),
    'Technology partners: ' + names('partners').join(', '),
    'Offices: ' + names('offices', o => `${o.city}, ${o.country} (${o.role})`).join('; ')
  ].join('\n');
}
