// Interface wording of the public site (buttons, labels, headings written in the code as T('…') or t('key')):
// finds every string, lists the ones missing per language, and translates them with Claude.
//
//   npm run i18n:strings              → report missing strings per language
//   npm run i18n:strings -- --apply   → translate the missing ones and save them (CMS → Translations, and server/seed/i18n-ui.json)
//
// Existing translations (including ones edited in the CMS) are never overwritten.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { entries } from '../server/db.js';
import { codeStrings } from './ui-strings.mjs';
import { TARGET_LANGS, LANG_NAMES, MODEL, systemPrompt, checkTranslation, glossary, client, replyFromMessage } from '../server/translate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apply = process.argv.includes('--apply');

const i18n = entries.get('_singleton', 'i18n');
const D = structuredClone(i18n.data);
const en = D.en || {};
// Source text per key: named keys (nav_services …) use their English value; literal strings are their own English.
const source = new Map([...Object.entries(en).map(([k, v]) => [k, String(v)]), ...codeStrings().map(s => [s, s])]);
const missing = Object.fromEntries(TARGET_LANGS.map(l => [l, [...source.keys()].filter(k => !(D[l] || {})[k])]));
for (const l of TARGET_LANGS) console.log(`  ${l}: ${missing[l].length} of ${source.size} interface strings missing`);
if (!apply) { console.log(`\nDry run. Re-run with --apply to translate them (${MODEL}, a few cents).`); process.exit(0); }

const api = await client();
const terms = glossary();
const seedFile = path.join(ROOT, 'server', 'seed', 'i18n-ui.json');
const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
let saved = 0; const problems = [];
for (const lang of TARGET_LANGS) {
  const keys = missing[lang];
  for (let i = 0; i < keys.length; i += 120) {
    const chunk = keys.slice(i, i + 120);
    const payload = chunk.map((k, j) => ({ key: String(j), text: source.get(k) }));
    process.stdout.write(`  ${lang} ${i + 1}–${i + chunk.length} … `);
    const msg = await api.beta.messages.stream({
      model: MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object', properties: { fields: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, text: { type: 'string' } }, required: ['key', 'text'], additionalProperties: false } } }, required: ['fields'], additionalProperties: false } } },
      system: [{ type: 'text', text: systemPrompt(lang) + '\n\nThese are short interface texts of a corporate website (buttons, menu items, labels, headings, form fields). Keep them concise; an asterisk at the end marks a required field and must stay.', cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: `Translate into ${LANG_NAMES[lang]}:\n\n${JSON.stringify({ fields: payload })}` }]
    }).finalMessage();
    const reply = replyFromMessage(msg);
    const got = new Map((reply?.fields || []).map(f => [f.key, f.text]));
    let n = 0;
    chunk.forEach((k, j) => {
      const out = got.get(String(j)), src = source.get(k);
      const p = out == null ? ['missing in reply'] : checkTranslation(src, out, lang, terms);
      if (p.length) { problems.push(`${lang} "${src.slice(0, 50)}": ${p.join(', ')}`); return; }
      D[lang] = D[lang] || {}; D[lang][k] = out;
      seed[lang] = seed[lang] || {}; seed[lang][k] = out; // also kept in the seed file for new installations
      n++;
    });
    saved += n; console.log(`${n} saved`);
  }
}
entries.upsert('_singleton', 'i18n', D, { status: i18n.status, sort: i18n.sort, user: 'translation' });
fs.writeFileSync(seedFile, JSON.stringify(seed, null, 2) + '\n');
console.log(`\nSaved ${saved} interface string(s).${problems.length ? ` ${problems.length} need another pass:` : ''}`);
problems.slice(0, 30).forEach(p => console.log('  - ' + p));
