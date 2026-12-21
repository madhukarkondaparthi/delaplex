#!/usr/bin/env bash
# One-time preparation of a fresh Hostinger VPS (Ubuntu 22.04 / 24.04) for the Delaplex website.
#   sudo bash setup-server.sh delaplex.com you@delaplex.com
# Installs Node.js 24, Nginx, firewall rules, the systemd service, nightly backups and (optionally) a free
# Let's Encrypt SSL certificate. Safe to run again: existing settings and content are kept.
set -euo pipefail
DOMAIN="${1:?Usage: sudo bash setup-server.sh your-domain.com [email-for-ssl-notices]}"
EMAIL="${2:-}"
APP=/var/www/delaplex
HERE="$(cd "$(dirname "$0")" && pwd)"
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo (or as root)."; exit 1; }

echo "==> Installing system packages"
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates gnupg nginx ufw sqlite3 tar unzip cron chrony fail2ban unattended-upgrades

NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "==> Installing Node.js 24 LTS (NodeSource)"
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
echo "    node $(node -v), npm $(npm -v)"

echo "==> App user and folders ($APP)"
id delaplex >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell /usr/sbin/nologin delaplex
mkdir -p "$APP"/releases "$APP"/shared/data "$APP"/shared/uploads "$APP"/backups
if [ ! -f "$APP/shared/.env" ]; then
  sed "s/__DOMAIN__/$DOMAIN/g" "$HERE/env.production.example" > "$APP/shared/.env"
  echo "    created $APP/shared/.env (review it: sudo nano $APP/shared/.env)"
else
  # Settings added in later releases (security): appended once, existing values are kept.
  grep -q '^SITE_URL=' "$APP/shared/.env" || echo "SITE_URL=https://$DOMAIN" >> "$APP/shared/.env"
  grep -q '^ALLOWED_HOSTS=' "$APP/shared/.env" || echo "ALLOWED_HOSTS=$DOMAIN,www.$DOMAIN" >> "$APP/shared/.env"
fi
chown -R delaplex:delaplex "$APP"
chmod 750 "$APP"; chmod 700 "$APP/shared/data" "$APP/backups"; chmod 600 "$APP/shared/.env"

echo "==> systemd service"
install -m 644 "$HERE/delaplex.service" /etc/systemd/system/delaplex.service
systemctl daemon-reload
systemctl enable delaplex >/dev/null

echo "==> Nginx site for $DOMAIN"
install -m 644 "$HERE/nginx-proxy.conf" /etc/nginx/snippets/delaplex-proxy.conf
sed "s/__DOMAIN__/$DOMAIN/g" "$HERE/nginx-delaplex.conf" > /etc/nginx/sites-available/delaplex
ln -sfn /etc/nginx/sites-available/delaplex /etc/nginx/sites-enabled/delaplex
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

echo "==> Firewall (SSH, HTTP, HTTPS)"
ufw default deny incoming >/dev/null; ufw default allow outgoing >/dev/null
ufw limit OpenSSH >/dev/null; ufw allow 'Nginx Full' >/dev/null; ufw --force enable >/dev/null

echo "==> Clock sync (CERT-In: NTP servers of NPL India / NIC, with fallbacks)"
cat > /etc/chrony/sources.d/delaplex-cert-in.sources <<'NTP'
server time.nplindia.org iburst
server samay1.nic.in iburst
server samay2.nic.in iburst
pool ntp.ubuntu.com iburst maxsources 2
NTP
systemctl enable --now chrony >/dev/null 2>&1 || true
chronyc reload sources >/dev/null 2>&1 || systemctl restart chrony || true
timedatectl set-ntp true 2>/dev/null || true

echo "==> Log retention (CERT-In: at least 180 days)"
mkdir -p /etc/systemd/journald.conf.d
cat > /etc/systemd/journald.conf.d/delaplex-retention.conf <<'JOURNAL'
[Journal]
Storage=persistent
SystemMaxUse=4G
MaxRetentionSec=400day
JOURNAL
systemctl restart systemd-journald || true
# Nginx access/error logs: rotated daily, 200 days kept (compressed).
if [ -f /etc/logrotate.d/nginx ]; then
  sed -i -E 's/^(\s*)rotate [0-9]+/\1rotate 200/; s/^(\s*)(weekly|monthly)$/\1daily/' /etc/logrotate.d/nginx
fi

echo "==> Brute-force protection for SSH (fail2ban) and automatic security updates"
cat > /etc/fail2ban/jail.d/delaplex.local <<'F2B'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
F2B
systemctl enable --now fail2ban >/dev/null 2>&1 || true
echo 'APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades

echo "==> Nightly backups (02:30, kept 14 days in $APP/backups)"
install -m 755 "$HERE/backup.sh" /usr/local/bin/delaplex-backup
install -m 755 "$HERE/deploy.sh" /usr/local/bin/delaplex-deploy
echo "30 2 * * * root /usr/local/bin/delaplex-backup >/var/log/delaplex-backup.log 2>&1" > /etc/cron.d/delaplex-backup

if [ -n "$EMAIL" ]; then
  echo "==> SSL certificate (Let's Encrypt)"
  apt-get install -y certbot python3-certbot-nginx
  certbot --nginx --non-interactive --agree-tos -m "$EMAIL" --redirect -d "$DOMAIN" -d "www.$DOMAIN" \
    || certbot --nginx --non-interactive --agree-tos -m "$EMAIL" --redirect -d "$DOMAIN" \
    || echo "!! SSL not installed yet — point the domain's DNS to this server, then run: sudo certbot --nginx -d $DOMAIN -d www.$DOMAIN"
else
  echo "==> Skipping SSL (no email given). Later: sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx -d $DOMAIN -d www.$DOMAIN"
fi

echo
echo "Server ready. Next: sudo delaplex-deploy /path/to/delaplex-website-<version>.tar.gz"
echo "Security notes: see SECURITY.md (two-step verification is required for Administrators; set it up at first sign-in)."
