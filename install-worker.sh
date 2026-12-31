#!/usr/bin/env bash
# TeleDrive 2.1 — Cloudflare Worker installer
# Creates the D1 database, writes wrangler.toml, sets the access key and deploys worker.js.
# Needs Node.js 18+ (npx). Sign in once with `npx wrangler login`, or export CLOUDFLARE_API_TOKEN
# (and CLOUDFLARE_ACCOUNT_ID if the token sees several accounts).
#   bash install-worker.sh
# Non-interactive: WORKER_NAME=.. APP_DOMAIN=.. DL_DOMAIN=.. BOTAPI_URL=.. AUTH_KEY=.. bash install-worker.sh
set -euo pipefail
cd "$(dirname "$0")"
say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mxx %s\033[0m\n' "$*"; exit 1; }
ask()  { local v="$1" q="$2" d="${3:-}"; if [ -z "${!v:-}" ]; then read -rp "$q${d:+ [$d]}: " "$v"; [ -z "${!v}" ] && printf -v "$v" '%s' "$d"; fi; true; }

[ -f worker.js ] && [ -f schema.sql ] || die "run this from the TeleDrive folder (worker.js, schema.sql)"
command -v npx >/dev/null || die "Node.js 18+ is needed (npx not found)"
W="npx --yes wrangler@4"

echo "TeleDrive Worker installer"
$W whoami >/dev/null 2>&1 || { say "Sign in to Cloudflare"; $W login; }

ask WORKER_NAME "Worker name" "teledrive"
ask APP_DOMAIN  "Domain for the web app + MCP, on a zone in your Cloudflare account (empty = workers.dev)" ""
ask DL_DOMAIN   "Second domain for download/upload links (recommended for AI agents; empty = same as above)" ""
ask BOTAPI_URL  "Your TeleDrive server URL from install-server.sh (e.g. https://botapi.example.com)" ""
[ -n "$BOTAPI_URL" ] || die "the server URL is required: TeleDrive 2.1 stores files through your Linux server (see install-server.sh)"
case "$BOTAPI_URL" in https://*) ;; *) BOTAPI_URL="https://$BOTAPI_URL";; esac
if [ -z "${AUTH_KEY:-}" ]; then AUTH_KEY=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'); GEN=1; fi

say "Creating D1 database ${WORKER_NAME}-db"
OUT=$($W d1 create "${WORKER_NAME}-db" 2>&1 || true)
DBID=$(printf '%s' "$OUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
if [ -z "$DBID" ]; then
  DBID=$($W d1 list --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s);const x=a.find(d=>d.name===process.argv[1]);console.log(x?x.uuid:"")})' "${WORKER_NAME}-db")
fi
[ -n "$DBID" ] || { echo "$OUT"; die "could not create or find the D1 database"; }
echo "database id: $DBID"

APP_ORIGIN=""; DL_ORIGIN=""
[ -n "$APP_DOMAIN" ] && APP_ORIGIN="https://$APP_DOMAIN"
[ -n "$DL_DOMAIN" ] && DL_ORIGIN="https://$DL_DOMAIN"

say "Writing wrangler.toml"
{
  echo "name = \"$WORKER_NAME\""
  echo 'main = "worker.js"'
  echo 'compatibility_date = "2025-09-01"'
  echo
  if [ -n "$APP_DOMAIN" ] || [ -n "$DL_DOMAIN" ]; then
    echo "routes = ["
    [ -n "$APP_DOMAIN" ] && echo "  { pattern = \"$APP_DOMAIN\", custom_domain = true },"
    [ -n "$DL_DOMAIN" ] && echo "  { pattern = \"$DL_DOMAIN\", custom_domain = true },"
    echo "]"
  else
    echo "workers_dev = true"
  fi
  echo
  echo "[vars]"
  [ -n "$APP_ORIGIN" ] && echo "APP_ORIGIN = \"$APP_ORIGIN\""
  [ -n "$DL_ORIGIN" ] && echo "DL_ORIGIN = \"$DL_ORIGIN\""
  echo "BOTAPI_URL = \"$BOTAPI_URL\""
  echo
  echo "[[d1_databases]]"
  echo 'binding = "DB"'
  echo "database_name = \"${WORKER_NAME}-db\""
  echo "database_id = \"$DBID\""
} > wrangler.toml

say "Creating tables"
$W d1 execute "${WORKER_NAME}-db" --remote --file schema.sql -y >/dev/null

say "Deploying"
DEPLOY=$($W deploy 2>&1) || { echo "$DEPLOY"; die "deploy failed"; }
echo "$DEPLOY" | tail -5
printf '%s' "$AUTH_KEY" | $W secret put AUTH_KEY >/dev/null
umask 077; printf '%s\n' "$AUTH_KEY" > .authkey

BASE="$APP_ORIGIN"
[ -z "$BASE" ] && BASE=$(printf '%s' "$DEPLOY" | grep -oE 'https://[a-zA-Z0-9.-]+\.workers\.dev' | head -1)
cat <<EOF

Done.
  Web app:    $BASE/
  Setup:      $BASE/setup        (enter the access key + your bot token once)
  MCP link:   $BASE/v1/MCP/<access key>
  Android:    install the APK, paste the MCP link
  Access key: ${GEN:+(generated) }saved in ./.authkey — keep it private
EOF
