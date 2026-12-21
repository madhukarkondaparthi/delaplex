#!/usr/bin/env bash
# Backs up the CMS database, encryption key, settings and uploads to /var/www/delaplex/backups (kept 14 days).
set -euo pipefail
APP=/var/www/delaplex; OUT="$APP/backups"; TS=$(date +%Y-%m-%d-%H%M)
DB=$(grep -E '^DB_FILE=' "$APP/shared/.env" | cut -d= -f2); DB=${DB:-$APP/shared/data/cms.sqlite}
[ -f "$DB" ] || { echo "No database yet ($DB)."; exit 0; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/data"
sqlite3 "$DB" ".backup '$TMP/data/cms.sqlite'"               # consistent copy while the site is running
[ -f "$(dirname "$DB")/secret.key" ] && cp "$(dirname "$DB")/secret.key" "$TMP/data/"
cp "$APP/shared/.env" "$TMP/env"
tar -czf "$OUT/delaplex-backup-$TS.tar.gz" -C "$TMP" data env -C "$APP/shared" uploads
chmod 600 "$OUT/delaplex-backup-$TS.tar.gz"
find "$OUT" -name 'delaplex-backup-*.tar.gz' -mtime +14 -delete
echo "Backup: $OUT/delaplex-backup-$TS.tar.gz ($(du -h "$OUT/delaplex-backup-$TS.tar.gz" | cut -f1))"
