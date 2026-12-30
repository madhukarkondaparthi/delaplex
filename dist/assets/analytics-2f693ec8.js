/* Hard-coded analytics for delaplex.com and new.delaplex.com (loaded on every public page from dist/index.html).
   The site's security policy allows no inline scripts, so the inline part of each vendor's snippet lives here.
   Hosts are allowed in server/security.js (ALWAYS_ON). Do not also switch GA4/Clarity on in CMS → Tracking & analytics. */
// Google tag (gtag.js) — the loader <script async src="https://www.googletagmanager.com/gtag/js?id=G-0HC272H264"> is in index.html
window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
window.gtag = window.gtag || gtag;
gtag('js', new Date());
gtag('config', 'G-0HC272H264');

// Microsoft Clarity — project y8edsurmwt
(function (c, l, a, r, i, t, y) {
  c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
  t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i;
  y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
})(window, document, 'clarity', 'script', 'y8edsurmwt');
