// Campaign landing pages (/lp/{slug}) and their analytics: views, CTA clicks, downloads and leads per landing page and campaign.
// Visitors are counted per browser session (a random id kept in sessionStorage, no cookies, no IP stored).
import { db, entries } from './db.js';
import { collections } from '../shared/schema.js';
import { localize, BASE_LANG } from '../shared/i18n.js';

db.exec(`
CREATE TABLE IF NOT EXISTS lp_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ts           TEXT NOT NULL,
  day          TEXT NOT NULL,
  lp_id        TEXT NOT NULL,
  campaign_id  TEXT,
  type         TEXT NOT NULL,            -- view | click | download | lead
  target       TEXT,                     -- which CTA was clicked
  session      TEXT,
  utm_source   TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, utm_term TEXT,
  referrer     TEXT,                     -- referring host only
  device       TEXT,                     -- desktop | mobile | tablet
  lead_id      INTEGER
);
CREATE INDEX IF NOT EXISTS lp_events_lp ON lp_events (lp_id, day);
CREATE INDEX IF NOT EXISTS lp_events_campaign ON lp_events (campaign_id, day);
`);
for (const col of ['landing_page TEXT', 'campaign TEXT']) { try { db.exec('ALTER TABLE leads ADD COLUMN ' + col); } catch { /* exists */ } }

export const EVENT_TYPES = ['view', 'click', 'download', 'lead'];
// Landing pages live at /solutions/{slug} (real paths, not #-links, so search engines and link previews can read them).
export const LP_PREFIX = '/solutions/';
const today = () => new Date().toISOString().slice(0, 10);
/** A landing page can be visited only when it is published, switched to Active, and within its live dates. */
export function isLive(e) {
  if (!e || e.status !== 'published' || !e.data?.active) return false;
  const d = today();
  return !(e.data.liveFrom && d < e.data.liveFrom) && !(e.data.liveUntil && d > e.data.liveUntil);
}
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|embedly|monitor|curl|wget|python|axios|node-fetch/i;
const s = (v, n) => String(v ?? '').trim().slice(0, n);

export function deviceOf(ua = '') {
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(ua)) return 'mobile';
  return 'desktop';
}
const hostOf = r => { try { return new URL(r).hostname.replace(/^www\./, ''); } catch { return ''; } };

const insert = db.prepare(`INSERT INTO lp_events (ts, day, lp_id, campaign_id, type, target, session, utm_source, utm_medium, utm_campaign, utm_content, utm_term, referrer, device, lead_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const seenView = db.prepare("SELECT 1 FROM lp_events WHERE lp_id = ? AND session = ? AND type = 'view' AND ts > ? LIMIT 1");

/** Records one event. Returns false if it was ignored (unknown page, bot, duplicate view). */
export function recordEvent({ lp, type, target = '', session = '', utm = {}, referrer = '', ua = '', leadId = null }) {
  if (!EVENT_TYPES.includes(type) || BOT.test(ua)) return false;
  const page = entries.get('landingPages', s(lp, 120));
  if (!isLive(page)) return false;
  const sess = /^[a-z0-9-]{8,64}$/i.test(session) ? session : '';
  const now = new Date();
  // A reload within 30 minutes in the same session is not a new view.
  if (type === 'view' && sess && seenView.get(page.id, sess, new Date(now - 30 * 60e3).toISOString())) return false;
  insert.run(now.toISOString(), now.toISOString().slice(0, 10), page.id, page.data.campaign || null, type, s(target, 120), sess || null,
    s(utm.utm_source, 80), s(utm.utm_medium, 80), s(utm.utm_campaign, 120), s(utm.utm_content, 120), s(utm.utm_term, 120), hostOf(referrer), deviceOf(ua), leadId);
  return true;
}

/** The landing page as the website shows it: its own fields, with gaps filled from the service, pillar and white paper. */
export function landingPage(id, { lang = BASE_LANG, preview = false } = {}) {
  const e = entries.get('landingPages', s(id, 120));
  if (!e || (!isLive(e) && !preview)) return null;
  const L = (name, data) => { const { _i18n, ...base } = data || {}; return lang !== BASE_LANG ? localize(collections[name].fields, base, _i18n?.[lang]) : base; };
  const { notifyEmails, ...lp } = L('landingPages', e.data);
  const capE = lp.service ? entries.get('capabilities', lp.service) : null;
  const cap = capE?.status === 'published' ? L('capabilities', capE.data) : null;
  const pillar = cap ? L('pillars', entries.get('pillars', cap.pillar)?.data) : null;
  const insE = lp.offer === 'download' && lp.insight ? entries.get('insights', lp.insight) : null;
  const ins = insE?.status === 'published' ? L('insights', insE.data) : null;
  const offerings = (cap?.offerings || []).filter(o => o.title);
  return {
    id: e.id, campaign: lp.campaign || '', offer: ins ? 'download' : (lp.offer === 'download' ? 'consultation' : lp.offer || 'consultation'),
    service: cap ? { id: cap.id, name: cap.name, pillar: cap.pillar, pillarName: pillar?.name || '' } : null,
    insight: ins ? { id: ins.id, title: ins.title, type: ins.type, img: ins.img || '', summary: ins.summary || '', pages: ins.pages || null, inside: ins.inside || [] } : null,
    eyebrow: lp.eyebrow || pillar?.name || 'Delaplex',
    headline: lp.headline || cap?.headline || cap?.name || lp.name,
    subheadline: lp.subheadline || cap?.summary || '',
    img: lp.img || cap?.img || pillar?.img || '',
    bullets: (lp.bullets || []).filter(Boolean).length ? lp.bullets.filter(Boolean).slice(0, 4) : offerings.slice(0, 3).map(o => o.title),
    benefitsTitle: lp.benefitsTitle || '',
    benefits: (lp.benefits || []).filter(b => b.title).length ? lp.benefits.filter(b => b.title) : offerings,
    stats: (lp.stats || []).filter(x => x.value).length ? lp.stats.filter(x => x.value) : (cap?.stats || []).filter(x => x.value),
    platforms: cap?.platforms || [],
    challenges: cap?.challenges || [],
    quote: lp.quote || '', quoteBy: lp.quoteBy || '',
    faq: ((lp.faq || []).filter(f => f.q).length ? lp.faq : cap?.faq || []).filter(f => f.q).slice(0, 6),
    formTitle: lp.formTitle || '', formIntro: lp.formIntro || '', ctaLabel: lp.ctaLabel || '', thankYou: lp.thankYou || '',
    interests: offerings.map(o => o.title),
    path: LP_PREFIX + e.id, live: isLive(e),
    seo: { title: lp.seoTitle || `${lp.headline || cap?.headline || cap?.name || lp.name} | Delaplex`, description: (lp.seoDescription || lp.subheadline || cap?.summary || '').slice(0, 300),
      image: lp.ogImage || lp.img || cap?.img || pillar?.img || ins?.img || '', noindex: !!lp.noindex }
  };
}

/** Who receives leads from a landing page: its own list, else the service's practice team. */
export function landingTeam(lpData) {
  const own = (lpData?.notifyEmails || []).filter(Boolean);
  if (own.length) return own;
  const cap = lpData?.service ? entries.get('capabilities', lpData.service)?.data : null;
  return (cap?.notifyEmails || []).filter(Boolean);
}

/* ---------- Reporting ---------- */
const COUNTS = `SUM(type = 'view') AS views, COUNT(DISTINCT CASE WHEN type = 'view' THEN session END) AS visitors,
  SUM(type = 'click') AS clicks, COUNT(DISTINCT CASE WHEN type = 'click' THEN session END) AS clickers,
  SUM(type = 'download') AS downloads, SUM(type = 'lead') AS leads`;
const rates = r => {
  const views = r.views || 0, visitors = r.visitors || 0;
  return { views, visitors, clicks: r.clicks || 0, downloads: r.downloads || 0, leads: r.leads || 0,
    // CTR: share of visitor sessions that clicked a call-to-action. Conversion: share of sessions that became a lead.
    ctr: visitors ? (r.clickers || 0) / visitors : 0, conversion: visitors ? (r.leads || 0) / visitors : 0 };
};
function range({ from, to } = {}) {
  const d = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : null;
  const end = d(to) || new Date().toISOString().slice(0, 10);
  const start = d(from) || new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  return [start, end];
}

/** Totals per campaign and per landing page for a date range, plus the daily trend. */
export function marketingSummary(q = {}) {
  const [from, to] = range(q);
  const where = 'day BETWEEN ? AND ?' + (q.campaign ? ' AND campaign_id = ?' : '');
  const args = [from, to, ...(q.campaign ? [q.campaign] : [])];
  const camps = entries.list('campaigns', { includeDrafts: true });
  const pages = entries.list('landingPages', { includeDrafts: true });
  const byLp = Object.fromEntries(db.prepare(`SELECT lp_id, ${COUNTS} FROM lp_events WHERE ${where} GROUP BY lp_id`).all(...args).map(r => [r.lp_id, rates(r)]));
  const byCamp = Object.fromEntries(db.prepare(`SELECT campaign_id, ${COUNTS} FROM lp_events WHERE ${where} GROUP BY campaign_id`).all(...args).map(r => [r.campaign_id || '', rates(r)]));
  const total = rates(db.prepare(`SELECT ${COUNTS} FROM lp_events WHERE ${where}`).get(...args) || {});
  const daily = db.prepare(`SELECT day, ${COUNTS} FROM lp_events WHERE ${where} GROUP BY day ORDER BY day`).all(...args).map(r => ({ day: r.day, ...rates(r) }));
  // Leads that arrived elsewhere on the site with this campaign's utm_campaign (e.g. the contact page).
  const siteLeads = db.prepare(`SELECT json_extract(utm, '$.utm_campaign') AS c, COUNT(*) AS n FROM leads
    WHERE date(created_at) BETWEEN ? AND ? AND (landing_page IS NULL OR landing_page = '') AND utm LIKE '%utm_campaign%' GROUP BY c`).all(from, to);
  const empty = rates({});
  return {
    from, to, total, daily,
    campaigns: camps.filter(c => !q.campaign || c.id === q.campaign).map(c => {
      const m = byCamp[c.id] || empty, utmc = c.data.utmCampaign || c.id;
      const other = siteLeads.find(x => x.c === utmc)?.n || 0;
      return { id: c.id, name: c.data.name, status: c.data.status || 'planned', channel: c.data.channel || '', startDate: c.data.startDate || '', endDate: c.data.endDate || '',
        budget: c.data.budget || null, currency: c.data.currency || 'USD', goalLeads: c.data.goalLeads || null, utm: { source: c.data.utmSource || '', medium: c.data.utmMedium || '', campaign: utmc },
        pages: pages.filter(p => p.data.campaign === c.id).length, ...m, otherLeads: other,
        costPerLead: c.data.budget && (m.leads + other) ? c.data.budget / (m.leads + other) : null };
    }),
    landingPages: pages.filter(p => !q.campaign || p.data.campaign === q.campaign).map(p => ({
      id: p.id, name: p.data.name, status: p.status, active: !!p.data.active, live: isLive(p), path: LP_PREFIX + p.id, liveFrom: p.data.liveFrom || '', liveUntil: p.data.liveUntil || '', campaign: p.data.campaign || '', service: p.data.service || '', offer: p.data.offer || 'consultation', region: p.data.region || 'us-en',
      ...(byLp[p.id] || empty)
    })),
    unassigned: byCamp[''] || empty
  };
}

/** One landing page in detail: trend, traffic sources, devices, which CTAs were clicked. */
export function landingDetail(id, q = {}) {
  const [from, to] = range(q);
  const args = [id, from, to], W = 'lp_id = ? AND day BETWEEN ? AND ?';
  return {
    id, from, to,
    total: rates(db.prepare(`SELECT ${COUNTS} FROM lp_events WHERE ${W}`).get(...args) || {}),
    daily: db.prepare(`SELECT day, ${COUNTS} FROM lp_events WHERE ${W} GROUP BY day ORDER BY day`).all(...args).map(r => ({ day: r.day, ...rates(r) })),
    // Every event in a session is credited to the source of that session's first view (where the visitor came from).
    sources: db.prepare(`WITH first AS (SELECT session, utm_source, utm_medium, referrer FROM lp_events WHERE id IN (SELECT MIN(id) FROM lp_events WHERE ${W} AND type = 'view' AND session != '' GROUP BY session))
      SELECT COALESCE(NULLIF(f.utm_source, ''), NULLIF(e.utm_source, ''), NULLIF(f.referrer, ''), NULLIF(e.referrer, ''), '(direct)') AS source,
             COALESCE(NULLIF(f.utm_medium, ''), NULLIF(e.utm_medium, ''), '') AS medium, ${COUNTS.replace(/type =/g, 'e.type =').replace(/THEN session/g, 'THEN e.session')}
      FROM lp_events e LEFT JOIN first f ON f.session = e.session WHERE e.lp_id = ? AND e.day BETWEEN ? AND ? GROUP BY source, medium ORDER BY visitors DESC, leads DESC LIMIT 20`).all(...args, ...args).map(r => ({ source: r.source, medium: r.medium, ...rates(r) })),
    devices: db.prepare(`SELECT device, ${COUNTS} FROM lp_events WHERE ${W} GROUP BY device ORDER BY views DESC`).all(...args).map(r => ({ device: r.device || 'unknown', ...rates(r) })),
    ctas: db.prepare(`SELECT target, COUNT(*) AS n FROM lp_events WHERE ${W} AND type = 'click' GROUP BY target ORDER BY n DESC LIMIT 12`).all(...args)
  };
}

/** Leads from landing pages (Administrators only: contains personal data). */
export function landingLeads({ lp, campaign, from, to } = {}) {
  const [f, t] = range({ from, to });
  let sql = 'SELECT id, created_at, kind, first_name, last_name, email, company, job_title, country, status, landing_page, campaign, service_name, json_extract(utm, \'$.utm_source\') AS utm_source FROM leads WHERE landing_page IS NOT NULL AND landing_page != \'\' AND date(created_at) BETWEEN ? AND ?';
  const args = [f, t];
  if (lp) { sql += ' AND landing_page = ?'; args.push(lp); }
  if (campaign) { sql += ' AND campaign = ?'; args.push(campaign); }
  return db.prepare(sql + ' ORDER BY id DESC LIMIT 500').all(...args);
}

/** Live, indexable landing pages for the sitemap. */
export function sitemapPages() {
  return entries.list('landingPages').filter(e => isLive(e) && !e.data.noindex).map(e => ({ path: LP_PREFIX + e.id, updated: (e.updated_at || '').slice(0, 10) }));
}
