// Tracking & analytics (CMS → Library → Tracking & analytics). Administrators enter vendor IDs only — never code. Each ID is
// checked against a strict format, so nothing but an ID can reach the page. The site loads a vendor's script only after the
// visitor accepts that consent category, and the Content-Security-Policy is opened only to the hosts of vendors switched on.
import { configStore } from './db.js';

const REGION = /^[a-z]{2,6}-[a-z]{2}$/;

/* consent: which cookie-bar category the visitor must accept. csp: hosts added to the policy while the vendor is on.
   extra: further fields, each with its own format. cookies: what the vendor stores (shown in the Cookie Policy). */
export const VENDORS = {
  ga4: {
    label: 'Google Analytics 4', consent: 'analytics', id: /^G-[A-Z0-9]{6,14}$/, idHint: 'G-XXXXXXXXXX',
    help: 'Google Analytics → Admin → Data streams → your web stream → Measurement ID.',
    csp: { script: ['https://www.googletagmanager.com'], connect: ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com'] },
    cookies: [['_ga', 'Google Analytics', 'Distinguishes visitors to measure site use', '2 years'], ['_ga_*', 'Google Analytics', 'Keeps the state of a visit', '2 years']]
  },
  clarity: {
    label: 'Microsoft Clarity', consent: 'analytics', id: /^[a-z0-9]{8,12}$/, idHint: 'abcd123xyz',
    help: 'clarity.microsoft.com → your project → Settings → Overview → Project ID.',
    csp: { script: ['https://www.clarity.ms', 'https://*.clarity.ms'], connect: ['https://*.clarity.ms', 'https://c.bing.com'] },
    cookies: [['_clck', 'Microsoft Clarity', 'Identifies a visitor across visits for heatmaps', '1 year'], ['_clsk', 'Microsoft Clarity', 'Groups page views into one session recording', '1 day']]
  },
  gads: {
    label: 'Google Ads', consent: 'marketing', id: /^AW-\d{6,12}$/, idHint: 'AW-123456789',
    help: 'Google Ads → Goals → Conversions → your conversion → Tag setup → “Install the tag yourself”: the Conversion ID (AW-…) and Conversion label.',
    extra: { leadLabel: { label: 'Lead conversion label', re: /^[A-Za-z0-9_-]{4,40}$/, hint: 'AbC-D_efG-h12_34-567' } },
    csp: { script: ['https://www.googletagmanager.com'], connect: ['https://www.google.com', 'https://googleads.g.doubleclick.net', 'https://www.googleadservices.com'], frame: ['https://td.doubleclick.net', 'https://www.googletagmanager.com'] },
    cookies: [['_gcl_au', 'Google Ads', 'Links ad clicks to enquiries (conversions)', '90 days']]
  },
  meta: {
    label: 'Meta Pixel', consent: 'marketing', id: /^\d{15,16}$/, idHint: '123456789012345',
    help: 'Meta Events Manager → Data sources → your pixel → Settings → Pixel ID.',
    csp: { script: ['https://connect.facebook.net'], connect: ['https://www.facebook.com', 'https://connect.facebook.net'] },
    cookies: [['_fbp', 'Meta', 'Measures Facebook and Instagram ads and builds audiences', '90 days']]
  },
  linkedin: {
    label: 'LinkedIn Insight Tag', consent: 'marketing', id: /^\d{5,10}$/, idHint: '1234567',
    help: 'LinkedIn Campaign Manager → Analyze → Insight Tag → Partner ID. Conversion ID: Analyze → Conversion tracking → your conversion.',
    extra: { leadConversion: { label: 'Lead conversion ID', re: /^\d{5,12}$/, hint: '12345678' } },
    csp: { script: ['https://snap.licdn.com'], connect: ['https://px.ads.linkedin.com'] },
    cookies: [['li_fat_id, lidc, bcookie', 'LinkedIn', 'Measures LinkedIn ads and website demographics', 'Up to 1 year']]
  },
  uet: {
    label: 'Microsoft Advertising (UET)', consent: 'marketing', id: /^\d{5,10}$/, idHint: '12345678',
    help: 'Microsoft Advertising → Tools → UET tag → Tag ID.',
    csp: { script: ['https://bat.bing.com'], connect: ['https://bat.bing.com'] },
    cookies: [['_uetsid, _uetvid', 'Microsoft Advertising', 'Measures Bing and Copilot ads', 'Up to 13 months']]
  }
};
// Site-ownership checks: the token from <meta name="…" content="TOKEN">. Not tracking; no consent needed.
export const VERIFY = {
  google: { label: 'Google Search Console', meta: 'google-site-verification', re: /^[A-Za-z0-9_-]{20,80}$/ },
  bing: { label: 'Bing Webmaster Tools', meta: 'msvalidate.01', re: /^[A-F0-9]{32}$/i }
};

/** Settings as stored, normalised (unknown keys dropped). */
export function trackingSettings() {
  const s = configStore.get('tracking') || {};
  const vendors = {};
  for (const [k, v] of Object.entries(VENDORS)) {
    const c = s.vendors?.[k] || {};
    vendors[k] = { enabled: !!c.enabled && v.id.test(c.id || ''), id: c.id || '', regions: (c.regions || []).filter(r => REGION.test(r)) };
    for (const f of Object.keys(v.extra || {})) vendors[k][f] = c[f] || '';
  }
  const verify = Object.fromEntries(Object.keys(VERIFY).map(k => [k, s.verify?.[k] || '']));
  return { vendors, verify, debug: !!s.debug, excludeCms: s.excludeCms !== false, updatedAt: s.updatedAt || '', updatedBy: s.updatedBy || '' };
}

/** Checks a save from the CMS. Returns { settings } or { error }. */
export function validateTracking(b = {}) {
  const vendors = {};
  for (const [k, v] of Object.entries(VENDORS)) {
    const c = b.vendors?.[k] || {};
    const id = String(c.id || '').trim();
    if (id && !v.id.test(id)) return { error: `${v.label}: “${id.slice(0, 40)}” is not a valid ID (expected ${v.idHint}).` };
    if (c.enabled && !id) return { error: `${v.label}: enter the ID before switching it on.` };
    const regions = Array.isArray(c.regions) ? c.regions.map(String) : [];
    if (regions.some(r => !REGION.test(r))) return { error: `${v.label}: unknown region.` };
    vendors[k] = { enabled: !!c.enabled, id, regions };
    for (const [f, spec] of Object.entries(v.extra || {})) {
      const val = String(c[f] || '').trim();
      if (val && !spec.re.test(val)) return { error: `${v.label}: the ${spec.label.toLowerCase()} is not valid (expected ${spec.hint}).` };
      vendors[k][f] = val;
    }
  }
  const verify = {};
  for (const [k, v] of Object.entries(VERIFY)) {
    const val = String(b.verify?.[k] || '').trim().replace(/^.*content=["']?([^"'\s>]+).*$/s, '$1'); // the whole <meta> tag pasted: keep the token
    if (val && !v.re.test(val)) return { error: `${v.label}: that verification code is not valid. Paste only the content="…" value.` };
    verify[k] = val;
  }
  return { settings: { vendors, verify, debug: !!b.debug, excludeCms: b.excludeCms !== false } };
}

export function saveTracking(settings, user) {
  configStore.set('tracking', { ...settings, updatedAt: new Date().toISOString(), updatedBy: user }, user);
  return trackingSettings();
}

/** What the public site needs: switched-on vendors only (IDs are public by nature — they appear in every page's scripts). */
export function publicTracking() {
  const s = trackingSettings();
  const vendors = {};
  for (const [k, c] of Object.entries(s.vendors)) if (c.enabled) {
    vendors[k] = { id: c.id, regions: c.regions, consent: VENDORS[k].consent };
    for (const f of Object.keys(VENDORS[k].extra || {})) if (c[f]) vendors[k][f] = c[f];
  }
  return { vendors, debug: s.debug, excludeCms: s.excludeCms, cookies: cookieList(s) };
}

/** Hosts to add to the Content-Security-Policy for the vendors switched on. */
export function trackingCspHosts(s = trackingSettings()) {
  const out = { script: new Set(), connect: new Set(), frame: new Set() };
  for (const [k, c] of Object.entries(s.vendors)) if (c.enabled) for (const [dir, hosts] of Object.entries(VENDORS[k].csp)) hosts.forEach(h => out[dir].add(h));
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v]]));
}

/** <meta> tags for site-ownership checks (values already validated; escaped again for safety). */
export function verificationMeta(s = trackingSettings()) {
  const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return Object.entries(VERIFY).filter(([k, v]) => s.verify[k] && v.re.test(s.verify[k])).map(([k, v]) => `<meta name="${v.meta}" content="${esc(s.verify[k])}">`).join('\n  ');
}

/** Cookies set by the switched-on vendors, for the Cookie Policy: [name, provider, purpose, duration, category]. */
export function cookieList(s = trackingSettings()) {
  return Object.entries(s.vendors).filter(([, c]) => c.enabled).flatMap(([k]) => VENDORS[k].cookies.map(c => [...c, VENDORS[k].consent]));
}

/** Vendor catalogue for the CMS screen (formats as strings). */
export const vendorCatalogue = () => ({
  vendors: Object.entries(VENDORS).map(([key, v]) => ({ key, label: v.label, consent: v.consent, idHint: v.idHint, idPattern: v.id.source, help: v.help, csp: v.csp,
    extra: Object.entries(v.extra || {}).map(([name, e]) => ({ name, label: e.label, hint: e.hint, pattern: e.re.source })) })),
  verify: Object.entries(VERIFY).map(([key, v]) => ({ key, label: v.label, meta: v.meta, pattern: v.re.source }))
});
