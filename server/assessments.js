// Completed AI readiness self-assessments (one row per submission; the visitor is also stored as a lead).
import crypto from 'node:crypto';
import { db } from './db.js';

db.exec(`CREATE TABLE IF NOT EXISTS assessments (
  id         TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  name       TEXT, email TEXT, company TEXT, role TEXT, country TEXT, region TEXT,
  scores     TEXT NOT NULL,
  total      REAL NOT NULL,
  level      TEXT,
  lead_id    INTEGER
)`);
try { db.exec('ALTER TABLE assessments ADD COLUMN insight TEXT'); } catch { /* exists */ }

export function saveAssessment(r) {
  const id = crypto.randomBytes(12).toString('base64url');
  const created_at = new Date().toISOString();
  db.prepare('INSERT INTO assessments (id, created_at, name, email, company, role, country, region, scores, total, level, lead_id, insight) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, created_at, r.name, r.email, r.company, r.role || '', r.country || '', r.region || '', JSON.stringify(r.scores), r.total, r.level || '', r.leadId ?? null, r.insight || null);
  return { id, created_at, ...r };
}

export function getAssessment(id) {
  const row = db.prepare('SELECT * FROM assessments WHERE id = ?').get(String(id));
  return row ? { ...row, scores: JSON.parse(row.scores) } : null;
}
