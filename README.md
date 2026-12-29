# TeleDrive

**Free personal cloud storage on Telegram, served by Cloudflare Workers — with a web app, an Android app, an MCP server for AI assistants, and an offline joiner.**

[فارسی](#فارسی) · Project page: https://dev.staffwind.ir/teledrive/

Files are stored as documents in a **private Telegram channel** through a bot. Large files are split into 19 MB parts (the Bot API download limit is 20 MB) and joined again on download. A small index lives in Cloudflare D1. Everything runs on free tiers: Cloudflare Workers Free + D1 Free + Telegram without Premium.

## Features

- **Web drive** — folders, search, upload any size (parallel 19 MB parts, retries), download with resume, 24‑hour signed share links, rename/move/delete. Light & dark, bilingual (فارسی / English), mobile first.
- **Android app** (`android/`) — connects to **any** TeleDrive server (enter its address + access key, or tap the one-tap `teledrive://connect` link from the web app's Settings), native transfers in a foreground service with progress notifications, *Share → TeleDrive* from any app, downloads to `Download/TeleDrive`. ~54 KB APK, Android 7+.
- **MCP server** (Streamable HTTP, JSON) — `list_files`, `list_folders`, `get_file`, `create_upload_link`, `save_text`, `read_text`, `update_file`, `delete_file`, `storage_stats`. Works with claude.ai custom connectors, Claude Desktop, Cursor.
- **Offline joiner** (`tools/`) — rebuild original files from parts downloaded straight from Telegram: a single offline HTML page (`joiner.html`, also served at `/joiner`) and a Python CLI (`tgjoin.py`).
- **Private** — one access key; download/upload links are HMAC‑signed and expire.

## How it works

```
client ──► Worker (tg-drive-mcp) ──► Telegram Bot API ──► private channel (parts)
              │
              └──► D1: files(id, name, folder, size, chunks…), chunks(file_id, idx, tg_file_id, msg_id…)
```

Part files are named `<original name>.<16-hex id>.p0000`, so they can be joined without the index.

Free-plan limits handled: 10 ms CPU (no MTProto; Bot API + streaming only), 50 subrequests per request (very large single-request downloads are served as 206 partial ranges; the web/Android apps download part by part), 100 MB request body (uploads are sent in parts).

## Deploy your own

1. **Telegram**: create a bot with @BotFather, create a private channel, add the bot as admin (post + delete), post one message in the channel.
2. **Cloudflare**:
   ```bash
   npx wrangler d1 create tg-drive          # put the id in wrangler.toml
   npx wrangler secret put AUTH_KEY         # a long random string — your access key
   npx wrangler deploy
   ```
3. Open `https://<your-worker>/setup`, enter the access key and the bot token. The channel is detected automatically (or set `CHANNEL_ID` as a secret / forward a channel message to the bot).
4. Open `https://<your-worker>/` and sign in with the access key.

> If `workers.dev` returns error 1101 on your account, attach a custom domain (Workers → Settings → Domains & Routes).

### MCP

```
https://<your-worker>/mcp/<AUTH_KEY>
```
Claude Desktop / Cursor:
```json
{ "mcpServers": { "teledrive": { "command": "npx", "args": ["mcp-remote", "https://<your-worker>/mcp/<AUTH_KEY>"] } } }
```

### Android app

Install the APK from [`dist/`](dist/) / the project page (or `https://<your-worker>/app.apk`), open it and enter your server address and access key. Any TeleDrive server works — there is nothing to change in the app. Build it yourself without Gradle:

```bash
# needs: JDK 17+, aapt, zipalign, apksigner, android.jar (API 33 for aapt, API 35 for javac), d8.jar
KS_PASS=yourpassword ./android/build.sh
```

The worker serves the published APK at `/app.apk` (config key `apk_file_id` in D1 points to a file in the drive).

### Offline joiner

```bash
python3 tools/tgjoin.py ~/Downloads/Telegram\ Desktop -o restored/
```
or open `tools/joiner.html` in any browser (works offline, also on phones).

### Development

`ui.html` and `tools/joiner.html` are embedded into `worker.js`. After editing them run:
```bash
python3 scripts/embed.py
```

## API (for the web/Android apps)

All `/api/*` calls need header `x-key: <AUTH_KEY>`.

| Method | Path | |
|---|---|---|
| GET | `/api/files?folder=/x&exact=1&q=` | list |
| POST | `/api/files` `{name, folder, size, mime}` | start upload → `{id, chunkSize}` |
| PUT | `/api/files/:id/chunks/:idx` | upload one part (≤ 19 MB) |
| POST | `/api/files/:id/complete` | finish |
| GET | `/api/files/:id` | info + signed `download_url` |
| GET | `/api/files/:id/chunks/:idx` | download one part |
| PATCH | `/api/files/:id` `{name?, folder?}` | rename / move |
| DELETE | `/api/files/:id` | delete (index + Telegram messages) |
| GET | `/api/folders` | folders with counts |
| PUT | `/up/<signed>` | single-request upload (≤ 95 MB) |
| GET | `/dl/<signed>/<name>` | signed download with Range |

## License

MIT

---

## فارسی

**TeleDrive**: فضای ابری شخصی و رایگان روی تلگرام، روی Cloudflare Workers.

- فایل‌ها در یک **کانال خصوصی تلگرام** ذخیره می‌شوند؛ فایل‌های بزرگ به تکه‌های ۱۹ مگابایتی تقسیم و هنگام دانلود دوباره یکی می‌شوند.
- **وب‌اپ** دوزبانه (فارسی/انگلیسی) با پوشه‌بندی، جستجو، لینک اشتراک موقت و حالت شب.
- **اپ اندروید** که به هر سرور TeleDrive وصل می‌شود (آدرس سرور + کلید، یا لینک یک‌لمسی)، با آپلود و دانلود در پس‌زمینه و Share از هر اپی.
- **سرور MCP** برای Claude و Cursor.
- **سرهم‌کن آفلاین** (صفحه HTML و اسکریپت Python) برای ساخت فایل اصلی از تکه‌هایی که مستقیم از تلگرام دانلود شده‌اند.
- همه‌چیز روی پلن‌های رایگان Cloudflare و تلگرام بدون پریمیوم.

راه‌اندازی: بخش «Deploy your own» بالا را دنبال کنید؛ بعد از دیپلوی صفحه `/setup` را باز کنید و کلید دسترسی و توکن ربات را وارد کنید.
