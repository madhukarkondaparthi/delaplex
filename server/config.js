import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (KEY=value lines) so no extra dependency is needed.
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = process.env;
export const config = {
  // API_PORT in development (PORT is often set for the front-end dev server); hosts usually set PORT in production.
  port: Number(env.API_PORT || (env.NODE_ENV === 'production' && env.PORT) || 4000),
  // Listen address (LISTEN_HOST, not HOST: shells such as zsh set HOST to the machine name): 127.0.0.1 behind Nginx on a VPS, so the app is only reachable through the proxy.
  // Older server settings used HOST=127.0.0.1; still honoured in production when it is an IP address.
  host: env.LISTEN_HOST || (env.NODE_ENV === 'production' && /^(\d{1,3}(\.\d{1,3}){3}|::1?)$/.test(env.HOST || '') ? env.HOST : '0.0.0.0'),
  production: env.NODE_ENV === 'production',
  dbFile: path.resolve(ROOT, env.DB_FILE || 'data/cms.sqlite'),
  uploadsDir: path.resolve(ROOT, env.UPLOADS_DIR || 'uploads'),
  distDir: path.join(ROOT, 'dist'),
  // CMS sessions end after SESSION_IDLE_MINUTES without activity, and SESSION_HOURS after sign-in at the latest.
  sessionIdleMinutes: Number(env.SESSION_IDLE_MINUTES || 30),
  sessionHours: Number(env.SESSION_HOURS || 12),
  maxUploadMb: Number(env.MAX_UPLOAD_MB || 15),
  // Secure (HTTPS-only) session cookie: on by default in production; COOKIE_SECURE=false only for a server without SSL.
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
  // Host names the site answers to (comma-separated, e.g. "delaplex.com,www.delaplex.com"). Requests for any other Host
  // are refused, so links in emails can't be pointed at another site. Empty = taken from SITE_URL / any host in development.
  allowedHosts: (env.ALLOWED_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean),
  siteUrl: (env.SITE_URL || '').replace(/\/+$/, ''),
  // Two-step verification (authenticator app) for CMS sign-in: "admins" (required for Administrators), "all", or "off" (optional for everyone).
  mfaRequired: ['admins', 'all', 'off'].includes(env.MFA_REQUIRED) ? env.MFA_REQUIRED : (env.NODE_ENV === 'production' ? 'admins' : 'off'),
  // Failed sign-ins before an account is locked, and for how long.
  lockoutAttempts: Number(env.LOCKOUT_ATTEMPTS || 5),
  lockoutMinutes: Number(env.LOCKOUT_MINUTES || 15),
  // Extra sites allowed to be embedded in pages (Content-Security-Policy frame-src), space-separated.
  cspFrameSrc: (env.CSP_FRAME_SRC || '').split(/\s+/).filter(x => /^https:\/\/[a-z0-9.-]+$/i.test(x)),
  // CMS accounts must use this email domain (or a subdomain of it).
  cmsEmailDomain: (env.CMS_EMAIL_DOMAIN || 'delaplex.com').toLowerCase(),
  otpMinutes: Number(env.OTP_MINUTES || 30)
};
