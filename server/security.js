// Web application security controls (OWASP ASVS / Top 10, as tested in a WAPT, and CERT-In guidelines).
// See SECURITY.md for the full list and how each control maps to the standards.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { config } from './config.js';
import { syslog } from './audit.js';

/* ---------- HTTP security headers ---------- */
// Sites the public pages may embed: webinar players and the careers job board (plus CSP_FRAME_SRC).
const FRAME_SRC = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://app.pyjamahr.com', ...config.cspFrameSrc];
/** The policy, plus the hosts of tracking tools switched on in the CMS (server/tracking.js). No 'unsafe-inline' either way:
    each vendor's start-up code is part of the site's own script bundle. */
export function cspFor(extra = {}) {
  const add = k => (extra[k] || []).length ? ' ' + extra[k].join(' ') : '';
  return [
    "default-src 'self'",
    "script-src 'self'" + add('script'),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // React style attributes and Google Fonts CSS
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' https:",
    "connect-src 'self'" + add('connect'),
    `frame-src ${[...FRAME_SRC, ...(extra.frame || [])].join(' ')}`,
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
    "worker-src 'self' blob:"
  ].join('; ');
}
/** The policy with no tracking tools (the strictest form): used for the CMS and the API. */
export const CSP = cspFor();
/* Analytics hard-coded in dist/index.html (inline snippets): Google Analytics 4 (G-0HC272H264) and Microsoft Clarity
   (y8edsurmwt). Their hosts are always allowed on the public pages, on top of any tools switched on in the CMS. */
const ALWAYS_ON = {
  // The two inline snippets in dist/index.html are allowed by their SHA-256 hash only: if a character inside them changes, update the hash.
  script: ["'sha256-pDD23rL3/l6V8SOLuXUbmuu9IZIStPwzAcmPOcONw5c='", "'sha256-AaEs34e5nVs1X2TdKCUeFeCvGybasvvh5QjdyhIGr2Y='", 'https://www.googletagmanager.com', 'https://www.clarity.ms', 'https://*.clarity.ms'],
  connect: ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://stats.g.doubleclick.net', 'https://*.clarity.ms', 'https://c.bing.com']
};
const withAlwaysOn = (extra = {}) => Object.fromEntries(['script', 'connect', 'frame'].map(k => [k, [...new Set([...(ALWAYS_ON[k] || []), ...(extra[k] || [])])]]));
let liveCsp = cspFor(withAlwaysOn());
/** Called at start-up and whenever Tracking & analytics is saved. */
export function setTrackingCsp(extra) { liveCsp = cspFor(withAlwaysOn(extra)); }
export const currentCsp = () => liveCsp;

export function securityHeaders(req, res, next) {
  const https = req.secure || req.headers['x-forwarded-proto'] === 'https';
  // The CMS and the API keep the strict policy: tracking tools are allowed on the public pages only.
  const csp = /^\/(admin|api)(\/|$)/.test(req.path || '') ? CSP : liveCsp;
  res.setHeader('Content-Security-Policy', csp + (https ? '; upgrade-insecure-requests' : ''));
  if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  // Signed-in pages and API answers are never cached by the browser or a proxy.
  if (req.path.startsWith('/api/admin') || req.path.startsWith('/api/auth') || req.path.startsWith('/admin')) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

/* ---------- HTTP methods: only the ones the site uses (TRACE/TRACK etc. are refused) ---------- */
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
export function methodGuard(req, res, next) {
  if (METHODS.has(req.method)) return next();
  res.setHeader('Allow', [...METHODS].join(', '));
  res.status(405).end();
}

/* ---------- Host header validation (prevents poisoned links in emails, cache poisoning) ---------- */
export function allowedHosts() {
  const hosts = new Set(config.allowedHosts);
  if (config.siteUrl) { try { const h = new URL(config.siteUrl).host.toLowerCase(); hosts.add(h); hosts.add(h.startsWith('www.') ? h.slice(4) : 'www.' + h); } catch { /* ignore */ } }
  return hosts;
}
export function hostGuard(req, res, next) {
  const hosts = allowedHosts();
  if (!hosts.size) return next(); // not configured (development): any host
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase().split(',')[0].trim();
  // Local health checks and the deploy script call 127.0.0.1 directly.
  if (hosts.has(host) || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) return next();
  syslog('warn', 'security', 'Request with an unknown Host header refused', { host: host.slice(0, 120), ip: req.ip, path: req.originalUrl.slice(0, 200) });
  res.status(421).type('text/plain').send('Misdirected request');
}

/* ---------- Rate limiting (sliding window, per client IP) ---------- */
const buckets = new Map();
export function rateLimit(name, { max, windowMs, message = 'Too many requests. Please try again shortly.' }) {
  return (req, res, next) => {
    const key = name + '|' + req.ip, now = Date.now();
    const hits = (buckets.get(key) || []).filter(t => now - t < windowMs);
    if (hits.length >= max) {
      res.setHeader('Retry-After', Math.ceil(windowMs / 1000));
      syslog('warn', 'security', `Rate limit reached: ${name}`, { ip: req.ip, path: req.originalUrl.slice(0, 200) });
      return res.status(429).json({ error: message });
    }
    hits.push(now); buckets.set(key, hits); next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, v] of buckets) if (!v.some(t => now - t < 3600e3)) buckets.delete(k); }, 600e3).unref();

/* ---------- Bot checks for public forms ---------- */
// The honeypot field ("website") and a minimum fill time: a person can't complete a form in under 1.5 seconds.
export function looksAutomated(body = {}) {
  if (body.website) return 'honeypot';
  if (body.elapsed !== undefined && Number(body.elapsed) < 1500) return 'too fast';
  return '';
}

/* ---------- Password policy ---------- */
const COMMON = new Set(['password', 'password1', 'password123', 'passw0rd', 'qwerty', 'qwerty123', '12345678', '123456789', '1234567890', 'letmein', 'welcome', 'welcome1', 'admin', 'admin123', 'iloveyou', 'delaplex', 'delaplex123', 'changeme', 'abc12345']);
export const PASSWORD_RULES = 'at least 12 characters, with upper- and lower-case letters, a number and a symbol';
/** Returns an error message, or '' when the password is acceptable. */
export function passwordProblem(password, email = '') {
  const p = String(password || '');
  if (p.length < 12) return `Use ${PASSWORD_RULES}.`;
  if (p.length > 128) return 'Use at most 128 characters.';
  if (!/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/\d/.test(p) || !/[^A-Za-z0-9]/.test(p)) return `Use ${PASSWORD_RULES}.`;
  const lower = p.toLowerCase(), local = String(email).toLowerCase().split('@')[0];
  if (COMMON.has(lower.replace(/[^a-z0-9]/g, '')) || /delaplex/.test(lower)) return 'This password is too easy to guess.';
  if (local.length >= 3 && lower.includes(local)) return 'The password must not contain your email name.';
  if (/(.)\1{3,}/.test(p)) return 'Avoid repeating the same character.';
  return '';
}

/* ---------- Uploads: check the file's real type from its first bytes, and refuse active SVG content ---------- */
const MAGIC = {
  'image/jpeg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/gif': b => b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'application/pdf': b => b.subarray(0, 5).toString('latin1') === '%PDF-'
};
/** Returns an error message, or '' if the uploaded file is what it claims to be. */
export function uploadProblem(file) {
  const fd = fs.openSync(file.path, 'r');
  const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  if (file.mimetype === 'image/svg+xml') {
    const svg = fs.readFileSync(file.path, 'utf8');
    if (!/<svg[\s>]/i.test(svg)) return 'This is not a valid SVG image.';
    if (/<script|<foreignObject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|data:text\/html|<!ENTITY|xlink:href\s*=\s*["']?(?!#)|<use[^>]+href\s*=\s*["']?(?!#)/i.test(svg))
      return 'This SVG contains scripts, event handlers or external references and cannot be uploaded. Export it again as a plain image.';
    return '';
  }
  const check = MAGIC[file.mimetype];
  return check && check(head) ? '' : 'The file content does not match its type. Upload a genuine JPG, PNG, WebP, GIF or PDF.';
}

/* ---------- Spreadsheet-safe CSV (no formula injection) ---------- */
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) || s.startsWith("'") ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/* ---------- Two-step verification: TOTP (RFC 6238), compatible with Microsoft/Google Authenticator ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  const bytes = crypto.randomBytes(20); let bits = '', out = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s) {
  let bits = '';
  for (const c of String(s).replace(/[\s=-]/g, '').toUpperCase()) { const v = B32.indexOf(c); if (v < 0) throw new Error('bad secret'); bits += v.toString(2).padStart(5, '0'); }
  const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totp(secret, t = Date.now(), step = 30) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(t / 1000 / step)));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
/** Checks a 6-digit code (±1 time step for clock drift). Returns the matched step so a code can't be reused. */
export function verifyTotp(secret, code, lastStep = 0) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) {
    const step = now + d;
    if (step <= lastStep) continue;
    const expected = totp(secret, step * 30000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step;
  }
  return null;
}
export const otpauthUri = (secret, email) => `otpauth://totp/${encodeURIComponent('Delaplex CMS:' + email)}?secret=${secret}&issuer=${encodeURIComponent('Delaplex CMS')}&algorithm=SHA1&digits=6&period=30`;

/* ---------- security.txt (RFC 9116): where to report a vulnerability ---------- */
export function securityTxt(req) {
  const base = config.siteUrl || `https://${req.headers.host}`;
  const expires = new Date(Date.now() + 180 * 864e5).toISOString().replace(/\.\d+Z$/, 'Z');
  return [
    'Contact: mailto:' + (process.env.SECURITY_CONTACT || 'security@delaplex.com'),
    'Expires: ' + expires,
    'Preferred-Languages: en',
    'Canonical: ' + base + '/.well-known/security.txt',
    ''
  ].join('\n');
}

