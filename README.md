# TeleDrive

**Personal cloud storage on Telegram — a Cloudflare Worker, an optional Linux server, a web app, a native Android app, an MCP server for AI assistants, and an offline joiner.**

[فارسی](#فارسی) · Project page: https://dev.staffwind.ir/teledrive/ · [Changelog](CHANGELOG.md) · Current version: **2.1.0**

Files are stored as documents in a **private Telegram channel** through a bot. A small index lives in Cloudflare D1.
With the optional Linux server (local Telegram Bot API) every file is kept as **one Telegram document up to 2000 MB**; bigger files are stored as 2000 MB pieces and joined automatically on download.

## Features

- **Web drive** — folders (empty ones too), search, upload any size, download with resume, 24-hour signed links, edit details (name, folder, type, note), folder picker for moving, multi-select files + folders with an *Actions ▾* menu, two-step delete confirmation. Light & dark, فارسی / English, mobile first.
- **Android app** (`android/`, native Java, ~93 KB, Android 7+) — paste the MCP link and it configures itself; background transfers with notifications; *Share → TeleDrive*; downloads to `Download/TeleDrive`; the same folders / picker / multi-select / edit details as the web app.
- **Linux server** (`server/`) — local `telegram-bot-api` + nginx + `stage.py` + Cloudflare Tunnel: 2000 MB documents, server-side URL uploads, nothing cached longer than 20 minutes.
- **MCP server** (Streamable HTTP) — `list_files`, `list_folders`, `get_file`, `create_upload_link`, `upload_from_url`, `save_text`, `read_text`, `update_file`, `move_files`, `create_folder`, `delete_folder`, `rename_folder`, `merge_parts`, `delete_file`, `storage_stats`, `help`.
- **Agent guide** — [`AGENTS.md`](AGENTS.md), also served at `/agent-guide`.
- **Offline joiner** (`tools/`) — rebuild files from parts downloaded straight from Telegram (`joiner.html`, `tgjoin.py`).

## How it works

```
web / Android / MCP ──► Worker tg-drive-mcp ──► D1 (files, chunks, folders, config)
                              │
                              └──► Bot API ──► private Telegram channel
                                   ├─ cloud api.telegram.org (19 MB parts), or
                                   └─ your Linux server via Cloudflare Tunnel (2000 MB documents)  ← server/
```

## Repository layout

| Path | What |
|---|---|
| `worker.js` | the Cloudflare Worker (single file, deploy as is; UI, joiner and agent guide are embedded) |
| `ui.html`, `tools/joiner.html` | readable copies of the embedded pages |
| `install-server.sh`, `install-worker.sh` | installers |
| `schema.sql` | D1 schema |
| `server/` | Linux server scripts + setup guide |
| `android/` | native Android app source + `build.sh` (no Gradle) |
| `dist/` | built APK + SHA256 |
| `AGENTS.md` | guide for AI agents (REST + MCP) |

## Install

Download `teledrive-2.1.0.tar.gz` from the release (or clone this repo) and extract it. Two scripts set everything up:

**1. Linux server** (Ubuntu/Debian VPS, 1 GB RAM is enough, no open ports needed)
```bash
sudo bash install-server.sh
```
It asks for your Telegram `api_id` / `api_hash` (my.telegram.org), a Cloudflare Tunnel token and your bot token, builds and starts the local Bot API, nginx, `stage.py` and the cleanup job (systemd, or tmux in containers). Then add a public hostname in the tunnel → `http://127.0.0.1:8081`.

**2. Cloudflare Worker** (from any computer with Node.js 18+)
```bash
bash install-worker.sh
```
It signs you in to Cloudflare, creates the D1 database and tables, writes `wrangler.toml`, sets a random access key and deploys. Then open `https://<your-domain>/setup` once to enter the bot token (create the bot with @BotFather, make a private channel and add the bot as admin).

Settings live in Worker variables, so nothing in the code points to a specific server: `APP_ORIGIN`, `DL_ORIGIN`, `BOTAPI_URL` (see `wrangler.toml`). Manual setup: [`server/README.md`](server/README.md).

### MCP
```
https://<your-host>/v1/MCP/<AUTH_KEY>      (also /mcp/<AUTH_KEY>)
```

### Android app
Install [`dist/TeleDrive-2.1.0.apk`](dist/) (or `https://<your-host>/app.apk`), paste your MCP link. Build:
```bash
# JDK 17, android.jar (API 35), build-tools 35 (d8.jar, apksigner.jar), aapt2 + zipalign
SDK=/path/to/sdk KS_PASS=yourpassword ./android/build.sh
```

---

## فارسی

**TeleDrive** یک فضای ابری شخصی روی تلگرام است: فایل‌ها در یک کانال خصوصی تلگرام ذخیره می‌شوند و فهرستشان در Cloudflare D1.

**نسخهٔ 2.1.0 — تغییرات اصلی**
- **سرور لینوکسی (جدید):** Bot API محلی تلگرام پشت Cloudflare Tunnel؛ هر فایل به‌صورت **یک سند تا ۲۰۰۰ مگابایت** ذخیره می‌شود. آپلود از لینک روی خود سرور انجام می‌شود. هیچ فایلی بیشتر از ۲۰ دقیقه روی سرور نمی‌ماند.
- **رفع مشکلات:** دانلودهای بزرگ دیگر نصفه نمی‌مانند؛ ایجنت‌های هوش مصنوعی هم می‌توانند دانلود و آپلود کنند.
- **پوشه‌ها:** پوشهٔ خالی، تغییر نام، انتقال و حذف پوشه.
- **انتقال با انتخابگر پوشه:** مرور پوشه‌ها، رفتن به بالا، ساخت پوشهٔ جدید و «انتقال به اینجا».
- **انتخاب چندتایی** فایل و پوشه با منوی «عملیات ▾» (انتخاب همه، انتقال، حذف).
- **حذف با دو تأیید** و ویرایش مشخصات (نام، پوشه، نوع، توضیحات).
- **اپ اندروید 2.1.0** (بومی): همهٔ قابلیت‌های بالا؛ روی نسخهٔ 2.0.x آپدیت می‌شود.

**نصب:** روی سرور لینوکسی `sudo bash install-server.sh` و بعد روی هر کامپیوتری با Node.js دستور `bash install-worker.sh`. هیچ آدرس ثابتی داخل کد نیست؛ همه از تنظیمات Worker خوانده می‌شود.

راه‌اندازی دستی سرور: [`server/README.md`](server/README.md) · راهنمای ایجنت‌ها: [`AGENTS.md`](AGENTS.md)

## License
MIT
