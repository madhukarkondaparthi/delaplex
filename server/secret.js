// Encryption for secrets stored in the database (e.g. the SMTP password): AES-256-GCM.
// Key: APP_SECRET env var (any string, hashed to 32 bytes) or, if unset, a random key generated once
// into data/secret.key (owner-only). Keep that file with your backups — without it stored secrets can't be decrypted.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

let KEY;
function key() {
  if (KEY) return KEY;
  if (process.env.APP_SECRET) return (KEY = crypto.createHash('sha256').update(process.env.APP_SECRET).digest());
  const file = path.join(path.dirname(config.dbFile), 'secret.key');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return (KEY = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex'));
}

export function encrypt(plain) {
  if (plain == null || plain === '') return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function decrypt(blob) {
  if (!blob) return '';
  const [v, iv, tag, ct] = String(blob).split(':');
  if (v !== 'v1') throw new Error('Unknown secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

/** HMAC-SHA256 (hex) with the same secret key — used to sign expiring links. */
export function hmac(message) {
  return crypto.createHmac('sha256', key()).update(String(message)).digest('hex');
}
