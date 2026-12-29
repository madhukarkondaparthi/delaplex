// Solutions section (MDM, DiAMS, WMS Lite): shown only on the hosts in SOLUTIONS_HOSTS
// (default new.delaplex.com), so delaplex.com is unchanged until the host is added there.
//   - adds a "Solutions" menu between Insights and About (in /api/site)
//   - serves /{region}/solutions and /{region}/solutions/{mdm|diams|wms-lite} with their own title and description
//   - the page bodies live in server/solutions/*.html and are placed between the site header and footer
//     by /assets/solutions.js, which is added to the page only on these hosts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRegion } from './seo.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'solutions');
const HOSTS = new Set(String(process.env.SOLUTIONS_HOSTS ?? 'new.delaplex.com').toLowerCase().split(',').map(s => s.trim()).filter(Boolean));

export const PAGES = {
  '': { file: 'index.html', title: 'Solutions | Delaplex', description: 'Delaplex software products: MDM for data, DiAMS for assets and WMS Lite for warehouses.' },
  mdm: { file: 'mdm.html', title: 'Modern Data Management | Delaplex', description: 'A centralized, metadata-driven platform for data discovery, observability and governance.' },
  diams: { file: 'diams.html', title: 'DiAMS | Intelligent Asset Management | Delaplex', description: 'Monitor, maintain and deploy your assets from one application.' },
  'wms-lite': { file: 'wms-lite.html', title: 'WMS Lite | Delaplex', description: 'Receive, store, fulfil, ship and bill in one web-based warehouse management system.' }
};

export const MENU = {
  key: 'solutions', label: 'Solutions', kind: 'list', to: '/solutions',
  intro: 'Delaplex software products for data, assets and warehouses.', auto: '',
  links: [
    { label: 'MDM', to: '/solutions/mdm', sub: 'Modern Data Management' },
    { label: 'DiAMS', to: '/solutions/diams', sub: 'Intelligent Asset Management' },
    { label: 'WMS Lite', to: '/solutions/wms-lite', sub: 'Warehouse management system' }
  ],
  feature: '', featureInsight: '', featureTitle: ''
};

export const hostOf = req => String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase().split(',')[0].trim().replace(/:\d+$/, '');
export const solutionsOn = req => HOSTS.has(hostOf(req));

/** { locale, slug, path } for /{region}/solutions[/{slug}], else null. */
export function matchSolution(pathname) {
  const m = /^\/([a-z]+-[a-z]{2})\/solutions(?:\/([a-z0-9-]+))?\/?$/.exec(String(pathname || ''));
  if (!m || !isRegion(m[1]) || !(String(m[2] || '') in PAGES)) return null;
  const slug = m[2] || '';
  return { locale: m[1], slug, path: `/${m[1]}/solutions${slug ? '/' + slug : ''}`, ...PAGES[slug] };
}

/** The navigation with Solutions inserted after Insights (or before About). */
export function withSolutionsMenu(nav) {
  if (!nav || !Array.isArray(nav.menus) || nav.menus.some(m => m.key === 'solutions')) return nav;
  const menus = [...nav.menus];
  let at = menus.findIndex(m => m.key === 'insights');
  at = at >= 0 ? at + 1 : Math.max(0, menus.findIndex(m => m.key === 'about'));
  menus.splice(at, 0, MENU);
  return { ...nav, menus };
}

const cache = new Map();
/** The page body (HTML with its own <style>), read once per file change. */
export function solutionBody(slug) {
  const p = PAGES[slug]; if (!p) return null;
  const file = path.join(DIR, p.file);
  const mtime = fs.statSync(file).mtimeMs;
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.html;
  const html = fs.readFileSync(file, 'utf8');
  cache.set(file, { mtime, html });
  return html;
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Head tags for a solution page. These pages exist on the preview host only, so they are not indexed. */
export function solutionHead(base, page) {
  const url = base + page.path;
  return [
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}">`,
    `<meta name="robots" content="noindex, follow">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="website">`, `<meta property="og:site_name" content="Delaplex">`,
    `<meta property="og:title" content="${esc(page.title)}">`, `<meta property="og:description" content="${esc(page.description)}">`,
    `<meta property="og:url" content="${esc(url)}">`
  ];
}
