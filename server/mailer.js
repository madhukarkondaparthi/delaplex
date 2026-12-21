// Outgoing email for every notification on the site and in the CMS.
// Two ways to send: SMTP (username + password, or an unauthenticated relay), or Microsoft 365 through the
// Microsoft Graph API with an Entra ID app (OAuth client credentials, no mailbox password, no SMTP AUTH).
// SMTP settings come from the CMS (Email settings screen, stored in the config table with the password
// encrypted); SMTP_* environment variables are used as a fallback. When no server is configured, or email
// is switched off, messages are written to data/outbox/ instead. Every message is recorded in mail_log.
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { config } from './config.js';
import { db, configStore } from './db.js';
import { encrypt, decrypt } from './secret.js';
import { syslog } from './audit.js';

const env = process.env;
export const NOTIFY_KINDS = ['contact', 'service', 'download', 'ai-readiness', 'careers', 'event', 'chatbot', 'subscriber'];

// Sales team alerts by website region (Email settings > Sales recipients by region). Forms with their own
// recipients, and practice teams set on a service, still take precedence.
export const REGION_ROUTED_KINDS = ['contact', 'service', 'download', 'ai-readiness', 'event', 'chatbot', 'subscriber'];
const IND = ['sales.ind@delaplex.com'], USA = ['sales.usa@delaplex.com'], UK = ['sales.uk@delaplex.com'];
export const DEFAULT_REGION_RECIPIENTS = {
  'us-en': USA, 'ca-en': USA, 'ca-fr': USA, 'mx-es': USA,
  'uk-en': UK, 'de-de': UK, 'fr-fr': UK, 'es-es': UK,
  'in-en': IND, 'sg-en': IND, 'au-en': IND, 'jp-ja': IND, 'ae-en': IND, 'global-en': IND
};

const DEFAULTS = {
  enabled: false, method: 'smtp', tenantId: '', clientId: '', clientSecret: '', host: '', port: 587, security: 'starttls', username: '', password: '',
  fromName: 'Delaplex', fromEmail: 'auto-notify@delaplex.com', replyTo: '',
  siteUrl: '',
  leadRecipients: [], routes: {}, regionRecipients: DEFAULT_REGION_RECIPIENTS, notify: { contact: true, service: true, download: true, 'ai-readiness': true, careers: true, event: true, chatbot: true, subscriber: false },
  visitorConfirmations: true, accountEmails: true
};

// Settings as stored (password encrypted). Env vars fill in when nothing was saved in the CMS.
function stored() {
  const s = configStore.get('mail');
  if (s) return { ...DEFAULTS, ...s, notify: { ...DEFAULTS.notify, ...(s.notify || {}) } };
  if (env.MS_TENANT_ID && env.MS_CLIENT_ID && env.MS_CLIENT_SECRET) return {
    ...DEFAULTS, enabled: true, method: 'graph', tenantId: env.MS_TENANT_ID, clientId: env.MS_CLIENT_ID, clientSecret: encrypt(env.MS_CLIENT_SECRET),
    fromEmail: (env.MAIL_FROM || '').match(/<([^>]+)>/)?.[1] || env.MAIL_FROM || DEFAULTS.fromEmail, _fromEnv: true
  };
  return {
    ...DEFAULTS,
    enabled: !!env.SMTP_HOST, host: env.SMTP_HOST || '', port: Number(env.SMTP_PORT || 587),
    security: env.SMTP_SECURE === 'true' ? 'ssl' : 'starttls', username: env.SMTP_USER || '',
    password: env.SMTP_PASS ? encrypt(env.SMTP_PASS) : '',
    fromEmail: (env.MAIL_FROM || '').match(/<([^>]+)>/)?.[1] || env.MAIL_FROM || DEFAULTS.fromEmail,
    _fromEnv: !!env.SMTP_HOST
  };
}

// Safe view for the admin UI: never returns the password.
export function getMailSettings() {
  const s = stored();
  const { password, clientSecret, ...rest } = s;
  return { ...rest, passwordSet: !!password, clientSecretSet: !!clientSecret, configured: isConfigured(s) };
}

export function saveMailSettings(input, user) {
  const cur = stored();
  const str = (v, n = 300) => String(v ?? '').trim().slice(0, n);
  const emails = v => (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map(e => str(e, 200).toLowerCase()).filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const next = {
    enabled: !!input.enabled,
    method: input.method === 'graph' ? 'graph' : 'smtp',
    tenantId: str(input.tenantId, 100),
    clientId: str(input.clientId, 100),
    clientSecret: input.clearClientSecret ? '' : (input.clientSecret ? encrypt(String(input.clientSecret).trim()) : cur.clientSecret),
    host: str(input.host, 200),
    port: Math.min(65535, Math.max(1, Number(input.port) || 587)),
    security: ['ssl', 'starttls', 'none'].includes(input.security) ? input.security : 'starttls',
    username: str(input.username, 200),
    password: input.clearPassword ? '' : (input.password ? encrypt(String(input.password)) : cur.password),
    fromName: str(input.fromName, 100) || DEFAULTS.fromName,
    fromEmail: str(input.fromEmail, 200),
    replyTo: str(input.replyTo, 200),
    siteUrl: str(input.siteUrl, 200).replace(/\/+$/, ''),
    leadRecipients: emails(input.leadRecipients),
    // Optional recipients per form type (contact, download, …); empty = the general lead recipients.
    routes: Object.fromEntries(NOTIFY_KINDS.map(k => [k, emails(input.routes?.[k])]).filter(([, v]) => v.length)),
    // Sales recipients per region code (us-en, in-en, …); a region left empty uses the team recipients.
    regionRecipients: Object.fromEntries(Object.entries(input.regionRecipients && typeof input.regionRecipients === 'object' ? input.regionRecipients : {})
      .filter(([k]) => /^[a-z]{2,6}-[a-z]{2}$/.test(k)).map(([k, v]) => [k, emails(v)])),
    notify: Object.fromEntries(NOTIFY_KINDS.map(k => [k, !!input.notify?.[k]])),
    visitorConfirmations: !!input.visitorConfirmations,
    accountEmails: input.accountEmails !== false
  };
  if (next.tenantId && !GUID.test(next.tenantId) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(next.tenantId)) throw Object.assign(new Error('The Directory (tenant) ID should look like 00000000-0000-0000-0000-000000000000 (or delaplex.onmicrosoft.com).'), { status: 400 });
  if (next.clientId && !GUID.test(next.clientId)) throw Object.assign(new Error('The Application (client) ID should look like 00000000-0000-0000-0000-000000000000.'), { status: 400 });
  if (next.enabled && next.method === 'graph' && !(next.tenantId && next.clientId && next.clientSecret)) throw Object.assign(new Error('Enter the tenant ID, client ID and client secret, or switch email sending off.'), { status: 400 });
  if (next.enabled && next.method === 'smtp' && !next.host) throw Object.assign(new Error('Enter the SMTP host, or switch email sending off.'), { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.fromEmail)) throw Object.assign(new Error('Enter a valid “From” email address.'), { status: 400 });
  configStore.set('mail', next, user);
  cached = null; tokenCache = null; tokenPending = null;
  return getMailSettings();
}

const isConfigured = s => !!(s.enabled && (s.method === 'graph' ? s.tenantId && s.clientId && s.clientSecret : s.host));
export const mailConfigured = () => isConfigured(stored());
export const mailSetting = k => stored()[k];

let cached = null; // { sig, transport }
function transport(s) {
  const sig = JSON.stringify([s.host, s.port, s.security, s.username, s.password]);
  if (cached?.sig === sig) return cached.transport;
  const t = nodemailer.createTransport({
    host: s.host, port: s.port,
    secure: s.security === 'ssl',
    requireTLS: s.security === 'starttls',
    ignoreTLS: s.security === 'none',
    auth: s.username ? { user: s.username, pass: decrypt(s.password) } : undefined,
    connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 20000
  });
  cached = { sig, transport: t };
  return t;
}

/* ---------- Microsoft 365 via Microsoft Graph (OAuth 2.0 client credentials) ---------- */
// The Entra ID app needs the Microsoft Graph *application* permission Mail.Send with admin consent; IT should
// limit it to the sending mailbox (Exchange Application Access Policy or RBAC for Applications).
// MS_LOGIN_URL / MS_GRAPH_URL exist only so tests can point at a local mock server.
const loginBase = () => (env.MS_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/+$/, '');
const graphBase = () => (env.MS_GRAPH_URL || 'https://graph.microsoft.com').replace(/\/+$/, '');
const GRAPH_MAX_ATTACH = 3 * 1024 * 1024; // sendMail requests are capped at 4 MB; base64 adds a third
let tokenCache = null; // { sig, token, exp }
let tokenPending = null; // { sig, promise }

const jwtClaims = t => { try { return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString()); } catch { return {}; } };

async function graphToken(s) {
  const sig = JSON.stringify([s.tenantId, s.clientId, s.clientSecret]);
  if (tokenCache?.sig === sig && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  if (tokenPending?.sig === sig) return tokenPending.promise; // emails sent at the same moment share one sign-in
  const promise = fetchToken(s, sig).finally(() => { if (tokenPending?.promise === promise) tokenPending = null; });
  tokenPending = { sig, promise };
  return promise;
}

async function fetchToken(s, sig) {
  const res = await fetch(`${loginBase()}/${encodeURIComponent(s.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: s.clientId, client_secret: decrypt(s.clientSecret), scope: graphBase() + '/.default' }),
    signal: AbortSignal.timeout(15000)
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    const code = (j.error_codes || [])[0];
    const hint = code === 7000215 ? 'the client secret is wrong (use the secret Value, not its ID)'
      : code === 7000222 ? 'the client secret has expired; ask IT for a new one'
      : code === 700016 ? 'the application (client) ID was not found in this tenant'
      : code === 90002 || code === 900023 ? 'the tenant ID was not found'
      : (j.error_description || j.error || 'HTTP ' + res.status).split('\n')[0].slice(0, 200);
    throw new Error('Microsoft sign-in failed: ' + hint);
  }
  tokenCache = { sig, token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return j.access_token;
}

const addrList = v => String(v || '').split(/\s*,\s*/).filter(Boolean).map(a => ({ emailAddress: { address: a } }));

async function sendViaGraph(s, { to, subject, text, html, replyTo, attachments }) {
  const files = attachments.map(a => ({ name: a.filename, contentType: a.contentType || 'application/octet-stream', bytes: a.content || fs.readFileSync(a.path) }));
  const size = files.reduce((n, f) => n + f.bytes.length, 0);
  let notes = [];
  if (size > GRAPH_MAX_ATTACH) { // too big for one request: send the email with its download link instead
    notes.push(`attachments left out (${(size / 1048576).toFixed(1)} MB, over the 3 MB limit)`);
    const note = 'The PDF was too large to attach. Please use the download link in this email.';
    if (html) html = html.replace(/(<\/h1>)/, `$1<p style="margin:0 0 14px;font-size:14px;color:#7A8591">${note}</p>`);
    text = note + '\n\n' + (text || '');
    files.length = 0;
  }
  const message = {
    subject,
    body: html ? { contentType: 'HTML', content: html } : { contentType: 'Text', content: text || '' },
    toRecipients: addrList(to),
    ...(replyTo || s.replyTo ? { replyTo: addrList(replyTo || s.replyTo) } : {}),
    ...(s.fromName ? { from: { emailAddress: { name: s.fromName, address: s.fromEmail } } } : {}),
    ...(files.length ? { attachments: files.map(f => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentType: f.contentType, contentBytes: f.bytes.toString('base64') })) } : {})
  };
  const token = await graphToken(s);
  const res = await fetch(`${graphBase()}/v1.0/users/${encodeURIComponent(s.fromEmail)}/sendMail`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, saveToSentItems: false }), signal: AbortSignal.timeout(30000)
  });
  if (res.status !== 202) {
    const j = await res.json().catch(() => ({}));
    const code = j.error?.code || '';
    if (res.status === 401) tokenCache = null;
    const hint = code === 'ErrorAccessDenied' || res.status === 403 ? `the app is not allowed to send as ${s.fromEmail} (check the Mail.Send application permission, admin consent and the mailbox access policy)`
      : code === 'ErrorInvalidUser' || code === 'MailboxNotEnabledForRESTAPI' || res.status === 404 ? `${s.fromEmail} is not a Microsoft 365 mailbox in this tenant`
      : (j.error?.message || 'HTTP ' + res.status).slice(0, 200);
    throw new Error('Microsoft 365 refused the email: ' + hint);
  }
  return { messageId: 'graph:' + (res.headers.get('request-id') || res.headers.get('client-request-id') || 'accepted'), notes };
}

// Checks the app can sign in and holds Mail.Send. Sending itself is checked by "Send test email".
async function verifyGraph(s) {
  const roles = jwtClaims(await graphToken(s)).roles || [];
  if (!roles.includes('Mail.Send')) throw new Error('signed in to Microsoft, but the app does not have the Mail.Send application permission with admin consent yet' + (roles.length ? ` (it has: ${roles.join(', ')})` : ''));
  return 'Signed in to Microsoft 365 and the app has the Mail.Send permission. Send a test email to confirm it may send as ' + s.fromEmail + '.';
}

function log(kind, to, subject, status, detail) {
  db.prepare('INSERT INTO mail_log (kind, recipient, subject, status, detail) VALUES (?, ?, ?, ?, ?)').run(kind, to, subject, status, detail ? String(detail).slice(0, 500) : null);
  db.prepare("DELETE FROM mail_log WHERE id NOT IN (SELECT id FROM mail_log ORDER BY id DESC LIMIT 2000)").run();
}

/* ---------- Branded template ---------- */
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function renderEmail({ heading, paragraphs = [], rows = [], button, footer }) {
  const p = paragraphs.map(t => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#4A5562">${esc(t).replace(/\n/g, '<br>')}</p>`).join('');
  const table = rows.length ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:6px 0 18px">${rows.map(([k, v]) =>
    `<tr><td style="padding:8px 12px 8px 0;border-top:1px solid #E2E6EA;font:600 12px/1.4 Arial,sans-serif;color:#7A8591;text-transform:uppercase;letter-spacing:.06em;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:8px 0;border-top:1px solid #E2E6EA;font-size:14px;color:#0E141B">${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>` : '';
  const btn = button ? `<p style="margin:22px 0"><a href="${esc(button.url)}" style="display:inline-block;background:#00A8E2;color:#0E141B;font:700 15px Arial,sans-serif;text-decoration:none;padding:14px 24px">${esc(button.label)} &rarr;</a></p>` : '';
  const html = `<!doctype html><html><body style="margin:0;background:#F3F5F7;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" style="background:#F3F5F7;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="600" style="max-width:600px;width:100%;background:#ffffff;border-top:4px solid #00A8E2">
<tr><td style="padding:24px 32px 8px;font:800 22px Arial,sans-serif;color:#006098">delaPlex</td></tr>
<tr><td style="padding:8px 32px 28px"><h1 style="margin:0 0 16px;font:800 24px/1.25 Arial,sans-serif;color:#0E141B">${esc(heading)}</h1>${p}${table}${btn}</td></tr>
<tr><td style="padding:18px 32px;background:#0E141B;color:rgba(255,255,255,.65);font-size:12px;line-height:1.5">${esc(footer || 'Delaplex · Connecting technology, people and operations')}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [heading, '', ...paragraphs, ...(rows.length ? ['', ...rows.map(([k, v]) => `${k}: ${v}`)] : []), ...(button ? ['', `${button.label}: ${button.url}`] : [])].join('\n');
  return { html, text };
}

/* ---------- Send ---------- */
// attachments: [{ filename, content: Buffer } | { filename, path }] (nodemailer format)
export async function sendMail({ to, subject, text, html, replyTo, attachments = [], kind = 'system', throwOnError = false }) {
  const s = stored();
  const recipients = Array.isArray(to) ? to.filter(Boolean).join(', ') : to;
  if (!recipients) return { delivered: false, skipped: true };
  if (isConfigured(s)) {
    try {
      let info;
      if (s.method === 'graph') info = await sendViaGraph(s, { to: recipients, subject, text, html, replyTo, attachments });
      else {
        const from = s.fromName ? `"${s.fromName.replace(/"/g, '')}" <${s.fromEmail}>` : s.fromEmail;
        info = await transport(s).sendMail({ from, to: recipients, subject, text, html, replyTo: replyTo || s.replyTo || undefined, attachments });
      }
      log(kind, recipients, subject, 'sent', [info.messageId, ...(info.notes?.length ? info.notes : attachments.map(a => 'attached ' + a.filename))].join(' · '));
      return { delivered: true, messageId: info.messageId };
    } catch (e) {
      log(kind, recipients, subject, 'failed', e.message);
      console.error('[mail] send failed:', e.message);
      syslog('error', 'mail', 'Email delivery failed: ' + e.message, { to: recipients, subject, kind });
      if (throwOnError) throw e;
      return { delivered: false, error: e.message };
    }
  }
  const dir = path.join(path.dirname(config.dbFile), 'outbox');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${recipients.replace(/[^a-z0-9@.-]/gi, '_').slice(0, 80)}.txt`);
  fs.writeFileSync(file, `To: ${recipients}\nSubject: ${subject}\n${attachments.length ? 'Attachments: ' + attachments.map(a => a.filename).join(', ') + '\n' : ''}\n${text}\n`, { mode: 0o600 });
  for (const a of attachments) {
    const dest = file.replace(/\.txt$/, '') + '-' + a.filename.replace(/[^\w.-]+/g, '_');
    if (a.content) fs.writeFileSync(dest, a.content, { mode: 0o600 }); else if (a.path) fs.copyFileSync(a.path, dest);
  }
  log(kind, recipients, subject, 'outbox', path.relative(process.cwd(), file) + (attachments.length ? ` (+${attachments.length} attachment)` : ''));
  console.log(`[mail] SMTP not configured — email to ${recipients} saved to ${path.relative(process.cwd(), file)}`);
  return { delivered: false, outbox: path.relative(process.cwd(), file) };
}

export async function verifySmtp() {
  const s = stored();
  if (s.method === 'graph') {
    if (!(s.tenantId && s.clientId && s.clientSecret)) throw Object.assign(new Error('Enter and save the tenant ID, client ID and client secret first.'), { status: 400 });
    return verifyGraph(s);
  }
  if (!s.host) throw Object.assign(new Error('No SMTP host configured.'), { status: 400 });
  await transport(s).verify();
  return 'Connected and authenticated with the SMTP server.';
}

export const mailLog = (limit = 200) => db.prepare('SELECT * FROM mail_log ORDER BY id DESC LIMIT ?').all(limit);
