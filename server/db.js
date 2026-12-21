// SQLite storage (Node's built-in node:sqlite — no native build step).
// Content lives in a small JSON document store: one row per item, grouped by collection.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
export const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS entries (
  collection TEXT NOT NULL,
  id         TEXT NOT NULL,
  data       TEXT NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'published',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT,
  PRIMARY KEY (collection, id)
);
CREATE TABLE IF NOT EXISTS revisions (
  rid        INTEGER PRIMARY KEY AUTOINCREMENT,
  collection TEXT NOT NULL,
  id         TEXT NOT NULL,
  data       TEXT NOT NULL,
  status     TEXT,
  saved_at   TEXT NOT NULL DEFAULT (datetime('now')),
  saved_by   TEXT
);
CREATE INDEX IF NOT EXISTS revisions_item ON revisions (collection, id, rid DESC);
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'content',
  pass_hash  TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS media (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  filename   TEXT NOT NULL UNIQUE,
  original   TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  alt        TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS leads (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  first_name TEXT, last_name TEXT, email TEXT NOT NULL, company TEXT, country TEXT,
  topic      TEXT, message TEXT, source TEXT, region TEXT,
  status     TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS subscribers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  region     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Private configuration (never part of the public site payload) and the outgoing email log.
db.exec(`
CREATE TABLE IF NOT EXISTS config (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS mail_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  recipient  TEXT NOT NULL,
  subject    TEXT NOT NULL,
  status     TEXT NOT NULL,
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
export const configStore = {
  get(key) { const r = db.prepare('SELECT value FROM config WHERE key = ?').get(key); return r ? JSON.parse(r.value) : null; },
  set(key, value, user) {
    db.prepare(`INSERT INTO config (key, value, updated_by) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now'), updated_by = excluded.updated_by`).run(key, JSON.stringify(value), user ?? null);
  }
};

// Account activation columns (added after the first release; ALTER is a no-op once present).
for (const col of ["status TEXT NOT NULL DEFAULT 'active'", 'otp_hash TEXT', 'otp_expires TEXT', 'otp_attempts INTEGER NOT NULL DEFAULT 0', 'otp_sent_at TEXT', 'is_master INTEGER NOT NULL DEFAULT 0']) {
  try { db.exec('ALTER TABLE users ADD COLUMN ' + col); } catch { /* column exists */ }
}
// Where each lead came from (CTA, page, referrer, campaign) and which notifications were sent.
for (const col of ['cta TEXT', 'page TEXT', 'page_title TEXT', 'referrer TEXT', 'landing TEXT', 'utm TEXT', 'notifications TEXT',
  // Service landing-page enquiries: who they are and what they want.
  'job_title TEXT', 'phone TEXT', 'service TEXT', 'service_name TEXT', 'pillar TEXT', 'interests TEXT', 'timeline TEXT']) {
  try { db.exec('ALTER TABLE leads ADD COLUMN ' + col); } catch { /* column exists */ }
}
// Earlier builds called the content role 'editor'.
db.exec("UPDATE users SET role = 'content' WHERE role = 'editor'");

const parse = row => row && ({ ...row, data: JSON.parse(row.data) });

export const entries = {
  list(collection, { includeDrafts = true } = {}) {
    const sql = `SELECT * FROM entries WHERE collection = ? ${includeDrafts ? '' : "AND status = 'published'"} ORDER BY sort, created_at`;
    return db.prepare(sql).all(collection).map(parse);
  },
  get(collection, id) {
    return parse(db.prepare('SELECT * FROM entries WHERE collection = ? AND id = ?').get(collection, id));
  },
  upsert(collection, id, data, { status = 'published', sort, user } = {}) {
    const existing = this.get(collection, id);
    if (existing) {
      db.prepare(`UPDATE entries SET data = ?, status = ?, sort = COALESCE(?, sort), updated_at = datetime('now'), updated_by = ?
                  WHERE collection = ? AND id = ?`).run(JSON.stringify(data), status, sort ?? null, user ?? null, collection, id);
    } else {
      const next = sort ?? (db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM entries WHERE collection = ?').get(collection).n);
      db.prepare('INSERT INTO entries (collection, id, data, sort, status, updated_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(collection, id, JSON.stringify(data), next, status, user ?? null);
    }
    db.prepare('INSERT INTO revisions (collection, id, data, status, saved_by) VALUES (?, ?, ?, ?, ?)')
      .run(collection, id, JSON.stringify(data), status, user ?? null);
    // keep the last 25 revisions per item
    db.prepare(`DELETE FROM revisions WHERE collection = ? AND id = ? AND rid NOT IN
                (SELECT rid FROM revisions WHERE collection = ? AND id = ? ORDER BY rid DESC LIMIT 25)`).run(collection, id, collection, id);
    return this.get(collection, id);
  },
  rename(collection, oldId, newId) {
    db.prepare('UPDATE entries SET id = ? WHERE collection = ? AND id = ?').run(newId, collection, oldId);
    db.prepare('UPDATE revisions SET id = ? WHERE collection = ? AND id = ?').run(newId, collection, oldId);
  },
  remove(collection, id) {
    return db.prepare('DELETE FROM entries WHERE collection = ? AND id = ?').run(collection, id).changes > 0;
  },
  reorder(collection, ids) {
    const stmt = db.prepare('UPDATE entries SET sort = ? WHERE collection = ? AND id = ?');
    db.exec('BEGIN');
    try { ids.forEach((id, i) => stmt.run(i, collection, id)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
  revisions(collection, id) {
    return db.prepare('SELECT rid, status, saved_at, saved_by FROM revisions WHERE collection = ? AND id = ? ORDER BY rid DESC').all(collection, id);
  },
  revision(rid) {
    return parse(db.prepare('SELECT * FROM revisions WHERE rid = ?').get(rid));
  },
  count(collection) {
    return db.prepare('SELECT COUNT(*) AS n FROM entries WHERE collection = ?').get(collection).n;
  }
};

export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
