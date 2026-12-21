#!/usr/bin/env bash
# Deploy (or roll back) a release of the Delaplex website. Content and uploads are never touched.
#   sudo delaplex-deploy delaplex-website-1.2.2.tar.gz      deploy a new release (.zip works too)
#   sudo delaplex-deploy --rollback                         switch back to the previous release
set -euo pipefail
APP=/var/www/delaplex
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo (or as root)."; exit 1; }
PORT=$(grep -E '^PORT=' "$APP/shared/.env" 2>/dev/null | cut -d= -f2); PORT=${PORT:-4000}

health() {
  for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then return 0; fi; sleep 1
  done; return 1
}
switch_to() { ln -sfn "$1" "$APP/current.new" && mv -Tf "$APP/current.new" "$APP/current"; systemctl restart delaplex; }

if [ "${1:-}" = "--rollback" ]; then
  CUR=$(readlink -f "$APP/current"); PREV=$(ls -1dt "$APP"/releases/*/ | sed 's#/$##' | grep -vx "$CUR" | head -1)
  [ -n "$PREV" ] || { echo "No previous release to roll back to."; exit 1; }
  echo "==> Rolling back to $(basename "$PREV")"; switch_to "$PREV"
  health && echo "Rolled back. $(curl -fsS http://127.0.0.1:$PORT/api/health)" || { echo "!! Health check failed — see: journalctl -u delaplex -n 80"; exit 1; }
  exit 0
fi

PKG="${1:?Usage: sudo delaplex-deploy delaplex-website-<version>.tar.gz|.zip | --rollback}"
[ -f "$PKG" ] || { echo "Package not found: $PKG"; exit 1; }
if [ -f "$PKG.sha256" ]; then (cd "$(dirname "$PKG")" && sha256sum -c "$(basename "$PKG").sha256") || { echo "Checksum mismatch — upload the package again."; exit 1; }; fi

NAME=$(basename "$PKG"); NAME=${NAME%.tar.gz}; NAME=${NAME%.zip}; DEST="$APP/releases/$NAME-$(date +%Y%m%d-%H%M%S)"
echo "==> Unpacking to $DEST"
mkdir -p "$DEST"
case "$PKG" in
  *.zip)
    command -v unzip >/dev/null || apt-get install -y unzip >/dev/null
    TMPX=$(mktemp -d); unzip -q "$PKG" -d "$TMPX"; cp -a "$TMPX"/*/. "$DEST"/; rm -rf "$TMPX" ;;
  *) tar -xzf "$PKG" -C "$DEST" --strip-components=1 ;;
esac
ln -sfn "$APP/shared/.env" "$DEST/.env"

echo "==> Installing production dependencies"
(cd "$DEST" && npm ci --omit=dev --no-audit --no-fund --cache /tmp/delaplex-npm-cache >/dev/null)
chown -R delaplex:delaplex "$DEST"

echo "==> Backing up content before switching"
/usr/local/bin/delaplex-backup >/dev/null 2>&1 || echo "   (backup skipped — first deployment?)"

PREV=$(readlink -f "$APP/current" 2>/dev/null || true)
echo "==> Switching to the new release and restarting"
switch_to "$DEST"
if health; then
  echo "Deployed: $(curl -fsS http://127.0.0.1:$PORT/api/health)"
else
  echo "!! New release failed its health check."; journalctl -u delaplex -n 40 --no-pager || true
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then echo "==> Restoring $(basename "$PREV")"; switch_to "$PREV"; health && echo "Previous release restored."; fi
  exit 1
fi

# Keep the five most recent releases.
ls -1dt "$APP"/releases/*/ | tail -n +6 | xargs -r rm -rf

# Keep this deploy command current: the next deployment uses the version shipped in this release.
# (Copied to a temporary name, then renamed: this script keeps running from the old file.)
for pair in deploy.sh:delaplex-deploy backup.sh:delaplex-backup; do
  src="$DEST/deploy/${pair%%:*}"; dst="/usr/local/bin/${pair##*:}"
  [ -f "$src" ] && install -m 755 "$src" "$dst.new" && mv -f "$dst.new" "$dst" || true
done

[ -f "$APP/shared/data/RESET-LOGIN.txt" ] && echo "CMS sign-in details (new at every deployment and restart): sudo cat $APP/shared/data/RESET-LOGIN.txt"
for f in MASTER-LOGIN.txt INITIAL-ADMIN.txt; do
  [ -f "$APP/shared/data/$f" ] && echo "First sign-in details: sudo cat $APP/shared/data/$f   (save them, then: sudo rm $APP/shared/data/$f)"
done
exit 0
