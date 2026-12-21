// Machine translation of CMS content with Claude (Anthropic API). Used by scripts/translate.mjs (bulk, Message Batches
// at half price) and by the CMS (translate one item on save or on request).
//
// Translations live where editors put them: data._i18n[lang], mirroring the schema (repeater rows and list items by
// index). Bookkeeping lives in data._i18n._meta[lang][path] = { h: <hash of the English source>, m: 1 if machine-made }:
//   - a field whose English text changed (hash differs) is translated again;
//   - text that stays the same in the other language (brand names, "Blue Yonder") counts as done;
//   - "m" marks machine translations until an editor saves that language in the CMS.
import crypto from 'node:crypto';
import { entries, configStore } from './db.js';
import { collections, singletons } from '../shared/schema.js';
import { isTranslatable } from '../shared/i18n.js';
import { decrypt } from './secret.js';

export const TARGET_LANGS = ['de', 'fr', 'es', 'ja'];
export const LANG_NAMES = { de: 'German', fr: 'French', es: 'Spanish (neutral, for Spain and Latin America)', ja: 'Japanese' };
export const MODEL = 'claude-opus-5-5';
// Internal-only content is not translated.
const SKIP_COLLECTIONS = new Set(['campaigns']);
const SKIP_SINGLETONS = new Set(['i18n']); // UI strings: scripts/i18n-strings.mjs

const hash = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
export const sourceHash = hash;
const isEmpty = v => v == null || String(v).trim() === '';

/** Every translatable text in an item: [{ path: ['faq', 2, 'a'], text }]. */
export function textFields(fields, data, prefix = []) {
  const out = [];
  for (const f of fields || []) {
    if (!isTranslatable(f)) continue;
    const v = data?.[f.name];
    if (f.type === 'group') out.push(...textFields(f.fields, v || {}, [...prefix, f.name]));
    else if (f.type === 'repeater') (v || []).forEach((row, i) => out.push(...textFields(f.fields, row, [...prefix, f.name, i])));
    else if (f.type === 'list') (v || []).forEach((x, i) => { if (!isEmpty(x)) out.push({ path: [...prefix, f.name, i], text: String(x) }); });
    else if (!isEmpty(v)) out.push({ path: [...prefix, f.name], text: String(v) });
  }
  return out;
}
const getAt = (o, path) => path.reduce((a, k) => (a == null ? undefined : a[k]), o);
function setAt(o, path, value) {
  let cur = o;
  path.forEach((k, i) => {
    if (i === path.length - 1) { cur[k] = value; return; }
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = typeof path[i + 1] === 'number' ? [] : {};
    cur = cur[k];
  });
}
const key = path => path.join('.');

/** Fields of one item that still need a translation in one language (missing, or English changed since). */
export function pendingFields(fields, data, lang) {
  const over = data?._i18n?.[lang] || {}, meta = data?._i18n?._meta?.[lang] || {};
  return textFields(fields, data).filter(({ path, text }) => {
    const m = meta[key(path)];
    if (m) return m.h !== hash(text);         // known: translate again only if the English changed
    return isEmpty(getAt(over, path));         // unknown: needs one if nothing is there (human translations are kept)
  });
}

/** Everything published that still needs translating: [{ collection, id, name, fields, lang, pending }]. */
export function collectWork({ langs = TARGET_LANGS, only = null } = {}) {
  const work = [];
  const add = (collection, id, schemaFields, data, name) => {
    for (const lang of langs) {
      const pending = pendingFields(schemaFields, data, lang);
      if (pending.length) work.push({ collection, id, name, fields: schemaFields, lang, pending });
    }
  };
  for (const [name, c] of Object.entries(collections)) {
    if (SKIP_COLLECTIONS.has(name) || (only && !only.includes(name))) continue;
    for (const e of entries.list(name)) add(name, e.id, c.fields, e.data, name);
  }
  for (const [name, s] of Object.entries(singletons)) {
    if (SKIP_SINGLETONS.has(name) || !s.fields || (only && !only.includes(name) && !only.includes('pages'))) continue;
    const e = entries.get('_singleton', name);
    if (e) add('_singleton', name, s.fields, e.data, name);
  }
  return work;
}

/* ---------- Prompt ---------- */
// Terms kept exactly as written, in every language: company, product, platform and partner names, certifications.
/** How each language writes “AI” (artificial intelligence). Japanese keeps “AI”. Product names containing AI stay as they are. */
export const AI_TERM = { de: 'KI', fr: 'IA', es: 'IA' };
export function glossary(lang) {
  const names = new Set(['Delaplex', 'Delaplex, Inc.', 'Delaplex Limited', 'ISO 9001:2015', 'ISO 27001', 'HIPAA', 'ISTQB', 'WMS', 'WFM', 'ERP', 'AI', 'API', 'SaaS', 'DevOps', '5G', 'FWA', 'LinkedIn']);
  for (const p of entries.list('partners')) names.add(p.data.name);
  for (const c of entries.list('capabilities')) for (const x of c.data.platforms || []) names.add(x);
  if (AI_TERM[lang]) names.delete('AI');
  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}
export function systemPrompt(lang) {
  const style = lang === 'ja'
    ? 'Write natural Japanese for business readers in polite です/ます style. Keep Latin-script product and company names in Latin script. Use full-width Japanese punctuation in Japanese sentences.'
    : `Write natural, fluent ${LANG_NAMES[lang]} for business readers. Use the formal form of address (${lang === 'de' ? 'Sie' : lang === 'fr' ? 'vous' : 'usted'}).`;
  return [
    `You translate website content for Delaplex, a business technology consultancy (supply chain, workforce management, digital engineering, AI), from English into ${LANG_NAMES[lang]}.`,
    style,
    'Translate the meaning and tone of professional marketing and technical copy; do not translate word for word, and do not add or drop information.',
    'Keep exactly as they are: Markdown syntax (headings, lists, **bold**, *italic*, links and images — translate the link text but never the URL), placeholders in curly braces such as {name} or {country}, numbers and units, email addresses, phone numbers, URLs, and code.',
    'Legal text (privacy, cookies, terms, accessibility): translate faithfully and precisely, keeping every clause.',
    'House style: do not use long dashes (— or –) as punctuation; use a comma, colon, full stop or parentheses instead. Number ranges such as 2025–26 may keep their dash.',
    `Never translate these names and terms — copy them exactly: ${glossary(lang).join(', ')}.`,
    ...(AI_TERM[lang] ? [`Write “AI” (artificial intelligence) as “${AI_TERM[lang]}”, the usual ${LANG_NAMES[lang]} term (e.g. ${lang === 'de' ? '“KI-Strategie”, “generative KI”, “agentische KI”' : lang === 'fr' ? '“l’IA générative”, “IA agentique”, “stratégie d’IA”' : '“IA generativa”, “IA agéntica”, “estrategia de IA”'}), except inside product or regulation names such as “Azure AI” or “EU AI Act”.`] : []),
    'If a field is only a name, code or brand that stays the same in the target language, return it unchanged.',
    'You receive a JSON list of fields ({ "key", "text" }). Return every key exactly once with its translation.'
  ].join('\n\n');
}
const OUTPUT_FORMAT = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: { fields: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, text: { type: 'string' } }, required: ['key', 'text'], additionalProperties: false } } },
    required: ['fields'], additionalProperties: false
  }
};
/** Request parameters for one unit of work (shared by the batch and the direct call). */
export function requestParams(unit) {
  const payload = unit.pending.map(f => ({ key: key(f.path), text: f.text }));
  const words = payload.reduce((a, f) => a + f.text.split(/\s+/).length, 0);
  return {
    model: MODEL,
    // Room for the translation, the JSON around it and the model's reasoning (long legal pages need the headroom).
    max_tokens: Math.min(64000, Math.max(8000, Math.round(words * (unit.lang === 'ja' ? 7 : 5)) + 4000)),
    output_config: { effort: 'low', format: OUTPUT_FORMAT },
    // Stable per-language system prompt: cached across the many requests of a run.
    system: [{ type: 'text', text: systemPrompt(unit.lang), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: `Translate into ${LANG_NAMES[unit.lang]} (${unit.collection === '_singleton' ? 'page' : unit.collection}: ${unit.id}):\n\n${JSON.stringify({ fields: payload })}` }]
  };
}

/* ---------- Checks: a translation is saved only if it keeps the structure of the English ---------- */
const placeholders = s => (String(s).match(/\{[a-zA-Z_]+\}/g) || []).sort().join(',');
const urls = s => (String(s).match(/\]\(([^)\s]+)\)/g) || []).sort().join(',');
const headings = s => (String(s).match(/^#{1,6} /gm) || []).length;
const JA = /[぀-ヿ一-鿿]/;
export function checkTranslation(src, out, lang, terms = []) {
  const problems = [];
  if (isEmpty(out)) problems.push('empty');
  if (placeholders(src) !== placeholders(out)) problems.push('placeholders changed');
  if (urls(src) !== urls(out)) problems.push('link targets changed');
  if (headings(src) !== headings(out)) problems.push('heading count changed');
  // Whole words only: "Infor" (the vendor) must not match "Information".
  const has = (txt, t) => new RegExp('(^|[^A-Za-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9])').test(txt);
  for (const t of terms) if (t.length > 2 && has(src, t) && !has(out, t)) { problems.push(`name "${t}" translated`); break; }
  if (lang === 'ja' && /[a-z]{3,}\s+[a-z]{3,}\s+[a-z]{3,}/i.test(src) && !JA.test(out) && src.split(/\s+/).length > 4) problems.push('not Japanese');
  return problems;
}

/** Applies a model reply to an item. Returns { saved, problems }. Writes a CMS revision (user "translation"). */
export function applyTranslation(unit, reply, terms = glossary(unit.lang)) {
  const got = new Map((reply?.fields || []).map(f => [f.key, f.text]));
  const isSingleton = unit.collection === '_singleton';
  const e = entries.get(unit.collection, unit.id);
  if (!e) return { saved: 0, problems: ['item no longer exists'] };
  const data = structuredClone(e.data);
  data._i18n = data._i18n || {}; data._i18n[unit.lang] = data._i18n[unit.lang] || {};
  data._i18n._meta = data._i18n._meta || {}; data._i18n._meta[unit.lang] = data._i18n._meta[unit.lang] || {};
  const problems = []; let saved = 0;
  for (const f of unit.pending) {
    const k = key(f.path), current = getAt(data, f.path);
    if (String(current ?? '') !== f.text) continue;            // English changed while translating: next run
    const out = got.get(k);
    const p = out == null ? ['missing in reply'] : checkTranslation(f.text, out, unit.lang, terms);
    if (p.length) { problems.push(`${k}: ${p.join(', ')}`); continue; }
    setAt(data._i18n[unit.lang], f.path, out === f.text ? '' : out);   // same as English: nothing to override
    data._i18n._meta[unit.lang][k] = { h: hash(f.text), m: 1 };
    saved++;
  }
  if (saved) entries.upsert(unit.collection, unit.id, data, { status: e.status, sort: e.sort, user: 'translation' + (isSingleton ? ' (page)' : '') });
  return { saved, problems };
}

/** Parses the JSON reply in a Message's content. */
export function replyFromMessage(msg) {
  if (!msg || msg.stop_reason === 'refusal') return null;
  const text = (msg.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  try { return JSON.parse(text); } catch { return null; }
}

/* ---------- API client: CMS Translation settings (encrypted key) or ANTHROPIC_API_KEY ---------- */
export function translationSettings() {
  const s = configStore.get('translation') || {};
  return { enabled: !!s.enabled, autoOnSave: !!s.autoOnSave, langs: (s.langs || TARGET_LANGS).filter(l => TARGET_LANGS.includes(l)), hasKey: !!(s.apiKey || process.env.ANTHROPIC_API_KEY) };
}
export async function client() {
  const s = configStore.get('translation') || {};
  let apiKey = process.env.ANTHROPIC_API_KEY || '';
  if (s.apiKey) { try { apiKey = decrypt(s.apiKey); } catch { /* fall back to env */ } }
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  return apiKey ? new Anthropic({ apiKey }) : new Anthropic(); // no key: the SDK's own credential lookup (e.g. `ant auth login`)
}

/** Translates one item now (CMS "Translate" button / auto-translate on save). Direct API call with refusal fallback. */
export async function translateItem(collection, id, langs = translationSettings().langs) {
  const api = await client();
  const isSingleton = collection === '_singleton';
  const fields = isSingleton ? singletons[id]?.fields : collections[collection]?.fields;
  if (!fields) throw new Error('Unknown content type');
  const results = {};
  for (const lang of langs) {
    const e = entries.get(collection, id);
    const pending = pendingFields(fields, e?.data, lang);
    if (!pending.length) { results[lang] = { saved: 0, problems: [] }; continue; }
    const unit = { collection, id, fields, lang, pending };
    const msg = await api.beta.messages.stream({ ...requestParams(unit), betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }).finalMessage();
    const reply = replyFromMessage(msg);
    results[lang] = reply ? applyTranslation(unit, reply) : { saved: 0, problems: [msg.stop_reason === 'refusal' ? 'declined by the model' : 'unreadable reply'] };
  }
  return results;
}

/** Copies translations from the seed into an existing item, field by field, where its English text is the text that
 *  was translated and the item has none yet, or only an out-of-date machine translation (made for English that has
 *  since changed). Translations people wrote or reviewed are never overwritten. Returns { data, added }. */
export function mergeTranslations(fields, cur, from) {
  const meta = from?._i18n?._meta || {};
  let data = null, added = 0;
  for (const [lang, paths] of Object.entries(meta)) {
    for (const { path, text } of textFields(fields, cur)) {
      const k = key(path), m = paths[k];
      if (!m || m.h !== hash(text)) continue;
      const have = cur?._i18n?._meta?.[lang]?.[k];
      const staleMachine = have && have.m && have.h !== hash(text);
      // Same English, but the release carries newer machine wording (e.g. a copy edit of the translation): a machine
      // translation nobody edited in the CMS follows it. Translations saved in the CMS (m: 0) are never replaced.
      const newerMachine = have && have.m && m.m && have.h === m.h && !isEmpty(getAt(from._i18n?.[lang], path))
        && JSON.stringify(getAt(cur?._i18n?.[lang], path)) !== JSON.stringify(getAt(from._i18n[lang], path));
      if (!staleMachine && !newerMachine && (have || !isEmpty(getAt(cur?._i18n?.[lang], path)))) continue;
      data = data || structuredClone(cur);
      data._i18n = data._i18n || {}; data._i18n[lang] = data._i18n[lang] || {};
      data._i18n._meta = data._i18n._meta || {}; data._i18n._meta[lang] = data._i18n._meta[lang] || {};
      const v = getAt(from._i18n[lang], path);
      if (!isEmpty(v)) setAt(data._i18n[lang], path, v);
      data._i18n._meta[lang][k] = m; added++;
    }
  }
  return { data, added };
}

/** An editor saved this language in the CMS: their text counts as reviewed (no longer machine-made). */
export function markReviewed(fields, data, lang) {
  const over = data._i18n?.[lang] || {};
  const meta = ((data._i18n._meta = data._i18n._meta || {})[lang] = data._i18n._meta[lang] || {});
  for (const { path, text } of textFields(fields, data)) {
    const k = key(path), v = getAt(over, path);
    if (!isEmpty(v)) meta[k] = { h: hash(text), m: 0 };
    else if (meta[k]?.m) delete meta[k]; // machine text removed by the editor: translate again later
  }
}

/** Coverage report for published public content: [{ collection, id, lang, total, done, machine }]. */
export function coverageReport(langs = TARGET_LANGS) {
  const rows = [];
  const row = (collection, id, fields, data) => {
    const all = textFields(fields, data);
    for (const lang of langs) {
      const pend = pendingFields(fields, data, lang);
      const meta = data?._i18n?._meta?.[lang] || {};
      rows.push({ collection, id, lang, total: all.length, done: all.length - pend.length, machine: Object.values(meta).filter(m => m.m).length });
    }
  };
  for (const [name, c] of Object.entries(collections)) if (!SKIP_COLLECTIONS.has(name)) for (const e of entries.list(name)) row(name, e.id, c.fields, e.data);
  for (const [name, s] of Object.entries(singletons)) { if (SKIP_SINGLETONS.has(name) || !s.fields) continue; const e = entries.get('_singleton', name); if (e) row('_singleton', name, s.fields, e.data); }
  return rows;
}
