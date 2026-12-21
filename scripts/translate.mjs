// Translates every published page, service, article, event, landing page and legal page that is missing a translation
// (or whose English changed) into German, French, Spanish and Japanese with Claude, via the Message Batches API (half price).
//
//   npm run i18n:translate                         → dry run: what would be translated, words and estimated cost
//   npm run i18n:translate -- --apply              → submits the batch, waits for it, saves the results (CMS revisions)
//   npm run i18n:translate -- --apply --lang ja    → one language;   --only insights,legal → some content types
//   npm run i18n:translate -- --resume             → keeps waiting for / applies a batch submitted earlier
//   npm run i18n:translate -- --apply --direct     → no batch: one request at a time (small jobs, full price)
//   npm run i18n:translate -- --export             → writes the translations into server/seed/translations/machine.json,
//                                                    so a release carries them to the live site (content:sync merges them)
//
// Needs Anthropic API credentials: ANTHROPIC_API_KEY in .env, the key saved in CMS → Translation settings, or `ant auth login`.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { collections, singletons } from '../shared/schema.js';
import { collectWork, requestParams, applyTranslation, replyFromMessage, client, pendingFields, TARGET_LANGS, MODEL, glossary, sourceHash } from '../server/translate.js';
import { entries } from '../server/db.js';

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf('--' + n); return i < 0 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const langs = typeof opt('lang') === 'string' ? opt('lang').split(',').filter(l => TARGET_LANGS.includes(l)) : TARGET_LANGS;
const only = typeof opt('only') === 'string' ? opt('only').split(',') : null;
const STATE = path.join(path.dirname(config.dbFile), 'translate-batch.json');
const words = s => String(s).split(/\s+/).filter(Boolean).length;
const MAX_WORDS = 3500; // per request; a single longer field is sent on its own

// Splits an item's pending fields into requests of a sensible size.
function units() {
  const out = [];
  for (const w of collectWork({ langs, only })) {
    let cur = [], n = 0;
    for (const f of w.pending) {
      const fw = words(f.text);
      if (cur.length && n + fw > MAX_WORDS) { out.push({ ...w, pending: cur }); cur = []; n = 0; }
      cur.push(f); n += fw;
    }
    if (cur.length) out.push({ ...w, pending: cur });
  }
  return out;
}
const fieldsOf = u => u.collection === '_singleton' ? singletons[u.id].fields : collections[u.collection].fields;

function estimate(list) {
  // Claude Opus 5.5 at Message Batches prices ($2 / $10 per million input / output tokens); the system prompt is cached.
  const by = {};
  for (const u of list) {
    const w = u.pending.reduce((a, f) => a + words(f.text), 0);
    const b = by[u.lang] = by[u.lang] || { requests: 0, fields: 0, words: 0 };
    b.requests++; b.fields += u.pending.length; b.words += w;
  }
  let inTok = 0, outTok = 0;
  for (const [lang, b] of Object.entries(by)) {
    inTok += b.words * 1.45 + b.requests * 350;              // English text + JSON wrapping (system prompt cached)
    outTok += b.words * (lang === 'ja' ? 2.3 : 1.7) * 1.25;  // translation + JSON + light thinking at effort "low"
  }
  const sys = Object.keys(by).length * 1800 * 1.25;          // one cache write per language
  return { by, inTok: Math.round(inTok + sys), outTok: Math.round(outTok), cost: (inTok + sys) / 1e6 * 2 + outTok / 1e6 * 10 };
}

function report(results) {
  const saved = results.reduce((a, r) => a + r.saved, 0), probs = results.flatMap(r => r.problems.map(p => `${r.label}: ${p}`));
  console.log(`\nSaved ${saved} translated field(s).${probs.length ? ` ${probs.length} field(s) need another pass:` : ''}`);
  probs.slice(0, 40).forEach(p => console.log('  - ' + p));
  if (probs.length > 40) console.log(`  … and ${probs.length - 40} more (see ${path.relative(process.cwd(), STATE.replace('batch', 'report'))})`);
  fs.writeFileSync(STATE.replace('batch', 'report'), JSON.stringify({ at: new Date().toISOString(), saved, problems: probs }, null, 2));
  if (probs.length) console.log('\nRun the same command again to retry them (only what is still missing is sent).');
}

async function applyBatch(api, state) {
  const results = [];
  for await (const r of await api.messages.batches.results(state.batchId)) {
    const u = state.units[r.custom_id]; if (!u) continue;
    const label = `${u.collection === '_singleton' ? 'page' : u.collection}/${u.id} [${u.lang}]`;
    if (r.result.type !== 'succeeded') { results.push({ label, saved: 0, problems: [r.result.type === 'errored' ? 'request failed' : r.result.type] }); continue; }
    const reply = replyFromMessage(r.result.message);
    if (!reply) { results.push({ label, saved: 0, problems: [r.result.message?.stop_reason === 'refusal' ? 'declined by the model' : 'unreadable reply'] }); continue; }
    // Re-read the item: only fields whose English is unchanged since submission are saved.
    const e = entries.get(u.collection, u.id);
    const fields = fieldsOf(u);
    const still = pendingFields(fields, e?.data, u.lang).filter(f => u.keys.includes(f.path.join('.')) && (!u.src || u.src[f.path.join('.')] === sourceHash(f.text)));
    const res = applyTranslation({ ...u, fields, pending: still }, reply, state.terms);
    results.push({ label, ...res });
  }
  return results;
}

async function wait(api, id) {
  for (;;) {
    const b = await api.messages.batches.retrieve(id);
    const c = b.request_counts;
    console.log(`  ${new Date().toLocaleTimeString()}  ${b.processing_status}: ${c.succeeded} done, ${c.processing} in progress, ${c.errored} failed`);
    if (b.processing_status === 'ended') return b;
    await new Promise(r => setTimeout(r, 60_000));
  }
}

if (opt('export')) {
  const out = { collections: {}, singletons: {} };
  let n = 0;
  for (const name of Object.keys(collections)) for (const e of entries.list(name, { includeDrafts: true })) if (e.data._i18n?._meta) { (out.collections[name] = out.collections[name] || {})[e.id] = e.data._i18n; n++; }
  for (const name of Object.keys(singletons)) { const e = entries.get('_singleton', name); if (e?.data?._i18n?._meta) { out.singletons[name] = e.data._i18n; n++; } }
  const file = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'server', 'seed', 'translations', 'machine.json');
  fs.writeFileSync(decodeURIComponent(file), JSON.stringify(out));
  console.log(`Exported translations of ${n} item(s) to server/seed/translations/machine.json.`);
  process.exit(0);
}
const list = opt('resume') ? [] : units();
if (!opt('resume')) {
  const est = estimate(list);
  console.log(`Model ${MODEL}. Languages: ${langs.join(', ')}${only ? '. Only: ' + only.join(', ') : ''}.`);
  for (const [lang, b] of Object.entries(est.by)) console.log(`  ${lang}: ${b.fields} field(s) in ${b.requests} request(s), ${b.words.toLocaleString()} words`);
  if (!list.length) { console.log('Everything is translated. Nothing to do.'); process.exit(0); }
  console.log(`Estimated: ~${(est.inTok / 1e6).toFixed(2)}M input + ~${(est.outTok / 1e6).toFixed(2)}M output tokens ≈ US$${Math.ceil(est.cost)} at batch prices${opt('direct') ? ' (direct calls cost about twice that)' : ''}.`);
  if (!opt('apply')) { console.log('\nDry run. Re-run with --apply to translate.'); process.exit(0); }
}

const api = await client();
if (opt('direct')) {
  const results = [];
  for (const [i, u] of list.entries()) {
    const label = `${u.collection === '_singleton' ? 'page' : u.collection}/${u.id} [${u.lang}]`;
    process.stdout.write(`  ${i + 1}/${list.length} ${label} … `);
    try {
      const msg = await api.beta.messages.stream({ ...requestParams(u), betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }).finalMessage();
      const reply = replyFromMessage(msg);
      const res = reply ? applyTranslation(u, reply) : { saved: 0, problems: ['unreadable reply'] };
      results.push({ label, ...res }); console.log(`${res.saved} saved${res.problems.length ? `, ${res.problems.length} problem(s)` : ''}`);
    } catch (e) { results.push({ label, saved: 0, problems: [e.message] }); console.log('failed: ' + e.message); }
  }
  report(results);
  process.exit(0);
}

let state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null;
if (opt('resume')) {
  if (!state) { console.log('No batch to resume.'); process.exit(1); }
  console.log(`Resuming batch ${state.batchId} (${Object.keys(state.units).length} requests).`);
} else {
  if (state && !state.applied) { console.log(`A batch is still open (${state.batchId}). Run with --resume to finish it first.`); process.exit(1); }
  const reqs = [], unitsById = {};
  list.forEach((u, i) => {
    const id = 'u' + i;
    // The fingerprint of each English text sent: a field edited while the batch runs is not saved (it is sent again next run).
    unitsById[id] = { collection: u.collection, id: u.id, lang: u.lang, keys: u.pending.map(f => f.path.join('.')), src: Object.fromEntries(u.pending.map(f => [f.path.join('.'), sourceHash(f.text)])) };
    reqs.push({ custom_id: id, params: requestParams(u) });
  });
  const batch = await api.messages.batches.create({ requests: reqs });
  state = { batchId: batch.id, createdAt: new Date().toISOString(), units: unitsById, terms: glossary(), applied: false };
  fs.writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 });
  console.log(`Submitted batch ${batch.id} with ${reqs.length} request(s). Most batches finish within an hour; checking every minute.`);
  console.log('You can stop this script and continue later with: npm run i18n:translate -- --resume');
}
await wait(api, state.batchId);
const results = await applyBatch(api, state);
state.applied = true; state.appliedAt = new Date().toISOString();
fs.writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 });
report(results);
