// Event meeting requests — a separate module from website leads.
// Each event (CMS → Content → Events) can take meeting requests and lists the people who receive them.
import { db } from './db.js';

db.exec(`CREATE TABLE IF NOT EXISTS event_requests (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  event_id       TEXT NOT NULL,
  event_title    TEXT,
  first_name     TEXT, last_name TEXT, email TEXT NOT NULL, company TEXT, job_title TEXT, phone TEXT, country TEXT,
  preferred_day  TEXT, preferred_time TEXT, topic TEXT, message TEXT,
  region         TEXT,
  cta TEXT, page TEXT, page_title TEXT, referrer TEXT, landing TEXT, utm TEXT,
  status         TEXT NOT NULL DEFAULT 'new',
  notes          TEXT,
  notifications  TEXT
);
CREATE INDEX IF NOT EXISTS event_requests_event ON event_requests (event_id, created_at DESC);`);

export const EVENT_REQUEST_STATUSES = ['new', 'contacted', 'scheduled', 'met', 'declined', 'closed'];

export function addEventRequest(r) {
  const info = db.prepare(`INSERT INTO event_requests (event_id, event_title, first_name, last_name, email, company, job_title, phone, country,
      preferred_day, preferred_time, topic, message, region, cta, page, page_title, referrer, landing, utm)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(r.eventId, r.eventTitle, r.firstName, r.lastName, r.email, r.company, r.jobTitle, r.phone, r.country,
      r.preferredDay, r.preferredTime, r.topic, r.message, r.region, r.ctx.cta, r.ctx.page, r.ctx.pageTitle, r.ctx.referrer, r.ctx.landing, JSON.stringify(r.ctx.utm || {}));
  return Number(info.lastInsertRowid);
}

export function listEventRequests({ event, status, q } = {}) {
  let sql = 'SELECT * FROM event_requests WHERE 1=1'; const a = [];
  if (event) { sql += ' AND event_id = ?'; a.push(event); }
  if (status) { sql += ' AND status = ?'; a.push(status); }
  if (q) { sql += ' AND (first_name LIKE ? OR last_name LIKE ? OR email LIKE ? OR company LIKE ? OR topic LIKE ?)'; a.push(...Array(5).fill('%' + q + '%')); }
  return db.prepare(sql + ' ORDER BY id DESC LIMIT 2000').all(...a);
}
export const eventRequestCounts = () => db.prepare("SELECT event_id, COUNT(*) AS total, SUM(status = 'new') AS fresh FROM event_requests GROUP BY event_id").all();
