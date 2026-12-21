// Branded PDF downloads for white papers and reports.
//
// A PDF uploaded in the CMS ("Download file") is used as-is. Otherwise the PDF is generated from the insight's
// content with the Delaplex template: dark cover with the cover image, contents page, body set in the site's
// typefaces (Urbanist / Manrope / JetBrains Mono) with cyan accents, page headers and numbered footers, and an
// "About Delaplex" back page. Generated files are cached in data/pdf-cache/, keyed by a hash of the content, so a
// CMS edit produces a fresh PDF on the next request.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import { entries } from './db.js';
import { config, ROOT } from './config.js';
import { hmac } from './secret.js';
import { INSIGHT_TYPES } from '../shared/schema.js';

const TEMPLATE_VERSION = 9;            // bump to regenerate every cached PDF after a template change
export const PDF_TYPES = ['white-paper', 'report'];
const ASSETS = path.join(ROOT, 'server', 'assets');
const CACHE = path.join(path.dirname(config.dbFile), 'pdf-cache');
const C = { ink: '#0E141B', ink3: '#1B2531', cyan: '#00A8E2', blue: '#006098', slate: '#4A5562', text: '#2B3540', mute: '#7A8591', line: '#E2E6EA', mist: '#F3F5F7', white: '#FFFFFF' };
const FONTS = { display: 'Urbanist-800', title: 'Urbanist-700', semi: 'Urbanist-600', body: 'Manrope-400', medium: 'Manrope-600', bold: 'Manrope-700', mono: 'JetBrainsMono-500' };
const PW = 595.28, PH = 841.89, M = 56, W = PW - 2 * M, TOP = 92, BOTTOM = PH - 78;
const typeLabel = Object.fromEntries(INSIGHT_TYPES);

/* ---------- helpers ---------- */
const uploadFile = url => {
  const m = String(url || '').match(/^\/uploads\/([^/?#]+)$/);
  const f = m && path.join(config.uploadsDir, path.basename(m[1]));
  return f && fs.existsSync(f) ? f : null;
};
const imageFile = url => { const f = uploadFile(url); return f && /\.(jpe?g|png)$/i.test(f) ? f : null; };
const slugFile = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'download';
const plain = s => String(s || '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/(^|[^*])\*([^*]+)\*/g, '$1$2');
const fmtMonth = d => { const t = new Date(d); return isNaN(t) ? '' : t.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); };

function blocks(md) {
  return String(md || '').trim().split(/\n{2,}/).map(b => b.trim()).filter(Boolean).map(b => {
    if (b.startsWith('#### ')) return { t: 'h4', s: b.slice(5) };
    if (b.startsWith('### ')) return { t: 'h3', s: b.slice(4) };
    if (b.startsWith('## ')) return { t: 'h2', s: b.slice(3) };
    if (b.startsWith('> ')) return { t: 'quote', s: b.replace(/^> ?/gm, '') };
    const img = b.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/); if (img) return { t: 'img', s: img[2], alt: img[1] };
    if (/^\d+[.)] /.test(b)) return { t: 'ol', items: b.split('\n').map(l => l.replace(/^\d+[.)] /, '')) };
    if (/^[-*] /.test(b)) return { t: 'ul', items: b.split('\n').map(l => l.replace(/^[-*] /, '')) };
    return { t: 'p', s: b.replace(/\n/g, ' ') };
  });
}


/* ---------- shared template parts ---------- */
function newDoc(info) {
  const doc = new PDFDocument({ size: 'A4', bufferPages: true, autoFirstPage: false, margins: { top: TOP, bottom: PH - BOTTOM, left: M, right: M }, info: { Author: 'Delaplex', Creator: 'Delaplex website CMS', ...info } });
  for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, path.join(ASSETS, 'fonts', file + '.ttf'));
  return doc;
}

// Dark back page: About Delaplex, the call to action (book a strategy call) and full contact details for the US and
// India offices, all from the CMS (About page, Contact page, Offices, footer certifications and social links).
function backPage(doc, ctx, cta = {}) {
  doc.addPage({ size: 'A4', margin: 0 });
  const ctaUrl = cta.url || ctx.contactUrl;
  doc.rect(0, 0, PW, PH).fill(C.ink);
  doc.rect(0, 0, PW, 5).fill(C.cyan);
  doc.image(path.join(ASSETS, 'logo-white.png'), M, 52, { width: 124 });
  doc.font('mono').fontSize(8).fillColor('#8E99A5').text(ctx.host.toUpperCase(), M, 66, { width: W, align: 'right', characterSpacing: 1.2, lineBreak: false, height: 20, link: ctx.base });

  // About
  doc.font('mono').fontSize(8.5).fillColor(C.cyan).text('ABOUT DELAPLEX', M, 136, { characterSpacing: 1.6 });
  doc.font('display').fontSize(21).fillColor(C.white).text(ctx.about.title, M, doc.y + 10, { width: W - 60 });
  if (ctx.about.paras[0]) doc.font('body').fontSize(10).fillColor('#C3CCD5').text(ctx.about.paras[0], M, doc.y + 10, { width: W - 40, lineGap: 3.4 });
  if (ctx.certs.length) doc.font('mono').fontSize(7.5).fillColor('#8E99A5').text(ctx.certs.join('   ·   ').toUpperCase(), M, doc.y + 14, { width: W, characterSpacing: 1 });

  // Call to action
  const ctaTitle = cta.title || 'Turn insight into a roadmap.';
  const ctaText = cta.text || 'Book a free 30-minute strategy call with a Delaplex specialist to review your goals and next steps.';
  const tw = W - 250;
  doc.font('display').fontSize(20); const th = doc.heightOfString(ctaTitle, { width: tw });
  doc.font('medium').fontSize(10); const xh = doc.heightOfString(ctaText, { width: tw, lineGap: 2.5 });
  const cy = doc.y + 24, ch = Math.max(118, 20 + 14 + 7 + th + 6 + xh + 20);
  doc.rect(M, cy, W, ch).fill(C.cyan);
  doc.font('mono').fontSize(8).fillColor(C.ink).text((cta.eyebrow || 'NEXT STEP · FREE · NO OBLIGATION').toUpperCase(), M + 24, cy + 20, { characterSpacing: 1.3 });
  doc.font('display').fontSize(20).fillColor(C.ink).text(ctaTitle, M + 24, doc.y + 7, { width: tw });
  doc.font('medium').fontSize(10).fillColor(C.ink3).text(ctaText, M + 24, doc.y + 6, { width: tw, lineGap: 2.5 });
  const bw = 176, bh = 36, bx = PW - M - bw - 20, by = cy + ch / 2 - bh / 2 - 8;
  doc.rect(bx, by, bw, bh).fill(C.ink);
  doc.font('bold').fontSize(10.5).fillColor(C.white).text(cta.button || 'Book a strategy call  →', bx, by + 12, { width: bw, align: 'center', lineBreak: false, height: 20 });
  doc.link(bx, by, bw, bh, ctaUrl);
  doc.font('medium').fontSize(9).fillColor(C.ink).text(ctaUrl.replace(/^https?:\/\//, '').replace(/\?.*$/, ''), bx - 20, by + bh + 8, { width: bw + 40, align: 'center', lineBreak: false, height: 16, link: ctaUrl });

  // Contact details: one column per office (US headquarters, India registered office).
  let y = cy + ch + 26;
  doc.rect(M, y, 36, 3).fill(C.cyan);
  doc.font('title').fontSize(15).fillColor(C.white).text('Contact Delaplex', M, y + 12);
  y = doc.y + 12;
  const colW = (W - 24) / 2;
  ctx.offices.slice(0, 2).forEach((o, i) => {
    const x = M + i * (colW + 24); let yy = y;
    doc.font('mono').fontSize(7.5).fillColor(C.cyan).text(`${o.country} · ${o.role}`.toUpperCase(), x, yy, { width: colW, characterSpacing: 1, lineBreak: false, height: 14 });
    yy += 14;
    if (o.entity) { doc.font('bold').fontSize(10).fillColor(C.white).text(o.entity, x, yy, { width: colW }); yy = doc.y + 2; }
    const addr = (o.lines || []).map(l => o.entity ? String(l).replace(new RegExp('^' + o.entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ',?\\s*'), '') : l).filter(Boolean);
    doc.font('body').fontSize(9).fillColor('#C3CCD5').text(addr.join(', ') + (o.country ? ', ' + o.country : ''), x, yy, { width: colW, lineGap: 2 });
    yy = doc.y + 6;
    for (const [k, v, link] of [['Phone', o.phone, o.phone && 'tel:' + o.phone.replace(/[^\d+]/g, '')], ['Email', o.email, o.email && 'mailto:' + o.email]]) {
      if (!v) continue;
      doc.font('mono').fontSize(7).fillColor('#8E99A5').text(k.toUpperCase(), x, yy + 1.5, { width: 46, characterSpacing: 0.8, lineBreak: false, height: 12 });
      doc.font('medium').fontSize(10).fillColor(C.white).text(v, x + 46, yy, { width: colW - 46, lineBreak: false, height: 14, link });
      yy += 16;
    }
  });
  // Direct lines (sales, support, compliance) from the Contact page.
  y = Math.max(doc.y, y + 100) + 8;
  doc.moveTo(M, y).lineTo(PW - M, y).lineWidth(0.5).strokeColor('#2A3542').stroke();
  y += 12;
  ctx.lines.slice(0, 6).forEach((l, i) => {
    const x = M + (i % 3) * (W / 3), yy = y + Math.floor(i / 3) * 28;
    if (yy + 26 > PH - 60) return; // never run into the footer
    const email = /@/.test(l.value);
    doc.font('mono').fontSize(6.8).fillColor('#8E99A5').text(String(l.label).toUpperCase(), x, yy, { width: W / 3 - 8, characterSpacing: 0.8, lineBreak: false, height: 12 });
    doc.font('medium').fontSize(9).fillColor(C.white).text(l.value, x, yy + 10, { width: W / 3 - 8, lineBreak: false, height: 14, link: email ? 'mailto:' + l.value : null });
  });

  // Footer: website, LinkedIn, copyright.
  doc.font('mono').fontSize(7.5).fillColor('#8E99A5').text([ctx.host, ctx.linkedin && 'linkedin.com/company/delaplex'].filter(Boolean).join('   ·   ').toUpperCase(), M, PH - 50, { width: W * 0.64, characterSpacing: 1, lineBreak: false, height: 14, link: ctx.base });
  doc.text(`© ${new Date().getFullYear()} DELAPLEX, INC.`, M + W * 0.64, PH - 50, { width: W * 0.36, align: 'right', characterSpacing: 1, lineBreak: false, height: 14 });
}

// Logo + title header and label + contact + page-number footer on every page except the first and last.
function pageChrome(doc, label, title) {
  const range = doc.bufferedPageRange(), total = range.count;
  const contact = doc._dpContact || '';
  for (let i = 1; i < total - 1; i++) {
    doc.switchToPage(i);
    const keep = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.image(path.join(ASSETS, 'logo.png'), M, 32, { height: 20 });
    // Title in the header, shortened at a word with "…" so it always fits on one line.
    doc.font('mono').fontSize(7.5);
    let t = plain(title).toUpperCase(); const room = W - 130;
    if (doc.widthOfString(t, { characterSpacing: 0.8 }) > room) { while (t.length > 10 && doc.widthOfString(t + '…', { characterSpacing: 0.8 }) > room) t = t.replace(/\s*\S+$/, ''); t += '…'; }
    doc.fillColor(C.mute).text(t, M + 120, 39, { width: W - 120, align: 'right', characterSpacing: 0.8, lineBreak: false, height: 14 });
    doc.moveTo(M, 64).lineTo(PW - M, 64).lineWidth(0.5).strokeColor(C.line).stroke();
    doc.moveTo(M, PH - 52).lineTo(PW - M, PH - 52).lineWidth(0.5).strokeColor(C.line).stroke();
    // Footer: Delaplex contact details on the left, document type and page number on the right.
    if (contact) doc.font('medium').fontSize(7.5).fillColor(C.blue).text(contact, M, PH - 40.5, { width: W * 0.62, lineBreak: false, height: 14, link: doc._dpBase });
    else doc.font('mono').fontSize(7).fillColor(C.mute).text('DELAPLEX', M, PH - 40, { characterSpacing: 1, lineBreak: false, height: 14 });
    doc.font('mono').fontSize(7).fillColor(C.mute).text(`${label.toUpperCase()}  ·  ${i + 1} / ${total}`, M, PH - 40, { width: W, align: 'right', characterSpacing: 1, lineBreak: false, height: 14 });
    doc.page.margins.bottom = keep;
  }
}

/* ---------- document ---------- */
function render(ins, ctx) {
  const doc = newDoc({ Title: ins.title, Subject: ins.summary || '', Keywords: (ins.caps || []).join(', ') });
  const label = typeLabel[ins.type] || 'Insight';

  // Inline **bold** and [links](url) within one paragraph.
  function rich(text, { font = 'body', bold = 'bold', size = 10.5, color = C.text, width = W, x, lineGap = 4.2 } = {}) {
    const parts = []; const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g; let last = 0, m;
    const s = String(text).replace(/(^|[^*])\*([^*]+)\*/g, '$1$2');
    while ((m = re.exec(s))) { if (m.index > last) parts.push({ s: s.slice(last, m.index) }); parts.push(m[1] ? { s: m[1], b: true } : { s: m[2], link: m[3] }); last = re.lastIndex; }
    if (last < s.length) parts.push({ s: s.slice(last) });
    if (!parts.length) return;
    const startX = x ?? doc.x;
    parts.forEach((p, i) => {
      const link = p.link && (/^https?:/.test(p.link) ? p.link : ctx.base + p.link);
      doc.font(p.b ? bold : font).fontSize(size).fillColor(link ? C.blue : color);
      const opts = { width, lineGap, continued: i < parts.length - 1, link: link || null, underline: !!link };
      if (i === 0) doc.text(p.s, startX, doc.y, opts); else doc.text(p.s, opts);
    });
  }
  const room = h => { if (doc.y + h > BOTTOM) doc.addPage(); };
  const gap = h => { doc.y += h; };

  /* Cover */
  doc.addPage({ size: 'A4', margin: 0 });
  doc.rect(0, 0, PW, PH).fill(C.ink);
  const coverH = PH * 0.5, cover = imageFile(ins.img);
  if (cover) {
    try { doc.save(); doc.rect(0, 0, PW, coverH).clip(); doc.image(cover, 0, 0, { cover: [PW, coverH], align: 'center', valign: 'center' }); doc.restore(); } catch { /* unreadable image */ }
    doc.save().fillOpacity(0.55).rect(0, 0, PW, coverH).fill(C.ink).restore();
  }
  doc.rect(0, coverH, PW, 5).fill(C.cyan);
  doc.image(path.join(ASSETS, 'logo-white.png'), M, 44, { width: 118 });
  let y = coverH + 46;
  doc.font('mono').fontSize(9).fillColor(C.cyan).text(label.toUpperCase(), M, y, { characterSpacing: 1.6 });
  y = doc.y + 14;
  doc.font('display').fontSize(ins.title.length > 70 ? 27 : 31).fillColor(C.white).text(ins.title, M, y, { width: W - 20, lineGap: -1 });
  if (ins.summary) { doc.font('body').fontSize(12).fillColor('#C3CCD5').text(plain(ins.summary), M, doc.y + 16, { width: W - 40, lineGap: 4 }); }
  doc.moveTo(M, PH - 92).lineTo(PW - M, PH - 92).lineWidth(0.6).strokeColor('#2A3542').stroke();
  const meta = [fmtMonth(ins.date), ctx.pages ? `${ctx.pages} pages` : '', ctx.host].filter(Boolean).join('   ·   ');
  doc.font('mono').fontSize(8).fillColor('#8E99A5').text(meta.toUpperCase(), M, PH - 76, { width: W, characterSpacing: 1, lineBreak: false, height: 24 });

  /* Contents */
  const content = blocks(ins.body || ins.summary);
  const toc = content.filter(b => b.t === 'h2').map(b => plain(b.s));
  doc.addPage();
  doc.font('mono').fontSize(8.5).fillColor(C.blue).text(`IN THIS ${label.toUpperCase()}`, M, TOP, { characterSpacing: 1.4 });
  doc.font('title').fontSize(24).fillColor(C.ink).text(ins.title, M, doc.y + 10, { width: W, lineGap: 0 });
  gap(24);
  if ((ins.inside || []).length) {
    const top = doc.y, items = ins.inside;
    doc.font('medium').fontSize(11);
    const h = 44 + items.reduce((a, it) => a + doc.heightOfString(plain(it), { width: W - 64 }) + 10, 0);
    doc.rect(M, top, W, h).fill(C.mist); doc.rect(M, top, 4, h).fill(C.cyan);
    doc.font('mono').fontSize(8).fillColor(C.mute).text('WHAT’S INSIDE', M + 26, top + 20, { characterSpacing: 1.2 });
    doc.y = top + 40;
    for (const it of items) {
      const iy = doc.y; doc.circle(M + 30, iy + 6.5, 2.6).fill(C.cyan);
      doc.font('medium').fontSize(11).fillColor(C.ink).text(plain(it), M + 42, iy, { width: W - 64 }); gap(10);
    }
    doc.y = top + h + 30;
  }
  if (toc.length) {
    doc.font('mono').fontSize(8).fillColor(C.mute).text('CONTENTS', M, doc.y, { characterSpacing: 1.2 }); gap(12);
    // Rows shrink when there are many sections, so the list stays on the contents page.
    const fit = (BOTTOM - doc.y) / Math.max(toc.length, 1);
    const fs = fit < 34 ? 11 : 13, pad = fit < 34 ? Math.max(3, (fit - 16) / 2) : 8;
    toc.forEach((t, i) => {
      room(fs + 2 * pad + 4);
      const ty = doc.y;
      doc.font('mono').fontSize(9).fillColor(C.cyan).text(String(i + 1).padStart(2, '0'), M, ty + 2, { width: 28, lineBreak: false, height: 24 });
      doc.font('semi').fontSize(fs).fillColor(C.ink).text(t, M + 36, ty, { width: W - 36 });
      const ly = doc.y + pad; doc.moveTo(M, ly).lineTo(PW - M, ly).lineWidth(0.5).strokeColor(C.line).stroke(); doc.y = ly + pad + 2;
    });
  }

  /* Body */
  doc.addPage();
  let first = true;
  for (const b of content) {
    if (b.t === 'h2') {
      if (!first) { room(150); if (doc.y > TOP + 1) gap(14); } else room(150);
      doc.rect(M, doc.y, 28, 3).fill(C.cyan); gap(14);
      doc.font('title').fontSize(19).fillColor(C.ink).text(plain(b.s), M, doc.y, { width: W, lineGap: 1 }); gap(10);
    } else if (b.t === 'h3') {
      room(100); gap(6);
      doc.font('title').fontSize(13.5).fillColor(C.ink).text(plain(b.s), M, doc.y, { width: W }); gap(6);
    } else if (b.t === 'h4') {
      room(80); gap(2);
      doc.font('bold').fontSize(11).fillColor(C.ink).text(plain(b.s), M, doc.y, { width: W }); gap(4);
    } else if (b.t === 'p') {
      room(40); rich(b.s, { x: M }); gap(9);
    } else if (b.t === 'quote') {
      room(70); gap(6);
      const qy = doc.y;
      doc.font('semi').fontSize(14).fillColor(C.ink).text(plain(b.s), M + 20, qy, { width: W - 20, lineGap: 3 });
      doc.rect(M, qy, 3, doc.y - qy).fill(C.cyan); gap(14);
    } else if (b.t === 'ul' || b.t === 'ol') {
      b.items.forEach((it, k) => {
        room(34);
        const iy = doc.y;
        if (b.t === 'ul') doc.circle(M + 4, iy + 7, 2.4).fill(C.cyan);
        else doc.font('mono').fontSize(9).fillColor(C.cyan).text(String(k + 1).padStart(2, '0'), M, iy + 1.5, { width: 20, lineBreak: false, height: 24 });
        doc.y = iy; rich(it, { x: M + 20, width: W - 20 }); gap(5);
      });
      gap(6);
    } else if (b.t === 'img') {
      const f = imageFile(b.s); if (!f) continue;
      try {
        const im = doc.openImage(f); const w = Math.min(W, im.width); const h = Math.min(300, w * im.height / im.width); const ww = h * im.width / im.height;
        room(h + 20); doc.image(im, M + (W - ww) / 2, doc.y, { width: ww, height: h }); doc.y += h + 16;
      } catch { /* skip unreadable image */ }
    }
    first = false;
  }
  doc._dpContact = ctx.footerContact; doc._dpBase = ctx.base;
  backPage(doc, ctx, { url: ctx.contactUrl + '?topic=' + encodeURIComponent((ins.caps || [])[0] || 'white-paper') });

  pageChrome(doc, label, ins.title);
  return doc;
}

function toBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = []; doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); doc.end();
  });
}

function context(base) {
  const about = entries.get('_singleton', 'about')?.data || {};
  const contact = entries.get('_singleton', 'contact')?.data || {};
  const settings = entries.get('_singleton', 'settings')?.data || {};
  const paras = String(about.story?.body || about.hero?.lede || '').split(/\n{2,}/).map(plain).filter(Boolean).slice(0, 2);
  const offices = entries.list('offices').map(e => e.data);
  const hq = offices.find(o => o.id === 'atl') || offices[0] || {};
  const india = offices.find(o => o.id === 'ngp-ro') || offices.find(o => o.country === 'India');
  const host = base.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return {
    base, host,
    // Short, readable address that redirects to the contact page (see /contact in server/index.js).
    contactUrl: base.replace(/\/$/, '') + '/contact',
    about: { title: about.hero?.title || 'Business technology consultancy and services firm.', paras },
    certs: settings.footer?.certs || [],
    lines: contact.lines || [],
    offices: [hq, india].filter(o => o && o.city),
    linkedin: (settings.footer?.socialLinks || []).find(l => /linkedin/i.test(l.to || ''))?.to || '',
    footerContact: [host, hq.phone, hq.email].filter(Boolean).join('   ·   ')
  };
}

/**
 * The download for a white paper or report.
 * @returns {Promise<null | { filename, file?, buffer?, url? }>}  file = uploaded PDF, buffer = generated, url = external link
 */
export async function insightDownload(id, { base, preview = false } = {}) {
  const e = entries.get('insights', id);
  if (!e || (!preview && e.status !== 'published')) return null;
  const ins = e.data;
  if (!PDF_TYPES.includes(ins.type) && !preview) return null;
  const filename = `Delaplex - ${String(ins.title).split(/[:–—]/)[0].replace(/[^\w\s&'-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Download'}.pdf`;
  if (ins.pdf) {
    const f = uploadFile(ins.pdf);
    if (f) return { filename, file: f };
    if (/^https?:\/\//.test(ins.pdf)) return { filename, url: ins.pdf };
  }
  const ctx = context(base || 'https://delaplex.com');
  const key = crypto.createHash('sha1').update(JSON.stringify([TEMPLATE_VERSION, ins, ctx])).digest('hex').slice(0, 16);
  const cached = path.join(CACHE, `${slugFile(id)}-${key}.pdf`);
  if (fs.existsSync(cached)) return { filename, buffer: fs.readFileSync(cached) };
  // Two-pass render so the cover can state the page count.
  const first = render(ins, { ...ctx, pages: 0 });
  const pages = first.bufferedPageRange().count;
  await toBuffer(first);
  const buffer = await toBuffer(render(ins, { ...ctx, pages }));
  fs.mkdirSync(CACHE, { recursive: true });
  for (const f of fs.readdirSync(CACHE)) if (f.startsWith(slugFile(id) + '-')) fs.rmSync(path.join(CACHE, f), { force: true });
  fs.writeFileSync(cached, buffer);
  return { filename, buffer };
}

/* Signed, expiring download links (sent by email and returned after the download form). */
export function signedDownloadPath(id, days = 14) {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  return `/api/downloads/${encodeURIComponent(id)}?e=${exp}&s=${hmac(`dl:${id}:${exp}`).slice(0, 32)}`;
}
export function verifyDownload(id, e, s) {
  const exp = Number(e);
  if (!exp || exp < Date.now() / 1000 || typeof s !== 'string') return false;
  const want = hmac(`dl:${id}:${exp}`).slice(0, 32);
  return s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want));
}

/* ======================= AI readiness assessment report ======================= */
import { totalScore, levelFor, bandFor, priorities, clampScore } from '../shared/assessment.js';

function radar(doc, cx, cy, r, dims, values, { labels = true, dark = false } = {}) {
  const n = dims.length, pt = (i, v) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [cx + Math.cos(a) * r * v / 5, cy + Math.sin(a) * r * v / 5]; };
  doc.save().lineWidth(0.6).strokeColor(dark ? '#2A3542' : C.line);
  for (let ring = 1; ring <= 5; ring++) { const ps = dims.map((_, i) => pt(i, ring)); doc.polygon(...ps).stroke(); }
  dims.forEach((_, i) => { const [x, y] = pt(i, 5); doc.moveTo(cx, cy).lineTo(x, y).stroke(); });
  doc.restore();
  const ps = dims.map((d, i) => pt(i, clampScore(values[d.key]) ?? 1));
  doc.save().fillOpacity(0.22).polygon(...ps).fill(C.cyan).restore();
  doc.save().lineWidth(1.6).strokeColor(C.cyan).polygon(...ps).stroke().restore();
  ps.forEach(([x, y]) => doc.circle(x, y, 2.6).fill(C.cyan));
  if (!labels) return;
  dims.forEach((d, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n, lx = cx + Math.cos(a) * (r + 16), ly = cy + Math.sin(a) * (r + 16);
    const w = 96, align = Math.abs(Math.cos(a)) < 0.2 ? 'center' : Math.cos(a) > 0 ? 'left' : 'right';
    const x = align === 'center' ? lx - w / 2 : align === 'left' ? lx : lx - w;
    const txt = d.label.replace(' & Business Alignment', '').replace(' & Use Cases', '').replace(' Readiness', '').replace(' Maturity', '');
    doc.font('medium').fontSize(8.5).fillColor(dark ? '#C3CCD5' : C.slate).text(txt, x, ly - (Math.sin(a) < -0.5 ? 12 : Math.sin(a) > 0.5 ? 0 : 6), { width: w, align, lineBreak: false, height: 24 });
    doc.font('mono').fontSize(8).fillColor(C.cyan).text((clampScore(values[d.key]) ?? 1).toFixed(1), x, doc.y + 1, { width: w, align, lineBreak: false, height: 24 });
  });
}

function scaleBar(doc, x, y, w, levels, score) {
  const segW = w / levels.length;
  levels.forEach((l, i) => {
    const on = score > (i ? Number(levels[i - 1].upTo) : 0);
    doc.rect(x + i * segW + 1, y, segW - 2, 8).fill(on ? (i === levelFor(levels, score).index ? C.cyan : '#7FD3F0') : C.line);
    doc.font('mono').fontSize(7).fillColor(C.mute).text(`L${i + 1} ${l.name}`.toUpperCase(), x + i * segW, y + 14, { width: segW, align: 'center', characterSpacing: 0.4, lineBreak: false, height: 20 });
  });
  const mx = x + Math.min(w, Math.max(0, ((score - 1) / 4) * w));
  doc.polygon([mx - 5, y - 9], [mx + 5, y - 9], [mx, y - 2]).fill(C.ink);
}

function renderAssessment(rec, ai, ctx) {
  const dims = ai.dimensions || [], levels = [...(ai.levels || [])].sort((a, b) => a.upTo - b.upTo);
  const vals = rec.scores, score = rec.total, lvl = levelFor(levels, score);
  const doc = newDoc({ Title: `AI Readiness Report | ${rec.company || rec.name}`, Subject: 'Delaplex AI readiness self-assessment' });
  const label = 'AI readiness report';
  const date = new Date(rec.created_at || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const contactUrl = `${ctx.contactUrl}?topic=ai-ml`;

  /* Cover */
  doc.addPage({ size: 'A4', margin: 0 });
  doc.rect(0, 0, PW, PH).fill(C.ink);
  const cover = imageFile(ctx.coverImg);
  if (cover) { try { doc.save(); doc.rect(0, 0, PW, PH * 0.42).clip(); doc.image(cover, 0, 0, { cover: [PW, PH * 0.42], align: 'center', valign: 'center' }); doc.restore(); } catch {} doc.save().fillOpacity(0.6).rect(0, 0, PW, PH * 0.42).fill(C.ink).restore(); }
  doc.rect(0, PH * 0.42, PW, 5).fill(C.cyan);
  doc.image(path.join(ASSETS, 'logo-white.png'), M, 44, { width: 118 });
  let y = PH * 0.42 + 44;
  doc.font('mono').fontSize(9).fillColor(C.cyan).text('AI READINESS ASSESSMENT', M, y, { characterSpacing: 1.6 });
  doc.font('display').fontSize(32).fillColor(C.white).text('Your AI readiness report', M, doc.y + 12, { width: W });
  doc.font('body').fontSize(12).fillColor('#C3CCD5').text(`Prepared for ${rec.name}${rec.company ? ', ' + rec.company : ''}`, M, doc.y + 10, { width: W });
  // score medallion
  const cx = M + 62, cy = PH - 230;
  doc.circle(cx, cy, 58).lineWidth(6).strokeColor('#22303D').stroke();
  const frac = (score - 1) / 4, a0 = -Math.PI / 2, a1 = a0 + Math.max(0.02, frac) * 2 * Math.PI;
  doc.save().lineWidth(6).strokeColor(C.cyan).path(`M ${cx + 58 * Math.cos(a0)} ${cy + 58 * Math.sin(a0)} A 58 58 0 ${frac > 0.5 ? 1 : 0} 1 ${cx + 58 * Math.cos(a1)} ${cy + 58 * Math.sin(a1)}`).stroke().restore();
  doc.font('display').fontSize(34).fillColor(C.white).text(score.toFixed(1), cx - 58, cy - 22, { width: 116, align: 'center', lineBreak: false, height: 40 });
  doc.font('mono').fontSize(8).fillColor('#8E99A5').text('OUT OF 5', cx - 58, cy + 16, { width: 116, align: 'center', characterSpacing: 1, lineBreak: false, height: 20 });
  doc.font('mono').fontSize(8.5).fillColor(C.cyan).text(`MATURITY LEVEL ${lvl.index + 1} OF ${lvl.count}`, M + 150, cy - 30, { characterSpacing: 1.2 });
  doc.font('display').fontSize(26).fillColor(C.white).text(lvl.name || '', M + 150, doc.y + 6);
  doc.font('body').fontSize(10.5).fillColor('#C3CCD5').text(lvl.summary || '', M + 150, doc.y + 6, { width: W - 150, lineGap: 3 });
  doc.moveTo(M, PH - 92).lineTo(PW - M, PH - 92).lineWidth(0.6).strokeColor('#2A3542').stroke();
  doc.font('mono').fontSize(8).fillColor('#8E99A5').text(`${date}   ·   ${ctx.host}   ·   CONFIDENTIAL`.toUpperCase(), M, PH - 76, { width: W, characterSpacing: 1, lineBreak: false, height: 24 });

  /* Executive summary */
  doc.addPage();
  doc.font('mono').fontSize(8.5).fillColor(C.blue).text('EXECUTIVE SUMMARY', M, TOP, { characterSpacing: 1.4 });
  doc.font('title').fontSize(23).fillColor(C.ink).text(`Level ${lvl.index + 1}: ${lvl.name}`, M, doc.y + 10, { width: W });
  doc.font('body').fontSize(11).fillColor(C.text).text(`${rec.company || 'Your organization'} scored ${score.toFixed(1)} out of 5 across six dimensions of AI readiness. ${lvl.summary || ''}`, M, doc.y + 10, { width: W, lineGap: 4 });
  scaleBar(doc, M, doc.y + 30, W, levels, score);
  y = doc.y + 34;
  radar(doc, M + 125, y + 125, 88, dims, vals);
  // breakdown bars on the right
  let by = y + 8; const bx = M + 270, bw = W - 270;
  doc.font('mono').fontSize(8).fillColor(C.mute).text('SCORE BREAKDOWN', bx, by, { characterSpacing: 1.2 }); by += 20;
  for (const d of dims) {
    const v = clampScore(vals[d.key]) ?? 1, band = bandFor(d, v);
    doc.font('medium').fontSize(9.5).fillColor(C.ink).text(d.label, bx, by, { width: bw - 40, lineBreak: false, height: 14 });
    doc.font('title').fontSize(10.5).fillColor(C.ink).text(v.toFixed(1), bx, by - 1, { width: bw, align: 'right', lineBreak: false, height: 14 });
    doc.rect(bx, by + 15, bw, 5).fill(C.mist); doc.rect(bx, by + 15, bw * (v - 1) / 4 || 2, 5).fill(band.key === 'low' ? '#F0A33A' : band.key === 'mid' ? '#7FD3F0' : C.cyan);
    doc.font('mono').fontSize(6.8).fillColor(C.mute).text(band.label.toUpperCase(), bx, by + 24, { characterSpacing: 0.8, lineBreak: false, height: 12 });
    by += 40;
  }
  doc.y = Math.max(by, y + 270) + 6;
  const pr = priorities(dims, vals, 2);
  const boxY = doc.y, boxH = 92;
  doc.rect(M, boxY, W, boxH).fill(C.mist); doc.rect(M, boxY, 4, boxH).fill(C.cyan);
  doc.font('mono').fontSize(8).fillColor(C.mute).text('YOUR PRIORITY FOCUS AREAS', M + 24, boxY + 18, { characterSpacing: 1.2 });
  pr.forEach((d, i) => {
    const v = clampScore(vals[d.key]) ?? 1;
    doc.font('title').fontSize(13).fillColor(C.ink).text(`${i + 1}. ${d.label}`, M + 24 + i * (W / 2 - 10), boxY + 38, { width: W / 2 - 40, lineBreak: false, height: 18 });
    doc.font('body').fontSize(9.5).fillColor(C.slate).text(`Scored ${v.toFixed(1)} (${bandFor(d, v).label.toLowerCase()}). See the recommendations on the next page.`, M + 24 + i * (W / 2 - 10), boxY + 58, { width: W / 2 - 40 });
  });

  /* Dimension insights */
  doc.addPage();
  doc.font('mono').fontSize(8.5).fillColor(C.blue).text('DIMENSION BY DIMENSION', M, TOP, { characterSpacing: 1.4 });
  doc.font('title').fontSize(23).fillColor(C.ink).text('What your scores mean', M, doc.y + 10);
  doc.y += 10;
  for (const d of dims) {
    const v = clampScore(vals[d.key]) ?? 1, band = bandFor(d, v);
    doc.font('body').fontSize(9.6);
    const h = 46 + doc.heightOfString(band.advice || '', { width: W - 100, lineGap: 2.2 });
    if (doc.y + h > BOTTOM) doc.addPage();
    const ty = doc.y;
    doc.moveTo(M, ty).lineTo(PW - M, ty).lineWidth(0.6).strokeColor(C.line).stroke();
    doc.font('display').fontSize(22).fillColor(band.key === 'low' ? '#E08A1E' : C.cyan).text(v.toFixed(1), M, ty + 11, { width: 70, lineBreak: false, height: 30 });
    doc.font('mono').fontSize(6.8).fillColor(C.mute).text(band.label.toUpperCase(), M, ty + 38, { width: 80, characterSpacing: 0.8, lineBreak: false, height: 12 });
    doc.font('title').fontSize(12.5).fillColor(C.ink).text(d.label, M + 90, ty + 11, { width: W - 100 });
    doc.font('body').fontSize(8.5).fillColor(C.mute).text(d.question || '', M + 90, doc.y + 1, { width: W - 100 });
    doc.font('body').fontSize(9.6).fillColor(C.text).text(band.advice || '', M + 90, doc.y + 4, { width: W - 100, lineGap: 2.2 });
    doc.y += 11;
  }

  /* Roadmap + How Delaplex helps */
  doc.addPage();
  doc.font('mono').fontSize(8.5).fillColor(C.blue).text('YOUR ROADMAP', M, TOP, { characterSpacing: 1.4 });
  doc.font('title').fontSize(23).fillColor(C.ink).text(`Next moves for a Level ${lvl.index + 1} organization`, M, doc.y + 10, { width: W });
  doc.y += 12;
  const steps = [['Next 90 days', lvl.roadmap90], ['3–6 months', lvl.roadmap6], ['6–12 months', lvl.roadmap12]].filter(([, t]) => t);
  const colW = (W - 24) / 3, ry = doc.y;
  let maxH = 0;
  steps.forEach(([h, t], i) => {
    const x = M + i * (colW + 12);
    doc.rect(x, ry, colW, 3).fill(i === 0 ? C.cyan : '#7FD3F0');
    doc.font('mono').fontSize(8).fillColor(C.blue).text(h.toUpperCase(), x, ry + 14, { width: colW, characterSpacing: 1 });
    doc.font('body').fontSize(9.6).fillColor(C.text).text(t, x, doc.y + 6, { width: colW, lineGap: 2.4 });
    maxH = Math.max(maxH, doc.y - ry);
  });
  doc.y = ry + maxH + 16;
  if (pr.length) {
    const strong = pr.every(d => (clampScore(vals[d.key]) ?? 1) >= 4);
    doc.font('body').fontSize(10.5).fillColor(C.text).text(strong
      ? `Your lowest-scoring areas, ${pr.map(d => d.label).join(' and ')}, still offer the most headroom as you extend your lead.`
      : `Start with your priority areas (${pr.map(d => d.label).join(' and ')}), because gaps there limit the value of every other AI investment.`, M, doc.y, { width: W, lineGap: 4 });
    doc.y += 18;
  }
  doc.rect(M, doc.y, 28, 3).fill(C.cyan); doc.y += 12;
  doc.font('title').fontSize(19).fillColor(C.ink).text('How Delaplex helps', M, doc.y);
  doc.font('body').fontSize(10.2).fillColor(C.text).text(lvl.delaplex || '', M, doc.y + 6, { width: W, lineGap: 3 });
  doc.y += 12;
  const caps = ctx.aiOfferings.slice(0, 4);
  if (caps.length) {
    const cw = (W - 12) / 2, cy0 = doc.y; let rowH = 0, bottom = cy0;
    caps.forEach((o, i) => {
      const x = M + (i % 2) * (cw + 12), yy = cy0 + Math.floor(i / 2) * (rowH || 0);
      if (i === 2) { doc.y = cy0 + rowH; }
      const top = i < 2 ? cy0 : cy0 + rowH;
      doc.font('bold').fontSize(10).fillColor(C.ink).text(o.title, x, top, { width: cw });
      doc.font('body').fontSize(8.6).fillColor(C.slate).text(o.desc, x, doc.y + 2, { width: cw, lineGap: 1.6 });
      if (i < 2) rowH = Math.max(rowH, doc.y - cy0 + 10);
      bottom = Math.max(bottom, doc.y);
    });
    doc.y = bottom + 16;
  }
  // CTA
  doc.font('body').fontSize(10);
  const ctaH = 92 + doc.heightOfString(ctx.cta.text || '', { width: W - 230, lineGap: 3 });
  if (doc.y + ctaH + 10 > BOTTOM) doc.addPage();
  const cy2 = doc.y + 6;
  doc.rect(M, cy2, W, ctaH).fill(C.ink); doc.rect(M, cy2, 4, ctaH).fill(C.cyan);
  doc.font('mono').fontSize(8).fillColor(C.cyan).text('FREE · 30 MINUTES · NO OBLIGATION', M + 26, cy2 + 20, { characterSpacing: 1.2 });
  doc.font('display').fontSize(19).fillColor(C.white).text(ctx.cta.title || 'Turn your score into a roadmap.', M + 26, doc.y + 8, { width: W - 52 });
  doc.font('body').fontSize(10).fillColor('#C3CCD5').text(ctx.cta.text || '', M + 26, doc.y + 6, { width: W - 230, lineGap: 3 });
  const bx2 = PW - M - 172, by2 = cy2 + ctaH - 50;
  doc.rect(bx2, by2, 150, 30).fill(C.cyan);
  doc.font('bold').fontSize(10).fillColor(C.ink).text('Book your strategy call  →', bx2, by2 + 10, { width: 150, align: 'center', link: contactUrl, lineBreak: false, height: 20 });
  doc.link(bx2, by2, 150, 30, contactUrl);

  doc._dpContact = ctx.footerContact; doc._dpBase = ctx.base;
  backPage(doc, ctx, { url: contactUrl, title: ctx.cta.title || 'Turn your score into a roadmap.', button: 'Book your strategy call  →' });
  pageChrome(doc, label, `AI readiness report | ${rec.company || rec.name}`);
  return doc;
}

/** Branded PDF for one completed assessment. */
export async function assessmentReportPdf(rec, { base } = {}) {
  const ai = entries.get('_singleton', 'ai')?.data || {};
  const aiCap = entries.get('capabilities', 'ai-ml')?.data;
  const ctx = { ...context(base || 'https://delaplex.com'), cta: ai.cta || {}, aiOfferings: aiCap?.offerings || [],
    coverImg: (ai.whitepaper && entries.get('insights', ai.whitepaper)?.data?.img) || '/uploads/stock-ai-analytics.jpg' };
  const buffer = await toBuffer(renderAssessment(rec, ai, ctx));
  const who = String(rec.company || rec.name || '').replace(/[^\w\s&'-]+/g, '').trim().slice(0, 60);
  return { buffer, filename: `Delaplex AI Readiness Report${who ? ' - ' + who : ''}.pdf` };
}

export function signedAssessmentPath(id, days = 30) {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  return `/api/assessment/${id}/report.pdf?e=${exp}&s=${hmac(`as:${id}:${exp}`).slice(0, 32)}`;
}
export function verifyAssessment(id, e, s) {
  const exp = Number(e);
  if (!exp || exp < Date.now() / 1000 || typeof s !== 'string') return false;
  const want = hmac(`as:${id}:${exp}`).slice(0, 32);
  return s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want));
}
export { totalScore, levelFor };
