// Every email the site and CMS send. All go through mailer.sendMail (CMS SMTP settings) and are logged.
import { sendMail, renderEmail, mailSetting, REGION_ROUTED_KINDS } from './mailer.js';
import { entries, db } from './db.js';
import { config } from './config.js';
import { insightDownload, signedDownloadPath, PDF_TYPES, assessmentReportPdf, signedAssessmentPath } from './pdf.js';
import { getAssessment } from './assessments.js';

export function siteBase(req) {
  // Links in emails use the configured site address; the request's Host is only used when none is set
  // (and is checked against ALLOWED_HOSTS / SITE_URL by the host guard in production).
  const configured = mailSetting('siteUrl') || config.siteUrl;
  if (configured) return configured;
  const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'localhost:4000';
  return `${proto}://${host}`;
}
const KIND_LABEL = { contact: 'Contact request', service: 'Service enquiry', download: 'Download request', 'ai-readiness': 'AI readiness check', careers: 'Careers enquiry', chatbot: 'Website assistant chat' };
const fire = p => p.catch(e => console.error('[mail]', e.message)); // never block or fail a visitor request on email

/* ----- Notification log: every email triggered by a form is recorded on the lead / event request ----- */
const outcome = r => r?.delivered ? 'sent' : r?.outbox ? 'saved to outbox (SMTP not configured)' : r?.skipped ? 'skipped (no recipient)' : r?.error ? 'failed: ' + r.error : 'not sent';
async function track(log, what, to, promise) {
  const entry = { what, to: [].concat(to || []).join(', '), at: new Date().toISOString() };
  try { entry.status = outcome(await promise); } catch (e) { entry.status = 'failed: ' + e.message; }
  log.push(entry);
}
export function recordNotifications(table, id, log) {
  if (!id || !['leads', 'event_requests'].includes(table)) return;
  try { db.prepare(`UPDATE ${table} SET notifications = ? WHERE id = ?`).run(JSON.stringify(log), id); } catch (e) { console.error('[notify] log failed', e.message); }
}
/** Team recipients for a form type: its own list in Email settings, else the sales recipients for the
    visitor's region (sales enquiries only), else the general lead recipients. */
export function teamFor(kind, region) {
  const routes = mailSetting('routes') || {};
  if (routes[kind]?.length) return routes[kind];
  if (REGION_ROUTED_KINDS.includes(kind)) {
    const byRegion = mailSetting('regionRecipients') || {};
    const list = byRegion[region]?.length ? byRegion[region] : byRegion['global-en'];
    if (list?.length) return list;
  }
  return mailSetting('leadRecipients') || [];
}
/** "Where it came from" rows for team alerts. */
export function sourceRows(ctx = {}) {
  const utm = ctx.utm && typeof ctx.utm === 'object' ? Object.entries(ctx.utm).map(([k, v]) => `${k.replace('utm_', '')}=${v}`).join(', ') : '';
  return [['Button / CTA', ctx.cta], ['Submitted on', [ctx.pageTitle, ctx.page].filter(Boolean).join(' | ')], ['Came from', ctx.referrer], ['First page this visit', ctx.landing], ['Campaign', utm]].filter(([, v]) => v);
}

/* ----- Leads: team alert + visitor confirmation ----- */
export async function notifyLead(req, lead) {
  const log = [], jobs = [];
  const base = siteBase(req);
  const name = [lead.firstName, lead.lastName].filter(Boolean).join(' ');
  const insight = lead.insight ? entries.get('insights', lead.insight)?.data : null;
  const notify = mailSetting('notify') || {};
  // Service enquiries go to the practice team set on the service, else the “Service enquiries” recipients.
  const team = lead.service?.team?.length ? lead.service.team : teamFor(lead.kind, lead.region);

  if (notify[lead.kind] && team.length) {
    const { html, text } = renderEmail({
      heading: `New ${(KIND_LABEL[lead.kind] || 'lead').toLowerCase()}${lead.service?.name ? ': ' + lead.service.name : ''}${lead.company ? ' (' + lead.company + ')' : ''}`,
      paragraphs: ['A visitor submitted a form on the Delaplex website.'],
      rows: [['Name', name], ['Job title', lead.jobTitle], ['Email', lead.email], ['Phone', lead.phone], ['Company', lead.company], ['Country', lead.country], ['Region', lead.region],
        ...(lead.service ? [['Service', lead.service.name], ['Interested in', (lead.service.interests || []).join(', ')], ['Timeline', lead.service.timeline]] : [['Topic', lead.topic]]),
        ['Landing page', lead.landingPage], ['Campaign', lead.campaign], ...(insight ? [['Resource', insight.title]] : []), ['Message', lead.message], ...sourceRows(lead.context || { page: lead.source })].filter(([, v]) => v),
      button: { label: 'Open in CMS', url: `${base}/admin/#/leads` }
    });
    jobs.push(track(log, 'Team alert', team, sendMail({ to: team, subject: `[Website] ${lead.campaign ? 'Campaign ' : ''}${KIND_LABEL[lead.kind] || 'Lead'}${lead.service?.name ? ' (' + lead.service.name + ')' : ''}: ${name || lead.email}${lead.company ? ' (' + lead.company + ')' : ''}`, html, text, replyTo: lead.email, kind: 'lead-alert' })));
  } else log.push({ what: 'Team alert', to: team.join(', '), status: !notify[lead.kind] ? 'not sent — turned off in Email settings' : 'not sent — no recipients in Email settings', at: new Date().toISOString() });

  if (lead.kind === 'chatbot') { /* no confirmation: the visitor is chatting; sales follow up on request (handover) */ }
  else if (mailSetting('visitorConfirmations')) {
    let mail = null;
    if (lead.kind === 'download' && insight && PDF_TYPES.includes(insight.type)) {
      // White papers and reports: the branded PDF (uploaded, or generated from the CMS content) goes out as an attachment.
      jobs.push(track(log, 'Visitor email with PDF', lead.email, sendDownload(base, lead, insight)));
    } else if (lead.kind === 'ai-readiness' && lead.assessmentId) {
      jobs.push(track(log, 'Visitor email with readiness report', lead.email, sendAssessmentReport(base, lead)));
    } else if (lead.kind === 'ai-readiness') {
      mail = renderEmail({
        heading: 'Your AI readiness results',
        paragraphs: [`Hello ${lead.firstName || ''},`.trim(), 'Thank you for completing the Delaplex AI readiness check. A specialist will review your answers and follow up with a tailored roadmap.'],
        rows: lead.message ? [['Your results', lead.message]] : [],
        button: { label: 'Explore AI & machine learning', url: `${base}/${lead.region || 'us-en'}/services/digital-engineering/ai-ml` }
      });
      mail.subject = 'Your Delaplex AI readiness results';
    } else {
      mail = renderEmail({
        heading: 'Thank you for contacting Delaplex',
        paragraphs: [`Hello ${lead.firstName || ''},`.trim(), 'We have received your request. A Delaplex specialist will be in touch within one business day.'],
        rows: [lead.service?.name ? ['Service', lead.service.name] : ['Topic', lead.topic], ...(lead.service?.interests?.length ? [['Interested in', lead.service.interests.join(', ')]] : []), ['Your message', lead.message]].filter(([, v]) => v),
        button: { label: 'Explore our insights', url: `${base}/${lead.region || 'us-en'}/insights` }
      });
      mail.subject = 'We received your request | Delaplex';
    }
    if (mail) jobs.push(track(log, 'Visitor confirmation', lead.email, sendMail({ to: lead.email, subject: mail.subject, html: mail.html, text: mail.text, kind: 'visitor-confirmation' })));
  } else log.push({ what: 'Visitor confirmation', to: lead.email, status: 'not sent — visitor confirmations are off', at: new Date().toISOString() });
  await Promise.all(jobs);
  recordNotifications('leads', lead.id, log);
  return log;
}

async function sendDownload(base, lead, insight) {
  const typeName = insight.type === 'report' ? 'report' : 'white paper';
  let dl = null;
  try { dl = await insightDownload(insight.id, { base }); } catch (e) { console.error('[pdf] generation failed:', e.message); }
  const attachments = dl?.buffer ? [{ filename: dl.filename, content: dl.buffer, contentType: 'application/pdf' }] : dl?.file ? [{ filename: dl.filename, path: dl.file, contentType: 'application/pdf' }] : [];
  const link = dl?.url || (dl ? base + signedDownloadPath(insight.id) : `${base}/${lead.region || 'us-en'}/insights/${insight.id}`);
  const mail = renderEmail({
    heading: `Your ${typeName}: ${insight.title}`,
    paragraphs: [`Hello ${lead.firstName || ''},`.trim(),
      attachments.length ? `Thank you for your interest. Your copy of the ${typeName} is attached to this email as a PDF.` : `Thank you for your interest. You can download the ${typeName} with the button below.`,
      insight.summary || '',
      'Want to discuss how this applies to your operation? Reply to this email or book a free strategy call with a Delaplex specialist.'].filter(Boolean),
    rows: (insight.inside || []).length ? [['What’s inside', insight.inside.join('\n')]] : [],
    button: { label: attachments.length ? 'Download again' : 'Download PDF', url: link },
    footer: 'Delaplex · Connecting technology, people and operations · The download link expires in 14 days.'
  });
  return sendMail({ to: lead.email, subject: `Your ${typeName}: ${insight.title}`, html: mail.html, text: mail.text, attachments, kind: 'download' });
}

async function sendAssessmentReport(base, lead) {
  const rec = getAssessment(lead.assessmentId);
  if (!rec) return;
  let pdf = null, paper = null, paperPdf = null;
  try { pdf = await assessmentReportPdf(rec, { base }); } catch (e) { console.error('[pdf] assessment report failed:', e.message); }
  if (rec.insight) {
    paper = entries.get('insights', rec.insight)?.data || null;
    try { paperPdf = paper && await insightDownload(rec.insight, { base }); } catch (e) { console.error('[pdf] white paper failed:', e.message); }
  }
  const typeName = paper?.type === 'report' ? 'report' : 'white paper';
  const attachments = [
    ...(pdf ? [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }] : []),
    ...(paperPdf?.buffer ? [{ filename: paperPdf.filename, content: paperPdf.buffer, contentType: 'application/pdf' }] : paperPdf?.file ? [{ filename: paperPdf.filename, path: paperPdf.file, contentType: 'application/pdf' }] : [])
  ];
  const mail = renderEmail({
    heading: `Your AI readiness score: ${Number(rec.total).toFixed(1)} / 5 (${rec.level})`,
    paragraphs: [`Hello ${lead.firstName || ''},`.trim(),
      `Thank you for completing the Delaplex AI readiness assessment${rec.company ? ' for ' + rec.company : ''}. ${pdf ? 'Your personalized report is attached as a PDF' : 'Your personalized report is ready'}. It includes your score breakdown, what each dimension means, your priority focus areas and a 12-month roadmap.`,
      ...(paper ? [`As promised, we have ${paperPdf ? 'also attached' : 'included a link to'} our ${typeName} “${paper.title}”, which explains how to act on these results.`] : []),
      'The best next step is a free 30-minute AI strategy call: a Delaplex specialist will walk through your results with you and recommend the first moves that will make the biggest difference.'],
    button: { label: 'Book my free strategy call', url: `${base}/${lead.region || 'us-en'}/contact?topic=ai-ml` },
    rows: [['Your report', `${base}${signedAssessmentPath(rec.id)}`], ...(paper ? [[`The ${typeName}`, paperPdf?.url || `${base}${signedDownloadPath(rec.insight)}`]] : [])],
    footer: 'Delaplex · Connecting technology, people and operations · The report link expires in 30 days.'
  });
  return sendMail({ to: lead.email, subject: `Your AI readiness report${paper ? ' + ' + typeName : ''}: ${Number(rec.total).toFixed(1)}/5 (${rec.level})`, html: mail.html, text: mail.text,
    attachments, kind: 'ai-assessment' });
}

/* ----- Event meeting requests: the event's own team + a confirmation to the requester ----- */
export async function notifyEventRequest(req, r, event) {
  const log = [], jobs = [], base = siteBase(req);
  const name = [r.firstName, r.lastName].filter(Boolean).join(' ');
  const team = (event.notifyEmails || []).length ? event.notifyEmails : teamFor('event', r.region);
  const notify = mailSetting('notify') || {};
  const when = [r.preferredDay, r.preferredTime].filter(Boolean).join(' · ');
  if (team.length && (event.notifyEmails?.length || notify.event !== false)) {
    const { html, text } = renderEmail({
      heading: `Meeting request: ${event.title}`,
      paragraphs: [`${name || r.email}${r.company ? ' (' + r.company + ')' : ''} would like to meet at ${event.title}.`],
      rows: [['Name', name], ['Job title', r.jobTitle], ['Company', r.company], ['Email', r.email], ['Phone', r.phone], ['Country', r.country],
        ['Event', [event.title, event.date, event.loc].filter(Boolean).join(' · ')], ['Preferred time', when], ['Topic', r.topic], ['Message', r.message], ...sourceRows(r.ctx)].filter(([, v]) => v),
      button: { label: 'Open event requests in the CMS', url: `${base}/admin/#/event-requests?event=${encodeURIComponent(event.id)}` }
    });
    jobs.push(track(log, 'Event team alert', team, sendMail({ to: team, subject: `[Event] Meeting request: ${name || r.email}${r.company ? ' (' + r.company + ')' : ''}, ${event.title}`, html, text, replyTo: r.email, kind: 'event-alert' })));
  } else log.push({ what: 'Event team alert', to: '', status: team.length ? 'not sent — turned off in Email settings' : 'not sent — add recipients to the event (or Email settings)', at: new Date().toISOString() });
  if (mailSetting('visitorConfirmations') && event.sendConfirmation !== false) {
    const { html, text } = renderEmail({
      heading: `Your meeting request: ${event.title}`,
      paragraphs: [`Hello ${r.firstName || ''},`.trim(), event.confirmation || `Thank you for your request to meet the Delaplex team at ${event.title}. We will confirm a time with you shortly.`],
      rows: [['Event', event.title], ['Date', event.date], ['Location', [event.venue, event.loc].filter(Boolean).join(', ')], ['Your preferred time', when], ['Topic', r.topic]].filter(([, v]) => v),
      button: { label: 'Event details', url: `${base}/${r.region || 'us-en'}/events/${event.id}` }
    });
    jobs.push(track(log, 'Requester confirmation', r.email, sendMail({ to: r.email, subject: `Your meeting request: ${event.title}`, html, text, kind: 'event-confirmation' })));
  } else log.push({ what: 'Requester confirmation', to: r.email, status: 'not sent — confirmations are off', at: new Date().toISOString() });
  await Promise.all(jobs);
  recordNotifications('event_requests', r.id, log);
  return log;
}

/* ----- Newsletter ----- */
export function notifySubscriber(req, email, region) {
  const base = siteBase(req);
  if (mailSetting('visitorConfirmations')) {
    const { html, text } = renderEmail({
      heading: 'Welcome to Delaplex insights',
      paragraphs: ['Thanks for subscribing. You will receive our monthly briefing for operations and technology leaders, with case studies, research and events. No spam.', 'You can unsubscribe at any time by replying to this email.'],
      button: { label: 'Read the latest insights', url: `${base}/${region || 'us-en'}/insights` }
    });
    fire(sendMail({ to: email, subject: 'Welcome to Delaplex insights', html, text, kind: 'subscriber-welcome' }));
  }
  const team = teamFor('subscriber', region);
  if ((mailSetting('notify') || {}).subscriber && team.length) {
    const { html, text } = renderEmail({ heading: 'New newsletter subscriber', rows: [['Email', email], ['Region', region]], button: { label: 'View subscribers', url: `${base}/admin/#/subscribers` } });
    fire(sendMail({ to: team, subject: `[Website] New subscriber: ${email}`, html, text, kind: 'subscriber-alert' }));
  }
}

/* ----- CMS accounts ----- */
export function activationEmail(req, user, code, roleLabel) {
  const link = `${siteBase(req)}/admin/#/activate?email=${encodeURIComponent(user.email)}`;
  const { html, text } = renderEmail({
    heading: 'Activate your Delaplex CMS account',
    paragraphs: [`Hello ${user.name},`, `An account has been created for you on the Delaplex website CMS (${roleLabel}). Use the code below to activate it and choose your password.`],
    rows: [['Activation code', code], ['Expires in', `${config.otpMinutes} minutes`]],
    button: { label: 'Activate account', url: link },
    footer: 'If you were not expecting this email, you can ignore it.'
  });
  return sendMail({ to: user.email, subject: 'Activate your Delaplex CMS account', html, text, kind: 'account-activation' });
}

export function passwordChangedEmail(req, user, byAdmin) {
  if (mailSetting('accountEmails') === false) return;
  const { html, text } = renderEmail({
    heading: 'Your CMS password was changed',
    paragraphs: [`Hello ${user.name},`, byAdmin ? 'An administrator reset the password for your Delaplex CMS account.' : 'The password for your Delaplex CMS account was just changed.', 'If you did not expect this, contact your administrator immediately.'],
    rows: [['Account', user.email], ['Time', new Date().toUTCString()]],
    button: { label: 'Sign in', url: `${siteBase(req)}/admin/` }
  });
  fire(sendMail({ to: user.email, subject: 'Your Delaplex CMS password was changed', html, text, kind: 'account-security' }));
}

export function testEmail(req, to, by) {
  const { html, text } = renderEmail({
    heading: 'SMTP test successful',
    paragraphs: ['This test email from the Delaplex CMS confirms that the email settings work.'],
    rows: [['Sent by', by], ['Time', new Date().toUTCString()]],
    button: { label: 'Open email settings', url: `${siteBase(req)}/admin/#/email` }
  });
  return sendMail({ to, subject: 'Delaplex CMS — test email', html, text, kind: 'test', throwOnError: true });
}
