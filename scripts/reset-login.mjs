#!/usr/bin/env node
/* Server-side account recovery for the CMS, for when no one can sign in (password unknown, sign-in files deleted,
   authenticator lost, or no SMTP for activation codes). Needs shell access to the server, so it is as safe as the
   server itself. Every use is recorded in the audit log.

     node scripts/reset-login.mjs                         lists the CMS accounts
     node scripts/reset-login.mjs cms-master@delaplex.com sets a new password for that account
     node scripts/reset-login.mjs <email> --mfa           also removes its authenticator, so it is set up again at sign-in
     node scripts/reset-login.mjs <email> --create        creates the account as an Administrator if it does not exist
     node scripts/reset-login.mjs --defaults              new passwords for the three default accounts: master administrator,
                                                          site administrator and content manager (created if missing)

   On the live server run it as the site user:  cd /var/www/delaplex/current && sudo -u delaplex node scripts/reset-login.mjs …
   The new password is not printed: it is written to data/RESET-LOGIN.txt (readable only by the site user).
   Sign in with it, change it under Account, then delete the file. Sessions of that account are signed out. */
import { db } from '../server/db.js';
import { config } from '../server/config.js';
import { isAllowedEmail } from '../server/auth.js';
import { resetAccount, resetDefaultLogins, writeResetFile, roleLabel as label } from '../server/reset-logins.js';

const args = process.argv.slice(2);
const email = args.find(a => !a.startsWith('--'))?.trim().toLowerCase();
const defaults = args.includes('--defaults');

if (!email && !defaults) {
  const rows = db.prepare('SELECT email, name, role, status, is_master, totp_secret IS NOT NULL AS mfa, locked_until, last_login FROM users ORDER BY is_master DESC, role, email').all();
  console.log('CMS accounts:\n');
  for (const u of rows) console.log(`  ${u.email.padEnd(34)} ${label(u).padEnd(22)} ${u.status}${u.mfa ? ', authenticator set up' : ''}${u.locked_until && new Date(u.locked_until) > new Date() ? ', LOCKED' : ''}${u.last_login ? `, last sign-in ${u.last_login}` : ', never signed in'}`);
  if (!rows.length) console.log('  (none — start the site once to create them)');
  console.log('\nSet a new password:            node scripts/reset-login.mjs <email> [--mfa]');
  console.log('Reset all three default logins: node scripts/reset-login.mjs --defaults [--mfa]');
  process.exit(0);
}

const mfa = args.includes('--mfa');
let results;
if (defaults) results = resetDefaultLogins({ mfa });
else {
  if (!db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    if (!args.includes('--create')) { console.error(`No CMS account ${email}. Run without arguments to list accounts, or add --create.`); process.exit(1); }
    if (!isAllowedEmail(email)) { console.error(`CMS accounts must use an @${config.cmsEmailDomain || 'delaplex.com'} address.`); process.exit(1); }
  }
  results = [resetAccount(email, { create: args.includes('--create'), mfa })];
}
const file = writeResetFile(results);

for (const { user, created } of results) console.log(`New password set for ${user.email} (${label(user).toLowerCase()})${created ? ' — account created' : ''}.`);
if (args.includes('--mfa')) console.log('Authenticators removed: they are set up again at the next sign-in.');
console.log(`Read the sign-in details with:  cat ${file}   (on the server: sudo cat …)\nThen delete the file after signing in.`);
