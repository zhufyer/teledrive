# TeleDrive Linux server (local Telegram Bot API + staging)

The Cloudflare Worker alone is limited to 20 MB downloads / 50 MB uploads per Telegram file (cloud Bot API).
Running the **local** `telegram-bot-api` on a small Linux box lifts that to **2000 MB per file**, and lets the
server download/upload big files itself. Everything is exposed to the Worker through a Cloudflare Tunnel —
no open ports.

```
Worker ──► https://botapi.example.com (Cloudflare Tunnel) ──► nginx 127.0.0.1:8081
                                                               ├─ /           → telegram-bot-api --local (127.0.0.1:8082)
                                                               ├─ /file/...   → files on disk (no-store, single pass-through)
                                                               └─ /stage/...  → stage.py (127.0.0.1:8083)
```

## Files (`server/vps/`, install to `/opt/tgapi/`)

| File | What it does |
|---|---|
| `run-botapi.sh` | runs `telegram-bot-api --local` in a loop (reads `TELEGRAM_API_ID/HASH` from `.env`) |
| `nginx.conf` | the local reverse proxy above; 2100 MB bodies, no buffering, `Cache-Control: no-store` on `/file/` |
| `stage.py` | staging service: receives upload parts, joins them on disk and sends **one** Telegram document via `file://` (bigger files → 2000 MB pieces); `upload_from_url` downloads; merges old multi-part files |
| `run-stage.sh` | runs `stage.py` in a loop |
| `run-tunnel.sh` | runs `cloudflared tunnel run --token $(cat tunnel.token)` in a loop |
| `cleanup.sh` | privacy: deletes cached Telegram files older than 20 min and stage dirs older than 6 h, every minute |
| `start.sh` | starts everything in tmux sessions (`botapi`, `tunnel`, `stage`, `cleanup`) + nginx; call it from `~/.bashrc` or a systemd unit |
| `env.example` | template for `/opt/tgapi/.env` |

## Install (Ubuntu/Debian)

```bash
apt install -y tmux nginx python3 curl
mkdir -p /opt/tgapi/{data,tmp,stage} && cp server/vps/* /opt/tgapi/ && chmod +x /opt/tgapi/*.sh /opt/tgapi/stage.py
# telegram-bot-api binary: build from https://github.com/tdlib/telegram-bot-api (or a prebuilt static binary) → /opt/tgapi/telegram-bot-api
cp /opt/tgapi/env.example /opt/tgapi/.env && nano /opt/tgapi/.env       # api_id / api_hash from my.telegram.org
# cloudflared: create a tunnel in Cloudflare Zero Trust, public hostname botapi.example.com → http://127.0.0.1:8081
echo "<TUNNEL_TOKEN>" > /opt/tgapi/tunnel.token && chmod 600 /opt/tgapi/tunnel.token
echo '/opt/tgapi/start.sh >/dev/null 2>&1' >> ~/.bashrc && /opt/tgapi/start.sh
```

Before using the bot with a local server, call `https://api.telegram.org/bot<TOKEN>/logOut` once.
Then set the Worker variable `BOTAPI_URL` to your tunnel host (install-worker.sh asks for it).
