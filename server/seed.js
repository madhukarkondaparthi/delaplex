// Loads server/seed/content.json + seed images into the CMS database and creates the first admin.
//   node server/seed.js          – seeds only if the database has no content yet
//   node server/seed.js --reset  – replaces ALL content (users, leads and uploads are kept)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, entries, tx } from './db.js';
import { config, ROOT } from './config.js';
import { collections } from '../shared/schema.js';
import { createUser } from './auth.js';

const SEED_DIR = path.join(ROOT, 'server', 'seed');

export function seedContent({ reset = false } = {}) {
  const hasContent = db.prepare('SELECT COUNT(*) AS n FROM entries').get().n > 0;
  if (hasContent && !reset) return { seeded: false };
  const seed = JSON.parse(fs.readFileSync(path.join(SEED_DIR, 'content.json'), 'utf8'));

  fs.mkdirSync(config.uploadsDir, { recursive: true });
  const mediaDir = path.join(SEED_DIR, 'media');
  const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
  for (const f of fs.readdirSync(mediaDir)) {
    if (f.startsWith('logo')) continue; // logos ship with the front end
    const dest = path.join(config.uploadsDir, f);
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(mediaDir, f), dest);
    db.prepare('INSERT OR IGNORE INTO media (filename, original, mime, size) VALUES (?, ?, ?, ?)')
      .run(f, f, mime[path.extname(f)] || 'application/octet-stream', fs.statSync(dest).size);
  }

  tx(() => {
    if (reset) db.exec('DELETE FROM entries; DELETE FROM revisions;');
    for (const [name, items] of Object.entries(seed.collections)) {
      const idField = collections[name].idField;
      items.forEach((item, i) => { const { _status, ...data } = item; entries.upsert(name, data[idField], data, { sort: i, user: 'seed', status: _status || 'published' }); });
    }
    for (const [name, data] of Object.entries(seed.singletons)) entries.upsert('_singleton', name, data, { user: 'seed' });
  });
  return { seeded: true };
}

export function ensureAdmin() {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return null;
  const email = process.env.ADMIN_EMAIL || 'cms-admin@delaplex.com';
  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  createUser({ email, name: 'Site administrator', role: 'admin', password });
  if (!process.env.ADMIN_PASSWORD) {
    // Written to a local, git-ignored file instead of being echoed anywhere else.
    const file = path.join(path.dirname(config.dbFile), 'INITIAL-ADMIN.txt');
    fs.writeFileSync(file, `CMS admin login (change the password after first sign-in)\nURL: /admin\nEmail: ${email}\nPassword: ${password}\n`, { mode: 0o600 });
    return file;
  }
  return 'env';
}

// Master Administrator: protected owner account. The password is generated (or taken from MASTER_PASSWORD),
// stored only as a bcrypt hash, and the plain text is written once to data/MASTER-LOGIN.txt (owner-read-only, git-ignored).
export function ensureMaster() {
  if (db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_master = 1').get().n > 0) return null;
  const email = (process.env.MASTER_EMAIL || 'cms-master@delaplex.com').toLowerCase();
  const password = process.env.MASTER_PASSWORD || crypto.randomBytes(18).toString('base64url');
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  const id = existing ? existing.id : createUser({ email, name: 'Master Administrator', role: 'admin', password });
  db.prepare("UPDATE users SET is_master = 1, role = 'admin', status = 'active' WHERE id = ?").run(id);
  if (existing && !process.env.MASTER_PASSWORD) return 'existing';
  if (!process.env.MASTER_PASSWORD) {
    const file = path.join(path.dirname(config.dbFile), 'MASTER-LOGIN.txt');
    fs.writeFileSync(file, `Delaplex CMS — MASTER ADMINISTRATOR (confidential)\n\nLogin:    /admin/\nUsername: ${email}\nPassword: ${password}\n\nThe database stores only a bcrypt hash of this password; it cannot be recovered from the database.\nSave it in your password manager, then delete this file. Change it any time under Account.\n`, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    return file;
  }
  return 'env';
}

// One demo Content Manager so both personas can be tried. Created once; login appended to data/INITIAL-ADMIN.txt.
export function ensureContentManager() {
  if (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'content'").get().n > 0) return null;
  const email = process.env.CONTENT_EMAIL || 'cms-content@delaplex.com';
  const password = process.env.CONTENT_PASSWORD || crypto.randomBytes(9).toString('base64url');
  createUser({ email, name: 'Content Manager', role: 'content', password });
  if (!process.env.CONTENT_PASSWORD) {
    const file = path.join(path.dirname(config.dbFile), 'INITIAL-ADMIN.txt');
    fs.appendFileSync(file, `\nContent Manager login (content updates only)\nEmail: ${email}\nPassword: ${password}\n`, { mode: 0o600 });
    return file;
  }
  return 'env';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = seedContent({ reset: process.argv.includes('--reset') });
  console.log(r.seeded ? 'Content seeded.' : 'Database already has content (use --reset to replace it).');
  const admin = ensureAdmin();
  if (admin && admin !== 'env') console.log('First admin created — credentials saved to', path.relative(ROOT, admin));
  const m = ensureMaster();
  if (m && m !== 'env' && m !== 'existing') console.log('Master administrator created — credentials saved to', path.relative(ROOT, m));
  const cm = ensureContentManager();
  if (cm && cm !== 'env') console.log('Content Manager created — credentials saved to', path.relative(ROOT, cm));
}
