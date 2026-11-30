#!/bin/bash
# Deploy with only a few seconds of downtime: build the new version next to the live one while it keeps running,
# then warn players and swap. Run from any shell (not inside the server's screen); the server ends up in a detached
# screen session named "geoscents" (watch it with: screen -r geoscents, leave with Ctrl+A then D).
set -e

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# Overridable for testing the script locally
DEPLOY_DIR="${DEPLOY_DIR:-/var/www/html}"
NEXT_DIR="${DEPLOY_DIR}.next"
OLD_DIR="${DEPLOY_DIR}.old"
CHECK_URL="${CHECK_URL:-https://localhost/}"
APP_PATTERN="^node $DEPLOY_DIR/server/app.js"
PM2_PATTERN="pm2 start --no-daemon"
export PATH=/usr/local/bin:$PATH

if [[ "$STY" == *.geoscents ]]; then
    echo "Run this outside the 'geoscents' screen session (the swap closes that session). Detach with Ctrl+A then D."
    exit 1
fi

echo "==> Pulling latest code"
git -C "$REPO_DIR" pull --ff-only
VERSION=$(git -C "$REPO_DIR" rev-parse --short HEAD)
git -C "$REPO_DIR" log -1 --format="    deploying %h %s"

echo "==> Building in $NEXT_DIR (the live site keeps running)"
rm -rf "$NEXT_DIR"
mkdir -p "$NEXT_DIR"
# Everything except the git history (~1GB, not needed to run the site)
tar -C "$REPO_DIR" --exclude=./.git -cf - . | tar -C "$NEXT_DIR" -xf -
# Files that only live in the web folder: certificate validation, and the installed packages (so npm is quick)
[ -d "$DEPLOY_DIR/.well-known" ] && cp -a "$DEPLOY_DIR/.well-known" "$NEXT_DIR/"
[ -d "$DEPLOY_DIR/node_modules" ] && cp -a "$DEPLOY_DIR/node_modules" "$NEXT_DIR/"
# The server tells browsers this, so they know whether they need to reload for new client code
echo "$VERSION" > "$NEXT_DIR/VERSION"
cd "$NEXT_DIR"
npm install --omit=dev
node scripts/build-country-index.js
webpack --mode production

echo "==> Swapping in $VERSION"
if pgrep -f "$APP_PATTERN" > /dev/null; then
    # The server tells players an update is coming, then gets a moment to show it
    pkill -USR2 -f "$APP_PATTERN" || true
    sleep 2
fi
pkill -f "$PM2_PATTERN" || true
for i in 1 2 3 4 5; do
    pgrep -f "$APP_PATTERN" > /dev/null || break
    sleep 1
done
pkill -9 -f "$APP_PATTERN" || true
cd /
rm -rf "$OLD_DIR"
[ -d "$DEPLOY_DIR" ] && mv "$DEPLOY_DIR" "$OLD_DIR"
mv "$NEXT_DIR" "$DEPLOY_DIR"

echo "==> Starting server in screen session 'geoscents'"
screen -S geoscents -X quit > /dev/null 2>&1 || true
cd "$DEPLOY_DIR"
# The game drops root after startup and runs as 'geoscents' (server/app.js dropRoot), which needs to own /scratch.
# Re-chown every deploy, since anything run there by hand as root (scripts, edits) creates root-owned files.
id geoscents >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin geoscents
chown -R geoscents:geoscents /scratch
screen -dmS geoscents bash -c "$PM2_PATTERN 2>&1 | tee ${NPM_LOG:-/root/npm_log}"
for i in $(seq 1 30); do
    if curl -sk -o /dev/null --max-time 2 "$CHECK_URL"; then
        echo "==> Deployed $VERSION, site is up after ~${i}s (previous version kept in $OLD_DIR)"
        exit 0
    fi
    sleep 1
done
echo "!!! Server didn't answer within 30s. Check: screen -r geoscents"
echo "    To roll back: pkill -f '$PM2_PATTERN'; mv $DEPLOY_DIR $NEXT_DIR; mv $OLD_DIR $DEPLOY_DIR; then run the screen line above"
exit 1
