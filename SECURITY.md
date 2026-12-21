# Security controls: WAPT and CERT-In readiness

This document describes the security controls built into the Delaplex website and CMS. It maps them to:

- the **OWASP Top 10 (2021)**, the checklist used in a Web Application Penetration Test (WAPT);
- **OWASP ASVS 4.0 Level 2**;
- **CERT-In**: the Directions of 28 April 2022 under section 70B(6) of the IT Act, and CERT-In's guidelines for secure web applications.

It also lists what Delaplex must do itself, which code can't do.

> **Status:** the controls below are implemented and covered by automated tests (`npm test`). Formal compliance still needs:
> - a WAPT by a **CERT-In-empanelled auditor** on the live server;
> - the organisational steps in section 4.
>
> Fix any findings and re-test before the audit certificate is issued.

## 1. Application controls

| Area | Control | Where |
|---|---|---|
| **Transport** | HTTPS only: Let's Encrypt certificate, HTTP→HTTPS redirect, TLS 1.2/1.3 (certbot defaults), `Strict-Transport-Security: max-age=31536000; includeSubDomains`. | `setup-server.sh`, `server/security.js` |
| **Security headers** | **Content-Security-Policy:**<br>• `default-src 'self'`; `script-src 'self'` (no inline or eval scripts)<br>• `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'self'`<br>• `frame-src` limited to YouTube (nocookie), Vimeo and PyjamaHR<br>• **Tracking tools** (CMS → Tracking & analytics): only vendor IDs are entered, each checked against a strict format, never code. Public pages add to `script-src`/`connect-src`/`frame-src` only the hosts of the tools switched on; the CMS (`/admin`) and the API keep the strict policy. Still no `'unsafe-inline'` or `'eval'`: each vendor's start-up code is in the site bundle. Every change is in the audit log.<br>**Other headers:** `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `X-Permitted-Cross-Domain-Policies`. | `server/security.js` |
| **Information disclosure** | No `X-Powered-By`; Nginx `server_tokens off`. Error responses are generic: no stack traces or parser messages. Hidden files (`.env`, `.git`) are never served. | `server/index.js`, `nginx-delaplex.conf` |
| **HTTP methods** | Only GET, HEAD, POST, PUT, PATCH, DELETE and OPTIONS are accepted. TRACE, TRACK and CONNECT return 405, in both the app and Nginx. | `methodGuard`, Nginx |
| **Host header** | Requests for hosts other than `ALLOWED_HOSTS` / `SITE_URL` are refused with 421. Links in emails always use `SITE_URL`. | `hostGuard`, `notifications.js` |
| **Authentication** | CMS accounts must use `@delaplex.com` and are activated with an emailed one-time code (hashed, 30-minute expiry, 5 attempts). | `server/auth.js` |
| **Password policy** | At least 12 characters, with upper- and lower-case letters, a number and a symbol. Common passwords, the company name and the person's email name are refused. Passwords are stored with bcrypt (cost 12), and the current password can't be reused. | `passwordProblem` |
| **Two-step verification (MFA)** | Authenticator-app codes (TOTP, RFC 6238). Required for Administrators in production (`MFA_REQUIRED=admins`) and optional for others. A code can't be reused. Secrets are encrypted at rest (AES-256-GCM). An Administrator can reset it for a lost phone. | `server/auth.js`, Account and Users screens |
| **Brute force** | **Account:** locked for 15 minutes after 5 wrong passwords or codes, with Administrator unlock.<br>**Per IP:** throttled per IP and email; rate-limited in the app and in Nginx (`limit_req`).<br>**Timing:** unknown accounts take the same time as real ones, so there is no user enumeration. | `server/auth.js`, `rateLimit`, Nginx |
| **Sessions** | Random 256-bit token, stored only as a SHA-256 hash. Cookie flags: `HttpOnly`, `Secure`, `SameSite=Strict` and the `__Host-` prefix. Sessions end after 30 minutes idle or 12 hours at most. A new session is created at every sign-in. Logout, password changes, role changes and MFA resets end the user's sessions. Expired sessions are purged every 10 minutes. | `server/auth.js` |
| **Access control** | Two roles (Administrator, Content manager) are enforced on every API route on the server. The master account is protected. The security and system logs are visible to Administrators only. | `server/index.js`, `shared/schema.js` |
| **CSRF** | Every state-changing request must come from the same origin (`Origin`/`Referer` check). This works together with `SameSite=Strict` cookies. Blocked attempts are written to the audit log. | `sameOrigin` |
| **Input validation** | Server-side length limits on every field. Email and phone formats are checked. Values that must come from a list (service, interests, timeline, status) are checked against the list on the server. Database access uses parameterised SQL only. | `server/index.js` |
| **Output encoding (XSS)** | React escapes all output. CMS Markdown is rendered by an escaping renderer that only allows `http(s)`, `mailto`, `tel` and relative links. The CSP blocks injected scripts. | `web/src/site/store.js` |
| **File uploads** | CMS users only.<br>• **Types:** JPG, PNG, WebP, GIF, SVG and PDF, up to 15 MB.<br>• **Content checks:** the real type is checked from the file's first bytes. SVGs with scripts, event handlers, `javascript:` or external references are refused.<br>• **Storage:** files get random names and are served with a sandboxing CSP. | `uploadProblem`, `server/index.js` |
| **Bots and spam** | Hidden honeypot field, a minimum time to fill in a form, and per-IP limits on every public form. | `looksAutomated`, `rateLimit` |
| **CSV exports** | Cells starting with `= + - @` are neutralised, which prevents formula injection. Every export is recorded in the audit log. | `csvCell` |
| **Caching** | CMS and sign-in responses are sent with `Cache-Control: no-store`. | `securityHeaders` |
| **Secrets** | The SMTP password, the Anthropic API key (translation) and MFA secrets are encrypted with AES-256-GCM (key in `data/secret.key` or `APP_SECRET`). `.env`, the database and keys are never included in a release package. | `server/secret.js`, `scripts/release.mjs` |
| **Audit trail** | Every sign-in (successful or not), lockout, MFA change, permission denial, content change and export is recorded. Entries are tamper-evident (SHA-256 hash chain) with time, user, IP, browser and request id. | `server/audit.js` |
| **Dependencies** | `npm audit` reports 0 known vulnerabilities (checked 30 November 2026). Run it before each release. | `package.json` |
| **Third-party processing** | Machine translation sends published website text (never leads, users or form data) to the Anthropic API. Only Administrators can view or change Translation settings, and every change is audited. | `server/translate.js` |
| **Website assistant (AI chat)** | Off until an Administrator switches it on. Visitors must give name, work email, company and consent first (honeypot, minimum fill time, 5 conversations per IP per day, a daily cap). Each conversation has a random token stored only as a SHA-256 hash. Questions are limited to 1,000 characters and 30 per conversation. The model sees only published website passages and the conversation; it has no tools besides showing the CMS-defined sales contact, so it cannot read leads, users or other data. Prompt-injection attempts are refused by the system rules. Replies are rendered as plain text: only links to pages of this site are clickable, no HTML. The question text is sent to the Anthropic API; transcripts are deleted after the retention period (default 180 days). Settings changes are audited. | `server/chat.js`, `web/src/site/chat.jsx` |
| **Vulnerability reporting** | `/.well-known/security.txt` (RFC 9116). The contact address is set with `SECURITY_CONTACT`. | `securityTxt` |

## 2. Server controls (Hostinger VPS)

`deploy/setup-server.sh` sets all of these up. It is safe to run again on an existing server.

- **Firewall:** `ufw` denies all incoming traffic except SSH, which is rate-limited, plus HTTP and HTTPS. The app listens on `127.0.0.1` only.
- **SSH:** `fail2ban` bans an address after 5 failed SSH logins.
- **Updates:** security updates are installed automatically (`unattended-upgrades`).
- **Service sandbox:** the app runs as an unprivileged `delaplex` user under a hardened systemd unit:
  - no capabilities and `NoNewPrivileges`;
  - read-only system, home, kernel and devices;
  - it can write only to `/var/www/delaplex/shared`.
- **Nginx:** request-rate limits, timeouts against slow requests, a request-size limit, no version banner and no access to hidden files.
- **Backups:** nightly at 02:30, kept 14 days, plus Hostinger snapshots.

## 3. CERT-In Directions (28 April 2022)

| Requirement | How it is met |
|---|---|
| **Clock sync:** ICT clocks must be synchronised with NTP servers of NIC or NPL, or traceable to them. | `chrony` uses `time.nplindia.org`, `samay1.nic.in` and `samay2.nic.in`, with Ubuntu's pool as a fallback. Check with `chronyc sources`. |
| **Log retention:** logs must be kept for 180 days, within India. | **Audit log:** kept in the database indefinitely; it is never deleted by the app.<br>**CMS system log:** kept 400 days (`SYSTEM_LOG_DAYS`, minimum 180).<br>**System journal:** kept 400 days (`journald`).<br>**Nginx logs:** rotated daily and 200 kept. **If the VPS is outside India**, copy the logs to storage in India, or choose a Hostinger data centre in India. |
| **Incident reporting:** report incidents to CERT-In **within 6 hours** of noticing them. | An organisational process (section 4). The audit and system logs in the CMS (**Security & logs**) provide the evidence: who, when, from where. |
| **Point of contact:** designate one and share it with CERT-In. | Organisational (section 4). |
| **Information on request:** provide logs and information when CERT-In asks. | Audit CSV export (**Security & logs → Export**), plus `journalctl` and the Nginx logs. |

## 4. What Delaplex must do

1. **Run a WAPT** with a CERT-In-empanelled auditor against the production URL. Repeat it yearly and after major changes. Send findings to the development team.
2. **Name a CERT-In point of contact** and send the details to CERT-In. Publish an incident-response procedure that includes reporting within 6 hours to `incident@cert-in.org.in`.
3. **Hosting region:** choose a Hostinger VPS in India, or arrange copies of the logs in India (CERT-In log rule).
4. **SSH:** use key-based SSH only. Once your key works, set `PasswordAuthentication no` in `/etc/ssh/sshd_config`. Keep the root password in the company password manager.
5. **Accounts:**
   - Remove CMS users who leave.
   - Review the **Users** list and the **Security & logs** screen monthly.
   - Store the master administrator password and `data/secret.key` in the password manager, and delete `MASTER-LOGIN.txt` after first use.
6. **Mailbox:** create `security@delaplex.com`, or set `SECURITY_CONTACT` to the address that should receive vulnerability reports.
7. **Monthly patching:** apply Node.js and npm updates monthly. Run `npm audit` and `npm test` before each release.

## 5. Known limitations

- **Inline styles:** `style-src` allows `'unsafe-inline'`. React style attributes and the Google Fonts stylesheet need it. Scripts are fully restricted, which is what protects against XSS. Self-hosting the fonts would allow a tighter policy later.
- **External images:** `img-src` allows any `https:` image so editors can reference external images. Uploading images to the CMS is recommended.
- **Distributed attacks:** rate limits are per server, in memory and in Nginx. For protection against large DDoS attacks, put the site behind a CDN or WAF such as Cloudflare or Hostinger's.
