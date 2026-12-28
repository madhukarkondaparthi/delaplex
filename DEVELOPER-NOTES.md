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
