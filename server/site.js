// Builds the public site payload in the exact shape the reference template expects (window.DP),
// from the CMS collections. Drafts are included only for signed-in preview.
import { entries } from './db.js';
import { collections, singletons, INSIGHT_TYPES, IR_SECTIONS } from '../shared/schema.js';
import { localize, BASE_LANG } from '../shared/i18n.js';

// Strip stored translations and merge the requested language over the English base.
const loc = (fields, data, lang) => {
  const { _i18n, ...base } = data || {};
  return lang && lang !== BASE_LANG && fields ? localize(fields, base, _i18n?.[lang]) : base;
};
let LANG = BASE_LANG;
const items = (name, preview) => entries.list(name, { includeDrafts: preview }).map(e => loc(collections[name].fields, e.data, LANG));
export const singleton = name => loc(singletons[name]?.fields, entries.get('_singleton', name)?.data, LANG);

export function buildSite({ preview = false, lang = BASE_LANG } = {}) {
  LANG = lang;
  const pillarsRaw = items('pillars', preview);
  const capsRaw = items('capabilities', preview);
  const pillars = pillarsRaw.map(p => ({
    ...p,
    approach: p.approach || [],
    faq: (p.faq || []).map(f => [f.q, f.a]),
    caps: capsRaw.filter(c => c.pillar === p.id).map(c => ({
      id: c.id, name: c.name, summary: c.summary || '',
      headline: c.headline || '', stats: c.stats || [], overview: c.overview || '', manifesto: c.manifesto?.title ? c.manifesto : null,
      challenges: c.challenges || [],
      offerings: (c.offerings || []).map(o => [o.title, o.desc]),
      platforms: c.platforms || [],
      faq: (c.faq || []).map(f => [f.q, f.a]),
      // The enquiry form; notifyEmails (the practice team) stays on the server.
      img: c.img || '', formTitle: c.formTitle || '', formIntro: c.formIntro || ''
    }))
  }));

  // Full text (body) is left out of the site payload and fetched per insight (insightDetail) to keep start-up light.
  const insights = items('insights', preview)
    .map(({ body, source, ...i }) => ({
      ...i, hasBody: !!body,
      caps: i.caps || [],
      metrics: (i.metrics || []).map(m => [m.value, m.label]),
      inside: i.inside || [],
      pages: i.pages || null, read: i.read || null,
      client: i.client || null, sample: !!i.sample
    }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const regionsRaw = items('regions', preview);
  const groups = [];
  for (const r of regionsRaw) {
    let g = groups.find(x => x.group === (r.group || 'Global'));
    if (!g) groups.push(g = { group: r.group || 'Global', items: [] });
    g.items.push({ code: r.code, label: r.label, lang: r.lang, langName: r.langName, office: r.office, legalOffice: r.legalOffice || r.office, extraOffices: r.extraOffices || [] });
  }

  const { _i18n, ...i18n } = entries.get('_singleton', 'i18n')?.data || {};
  return {
    pillars: pillars.filter(p => p.caps.length || preview),
    industries: items('industries', preview).map(i => ({ ...i, caps: i.caps || [] })),
    insights,
    // Event team email addresses (notifyEmails) are internal: never sent to the browser.
    events: items('events', preview).map(({ notifyEmails, ...e }) => e).sort((a, b) => String(a.startDate || '9999').localeCompare(String(b.startDate || '9999'))),
    jobs: items('jobs', preview),
    partners: items('partners', preview).map(p => ({
      ...p, caps: p.caps || [], stories: p.stories || [], resources: p.resources || [], why: p.why || [], faq: p.faq || [],
      journey: p.journey || [], marketplace: p.marketplace || [], highlights: p.highlights || []
    })),
    offices: items('offices', preview).map(o => ({ ...o, lines: o.lines || [] })),
    regions: groups,
    typeLabel: Object.fromEntries(INSIGHT_TYPES),
    settings: singleton('settings'),
    home: singleton('home'),
    pages: singleton('pages'),
    about: singleton('about'),
    contact: singleton('contact'),
    ai: singleton('ai'),
    awards: items('awards', preview).sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
    awardsPage: singleton('awardsPage'),
    navigation: singleton('navigation'),
    investorDocs: items('investorDocs', preview).sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
    leaders: items('leaders', preview),
    legal: items('legal', preview).map(({ id, doc, regions, title, updated }) => ({ id, doc: doc || id, regions: regions || [], title, updated })),
    investors: singleton('investors'),
    irSections: IR_SECTIONS,
    i18n: Object.keys(i18n).length ? i18n : { en: {} },
    lang,
    preview
  };
}

export const schemaInfo = () => ({ collections, singletons });

/** One insight with its full text, in the requested language (published only unless preview). */
export function insightDetail(id, { preview = false, lang = BASE_LANG } = {}) {
  const e = entries.get('insights', id);
  if (!e || (!preview && e.status !== 'published')) return null;
  const { source, ...i } = loc(collections.insights.fields, e.data, lang);
  return { id: i.id, body: i.body || '', quote: i.quote || '', quoteBy: i.quoteBy || '', platforms: i.platforms || [] };
}

/** One legal page (privacy / cookie policy …) with its full text. */
export function legalPage(doc, { preview = false, lang = BASE_LANG, region = '' } = {}) {
  // The regional version for this visitor's region, else the default (no regions), else an entry whose id is the document.
  const all = entries.list('legal', { includeDrafts: preview }).filter(x => (x.data.doc || x.id) === doc || x.id === doc);
  const e = all.find(x => region && (x.data.regions || []).includes(region)) || all.find(x => !(x.data.regions || []).length) || all[0];
  if (!e) return null;
  return loc(collections.legal.fields, e.data, lang);
}
