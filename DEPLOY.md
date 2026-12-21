# Deploying to a Hostinger VPS

This guide puts the Delaplex website and CMS on a Hostinger VPS running Ubuntu, behind Nginx with a free SSL certificate. One Node.js process serves the website, the CMS (`/admin`), the API and uploads. Nginx handles HTTPS on ports 80 and 443.

```
Internet ──► Nginx :80/:443 (SSL, gzip, security headers)
               └──► Node.js app on 127.0.0.1:4000  (systemd service "delaplex")
                       ├── /var/www/delaplex/current  → the active release (code only)
                       └── /var/www/delaplex/shared   → .env, data/ (database, key), uploads/   ← your content
```

Releases are swapped in place, so a deployment never touches content. If a new release fails its health check, the previous one comes back automatically.

## What you need

- A Hostinger **VPS** plan. KVM 1 (1 vCPU, 4 GB RAM) is enough for this site. Shared or "Cloud" web hosting cannot run it, because it needs Node.js 24.
- A domain, such as `delaplex.com` or `www.delaplex.com`.
- On your computer: the package `delaplex-website-<version>.tar.gz` (or the identical `.zip`) and its `.sha256` file, built with `npm run release`. The examples below use the `.tar.gz`; with the zip, use the `.zip` name instead. `delaplex-deploy` accepts either.

## 1. Create the server (hPanel)

1. Go to **hPanel → VPS** and choose your server, then **OS & Panel → Operating System**.
2. Pick **Ubuntu 24.04** as a plain OS. Don't choose a control-panel template, because Nginx is set up by the script.
3. Set a strong **root password** (or add your SSH key) and wait for the install to finish.
4. Note the server's **IP address** from the VPS overview.
5. If the Hostinger **firewall** is turned on under **VPS → Security → Firewall**, allow TCP **22**, **80** and **443**.

## 2. Point the domain at the server (DNS)

In **hPanel → Domains → DNS / Nameservers**, or wherever your DNS is hosted, set:

| Type | Name | Points to |
|---|---|---|
| A | `@` | your VPS IP |
| A | `www` | your VPS IP (or CNAME `www` → `@`) |

DNS changes can take anywhere from a few minutes to a few hours. The SSL step in section 3 needs DNS to be working first.

## 3. Prepare the server (once)

Upload the package from your computer (replace the IP and version):

```bash
scp release/delaplex-website-1.8.9.tar.gz release/delaplex-website-1.8.9.tar.gz.sha256 root@YOUR_VPS_IP:/root/
```

Connect to the server:

```bash
ssh root@YOUR_VPS_IP
```

On the server, unpack the deploy scripts and run the setup. Use your domain and an email address for SSL expiry notices:

```bash
cd /root && tar -xzf delaplex-website-1.8.9.tar.gz delaplex-website-1.8.9/deploy
```

With the zip instead, run these two commands:

```bash
apt-get install -y unzip
```

```bash
cd /root && unzip delaplex-website-1.8.9.zip 'delaplex-website-1.8.9/deploy/*'
```

```bash
sudo bash delaplex-website-1.8.9/deploy/setup-server.sh delaplex.com it@delaplex.com
```

The setup does the following:
- Installs **Node.js 24**, **Nginx**, **sqlite3**, the **certbot** SSL tool, **chrony** (clock sync with NPL/NIC time servers), **fail2ban** and automatic security updates.
- Creates the app user `delaplex` and the folders under `/var/www/delaplex`.
- Writes the settings file `/var/www/delaplex/shared/.env`.
- Installs the hardened `delaplex` systemd service, the Nginx site (rate limits, no version banner), firewall rules (SSH, HTTP, HTTPS) and a nightly backup at 02:30.
- Keeps logs for at least 180 days, as CERT-In requires. See [SECURITY.md](SECURITY.md).
- Requests the **Let's Encrypt** certificate for the domain and `www.` and redirects HTTP to HTTPS.

If the SSL step fails because DNS isn't ready yet, run this later:

```bash
sudo certbot --nginx -d delaplex.com -d www.delaplex.com
```

Review the settings before the first deployment. The defaults work, and `SITE_URL` and `ALLOWED_HOSTS` are already filled in from your domain. You can also set `MASTER_PASSWORD` and `SECURITY_CONTACT` here:

```bash
sudo nano /var/www/delaplex/shared/.env
```

## 4. Deploy the website

```bash
sudo delaplex-deploy /root/delaplex-website-1.8.9.tar.gz
```

The deploy command takes these steps:
1. Checks the package checksum.
2. Unpacks it to `/var/www/delaplex/releases/…`.
3. Installs production dependencies.
4. Backs up the content.
5. Switches `current` to the new release and restarts the service.
6. Waits for `/api/health` to respond. If that fails, it switches back to the previous release.

On first start the site loads the seed content (pages, insights, images) and creates the CMS accounts. The deploy output shows where the sign-in details are:

```bash
sudo cat /var/www/delaplex/shared/data/MASTER-LOGIN.txt
```

**Two-step verification.** Administrators, including the master account, set up an authenticator app at their first sign-in. Microsoft Authenticator, Google Authenticator, Authy and 1Password all work. Have your phone ready.

Save the password in your password manager, then delete the file:

```bash
sudo rm /var/www/delaplex/shared/data/MASTER-LOGIN.txt
```

Open `https://delaplex.com` for the site and `https://delaplex.com/admin/` for the CMS.

### Sign-in details at every deployment and restart

From 1.6.6, each start of the site (every `delaplex-deploy` and every restart) gives the three default CMS accounts new passwords: master administrator (cms-master@delaplex.com), site administrator (cms-admin@delaplex.com) and content manager (cms-content@delaplex.com). They are written only to a file that root can read:

```bash
sudo cat /var/www/delaplex/shared/data/RESET-LOGIN.txt
```

`delaplex-deploy` reminds you of this at the end. Administrators keep their authenticator app across resets (set `RESET_LOGINS_MFA=on` in `/var/www/delaplex/shared/.env` to clear it too). Because the passwords change at every start, a password changed under **Account** lasts only until the next deployment or restart, and the default accounts are signed out at each start. Other CMS users are not affected.

To stop it and keep passwords across restarts, add this line to `/var/www/delaplex/shared/.env`, then restart:

```bash
echo 'RESET_LOGINS_ON_START=off' | sudo tee -a /var/www/delaplex/shared/.env && sudo systemctl restart delaplex
```

From 1.6.6, `delaplex-deploy` also updates itself (and `delaplex-backup`) from each release.

### Can't sign in? (password unknown, files deleted, authenticator lost, no SMTP)

The authenticator QR code appears only after a correct password, so start by setting a new password on the server. This needs no email:

```bash
cd /var/www/delaplex/current && sudo -u delaplex node scripts/reset-login.mjs
```

That lists the CMS accounts. To reset all three default logins at once (master administrator, site administrator and content manager; any that are missing are created):

```bash
cd /var/www/delaplex/current && sudo -u delaplex node scripts/reset-login.mjs --defaults --mfa
```

Or set a new password for one account, for example the master account:

```bash
cd /var/www/delaplex/current && sudo -u delaplex node scripts/reset-login.mjs cms-master@delaplex.com
```

Add `--mfa` if the account's authenticator app is lost; it is set up again at the next sign-in. The new passwords are not printed. They are written to a file only the site user can read:

```bash
sudo cat /var/www/delaplex/shared/data/RESET-LOGIN.txt
```

Sign in at `https://delaplex.com/admin/`, scan the QR code with your authenticator app, change the password under **Account**, then delete the file:

```bash
sudo rm /var/www/delaplex/shared/data/RESET-LOGIN.txt
```

Each reset is recorded in the security log. `--create` adds a new Administrator (an @delaplex.com address) if needed.

### Bringing your existing CMS content (optional)

To move the content, users and leads you already have locally instead of starting from the seed content, build the data package as well. On your computer:

```bash
npm run release -- --with-data
```

```bash
scp release/delaplex-data-*.tar.gz root@YOUR_VPS_IP:/root/
```

Then on the server:

```bash
sudo bash /var/www/delaplex/current/deploy/restore-data.sh /root/delaplex-data-2026-11-26.tar.gz
```

The data package contains the CMS users, leads and the encryption key for the stored SMTP password. Transfer it only by `scp`, and delete it from both machines afterwards.

## 5. After going live

1. **Email.** In the CMS go to **Library → Email settings** and enter your SMTP details (Hostinger email typically uses `smtp.hostinger.com`, port 465, SSL). Set **Site URL** to `https://delaplex.com` so links in emails are correct, then use **Send test email**.
2. **Accounts.** Invite the content managers under **Library → Users**. They activate their accounts with a one-time code.
3. **Sign-in cookies.** `COOKIE_SECURE=true` means CMS sign-in only works over **HTTPS**. Install the certificate before signing in.
4. **Security.** Work through the checklist in [SECURITY.md](SECURITY.md) section 4:
   - book a WAPT with a CERT-In-empanelled auditor;
   - name a CERT-In point of contact;
   - switch SSH to key-only.

### Email through Microsoft 365 (OAuth)

Delaplex mail is Microsoft 365. The site sends through the Microsoft Graph API as an app registered in Entra ID, from `auto-notify@delaplex.com`. No mailbox password is stored and SMTP AUTH stays off.

**IT sets up (once):**
1. Register an app in **Microsoft Entra ID → App registrations** (single tenant, no redirect URI).
2. **API permissions → Microsoft Graph → Application permissions → `Mail.Send`**, then **Grant admin consent**.
3. Limit the app to the sending mailbox only: an Exchange **Application Access Policy** (`New-ApplicationAccessPolicy -AccessRight RestrictAccess -PolicyScopeGroupId <mail-enabled security group containing auto-notify@delaplex.com>`) or **RBAC for Applications**. Without this, `Mail.Send` lets the app send as any mailbox.
4. **Certificates & secrets → New client secret.** Note the expiry date.
5. Share the **Directory (tenant) ID**, **Application (client) ID** and the client secret **Value** (not the Secret ID) privately, not by plain email.

`auto-notify@delaplex.com` must be a mailbox (a shared mailbox, which needs no licence, is fine).

**In the CMS** (**Library → Email settings**, Administrators):
1. Tick **Send emails**, choose **Microsoft 365 (OAuth, Microsoft Graph)**.
2. Enter the tenant ID, client ID and client secret. The secret is stored encrypted and never shown again.
3. **From email:** `auto-notify@delaplex.com`. **Public site URL:** `https://delaplex.com`.
4. **Save settings**, then **Check Microsoft sign-in** (confirms the app signs in and has `Mail.Send`), then **Send test email** (confirms it may send as the mailbox).

| Message | Cause | Fix |
|---|---|---|
| client secret is wrong | The Secret ID was entered, or a typo | Enter the secret **Value** |
| client secret has expired | Secrets expire | Ask IT for a new one and enter it |
| does not have the Mail.Send application permission | Permission missing, delegated instead of application, or no admin consent | IT grants the application permission with admin consent |
| not allowed to send as auto-notify@delaplex.com | The access policy doesn't include the mailbox | IT adds the mailbox to the policy group (changes can take up to an hour) |
| is not a Microsoft 365 mailbox | The From address is an alias or doesn't exist | Use the mailbox's primary address |

Attachments over 3 MB (large white papers) are left out and the email points to the download link instead. Each email shows **sent** in **Recent emails**; sent copies are not kept in the mailbox's Sent Items.

The settings can also come from environment variables when nothing is saved in the CMS: `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MAIL_FROM`.

## Updating the site

On your computer, raise `version` in `package.json` and build:

```bash
npm run release
```

```bash
scp release/delaplex-website-1.8.9.tar.gz* root@YOUR_VPS_IP:/root/
```

On the server:

```bash
sudo delaplex-deploy /root/delaplex-website-1.8.9.tar.gz
```

**Upgrading a server set up before version 1.4.0 (security release).** The new Nginx rules, clock sync, log retention and fail2ban come from the setup script. Unpack the new package's `deploy` folder and run the script again. It keeps your settings and content, and adds `SITE_URL` and `ALLOWED_HOSTS` to `.env`:

```bash
cd /root && tar -xzf delaplex-website-1.8.9.tar.gz delaplex-website-1.8.9/deploy && sudo bash delaplex-website-1.8.9/deploy/setup-server.sh delaplex.com
```

Everyone is signed out once by this upgrade, because session tokens are now stored hashed.

To go back to the previous release:

```bash
sudo delaplex-deploy --rollback
```

On the live server, **the CMS is the source of truth**. Content edited there is kept across updates. If a release ships new seed content (new insights, copy updates), preview it, then apply. Items edited in the CMS are skipped:

```bash
cd /var/www/delaplex/current && sudo -u delaplex node scripts/sync-content.mjs
```

Running it without `--apply` only lists the changes. Add `--apply` to make them. Each package carries the previous release's content as a baseline (`server/seed/baseline.json`). A page that still matches it was not edited in the live CMS, so it is updated. Anything edited in the CMS is skipped and listed. Every update is saved as a revision you can roll back from the CMS.

**Upgrading to 1.8.9** (from 1.6.0 or later; includes everything listed for 1.8.8 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **New-subscriber alerts** go to the sales team for the subscriber's website region (Email settings → Sales recipients by region), like the other alerts. Before, they reached no one unless team recipients were set.
- **Chatbot "Have sales contact me"** goes to the same regional sales team as the chat-start alert, plus any contact set for that region in the chatbot settings and the extra handover addresses.
- **Service-form thank-you** now reads "One of our … specialists will be in touch", in every language.

**Upgrading to 1.8.8** (from 1.6.0 or later; includes everything listed for 1.8.7 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **Email through Microsoft 365 with OAuth:** **Library → Email settings → Sending method → Microsoft 365 (OAuth, Microsoft Graph)**. The site signs in as an app registered in Microsoft Entra ID, so no mailbox password, SMTP sign-in or MFA exception is needed. See *Email through Microsoft 365* under section 5.
- **Default sender** is now `auto-notify@delaplex.com`. A server that already saved Email settings keeps its own From address: change it there.

**Upgrading to 1.8.7** (from 1.6.0 or later; includes everything listed for 1.8.6 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **Lead emails by region:** contact, service, download, AI readiness, event and chatbot alerts go to the sales team for the visitor's website region: Americas to sales.usa@delaplex.com, Europe to sales.uk@delaplex.com, India, Asia Pacific, UAE and Global to sales.ind@delaplex.com. Change them in **Library → Email settings → Sales recipients by region**. A form's own recipients and a service's practice team still take precedence; careers and newsletter alerts use the team recipients. Nothing is sent until SMTP is set up in Email settings (Delaplex mail is Microsoft 365: `smtp.office365.com`, port 587, STARTTLS; IT must allow SMTP sign-in for the sending mailbox, or set up a relay).
- **Image sources:** images carried over from the previous delaplex.com are marked **Migrated**, with a link to their source page and an archived copy. Stock photos show the website, photo page and image URL.
- **16 images that looked AI-generated** are replaced by real Unsplash photos: the two home banners (also used on the UKG page), the agentic AI warehouse white paper, the adaptive warehouse, WMS challenges, RPA in logistics, AI in retail, retail advancements, WFM in retail, AI in supply chain, software testing, QA and continuous testing articles, and the UKG integration image. The Image credits page lists the new photographers.
- **After the sync:** in **Library → Media**, delete the images **Library → Image sources** marks “Replaced, not used” (the nine from 1.8.6 and sixteen more). A page edited in the CMS that still uses one is listed by the sync; change its image by hand.

**Upgrading to 1.8.6** (from 1.6.0 or later; includes everything listed for 1.8.5 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **Licensed stock photos:** nine design-draft images with no recorded source are replaced by free Unsplash photos (analytics dashboard, warehouse aisle, robot arms, wearable scanner, supermarket aisle, empty shelves, code on screen, team meeting, business meeting). They are used on the home page, About, industry, partner and resource pages and as white paper and webinar defaults.
- **CMS: Library → Image sources.** A read-only list of every image with its source, photographer, licence, status and how many pages use it. Images uploaded later show as “No licence record” until they are added to the list.
- **New legal page: Image Credits & Copyright** (`/legal/image-credits`), linked from the footer and from section 3 of the Website Terms & Conditions. It credits the photographers, says ownership stays with the original owners and explains how to ask for an image to be removed. Translated into German, French, Spanish and Japanese. Have Delaplex legal review it.
- **After the sync:** in **Library → Media**, delete the nine retired images (`a1.jpg`, `a2.jpg`, `a3.jpg`, `a6.jpg`, `a7.jpg`, `a8.jpg`, `a9.jpg`, `about.jpg`, `hero-case-studies.jpg`). **Library → Image sources** marks them “Replaced, not used”. A page edited in the CMS that still uses one of them is listed by the sync; change its image by hand.

**Upgrading to 1.8.5** (from 1.6.0 or later; includes everything listed for 1.8.4 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **India leadership:** new professional photo for Amit Bhajni. It uses a new file name, so browsers don't show the cached old one.

**Upgrading to 1.8.4** (from 1.6.0 or later; includes everything listed for 1.8.3 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **India leadership:** Aabha Verma (Customer Success Manager) is added after Reshma Kasurde, with her photo and LinkedIn link. Her title is translated into French, Spanish and Japanese; German keeps the English title.

**Upgrading to 1.8.3** (from 1.6.0 or later; includes everything listed for 1.8.2 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **Leadership page:**
  - Singapore and Japan are shown together under “APJ & ANZ Regional Business Representation”.
  - Under Bisham, Justin Cox now comes before Bill Somerton.
  - India leadership adds Kumud Prakash Rao (Business Sales Manager) and Amit Bhajni (Talent Acquisition Manager), with photos and LinkedIn links. The order after Vaibhav Srivastav is now Amit Yadav, Kumud Prakash Rao, Vivek Bhalla, Amit Bhajni.
  - New photos: Nitin Sachdeva on a light gray background, and a retouched photo of Reshma Kasurde. Both use new file names, so browsers don't show the cached old ones.
- **Regions:** Singapore (English) is added under Asia Pacific, and United Arab Emirates (English) is added under Global.
- **Translations:** German, French, Spanish and Japanese are complete for the new headings and job titles.
If the sync lists a leader as edited in the CMS, that leader keeps its current photo and position. Apply the change in the CMS by hand if needed.

**Upgrading to 1.8.2** (from 1.6.0 or later; includes everything listed for 1.8.1 and earlier below). Deploy, then run the sync with `--apply`. Changes:
- **Copy edit: no long dashes.** About 650 sentences in service, partner, industry, landing, investor and legal pages, articles and events were rewritten without long dashes (— or –) used as punctuation; number ranges such as FY 2025–26 are unchanged. The browser title is now “Delaplex | Connecting technology, people and operations”. Interface texts, visitor emails and the AI readiness PDF follow the same style, and the translator and website assistant are told to avoid long dashes.
- **Home page:** the space between sections is halved; “Manhattan” is removed from the “Certified on the platforms you run” card; the Warehouse card opens the Warehouse Management (WMS) page and lists only warehouse services. Each area card has two new optional CMS fields: *Card link* and *Services listed on the card*.
- **Leadership:** Nitin Sachdeva's new photo (new file names, so browsers don't show the cached old one).
- **Translations:** German, French, Spanish and Japanese are fully updated for the rewritten text, and long dashes were also removed from existing translations (interface texts included). The sync applies this only to translations nobody saved in the CMS; translations edited by hand are left as they are (the sync lists the changed items under “translationStyle”).
- **Footer:** DMCA compliance badge (links to the DMCA compliance page for delaplex.com), bottom right, level with the certification tags. The image loads from dmca.com; the existing Content-Security-Policy already allows it.
- **Website assistant** speaks as part of Delaplex (“we”, “our team”) instead of “Delaplex offers…”, in every language.
If the sync lists items as edited in the CMS (for example `page/home` or a leader), those keep their current text; apply the change in the CMS by hand if needed.

**Upgrading to 1.8.1** (from 1.6.0 or later; includes everything listed for 1.8.0 and 1.7.0 below). Deploy, then run the sync with `--apply`. Changes:
- **Website assistant on by default.** If the Anthropic API key is set under Translation settings and the assistant settings were never saved, “Ask Delaplex” appears on all regions straight after the upgrade. To keep it off, open **Library → Website assistant**, untick *On* and save.
- **Sales contacts for every region without setup.** US, UK and India visitors get their own office's details (US: Delaplex, Inc., Atlanta; UK: Blueberry Systems Ltd, Greenford; India: Delaplex Limited, Nagpur); all other regions get the US details. Contacts entered in the CMS still take priority, and a “Contact for all other regions” replaces the US fallback for regions other than US, UK and India.
- **UK footer** shows only the registered address (Greenford). The contact page still lists and highlights both UK offices.
- **Translations:** “AI” is written IA in French and Spanish and KI in German across the site and the assistant (product names such as “Oracle AI World” unchanged). The consent line on all forms now names the country in the visitor's language. Assistant headings, buttons and messages are translated.
- **India office** legal entity corrected to Delaplex Limited in the seed content.
If the sync lists `page/i18n` as edited in the CMS, the new consent wording is not applied there; everything else still is.

**Upgrading to 1.8.0** (from 1.6.0 or later). Includes everything listed for 1.7.0 below (1.7.0 was not released separately). Deploy, then run the sync with `--apply`: it adds the **Website assistant texts** page (greeting and suggested questions) and a short “Website assistant” section at the end of the Privacy Policy (for Delaplex legal review). New in the CMS: **Library → Website assistant** (Master and Site administrators). The assistant (“Ask Delaplex”) starts **off** in 1.8.0 (on by default from 1.8.1). To switch it on: make sure the Anthropic API key is set under Translation settings, enter a default sales contact (and any regional contacts), tick the regions, then save. Visitors leave their name, work email and company (saved as a lead of type *chatbot*, alerting the “Website assistant chats” recipients in Email settings), then ask questions answered by Claude from the published website content only. Sales contact cards always come from these settings. Conversations are kept for 180 days by default, then deleted automatically; the lead stays. A daily conversation cap (default 200) limits cost: roughly 2–3 US cents per answer with Claude Sonnet 5.5. Replies stream over Server-Sent Events, so if a proxy other than the supplied Nginx configuration sits in front of the site, make sure it does not buffer `/api/chat/` responses (the site sends `X-Accel-Buffering: no`).

**Upgrading to 1.7.0** (from 1.6.0 or later). Deploy, then run the sync with `--apply` as for 1.6.8 below (it brings in the new cookie-bar and Cookie Policy texts). New in this release: **Library → Tracking & analytics** in the CMS (Master and Site administrators). Tracking starts **off**: the site loads no third-party scripts until you enter an ID and switch a tool on (Google Analytics 4, Microsoft Clarity, Google Ads, Meta Pixel, LinkedIn Insight Tag, Microsoft Advertising), plus Google Search Console and Bing site-verification codes. Tools load only for visitors who accept their category in the cookie bar (Analytics or Marketing); visitors who accepted before 1.7.0 are asked again once a Marketing tool is on. The Content-Security-Policy is opened only to the hosts of the tools switched on, and the CMS and API keep the strict policy. Saved changes reach visitors within about 30 seconds.

**Upgrading to 1.6.8** (from 1.6.0 or later). Run the sync with `--apply` after deploying. It brings in everything listed for 1.6.7 and earlier below, plus the UK & Europe operational office (Gloucester), listed and highlighted for UK visitors on the contact page (from 1.8.0 the UK footer shows only the registered address). If the sync lists `regions/uk-en` as edited in the CMS, add Gloucester under the UK region's "Other offices highlighted on the contact page" by hand.

**Upgrading to 1.6.7** (from 1.6.0 or later). Run the sync with `--apply` after deploying. It brings in everything listed for 1.6.6 and earlier below, plus:

- the copyright line per region (Delaplex Limited for India, Blueberry Systems Ltd for the UK, Delaplex, Inc. elsewhere);
- the registered UK address (Greenford) in the footer and on the contact page for UK visitors; all other regions except India use the US headquarters;
- Bespoke Software Development under Digital Engineering;
- SOC 2, GDPR and DSPT on the awards page, the footer badges and About us.

If the sync lists `page/settings`, `page/about` or `regions/uk-en` as edited in the CMS, make those changes there by hand (footer badges, About us security items, and the UK region's office).

**Upgrading to 1.6.6** (from 1.6.0 or later). Run the sync with `--apply` after deploying. It brings in everything listed for 1.6.5 and earlier below, plus new sign-in details for the three default CMS accounts at every deployment and restart (see "Sign-in details at every deployment and restart" above). After this first 1.6.6 deployment, read them with `sudo cat /var/www/delaplex/shared/data/RESET-LOGIN.txt`.

**Upgrading to 1.6.5** (from 1.6.0 or later). Run the sync with `--apply` after deploying. It brings in everything listed for 1.6.4 and earlier below, plus:

- the home page's "Strong on their own. Stronger together." section switched off (its text is kept; untick **Hide this section** under Home in the CMS to show it again);
- `reset-login.mjs --defaults`, which sets new passwords for all three default CMS logins in one step.

**Upgrading to 1.6.4** (from 1.6.0 or later). Run the sync with `--apply` after deploying. It brings in everything listed for 1.6.3 and 1.6.2 below, plus the sign-in recovery command `scripts/reset-login.mjs` (see "Can't sign in?" above). There are no content changes beyond 1.6.3.

**Upgrading to 1.6.3** (from 1.6.0, 1.6.1 or 1.6.2). Run the sync with `--apply` after deploying. It brings in everything listed for 1.6.2 below, plus:

- Mark Errington in US leadership, right before Ben Taylor;
- Mansell McCord after Heidi Spencer in US leadership.

**Upgrading to 1.6.2** (from 1.6.0 or 1.6.1). Run the sync with `--apply` after deploying. It brings in:

- 400+ as the employee count on the home page;
- each region's own leadership team first on About us, then US, India, UK, Singapore and Japan;
- UK leadership with two groups under their logos: Blueberry Systems (with Sam Williams, Stewart McCaffery and Tilbe Gursoy) and Bisham Consulting (eight consultants);
- the six India leaders shown to US, Canada and Mexico visitors (editable under About us → Leadership);
- the name Dr. Hari Pratap Elduri on his profile and in the Anaplan Connect Mumbai article;
- India leadership with Prashant Bokade after Akash Saraiya. Content sync now also follows a new order of people and pages, unless they were reordered in the CMS.

The package remembers the content of 1.6.1 and earlier releases, so a server still on 1.6.0 updates the same way.

**Upgrading from 1.6.0 to 1.6.1.** Run the sync with `--apply` after deploying. It brings in:

- grammar and spelling fixes across about 70 pages;
- industry pages without the copied "related posts" text;
- per-country contact details on the contact page;
- tidier landing page search titles and descriptions;
- the Privacy Policy's links to the Cookie Policy.

Their translations come with them.

## Translations (German, French, Spanish, Japanese)

Content is translated with Claude (Anthropic API). Each release carries the translations made so far in `server/seed/translations/machine.json`. After `sudo delaplex-deploy …`, fill them in on the live site. Existing translations, including ones people edited, are never overwritten:

```bash
cd /var/www/delaplex/current && sudo -u delaplex node scripts/sync-content.mjs --apply
```

To translate new or changed content on the server itself, add the API key in the CMS under **Library → Translation settings**, or as `ANTHROPIC_API_KEY=` in `/var/www/delaplex/shared/.env`. Then:

```bash
cd /var/www/delaplex/current && sudo -u delaplex node scripts/translate.mjs
```

That is a dry run showing the words and estimated cost. Add `--apply` to translate through the Message Batches API (half price), and check coverage with `node scripts/verify-i18n.mjs`. With **Translate automatically** switched on in Translation settings, every English page you publish is translated in the background, and machine-translated text is marked for review in the editor.

## Day-to-day operations

| Task | Command |
|---|---|
| Status | `sudo systemctl status delaplex` |
| Live logs | `sudo journalctl -u delaplex -f` |
| Restart | `sudo systemctl restart delaplex` |
| Health | `curl -s http://127.0.0.1:4000/api/health` |
| Backup now | `sudo delaplex-backup` |
| Backups | `ls -lh /var/www/delaplex/backups` (nightly, kept 14 days) |
| Restore a backup | `sudo bash /var/www/delaplex/current/deploy/restore-data.sh /var/www/delaplex/backups/delaplex-backup-<date>.tar.gz` |
| Renew SSL | automatic (certbot timer); test with `sudo certbot renew --dry-run` |
| Nginx config | `/etc/nginx/sites-available/delaplex`, then `sudo nginx -t && sudo systemctl reload nginx` |

Also turn on **Hostinger's VPS snapshots or weekly backups** in hPanel, and copy `/var/www/delaplex/backups` off the server from time to time.

## Troubleshooting

- **502 Bad Gateway.** The app isn't running. Check `sudo journalctl -u delaplex -n 80`. The most common causes are a typo in `.env` or Node.js older than 24 (`node -v`).
- **Can't stay signed in to the CMS.** The site is being reached over `http://`. Install SSL, or temporarily set `COOKIE_SECURE=false` and restart. Sessions also end after 30 minutes without activity (`SESSION_IDLE_MINUTES`).
- **"Misdirected request" (421).** The domain in the address bar isn't in `ALLOWED_HOSTS` in `.env`. Add it, then run `sudo systemctl restart delaplex`.
- **Locked out.** After 5 wrong passwords or codes, an account is locked for 15 minutes. An Administrator can unlock it under **Users**. A lost phone: an Administrator uses **Reset two-step** on the account.
- **"Cross-site request blocked".** The domain used to open the CMS must match the site's own domain. Keep `proxy_set_header Host $host` in the Nginx config.
- **Emails go to `data/outbox`.** SMTP isn't configured or is switched off in **Email settings**. Some VPS providers block outgoing port 25; use 465 or 587.
- **Uploads fail above about 1 MB.** Check that `client_max_body_size 20m;` is in the Nginx site.

## Package contents

`delaplex-website-<version>.tar.gz` contains:
- the built site (`dist/`) and the server (`server/`, `shared/`)
- seed content and images (`server/seed/`)
- the deploy kit (`deploy/`) and the content sync script
- `package.json` / `package-lock.json`, this guide and `BUILD-INFO.json` (version, commit and build time)

It never contains `.env`, the database, the encryption key, login files or uploads. The build refuses to package them.
