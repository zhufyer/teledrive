#!/usr/bin/env bash
# TeleDrive 2.1 — Linux server installer
# Installs: local Telegram Bot API (2000 MB files), nginx, stage.py, cleanup, Cloudflare Tunnel.
# Run as root on Ubuntu / Debian (x86_64 or arm64), from the folder that holds this script and server/vps/.
#   sudo bash install-server.sh
# Non-interactive: TELEGRAM_API_ID=.. TELEGRAM_API_HASH=.. TUNNEL_TOKEN=.. BOT_TOKEN=.. sudo -E bash install-server.sh
set -euo pipefail

DIR=/opt/tgapi
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/server/vps"
say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mxx %s\033[0m\n' "$*"; exit 1; }
ask()  { local v="$1" q="$2" s="${3:-}"; if [ -z "${!v:-}" ]; then if [ "$s" = secret ]; then read -rsp "$q: " "$v"; echo; else read -rp "$q: " "$v"; fi; fi; }

[ "$(id -u)" = 0 ] || die "run as root (sudo bash install-server.sh)"
[ -f "$SRC/stage.py" ] || die "server/vps/ not found next to this script — extract the whole release archive first"
command -v apt-get >/dev/null || die "this installer supports Debian / Ubuntu (apt-get)"

echo "TeleDrive server installer"
echo "Get api_id and api_hash at my.telegram.org -> API development tools."
ask TELEGRAM_API_ID   "Telegram api_id"
ask TELEGRAM_API_HASH "Telegram api_hash" secret
ask TUNNEL_TOKEN      "Cloudflare Tunnel token (Zero Trust -> Networks -> Tunnels; leave empty to skip)" secret
ask BOT_TOKEN         "Bot token, to move the bot to this server (leave empty if already done)" secret
[ -n "$TELEGRAM_API_ID" ] && [ -n "$TELEGRAM_API_HASH" ] || die "api_id and api_hash are required"

say "Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq tmux nginx python3 curl ca-certificates >/dev/null
systemctl disable --now nginx >/dev/null 2>&1 || true   # we run our own nginx config on 127.0.0.1 only

say "Copying files to $DIR"
mkdir -p "$DIR"/{data,tmp,stage}
for f in nginx.conf run-botapi.sh run-stage.sh run-tunnel.sh start.sh cleanup.sh stage.py; do install -m 755 "$SRC/$f" "$DIR/$f"; done
chmod 644 "$DIR/nginx.conf"
umask 077
printf 'TELEGRAM_API_ID=%s\nTELEGRAM_API_HASH=%s\n' "$TELEGRAM_API_ID" "$TELEGRAM_API_HASH" > "$DIR/.env"
[ -n "${TUNNEL_TOKEN:-}" ] && printf '%s\n' "$TUNNEL_TOKEN" > "$DIR/tunnel.token"
umask 022

if [ -x "$DIR/telegram-bot-api" ]; then
  say "telegram-bot-api already installed"
elif [ -n "${TGAPI_BIN:-}" ] && [ -f "$TGAPI_BIN" ]; then
  install -m 755 "$TGAPI_BIN" "$DIR/telegram-bot-api"
else
  say "Building telegram-bot-api from source (10–30 minutes, needs ~2 GB RAM)"
  apt-get install -y -qq git cmake g++ make zlib1g-dev libssl-dev gperf >/dev/null
  B=$(mktemp -d)
  git clone --recursive --depth 1 https://github.com/tdlib/telegram-bot-api.git "$B/src" >/dev/null 2>&1
  cmake -S "$B/src" -B "$B/build" -DCMAKE_BUILD_TYPE=Release >/dev/null
  cmake --build "$B/build" --target telegram-bot-api -j"$(nproc)"
  install -m 755 "$B/build/telegram-bot-api" "$DIR/telegram-bot-api"
  rm -rf "$B"
fi

if [ -s "$DIR/tunnel.token" ] && ! command -v cloudflared >/dev/null; then
  say "Installing cloudflared"
  case "$(uname -m)" in x86_64|amd64) A=amd64;; aarch64|arm64) A=arm64;; armv7l) A=arm;; *) die "unknown CPU $(uname -m)";; esac
  curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$A.deb"
  dpkg -i /tmp/cloudflared.deb >/dev/null && rm -f /tmp/cloudflared.deb
fi

if [ -n "${BOT_TOKEN:-}" ]; then
  say "Logging the bot out of the cloud Bot API (one time)"
  curl -fsS "https://api.telegram.org/bot$BOT_TOKEN/logOut" >/dev/null && echo "ok" || warn "logOut failed (already moved?)"
fi

say "Starting services"
if [ -d /run/systemd/system ]; then
  mk() { cat > "/etc/systemd/system/teledrive-$1.service" <<EOF
[Unit]
Description=TeleDrive $1
After=network-online.target
Wants=network-online.target
[Service]
ExecStart=$2
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF
  }
  mk botapi  "$DIR/run-botapi.sh"
  mk stage   "$DIR/run-stage.sh"
  mk cleanup "$DIR/cleanup.sh"
  mk nginx   "/usr/sbin/nginx -g 'daemon off;' -c $DIR/nginx.conf"
  [ -s "$DIR/tunnel.token" ] && mk tunnel "$DIR/run-tunnel.sh"
  systemctl daemon-reload
  for s in botapi stage cleanup nginx tunnel; do [ -f "/etc/systemd/system/teledrive-$s.service" ] && systemctl enable --now "teledrive-$s" >/dev/null; done
  echo "systemd services: teledrive-{botapi,stage,cleanup,nginx,tunnel}"
else
  # containers without systemd: tmux sessions, started again on every login
  grep -q "$DIR/start.sh" ~/.bashrc 2>/dev/null || echo "$DIR/start.sh >/dev/null 2>&1" >> ~/.bashrc
  ( crontab -l 2>/dev/null | grep -v "$DIR/start.sh"; echo "@reboot $DIR/start.sh" ) | crontab - 2>/dev/null || true
  bash "$DIR/start.sh"
  echo "tmux sessions: botapi, stage, cleanup, tunnel"
fi

sleep 3
say "Checking"
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8081/)
[ "$code" != "000" ] && echo "local Bot API + nginx answer on 127.0.0.1:8081 (HTTP $code)" || warn "nothing on 127.0.0.1:8081 yet — see $DIR/botapi.log and $DIR/nginx.err"

cat <<EOF

Done.
Next:
  1. In the Cloudflare Tunnel, add a public hostname (for example botapi.example.com) -> http://127.0.0.1:8081
  2. Install the Worker with install-worker.sh and give it that hostname as the Bot API URL.
Files: $DIR   (cached Telegram files are deleted after 20 minutes, staging after 6 hours)
EOF
