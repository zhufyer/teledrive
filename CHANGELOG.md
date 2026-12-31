# Changelog

## 2.1.0 — 2026-12-31

**Installers — new**
- `install-server.sh`: one command sets up the Linux server (local Bot API, nginx, stage.py, cleanup, Cloudflare Tunnel; systemd or tmux).
- `install-worker.sh`: creates D1 + tables, writes wrangler.toml, sets the access key, deploys.
- No hard-coded hosts: the Worker reads `APP_ORIGIN`, `DL_ORIGIN`, `BOTAPI_URL` from its variables; the agent guide fills in your own hosts.

**Server (Linux) — new**
- Local `telegram-bot-api` behind Cloudflare Tunnel: up to **2000 MB per stored file** (was 19 MB parts).
- `stage.py`: uploads are joined on the server and stored as ONE Telegram document; `upload_from_url` runs on the server (up to 8 GB, split into 2000 MB pieces); old multi-part files can be merged.
- `cleanup.sh`: nothing is kept on the server — cache > 20 min and staging > 6 h are deleted.

**Worker**
- Fixed truncated big downloads (~150–250 MB): `no-store` on the file origin + single-part pass-through.
- Separate download host (`DL_ORIGIN`) for signed links and REST, so AI agents can download/upload.
- Empty folders are kept (`folders` table); create / delete / rename / move folders.
- Edit details: name, folder, MIME type, note. Bulk move (`POST /api/move`).
- Merge old multi-part files: `POST /api/files/<id>/merge`, `POST /api/merge-all`.
- Agent guide at `/agent-guide` (also `/AGENTS.md`, `/llms.txt`) and MCP `help` tool.
- MCP tools added: `upload_from_url`, `move_files`, `create_folder`, `delete_folder`, `rename_folder`, `merge_parts`, `help`; `update_file` takes `mime`, `note`.

**Web app**
- Folder picker for every move (browse, up, new folder here, move here).
- Multi-select files and folders with a compact *Actions ▾* menu (select all, move, delete).
- Every delete asks **two** confirmations; in-app dialogs instead of browser prompts.
- Stats card only on the home screen.

**Android app 2.1.0** (native, no WebView)
- Same folder picker, ⋮ menus on folders and files, edit details, folder rename/move/delete.
- Long-press to multi-select files and folders; *Actions ▾* bar; Back leaves selection.
- Two-step delete confirmation; stats only on home; empty folders shown.
- Updates 2.0.x in place (same signing key).

## 2.0.x — 2026-12-30
- Native Android app (no WebView), SVG icons, breadcrumb header, Telegram text cards, web redesign.

## 1.1 — 2026-12-29
- First public release: Worker + MCP, bilingual web app, Android app, offline joiner.
