# Delaplex corporate website + CMS

The public site reproduces the Genspark reference design ("Delaplex Website") using its original layout, stylesheet, site map and copy. All of the content is managed from a built-in CMS at `/admin`.

* **Front end:** React and Vite. The public site lives in `web/src/site` and the CMS admin in `web/src/admin`.
* **Backend:** Node and Express (`server/`) with a SQLite database. It uses Node's built-in `node:sqlite`, so nothing native needs compiling.
* **Content model:** `shared/schema.js`. The API (for validation) and the admin forms both use this one file.

## Run it locally

Requires Node.js 22.13 or newer.

```bash
npm install
```

```bash
npm run dev
```

* The site runs at http://localhost:5173.
* The CMS runs at http://localhost:5173/admin/.
* The API runs at http://localhost:4000. Vite forwards `/api` and `/uploads` requests to it.

On first start, the server fills the database from `server/seed/content.json` and creates two starter accounts, one for each persona. Their logins are written to `data/INITIAL-ADMIN.txt`, which is git-ignored:

* an Administrator, `cms-admin@delaplex.com`
* a Content Manager, `cms-content@delaplex.com`

Sign in and change both passwords under **Account**. To choose the starter accounts yourself instead, set `ADMIN_EMAIL`/`ADMIN_PASSWORD` and `CONTENT_EMAIL`/`CONTENT_PASSWORD` before the first start.

The CMS is at `/admin/` (not linked from the public site).

**Master administrator.** A protected owner account, `cms-master@delaplex.com` (or `MASTER_EMAIL`), is created on first start:

* **Password:** randomly generated, or taken from `MASTER_PASSWORD`. Every CMS password is stored only as a salted bcrypt hash (cost 12), so it can't be read back from the database.
* **Your copy:** the generated password is written once to `data/MASTER-LOGIN.txt`. The file is git-ignored and readable only by the server's OS user. Save the password in a password manager, then delete the file.
* **Protection:** other administrators can't delete or demote this account, or reset its password. Only the owner can change it, under **Account**.

## Production

```bash
npm run build
```

```bash
npm start
```

**Hostinger VPS (recommended):** `npm run release` builds `release/delaplex-website-<version>.tar.gz`; [DEPLOY.md](DEPLOY.md) walks through server setup (Node 24, Nginx, SSL, systemd, backups), deployment, updates and rollback.

**Marketing:** campaign landing pages live at `/solutions/{slug}` (CMS → Marketing → Landing pages). A page can only be visited once it is published and switched to Active. Marketing → Campaign analytics shows views, visitors, clicks, CTR, downloads and leads per campaign and landing page. `/sitemap.xml` lists active landing pages; `/contact` is a short link to the contact page.

**Security:** [SECURITY.md](SECURITY.md) lists the security controls (headers, two-step verification, lockout, sessions, uploads, rate limits). It maps them to the OWASP Top 10 used in a WAPT and to the CERT-In Directions, and lists what Delaplex must do itself.

`npm start` runs a single Node process. It serves the built site (`dist/`), `/admin`, `/api` and `/uploads` on `PORT`, defaulting to 4000. Put it behind HTTPS (nginx, a load balancer, or a platform such as Render, Railway or Azure App Service) and set `COOKIE_SECURE=true`.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` (production) / `API_PORT` (dev) | 4000 | HTTP port |
| `LISTEN_HOST` | `0.0.0.0` | Listen address — `127.0.0.1` behind Nginx |
| `DB_FILE` | `data/cms.sqlite` | SQLite database |
| `UPLOADS_DIR` | `uploads/` | Uploaded images and PDFs |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | generated | First admin account (used only on first start) |
| `COOKIE_SECURE` | `false` | Set to `true` behind HTTPS |
| `SESSION_DAYS` | 7 | How long a sign-in lasts |
| `MAX_UPLOAD_MB` | 15 | Upload size limit |
| `CMS_EMAIL_DOMAIN` | `delaplex.com` | CMS accounts must use this domain (or a subdomain of it) |
| `OTP_MINUTES` | 30 | How long an activation code stays valid |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | — | Mail server for activation codes. Without it, emails are saved to `data/outbox/` |

**Backups:** copy `data/` and `uploads/`. Those two folders hold all of the site's content.

## What editors can manage

| Area | CMS section |
|---|---|
| The 4 service pillars and 20 capability pages (challenges, deliverables, platforms, FAQ) | Services → Service pillars, Capabilities |
| Case studies, white papers, reports, articles and webinars (body text, PDFs, video, metrics) | Content → Insights |
| Rotating event banner on the home page | Content → Events |
| Careers page job board: the live PyjamaHR embed URL and its height. The Job openings list is used only when no URL is set | Pages → Page headers → Careers |
| Awards & recognition (`/awards`) and the page's headline | Content → Awards & recognition, Pages → Awards page |
| Investor relations (`/investors`): 76 filings in 15 sections, board and key personnel, committees, corporate info, grievance and share registrar contacts | Investors → Investor documents, Board & management, Investor relations page |
| Home page counters, featured case study, "Why Delaplex", AI strip | Pages → Home page |
| About, Contact, AI readiness questions and scoring, page headlines | Pages → … |
| Site navigation: main-menu sections (add, remove, reorder, change type), the links in each section (move between sections by drag-and-drop or “Move to…”; pick any site page from a list), featured cards, the utility bar and footer columns. Labels can be translated with the EN / DE / FR / ES bar | Site → Navigation (Administrator only) |
| Footer certifications, legal and social links, shared images | Site → Site settings |
| Interface text in English, German, French and Spanish (more can be added) | Site → Translations |
| Partner landing pages (`/partners/{slug}`): logo, type, overview, journey, success stories, marketplace offerings, resources and white papers | Company → Partners |
| Industries, offices, regions and languages | Site and Company |
| Contact, download, AI readiness and careers form submissions (status, CSV export) | Leads |
| Newsletter sign-ups | Library → Subscribers |
| Images and PDFs | Library → Media |
| Users: invite, roles, resend activation code | Library → Users (Administrator only) |

Collection items can be saved as **Draft** or **Published**. Drafts are hidden from visitors, and **Preview** shows them on the real site while you are signed in. Every save keeps a version, and you can restore any of the last 25 from **History**. If you rename a slug, every reference to it is updated automatically.

## CMS personas and accounts

| Persona | Can do |
|---|---|
| **Administrator** | Everything, including critical configuration: services and capabilities, industries, partners, offices, regions, site settings, translations, investor relations, leads, subscribers and users |
| **Content Manager** | Content updates only: white papers, case studies and other insights, events, awards, page content (Home, About, Contact, page headlines, AI check, Awards page) and the media library (downloads) |

The API enforces these rules, not just the menus.

Only @delaplex.com addresses can be used, both when inviting someone and when signing in. New users activate their own account:

1. An Administrator invites someone by name, @delaplex.com email and role. The account is created as **pending**.
2. The person receives a 6-digit activation code by email. It expires after 30 minutes and allows 5 attempts.
3. They open `/admin/#/activate`, enter the code and choose their own password (at least 10 characters).
4. Pending accounts cannot sign in. Admins can **Resend code**, and users can request a new code themselves.

## Security audit log and system log

**Library → Security & logs** is visible only to Administrators and the Master Administrator. Content Managers get "permission denied", and those attempts are logged too.

**Audit log.** One entry is recorded for each of these:

* sign-in success and failure (with the reason), lockouts and sign-out
* account activation, code requests and password changes
* user invites, role changes, password resets and deletions
* every content, page and translation change, with the fields that changed, plus reorders and version restores
* media uploads and deletions
* lead status changes, and exports of leads, subscribers or the log itself, flagged as personal data
* email-settings changes, with the SMTP password never logged
* permission denials and blocked cross-site requests
* viewing the log and running an integrity check

**What each entry captures:**

* UTC time, request ID and a hashed session ID
* the user, their role and whether it's the master account
* the action, target and outcome, and the HTTP method, path and status
* the IP address
* browser and version, operating system and device type
* geography

**Integrity.** Entries are append-only, and there is no edit or delete in the CMS or the API. Each row stores a SHA-256 hash chained to the previous row. **Verify integrity** recomputes the whole chain and reports the first altered entry. **Export CSV** downloads the filtered log, and that export is itself audited.

**Geography.** It's taken from the country, region and city headers that a CDN or proxy in front of the site adds, such as Cloudflare, AWS CloudFront, Vercel or Google. Local and private IPs show as "Local network". To look up locations without a CDN, set `AUDIT_GEO_LOOKUP=true`. This sends the admin's IP to ipapi.co, so it's off by default.

**System log.** It records server start-up, unhandled API errors (with request ID), email delivery failures, sign-in lockouts and form rate-limiting.

## International

URLs follow the pattern `/#/{country}-{lang}/…`, for example `/#/de-de/services`. Regions are managed in the CMS, and each region picks:

* a language, which sets the interface text from Translations
* an office for the footer

Content is translated per item. Each item stores English as its base and only the translated text for other languages. In the CMS, the **EN / DE / FR / ES** bar on every item and page shows how complete each translation is. Pick a language to edit it; links, images and structure always follow English, and anything left untranslated falls back to English. The seed includes German, French and Spanish for all services, insights, industries, partner pages, events and page copy.

Dates follow the local format. The contact form defaults to the visitor's country, and the site suggests a region based on the browser language.

## Reference material

`reference/` holds the captured Genspark design: the original CSS, `data.js`, `i18n.js`, the JSX sources and the images. `npm run import-reference` regenerates `server/seed/content.json` from it, including corrections checked against www.delaplex.com/contact-us (Nov 2026): offices, phone lines, social links and the ISO 27001:2013 wording. To reload the database from the seed, run `npm run seed:reset`. This replaces all content but keeps users, leads and uploads.

## Content from delaplex.com

Page copy, articles, news, case studies and the leadership team come from www.delaplex.com (imported 26 Nov 2026):

- `server/seed/delaplex-com.json` – capability, pillar, industry and partner copy (overview, headline figures, offerings, FAQs), 37 articles and news posts, 11 case studies and 26 leadership profiles. Images are in `server/seed/media/` (`ins-*`, `team-*`).
- `server/seed/longform/{id}.md` – full text of the white papers, the AI Readiness Index report and the webinar page (these are not on delaplex.com; review before publishing).
- `npm run import-reference` merges both into `server/seed/content.json`. A field that takes new English copy loses its old DE/FR/ES translation, so it shows as untranslated in the CMS.
- `npm run content:sync` shows what would change in an existing database; `npm run content:sync -- --apply` applies it. Items someone edited in the CMS are skipped, and every update is saved as a revision you can roll back.

Article and case-study bodies are loaded per page from `/api/insights/{id}`, which keeps the start-up payload small.

## White paper & report downloads

When a visitor fills in the download form on a white paper or report, they get the PDF straight away and by email:

- **The PDF.** If a file is uploaded in the CMS (Insights → *Download file*), that file is used. Otherwise the PDF is generated from the page content with the Delaplex template (`server/pdf.js`): dark cover with the cover image, *What's inside* and contents page, body in the site's typefaces (Urbanist, Manrope, JetBrains Mono — `server/assets/fonts`, SIL Open Font License) with cyan accents, page headers and numbered footers, and an *About Delaplex* back page using the About and Contact page content from the CMS. Generated files are cached in `data/pdf-cache/` and rebuilt automatically after any edit. Editors can check it with **PDF ↗** in the insight editor.
- **The email.** Sent with the SMTP settings from *Email settings*, with the PDF attached and a signed *Download again* link (valid 14 days, `/api/downloads/{id}`). It respects the *Visitor confirmations* switch, and each send is listed in the email log. Without SMTP the email and its attachment are written to `data/outbox/`.
- **The team alert.** Unchanged: lead recipients get the usual alert when *Download request* notifications are on.

## AI readiness self-assessment

`/ai-readiness` (linked from the *AI Readiness Index* report under Insights) follows delaplex.com/check-your-ai-readiness: six 1–5 sliders (strategy, data, technology, adoption, process, people) with a live score and radar chart. Visitors enter their name, work email and organization to unlock the full on-page report: score, maturity level (Exploring → Leading), dimension-by-dimension advice, priority focus areas, a 12-month roadmap, *How Delaplex helps* and *Book my free strategy call* / *Contact Delaplex* calls to action.

- Scoring is done on the server (`shared/assessment.js`, shared with the page). Each submission is stored in the `assessments` table and as an *AI readiness check* lead with the score summary and a report link; the team alert uses the usual notification settings.
- The personalized 5-page PDF report (`assessmentReportPdf` in `server/pdf.js`) is emailed through the SMTP settings and downloadable from a signed link valid for 30 days.
- **Header button:** a highlighted *AI Readiness* button with an icon sits at the end of the main menu (an icon in the header bar and a card at the top of the menu on phones). Edit or switch it off under **Site → Navigation → Highlighted menu button**.
- **Runs with the white papers:** on any insight with *Run the AI readiness assessment on this page* switched on (the AI-Ready Warehouse and AI & Robotics white papers and the AI Readiness Index report), the assessment appears after the content. Completing it sends one email with both the personalized report and that document attached, and the results show both download buttons. On the assessment page itself, the related white paper (*Related white paper* in the CMS) is sent with the report.
- Everything on the page — headline figures, dimensions and questions, advice per score band, level names and thresholds, recommendations, roadmaps and the call to action — is edited under **Pages → AI readiness check** in the CMS (seeded from `server/seed/ai-assessment.json`).

## Banners and page-hero images

- **Home banner:** rotating slides edited under **Pages → Home page → Banner slides** (headline, cyan highlighted words, text, image, two buttons). Seeded with the two delaplex.com home banners plus the original headline. It auto-advances every 7 seconds, pauses on hover or keyboard focus, and respects reduced-motion settings.
- **Page heroes:** every page hero has an image field (Pages → Page headers, Contact page, Investor relations page). The Insights page can also have a different image per filter (case studies, white papers, …). The blue line-art headers are delaplex.com's own section backgrounds.
- On screens narrower than 1000 px, hero images show faded behind the text instead of being hidden.

## Events and meeting requests

- **Events** (Content → Events) each have a page at `/events/{slug}` and appear on `/events` (upcoming / past by date) and in the home event banner (upcoming only).
- Switch on **Take meeting requests** to show a request form (days, time slots and topics you define). **Email meeting requests to** lists the event team; it is never sent to the browser. Empty = the *Event meeting requests* recipients in Email settings.
- Requests are stored separately from leads, in **Library → Event requests**: filter by event and status (new → contacted → scheduled → met / declined / closed), add internal notes, export CSV. Requests for past events are refused.

## Where submissions come from, and who was notified

Every form (contact, downloads, AI readiness, careers, event requests) records the **button / CTA** that led to it, the page it was sent from, the referring site, the first page of the visit and **UTM campaign** codes. Every email the submission triggered is logged on it — recipient and outcome (sent, saved to outbox, failed, or *not sent* and why). Both appear when you open a lead or event request in the CMS. In **Email settings**, each form type can have its own recipients (e.g. downloads → marketing, careers → HR).

## Website assistant (“Ask Delaplex”)

**CMS → Library → Website assistant** (Master and Site administrators). An AI chat on the public site, off until switched on. Visitors leave name, work email and company (a lead of type *chatbot*), then ask questions. Claude (Sonnet 5.5 by default, Haiku 5.5 optional) answers from the published website content only, found by a built-in search index (`server/chat-index.js`, rebuilt after content edits). When a visitor wants sales, pricing or a meeting, the site shows the sales contact set for their region (default contact for the rest), with a “Have sales contact me” button that emails the contact the lead and the conversation. The greeting and suggested questions are content (**Website assistant texts**, translated like other pages). Conversations appear on the lead in **Leads** and in the CSV export, and are deleted after the retention period. Uses the Anthropic API key from Translation settings.

## Tracking & analytics

**CMS → Library → Tracking & analytics** (Master and Site administrators). Enter IDs, not code:

| Tool | ID | Cookie-bar category |
|---|---|---|
| Google Analytics 4 | `G-…` | Analytics |
| Microsoft Clarity | project ID | Analytics |
| Google Ads | `AW-…` + lead conversion label | Marketing |
| Meta Pixel | 15–16 digit pixel ID | Marketing |
| LinkedIn Insight Tag | partner ID + lead conversion ID | Marketing |
| Microsoft Advertising (UET) | tag ID | Marketing |

Plus Google Search Console and Bing Webmaster site-verification codes (added as `<meta>` tags).

- **Consent.** Opt-in in every region. The cookie bar offers Accept all, Reject non-essential and Manage (Analytics / Marketing). A tool loads only after its category is accepted. Withdrawing consent deletes the tools' cookies. Google tools use Consent Mode v2.
- **What is sent.** Page views on every route change, and conversions: enquiries (`generate_lead` / Meta `Lead` / LinkedIn and Google Ads conversions), white-paper downloads (`file_download`) and newsletter sign-ups (`sign_up`). Only the form type, the button that led to it and the campaign are sent, never names, emails or anything a visitor types.
- **Per tool.** An optional list of regions (empty = all). Debug mode sends GA4 events to DebugView. People who sign in to the CMS are not tracked on that browser (option, on by default). Nothing loads in CMS preview.
- **Security.** IDs are checked against a strict format. The Content-Security-Policy of the public pages is opened only to the switched-on tools' hosts; `/admin` and `/api` keep the strict policy. Each save is in the audit log. The Cookie Policy lists the cookies of the tools in use automatically.

## Known limitations / next steps

* **Email:** activation codes use SMTP once `SMTP_HOST` is set; until then they're saved to `data/outbox/`. Lead notifications aren't emailed yet. Leads are stored and exported, and the same mailer can be used from `/api/leads`.
* **Investor documents:** links point to the PDFs hosted on delaplex.in. Some sections on delaplex.in (shareholder forms, shareholding patterns, two announcements) have no files yet; they show “Available on request” until a PDF is uploaded in the CMS.
* **Awards:** taken from delaplex.com (Clutch Leader Awards, India Today) and public press coverage, with source links. LinkedIn and other social posts require a login and could not be read automatically, so add any further awards in the CMS.
* **Gated PDFs:** white papers deliver a PDF only once one is uploaded to the item's **Download file** field.
* **Partner logos:** taken from the partner section of www.delaplex.com (Nov 2026) and trimmed of their transparent padding (`server/seed/media/partner-*.png`). Replace any of them under Company → Partners → Logo. A partner without a logo shows its name instead.
* **Partner pages:** success stories and resources are filled in automatically from related capabilities. Pick specific items on the partner to override this.
* **Routing and SEO:** the site uses hash routing (`#/…`), as the reference did. For per-page SEO, move to path URLs with server-side rendering or prerendering.
* **Translations:** article bodies, legal and investor documents, and job listings (from PyjamaHR) stay in English.
