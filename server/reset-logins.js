// New passwords for the three default CMS accounts (master administrator, site administrator, content manager).
// Used by scripts/reset-login.mjs --defaults and, on production servers, at every start of the site (so every deployment
// and restart issues fresh sign-in details) unless RESET_LOGINS_ON_START=off in shared/.env.
// Passwords are never printed or logged: they go to data/RESET-LOGIN.txt (readable only by the site user, i.e. root via sudo).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';
import { createUser, setPassword, mfaDisable } from './auth.js';
import { passwordProblem } from './security.js';
import { audit } from './audit.js';

export const RESET_FILE = () => path.join(path.dirname(config.dbFile), 'RESET-LOGIN.txt');
export const roleLabel = u => u.is_master ? 'Master administrator' : u.role === 'admin' ? 'Administrator' : 'Content manager';

const newPassword = e => { let p; do p = crypto.randomBytes(15).toString('base64url') + '#7Qa'; while (passwordProblem(p, e)); return p; };
const find = e => db.prepare('SELECT id, email, role, status, is_master FROM users WHERE email = ?').get(e);

/** Sets a new password for one account (creating it when `create`), activates and unlocks it. */
export function resetAccount(email, { role = 'admin', name = email, master = false, create = false, mfa = false, via = 'server console' } = {}) {
  let user = find(email), created = false;
  if (!user && !create) throw new Error(`No CMS account ${email}.`);
  const password = newPassword(email);
  if (!user) { createUser({ email, name, role, password }); user = find(email); created = true; }
  else setPassword(user.id, password);
  if (master) db.prepare("UPDATE users SET is_master = 1, role = 'admin' WHERE id = ?").run(user.id);
  db.prepare("UPDATE users SET status = 'active', failed_logins = 0, locked_until = NULL, otp_hash = NULL, otp_expires = NULL, otp_attempts = 0 WHERE id = ?").run(user.id);
  if (mfa) mfaDisable(user.id);
  user = find(email);
  audit(null, { category: 'security', action: 'account.password_reset_cli', target_type: 'user', target_id: user.email, actorEmail: via,
    summary: `Password reset (${via})${mfa ? ', authenticator removed' : ''}${created ? ' (account created)' : ''}` });
  return { user, password, created };
}

/** The three default accounts (same addresses as server/seed.js). */
export function resetDefaultLogins({ mfa = false, via = 'server console' } = {}) {
  const masterRow = db.prepare('SELECT email FROM users WHERE is_master = 1').get();
  return [
    resetAccount(masterRow?.email || (process.env.MASTER_EMAIL || 'cms-master@delaplex.com').toLowerCase(), { name: 'Master Administrator', master: true, create: true, mfa, via }),
    resetAccount((process.env.ADMIN_EMAIL || 'cms-admin@delaplex.com').toLowerCase(), { name: 'Site administrator', create: true, mfa, via }),
    resetAccount((process.env.CONTENT_EMAIL || 'cms-content@delaplex.com').toLowerCase(), { name: 'Content Manager', role: 'content', create: true, mfa, via })
  ];
}

export function writeResetFile(results, note = '') {
  const file = RESET_FILE();
  fs.writeFileSync(file, `Delaplex CMS — sign-in details (confidential)\nIssued: ${new Date().toISOString()}${note ? ' — ' + note : ''}\n\nLogin: /admin/\n\n` +
    results.map(({ user, password }) => `${roleLabel(user)}\nUsername: ${user.email}\nPassword: ${password}\n`).join('\n') +
    `\nAdministrators set up an authenticator app at their first sign-in. Save the passwords in a password manager, then delete this file.\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

/** Production default: on. Set RESET_LOGINS_ON_START=off to keep passwords across restarts. Off in development unless set to on. */
export const resetOnStart = () => {
  const v = String(process.env.RESET_LOGINS_ON_START || '').toLowerCase();
  if (['on', 'true', '1', 'yes'].includes(v)) return true;
  if (['off', 'false', '0', 'no'].includes(v)) return false;
  return config.production;
};
