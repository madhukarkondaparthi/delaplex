# Clean URLs, canonicals and sitemaps (applied to release 1.8.9)

These changes were made directly on the 1.8.9 release because the source project wasn't available.
**Merge them into the source project before the next release**, or the next release will undo them.

## 1. Clean addresses (no `#`)
`/us-en/about` instead of `/#/us-en/about`.

In the compiled bundle (`dist/assets/site-*.js`), `dev/patch_bundle.py` made these changes and checked that each matched exactly:

| Where (source) | Before | After |
|---|---|---|
| Link helper (`w`) | `href = "#/" + locale + to` | `href = "/" + locale + to` |
| App start-up, address without a region | `location.replace("#/" + region + "/" + page)` | `__go("/" + region + "/" + page + location.search, true)` |
| Region switcher | `location.hash = "#/" + region + "/" + page` | `__go("/" + region + "/" + page)` |
| Every other route read | `location.hash` | `__vh()` |

`dev/clean-urls-shim.js` is added at the top of the bundle. It provides:
- `__vh()`: the route in the old form (`#/us-en/about?x=1#section`), built from the real path, query and section anchor, so the existing router and section-scroll code work unchanged
- `__go(url, replace)`: `pushState`/`replaceState` plus the same `hashchange` signal the router already listens to; `popstate` (back/forward) sends it too
- a click handler: links to `/{region}/…` change page without a reload
- **old `#/…` links** (bookmarks, emails, CMS preview links) are converted to the clean address before the site starts, keeping `?query` and `#section`
- after each page change, the title, description and canonical are refreshed from `/api/seo`

**In the source project**, do this properly in the router instead: read `location.pathname`/`location.search`, navigate with `history.pushState`, listen to `popstate`, keep the legacy `#/` conversion at start-up, and update the head per page.

## 2. Server (`server/`)
- **`seo.js` (new):** which clean paths are real pages (the same route table as the site router: home, services/pillar/capability, insights, industries, partners, events, legal, about, contact, careers, awards, ai-readiness, investors in `in-*` only), with per-page title, description and last change; hreflang codes (`uk-en` → `en-GB`, `global-en` → `en`, `x-default` = the default region); sitemap index and per-region sitemaps (plain XML: hreflang is in each page head, not in the sitemaps).
- **`index.js`:**
  - catch-all: real pages get server-rendered `<title>`, description, **self-referencing canonical**, **hreflang** for every region and `x-default`, Open Graph tags and `<html lang>`
  - unknown addresses return **404** with `noindex`
  - `/about` → 301 `/us-en/about`; `/us-en` → `/us-en/`; trailing slash removed elsewhere; `/{region}/lp/x` → `/solutions/x`
  - `/contact` → 301 `/{default region}/contact` (keeps `?topic=`)
  - `/sitemap.xml` is now a **sitemap index** → `/{region}/sitemap.xml` for each published region, plus `/solutions/sitemap.xml` (landing pages)
  - new `GET /api/seo?path=` (title, description, canonical of one page)
- **`notifications.js`:** links in emails use clean addresses.

## 3. Apache (`apache/delaplex-redirects.conf`)
All 458 old WordPress URLs now 301 to the **clean** new URL (was the `#` URL); 228 retired URLs stay 410.

## Tested
- 34 browser checks: start-up region, direct deep links, old `#/` links (including `?type=` and `#section`), in-site clicks without reload, title and canonical refresh, back/forward, region switch, every main section, 404, admin
- section links scroll within the page
- all 458 redirect targets are real pages (200); all 686 old URLs pass on Apache

## Page title fix (28 Dec 2026)

`store-*.js` used to set `document.title` and the meta description from CMS Site settings on **every** page once `/api/site` loaded, which overwrote the per-page title the server sends. Patched so this only happens on the homepage (`/`, `/{locale}/`):

```js
/^\/(?:[a-z]+-[a-z]{2}\/?)?$/i.test(location.pathname)&&(V.siteTitle&&(document.title=V.siteTitle),V.metaDescription&&…)
```

The file was renamed `store-DEowUir3.js` → `store-25294973.js` (references updated in `site-*.js`, `admin-*.js`, `index.html`, `admin/index.html`). The old file is kept only so visitors with a cached `site-*.js` don't get a 404; it can be deleted after a week. In the source: run the Site-settings title/description code only for the home route.

## robots.txt (28 Dec 2026)

`/api/site`, `/api/legal/`, `/api/lp/` and `/api/seo` are allowed so Google can render pages; all other `/api/` and `/admin` stay blocked.

## Solutions section — preview host only (29 Dec 2026)

A "Solutions" menu (between Insights and About) with MDM, DiAMS and WMS Lite pages, shown **only on the hosts in `SOLUTIONS_HOSTS`** (default `new.delaplex.com`). delaplex.com is unchanged: no menu item, the pages return 404, and the script is not added to its HTML.

- `server/solutions.js` — host check, routes `/{region}/solutions[/{mdm|diams|wms-lite}]`, the menu entry (inserted into `navigation` in `/api/site` after translations are applied, so other menu labels keep their translations), head tags (`noindex`).
- `server/solutions/*.html` — the page bodies, **generated** by `python3 dev/build_solutions.py` (edit the content there, not the HTML). They use the same structure and CSS classes as the service pages (`phero`, `subnav`, `cap-layout`, `offerings`, `cta-strip`, `approach`, `faq`, `svc-enquire`), so they look and behave like `/services/{pillar}/{service}`. English only.
- `dist/assets/solutions-<hash>.js` (source `dev/solutions.js`) — added to the page only on `SOLUTIONS_HOSTS`. On a Solutions address it hides the app's "Page not found" `<main>` and puts the page in its place, between the normal header and footer; it adds the region to links, scrolls the section bar links, highlights the current section, pre-selects the country and sends the form. After changing `dev/solutions.js`, copy it to `dist/assets/solutions-<first 8 of its sha256>.js` and delete the old one (the server uses the single `solutions-*.js` file it finds).
- Forms post to `/api/leads` as `contact` leads (topic e.g. "MDM — Professional plan"; interest, count and timeline in the message), with the consent checkbox and honeypot the API requires.
- To launch on delaplex.com later: set `SOLUTIONS_HOSTS=new.delaplex.com,delaplex.com,www.delaplex.com` in `shared/.env` and restart, then remove the `noindex` in `solutionHead()` and add the pages to the sitemap.

## Hard-coded analytics (30 Dec 2026)

Google Analytics 4 (`G-0HC272H264`) and Microsoft Clarity (`y8edsurmwt`) are pasted inline, exactly as supplied, at the top of `<head>` in `dist/index.html` (every public page of delaplex.com and new.delaplex.com).
- The Content-Security-Policy allows no inline scripts, so `ALWAYS_ON.script` in `server/security.js` allows **these two snippets by their SHA-256 hash**, plus the Google and Clarity hosts. If any character inside either `<script>…</script>` changes (even spaces or line endings), recompute the hash: `printf '%s' "<exact script text>" | openssl dgst -sha256 -binary | base64`. `.gitattributes` keeps `dist/index.html` on LF line endings for this reason.
- The site's cookie bar sends Google Consent Mode signals (`denied` until the visitor accepts, then `granted`), so GA sends cookieless pings first and full data after Accept. Clarity loads for every visitor.
- Do **not** also switch GA4 or Clarity on in CMS → Tracking & analytics, or page views are counted twice.
- When the builder ships a new `index.html`, paste the two snippets back right after `<meta charset>`, unchanged.
