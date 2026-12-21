// Security audit log + system log.
//
// audit_log  — who did what, to which item, from where, when and with what outcome. Append-only: there is
//              no API to edit or delete entries, and each row stores a SHA-256 hash chained to the previous
//              row, so any tampering with stored rows is detectable (verifyChain).
// system_log — server-level events: start-up, errors, mail failures, rate limiting.
//
// Captured per entry: UTC timestamp, actor (id, email, role, master flag), action, category, target,
// outcome (success/failure/denied), HTTP method + path + status, request id, hashed session id,
// IP address (proxy-aware), user agent with parsed browser / OS / device, and geography
// (from CDN/proxy headers, or an optional lookup — see geo()).
import crypto from 'node:crypto';
import { db } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ts          TEXT NOT NULL,
  request_id  TEXT,
  actor_id    INTEGER,
  actor_email TEXT,
  actor_role  TEXT,
  actor_master INTEGER NOT NULL DEFAULT 0,
  session     TEXT,
  category    TEXT NOT NULL,
  action      TEXT NOT NULL,
  outcome     TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  summary     TEXT,
  details     TEXT,
  method      TEXT,
  path        TEXT,
  status      INTEGER,
  ip          TEXT,
  user_agent  TEXT,
  browser     TEXT,
  os          TEXT,
  device      TEXT,
  country     TEXT,
  region      TEXT,
  city        TEXT,
  geo_source  TEXT,
  prev_hash   TEXT,
  hash        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_ts ON audit_log (ts DESC);
CREATE INDEX IF NOT EXISTS audit_actor ON audit_log (actor_email);
CREATE TABLE IF NOT EXISTS system_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      TEXT NOT NULL,
  level   TEXT NOT NULL,
  source  TEXT NOT NULL,
  message TEXT NOT NULL,
  details TEXT
);
CREATE INDEX IF NOT EXISTS syslog_ts ON system_log (ts DESC);
`);

/* ---------- Client context: IP, user agent, geography ---------- */
export function clientIp(req) {
  // trust proxy is set to loopback in index.js, so req.ip honours X-Forwarded-For only behind a local proxy.
  const ip = req?.headers?.['cf-connecting-ip'] || req?.ip || req?.socket?.remoteAddress || '';
  return String(ip).replace(/^::ffff:/, '');
}

export function parseUA(ua = '') {
  const m = (re) => ua.match(re);
  let browser = 'Unknown', v;
  if ((v = m(/Edg(?:e|A|iOS)?\/([\d.]+)/))) browser = 'Edge ' + v[1].split('.')[0];
  else if ((v = m(/OPR\/([\d.]+)/))) browser = 'Opera ' + v[1].split('.')[0];
  else if ((v = m(/SamsungBrowser\/([\d.]+)/))) browser = 'Samsung Internet ' + v[1].split('.')[0];
  else if ((v = m(/Firefox\/([\d.]+)/)) || (v = m(/FxiOS\/([\d.]+)/))) browser = 'Firefox ' + v[1].split('.')[0];
  else if ((v = m(/CriOS\/([\d.]+)/)) || (v = m(/Chrome\/([\d.]+)/))) browser = 'Chrome ' + v[1].split('.')[0];
  else if ((v = m(/Version\/([\d.]+).*Safari/))) browser = 'Safari ' + v[1].split('.').slice(0, 2).join('.');
  else if ((v = m(/^curl\/([\d.]+)/))) browser = 'curl ' + v[1];
  else if (/node|undici|axios|python|java|go-http/i.test(ua)) browser = 'Script / API client';
  let os = 'Unknown';
  if ((v = m(/Windows NT ([\d.]+)/))) os = 'Windows ' + ({ '10.0': '10/11', '6.3': '8.1', '6.1': '7' }[v[1]] || v[1]);
  else if ((v = m(/(?:iPhone|CPU) OS ([\d_]+)/))) os = 'iOS ' + v[1].replace(/_/g, '.');
  else if ((v = m(/Mac OS X ([\d_]+)/))) os = 'macOS ' + v[1].replace(/_/g, '.');
  else if ((v = m(/Android ([\d.]+)/))) os = 'Android ' + v[1];
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  const device = /bot|crawler|spider/i.test(ua) ? 'Bot' : /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'Mobile' : (browser === 'Unknown' || /Script|curl/.test(browser) ? 'Other' : 'Desktop');
  return { browser, os, device };
}

const isPrivate = ip => !ip || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc|fd|fe80)/i.test(ip);
const geoCache = new Map();
// Geography: (1) "Local / private network" for internal IPs; (2) headers set by a CDN or proxy in front of
// the site (Cloudflare, CloudFront, Vercel, Google, Azure Front Door via X-Geo-*); (3) optional lookup via an
// external IP-geolocation API when AUDIT_GEO_LOOKUP=true (sends the admin's IP to that service — off by default).
export function geoFromHeaders(req, ip) {
  if (isPrivate(ip)) return { country: 'Local network', region: '', city: '', source: 'private-ip' };
  const h = req?.headers || {};
  const country = h['cf-ipcountry'] || h['cloudfront-viewer-country'] || h['x-vercel-ip-country'] || h['x-appengine-country'] || h['x-geo-country'] || '';
  const region = h['cloudfront-viewer-country-region-name'] || h['x-vercel-ip-country-region'] || h['x-appengine-region'] || h['x-geo-region'] || '';
  const city = decodeURIComponent(h['cloudfront-viewer-city'] || h['x-vercel-ip-city'] || h['x-appengine-city'] || h['x-geo-city'] || '');
  if (country) return { country, region, city, source: 'edge-headers' };
  return geoCache.get(ip) || { country: '', region: '', city: '', source: process.env.AUDIT_GEO_LOOKUP === 'true' ? 'pending' : 'unavailable' };
}
async function lookupGeo(ip) {
  if (process.env.AUDIT_GEO_LOOKUP !== 'true' || isPrivate(ip) || geoCache.has(ip)) return;
  try {
    const r = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    if (j && !j.error) geoCache.set(ip, { country: j.country_name || j.country || '', region: j.region || '', city: j.city || '', source: 'ipapi.co' });
  } catch { /* geography is best-effort */ }
}

/* ---------- Hash chain ---------- */
const FIELDS = ['ts', 'request_id', 'actor_id', 'actor_email', 'actor_role', 'actor_master', 'session', 'category', 'action', 'outcome', 'target_type', 'target_id', 'summary', 'details', 'method', 'path', 'status', 'ip', 'user_agent', 'browser', 'os', 'device', 'country', 'region', 'city', 'geo_source'];
const rowHash = (prev, row) => crypto.createHash('sha256').update((prev || '') + '|' + FIELDS.map(f => row[f] ?? '').join('|')).digest('hex');

const insert = db.prepare(`INSERT INTO audit_log (${FIELDS.join(', ')}, prev_hash, hash) VALUES (${FIELDS.map(() => '?').join(', ')}, ?, ?)`);
const lastHash = db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1');

/**
 * Record an audit event.
 * @param req      Express request (for IP/UA/geo/actor/session) — may be null for system actions
 * @param e        { category, action, outcome='success', target_type, target_id, summary, details, actor, status }
 */
export function audit(req, e) {
  try {
    const actor = e.actor || req?.user || null;
    const ip = clientIp(req);
    const ua = String(req?.headers?.['user-agent'] || '').slice(0, 400);
    const { browser, os, device } = parseUA(ua);
    const geo = geoFromHeaders(req, ip);
    const token = (req?.headers?.cookie || '').match(/dp_session=([a-f0-9]{64})/)?.[1];
    const row = {
      ts: new Date().toISOString(),
      request_id: req?.requestId || null,
      actor_id: actor?.id ?? null, actor_email: actor?.email || e.actorEmail || null, actor_role: actor?.role || null, actor_master: actor?.is_master ? 1 : 0,
      session: token ? crypto.createHash('sha256').update(token).digest('hex').slice(0, 16) : null,
      category: e.category, action: e.action, outcome: e.outcome || 'success',
      target_type: e.target_type || null, target_id: e.target_id != null ? String(e.target_id) : null,
      summary: e.summary ? String(e.summary).slice(0, 500) : null,
      details: e.details ? JSON.stringify(e.details).slice(0, 4000) : null,
      method: req?.method || null, path: req?.originalUrl ? req.originalUrl.split('?')[0].slice(0, 300) : null, status: e.status ?? null,
      ip: ip || null, user_agent: ua || null, browser, os, device,
      country: geo.country || null, region: geo.region || null, city: geo.city || null, geo_source: geo.source
    };
    const prev = lastHash.get()?.hash || '';
    insert.run(...FIELDS.map(f => row[f]), prev, rowHash(prev, row));
    if (geo.source === 'pending') lookupGeo(ip);
  } catch (err) {
    console.error('[audit] failed to record event', err);
  }
}

export function syslog(level, source, message, details) {
  try {
    db.prepare('INSERT INTO system_log (ts, level, source, message, details) VALUES (?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), level, source, String(message).slice(0, 1000), details ? JSON.stringify(details).slice(0, 4000) : null);
  } catch (err) { console.error('[syslog]', err); }
}
// System log retention: entries are kept for SYSTEM_LOG_DAYS (default 400; CERT-In requires at least 180), checked hourly.
const SYSTEM_LOG_DAYS = Math.max(180, Number(process.env.SYSTEM_LOG_DAYS || 400));
function pruneSystemLog() {
  try { db.prepare('DELETE FROM system_log WHERE ts < ?').run(new Date(Date.now() - SYSTEM_LOG_DAYS * 864e5).toISOString()); } catch (err) { console.error('[syslog] prune', err); }
}
pruneSystemLog();
setInterval(pruneSystemLog, 3600e3).unref();

/** Re-computes the hash chain. Returns { ok, checked, brokenAt } */
export function verifyChain() {
  let prev = ''; let n = 0;
  for (const row of db.prepare('SELECT * FROM audit_log ORDER BY id').iterate()) {
    n++;
    if ((row.prev_hash || '') !== prev || rowHash(prev, row) !== row.hash) return { ok: false, checked: n, brokenAt: row.id };
    prev = row.hash;
  }
  return { ok: true, checked: n };
}

export function queryAudit({ q, category, outcome, actor, from, to, limit = 500 } = {}) {
  let sql = 'SELECT * FROM audit_log WHERE 1=1'; const a = [];
  if (category) { sql += ' AND category = ?'; a.push(category); }
  if (outcome) { sql += ' AND outcome = ?'; a.push(outcome); }
  if (actor) { sql += ' AND actor_email = ?'; a.push(actor); }
  if (from) { sql += ' AND ts >= ?'; a.push(from); }
  if (to) { sql += ' AND ts <= ?'; a.push(to + 'T23:59:59.999Z'); }
  if (q) { sql += ' AND (summary LIKE ? OR action LIKE ? OR target_id LIKE ? OR ip LIKE ? OR actor_email LIKE ?)'; a.push(...Array(5).fill('%' + q + '%')); }
  return db.prepare(sql + ' ORDER BY id DESC LIMIT ?').all(...a, Math.min(Number(limit) || 500, 5000));
}
export function querySystem({ level, q, limit = 500 } = {}) {
  let sql = 'SELECT * FROM system_log WHERE 1=1'; const a = [];
  if (level) { sql += ' AND level = ?'; a.push(level); }
  if (q) { sql += ' AND (message LIKE ? OR source LIKE ?)'; a.push('%' + q + '%', '%' + q + '%'); }
  return db.prepare(sql + ' ORDER BY id DESC LIMIT ?').all(...a, Math.min(Number(limit) || 500, 5000));
}
