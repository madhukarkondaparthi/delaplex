import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from './db.js';
import { config } from './config.js';
import { audit, syslog } from './audit.js';
import { passwordProblem, newTotpSecret, verifyTotp, otpauthUri } from './security.js';
import { encrypt, decrypt, hmac } from './secret.js';

// Security columns (added after the first release; ALTER is a no-op once present).
for (const [table, col] of [['users', 'failed_logins INTEGER NOT NULL DEFAULT 0'], ['users', 'locked_until TEXT'], ['users', 'totp_secret TEXT'], ['users', 'totp_pending TEXT'],
  ['users', 'totp_last_step INTEGER NOT NULL DEFAULT 0'], ['users', 'password_changed_at TEXT'], ['sessions', 'last_seen TEXT'], ['sessions', 'created_at TEXT'], ['sessions', 'ip TEXT']]) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col}`); } catch { /* column exists */ }
}
// Session tokens are stored only as SHA-256 hashes; sessions from before this change are discarded (users sign in again).
db.exec("DELETE FROM sessions WHERE length(token) = 64 AND created_at IS NULL");
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');

export const ROLES = ['admin', 'content'];

// CMS accounts must use a @delaplex.com address (or a subdomain, e.g. @us.delaplex.com).
export function isAllowedEmail(email) {
  const m = String(email || '').trim().toLowerCase().match(/^[^\s@]+@([a-z0-9.-]+)$/);
  if (!m) return false;
  const d = config.cmsEmailDomain;
  return m[1] === d || m[1].endsWith('.' + d);
}

// One-time activation codes: 6 digits, hashed at rest, expire after OTP_MINUTES, max 5 attempts.
export function issueOtp(userId) {
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const expires = new Date(Date.now() + config.otpMinutes * 60e3).toISOString();
  db.prepare("UPDATE users SET otp_hash = ?, otp_expires = ?, otp_attempts = 0, otp_sent_at = datetime('now') WHERE id = ?").run(bcrypt.hashSync(code, 10), expires, userId);
  return code;
}

export function activate({ email, code, password }) {
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim());
  const fail = msg => { throw Object.assign(new Error(msg), { status: 400 }); };
  if (!user || user.status !== 'pending' || !user.otp_hash) fail('This account is not awaiting activation. Ask an Administrator to resend your code.');
  if (user.otp_attempts >= 5) fail('Too many incorrect codes. Ask an Administrator to send a new one.');
  if (new Date(user.otp_expires) < new Date()) fail('This code has expired. Request a new one.');
  if (!bcrypt.compareSync(String(code || '').trim(), user.otp_hash)) {
    db.prepare('UPDATE users SET otp_attempts = otp_attempts + 1 WHERE id = ?').run(user.id);
    fail('Incorrect code.');
  }
  const weak = passwordProblem(password, user.email);
  if (weak) fail(weak);
  db.prepare("UPDATE users SET pass_hash = ?, status = 'active', otp_hash = NULL, otp_expires = NULL, otp_attempts = 0 WHERE id = ?").run(bcrypt.hashSync(password, BCRYPT_COST), user.id);
  return user;
}
// "__Host-" cookies can only be set over HTTPS, for this exact host and path "/" — they can't be planted by a subdomain.
const COOKIE = config.cookieSecure ? '__Host-dp_session' : 'dp_session';
const BCRYPT_COST = 12; // passwords are stored only as salted bcrypt hashes

// status 'pending' = invited, must activate with an emailed OTP before signing in.
export function createUser({ email, name, role = 'content', password, status = 'active' }) {
  if (!ROLES.includes(role)) throw new Error('Invalid role');
  if (status === 'active' && (!password || password.length < 8)) throw new Error('Password must be at least 8 characters');
  const hash = bcrypt.hashSync(password || crypto.randomBytes(24).toString('hex'), BCRYPT_COST);
  return db.prepare('INSERT INTO users (email, name, role, pass_hash, status) VALUES (?, ?, ?, ?, ?)').run(email.trim().toLowerCase(), name.trim(), role, hash, status).lastInsertRowid;
}

export function setPassword(userId, password) {
  const u = db.prepare('SELECT email, pass_hash FROM users WHERE id = ?').get(userId);
  const weak = passwordProblem(password, u?.email);
  if (weak) throw new Error(weak);
  if (u && bcrypt.compareSync(String(password), u.pass_hash)) throw new Error('Choose a password different from your current one.');
  db.prepare("UPDATE users SET pass_hash = ?, password_changed_at = datetime('now'), failed_logins = 0, locked_until = NULL WHERE id = ?").run(bcrypt.hashSync(password, BCRYPT_COST), userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export const publicUser = u => u && ({ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status || 'active', is_master: !!u.is_master, last_login: u.last_login, otp_sent_at: u.otp_sent_at,
  mfa: !!u.totp_secret, mfaRequired: mfaRequiredFor(u), locked: !!(u.locked_until && new Date(u.locked_until) > new Date()) });
export const mfaRequiredFor = u => config.mfaRequired === 'all' || (config.mfaRequired === 'admins' && u?.role === 'admin');

// Sign-in protection: a throttle per IP + email (slows password guessing across accounts) and an account lockout
// after LOCKOUT_ATTEMPTS wrong passwords or codes (LOCKOUT_MINUTES). Unknown accounts take as long as real ones.
const attempts = new Map();
function throttled(key) {
  const now = Date.now(); const a = attempts.get(key) || { n: 0, t: now };
  if (now - a.t > 15 * 60e3) { a.n = 0; a.t = now; }
  return a.n >= 10;
}
function fail(key) { const a = attempts.get(key) || { n: 0, t: Date.now() }; a.n++; attempts.set(key, a); }
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_COST);
const isLocked = u => u?.locked_until && new Date(u.locked_until) > new Date();
function countFailure(req, user) {
  const n = (user.failed_logins || 0) + 1;
  if (n >= config.lockoutAttempts) {
    const until = new Date(Date.now() + config.lockoutMinutes * 60e3).toISOString();
    db.prepare('UPDATE users SET failed_logins = 0, locked_until = ? WHERE id = ?').run(until, user.id);
    audit(req, { category: 'security', action: 'account.locked', outcome: 'denied', status: 423, actor: user, target_type: 'user', target_id: user.email, summary: `Account locked for ${config.lockoutMinutes} minutes after ${n} failed attempts` });
    syslog('warn', 'auth', 'Account locked after repeated failures', { email: user.email, ip: req.ip });
  } else db.prepare('UPDATE users SET failed_logins = ? WHERE id = ?').run(n, user.id);
}

function startSession(req, res, user, how) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + config.sessionHours * 3600e3);
  const now = new Date().toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, last_seen, created_at, ip) VALUES (?, ?, ?, ?, ?, ?)').run(tokenHash(token), user.id, expires.toISOString(), now, now, String(req.ip || '').slice(0, 60));
  db.prepare("UPDATE users SET last_login = datetime('now'), failed_logins = 0, locked_until = NULL WHERE id = ?").run(user.id);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, expires, path: '/' });
  req.headers.cookie = `${COOKIE}=${token}`; // so the audit entry carries the new session's hash
  audit(req, { category: 'auth', action: 'auth.login', actor: user, status: 200, target_type: 'user', target_id: user.email, summary: 'Signed in' + (how ? ' with ' + how : '') + (user.is_master ? ' (master administrator)' : '') });
  res.json({ user: publicUser(user) });
}

// A short-lived signed ticket between the password step and the authenticator-code step (5 minutes, one user).
function mfaTicket(user, purpose) {
  const body = `${user.id}.${Date.now() + 5 * 60e3}.${purpose}.${crypto.randomBytes(8).toString('hex')}`;
  return body + '.' + hmac('mfa|' + body + '|' + user.pass_hash);
}
function readTicket(ticket) {
  const parts = String(ticket || '').split('.');
  if (parts.length !== 5) return null;
  const [id, exp, purpose] = parts, body = parts.slice(0, 4).join('.');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  if (!user || Number(exp) < Date.now()) return null;
  const good = Buffer.from(hmac('mfa|' + body + '|' + user.pass_hash)), got = Buffer.from(parts[4]);
  return good.length === got.length && crypto.timingSafeEqual(good, got) ? { user, purpose } : null;
}

export function login(req, res) {
  const { email = '', password = '' } = req.body || {};
  const key = req.ip + '|' + String(email).toLowerCase();
  const who = String(email).trim().toLowerCase().slice(0, 200);
  const denied = (status, reason, actor) => audit(req, { category: 'auth', action: 'auth.login', outcome: 'failure', status, actorEmail: who, actor, target_type: 'user', target_id: who, summary: 'Sign-in failed: ' + reason });
  if (throttled(key)) {
    denied(429, 'too many attempts from this address (15 minutes)');
    syslog('warn', 'auth', 'Login throttled', { email: who, ip: req.ip });
    return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(who);
  const ok = bcrypt.compareSync(String(password).slice(0, 200), user?.pass_hash || DUMMY_HASH); // same work for unknown accounts
  if (user && isLocked(user)) { fail(key); denied(423, 'account locked'); return res.status(423).json({ error: `This account is temporarily locked after repeated failed sign-ins. Try again in ${config.lockoutMinutes} minutes or ask an Administrator.` }); }
  if (!user || !ok) { fail(key); if (user) countFailure(req, user); denied(401, user ? 'wrong password' : 'unknown account'); return res.status(401).json({ error: 'Incorrect email or password.' }); }
  if (!isAllowedEmail(user.email)) { denied(403, 'email domain not allowed', user); return res.status(403).json({ error: `CMS access requires a @${config.cmsEmailDomain} email address.` }); }
  if (user.status !== 'active') { denied(403, 'account not activated', user); return res.status(403).json({ error: 'This account has not been activated yet. Enter the code sent to your email on the activation screen.', pending: true }); }
  attempts.delete(key);
  // Two-step verification: an authenticator code is required next (or set up now, where the role requires it).
  if (user.totp_secret) return res.json({ mfa: 'verify', ticket: mfaTicket(user, 'verify') });
  if (mfaRequiredFor(user)) {
    const secret = newTotpSecret();
    db.prepare('UPDATE users SET totp_pending = ? WHERE id = ?').run(encrypt(secret), user.id);
    return res.json({ mfa: 'setup', ticket: mfaTicket(user, 'setup'), secret, uri: otpauthUri(secret, user.email) });
  }
  startSession(req, res, user, '');
}

// Second step: the 6-digit code from the authenticator app (also completes a required first-time set-up).
export function loginMfa(req, res) {
  const t = readTicket(req.body?.ticket);
  if (!t) return res.status(400).json({ error: 'Your sign-in expired. Start again.' });
  const { user, purpose } = t;
  if (isLocked(user)) return res.status(423).json({ error: `This account is temporarily locked. Try again in ${config.lockoutMinutes} minutes.` });
  const secretBlob = purpose === 'setup' ? user.totp_pending : user.totp_secret;
  let secret = ''; try { secret = decrypt(secretBlob); } catch { /* none */ }
  const step = secret && verifyTotp(secret, req.body?.code, user.totp_last_step || 0);
  if (!step) {
    countFailure(req, user);
    audit(req, { category: 'auth', action: 'auth.mfa', outcome: 'failure', status: 401, actor: user, target_type: 'user', target_id: user.email, summary: 'Two-step verification failed: wrong code' });
    return res.status(401).json({ error: 'That code is not correct. Check the time on your phone and try the newest code.' });
  }
  if (purpose === 'setup') {
    db.prepare('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ? WHERE id = ?').run(step, user.id);
    audit(req, { category: 'security', action: 'account.mfa_enabled', actor: user, status: 200, target_type: 'user', target_id: user.email, summary: 'Two-step verification set up at sign-in' });
  } else db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, user.id);
  startSession(req, res, db.prepare('SELECT * FROM users WHERE id = ?').get(user.id), 'two-step verification');
}

/* Self-service two-step verification from the Account screen. */
export function mfaBegin(user) {
  const secret = newTotpSecret();
  db.prepare('UPDATE users SET totp_pending = ? WHERE id = ?').run(encrypt(secret), user.id);
  return { secret, uri: otpauthUri(secret, user.email) };
}
export function mfaConfirm(user, code) {
  let secret = ''; try { secret = decrypt(db.prepare('SELECT totp_pending FROM users WHERE id = ?').get(user.id)?.totp_pending); } catch { /* none */ }
  const step = secret && verifyTotp(secret, code);
  if (!step) throw Object.assign(new Error('That code is not correct. Try the newest code from the app.'), { status: 400 });
  db.prepare('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ? WHERE id = ?').run(step, user.id);
}
export function mfaDisable(userId) {
  db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_last_step = 0 WHERE id = ?').run(userId);
}

function readToken(req) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([a-f0-9]{64})'));
  return m && m[1];
}

// A session ends SESSION_IDLE_MINUTES after the last request, or SESSION_HOURS after sign-in, whichever comes first.
export function currentUser(req) {
  const token = readToken(req);
  if (!token) return null;
  const h = tokenHash(token), now = new Date();
  const row = db.prepare(`SELECT u.*, s.last_seen AS s_last_seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ? AND u.status = 'active'`).get(h, now.toISOString());
  if (!row) return null;
  if (row.s_last_seen && now - new Date(row.s_last_seen) > config.sessionIdleMinutes * 60e3) { db.prepare('DELETE FROM sessions WHERE token = ?').run(h); return null; }
  if (!row.s_last_seen || now - new Date(row.s_last_seen) > 60e3) db.prepare('UPDATE sessions SET last_seen = ? WHERE token = ?').run(now.toISOString(), h);
  delete row.s_last_seen;
  return row;
}

export function logout(req, res) {
  const token = readToken(req);
  const u = currentUser(req);
  if (u) audit(req, { category: 'auth', action: 'auth.logout', actor: u, status: 200, target_type: 'user', target_id: u.email, summary: 'Signed out' });
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash(token));
  res.clearCookie(COOKIE, { path: '/', httpOnly: true, sameSite: 'strict', secure: config.cookieSecure });
  res.json({ ok: true });
}
// Expired and idle sessions are removed every 10 minutes.
setInterval(() => {
  const now = new Date();
  db.prepare('DELETE FROM sessions WHERE expires_at < ? OR (last_seen IS NOT NULL AND last_seen < ?)').run(now.toISOString(), new Date(now - config.sessionIdleMinutes * 60e3).toISOString());
}, 600e3).unref();

export function requireUser(req, res, next) {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Please sign in.' });
  req.user = u; next();
}
export function requireAdmin(req, res, next) {
  requireUser(req, res, () => req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Administrators only.' }));
}

// Basic CSRF protection for cookie-authenticated writes: require a same-origin request.
export function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin || req.headers.referer;
  if (!origin) return next(); // non-browser clients (curl, tests)
  try {
    const o = new URL(origin);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (o.host === host) return next();
  } catch { /* fall through */ }
  audit(req, { category: 'security', action: 'security.csrf_blocked', outcome: 'denied', status: 403, actor: currentUser(req), summary: 'Cross-site request blocked (origin ' + String(origin).slice(0, 120) + ')' });
  res.status(403).json({ error: 'Cross-site request blocked.' });
}
