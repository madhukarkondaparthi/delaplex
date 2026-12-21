#!/usr/bin/env bash
# Loads content into the server: a data package made with `npm run release -- --with-data`, or a nightly backup.
#   sudo bash restore-data.sh delaplex-data-2026-11-26.tar.gz
# Replaces the CMS database, encryption key and uploads (the current ones are backed up first).
set -euo pipefail
APP=/var/www/delaplex; PKG="${1:?Usage: sudo bash restore-data.sh <data-or-backup>.tar.gz}"
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo (or as root)."; exit 1; }
read -r -p "This replaces the website content on this server with $PKG. Continue? [y/N] " ok; [ "$ok" = "y" ] || exit 1
/usr/local/bin/delaplex-backup || true
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
tar -xzf "$PKG" -C "$TMP"
systemctl stop delaplex
install -o delaplex -g delaplex -m 600 "$TMP/data/cms.sqlite" "$APP/shared/data/cms.sqlite"
rm -f "$APP/shared/data/cms.sqlite-wal" "$APP/shared/data/cms.sqlite-shm"
[ -f "$TMP/data/secret.key" ] && install -o delaplex -g delaplex -m 600 "$TMP/data/secret.key" "$APP/shared/data/secret.key"
if [ -d "$TMP/uploads" ]; then rsync -a --delete "$TMP/uploads/" "$APP/shared/uploads/" 2>/dev/null || { rm -rf "$APP/shared/uploads"; cp -a "$TMP/uploads" "$APP/shared/uploads"; }; fi
rm -rf "$APP/shared/data/pdf-cache"
chown -R delaplex:delaplex "$APP/shared"
systemctl start delaplex
echo "Content restored. Sign in with the CMS accounts from the restored database."
