import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { config, ROOT } from './config.js';
import { db, entries, configStore } from './db.js';
import { collections, singletons, isCollection, isSingleton, clean, canEdit } from '../shared/schema.js';
import { buildSite, insightDetail, legalPage } from './site.js';
import { insightDownload, signedDownloadPath, verifyDownload, PDF_TYPES, assessmentReportPdf, signedAssessmentPath, verifyAssessment } from './pdf.js';
import { saveAssessment, getAssessment } from './assessments.js';
import { addEventRequest, listEventRequests, eventRequestCounts, EVENT_REQUEST_STATUSES } from './events.js';
import { clampScore, totalScore, levelFor } from '../shared/assessment.js';
import { TIMELINES } from '../shared/forms.js';
import { translationSettings, translateItem, coverageReport, markReviewed, TARGET_LANGS } from './translate.js';
import { encrypt } from './secret.js';
import { recordEvent, landingPage, landingTeam, marketingSummary, landingDetail, landingLeads, isLive, sitemapPages, LP_PREFIX } from './marketing.js';
import { extract, BASE_LANG } from '../shared/i18n.js';
import { login, loginMfa, logout, currentUser, requireUser, requireAdmin, sameOrigin, createUser, setPassword, publicUser, ROLES, isAllowedEmail, issueOtp, activate, mfaBegin, mfaConfirm, mfaDisable, mfaRequiredFor } from './auth.js';
import { setTrackingCsp, securityHeaders, methodGuard, hostGuard, rateLimit, looksAutomated, uploadProblem, csvCell, securityTxt, PASSWORD_RULES } from './security.js';
import { audit, syslog, queryAudit, querySystem, verifyChain } from './audit.js';
import { mailConfigured, getMailSettings, saveMailSettings, verifySmtp, mailLog } from './mailer.js';
import { notifyLead, notifySubscriber, notifyEventRequest, activationEmail, passwordChangedEmail, testEmail, siteBase } from './notifications.js';
import { seedContent, ensureAdmin, ensureContentManager, ensureMaster } from './seed.js';
import { trackingSettings, validateTracking, saveTracking, publicTracking, trackingCspHosts, verificationMeta, vendorCatalogue } from './tracking.js';
import { chatSettings, validateChatSettings, saveChatSettings, publicChat, startChat, getSession, answer, handover, contactFor, chatForLead, chatStats, purgeChats, chatTexts, capReached, turnsLeft, shownIn, builtInContacts, LIMITS as CHAT_LIMITS, MODELS as CHAT_MODELS } from './chat.js';
import { markStale as chatIndexStale, search as chatSearch } from './chat-index.js';
import { resetOnStart, resetDefaultLogins, writeResetFile } from './reset-logins.js';
import { imageSources } from './image-credits.js';
import { resolvePath, headTags, sitemapIndex, regionSitemap, defaultLocale } from './seo.js';
import { solutionsOn, hostOf, matchSolution, withSolutionsMenu, solutionBody, solutionHead } from './solutions.js';

// First run: load the reference content and create the first admin.
if (seedContent().seeded) console.log('Seeded CMS with reference content.');
const adminFile = ensureAdmin();
if (adminFile && adminFile !== 'env') console.log('First admin created — credentials in', path.relative(ROOT, adminFile));
const masterFile = ensureMaster();
if (masterFile && !['env', 'existing'].includes(masterFile)) console.log('Master administrator created — credentials in', path.relative(ROOT, masterFile));
const cmFile = ensureContentManager();
if (cmFile && cmFile !== 'env') console.log('Content Manager created — credentials in', path.relative(ROOT, cmFile));
// Fresh sign-in details for the default CMS accounts at every start (every deployment and restart) on production,
// unless RESET_LOGINS_ON_START=off. Authenticators are kept unless RESET_LOGINS_MFA=on. Passwords go only to the file.
if (resetOnStart()) {
  try {
    const mfa = /^(on|true|1|yes)$/i.test(process.env.RESET_LOGINS_MFA || '');
    const file = writeResetFile(resetDefaultLogins({ mfa, via: 'site start' }), 'issued at site start');
    // The first-start files now hold superseded passwords: remove them so only the current details remain.
    for (const f of ['MASTER-LOGIN.txt', 'INITIAL-ADMIN.txt']) fs.rmSync(path.join(path.dirname(file), f), { force: true });
    console.log('Default CMS logins reset at start — sign-in details in', path.relative(ROOT, file));
  } catch (e) { console.error('[reset-logins] failed:', e.message); }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use((req, res, next) => { req.requestId = crypto.randomUUID(); res.setHeader('X-Request-Id', req.requestId); next(); });
// Security controls on every request: allowed methods and hosts, then the security headers (see server/security.js).
setTrackingCsp(trackingCspHosts()); // tracking tools switched on in the CMS
app.use(methodGuard, hostGuard, securityHeaders);
app.use(express.json({ limit: '2mb' }));
app.use('/api', sameOrigin);
// Public forms: at most 30 submissions a minute from one address across all of them (each form has its own limit too).
// Landing-page analytics beacons have their own, higher limit.
app.post(/^\/api\/lp\//, rateLimit('lp-events', { max: 240, windowMs: 60e3 }));
app.post(/^\/api\/(?!admin\/|auth\/|lp\/)/, rateLimit('public-forms', { max: 30, windowMs: 60e3, message: 'Too many submissions. Please try again shortly.' }));
// Where to report a security issue (RFC 9116).
app.get(['/.well-known/security.txt', '/security.txt'], (req, res) => res.type('text/plain').send(securityTxt(req)));

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
// Where a form submission came from: the CTA clicked, the page, the referring site, the first page of the visit and
// campaign (UTM) codes. Sent by every form on the site; stored with the lead / event request and shown in the CMS.
function formContext(b = {}) {
  const c = b.context && typeof b.context === 'object' ? b.context : {};
  const utm = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) if (c.utm?.[k]) utm[k] = str(c.utm[k], 120);
  return { cta: str(c.cta, 160), page: str(c.page || b.source, 300), pageTitle: str(c.pageTitle, 200), referrer: str(c.referrer, 300), landing: str(c.landing, 300), utm };
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LEAD_KINDS = ['contact', 'download', 'ai-readiness', 'careers', 'service'];

/* ---------------- Public API ---------------- */
// Health check for the deploy script, uptime monitors and load balancers (no sensitive details).
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
app.get('/api/health', (req, res) => {
  let dbOk = true; try { db.prepare('SELECT 1').get(); } catch { dbOk = false; }
  res.setHeader('Cache-Control', 'no-store');
  res.status(dbOk ? 200 : 503).json({ ok: dbOk, version: PKG.version, uptime: Math.round(process.uptime()) });
});

// Title, description and canonical of one page, for the site to update the head after in-site navigation.
app.get('/api/seo', (req, res) => {
  const p = String(req.query.path || '/').split('?')[0].slice(0, 300);
  const sol = solutionsOn(req) && matchSolution(p);
  if (sol) { res.setHeader('Cache-Control', 'no-cache'); return res.json({ title: sol.title, description: sol.description, canonical: `https://${hostOf(req)}${sol.path}` }); }
  const r = resolvePath(p);
  res.setHeader('Cache-Control', 'public, max-age=60');
  if (r.status !== 200) return res.status(r.status === 301 ? 200 : 404).json(r.status === 301 ? { redirect: r.location } : { error: 'Not found' });
  const base = origin(req);
  res.json({ title: r.title, description: r.description, canonical: base + (r.locale ? r.path : '/' + defaultLocale() + '/') });
});
// Solutions pages (preview host only): the page body, placed between the header and footer by /assets/solutions-*.js.
app.get('/api/solutions/:slug', (req, res) => {
  const slug = req.params.slug === 'index' ? '' : String(req.params.slug);
  const page = solutionsOn(req) && matchSolution('/' + defaultLocale() + '/solutions' + (slug ? '/' + slug : ''));
  if (!page) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', 'no-cache');
  res.json({ slug, title: page.title, html: solutionBody(slug) });
});
app.get('/api/site', (req, res) => {
  const preview = req.query.preview === '1' && !!currentUser(req);
  res.setHeader('Cache-Control', preview ? 'no-store' : 'public, max-age=30');
  const lang = /^[a-z]{2}$/.test(req.query.lang || '') ? req.query.lang : BASE_LANG;
  const site = buildSite({ preview, lang });
  if (solutionsOn(req)) site.navigation = withSolutionsMenu(site.navigation);
  res.json({ ...site, tracking: preview ? { vendors: {}, cookies: [] } : publicTracking(), chat: preview ? { enabled: false } : publicChat() });
});

// Event meeting request (separate from leads): stored in event_requests, sent to the event's own recipients.
app.post('/api/events/:id/requests', (req, res) => {
  const b = req.body || {};
  if (looksAutomated(b)) return res.json({ ok: true }); // honeypot / bot
  const now = Date.now(); const hits = (leadHits.get(req.ip) || []).filter(t => now - t < 60e3);
  if (hits.length >= 10) { syslog('warn', 'events', 'Event requests rate-limited', { ip: req.ip }); return res.status(429).json({ error: 'Too many submissions. Please try again shortly.' }); }
  leadHits.set(req.ip, [...hits, now]);
  const e = entries.get('events', String(req.params.id).slice(0, 120));
  if (!e || e.status !== 'published' || !e.data.meetings) return res.status(404).json({ error: 'This event is not taking meeting requests.' });
  const last = e.data.endDate || e.data.startDate;
  if (last && last < new Date().toISOString().slice(0, 10)) return res.status(410).json({ error: 'This event has ended. Please contact us instead.' });
  const email = str(b.email, 200);
  if (!str(b.firstName, 100)) return res.status(400).json({ error: 'Please enter your name.' });
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!str(b.company, 200)) return res.status(400).json({ error: 'Please enter your company.' });
  if (!b.consent) return res.status(400).json({ error: 'Consent is required.' });
  const r = { eventId: e.id, eventTitle: e.data.title, firstName: str(b.firstName, 100), lastName: str(b.lastName, 100), email, company: str(b.company, 200), jobTitle: str(b.jobTitle, 150),
    phone: str(b.phone, 40), country: str(b.country, 100), preferredDay: str(b.preferredDay, 80), preferredTime: str(b.preferredTime, 80), topic: str(b.topic, 200), message: str(b.message, 3000), region: str(b.region, 20), ctx: formContext(b) };
  r.id = addEventRequest(r);
  res.json({ ok: true });
  notifyEventRequest(req, r, e.data).catch(err => console.error('[notify]', err.message));
});

// AI readiness self-assessment: score on the server, store the visitor as a lead, return a signed report link.
app.post('/api/assessment', (req, res) => {
  const b = req.body || {};
  if (looksAutomated(b)) return res.json({ ok: true }); // honeypot / bot
  const now = Date.now(); const hits = (leadHits.get(req.ip) || []).filter(t => now - t < 60e3);
  if (hits.length >= 10) { syslog('warn', 'assessment', 'Assessment submissions rate-limited', { ip: req.ip }); return res.status(429).json({ error: 'Too many submissions. Please try again shortly.' }); }
  leadHits.set(req.ip, [...hits, now]);
  const name = str(b.name, 120), email = str(b.email, 200), company = str(b.company, 200);
  if (!name) return res.status(400).json({ error: 'Please enter your name.' });
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!company) return res.status(400).json({ error: 'Please enter your organization.' });
  if (!b.consent) return res.status(400).json({ error: 'Consent is required.' });
  const ai = entries.get('_singleton', 'ai')?.data || {};
  const dims = ai.dimensions || [];
  const scores = Object.fromEntries(dims.map(d => [d.key, clampScore(b.scores?.[d.key])]));
  const total = totalScore(dims, scores);
  if (total == null) return res.status(400).json({ error: 'Please rate every dimension.' });
  const lvl = levelFor(ai.levels, total);
  const [firstName, ...rest] = name.split(/\s+/);
  const lead = { kind: 'ai-readiness', firstName, lastName: rest.join(' '), email, company, country: str(b.country, 100), topic: 'ai-readiness', source: str(b.source, 300) || '/ai-readiness', region: str(b.region, 20), role: str(b.role, 120) };
  // The white paper that runs with the assessment: the page it was taken on, else the assessment's related white paper.
  const pick = id => { const x = id && entries.get('insights', String(id).slice(0, 120)); return x?.status === 'published' && PDF_TYPES.includes(x.data.type) ? x.data : null; };
  const paper = pick(b.insight) || pick(ai.whitepaper);
  const rec = saveAssessment({ name, email, company, role: lead.role, country: lead.country, region: lead.region, scores, total, level: lvl.name, insight: paper?.id });
  const report = signedAssessmentPath(rec.id);
  const download = paper ? (/^https?:\/\//.test(paper.pdf || '') ? paper.pdf : signedDownloadPath(paper.id)) : null;
  lead.message = [`AI readiness score ${total.toFixed(1)}/5 — Level ${lvl.index + 1}: ${lvl.name}`, lead.role && `Role: ${lead.role}`,
    ...dims.map(d => `- ${d.label}: ${scores[d.key].toFixed(1)}`), paper && `Sent with: ${paper.title}`, `Full report: ${siteBase(req)}${report}`].filter(Boolean).join('\n');
  const ctx = formContext(b);
  const info = db.prepare(`INSERT INTO leads (kind, first_name, last_name, email, company, country, topic, message, source, region, cta, page, page_title, referrer, landing, utm) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(lead.kind, lead.firstName, lead.lastName, email, company, lead.country, lead.topic, lead.message, lead.source, lead.region, ctx.cta, ctx.page, ctx.pageTitle, ctx.referrer, ctx.landing, JSON.stringify(ctx.utm));
  db.prepare('UPDATE assessments SET lead_id = ? WHERE id = ?').run(Number(info.lastInsertRowid), rec.id);
  res.json({ ok: true, id: rec.id, total, level: lvl.name, levelIndex: lvl.index, report, download, insight: paper?.id || null });
  notifyLead(req, { ...lead, id: Number(info.lastInsertRowid), context: ctx, assessmentId: rec.id }).catch(e => console.error('[notify]', e.message));
});

app.get('/api/assessment/:id/report.pdf', async (req, res, next) => {
  try {
    const id = String(req.params.id).slice(0, 40);
    if (!verifyAssessment(id, req.query.e, req.query.s)) return res.status(403).send('This report link is invalid or has expired. Please take the assessment again on our website.');
    const rec = getAssessment(id);
    if (!rec) return res.status(404).send('Not found');
    const { buffer, filename } = await assessmentReportPdf(rec, { base: siteBase(req) });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${filename.replace(/[^\x20-\x7e]|"/g, '')}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(buffer);
  } catch (e) { next(e); }
});

// Gated PDF download: signed, expiring link from the download form or the confirmation email.
app.get('/api/downloads/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id).slice(0, 120);
    if (!verifyDownload(id, req.query.e, req.query.s)) return res.status(403).send('This download link is invalid or has expired. Please request the document again on our website.');
    const dl = await insightDownload(id, { base: siteBase(req) });
    if (!dl) return res.status(404).send('Not found');
    if (dl.url) return res.redirect(dl.url);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${dl.filename.replace(/[^\x20-\x7e]|"/g, '')}"; filename*=UTF-8''${encodeURIComponent(dl.filename)}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return dl.file ? res.sendFile(dl.file) : res.end(dl.buffer);
  } catch (e) { next(e); }
});

app.get('/api/legal/:id', (req, res) => {
  const lang = /^[a-z]{2}$/.test(req.query.lang || '') ? req.query.lang : BASE_LANG;
  const page = legalPage(String(req.params.id).slice(0, 80), { preview: req.query.preview === '1' && !!currentUser(req), lang, region: String(req.query.region || '').slice(0, 12) });
  if (!page) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(page);
});

app.get('/api/insights/:id', (req, res) => {
  const preview = req.query.preview === '1' && !!currentUser(req);
  const lang = /^[a-z]{2}$/.test(req.query.lang || '') ? req.query.lang : BASE_LANG;
  const item = insightDetail(String(req.params.id).slice(0, 120), { preview, lang });
  if (!item) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', preview ? 'no-store' : 'public, max-age=60');
  res.json(item);
});

// Lead capture: contact form, gated downloads, AI readiness, careers.
const leadHits = new Map();
app.post('/api/leads', (req, res) => {
  const b = req.body || {};
  if (looksAutomated(b)) { syslog('info', 'leads', 'Form submission ignored as automated', { ip: req.ip, reason: looksAutomated(b) }); return res.json({ ok: true }); }
  const now = Date.now(); const hits = (leadHits.get(req.ip) || []).filter(t => now - t < 60e3);
  if (hits.length >= 10) { syslog('warn', 'leads', 'Form submissions rate-limited', { ip: req.ip }); return res.status(429).json({ error: 'Too many submissions. Please try again shortly.' }); }
  leadHits.set(req.ip, [...hits, now]);
  const email = str(b.email, 200);
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!b.consent) return res.status(400).json({ error: 'Consent is required.' });
  // Campaign landing pages: the page decides the lead type, service, white paper and campaign (looked up here, not trusted from the form).
  let lp = null;
  if (b.landingPage) {
    const e = entries.get('landingPages', str(b.landingPage, 120));
    if (!isLive(e)) return res.status(400).json({ error: 'This page is no longer available.' });
    const view = landingPage(e.id);
    lp = { id: e.id, campaign: e.data.campaign || '', team: landingTeam(e.data).filter(x => EMAIL.test(x)), offer: view.offer, insight: view.insight?.id || '', service: view.service };
    b.kind = lp.offer === 'download' ? 'download' : view.service ? 'service' : 'contact';
    if (view.service) b.service = view.service.id;
    if (lp.insight) b.insight = lp.insight;
  }
  const kind = LEAD_KINDS.includes(b.kind) ? b.kind : 'contact';
  const ctx = formContext(b);
  // Service landing pages: the service is looked up on the server (name, pillar, practice team), never trusted from the form.
  let svc = null;
  if (kind === 'service') {
    const cap = entries.get('capabilities', str(b.service, 120));
    if (cap?.status !== 'published') return res.status(400).json({ error: 'Unknown service.' });
    const interests = (Array.isArray(b.interests) ? b.interests : []).map(x => str(x, 160)).filter(x => (cap.data.offerings || []).some(o => o.title === x)).slice(0, 12);
    svc = { id: cap.data.id, name: cap.data.name, pillar: cap.data.pillar, interests, timeline: TIMELINES.includes(b.timeline) ? b.timeline : '', team: (cap.data.notifyEmails || []).filter(e => EMAIL.test(e)) };
  }
  // Landing-page leads always carry the page's service (also for white-paper downloads) and go to the page's team.
  if (lp?.service && !svc) svc = { id: lp.service.id, name: lp.service.name, pillar: lp.service.pillar, interests: [], timeline: '', team: [] };
  if (lp?.team.length) svc = { ...(svc || { id: '', name: '', pillar: '', interests: [], timeline: '' }), team: lp.team };
  const L = {
    kind, firstName: str(b.firstName, 100), lastName: str(b.lastName, 100), email, company: str(b.company, 200), country: str(b.country, 100),
    topic: svc ? svc.id : str(b.topic, 200), message: str(b.message, 5000), source: str(b.source, 300), region: str(b.region, 20),
    jobTitle: str(b.jobTitle, 120), phone: str(b.phone, 40).replace(/[^\d+()\-.\s]/g, '')
  };
  const leadRow = db.prepare(`INSERT INTO leads (kind, first_name, last_name, email, company, country, topic, message, source, region, cta, page, page_title, referrer, landing, utm,
              job_title, phone, service, service_name, pillar, interests, timeline, landing_page, campaign) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(kind, L.firstName, L.lastName, email, L.company, L.country, L.topic, L.message, L.source, L.region, ctx.cta, ctx.page, ctx.pageTitle, ctx.referrer, ctx.landing, JSON.stringify(ctx.utm),
      L.jobTitle, L.phone, svc?.id || null, svc?.name || null, svc?.pillar || null, svc ? JSON.stringify(svc.interests) : null, svc?.timeline || null, lp?.id || null, lp?.campaign || null);
  if (lp) {
    const ev = { lp: lp.id, session: str(b.session, 64), utm: ctx.utm, referrer: ctx.referrer, ua: req.headers['user-agent'] || '', leadId: Number(leadRow.lastInsertRowid) };
    recordEvent({ ...ev, type: 'lead', target: ctx.cta });
    if (kind === 'download') recordEvent({ ...ev, type: 'download', target: lp.insight });
  }
  let download = null;
  if (kind === 'download' && b.insight) {
    const ins = entries.get('insights', str(b.insight, 200));
    if (ins?.status === 'published' && PDF_TYPES.includes(ins.data.type)) download = /^https?:\/\//.test(ins.data.pdf || '') ? ins.data.pdf : signedDownloadPath(ins.data.id);
  }
  res.json({ ok: true, download });
  notifyLead(req, { id: Number(leadRow.lastInsertRowid), context: ctx, insight: kind === 'download' ? str(b.insight, 200) : '', ...L, service: svc, landingPage: lp?.id || '', campaign: lp?.campaign || '' }).catch(e => console.error('[notify]', e.message));
});

/* ---------------- Website assistant ("Ask Delaplex") ---------------- */
// Start: the visitor's details become a lead (kind "chatbot"); returns a session id and a token kept in the visitor's tab.
app.post('/api/chat/start', (req, res) => {
  const b = req.body || {};
  if (looksAutomated(b)) { syslog('info', 'chatbot', 'Chat start ignored as automated', { ip: req.ip }); return res.status(400).json({ error: 'Please try again.' }); }
  const lang = /^[a-z]{2}$/.test(b.lang || '') ? b.lang : BASE_LANG;
  const s = chatSettings();
  if (shownIn(str(b.region, 20), s) && capReached()) return res.status(429).json({ error: 'Our assistant is busy right now. Please contact our team directly.', contact: contactFor(str(b.region, 20), s) });
  const r = startChat({ ...b, lang }, { ip: req.ip, ctx: formContext(b) });
  if (r.error) return res.status(r.status || 400).json({ error: r.error, contact: r.contact });
  const texts = chatTexts(lang);
  res.json({ id: r.id, token: r.token, greeting: texts.greeting, starters: texts.starters, note: texts.note, left: CHAT_LIMITS.turnsPerChat });
  notifyLead(req, { id: r.leadId, context: formContext(b), ...r.lead, message: 'Started a conversation with the website assistant.' }).catch(e => console.error('[notify]', e.message));
});
const chatSession = req => getSession(String(req.params.id || ''), String(req.headers['x-chat-token'] || ''));
// One question: the answer streams back as Server-Sent Events ({t:'delta'}, then {t:'done'} or {t:'error'}).
app.post('/api/chat/:id/messages', async (req, res) => {
  const s = chatSession(req);
  if (!s) return res.status(401).json({ error: 'This conversation has ended. Please start a new one.' });
  const settings = chatSettings();
  if (!shownIn(s.region, settings)) return res.status(404).json({ error: 'The assistant is not available.', contact: contactFor(s.region, settings) });
  const text = str(req.body?.text, CHAT_LIMITS.messageChars);
  if (!text) return res.status(400).json({ error: 'Please type a question.' });
  if (turnsLeft(s) <= 0) return res.status(429).json({ error: 'This conversation has reached its limit. Here is how to reach our team.', contact: contactFor(s.region, settings) });
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  const send = o => res.write('data: ' + JSON.stringify(o) + '\n\n');
  const ctrl = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
  try {
    const a = await answer(s, text, d => send({ t: 'delta', d }), { signal: ctrl.signal });
    send({ t: 'done', text: a.text || (a.contact ? '' : 'Sorry, I could not answer that. Please try asking another way.'), contact: a.contact ? contactFor(s.region, settings) : null, left: turnsLeft(s) });
  } catch (e) {
    if (!ctrl.signal.aborted) {
      syslog('error', 'chatbot', 'Assistant answer failed', { session: s.id, error: String(e.message || e).slice(0, 300) });
      send({ t: 'error', message: 'Sorry, the assistant is unavailable right now. Here is how to reach our team.', contact: contactFor(s.region, settings) });
    }
  }
  res.end();
});
// "Contact sales": the region's contact card (from the CMS).
app.post('/api/chat/:id/contact', (req, res) => {
  const s = chatSession(req);
  if (!s) return res.status(401).json({ error: 'This conversation has ended. Please start a new one.' });
  res.json({ contact: contactFor(s.region) });
});
// "Have sales contact me": emails the contact the visitor's details and the conversation.
app.post('/api/chat/:id/handover', async (req, res) => {
  const s = chatSession(req);
  if (!s) return res.status(401).json({ error: 'This conversation has ended. Please start a new one.' });
  if (s.handover_at) return res.json({ ok: true, already: true });
  const r = await handover(s, siteBase(req));
  res.json({ ok: true, delivered: r.delivered });
});

app.post('/api/subscribe', (req, res) => {
  const email = str(req.body?.email, 200);
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  const added = db.prepare('INSERT OR IGNORE INTO subscribers (email, region) VALUES (?, ?)').run(email, str(req.body?.region, 20)).changes;
  if (added) notifySubscriber(req, email, str(req.body?.region, 20));
  res.json({ ok: true });
});

/* ---------------- Campaign landing pages ---------------- */
app.get('/api/lp/:id', (req, res) => {
  const lang = /^[a-z]{2}$/.test(req.query.lang || '') ? req.query.lang : BASE_LANG;
  const page = landingPage(String(req.params.id), { lang, preview: req.query.preview === '1' && !!currentUser(req) });
  if (!page) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex'); // campaign pages are for paid / email traffic, not search
  res.json(page);
});
// Analytics beacon from the page: a view or a CTA click (downloads and leads are recorded by the server when the form is sent).
app.post('/api/lp/:id/event', (req, res) => {
  const b = req.body || {};
  if (['view', 'click'].includes(b.type)) {
    const utm = b.utm && typeof b.utm === 'object' ? b.utm : {};
    recordEvent({ lp: String(req.params.id), type: b.type, target: str(b.target, 120), session: str(b.session, 64), utm, referrer: str(b.referrer, 300), ua: req.headers['user-agent'] || '' });
  }
  res.status(204).end();
});

/* ---------------- Auth ---------------- */
app.post('/api/auth/login', rateLimit('login', { max: 20, windowMs: 15 * 60e3, message: 'Too many sign-in attempts. Try again in 15 minutes.' }), login);
app.post('/api/auth/mfa', rateLimit('login-mfa', { max: 20, windowMs: 15 * 60e3, message: 'Too many attempts. Try again in 15 minutes.' }), loginMfa);
app.get('/api/auth/policy', (req, res) => res.json({ password: PASSWORD_RULES }));
app.post('/api/auth/logout', logout);
app.post('/api/auth/activate', rateLimit('activate', { max: 10, windowMs: 15 * 60e3, message: 'Too many attempts. Try again in 15 minutes.' }), (req, res) => {
  const who = str(req.body?.email, 200).toLowerCase();
  try { const u = activate(req.body || {}); audit(req, { category: 'auth', action: 'account.activate', actor: u, status: 200, target_type: 'user', target_id: u.email, summary: 'Account activated with one-time code' }); res.json({ ok: true, email: u.email }); }
  catch (e) { audit(req, { category: 'auth', action: 'account.activate', outcome: 'failure', status: e.status || 500, actorEmail: who, target_type: 'user', target_id: who, summary: 'Activation failed: ' + e.message }); res.status(e.status || 500).json({ error: e.message }); }
});
// Self-service "send me a new code" (rate-limited; same response whether or not the account exists).
const codeHits = new Map();
app.post('/api/auth/request-code', async (req, res) => {
  const email = str(req.body?.email, 200).toLowerCase();
  const now = Date.now(); const hits = (codeHits.get(req.ip) || []).filter(t => now - t < 15 * 60e3);
  if (hits.length >= 5) return res.status(429).json({ error: 'Too many requests. Try again later.' });
  codeHits.set(req.ip, [...hits, now]);
  const u = db.prepare("SELECT * FROM users WHERE email = ? AND status = 'pending'").get(email);
  const recent = u?.otp_sent_at && (Date.now() - new Date(u.otp_sent_at.replace(' ', 'T') + 'Z')) < 60e3;
  audit(req, { category: 'auth', action: 'account.request_code', actorEmail: email, target_type: 'user', target_id: email, outcome: u ? 'success' : 'failure', summary: u ? (recent ? 'New activation code requested (rate-limited, not resent)' : 'New activation code sent') : 'Activation code requested for an unknown or active account' });
  if (u && !recent) { try { await sendActivation(req, u); } catch (e) { console.error(e); } }
  res.json({ ok: true });
});
app.get('/api/auth/me', (req, res) => res.json({ user: publicUser(currentUser(req)) }));
app.post('/api/auth/password', requireUser, (req, res) => {
  const ev = (outcome, summary) => audit(req, { category: 'auth', action: 'account.password_change', outcome, target_type: 'user', target_id: req.user.email, summary });
  if (!bcrypt.compareSync(String(req.body?.current || ''), req.user.pass_hash)) { ev('failure', 'Password change failed: current password incorrect'); return res.status(400).json({ error: 'Current password is incorrect.' }); }
  try { setPassword(req.user.id, String(req.body.next || '')); ev('success', 'Password changed; all sessions signed out'); res.json({ ok: true }); passwordChangedEmail(req, req.user, false); }
  catch (e) { ev('failure', 'Password change rejected: ' + e.message); res.status(400).json({ error: e.message }); }
});

// Two-step verification (authenticator app) for your own account.
app.post('/api/auth/mfa/begin', requireUser, (req, res) => {
  if (req.user.totp_secret) return res.status(400).json({ error: 'Two-step verification is already on.' });
  res.json(mfaBegin(req.user));
});
app.post('/api/auth/mfa/confirm', requireUser, (req, res) => {
  try { mfaConfirm(req.user, req.body?.code); } catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
  audit(req, { category: 'security', action: 'account.mfa_enabled', status: 200, target_type: 'user', target_id: req.user.email, summary: 'Two-step verification turned on' });
  res.json({ ok: true });
});
app.post('/api/auth/mfa/disable', requireUser, (req, res) => {
  if (mfaRequiredFor(req.user)) return res.status(400).json({ error: 'Two-step verification is required for your role and cannot be turned off.' });
  if (!bcrypt.compareSync(String(req.body?.password || ''), req.user.pass_hash)) return res.status(400).json({ error: 'Your password is incorrect.' });
  mfaDisable(req.user.id);
  audit(req, { category: 'security', action: 'account.mfa_disabled', status: 200, target_type: 'user', target_id: req.user.email, summary: 'Two-step verification turned off' });
  res.json({ ok: true });
});

/* ---------------- Admin: content ---------------- */
const admin = express.Router();
admin.use((req, res, next) => { if (req.method !== 'GET') chatIndexStale(); next(); }); // the assistant's knowledge follows content edits
// Audit every change made through the admin API (and exports / permission denials), after the response is known.
const RESOURCE = { 'chatbot-settings': 'settings', 'tracking-settings': 'settings', 'translation-settings': 'settings', translate: 'content', 'marketing.csv': 'leads', 'event-requests': 'leads', 'event-requests.csv': 'leads', collections: 'content', singletons: 'content', revisions: 'content', media: 'media', leads: 'leads', 'leads.csv': 'leads', subscribers: 'subscribers', 'subscribers.csv': 'subscribers', users: 'users', 'mail-settings': 'settings', 'audit.csv': 'security' };
admin.use((req, res, next) => {
  const isExport = req.path.endsWith('.csv');
  const mutating = req.method !== 'GET';
  res.on('finish', () => {
    if (!req.user) return;                                     // unauthenticated → requireUser rejected it; not an admin action
    const denied = res.statusCode === 403;
    if (!mutating && !isExport && !denied) return;
    if (req.skipAudit) return;
    const [, first, second, third] = req.path.split('/');
    let category = RESOURCE[first] || 'admin';
    if (first === 'singletons' && ['settings', 'i18n'].includes(second)) category = 'settings';
    const verb = isExport ? 'export' : ({ PUT: second && (first !== 'collections' || third) ? 'update' : 'create', POST: third || (first === 'media' ? 'upload' : 'create'), PATCH: 'update', DELETE: 'delete' }[req.method] || req.method.toLowerCase());
    const resource = first === 'collections' || first === 'singletons' ? second : first.replace('.csv', '');
    const info = req.auditInfo || {};
    audit(req, {
      category, action: `${resource}.${denied ? 'denied' : verb}`,
      outcome: denied ? 'denied' : res.statusCode < 400 ? 'success' : 'failure', status: res.statusCode,
      target_type: first === 'collections' || first === 'singletons' ? (first === 'singletons' ? 'page' : second) : resource,
      target_id: info.targetId || (first === 'collections' ? third || req.body?.data?.[collections[second]?.idField] : first === 'singletons' ? second : second) || null,
      summary: info.summary || `${req.method} ${req.path}`, details: info.details
    });
  });
  next();
});
admin.use(requireUser);
// Persona check for writes: Content Managers may only change content collections/pages (reads stay open for reference pickers).
const mayWrite = kind => (req, res, next) => canEdit(req.user.role, kind, req.params.name)
  ? next() : res.status(403).json({ error: 'Your role (Content manager) cannot change this section. Ask an Administrator.' });

admin.get('/schema', (req, res) => res.json({ collections, singletons }));

admin.get('/dashboard', (req, res) => {
  const counts = Object.fromEntries(Object.keys(collections).map(c => [c, entries.count(c)]));
  const drafts = db.prepare("SELECT collection, id, data, updated_at FROM entries WHERE status = 'draft' AND collection != '_singleton' ORDER BY updated_at DESC LIMIT 10").all()
    .map(r => ({ collection: r.collection, id: r.id, title: titleOf(r.collection, JSON.parse(r.data)), updated_at: r.updated_at }));
  const recent = db.prepare("SELECT collection, id, data, updated_at, updated_by FROM entries WHERE updated_by IS NOT 'seed' ORDER BY updated_at DESC LIMIT 10").all()
    .map(r => ({ collection: r.collection, id: r.id, title: r.collection === '_singleton' ? singletons[r.id]?.label : titleOf(r.collection, JSON.parse(r.data)), updated_at: r.updated_at, updated_by: r.updated_by }));
  const leads = {
    total: db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
    new: db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status = 'new'").get().n,
    week: db.prepare("SELECT COUNT(*) AS n FROM leads WHERE created_at > datetime('now','-7 days')").get().n,
    latest: db.prepare('SELECT id, kind, first_name, last_name, email, company, topic, created_at FROM leads ORDER BY id DESC LIMIT 5').all()
  };
  const subscribers = db.prepare('SELECT COUNT(*) AS n FROM subscribers').get().n;
  const isAdmin = req.user.role === 'admin';
  res.json({ counts, drafts, recent, leads: isAdmin ? leads : null, subscribers: isAdmin ? subscribers : null });
});

function titleOf(collection, data) {
  const s = collections[collection];
  return s ? (data[s.titleField] || data[s.idField]) : collection;
}

// PDF preview for editors (drafts included): the uploaded file, or the PDF generated with the Delaplex template.
admin.get('/insights/:id/pdf', async (req, res, next) => {
  try {
    const dl = await insightDownload(String(req.params.id).slice(0, 120), { base: siteBase(req), preview: true });
    if (!dl) return res.status(404).json({ error: 'Not found' });
    if (dl.url) return res.redirect(dl.url);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${dl.filename.replace(/[^\x20-\x7e]|"/g, '')}"; filename*=UTF-8''${encodeURIComponent(dl.filename)}`);
    res.setHeader('Cache-Control', 'no-store');
    return dl.file ? res.sendFile(dl.file) : res.end(dl.buffer);
  } catch (e) { next(e); }
});

admin.get('/collections/:name', (req, res) => {
  const { name } = req.params;
  if (!isCollection(name)) return res.status(404).json({ error: 'Unknown collection' });
  res.json(entries.list(name).map(e => ({ id: e.id, status: e.status, sort: e.sort, updated_at: e.updated_at, updated_by: e.updated_by, data: e.data })));
});

admin.get('/collections/:name/:id', (req, res) => {
  const { name, id } = req.params;
  if (!isCollection(name)) return res.status(404).json({ error: 'Unknown collection' });
  const e = entries.get(name, id);
  if (!e) return res.status(404).json({ error: 'Not found' });
  res.json({ ...e, revisions: entries.revisions(name, id) });
});

// Create (no :id) or update (with :id, may rename the slug).
admin.put(['/collections/:name', '/collections/:name/:id'], mayWrite('collection'), (req, res) => {
  const { name, id: oldId } = req.params;
  if (!isCollection(name)) return res.status(404).json({ error: 'Unknown collection' });
  const schema = collections[name];
  const lang = req.body?.lang && req.body.lang !== BASE_LANG ? String(req.body.lang) : null;
  if (lang) {
    // Translation save: only text that differs from English is stored, in data._i18n[lang].
    if (!/^[a-z]{2}$/.test(lang) || !oldId) return res.status(400).json({ error: 'Translations can only be saved for an existing item.' });
    const cur = entries.get(name, oldId);
    if (!cur) return res.status(404).json({ error: 'Not found' });
    const { _i18n = {}, ...base } = cur.data;
    const { data: locData } = clean(schema.fields, { ...base, ...(req.body?.data || {}) });
    const over = extract(schema.fields, base, locData);
    const next = { ...base, _i18n: { ..._i18n, [lang]: over } };
    markReviewed(schema.fields, next, lang);
    req.auditInfo = { targetId: oldId, summary: `Saved ${lang.toUpperCase()} translation of ${collections[name].singular.toLowerCase()} “${base[collections[name].titleField] || oldId}”`, details: { language: lang, translatedFields: Object.keys(over) } };
    return res.json(entries.upsert(name, oldId, next, { status: cur.status, user: req.user.email + ' (' + lang + ')' }));
  }
  const { data, errors } = clean(schema.fields, req.body?.data || {});
  if (errors.length) return res.status(400).json({ error: errors.join('. '), errors });
  const prevI18n = oldId ? entries.get(name, oldId)?.data?._i18n : undefined;
  if (prevI18n) data._i18n = prevI18n;
  const newId = data[schema.idField];
  const status = req.body?.status === 'draft' ? 'draft' : 'published';
  if (!oldId && entries.get(name, newId)) return res.status(409).json({ error: `An item with slug “${newId}” already exists.` });
  if (oldId && oldId !== newId) {
    if (!entries.get(name, oldId)) return res.status(404).json({ error: 'Not found' });
    if (entries.get(name, newId)) return res.status(409).json({ error: `An item with slug “${newId}” already exists.` });
    entries.rename(name, oldId, newId);
    updateReferences(name, oldId, newId);
  }
  const before = oldId ? entries.get(name, newId) : null;
  const saved = entries.upsert(name, newId, data, { status, user: req.user.email });
  if (status === 'published') autoTranslate(name, newId);
  const changed = before ? Object.keys(data).filter(k => k !== '_i18n' && JSON.stringify(data[k]) !== JSON.stringify(before.data[k])) : Object.keys(data).filter(k => k !== '_i18n');
  req.auditInfo = { targetId: newId, summary: `${before ? 'Updated' : 'Created'} ${collections[name].singular.toLowerCase()} “${data[collections[name].titleField] || newId}” (${status})${oldId && oldId !== newId ? ` — slug renamed from ${oldId}` : ''}`, details: { changedFields: changed, statusBefore: before?.status, statusAfter: status, renamedFrom: oldId !== newId ? oldId : undefined } };
  res.json(saved);
});

// When a slug changes, update every field that references it.
function updateReferences(target, oldId, newId) {
  const fix = (fields, obj) => {
    let changed = false;
    for (const f of fields) {
      const v = obj?.[f.name];
      if (f.type === 'ref' && f.to === target && v === oldId) { obj[f.name] = newId; changed = true; }
      if (f.type === 'refs' && f.to === target && Array.isArray(v) && v.includes(oldId)) { obj[f.name] = v.map(x => x === oldId ? newId : x); changed = true; }
      if (f.type === 'group' && v) changed = fix(f.fields, v) || changed;
      if (f.type === 'repeater' && Array.isArray(v)) v.forEach(row => { changed = fix(f.fields, row) || changed; });
    }
    return changed;
  };
  for (const [cname, schema] of Object.entries(collections)) {
    for (const e of entries.list(cname)) if (fix(schema.fields, e.data)) entries.upsert(cname, e.id, e.data, { status: e.status, user: 'rename' });
  }
  for (const [sname, schema] of Object.entries(singletons)) {
    const e = entries.get('_singleton', sname);
    if (e && schema.fields && fix(schema.fields, e.data)) entries.upsert('_singleton', sname, e.data, { user: 'rename' });
  }
}

admin.delete('/collections/:name/:id', mayWrite('collection'), (req, res) => {
  const { name, id } = req.params;
  if (!isCollection(name)) return res.status(404).json({ error: 'Unknown collection' });
  res.json({ ok: entries.remove(name, id) });
});

admin.post('/collections/:name/order', mayWrite('collection'), (req, res) => {
  const { name } = req.params;
  if (!isCollection(name) || !Array.isArray(req.body?.ids)) return res.status(400).json({ error: 'Bad request' });
  entries.reorder(name, req.body.ids.map(String));
  res.json({ ok: true });
});

admin.post('/revisions/:rid/restore', (req, res) => {
  const r = entries.revision(Number(req.params.rid));
  if (!r) return res.status(404).json({ error: 'Not found' });
  if (!canEdit(req.user.role, r.collection === '_singleton' ? 'singleton' : 'collection', r.collection === '_singleton' ? r.id : r.collection)) return res.status(403).json({ error: 'Your role cannot restore this item.' });
  req.auditInfo = { targetId: r.id, summary: `Restored ${r.collection === '_singleton' ? 'page' : r.collection} “${r.id}” to version #${r.rid} from ${r.saved_at}` };
  res.json(entries.upsert(r.collection, r.id, r.data, { status: r.status || 'published', user: req.user.email + ' (restore)' }));
});

admin.get('/singletons/:name', (req, res) => {
  if (!isSingleton(req.params.name)) return res.status(404).json({ error: 'Unknown page' });
  const e = entries.get('_singleton', req.params.name);
  res.json({ data: e?.data || {}, updated_at: e?.updated_at, revisions: entries.revisions('_singleton', req.params.name) });
});

admin.put('/singletons/:name', mayWrite('singleton'), (req, res) => {
  const { name } = req.params;
  if (!isSingleton(name)) return res.status(404).json({ error: 'Unknown page' });
  {
    const before = entries.get('_singleton', name)?.data || {};
    const incoming = req.body?.data || {};
    const changed = Object.keys(incoming).filter(k => JSON.stringify(incoming[k]) !== JSON.stringify(before[k]));
    const lang = req.body?.lang && req.body.lang !== 'en' ? req.body.lang.toUpperCase() + ' translation of ' : '';
    req.auditInfo = { targetId: name, summary: `Saved ${lang}${singletons[name].label}`, details: { changedSections: req.body?.lang && req.body.lang !== 'en' ? undefined : changed, language: req.body?.lang || 'en' } };
  }
  let data;
  const lang = req.body?.lang && req.body.lang !== BASE_LANG && singletons[name].fields ? String(req.body.lang) : null;
  if (lang) {
    if (!/^[a-z]{2}$/.test(lang)) return res.status(400).json({ error: 'Invalid language' });
    const { _i18n = {}, ...base } = entries.get('_singleton', name)?.data || {};
    const { data: locData } = clean(singletons[name].fields, { ...base, ...(req.body?.data || {}) });
    const next = { ...base, _i18n: { ..._i18n, [lang]: extract(singletons[name].fields, base, locData) } };
    markReviewed(singletons[name].fields, next, lang);
    return res.json(entries.upsert('_singleton', name, next, { user: req.user.email + ' (' + lang + ')' }));
  }
  if (singletons[name].special === 'i18n') {
    data = {};
    // Keys are either snake_case ids or the English text itself (gettext style).
    for (const [l, dict] of Object.entries(req.body?.data || {})) {
      if (!/^[a-z]{2}$/.test(l) || typeof dict !== 'object') continue;
      data[l] = Object.fromEntries(Object.entries(dict).filter(([k]) => k && k.length <= 400).map(([k, v]) => [k, String(v ?? '').slice(0, 4000)]));
    }
  } else {
    const r = clean(singletons[name].fields, req.body?.data || {});
    if (r.errors.length) return res.status(400).json({ error: r.errors.join('. ') });
    data = r.data;
    const prevData = entries.get('_singleton', name)?.data;
    const prev = prevData?._i18n;
    if (prev) data._i18n = name === 'navigation' ? remapNavTranslations(prevData, data, prev) : prev;
  }
  const savedSingleton = entries.upsert('_singleton', name, data, { user: req.user.email });
  if (singletons[name].fields && singletons[name].special !== 'i18n') autoTranslate('_singleton', name);
  res.json(savedSingleton);
});

// Navigation translations are stored by position; when links are moved, re-match them by their English text.
function remapNavTranslations(oldBase, newBase, i18n) {
  const out = {};
  for (const [lang, over] of Object.entries(i18n || {})) {
    if (lang === '_meta') { out._meta = over; continue; } // machine-translation bookkeeping, not a language
    const dict = new Map();
    const put = (en, tr) => { if (en && tr) dict.set(en, tr); };
    (oldBase.utility || []).forEach((l, i) => put(l.label, over.utility?.[i]?.label));
    (oldBase.menus || []).forEach((m, i) => {
      const o = over.menus?.[i] || {};
      put(m.label, o.label); put(m.intro, o.intro); put(m.featureTitle, o.featureTitle);
      (m.links || []).forEach((l, j) => { put(l.label, o.links?.[j]?.label); put(l.sub, o.links?.[j]?.sub); });
    });
    (oldBase.footer || []).forEach((c, i) => { const o = over.footer?.[i] || {}; put(c.title, o.title); (c.links || []).forEach((l, j) => put(l.label, o.links?.[j]?.label)); });
    const t = x => (x && dict.get(x)) || '';
    out[lang] = {
      utility: (newBase.utility || []).map(l => ({ label: t(l.label) })),
      menus: (newBase.menus || []).map(m => ({ label: t(m.label), intro: t(m.intro), featureTitle: t(m.featureTitle), links: (m.links || []).map(l => ({ label: t(l.label), sub: t(l.sub) })) })),
      footer: (newBase.footer || []).map(c => ({ title: t(c.title), links: (c.links || []).map(l => ({ label: t(l.label) })) }))
    };
  }
  return out;
}

/* ---------------- Admin: media ---------------- */
fs.mkdirSync(config.uploadsDir, { recursive: true });
const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'application/pdf': '.pdf' };
const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadsDir,
    filename: (req, file, cb) => {
      const base = path.basename(file.originalname, path.extname(file.originalname)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'file';
      cb(null, `${base}-${crypto.randomBytes(3).toString('hex')}${ALLOWED[file.mimetype]}`);
    }
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(ALLOWED[file.mimetype] ? null : new Error('Only JPG, PNG, WebP, GIF, SVG and PDF files are allowed.'), !!ALLOWED[file.mimetype])
});

// Read-only list of every image with its source and licence (Library > Image sources). Any signed-in CMS user.
admin.get('/image-sources', (req, res) => res.json(imageSources()));
admin.get('/media', (req, res) => res.json(db.prepare('SELECT * FROM media ORDER BY id DESC').all().map(m => ({ ...m, url: '/uploads/' + m.filename }))));
admin.post('/media', upload.array('files', 20), (req, res) => {
  // Check every file's real content before accepting any of them.
  for (const f of req.files || []) {
    const problem = uploadProblem(f);
    if (problem) {
      for (const x of req.files) fs.rm(x.path, { force: true }, () => {});
      req.auditInfo = { summary: `Upload refused: ${f.originalname} — ${problem}` };
      syslog('warn', 'security', 'Upload refused', { file: f.originalname, type: f.mimetype, reason: problem, user: req.user?.email });
      return res.status(400).json({ error: `${f.originalname}: ${problem}` });
    }
  }
  req.auditInfo = { summary: `Uploaded ${(req.files || []).length} file(s): ${(req.files || []).map(f => f.originalname).join(', ').slice(0, 300)}`, details: { files: (req.files || []).map(f => ({ name: f.originalname, stored: f.filename, type: f.mimetype, size: f.size })) } };
  const out = (req.files || []).map(f => {
    const id = db.prepare('INSERT INTO media (filename, original, mime, size) VALUES (?, ?, ?, ?)').run(f.filename, f.originalname, f.mimetype, f.size).lastInsertRowid;
    return { id, filename: f.filename, original: f.originalname, mime: f.mimetype, size: f.size, url: '/uploads/' + f.filename };
  });
  res.json(out);
});
admin.patch('/media/:id', (req, res) => {
  db.prepare('UPDATE media SET alt = ? WHERE id = ?').run(str(req.body?.alt, 300), Number(req.params.id));
  res.json({ ok: true });
});
admin.delete('/media/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM media WHERE id = ?').get(Number(req.params.id));
  if (!m) return res.status(404).json({ error: 'Not found' });
  const url = '/uploads/' + m.filename;
  const used = db.prepare('SELECT collection, id FROM entries WHERE instr(data, ?) > 0').all(JSON.stringify(url).slice(1, -1));
  if (used.length && req.query.force !== '1') return res.status(409).json({ error: 'This file is still used by: ' + used.map(u => u.collection === '_singleton' ? u.id : `${u.collection}/${u.id}`).join(', '), used });
  req.auditInfo = { targetId: m.filename, summary: `Deleted media file ${m.original}${used.length ? ' (still referenced — forced)' : ''}` };
  db.prepare('DELETE FROM media WHERE id = ?').run(m.id);
  fs.rm(path.join(config.uploadsDir, m.filename), { force: true }, () => {});
  res.json({ ok: true });
});

/* ---------------- Admin: event meeting requests ---------------- */
admin.get('/event-requests', requireAdmin, (req, res) => {
  const rows = listEventRequests({ event: str(req.query.event, 120), status: str(req.query.status, 20), q: str(req.query.q, 100) });
  res.json({ rows, counts: eventRequestCounts(), statuses: EVENT_REQUEST_STATUSES });
});
admin.patch('/event-requests/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id), cur = db.prepare('SELECT email, status, event_title FROM event_requests WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'Not found' });
  const status = EVENT_REQUEST_STATUSES.includes(req.body?.status) ? req.body.status : cur.status;
  const notes = req.body?.notes !== undefined ? str(req.body.notes, 4000) : undefined;
  db.prepare(`UPDATE event_requests SET status = ?${notes !== undefined ? ', notes = ?' : ''} WHERE id = ?`).run(...[status, ...(notes !== undefined ? [notes] : []), id]);
  req.auditInfo = { targetId: String(id), summary: `Event request #${id} (${cur.email}, ${cur.event_title})${status !== cur.status ? ` status ${cur.status} → ${status}` : ''}${notes !== undefined ? ' · notes updated' : ''}` };
  res.json({ ok: true });
});
admin.delete('/event-requests/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM event_requests WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });
admin.get('/event-requests.csv', requireAdmin, (req, res) => {
  const rows = listEventRequests({ event: str(req.query.event, 120) });
  const cols = ['id', 'created_at', 'event_id', 'event_title', 'status', 'first_name', 'last_name', 'email', 'company', 'job_title', 'phone', 'country', 'preferred_day', 'preferred_time', 'topic', 'message', 'notes', 'cta', 'page', 'referrer', 'landing', 'utm'];
  const q = csvCell;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="delaplex-event-requests.csv"');
  req.auditInfo = { summary: 'Exported event meeting requests (CSV) — contains personal data' };
  res.send([cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n'));
});

/* ---------------- Admin: leads & subscribers ---------------- */
admin.get('/leads', requireAdmin, (req, res) => {
  const { kind, status, q } = req.query;
  let sql = 'SELECT * FROM leads WHERE 1=1'; const args = [];
  if (kind) { sql += ' AND kind = ?'; args.push(kind); }
  if (status) { sql += ' AND status = ?'; args.push(status); }
  if (q) { sql += ' AND (email LIKE ? OR company LIKE ? OR first_name LIKE ? OR last_name LIKE ? OR topic LIKE ? OR service_name LIKE ?)'; args.push(...Array(6).fill('%' + q + '%')); }
  res.json(db.prepare(sql + ' ORDER BY id DESC LIMIT 1000').all(...args));
});
admin.patch('/leads/:id', requireAdmin, (req, res) => {
  const status = ['new', 'contacted', 'qualified', 'closed', 'spam'].includes(req.body?.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Invalid status' });
  { const l = db.prepare('SELECT email, status FROM leads WHERE id = ?').get(Number(req.params.id)); req.auditInfo = { targetId: req.params.id, summary: `Lead #${req.params.id} (${l?.email}) status ${l?.status} → ${status}` }; }
  db.prepare('UPDATE leads SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  res.json({ ok: true });
});
admin.delete('/leads/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM leads WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });

const csv = rows => {
  if (!rows.length) return '';
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))]; // every column, also ones only some rows have
  const esc = csvCell;
  return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
};
admin.get('/leads.csv', requireAdmin, (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="delaplex-leads.csv"');
  req.auditInfo = { summary: 'Exported all leads (CSV) — contains personal data' };
  // Website assistant leads: the conversation (if still kept) as one column, capped in length.
  const chatOf = db.prepare("SELECT messages FROM chat_sessions WHERE lead_id = ? ORDER BY created_at DESC LIMIT 1");
  res.send(csv(db.prepare('SELECT * FROM leads ORDER BY id DESC').all().map(l => l.kind !== 'chatbot' ? l : { ...l, conversation: (JSON.parse(chatOf.get(l.id)?.messages || '[]')).map(m => (m.role === 'user' ? 'Visitor: ' : 'Assistant: ') + m.text).join('\n').slice(0, 30000) })));
});
admin.get('/subscribers', requireAdmin, (req, res) => res.json(db.prepare('SELECT * FROM subscribers ORDER BY id DESC').all()));
admin.get('/subscribers.csv', requireAdmin, (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="delaplex-subscribers.csv"');
  req.auditInfo = { summary: 'Exported all subscribers (CSV) — contains personal data' };
  res.send(csv(db.prepare('SELECT * FROM subscribers ORDER BY id DESC').all()));
});
admin.delete('/subscribers/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM subscribers WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });

/* ---------------- Admin: machine translation (Claude) ---------------- */
// English saves of published content are translated in the background when "Translate automatically" is on.
function autoTranslate(collection, id) {
  const s = translationSettings();
  if (!s.enabled || !s.autoOnSave || !s.hasKey || collection === 'campaigns') return;
  setTimeout(() => translateItem(collection, id, s.langs)
    .then(r => syslog('info', 'translation', `Translated ${collection}/${id}`, { results: r }))
    .catch(e => syslog('error', 'translation', `Translation of ${collection}/${id} failed`, { error: e.message })), 1500);
}
/* Tracking & analytics: vendor IDs (validated), regions and consent category. Administrators only; every save is audited. */
const trackingView = () => ({ ...trackingSettings(), catalogue: vendorCatalogue(), csp: trackingCspHosts() });
/* Website assistant settings (administrators): on/off, regions, model, sales contacts, limits. Every save is audited. */
const chatView = () => ({ ...chatSettings(), models: CHAT_MODELS, limits: CHAT_LIMITS, stats: chatStats(14), hasKey: translationSettings().hasKey, builtIn: builtInContacts() });
admin.get('/chatbot-settings', requireAdmin, (req, res) => res.json(chatView()));
admin.put('/chatbot-settings', requireAdmin, (req, res) => {
  const { settings, error } = validateChatSettings(req.body || {});
  if (error) return res.status(400).json({ error });
  if (settings.enabled && !translationSettings().hasKey) return res.status(400).json({ error: 'Add the Anthropic API key under Translation settings first: the assistant uses it.' });
  saveChatSettings(settings, req.user.email);
  req.auditInfo = { summary: `Website assistant settings saved (${settings.enabled ? 'on' : 'off'}, ${settings.model}, ${settings.regions.join('/') || 'all regions'}, ${settings.contacts.length} regional contact(s), cap ${settings.dailyCap}/day, keep ${settings.retentionDays} days)` };
  res.json(chatView());
});
// Which website pages the assistant would use for a question (no AI call, no cost).
admin.post('/chatbot-settings/search', requireAdmin, (req, res) => { req.skipAudit = true; res.json(chatSearch(str(req.body?.q, 300), { lang: /^[a-z]{2}$/.test(req.body?.lang || '') ? req.body.lang : BASE_LANG, limit: 8 }).map(p => ({ title: p.title, path: p.path, kind: p.kind, excerpt: p.text.slice(0, 220) }))); });
admin.get('/leads/:id/chat', requireAdmin, (req, res) => res.json(chatForLead(Number(req.params.id))));
admin.get('/tracking-settings', requireAdmin, (req, res) => res.json(trackingView()));
admin.put('/tracking-settings', requireAdmin, (req, res) => {
  const { settings, error } = validateTracking(req.body || {});
  if (error) return res.status(400).json({ error });
  const before = trackingSettings();
  saveTracking(settings, req.user.email);
  setTrackingCsp(trackingCspHosts());
  const on = Object.entries(settings.vendors).filter(([, v]) => v.enabled).map(([k, v]) => `${k} ${v.id}${v.regions.length ? ' (' + v.regions.join('/') + ')' : ''}`);
  const changed = Object.keys(settings.vendors).filter(k => JSON.stringify(before.vendors[k]) !== JSON.stringify(settings.vendors[k]));
  req.auditInfo = { summary: `Tracking & analytics saved — on: ${on.join(', ') || 'none'}${changed.length ? '; changed: ' + changed.join(', ') : ''}${settings.debug ? '; debug mode on' : ''}` };
  res.json(trackingView());
});
admin.get('/translation-settings', requireAdmin, (req, res) => res.json({ ...translationSettings(), langsAvailable: TARGET_LANGS, keyFromEnv: !!process.env.ANTHROPIC_API_KEY }));
admin.put('/translation-settings', requireAdmin, (req, res) => {
  const b = req.body || {}, cur = configStore.get('translation') || {};
  const next = { enabled: !!b.enabled, autoOnSave: !!b.autoOnSave, langs: (Array.isArray(b.langs) ? b.langs : TARGET_LANGS).filter(l => TARGET_LANGS.includes(l)), apiKey: cur.apiKey || '' };
  if (typeof b.apiKey === 'string' && b.apiKey.trim()) {
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(b.apiKey.trim())) return res.status(400).json({ error: 'That does not look like an Anthropic API key (sk-ant-…).' });
    next.apiKey = encrypt(b.apiKey.trim());
  }
  if (b.clearKey) next.apiKey = '';
  configStore.set('translation', next, req.user.email);
  req.auditInfo = { summary: `Translation settings saved (${next.enabled ? 'on' : 'off'}, auto ${next.autoOnSave ? 'on' : 'off'}, ${next.langs.join('/')})${b.apiKey ? ' — API key replaced' : ''}${b.clearKey ? ' — API key removed' : ''}` };
  res.json({ ...translationSettings(), langsAvailable: TARGET_LANGS, keyFromEnv: !!process.env.ANTHROPIC_API_KEY });
});
// "Translate missing" for one item (any user who may edit it).
admin.post('/translate/:name/:id', async (req, res) => {
  const { name, id } = req.params;
  const isS = name === '_singleton';
  if (!(isS ? singletons[id] : collections[name])) return res.status(404).json({ error: 'Unknown content' });
  if (!canEdit(req.user.role, isS ? 'singleton' : 'collection', isS ? id : name)) return res.status(403).json({ error: 'Your role cannot change this section.' });
  const s = translationSettings();
  if (!s.hasKey) return res.status(400).json({ error: 'Machine translation is not set up. An Administrator can add the API key under Library → Translation settings.' });
  try {
    const langs = Array.isArray(req.body?.langs) ? req.body.langs.filter(l => TARGET_LANGS.includes(l)) : s.langs;
    const results = await translateItem(name, id, langs);
    req.auditInfo = { targetId: id, summary: `Machine-translated ${isS ? 'page' : name}/${id} into ${langs.join(', ')}`, details: results };
    res.json({ results });
  } catch (e) { res.status(502).json({ error: 'Translation failed: ' + e.message }); }
});
admin.get('/translation-coverage', (req, res) => {
  const rows = coverageReport();
  const by = {};
  for (const r of rows) { const k = r.collection + '|' + r.lang; const b = by[k] = by[k] || { collection: r.collection, lang: r.lang, items: 0, complete: 0, fields: 0, done: 0, machine: 0 }; b.items++; b.fields += r.total; b.done += r.done; b.machine += r.machine; if (r.done >= r.total) b.complete++; }
  res.json(Object.values(by));
});

/* ---------------- Admin: campaign analytics ---------------- */
const mq = q => ({ from: str(q.from, 10), to: str(q.to, 10), campaign: str(q.campaign, 120) });
admin.get('/marketing/summary', (req, res) => res.json(marketingSummary(mq(req.query))));
admin.get('/marketing/lp/:id', (req, res) => res.json(landingDetail(str(req.params.id, 120), mq(req.query))));
// Lead names and emails: Administrators only.
admin.get('/marketing/leads', requireAdmin, (req, res) => res.json(landingLeads({ ...mq(req.query), lp: str(req.query.lp, 120) })));
admin.get('/marketing.csv', requireAdmin, (req, res) => {
  const m = marketingSummary(mq(req.query));
  const cols = ['landing_page', 'name', 'campaign', 'status', 'views', 'visitors', 'clicks', 'ctr', 'downloads', 'leads', 'conversion'];
  const rows = m.landingPages.map(p => [p.id, p.name, p.campaign, p.status, p.views, p.visitors, p.clicks, (p.ctr * 100).toFixed(1) + '%', p.downloads, p.leads, (p.conversion * 100).toFixed(1) + '%']);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="delaplex-campaigns-${m.from}-to-${m.to}.csv"`);
  req.auditInfo = { summary: `Exported campaign analytics ${m.from} to ${m.to}` };
  res.send([cols.join(','), ...rows.map(r => r.map(csvCell).join(','))].join('\n'));
});

/* ---------------- Admin: users ---------------- */
admin.get('/users', requireAdmin, (req, res) => res.json(db.prepare('SELECT * FROM users ORDER BY id').all().map(publicUser)));
// Invite: the account is created as "pending" and the person activates it with an emailed one-time code.
async function sendActivation(req, user) {
  const code = issueOtp(user.id);
  return activationEmail(req, user, code, ROLES_LABEL[user.role] || user.role);
}
const ROLES_LABEL = { admin: 'Administrator', content: 'Content manager' };

admin.post('/users', requireAdmin, async (req, res) => {
  const { email, name, role } = req.body || {};
  if (!isAllowedEmail(email)) return res.status(400).json({ error: `CMS users must use a @${config.cmsEmailDomain} email address.` });
  let id;
  try { id = createUser({ email, name: name || email, role: ROLES.includes(role) ? role : 'content', status: 'pending' }); req.auditInfo = { targetId: String(email).toLowerCase(), summary: `Invited ${String(email).toLowerCase()} as ${ROLES_LABEL[role] || 'Content manager'} (pending activation)`, details: { role } }; }
  catch (e) { return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'A user with that email already exists.' : e.message }); }
  try {
    const mail = await sendActivation(req, db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    res.json({ id, ...mail, mailConfigured: mailConfigured() });
  } catch (e) { console.error(e); res.json({ id, delivered: false, error: 'User created, but the activation email could not be sent. Use “Resend code”.' }); }
});
admin.post('/users/:id/resend', requireAdmin, async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (u.status !== 'pending') return res.status(400).json({ error: 'This account is already active.' });
  req.auditInfo = { targetId: u.email, summary: `Resent activation code to ${u.email}` };
  try { res.json({ ok: true, ...(await sendActivation(req, u)), mailConfigured: mailConfigured() }); }
  catch (e) { console.error(e); res.status(502).json({ error: 'The activation email could not be sent. Check the SMTP settings.' }); }
});
admin.patch('/users/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  { const t = db.prepare('SELECT email, role FROM users WHERE id = ?').get(id); const b = req.body || {}; req.auditInfo = { targetId: t?.email, summary: [b.role && `Role ${t?.role} → ${b.role}`, b.name && 'Name changed', b.password && 'Password reset by administrator'].filter(Boolean).join('; ') + ` for ${t?.email}`, details: { roleBefore: t?.role, roleAfter: b.role, passwordReset: !!b.password } }; }
  if (db.prepare('SELECT is_master FROM users WHERE id = ?').get(id)?.is_master && !req.user.is_master) return res.status(403).json({ error: 'The master administrator account can only be changed by its owner.' });
  if (req.body?.role && req.body.role !== 'admin' && db.prepare('SELECT is_master FROM users WHERE id = ?').get(id)?.is_master) return res.status(400).json({ error: 'The master account must remain an Administrator.' });
  const { role, name, password } = req.body || {};
  if (role) {
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
    if (role !== 'admin' && id === req.user.id) return res.status(400).json({ error: 'You cannot remove your own admin role.' });
    const before = db.prepare('SELECT role FROM users WHERE id = ?').get(id)?.role;
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    if (before !== role && id !== req.user.id) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); // new permissions apply at the next sign-in
  }
  if (name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(str(name, 100), id);
  if (password) {
    if (db.prepare('SELECT status FROM users WHERE id = ?').get(id)?.status !== 'active') return res.status(400).json({ error: 'Pending users set their own password when they activate.' });
    try { setPassword(id, String(password)); } catch (e) { return res.status(400).json({ error: e.message }); }
    passwordChangedEmail(req, db.prepare('SELECT * FROM users WHERE id = ?').get(id), true);
  }
  res.json({ ok: true });
});
// Unlock an account locked after failed sign-ins, and reset two-step verification (lost phone).
admin.post('/users/:id/unlock', requireAdmin, (req, res) => {
  const u = db.prepare('SELECT email FROM users WHERE id = ?').get(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'Not found' });
  db.prepare('UPDATE users SET locked_until = NULL, failed_logins = 0 WHERE id = ?').run(Number(req.params.id));
  req.auditInfo = { targetId: u.email, summary: `Unlocked ${u.email}` };
  res.json({ ok: true });
});
admin.post('/users/:id/mfa-reset', requireAdmin, (req, res) => {
  const id = Number(req.params.id), u = db.prepare('SELECT email, is_master FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (u.is_master && !req.user.is_master) return res.status(403).json({ error: 'The master administrator account can only be changed by its owner.' });
  mfaDisable(id); db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  req.auditInfo = { targetId: u.email, summary: `Reset two-step verification for ${u.email} (signed out; set up again at next sign-in)` };
  res.json({ ok: true });
});
admin.delete('/users/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
  if (db.prepare('SELECT is_master FROM users WHERE id = ?').get(id)?.is_master) return res.status(403).json({ error: 'The master administrator account cannot be deleted.' });
  { const t = db.prepare('SELECT email, role FROM users WHERE id = ?').get(id); req.auditInfo = { targetId: t?.email, summary: `Deleted user ${t?.email} (${t?.role})` }; }
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

/* ---------------- Admin: security audit log & system log (Administrators / Master only) ---------------- */
admin.get('/audit', requireAdmin, (req, res) => {
  const rows = queryAudit(req.query);
  if (req.query.first === '1') audit(req, { category: 'security', action: 'audit.view', summary: 'Viewed the security audit log' });
  res.json(rows);
});
admin.get('/audit/verify', requireAdmin, (req, res) => {
  const r = verifyChain();
  audit(req, { category: 'security', action: 'audit.verify', outcome: r.ok ? 'success' : 'failure', summary: r.ok ? `Integrity check passed (${r.checked} entries)` : `Integrity check FAILED at entry #${r.brokenAt}` });
  if (!r.ok) syslog('error', 'audit', 'Audit log integrity check failed', r);
  res.json(r);
});
admin.get('/audit.csv', requireAdmin, (req, res) => {
  req.auditInfo = { summary: 'Exported the security audit log (CSV)' };
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="delaplex-audit-log.csv"');
  res.send(csv(queryAudit({ ...req.query, limit: 5000 })));
});
admin.get('/system-log', requireAdmin, (req, res) => res.json(querySystem(req.query)));

/* ---------------- Admin: email (SMTP) settings ---------------- */
admin.get('/mail-settings', requireAdmin, (req, res) => res.json(getMailSettings()));
admin.put('/mail-settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  req.auditInfo = { targetId: 'mail', summary: 'Updated email settings' + (b.password ? ' — SMTP password changed' : '') + (b.clearPassword ? ' — SMTP password cleared' : '') + (b.clientSecret ? ' — Microsoft 365 client secret changed' : ''), details: { enabled: !!b.enabled, method: b.method, tenantId: b.tenantId, clientId: b.clientId, clientSecretChanged: !!b.clientSecret, host: b.host, port: b.port, security: b.security, username: b.username, fromEmail: b.fromEmail, passwordChanged: !!b.password, leadRecipients: b.leadRecipients } };
  try { res.json(saveMailSettings(req.body || {}, req.user.email)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
admin.post('/mail-settings/verify', requireAdmin, async (req, res) => {
  try { res.json({ ok: true, message: await verifySmtp() }); }
  catch (e) { res.status(e.status || 502).json({ error: (getMailSettings().method === 'graph' ? 'Microsoft 365 check failed: ' : 'SMTP connection failed: ') + e.message }); }
});
admin.post('/mail-settings/test', requireAdmin, async (req, res) => {
  const to = str(req.body?.to, 200) || req.user.email;
  if (!EMAIL.test(to)) return res.status(400).json({ error: 'Enter a valid recipient.' });
  try { const r = await testEmail(req, to, req.user.email); res.json({ ok: true, ...r, configured: mailConfigured() }); }
  catch (e) { res.status(502).json({ error: 'Sending failed: ' + e.message }); }
});
admin.get('/mail-log', requireAdmin, (req, res) => res.json(mailLog(300)));

app.use('/api/admin', admin);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

/* ---------------- Static files ---------------- */
app.use('/uploads', express.static(config.uploadsDir, { maxAge: '7d', setHeaders: res => res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox") }));
/* ---------------- SEO: landing pages as real URLs, sitemap and robots.txt ---------------- */
// The region used for each language's address (?r=…) in hreflang links and the sitemap.
const LANG_REGIONS = [['en', 'us-en'], ['de', 'de-de'], ['fr', 'fr-fr'], ['es', 'es-es'], ['ja', 'jp-ja']];
const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const origin = req => config.siteUrl || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.headers.host}`;
let indexHtml = null;
const rawIndex = () => (indexHtml ??= fs.existsSync(path.join(config.distDir, 'index.html')) ? fs.readFileSync(path.join(config.distDir, 'index.html'), 'utf8') : null);
// Site-ownership <meta> tags (Search Console, Bing) from Tracking & analytics.
const siteIndex = () => { const html = rawIndex(), meta = verificationMeta(); return html && meta ? html.replace('</head>', '  ' + meta + '\n</head>') : html; };
// The page is rendered by the site's JavaScript; the server adds the title, description, canonical address, link-preview
// tags and structured data, plus the headline and summary as plain HTML for crawlers that don't run JavaScript.
// Sitemaps: /sitemap.xml lists one child sitemap per region (/{region}/sitemap.xml) and one for the landing pages.
app.get('/sitemap.xml', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').send(sitemapIndex(origin(req), [origin(req) + '/solutions/sitemap.xml']));
});
app.get('/solutions/sitemap.xml', (req, res) => {
  const base = origin(req);
  const urls = sitemapPages();
  // Language versions (hreflang) are in each landing page's head, so the sitemap stays plain XML.
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(base + u.path)}</loc>${u.updated ? `<lastmod>${u.updated}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`);
});
app.get('/:locale/sitemap.xml', (req, res, next) => {
  const xml = regionSitemap(origin(req), req.params.locale);
  if (!xml) return next();
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').send(xml);
});
app.get(['/solutions/:slug', '/solutions/:slug/'], (req, res, next) => {
  const slug = String(req.params.slug);
  if (slug !== slug.toLowerCase() || req.path.endsWith('/')) return res.redirect(301, LP_PREFIX + slug.toLowerCase() + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
  const html = siteIndex();
  if (!html) return next(); // development: Vite serves the page
  // ?r=jp-ja: the page in that region's language (links in campaigns); otherwise English.
  const regionE = /^[a-z]{2,6}-[a-z]{2}$/.test(req.query.r || '') ? entries.get('regions', req.query.r) : null;
  const lang = regionE?.data?.lang && regionE.status === 'published' ? regionE.data.lang : BASE_LANG;
  const page = landingPage(slug, { lang, preview: req.query.preview === '1' && !!currentUser(req) });
  res.setHeader('Cache-Control', 'no-cache');
  if (!page) {
    return res.status(404).send(html.replace('</head>', '  <meta name="robots" content="noindex">\n</head>'));
  }
  const base = origin(req), url = base + LP_PREFIX + page.id + (regionE && lang !== BASE_LANG ? '?r=' + regionE.id : ''), img = page.seo.image ? (page.seo.image.startsWith('http') ? page.seo.image : base + page.seo.image) : '';
  const ld = { '@context': 'https://schema.org', '@type': 'WebPage', name: page.seo.title, description: page.seo.description, url,
    publisher: { '@type': 'Organization', name: 'Delaplex', url: base, logo: base + '/assets/logo.png' },
    ...(page.service ? { about: { '@type': 'Service', name: page.service.name, provider: { '@type': 'Organization', name: 'Delaplex' } } } : {}),
    ...(page.faq.length ? { mainEntity: page.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) } : {}) };
  const head = [
    `<title>${esc(page.seo.title)}</title>`,
    `<meta name="description" content="${esc(page.seo.description)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    // One address per language (hreflang), and the English page as the default.
    ...LANG_REGIONS.map(([l, r]) => `<link rel="alternate" hreflang="${l}" href="${esc(base + LP_PREFIX + page.id + (l === BASE_LANG ? '' : '?r=' + r))}">`),
    `<link rel="alternate" hreflang="x-default" href="${esc(base + LP_PREFIX + page.id)}">`,
    `<meta name="robots" content="${page.seo.noindex || !page.live ? 'noindex, follow' : 'index, follow'}">`,
    `<meta property="og:type" content="website">`, `<meta property="og:site_name" content="Delaplex">`,
    `<meta property="og:title" content="${esc(page.seo.title)}">`, `<meta property="og:description" content="${esc(page.seo.description)}">`, `<meta property="og:url" content="${esc(url)}">`,
    ...(img ? [`<meta property="og:image" content="${esc(img)}">`, `<meta name="twitter:image" content="${esc(img)}">`] : []),
    `<meta name="twitter:card" content="summary_large_image">`,
    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`
  ].join('\n  ');
  const body = `<main><h1>${esc(page.headline)}</h1><p>${esc(page.subheadline)}</p><ul>${page.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>${page.benefits.map(b => `<h2>${esc(b.title)}</h2><p>${esc(b.desc || '')}</p>`).join('')}</main>`;
  res.send(html.replace('<html lang="en">', `<html lang="${lang}">`).replace(/<title>[\s\S]*?<\/title>\s*/, '').replace(/<meta name="description"[^>]*>\s*/, '').replace('</head>', '  ' + head + '\n</head>').replace('<div id="root"></div>', `<div id="root">${body}</div>`));
});
// Short, printable address used in PDFs and emails: delaplex.com/contact → the contact page (keeps ?topic=…).
app.get(['/contact', '/contact/'], (req, res) => {
  const topic = /^[a-z0-9-]{1,60}$/.test(req.query.topic || '') ? '?topic=' + req.query.topic : '';
  res.redirect(301, '/' + defaultLocale() + '/contact' + topic);
});
app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /api/site\nAllow: /api/legal/\nAllow: /api/lp/\nAllow: /api/seo\nDisallow: /admin\nDisallow: /api/\nAllow: /\n\nSitemap: ${origin(req)}/sitemap.xml\n`));

const SOLUTIONS_JS = fs.existsSync(path.join(config.distDir, 'assets')) ? fs.readdirSync(path.join(config.distDir, 'assets')).find(f => /^solutions-[0-9a-f]{8}\.js$/.test(f)) || '' : '';
if (fs.existsSync(config.distDir)) {
  app.use(express.static(config.distDir, { index: false, maxAge: '1h' }));
  app.get(['/admin', '/admin/{*rest}'], (req, res) => res.sendFile(path.join(config.distDir, 'admin', 'index.html')));
  app.get('/{*rest}', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const solOn = solutionsOn(req), sol = solOn && matchSolution(req.path);
    // Preview host: the Solutions script is added to every page (the menu links to it without a page reload).
    const withSol = h => solOn && SOLUTIONS_JS ? h.replace('</head>', `  <script type="module" src="/assets/${SOLUTIONS_JS}"></script>\n</head>`) : h;
    if (sol) {
      const html = siteIndex();
      return res.type('html').send(withSol(html.replace('<html lang="en">', `<html lang="${sol.locale.split('-')[1]}">`).replace(/<title>[\s\S]*?<\/title>\s*/, '').replace(/<meta name="description"[^>]*>\s*/, '').replace('</head>', '  ' + solutionHead(`https://${hostOf(req)}`, sol).join('\n  ') + '\n</head>')));
    }
    const page = resolvePath(req.path);
    if (page.status === 301) return res.redirect(301, page.location + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
    const html0 = siteIndex(), html = html0 && withSol(html0);
    if (page.status !== 200) return res.status(404).type('html').send(html.replace('</head>', '  <meta name="robots" content="noindex">\n</head>'));
    const lang = page.locale ? page.locale.split('-')[1] : 'en';
    res.type('html').send(html.replace('<html lang="en">', `<html lang="${lang}">`).replace(/<title>[\s\S]*?<\/title>\s*/, '').replace(/<meta name="description"[^>]*>\s*/, '').replace('</head>', '  ' + headTags(origin(req), page).join('\n  ') + '\n</head>'));
  });
} else if (config.production) {
  console.warn('dist/ not found — run `npm run build` first.');
}

// Errors (including upload validation) as JSON
app.use((err, req, res, next) => {
  const status = err.status || (err instanceof multer.MulterError ? 400 : 500);
  if (status === 500) { console.error(err); syslog('error', 'api', err.message, { path: req.originalUrl, method: req.method, requestId: req.requestId, stack: String(err.stack || '').split('\n').slice(0, 5) }); }
  // Never echo parser or internal messages (they can reveal implementation details).
  const message = status >= 500 ? 'Server error' : err.type === 'entity.parse.failed' ? 'Invalid request.' : err.type === 'entity.too.large' ? 'Request too large.' : err.message;
  res.status(status).json({ error: message });
});

// Website assistant: delete conversations past the retention period, at start and daily.
purgeChats(); setInterval(() => purgeChats(), 24 * 3600e3).unref();

const server = app.listen(config.port, config.host, err => {
  if (err) { console.error(`[api] cannot listen on ${config.host}:${config.port} — ${err.code === 'EADDRINUSE' ? 'the port is already in use' : err.message}`); process.exit(1); }
  syslog('info', 'server', `Server started on port ${config.port} (${config.production ? 'production' : 'development'})`, { node: process.version, pid: process.pid });
  console.log(`Delaplex CMS API on http://localhost:${config.port}${fs.existsSync(config.distDir) && config.production ? ' (serving built site)' : ''}`);
});
