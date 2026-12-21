// Clean page addresses (/{region}/{page}), their head tags (title, description, canonical, hreflang) and the sitemaps.
// The site's JavaScript renders every page; the server knows which addresses are real pages so it can answer 404 for
// the rest, write a self-referencing canonical, link the same page in every region (hreflang) and list them in a
// sitemap index with one child sitemap per region.
import { entries } from './db.js';
import { buildSite } from './site.js';
import { BASE_LANG } from '../shared/i18n.js';

const LOCALE = /^[a-z]{2,6}-[a-z]{2}$/;
// Top-level pages of the site (the router in the site bundle). Anything else is a 404.
export const ROUTES = ['services', 'insights', 'industries', 'about', 'partners', 'investors', 'awards', 'contact', 'careers', 'ai-readiness', 'events', 'legal'];
// Pages only some regions have: Investors is shown under India (in-*) only.
const REGION_ONLY = { investors: code => /^in-/.test(code) };
const pageInRegion = (top, code) => !REGION_ONLY[top] || REGION_ONLY[top](code);

const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (v, max = 300) => String(v ?? '').replace(/<[^>]+>/g, ' ').replace(/[*_#>`\[\]]/g, '').replace(/\(https?:[^)]*\)/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
// Sitemap dates must be YYYY-MM-DD. Accepts ISO timestamps; anything else that parses as a date is converted; otherwise ''.
const day = v => {
  const t = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const d = t && /\d{4}/.test(t) ? new Date(t) : null;
  return d && !isNaN(d) ? d.toISOString().slice(0, 10) : '';
};

/* ---------- Regions ---------- */
export function liveRegions() {
  return entries.list('regions', { includeDrafts: false }).map(e => ({ code: e.id, lang: e.data.lang || BASE_LANG }));
}
export const isRegion = code => LOCALE.test(code || '') && liveRegions().some(r => r.code === code);
export function defaultLocale() {
  const s = entries.get('_singleton', 'settings')?.data?.defaultLocale;
  return isRegion(s) ? s : 'us-en';
}
// hreflang value for a region code: us-en → en-US, uk-en → en-GB, global-en → en.
export function hreflangOf(code) {
  const [country, lang] = code.split('-');
  if (country === 'global') return lang;
  return lang + '-' + (country === 'uk' ? 'GB' : country.toUpperCase());
}

/* ---------- Site data per language (cached briefly) ---------- */
const cache = new Map();
function siteData(lang) {
  const hit = cache.get(lang);
  if (hit && Date.now() - hit.at < 30000) return hit.data;
  const data = buildSite({ lang });
  cache.set(lang, { at: Date.now(), data });
  return data;
}
const updatedOf = (collection, id) => day(entries.get(collection, id)?.updated_at);
const latest = collection => day(entries.list(collection, { includeDrafts: false }).reduce((m, e) => (e.updated_at > m ? e.updated_at : m), ''));

/**
 * What a clean path is. Returns { status: 200, locale, path, title, description, lastmod } for a page,
 * { status: 301, location } for an address with a better form, or { status: 404 }.
 */
export function resolvePath(pathname) {
  const raw = String(pathname || '/');
  const segs = raw.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
  const def = defaultLocale();
  // The bare address shows the visitor's region (default region for crawlers); its canonical is that region's home.
  if (!segs.length) return { status: 200, locale: null, path: '/', ...describe(def, []) };
  if (!LOCALE.test(segs[0])) {
    // /about, /contact …: the page in the default region.
    if (ROUTES.includes(segs[0])) return { status: 301, location: '/' + def + '/' + segs.join('/') };
    return { status: 404 };
  }
  const code = segs[0];
  if (!isRegion(code)) return { status: 404 };
  const rest = segs.slice(1);
  if (rest[0] === 'lp' && rest[1]) return { status: 301, location: '/solutions/' + rest[1] };
  const clean = '/' + code + (rest.length ? '/' + rest.join('/') : '/');
  // One address per page: home ends in a slash, other pages don't.
  if (!rest.length && !raw.endsWith('/')) return { status: 301, location: clean };
  if (rest.length && raw.endsWith('/')) return { status: 301, location: clean };
  const page = describe(code, rest);
  return page ? { status: 200, locale: code, path: clean, ...page } : { status: 404 };
}

// Title, description and last change for one page in one region, or null when it isn't a page.
function describe(code, segs) {
  const lang = liveRegions().find(r => r.code === code)?.lang || BASE_LANG;
  const d = siteData(lang);
  const s = d.settings || {}, pg = d.pages || {};
  const T = name => `${plain(name, 90)} | Delaplex`;
  const site = { title: s.siteTitle || 'Delaplex', description: plain(s.metaDescription) };
  const [top, a, b] = segs;
  if (!top) return { ...site, lastmod: updatedOf('_singleton', 'home') };
  if (!ROUTES.includes(top) || !pageInRegion(top, code)) return null;
  const find = (list, id) => (list || []).find(x => x.id === id);
  switch (top) {
    case 'services': {
      if (!a) return segs.length === 1 ? { title: T(pg.services?.title || 'Services'), description: plain(pg.services?.lede) || site.description, lastmod: latest('capabilities') } : null;
      const p = find(d.pillars, a); if (!p) return null;
      if (!b) return segs.length === 2 ? { title: T(p.name), description: plain(p.tagline || p.intro) || site.description, lastmod: updatedOf('pillars', a) } : null;
      const c = (p.caps || []).find(x => x.id === b);
      return c && segs.length === 3 ? { title: T(c.name), description: plain(c.summary || c.headline) || site.description, lastmod: updatedOf('capabilities', b) } : null;
    }
    case 'insights': {
      if (!a) return segs.length === 1 ? { title: T(pg.insights?.title || 'Insights'), description: plain(pg.insights?.lede) || site.description, lastmod: latest('insights') } : null;
      const i = find(d.insights, a);
      return i && segs.length === 2 ? { title: T(i.title), description: plain(i.summary) || site.description, lastmod: updatedOf('insights', a) } : null;
    }
    case 'industries': {
      if (!a) return segs.length === 1 ? { title: T(pg.industries?.title || 'Industries'), description: plain(pg.industries?.lede) || site.description, lastmod: latest('industries') } : null;
      const i = find(d.industries, a);
      return i && segs.length === 2 ? { title: T(i.name), description: plain(i.blurb || i.tagline || i.headline) || site.description, lastmod: updatedOf('industries', a) } : null;
    }
    case 'partners': {
      if (!a) return segs.length === 1 ? { title: T('Partners'), description: site.description, lastmod: latest('partners') } : null;
      const p = find(d.partners, a);
      return p && segs.length === 2 ? { title: T(p.name), description: plain(p.tagline || p.intro) || site.description, lastmod: updatedOf('partners', a) } : null;
    }
    case 'events': {
      if (!a) return segs.length === 1 ? { title: T('Events'), description: site.description, lastmod: latest('events') } : null;
      const e = find(d.events, a);
      return e && segs.length === 2 ? { title: T(e.title), description: plain(e.sub) || site.description, lastmod: updatedOf('events', a) } : null;
    }
    case 'legal': {
      const l = a && segs.length === 2 ? (d.legal || []).find(x => x.doc === a || x.id === a) : null;
      if (!l) return null;
      // Last change of any version of this document (the "Last updated" text on the page is display text, not a date).
      const changed = entries.list('legal', { includeDrafts: false }).filter(e => (e.data.doc || e.id) === (l.doc || l.id)).reduce((m, e) => (e.updated_at > m ? e.updated_at : m), '');
      return { title: T(l.title), description: site.description, lastmod: day(changed) || latest('legal') };
    }
    case 'about': return segs.length === 1 ? { title: T(d.about?.hero?.title || 'About Delaplex'), description: plain(d.about?.hero?.lede) || site.description, lastmod: updatedOf('_singleton', 'about') } : null;
    case 'contact': return segs.length === 1 ? { title: T(d.contact?.hero?.title || 'Contact'), description: plain(d.contact?.hero?.lede) || site.description, lastmod: updatedOf('_singleton', 'contact') } : null;
    case 'careers': return segs.length === 1 ? { title: T(pg.careers?.title || 'Careers'), description: plain(pg.careers?.lede) || site.description, lastmod: latest('jobs') } : null;
    case 'awards': return segs.length === 1 ? { title: T(d.awardsPage?.hero?.title || 'Awards'), description: plain(d.awardsPage?.hero?.lede) || site.description, lastmod: latest('awards') } : null;
    case 'ai-readiness': return segs.length === 1 ? { title: T(d.ai?.hero?.title || 'AI readiness'), description: plain(d.ai?.hero?.lede) || site.description, lastmod: updatedOf('_singleton', 'ai') } : null;
    case 'investors': return segs.length === 1 ? { title: T(d.investors?.hero?.title || 'Investor relations'), description: plain(d.investors?.hero?.lede) || site.description, lastmod: latest('investorDocs') } : null;
  }
  return null;
}

/** Every page path (without the region) that exists, for the sitemaps. Uses English data: ids are the same in every language. */
function allPagePaths() {
  const d = siteData(BASE_LANG);
  const out = ['/', '/services', '/insights', '/industries', '/about', '/partners', '/investors', '/awards', '/contact', '/careers', '/ai-readiness', '/events'];
  for (const p of d.pillars || []) { out.push('/services/' + p.id); for (const c of p.caps || []) out.push('/services/' + p.id + '/' + c.id); }
  for (const i of d.insights || []) out.push('/insights/' + i.id);
  for (const i of d.industries || []) out.push('/industries/' + i.id);
  for (const p of d.partners || []) out.push('/partners/' + p.id);
  for (const e of d.events || []) out.push('/events/' + e.id);
  for (const doc of new Set((d.legal || []).map(l => l.doc || l.id))) out.push('/legal/' + doc);
  return out;
}

/** The same page in every region that has it (for hreflang). page = path without the region, e.g. "/about". */
export function alternatesOf(page) {
  const top = page.split('/').filter(Boolean)[0];
  return liveRegions().filter(r => !top || pageInRegion(top, r.code)).map(r => ({ hreflang: hreflangOf(r.code), code: r.code, path: '/' + r.code + (page === '/' ? '/' : page) }));
}

/** Head tags for a resolved page. */
export function headTags(base, page) {
  const pagePath = page.path === '/' ? '/' : page.path.replace(/^\/[a-z]{2,6}-[a-z]{2}/, '') || '/';
  const canonicalPath = page.locale ? page.path : '/' + defaultLocale() + '/';
  const url = base + canonicalPath;
  const alts = alternatesOf(pagePath);
  const def = alts.find(a => a.code === defaultLocale());
  const title = page.title || 'Delaplex', description = page.description || '';
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    ...alts.map(a => `<link rel="alternate" hreflang="${a.hreflang}" href="${esc(base + a.path)}">`),
    ...(def ? [`<link rel="alternate" hreflang="x-default" href="${esc(base + def.path)}">`] : []),
    `<meta property="og:type" content="website">`, `<meta property="og:site_name" content="Delaplex">`,
    `<meta property="og:title" content="${esc(title)}">`, `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`
  ];
}

/** /sitemap.xml: one child sitemap per region, plus the landing pages. */
export function sitemapIndex(base, extra = []) {
  const now = new Date().toISOString().slice(0, 10);
  const maps = [...liveRegions().map(r => `${base}/${r.code}/sitemap.xml`), ...extra];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${maps.map(u => `  <sitemap><loc>${esc(u)}</loc><lastmod>${now}</lastmod></sitemap>`).join('\n')}\n</sitemapindex>\n`;
}

/** /{region}/sitemap.xml: every page of that region. The other-region versions (hreflang) are in each page's head. */
export function regionSitemap(base, code) {
  if (!isRegion(code)) return null;
  const urls = [];
  for (const page of allPagePaths()) {
    const r = resolvePath('/' + code + (page === '/' ? '/' : page));
    if (r.status !== 200) continue;
    urls.push(`  <url><loc>${esc(base + r.path)}</loc>${r.lastmod ? `<lastmod>${r.lastmod}</lastmod>` : ''}</url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
