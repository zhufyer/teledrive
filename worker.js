var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
var CHUNK = 32 * 1024 * 1024;
var SLICE = 32 * 1024 * 1024;
var TG_MAX = 2000 * 1024 * 1024;
// Hosts come from Worker variables (see wrangler.toml): APP_ORIGIN, DL_ORIGIN, BOTAPI_URL, BOTAPI_DIR
var APP_ORIGIN = "";
var DL_ORIGIN = "";
var BOTAPI = "https://api.telegram.org";
var BOTAPI_DIR = "/opt/tgapi/data/";
var MAX_URL_UPLOAD = 8 * 1024 * 1024 * 1024;
var PATH_TTL = 10 * 60 * 1e3;
var SUBREQ_BUDGET = 45;
var AGENT_GUIDE = "# TeleDrive \u2014 guide for AI agents\n\nTeleDrive is a personal file drive stored in a private Telegram channel.\nEvery file is kept as ONE Telegram document (up to 2000 MB each; larger files are stored as 2000 MB pieces and joined automatically on download).\n\n## Hosts\n\n| Host | Use |\n|---|---|\n| `{{APP}}` | Web app and MCP endpoint |\n| `{{DL}}` | Download / upload links and the REST API (use this one from agents and scripts) |\n\n- MCP endpoint: `{{APP}}/v1/MCP/<KEY>` (streamable HTTP, JSON-RPC). Call the `help` tool to get this guide.\n- REST auth: header `x-key: <KEY>` (or `Authorization: Bearer <KEY>`, or `?key=<KEY>`).\n- Download and upload links are signed, valid 24 h, and need **no key**.\n- If your platform binds the key to `{{APP_HOST}}`, call the REST API on `{{DL_HOST}}` instead \u2014 it is the same service.\n\n## Quick map\n\n| Task | MCP tool | REST (on {{DL_HOST}}) |\n|---|---|---|\n| List files | `list_files {folder?, query?, limit?}` | `GET /api/files?folder=/X&q=name&limit=200` (`exact=1` = this folder only) |\n| List folders | `list_folders {}` | `GET /api/folders` |\n| File info + download link | `get_file {id}` \u2192 `download_url` | `GET /api/files/<id>` \u2192 `download_url` |\n| Download | \u2014 | `curl -L -o \"<name>\" \"<download_url>\"` |\n| Upload a local file (\u2264 95 MB) | `create_upload_link {name, folder?}` \u2192 `upload_url` | `POST /api/upload-link {name, folder?}` \u2192 `upload_url`, then `curl -T file.bin \"<upload_url>\"` |\n| Upload a big local file (any size) | \u2014 | chunked upload, see below |\n| Upload from a URL (server downloads it) | `upload_from_url {url, name?, folder?, mime?}` | `POST /api/upload-from-url {url, name?, folder?, mime?}` |\n| Save text | `save_text {name, content, folder?}` | \u2014 |\n| Read text | `read_text {id, max_bytes?}` | \u2014 |\n| Edit details (rename, folder, type, note) | `update_file {id, name?, folder?, mime?, note?}` | `PATCH /api/files/<id> {name?, folder?, mime?, note?}` |\n| Move files | `move_files {ids:[...], folder}` | `POST /api/move {ids:[...], folder}` |\n| Create an empty folder | `create_folder {path}` | `POST /api/folders {path}` |\n| Delete a folder (must be empty) | `delete_folder {path}` | `DELETE /api/folders?path=/X` |\n| Rename / move a folder | `rename_folder {from, to}` | `POST /api/folders/rename {from, to}` |\n| Delete a file | `delete_file {id}` | `DELETE /api/files/<id>` |\n| Merge an old multi-part file into one | `merge_parts {id}` | `POST /api/files/<id>/merge` |\n| Totals | `storage_stats {}` | \u2014 |\n\nFolders are plain paths like `/Photos/2026`. They are created automatically when a file is saved or moved into them, or explicitly with `create_folder` (empty folders stay visible).\n\n## Examples\n\n### Download\n```bash\nURL=$(curl -s -H \"x-key: $KEY\" {{DL}}/api/files/<id> | jq -r .download_url)\ncurl -L -o \"file.zip\" \"$URL\"          # resume with: curl -L -C - -o \"file.zip\" \"$URL\"\n```\nRange requests are supported (`Range: bytes=0-1023`). The response always has `content-length`; check the saved size against `size` from `get_file`.\n\n### Upload (single request, up to 95 MB)\n```bash\nUP=$(curl -s -X POST -H \"x-key: $KEY\" -H 'content-type: application/json' {{DL}}/api/upload-link \\\n      -d '{\"name\":\"report.pdf\",\"folder\":\"/Docs\"}' | jq -r .upload_url)    # or MCP create_upload_link\ncurl -T \"./report.pdf\" \"$UP\"              # PUT the raw bytes; returns the file JSON\n```\n\n### Upload any size (chunked, up to 2000 MB per stored piece)\n```bash\nH=\"x-key: $KEY\"; B={{DL}}\nR=$(curl -s -H \"$H\" -H 'content-type: application/json' $B/api/files \\\n     -d '{\"name\":\"big.iso\",\"folder\":\"/ISO\",\"size\":'$(stat -c%s big.iso)'}')\nID=$(echo $R | jq -r .id); CS=$(echo $R | jq -r .chunkSize)     # chunkSize = 32 MB\nsplit -b $CS -d -a 4 big.iso part_\ni=0; for p in part_*; do curl -s -X PUT -H \"$H\" --data-binary @$p $B/api/files/$ID/chunks/$i; i=$((i+1)); done\ncurl -s -X POST -H \"$H\" $B/api/files/$ID/complete      # joins on the server, stores ONE document\n```\nParts may be sent in parallel (2\u20133 at a time) and retried. Each part must be \u2264 95 MB. Index starts at 0 with no gaps.\n\n### Edit / move / delete\n```bash\ncurl -s -X PATCH -H \"$H\" -H 'content-type: application/json' $B/api/files/<id> -d '{\"name\":\"new.zip\",\"folder\":\"/Archive\",\"note\":\"v2 build\"}'\ncurl -s -X POST  -H \"$H\" -H 'content-type: application/json' $B/api/move -d '{\"ids\":[\"<id1>\",\"<id2>\"],\"folder\":\"/Archive\"}'\ncurl -s -X POST  -H \"$H\" -H 'content-type: application/json' $B/api/folders/rename -d '{\"from\":\"/Old\",\"to\":\"/Archive/Old\"}'\ncurl -s -X DELETE -H \"$H\" $B/api/files/<id>\n```\n\n## Rules for agents\n- Never paste file bytes as base64 into a tool call: use an upload link, the chunked API, or `upload_from_url`.\n- Use `get_file` right before downloading; links expire after 24 h.\n- `delete_file` is permanent (removes the Telegram messages too). Confirm with the user first.\n- Errors come back as JSON `{\"error\": \"...\"}` with an HTTP status; a `guide` field points here.\n- Plain-text copy of this guide: `{{DL}}/agent-guide`\n";
var GUIDE_URL = "/agent-guide";
var guideText = () => AGENT_GUIDE.split("{{APP}}").join(APP_ORIGIN).split("{{DL}}").join(DL_ORIGIN).split("{{APP_HOST}}").join(APP_ORIGIN.replace(/^https?:\/\//, "")).split("{{DL_HOST}}").join(DL_ORIGIN.replace(/^https?:\/\//, ""));
var setOrigins = (env, origin) => {
  APP_ORIGIN = (env.APP_ORIGIN || PUBLIC_ORIGIN || origin).replace(/\/+$/, "");
  DL_ORIGIN = (env.DL_ORIGIN || APP_ORIGIN).replace(/\/+$/, "");
  BOTAPI = (env.BOTAPI_URL || "https://api.telegram.org").replace(/\/+$/, "");
  BOTAPI_DIR = env.BOTAPI_DIR || "/opt/tgapi/data/";
  GUIDE_URL = DL_ORIGIN + "/agent-guide";
};
var enc = new TextEncoder();
var json = /* @__PURE__ */ __name((o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", ...cors, ...h } }), "json");
var cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "access-control-expose-headers": "*" };
var now = /* @__PURE__ */ __name(() => Date.now(), "now");
var uid = /* @__PURE__ */ __name(() => crypto.randomUUID().replace(/-/g, "").slice(0, 16), "uid");
var humanSize = /* @__PURE__ */ __name((b) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let n = Number(b) || 0, i = 0;
  while (n >= 1024 && i < 4) {
    n /= 1024;
    i++;
  }
  return i ? `${n.toFixed(1)} ${u[i]}` : `${b} B`;
}, "humanSize");
var schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT NOT NULL DEFAULT '/', size INTEGER NOT NULL DEFAULT 0, mime TEXT, chunk_size INTEGER NOT NULL, chunks INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'uploading', created_at INTEGER, updated_at INTEGER)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS chunks (file_id TEXT NOT NULL, idx INTEGER NOT NULL, tg_file_id TEXT NOT NULL, msg_id INTEGER, size INTEGER NOT NULL, path TEXT, path_at INTEGER, PRIMARY KEY (file_id, idx))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY, created_at INTEGER)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS files_folder ON files(folder)`)
  ]);
  try { await env.DB.prepare("ALTER TABLE files ADD COLUMN note TEXT").run(); } catch {}
  schemaReady = true;
}
__name(ensureSchema, "ensureSchema");
async function cfg(env, k) {
  const r = await env.DB.prepare("SELECT v FROM config WHERE k=?").bind(k).first();
  return r ? r.v : null;
}
__name(cfg, "cfg");
async function setCfg(env, k, v) {
  await env.DB.prepare("INSERT INTO config(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run();
}
__name(setCfg, "setCfg");
async function tgConf(env) {
  const token = env.BOT_TOKEN || await cfg(env, "bot_token");
  const chat = env.CHANNEL_ID || await cfg(env, "channel_id");
  if (!token || !chat) throw new HttpErr(503, "Not configured yet. Open /setup");
  return { token, chat };
}
__name(tgConf, "tgConf");
var HttpErr = class extends Error {
  static {
    __name(this, "HttpErr");
  }
  constructor(s, m) {
    super(m);
    this.status = s;
  }
};
function safeEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
__name(safeEq, "safeEq");
function keyFrom(req, url) {
  const h = req.headers.get("authorization");
  if (h && h.startsWith("Bearer ")) return h.slice(7);
  return req.headers.get("x-key") || url.searchParams.get("key");
}
__name(keyFrom, "keyFrom");
function authed(req, url, env) {
  return safeEq(keyFrom(req, url) || "", env.AUTH_KEY);
}
__name(authed, "authed");
var b64u = /* @__PURE__ */ __name((buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), "b64u");
async function hmac(env, data) {
  const k = await crypto.subtle.importKey("raw", enc.encode(env.AUTH_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}
__name(hmac, "hmac");
async function sign(env, obj) {
  const p = b64u(enc.encode(JSON.stringify(obj)));
  return p + "." + await hmac(env, p);
}
__name(sign, "sign");
async function verify(env, tok) {
  const [p, s] = (tok || "").split(".");
  if (!p || !s || !safeEq(s, await hmac(env, p))) return null;
  const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
  if (o.exp && o.exp < now()) return null;
  return o;
}
__name(verify, "verify");
async function tg(env, method, body) {
  const { token } = await tgConf(env);
  const r = await fetch(`${BOTAPI}/bot${token}/${method}`, body instanceof FormData ? { method: "POST", body } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const d = await r.json();
  if (!d.ok) throw new HttpErr(502, `Telegram ${method}: ${d.description}`);
  return d.result;
}
__name(tg, "tg");
async function stageFetch(env, path, init = {}) {
  const { token } = await tgConf(env);
  return fetch(`${BOTAPI}/stage/${path}`, { ...init, headers: { ...init.headers || {}, "x-bot-token": token } });
}
__name(stageFetch, "stageFetch");
async function stageJob(env, path, body) {
  const r = await stageFetch(env, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const txt = await r.text();
  const line = txt.trim().split("\n").pop() || "{}";
  let d;
  try { d = JSON.parse(line); } catch { throw new HttpErr(502, `stage ${path}: bad reply (HTTP ${r.status})`); }
  if (!d.ok) throw new HttpErr(502, d.error || `stage ${path} failed`);
  return d.result;
}
__name(stageJob, "stageJob");
async function savePieces(env, fileId, pieces) {
  await env.DB.batch(pieces.map((p) => env.DB.prepare("INSERT OR REPLACE INTO chunks(file_id,idx,tg_file_id,msg_id,size) VALUES(?,?,?,?,?)").bind(fileId, p.idx, p.tg_file_id, p.msg_id, p.size)));
}
__name(savePieces, "savePieces");
async function stagePart(env, fileId, idx, body, len) {
  const h = {};
  if (len) h["content-length"] = String(len);
  const r = await stageFetch(env, `part/${fileId}/${idx}`, { method: "PUT", headers: h, body });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw new HttpErr(502, d.error || `staging part ${idx} failed (HTTP ${r.status})`);
  return { idx, size: d.size };
}
__name(stagePart, "stagePart");
async function commitStaged(env, fileId) {
  const f = await getFileRow(env, fileId);
  const { chat } = await tgConf(env);
  await announceFile(env, fileId, f.name, f.size, chat, null);
  const res = await stageJob(env, `commit/${fileId}`, { chat, name: f.name, size: 0 });
  await savePieces(env, fileId, res.pieces);
  await env.DB.prepare("DELETE FROM config WHERE k=?").bind(`staged:${fileId}`).run();
  return res;
}
__name(commitStaged, "commitStaged");
var announceLocks = /* @__PURE__ */ new Map();
var CARD_TYPES = [[/\.(jpe?g|png|gif|webp|heic|svg|bmp)$/i, "IMG", "\u{1F5BC}"], [/\.(mp4|mkv|mov|avi|webm|m4v)$/i, "VID", "\u{1F3AC}"], [/\.(mp3|wav|m4a|flac|ogg|opus|aac)$/i, "AUD", "\u{1F3B5}"], [/\.pdf$/i, "PDF", "\u{1F4D5}"], [/\.(zip|rar|7z|tar|gz|xz|bz2)$/i, "ZIP", "\u{1F5DC}"], [/\.(docx?|odt|rtf)$/i, "DOC", "\u{1F4DD}"], [/\.(xlsx?|csv|ods)$/i, "XLS", "\u{1F4CA}"], [/\.(pptx?|odp)$/i, "PPT", "\u{1F4FD}"], [/\.(apk|aab|xapk)$/i, "APK", "\u{1F4F1}"], [/\.(txt|md|json|js|ts|py|html|css|xml|ya?ml|java|c|cpp|go|rs|sh)$/i, "TXT", "\u{1F4C3}"]];
var cardType = /* @__PURE__ */ __name((n) => {
  for (const t of CARD_TYPES) if (t[0].test(n)) return t;
  return [null, "FILE", "\u{1F4C4}"];
}, "cardType");
var escHtml = /* @__PURE__ */ __name((s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"), "escHtml");
var b64bytes = /* @__PURE__ */ __name((b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0)), "b64bytes");
var PUBLIC_ORIGIN = "";
function fmtDate(ms) {
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms)).replace(",", "") + " (Tehran)";
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  }
}
__name(fmtDate, "fmtDate");
function cardText(row) {
  const t = cardType(row.name);
  const size = Number(row.size) || 0;
  const parts = Number(row.chunks) || Math.max(1, Math.ceil(size / TG_MAX));
  const ext = (String(row.name).split(".").pop() || "file").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || "file";
  const ready = row.status === "ready";
  return [
    `${t[2]} <b>TeleDrive</b> \u00B7 ${ready ? "\u2705 Ready" : row.status === "failed" ? "\u274C Failed" : "\u23F3 Uploading\u2026"}`,
    "\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500",
    `\u{1F4DD} <b>Name:</b> <code>${escHtml(String(row.name).slice(0, 300))}</code>`,
    `\u{1F4E6} <b>Size:</b> ${size > 0 ? humanSize(size) : "?"}${size >= 1024 ? ` <i>(${size.toLocaleString("en-US")} bytes)</i>` : ""}`,
    `\u{1F5D3} <b>Date:</b> ${fmtDate(row.created_at || now())}`,
    `\u{1F3F7} <b>Type:</b> ${t[1]} \u00B7 <code>${escHtml(row.mime || "application/octet-stream")}</code>`,
    `\u{1F9E9} <b>Parts:</b> ${parts}`,
    `\u{1F4C1} <b>Folder:</b> <code>${escHtml(row.folder || "/")}</code>`,
    ...row.note ? [`\u{1F5D2} <b>Note:</b> ${escHtml(String(row.note).slice(0, 300))}`] : [],
    `\u{1F194} <b>ID:</b> <code>${row.id || ""}</code>`,
    "",
    `#${t[1].toLowerCase()}${ext !== t[1].toLowerCase() ? ` #${ext}` : ""} #TeleDrive`
  ].join("\n").slice(0, 1e3);
}
__name(cardText, "cardText");
var cardMarkup = /* @__PURE__ */ __name(() => PUBLIC_ORIGIN ? { inline_keyboard: [[{ text: "\u{1F4C2} Open TeleDrive", url: PUBLIC_ORIGIN + "/" }]] } : void 0, "cardMarkup");
async function sendCard(env, chat, row, size, bytes) {
  row = { ...row, size: row.size || size };
  const text = cardText(row), markup = cardMarkup();
  const whole = bytes && bytes.byteLength > 0 && bytes.byteLength >= (Number(size) || 0);
  if (whole) {
    const t = cardType(row.name);
    let m = null, f = null;
    if (/\.gif$/i.test(row.name)) [m, f] = ["sendAnimation", "animation"];
    else if (t[1] === "IMG" && /\.(jpe?g|png|webp)$/i.test(row.name) && bytes.byteLength <= 10 * 1024 * 1024) [m, f] = ["sendPhoto", "photo"];
    else if (t[1] === "VID" && /\.(mp4|m4v|mov)$/i.test(row.name)) [m, f] = ["sendVideo", "video"];
    else if (t[1] === "AUD" && /\.(mp3|m4a|ogg|opus|aac|flac)$/i.test(row.name)) [m, f] = ["sendAudio", "audio"];
    if (m) {
      try {
        const fd = new FormData();
        fd.append("chat_id", chat);
        fd.append("caption", text);
        fd.append("parse_mode", "HTML");
        fd.append("disable_notification", "true");
        if (markup) fd.append("reply_markup", JSON.stringify(markup));
        if (m === "sendVideo") fd.append("supports_streaming", "true");
        const nm = String(row.name).replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 150);
        fd.append(f, new Blob([bytes], { type: row.mime || "application/octet-stream" }), nm);
        const r = await tg(env, m, fd);
        r._kind = "m";
        return r;
      } catch {
      }
    }
  }
  const r = await tg(env, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", disable_notification: true, link_preview_options: { is_disabled: true }, reply_markup: markup });
  r._kind = "t";
  return r;
}
__name(sendCard, "sendCard");
async function refreshCard(env, id) {
  try {
    const v = await cfg(env, `announce:${id}`);
    if (!v || !/^[mt]:\d+$/.test(v)) return;
    const [kind, mid] = v.split(":");
    const row = await env.DB.prepare("SELECT * FROM files WHERE id=?").bind(id).first();
    if (!row) return;
    const { chat } = await tgConf(env);
    const body = { chat_id: chat, message_id: Number(mid), parse_mode: "HTML", reply_markup: cardMarkup() };
    if (kind === "m") await tg(env, "editMessageCaption", { ...body, caption: cardText(row) });
    else await tg(env, "editMessageText", { ...body, text: cardText(row), link_preview_options: { is_disabled: true } });
  } catch {
  }
}
__name(refreshCard, "refreshCard");
async function announceFile(env, fileId, name, size, chat, bytes) {
  if (announceLocks.has(fileId)) return announceLocks.get(fileId);
  const key = `announce:${fileId}`;
  const task = (async () => {
    if (await cfg(env, key)) return;
    let row = await env.DB.prepare("SELECT * FROM files WHERE id=?").bind(fileId).first();
    if (!row) row = { id: fileId, name, folder: "/", mime: "", created_at: now(), status: "uploading" };
    let m = null;
    try {
      m = await sendCard(env, chat, row, size, bytes);
    } catch {
      m = await tg(env, "sendMessage", { chat_id: chat, text: `Name: ${name}\nSize: ${Number(size) > 0 ? humanSize(size) : "?"}`, disable_notification: true });
    }
    await setCfg(env, key, m && m.message_id ? `${m._kind || "t"}:${m.message_id}` : "1");
  })();
  announceLocks.set(fileId, task);
  try {
    await task;
  } finally {
    announceLocks.delete(fileId);
  }
}
__name(announceFile, "announceFile");
async function sendChunk(env, fileId, idx, bytes, name, totalSize) {
  const { chat } = await tgConf(env);
  await announceFile(env, fileId, name, totalSize, chat, bytes);
  const fd = new FormData();
  fd.append("chat_id", chat);
  fd.append("disable_notification", "true");
  fd.append("caption", `${name} | ${fileId} | part ${idx}`.slice(0, 1e3));
  const safe = String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 150);
  fd.append("document", new File([bytes], `${safe}.${fileId}.p${String(idx).padStart(4, "0")}`, { type: "application/octet-stream" }));
  const m = await tg(env, "sendDocument", fd);
  const doc = m.document;
  await env.DB.prepare("INSERT OR REPLACE INTO chunks(file_id,idx,tg_file_id,msg_id,size) VALUES(?,?,?,?,?)").bind(fileId, idx, doc.file_id, m.message_id, bytes.byteLength).run();
  return { idx, size: bytes.byteLength };
}
__name(sendChunk, "sendChunk");
async function chunkUrl(env, c, force = false) {
  const { token } = await tgConf(env);
  if (force || !c.path || !String(c.path).startsWith(BOTAPI_DIR) || !c.path_at || now() - c.path_at > PATH_TTL) {
    const f = await stageJob(env, "resolve", { file_id: c.tg_file_id });
    c.path = f.file_path;
    c.path_at = now();
    await env.DB.prepare("UPDATE chunks SET path=?, path_at=? WHERE file_id=? AND idx=?").bind(c.path, c.path_at, c.file_id, c.idx).run();
  }
  return `${BOTAPI}/file/bot${token}/${String(c.path).slice(BOTAPI_DIR.length)}`;
}
__name(chunkUrl, "chunkUrl");
var normFolder = /* @__PURE__ */ __name((f) => {
  f = ("/" + (f || "").trim()).replace(/\/+/g, "/");
  return f.length > 1 ? f.replace(/\/$/, "") : "/";
}, "normFolder");
async function getFileRow(env, id) {
  const f = await env.DB.prepare("SELECT * FROM files WHERE id=?").bind(id).first();
  if (!f) throw new HttpErr(404, "file not found");
  return f;
}
__name(getFileRow, "getFileRow");
async function createFile(env, { name, folder, size, mime }) {
  if (!name) throw new HttpErr(400, "name required");
  const id = uid(), t = now();
  await env.DB.prepare("INSERT INTO files(id,name,folder,size,mime,chunk_size,chunks,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(id, String(name).slice(0, 255), normFolder(folder), Number(size) || 0, mime || "application/octet-stream", CHUNK, 0, "uploading", t, t).run();
  await setCfg(env, `staged:${id}`, "1");
  return { id, chunkSize: CHUNK };
}
__name(createFile, "createFile");
async function completeFile(env, id) {
  if (await cfg(env, `staged:${id}`)) await commitStaged(env, id);
  const f = await getFileRow(env, id);
  const r = await env.DB.prepare("SELECT COUNT(*) n, COALESCE(SUM(size),0) s, COALESCE(MAX(idx),-1) m FROM chunks WHERE file_id=?").bind(id).first();
  if (r.n !== r.m + 1) throw new HttpErr(409, `missing parts: have ${r.n}, highest index ${r.m}`);
  await env.DB.prepare("UPDATE files SET status='ready', chunks=?, size=?, updated_at=? WHERE id=?").bind(r.n, r.s, now(), id).run();
  await refreshCard(env, id);
  return { ...f, status: "ready", chunks: r.n, size: r.s };
}
__name(completeFile, "completeFile");
async function deleteFile(env, id) {
  const f = await getFileRow(env, id);
  const { results } = await env.DB.prepare("SELECT msg_id FROM chunks WHERE file_id=?").bind(id).all();
  const ids = results.map((r) => r.msg_id).filter(Boolean);
  const ann = Number(String(await cfg(env, `announce:${id}`) || "").replace(/^[mt]:/, ""));
  if (ann > 1) ids.push(ann);
  let tgDeleted = true;
  const { chat } = await tgConf(env);
  for (let i = 0; i < ids.length; i += 100) {
    try {
      await tg(env, "deleteMessages", { chat_id: chat, message_ids: ids.slice(i, i + 100) });
    } catch {
      tgDeleted = false;
    }
  }
  await env.DB.batch([env.DB.prepare("DELETE FROM chunks WHERE file_id=?").bind(id), env.DB.prepare("DELETE FROM files WHERE id=?").bind(id), env.DB.prepare("DELETE FROM config WHERE k=?").bind(`announce:${id}`)]);
  return { deleted: f.name, telegram_messages_removed: tgDeleted };
}
__name(deleteFile, "deleteFile");
async function listFiles(env, { folder, query, limit, exact } = {}) {
  let sql = "SELECT id,name,folder,size,mime,note,chunks,status,created_at,updated_at FROM files WHERE 1=1", b = [];
  if (folder && exact) {
    sql += " AND folder=?";
    b.push(normFolder(folder));
  } else if (folder) {
    sql += " AND (folder=? OR folder LIKE ?)";
    const nf = normFolder(folder);
    b.push(nf, (nf === "/" ? "" : nf) + "/%");
  }
  if (query) {
    sql += " AND name LIKE ?";
    b.push(`%${query}%`);
  }
  sql += " ORDER BY updated_at DESC LIMIT ?";
  b.push(Math.min(Number(limit) || 200, 1e3));
  return (await env.DB.prepare(sql).bind(...b).all()).results;
}
__name(listFiles, "listFiles");
async function updateFile(env, id, { name, folder, mime, note } = {}) {
  await getFileRow(env, id);
  const set = [], b = [];
  if (name !== void 0 && name !== null && String(name).trim()) { set.push("name=?"); b.push(String(name).trim().slice(0, 255)); }
  if (folder !== void 0 && folder !== null) { set.push("folder=?"); b.push(normFolder(folder)); }
  if (mime !== void 0 && mime !== null && String(mime).trim()) { set.push("mime=?"); b.push(String(mime).trim().slice(0, 120)); }
  if (note !== void 0 && note !== null) { set.push("note=?"); b.push(String(note).slice(0, 2000)); }
  if (set.length) await env.DB.prepare(`UPDATE files SET ${set.join(",")}, updated_at=? WHERE id=?`).bind(...b, now(), id).run();
  await refreshCard(env, id);
  return getFileRow(env, id);
}
async function moveFiles(env, { ids, folder } = {}) {
  if (!Array.isArray(ids) || !ids.length) throw new HttpErr(400, "ids required");
  const nf = normFolder(folder), t = now();
  await env.DB.batch(ids.map((id) => env.DB.prepare("UPDATE files SET folder=?, updated_at=? WHERE id=?").bind(nf, t, String(id))));
  for (const id of ids.slice(0, 20)) await refreshCard(env, String(id));
  return { moved: ids.length, folder: nf };
}
__name(moveFiles, "moveFiles");
async function renameFolder(env, { from, to } = {}) {
  const a = normFolder(from), z = normFolder(to);
  if (a === "/") throw new HttpErr(400, "cannot rename the root folder");
  if (z === a) return { renamed: 0, from: a, to: z };
  if (z.startsWith(a + "/")) throw new HttpErr(400, "cannot move a folder into itself");
  const r = await env.DB.prepare("UPDATE files SET folder = ? || substr(folder, ?), updated_at=? WHERE folder=? OR folder LIKE ?").bind(z === "/" ? "" : z, a.length + 1, now(), a, a + "/%").run();
  await env.DB.prepare("UPDATE files SET folder='/' WHERE folder=''").run();
  const zz = z === "/" ? "" : z;
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO folders(path,created_at) SELECT ? || substr(path, ?), created_at FROM folders WHERE path=? OR path LIKE ?").bind(zz, a.length + 1, a, a + "/%"),
    env.DB.prepare("DELETE FROM folders WHERE path=? OR path LIKE ?").bind(a, a + "/%"),
    env.DB.prepare("DELETE FROM folders WHERE path=''")
  ]);
  if (z !== "/") await createFolder(env, { path: z });
  return { renamed: r.meta && r.meta.changes || 0, from: a, to: z };
}
__name(renameFolder, "renameFolder");
async function listFolders(env) {
  const { results } = await env.DB.prepare("SELECT folder, COUNT(*) files, SUM(size) bytes FROM files GROUP BY folder ORDER BY folder").all();
  const seen = new Set(results.map((r) => r.folder));
  const ex = (await env.DB.prepare("SELECT path FROM folders").all()).results;
  for (const r of ex) if (!seen.has(r.path)) { results.push({ folder: r.path, files: 0, bytes: 0 }); seen.add(r.path); }
  return results.sort((a, b) => a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0);
}
__name(listFolders, "listFolders");
async function createFolder(env, { path } = {}) {
  const p = normFolder(path);
  if (p === "/") return { folder: "/" };
  const parts = p.split("/").filter(Boolean); let a = ""; const t = now();
  await env.DB.batch(parts.map((q) => { a += "/" + q; return env.DB.prepare("INSERT OR IGNORE INTO folders(path,created_at) VALUES(?,?)").bind(a, t); }));
  return { folder: p, created: true };
}
__name(createFolder, "createFolder");
async function deleteFolder(env, { path } = {}) {
  const p = normFolder(path);
  if (p === "/") throw new HttpErr(400, "cannot delete the root folder");
  const n = await env.DB.prepare("SELECT COUNT(*) n FROM files WHERE folder=? OR folder LIKE ?").bind(p, p + "/%").first();
  if (n && n.n > 0) throw new HttpErr(409, "folder is not empty (" + n.n + " files). Move or delete its files first");
  const r = await env.DB.prepare("DELETE FROM folders WHERE path=? OR path LIKE ?").bind(p, p + "/%").run();
  return { deleted: p, folders: r.meta && r.meta.changes || 0 };
}
__name(deleteFolder, "deleteFolder");
async function mergeFile(env, id) {
  const f = await getFileRow(env, id);
  if (f.status !== "ready") throw new HttpErr(409, "file is not ready");
  const { results: parts } = await env.DB.prepare("SELECT * FROM chunks WHERE file_id=? ORDER BY idx").bind(id).all();
  const total = parts.reduce((a, c) => a + c.size, 0);
  if (parts.length <= Math.max(1, Math.ceil(total / TG_MAX))) return { id, name: f.name, merged: false, chunks: parts.length };
  const { chat } = await tgConf(env);
  const res = await stageJob(env, "merge", { fid: id, chat, name: f.name, size: total, parts: parts.map((c) => c.tg_file_id) });
  await env.DB.batch([env.DB.prepare("DELETE FROM chunks WHERE file_id=?").bind(id), ...res.pieces.map((p) => env.DB.prepare("INSERT INTO chunks(file_id,idx,tg_file_id,msg_id,size) VALUES(?,?,?,?,?)").bind(id, p.idx, p.tg_file_id, p.msg_id, p.size)), env.DB.prepare("UPDATE files SET chunks=?, size=? WHERE id=?").bind(res.pieces.length, res.size, id)]);
  const old = parts.map((c) => c.msg_id).filter(Boolean);
  for (let i = 0; i < old.length; i += 100) {
    try { await tg(env, "deleteMessages", { chat_id: chat, message_ids: old.slice(i, i + 100) }); } catch {}
  }
  await refreshCard(env, id);
  return { id, name: f.name, merged: true, before: parts.length, chunks: res.pieces.length, size: res.size };
}
__name(mergeFile, "mergeFile");
__name(updateFile, "updateFile");
async function uploadStream(env, fileId, name, stream, startIdx = 0, maxBytes = Infinity) {
  const totalSize = (await getFileRow(env, fileId)).size;
  const reader = stream.getReader();
  let buf = new Uint8Array(CHUNK), fill = 0, idx = startIdx, total = 0;
  const checkSize = /* @__PURE__ */ __name((n) => {
    if (total + n > maxBytes) throw new HttpErr(413, `file exceeds ${Math.round(maxBytes / 1048576)} MB limit`);
  }, "checkSize");
  for (; ; ) {
    const { done, value } = await reader.read();
    if (value) {
      let off = 0;
      while (off < value.length) {
        const n = Math.min(CHUNK - fill, value.length - off);
        buf.set(value.subarray(off, off + n), fill);
        fill += n;
        off += n;
        if (fill === CHUNK) {
          checkSize(fill);
          await sendChunk(env, fileId, idx++, buf, name, totalSize);
          total += fill;
          buf = new Uint8Array(CHUNK);
          fill = 0;
        }
      }
    }
    if (done) break;
  }
  if (fill > 0 || idx === startIdx) {
    checkSize(fill);
    await sendChunk(env, fileId, idx++, buf.slice(0, fill), name, totalSize);
    total += fill;
  }
  return { parts: idx - startIdx, bytes: total };
}
__name(uploadStream, "uploadStream");
async function streamFile(env, f, req) {
  const { results: parts } = await env.DB.prepare("SELECT * FROM chunks WHERE file_id=? ORDER BY idx").bind(f.id).all();
  const size = parts.reduce((a, c) => a + c.size, 0);
  let start = 0, end = size - 1, status = 200;
  const rh = req.headers.get("range");
  if (rh) {
    const m = /bytes=(\d*)-(\d*)/.exec(rh);
    if (m) {
      if (m[1] === "" && m[2]) {
        start = Math.max(0, size - Number(m[2]));
      } else {
        start = Number(m[1] || 0);
        if (m[2]) end = Math.min(Number(m[2]), size - 1);
      }
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}`, ...cors } });
      status = 206;
    }
  }
  const need = [];
  let pos = 0;
  for (const c of parts) {
    const cs = pos, ce = pos + c.size - 1;
    if (ce >= start && cs <= end) need.push({ c, from: Math.max(0, start - cs), to: Math.min(c.size - 1, end - cs) });
    pos += c.size;
  }
  let budget = SUBREQ_BUDGET, served = [];
  for (const n of need) {
    const cost = n.c.path && String(n.c.path).startsWith(BOTAPI_DIR) && now() - n.c.path_at < PATH_TTL ? 1 : 2;
    if (budget - cost < 0) break;
    budget -= cost;
    served.push(n);
  }
  if (served.length < need.length) {
    status = 206;
    const last = served[served.length - 1];
    let p = 0;
    for (const c of parts) {
      if (c.idx === last.c.idx) {
        end = p + last.to;
        break;
      }
      p += c.size;
    }
  }
  const h = { ...cors, "accept-ranges": "bytes", "content-type": f.mime || "application/octet-stream", "content-length": String(end - start + 1), "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` };
  if (status === 206) h["content-range"] = `bytes ${start}-${end}/${size}`;
  if (served.length === 1) {
    const n = served[0], part = n.from > 0 || n.to < n.c.size - 1;
    const ri = part ? { headers: { range: `bytes=${n.from}-${n.to}` } } : {};
    let r = await fetch(await chunkUrl(env, n.c), ri);
    if (r.status === 404) r = await fetch(await chunkUrl(env, n.c, true), ri);
    if (!r.ok) throw new HttpErr(502, `part ${n.c.idx}: HTTP ${r.status}`);
    if (!part || r.status === 206) return new Response(r.body, { status, headers: h });
  }
  const { readable: body, writable } = new TransformStream();
  (async () => {
    try {
      for (const n of served) {
        const part = n.from > 0 || n.to < n.c.size - 1;
        const ri = part ? { headers: { range: `bytes=${n.from}-${n.to}` } } : {};
        let r = await fetch(await chunkUrl(env, n.c), ri);
        if (r.status === 404) r = await fetch(await chunkUrl(env, n.c, true), ri);
        if (!r.ok) throw new Error(`part ${n.c.idx}: HTTP ${r.status}`);
        if (part && r.status !== 206) {
          const ab = new Uint8Array(await r.arrayBuffer());
          const w = writable.getWriter();
          await w.write(ab.subarray(n.from, n.to + 1));
          w.releaseLock();
        } else {
          await r.body.pipeTo(writable, { preventClose: true });
        }
      }
      await writable.close();
    } catch (e) {
      await writable.abort(e).catch(() => {});
    }
  })();
  return new Response(body, { status, headers: h });
}
__name(streamFile, "streamFile");
async function downloadLink(env, origin, f, hours = 24) {
  const t = await sign(env, { t: "dl", id: f.id, exp: now() + hours * 36e5 });
  return `${DL_ORIGIN}/dl/${t}/${encodeURIComponent(f.name)}`;
}
__name(downloadLink, "downloadLink");
async function uploadLink(env, origin, name, folder, hours = 24) {
  const t = await sign(env, { t: "up", name, folder: normFolder(folder), exp: now() + hours * 36e5 });
  return `${DL_ORIGIN}/up/${t}`;
}
__name(uploadLink, "uploadLink");
function remoteFileName(url, disposition) {
  let name = "";
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition || "");
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(disposition || "");
  try {
    if (star) name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    else if (plain) name = plain[1];
    else name = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
  } catch {
    name = "";
  }
  return (name || "download").slice(0, 255);
}
__name(remoteFileName, "remoteFileName");
async function uploadFromUrl(env, { url, name, folder, mime } = {}) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new HttpErr(400, "invalid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new HttpErr(400, "only HTTP(S) URLs are allowed");
  if (u.username || u.password) throw new HttpErr(400, "URLs containing credentials are not allowed");
  const { id } = await createFile(env, { name: name || remoteFileName(u, ""), folder, size: 0, mime: mime || "application/octet-stream" });
  await env.DB.prepare("DELETE FROM config WHERE k=?").bind(`staged:${id}`).run();
  try {
    const { chat } = await tgConf(env);
    const res = await stageJob(env, "fetch", { url: u.href, fid: id, chat, name: name || null, max: MAX_URL_UPLOAD });
    if (res.status && res.status >= 400) throw new HttpErr(502, `remote download failed (HTTP ${res.status})`);
    await savePieces(env, id, res.pieces);
    const ct = mime || (res.content_type || "").split(";")[0].trim() || "application/octet-stream";
    await env.DB.prepare("UPDATE files SET name=?, mime=?, size=?, updated_at=? WHERE id=?").bind(String(res.name || name || "download").slice(0, 255), ct, res.size, now(), id).run();
    await announceFile(env, id, res.name || name, res.size, chat, null);
    return await completeFile(env, id);
  } catch (e) {
    await env.DB.prepare("UPDATE files SET status='failed', updated_at=? WHERE id=?").bind(now(), id).run().catch(() => {
    });
    throw e;
  }
}
__name(uploadFromUrl, "uploadFromUrl");
var TOOLS = [
  { name: "list_files", description: "List files stored in the Telegram drive. Optional folder filter (includes subfolders) and name search.", inputSchema: { type: "object", properties: { folder: { type: "string" }, query: { type: "string" }, limit: { type: "number" } } } },
  { name: "list_folders", description: "List all folders with file counts and total size.", inputSchema: { type: "object", properties: {} } },
  { name: "get_file", description: "Get a file's details and a temporary download link (valid 24h, supports resume/Range). The link is on the download host and needs no key; fetch it directly (curl -L -o file URL).", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "create_upload_link", description: "Create a temporary upload link. The user PUTs the raw file body to it (curl -T file URL), up to 95 MB per request; it is stored as one Telegram document. For bigger files use the web drive page or upload_from_url (stored whole, up to 2000 MB per Telegram document).", inputSchema: { type: "object", properties: { name: { type: "string" }, folder: { type: "string" } }, required: ["name"] } },
  { name: "upload_from_url", description: "Download a file directly from an HTTP(S) URL and store it in the Telegram drive. No base64 or text chunks needed. Optional name, folder and mime.", inputSchema: { type: "object", properties: { url: { type: "string" }, name: { type: "string" }, folder: { type: "string" }, mime: { type: "string" } }, required: ["url"] } },
  { name: "save_text", description: "Save text content (notes, code, markdown, JSON) as a file in the drive.", inputSchema: { type: "object", properties: { name: { type: "string" }, content: { type: "string" }, folder: { type: "string" } }, required: ["name", "content"] } },
  { name: "read_text", description: "Read a text file from the drive (first max_bytes bytes, default 200000).", inputSchema: { type: "object", properties: { id: { type: "string" }, max_bytes: { type: "number" } }, required: ["id"] } },
  { name: "update_file", description: "Edit a file: rename it, move it to another folder, change its MIME type, or set a note/description.", inputSchema: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, folder: { type: "string" }, mime: { type: "string" }, note: { type: "string" } }, required: ["id"] } },
  { name: "move_files", description: "Move several files into one folder (created if new).", inputSchema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, folder: { type: "string" } }, required: ["ids", "folder"] } },
  { name: "create_folder", description: "Create an empty folder (and its parents), e.g. /Photos/2026. It stays visible even with no files.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "delete_folder", description: "Delete an EMPTY folder (and its empty subfolders). Fails if any file is inside.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "rename_folder", description: "Rename or move a whole folder (with its subfolders), e.g. from /Photos to /Archive/Photos.", inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"] } },
  { name: "merge_parts", description: "Re-store an older multi-part file as a single Telegram document (up to 2000 MB per document).", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "delete_file", description: "Permanently delete a file (index and Telegram messages).", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "help", description: "Show the full TeleDrive guide for agents: every operation (download, upload, edit, move, delete, folders) with MCP and REST/curl examples. Call this first if unsure.", inputSchema: { type: "object", properties: {} } },
  { name: "storage_stats", description: "Total files and bytes stored.", inputSchema: { type: "object", properties: {} } }
];
var fmt = /* @__PURE__ */ __name((b) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (b >= 1024 && i < 4) {
    b /= 1024;
    i++;
  }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
}, "fmt");
async function callTool(env, origin, name, a) {
  switch (name) {
    case "list_files":
      return (await listFiles(env, a)).map((f) => ({ ...f, size_h: fmt(f.size) }));
    case "list_folders":
      return await listFolders(env);
    case "create_folder":
      return await createFolder(env, a);
    case "delete_folder":
      return await deleteFolder(env, a);
    case "get_file": {
      const f = await getFileRow(env, a.id);
      return { ...f, size_h: fmt(f.size), download_url: f.status === "ready" ? await downloadLink(env, origin, f) : null };
    }
    case "create_upload_link": {
      const u = await uploadLink(env, origin, a.name, a.folder);
      return { upload_url: u, how: `curl -T "<local file>" "${u}"  (max 95 MB per request; larger files: use the drive page ${origin}/)` };
    }
    case "upload_from_url":
      return await uploadFromUrl(env, a);
    case "save_text": {
      const bytes = enc.encode(a.content || "");
      const { id } = await createFile(env, { name: a.name, folder: a.folder, size: bytes.length, mime: "text/plain; charset=utf-8" });
      await env.DB.prepare("DELETE FROM config WHERE k=?").bind(`staged:${id}`).run();
      for (let i = 0, k = 0; i < Math.max(bytes.length, 1); i += CHUNK, k++) await sendChunk(env, id, k, bytes.slice(i, i + CHUNK), a.name, bytes.length);
      return await completeFile(env, id);
    }
    case "read_text": {
      const f = await getFileRow(env, a.id);
      const max = Math.min(Number(a.max_bytes) || 2e5, 2e6);
      const { results } = await env.DB.prepare("SELECT * FROM chunks WHERE file_id=? ORDER BY idx LIMIT 1").bind(f.id).all();
      if (!results.length) throw new HttpErr(404, "no data");
      const r = await fetch(await chunkUrl(env, results[0]), { headers: { range: `bytes=0-${max - 1}` } });
      const txt = new TextDecoder().decode(new Uint8Array(await r.arrayBuffer()).subarray(0, max));
      return { name: f.name, size: f.size, truncated: f.size > max, content: txt };
    }
    case "help":
      return guideText();
    case "move_files":
      return await moveFiles(env, a);
    case "rename_folder":
      return await renameFolder(env, a);
    case "merge_parts":
      return await mergeFile(env, a.id);
    case "update_file":
      return await updateFile(env, a.id, a);
    case "delete_file":
      return await deleteFile(env, a.id);
    case "storage_stats": {
      const r = await env.DB.prepare("SELECT COUNT(*) files, COALESCE(SUM(size),0) bytes FROM files WHERE status='ready'").first();
      return { ...r, total_h: fmt(r.bytes) };
    }
  }
  throw new HttpErr(400, "unknown tool " + name);
}
__name(callTool, "callTool");
async function handleMcp(req, env, origin) {
  if (req.method === "GET") return new Response("MCP endpoint: use POST (Streamable HTTP, JSON responses).", { status: 405, headers: { allow: "POST", ...cors } });
  if (req.method === "DELETE") return new Response(null, { status: 204, headers: cors });
  const msg = await req.json();
  const handle = /* @__PURE__ */ __name(async (m) => {
    if (m.id === void 0 || m.id === null) return null;
    try {
      switch (m.method) {
        case "initialize":
          return { jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "teledrive", version: "2.1.0" }, instructions: `Personal file drive stored in the user's private Telegram channel. Call the help tool (or GET ${GUIDE_URL}) for how to download, upload, edit, move and delete. Download: get_file then curl -L -o name download_url (links are on ${DL_ORIGIN}, no key needed). Upload: create_upload_link + curl -T (<=95 MB), the chunked REST API for any size, or upload_from_url. Never send file bytes as base64.` } };
        case "ping":
          return { jsonrpc: "2.0", id: m.id, result: {} };
        case "tools/list":
          return { jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } };
        case "tools/call": {
          try {
            const out2 = await callTool(env, origin, m.params.name, m.params.arguments || {});
            return { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: typeof out2 === "string" ? out2 : JSON.stringify(out2, null, 2) }] } };
          } catch (e) {
            return { jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: String(e.message || e) + " (call the help tool for usage)" }] } };
          }
        }
        default:
          return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } };
      }
    } catch (e) {
      return { jsonrpc: "2.0", id: m.id, error: { code: -32603, message: String(e.message || e) } };
    }
  }, "handle");
  if (Array.isArray(msg)) {
    const out2 = (await Promise.all(msg.map(handle))).filter(Boolean);
    return out2.length ? json(out2) : new Response(null, { status: 202, headers: cors });
  }
  const out = await handle(msg);
  return out ? json(out) : new Response(null, { status: 202, headers: cors });
}
__name(handleMcp, "handleMcp");
async function setup(req, env, url) {
  if (req.method === "GET") return new Response(SETUP_HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
  if (!authed(req, url, env)) return json({ error: "bad key" }, 401);
  const { bot_token } = await req.json();
  if (bot_token) {
    const r = await (await fetch(`${BOTAPI}/bot${bot_token}/getMe`)).json();
    if (!r.ok) return json({ error: "Invalid bot token" }, 400);
    await setCfg(env, "bot_token", bot_token);
    await setCfg(env, "bot_username", r.result.username);
  }
  const token = await cfg(env, "bot_token");
  if (!token) return json({ error: "bot token missing" }, 400);
  let chat = env.CHANNEL_ID || await cfg(env, "channel_id");
  if (!chat) {
    const u = await (await fetch(`${BOTAPI}/bot${token}/getUpdates?allowed_updates=${encodeURIComponent('["message","channel_post","my_chat_member"]')}`)).json();
    for (const x of (u.result || []).reverse()) {
      const c = x.channel_post?.chat || x.my_chat_member?.chat || x.message?.forward_origin?.chat || x.message?.forward_from_chat;
      if (c && c.type === "channel") {
        chat = String(c.id);
        await setCfg(env, "channel_title", c.title || "");
        break;
      }
    }
    if (!chat) return json({ error: "No channel found. Add the bot as admin to your private channel, post any message there, then press the button again." }, 400);
    await setCfg(env, "channel_id", chat);
  }
  const t = await (await fetch(`${BOTAPI}/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: "\u2705 TeleDrive connected.", disable_notification: true }) })).json();
  if (!t.ok) return json({ error: "Bot can't post in channel: " + t.description }, 400);
  return json({ ok: true, channel_id: chat, bot: await cfg(env, "bot_username") });
}
__name(setup, "setup");
var worker_default = {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname, origin = url.origin;
    if (!PUBLIC_ORIGIN && !/workers\.dev$/.test(url.hostname)) PUBLIC_ORIGIN = origin;
    setOrigins(env, origin);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    try {
      await ensureSchema(env);
      if (p === "/" || p === "/index.html") return new Response(UI_HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache, must-revalidate" } });
      if (ICONS[p]) return new Response(Uint8Array.from(atob(ICONS[p]), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=604800" } });
      if (p === "/app.apk") {
        const aid = await cfg(env, "apk_file_id");
        if (!aid) return json({ error: "app not published yet" }, 404);
        const f = await getFileRow(env, aid);
        const r = await streamFile(env, f, req);
        const h = new Headers(r.headers);
        h.set("content-type", "application/vnd.android.package-archive");
        h.set("content-disposition", "attachment; filename=TeleDrive.apk");
        return new Response(r.body, { status: r.status, headers: h });
      }
      if (p === "/agent-guide" || p === "/agent-guide.md" || p === "/llms.txt" || p === "/AGENTS.md") return new Response(guideText(), { headers: { "content-type": (p.endsWith(".md") ? "text/markdown" : "text/plain") + "; charset=utf-8", "cache-control": "no-store", ...cors } });
      if (p === "/api/app-version") return json({ version: await cfg(env, "apk_version") || null });
      if (p === "/joiner") return new Response(JOINER_HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (p === "/guide") return Response.redirect(origin + "/#guide", 302);
      if (p === "/setup") return await setup(req, env, url);
      if (p === "/health") return json({ ok: true, configured: !!((env.BOT_TOKEN || await cfg(env, "bot_token")) && (env.CHANNEL_ID || await cfg(env, "channel_id"))) });
      if (p === "/v1/MCP" || p.startsWith("/v1/MCP/")) {
        const k = p.startsWith("/v1/MCP/") ? decodeURIComponent(p.slice("/v1/MCP/".length)) : keyFrom(req, url);
        if (!safeEq(k || "", env.AUTH_KEY)) return json({ error: "unauthorized" }, 401);
        return await handleMcp(req, env, origin);
      }
      if (p === "/mcp" || p.startsWith("/mcp/")) {
        const k = p.startsWith("/mcp/") ? decodeURIComponent(p.slice(5)) : keyFrom(req, url);
        const target = origin + "/v1/MCP" + (k ? "/" + encodeURIComponent(k) : url.search || "");
        return Response.redirect(target, 308);
      }
      if (p.startsWith("/dl/")) {
        const o = await verify(env, p.split("/")[2]);
        if (!o || o.t !== "dl") return json({ error: "link invalid or expired" }, 403);
        const f = await getFileRow(env, o.id);
        return await streamFile(env, f, req);
      }
      if (p.startsWith("/up/")) {
        const o = await verify(env, p.split("/")[2]);
        if (!o || o.t !== "up") return json({ error: "link invalid or expired" }, 403);
        if (req.method !== "PUT" && req.method !== "POST") return json({ error: "use PUT with the file as body" }, 405);
        const { id } = await createFile(env, { name: o.name, folder: o.folder, size: Number(req.headers.get("content-length")) || 0, mime: req.headers.get("content-type") });
        await stagePart(env, id, 0, req.body, Number(req.headers.get("content-length")) || 0);
        return json(await completeFile(env, id));
      }
      if (p.startsWith("/api/")) {
        if (!authed(req, url, env)) return json({ error: "unauthorized: send header x-key: <KEY>", guide: GUIDE_URL }, 401);
        const seg = p.split("/").filter(Boolean);
        if (seg[1] === "upload-from-url" && req.method === "POST") return json(await uploadFromUrl(env, await req.json()));
        if (seg[1] === "status") return json({ bot: await cfg(env, "bot_username"), channel: await cfg(env, "channel_title"), configured: !!await cfg(env, "bot_token") });
        if (seg[1] === "upload-link" && req.method === "POST") {
          const b = await req.json();
          if (!b.name) throw new HttpErr(400, "name required");
          const up = await uploadLink(env, origin, b.name, b.folder);
          return json({ upload_url: up, how: `curl -T "<local file>" "${up}"` });
        }
        if (seg[1] === "move" && req.method === "POST") return json(await moveFiles(env, await req.json()));
        if (seg[1] === "folders" && seg[2] === "rename" && req.method === "POST") return json(await renameFolder(env, await req.json()));
        if (seg[1] === "merge-all" && req.method === "POST") {
          const { results } = await env.DB.prepare("SELECT id FROM files WHERE status='ready' AND chunks>1 ORDER BY size LIMIT 1").all();
          if (!results.length) return json({ done: true });
          return json({ done: false, ...await mergeFile(env, results[0].id) });
        }
        if (seg[1] === "folders" && seg.length === 2 && req.method === "POST") return json(await createFolder(env, await req.json()));
        if (seg[1] === "folders" && seg.length === 2 && req.method === "DELETE") return json(await deleteFolder(env, { path: url.searchParams.get("path") }));
        if (seg[1] === "folders") return json(await listFolders(env));
        if (seg[1] === "files") {
          if (seg.length === 2 && req.method === "GET") return json(await listFiles(env, { folder: url.searchParams.get("folder"), query: url.searchParams.get("q"), limit: url.searchParams.get("limit"), exact: url.searchParams.get("exact") === "1" }));
          if (seg.length === 2 && req.method === "POST") return json(await createFile(env, await req.json()));
          let id = decodeURIComponent(seg[2]);
          if (id.endsWith("~s") && seg[3] === "chunks" && req.method === "GET") {
            id = id.slice(0, -2);
            const f = await getFileRow(env, id);
            const i = Number(seg[4]), st = i * SLICE, en = Math.min(f.size, st + SLICE) - 1;
            if (!(st < f.size)) throw new HttpErr(404, "no part");
            const r = await streamFile(env, f, new Request(req.url, { headers: { range: `bytes=${st}-${en}` } }));
            const h = new Headers(r.headers);
            h.delete("content-range");
            h.set("content-type", "application/octet-stream");
            h.delete("content-disposition");
            return new Response(r.body, { status: 200, headers: h });
          }
          if (seg.length === 3 && req.method === "GET") {
            const f = await getFileRow(env, id);
            return json({ ...f, download_url: f.status === "ready" ? await downloadLink(env, origin, f) : null });
          }
          if (seg.length === 3 && req.method === "PATCH") return json(await updateFile(env, id, await req.json()));
          if (seg.length === 3 && req.method === "DELETE") return json(await deleteFile(env, id));
          if (seg[3] === "complete" && req.method === "POST") return json(await completeFile(env, id));
          if (seg[3] === "merge" && req.method === "POST") return json(await mergeFile(env, id));
          if (seg[3] === "chunks" && seg[4] !== void 0) {
            const idx = Number(seg[4]);
            if (req.method === "PUT") {
              const f = await getFileRow(env, id);
              const len = Number(req.headers.get("content-length")) || 0;
              if (len > 95 * 1024 * 1024) throw new HttpErr(413, "part too big");
              if (await cfg(env, `staged:${id}`)) return json(await stagePart(env, id, idx, req.body, len));
              const b = new Uint8Array(await req.arrayBuffer());
              return json(await sendChunk(env, id, idx, b, f.name, f.size));
            }
            if (req.method === "GET") {
              const c = await env.DB.prepare("SELECT * FROM chunks WHERE file_id=? AND idx=?").bind(id, idx).first();
              if (!c) throw new HttpErr(404, "no part");
              let r = await fetch(await chunkUrl(env, c));
              if (r.status === 404) r = await fetch(await chunkUrl(env, c, true));
              return new Response(r.body, { headers: { ...cors, "content-type": "application/octet-stream", "content-length": String(c.size) } });
            }
          }
        }
        return json({ error: "not found" }, 404);
      }
      return json({ error: "not found", guide: GUIDE_URL }, 404);
    } catch (e) {
      return json({ error: String(e.message || e), guide: GUIDE_URL }, e.status || 500);
    }
  }
};
var ICONS = { "/icon-192.png": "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", "/icon-512.png": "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", "/icon-maskable.png": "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", "/apple-touch-icon.png": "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" };
var SETUP_HTML = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TeleDrive Setup</title><link rel="icon" href="/icon-192.png">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/Vazirmatn-font-face.css">
<style>:root{--bg:#f5f7fa;--sf:#fff;--tx:#0f1b26;--mu:#667685;--bd:#e3e8ee;--ac:#1d8cf0}@media(prefers-color-scheme:dark){:root{--bg:#0b1117;--sf:#121a22;--tx:#e8eef3;--mu:#8b9bab;--bd:#22303c}}
*{box-sizing:border-box}body{font-family:Vazirmatn,system-ui,Tahoma;background:var(--bg);color:var(--tx);margin:0;padding:40px 16px;line-height:1.7}.c{max-width:420px;margin:auto;background:var(--sf);border:1px solid var(--bd);border-radius:20px;padding:24px;text-align:center;position:relative}
img{width:64px;border-radius:18px}h2{font-size:19px;margin:12px 0 4px}ol{text-align:start;color:var(--mu);font-size:14px;padding-inline-start:18px}input,button{font:inherit;width:100%;padding:13px;margin:6px 0;border-radius:12px;border:1px solid var(--bd);background:var(--bg);color:var(--tx);direction:ltr;text-align:center}button{background:var(--ac);color:#fff;border:0;font-weight:700;cursor:pointer}#o{margin-top:10px;font-size:14px}
.l{position:absolute;top:14px;inset-inline-end:14px;width:auto;padding:6px 10px;background:var(--bg);color:var(--tx);border:1px solid var(--bd);font-size:12px}</style>
<div class="c"><button class="l" onclick="L=L=='fa'?'en':'fa';localStorage.tdlang=L;ap()" id="lb"></button><img src="/icon-192.png" alt=""><h2 id="h"></h2>
<ol id="st"></ol>
<input id="k" placeholder="Access Key"><input id="t">
<button onclick="go()" id="b"></button><div id="o"></div></div>
<script>const D={fa:{lb:"EN",h:"\u0631\u0627\u0647\u200C\u0627\u0646\u062F\u0627\u0632\u06CC TeleDrive",st:["\u06CC\u06A9 \u0631\u0628\u0627\u062A \u0628\u0627 @BotFather \u0628\u0633\u0627\u0632\u06CC\u062F.","\u0631\u0628\u0627\u062A \u0631\u0627 \u0627\u062F\u0645\u06CC\u0646 \u06A9\u0627\u0646\u0627\u0644 \u062E\u0635\u0648\u0635\u06CC \u06A9\u0646\u06CC\u062F.","\u06CC\u06A9 \u067E\u06CC\u0627\u0645 \u062F\u0631 \u06A9\u0627\u0646\u0627\u0644 \u0628\u0641\u0631\u0633\u062A\u06CC\u062F (\u06CC\u0627 \u0622\u0646 \u0631\u0627 \u0628\u0647 \u0631\u0628\u0627\u062A \u0641\u0648\u0631\u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F).","\u06A9\u0644\u06CC\u062F \u062F\u0633\u062A\u0631\u0633\u06CC \u0633\u0631\u0648\u0631 \u0648 \u062A\u0648\u06A9\u0646 \u0631\u0628\u0627\u062A \u0631\u0627 \u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F."],t:"Bot Token (\u0627\u06AF\u0631 \u0642\u0628\u0644\u0627\u064B \u062B\u0628\u062A \u0634\u062F\u0647 \u062E\u0627\u0644\u06CC \u0628\u06AF\u0630\u0627\u0631\u06CC\u062F)",b:"\u0627\u062A\u0635\u0627\u0644",ok:"\u2705 \u0648\u0635\u0644 \u0634\u062F. \u062F\u0631 \u062D\u0627\u0644 \u0631\u0641\u062A\u0646 \u0628\u0647 \u0631\u0627\u0647\u0646\u0645\u0627\u2026"},
en:{lb:"\u0641\u0627",h:"Set up TeleDrive",st:["Create a bot with @BotFather.","Make the bot an admin of your private channel.","Post a message in the channel (or forward one to the bot).","Enter this server's access key and the bot token."],t:"Bot token (leave empty if already saved)",b:"Connect",ok:"\u2705 Connected. Opening the guide\u2026"}};
let L=localStorage.tdlang||((navigator.language||"").startsWith("fa")?"fa":"en");
function ap(){const d=D[L];document.documentElement.lang=L;document.documentElement.dir=L=="fa"?"rtl":"ltr";lb.textContent=d.lb;h.textContent=d.h;st.innerHTML="<li>"+d.st.join("</li><li>")+"</li>";t.placeholder=d.t;b.textContent=d.b}ap();
k.value=localStorage.tgkey||"";async function go(){o.textContent="...";const r=await fetch("/setup",{method:"POST",headers:{"x-key":k.value,"content-type":"application/json"},body:JSON.stringify({bot_token:t.value.trim()||undefined})});const d=await r.json();if(d.ok){localStorage.tgkey=k.value;o.textContent=D[L].ok;setTimeout(()=>location.href="/#guide",1200)}else o.textContent="\u274C "+d.error}<\/script></html>`;
var JOINER_HTML = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TeleDrive Joiner (offline)</title>
<style>
:root{--bg:#f5f7fa;--sf:#fff;--sf2:#eef2f6;--tx:#0f1b26;--mu:#667685;--bd:#e3e8ee;--ac:#1d8cf0;--dn:#e5484d;--ok:#20a464}
@media(prefers-color-scheme:dark){:root{--bg:#0b1117;--sf:#121a22;--sf2:#18222c;--tx:#e8eef3;--mu:#8b9bab;--bd:#22303c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font-family:Vazirmatn,system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;line-height:1.7}
.w{max-width:720px;margin:0 auto;padding:28px 16px 60px}h1{font-size:22px;margin:0 0 4px}.mu{color:var(--mu);font-size:14px}
.drop{margin:20px 0;border:2px dashed var(--bd);border-radius:18px;padding:34px 16px;text-align:center;background:var(--sf);cursor:pointer}.drop.on{border-color:var(--ac)}
.btn{border:0;border-radius:12px;padding:11px 18px;font:inherit;font-weight:700;background:var(--ac);color:#fff;cursor:pointer}.btn.g{background:var(--sf2);color:var(--tx)}.btn:disabled{opacity:.5}
.card{background:var(--sf);border:1px solid var(--bd);border-radius:16px;padding:16px;margin:12px 0}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.nm{flex:1;min-width:200px}
input{font:inherit;padding:10px 12px;border-radius:10px;border:1px solid var(--bd);background:var(--bg);color:var(--tx);width:100%}
.bar{height:6px;background:var(--sf2);border-radius:3px;overflow:hidden;margin-top:10px}.bar i{display:block;height:100%;width:0;background:var(--ac)}
.err{color:var(--dn)}.ok{color:var(--ok)}ol{padding-right:20px;color:var(--mu);font-size:14px}
</style></head><body><div class="w"><button class="btn g" style="float:inline-end;padding:6px 10px;font-size:12px" onclick="L=L=='fa'?'en':'fa';localStorage.tdlang=L;ap();render([])" id="lb"></button>
<h1 id="h1"></h1><p class="mu" id="p1"></p>
<label class="drop" id="drop"><input type="file" id="inp" multiple hidden><b id="dt"></b><br><span class="mu"><span id="ds"></span> <code dir="ltr">photo.jpg.ab12cd34ef56ab78.p0000</code></span></label>
<div id="out"></div>
<div class="card"><b id="gh"></b><ol id="gl"></ol></div>
</div>
<script>
const D={fa:{lb:"EN",h1:"\u0633\u0631\u0647\u0645\u200C\u06A9\u0646 \u0622\u0641\u0644\u0627\u06CC\u0646 TeleDrive",p1:"\u062A\u06A9\u0647\u200C\u0647\u0627\u06CC\u06CC \u06A9\u0647 \u0627\u0632 \u06A9\u0627\u0646\u0627\u0644 \u062A\u0644\u06AF\u0631\u0627\u0645 \u062F\u0627\u0646\u0644\u0648\u062F \u06A9\u0631\u062F\u0647\u200C\u0627\u06CC\u062F \u0631\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646\u06CC\u062F \u062A\u0627 \u0641\u0627\u06CC\u0644 \u0627\u0635\u0644\u06CC \u0633\u0627\u062E\u062A\u0647 \u0634\u0648\u062F. \u0647\u0645\u0647\u200C\u0686\u06CC\u0632 \u0631\u0648\u06CC \u062F\u0633\u062A\u06AF\u0627\u0647 \u062E\u0648\u062F\u062A\u0627\u0646 \u0627\u0646\u062C\u0627\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F \u0648 \u0628\u0647 \u0627\u06CC\u0646\u062A\u0631\u0646\u062A \u0646\u06CC\u0627\u0632\u06CC \u0646\u06CC\u0633\u062A.",dt:"\u062A\u06A9\u0647\u200C\u0647\u0627 \u0631\u0627 \u0627\u06CC\u0646\u062C\u0627 \u0631\u0647\u0627 \u06A9\u0646\u06CC\u062F \u06CC\u0627 \u0628\u0632\u0646\u06CC\u062F \u062A\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646\u06CC\u062F",ds:"\u0641\u0627\u06CC\u0644\u200C\u0647\u0627\u06CC\u06CC \u0628\u0627 \u0646\u0627\u0645 \u0645\u062B\u0644",gh:"\u0631\u0627\u0647\u0646\u0645\u0627",gl:["\u062F\u0631 \u062A\u0644\u06AF\u0631\u0627\u0645 \u0647\u0645\u0647 \u062A\u06A9\u0647\u200C\u0647\u0627\u06CC \u06CC\u06A9 \u0641\u0627\u06CC\u0644 \u0631\u0627 \u062F\u0627\u0646\u0644\u0648\u062F \u06A9\u0646\u06CC\u062F (\u0647\u0631 \u062A\u06A9\u0647 \u062D\u062F\u0627\u06A9\u062B\u0631 \u06F1\u06F9 \u0645\u06AF\u0627\u0628\u0627\u06CC\u062A).","\u0647\u0645\u0647 \u0631\u0627 \u0628\u0627 \u0647\u0645 \u0627\u06CC\u0646\u062C\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646\u06CC\u062F\u061B \u062A\u06A9\u0647\u200C\u0647\u0627\u06CC \u0686\u0646\u062F \u0641\u0627\u06CC\u0644 \u0631\u0627 \u0647\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F \u06CC\u06A9\u062C\u0627 \u062F\u0627\u062F.","\u0627\u0628\u0632\u0627\u0631 \u062A\u0631\u062A\u06CC\u0628 \u0631\u0627 \u067E\u06CC\u062F\u0627 \u0645\u06CC\u200C\u06A9\u0646\u062F\u060C \u06A9\u0627\u0645\u0644\u200C\u0628\u0648\u062F\u0646 \u0631\u0627 \u0686\u06A9 \u0645\u06CC\u200C\u06A9\u0646\u062F \u0648 \u0641\u0627\u06CC\u0644 \u0627\u0635\u0644\u06CC \u0631\u0627 \u0628\u0627 \u0646\u0627\u0645 \u062F\u0631\u0633\u062A \u0645\u06CC\u200C\u0633\u0627\u0632\u062F.","\u0627\u06CC\u0646 \u0635\u0641\u062D\u0647 \u0631\u0627 \u0630\u062E\u06CC\u0631\u0647 \u06A9\u0646\u06CC\u062F (Save page) \u062A\u0627 \u0628\u062F\u0648\u0646 \u0627\u06CC\u0646\u062A\u0631\u0646\u062A \u0647\u0645 \u06A9\u0627\u0631 \u06A9\u0646\u062F."],bad:"\u0627\u06CC\u0646 \u0641\u0627\u06CC\u0644\u200C\u0647\u0627 \u062A\u06A9\u0647 \u0646\u06CC\u0633\u062A\u0646\u062F \u0648 \u0646\u0627\u062F\u06CC\u062F\u0647 \u06AF\u0631\u0641\u062A\u0647 \u0634\u062F\u0646\u062F: ",parts:"\u062A\u06A9\u0647",miss:"\u062A\u06A9\u0647\u200C\u0647\u0627\u06CC \u06AF\u0645\u200C\u0634\u062F\u0647: ",warn:"\u26A0 \u062A\u06A9\u0647 \u0622\u062E\u0631 \u062F\u0642\u06CC\u0642\u0627\u064B \u06F1\u06F9 \u0645\u06AF\u0627\u0628\u0627\u06CC\u062A \u0627\u0633\u062A\u061B \u0645\u0637\u0645\u0626\u0646 \u0634\u0648\u06CC\u062F \u062A\u06A9\u0647\u200C\u0627\u06CC \u062C\u0627 \u0646\u0645\u0627\u0646\u062F\u0647.",all:"\u2713 \u0647\u0645\u0647 \u062A\u06A9\u0647\u200C\u0647\u0627 \u0645\u0648\u062C\u0648\u062F \u0627\u0633\u062A",build:"\u0633\u0627\u062E\u062A \u0641\u0627\u06CC\u0644 \u0627\u0635\u0644\u06CC",sep:"\u060C "},
en:{lb:"\u0641\u0627",h1:"TeleDrive offline joiner",p1:"Pick the parts you downloaded from the Telegram channel to rebuild the original file. Everything happens on your device \u2014 no internet needed.",dt:"Drop parts here or tap to choose",ds:"Files named like",gh:"How to",gl:["Download every part of a file from Telegram (each part is up to 19 MB).","Select them all here; parts of several files can go in together.","The tool orders them, checks nothing is missing and rebuilds the file with its real name.","Save this page (Save page) to use it offline."],bad:"These aren't parts and were skipped: ",parts:"parts",miss:"Missing parts: ",warn:"\u26A0 The last part is exactly 19 MB \u2014 make sure none is left behind.",all:"\u2713 All parts present",build:"Rebuild file",sep:", "}};
let L=localStorage.tdlang||((navigator.language||"").startsWith("fa")?"fa":"en");const T=k=>D[L][k];
function ap(){document.documentElement.lang=L;document.documentElement.dir=L=="fa"?"rtl":"ltr";for(const k of["lb","h1","p1","dt","ds","gh"])document.getElementById(k).textContent=T(k);document.getElementById("gl").innerHTML="<li>"+T("gl").join("</li><li>")+"</li>"}
const RX_NEW=/^(.*)\\.([0-9a-f]{16})\\.p(\\d{4})$/i, RX_OLD=/^([0-9a-f]{16})\\.part(\\d{4})$/i;
const fmt=b=>{const u=["B","KB","MB","GB","TB"];let i=0;while(b>=1024&&i<4){b/=1024;i++}return(i?b.toFixed(1):b)+" "+u[i]};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const inp=document.getElementById("inp"),drop=document.getElementById("drop"),out=document.getElementById("out");
inp.onchange=()=>handle([...inp.files]);
drop.ondragover=e=>{e.preventDefault();drop.classList.add("on")};drop.ondragleave=()=>drop.classList.remove("on");
drop.ondrop=e=>{e.preventDefault();drop.classList.remove("on");handle([...e.dataTransfer.files])};
let groups={};
function handle(files){
  const unknown=[];
  for(const f of files){let m,id,idx,name;
    if((m=RX_NEW.exec(f.name))){name=m[1];id=m[2];idx=+m[3]}
    else if((m=RX_OLD.exec(f.name))){id=m[1];idx=+m[2];name=""}
    else{unknown.push(f.name);continue}
    const g=groups[id]||(groups[id]={id,name,parts:{}});if(name)g.name=name;g.parts[idx]=f}
  render(unknown)}
function render(unknown){
  out.innerHTML=(unknown.length?'<div class="card err">'+T("bad")+esc(unknown.join(T("sep")))+'</div>':"")+
  Object.values(groups).map(g=>{const idx=Object.keys(g.parts).map(Number).sort((a,b)=>a-b);const max=idx[idx.length-1];
    const missing=[];for(let i=0;i<=max;i++)if(!g.parts[i])missing.push(i);
    const size=idx.reduce((a,i)=>a+g.parts[i].size,0);
    const lastFull=g.parts[max]&&g.parts[max].size===19922944;
    return '<div class="card" id="g'+g.id+'"><div class="row"><div class="nm"><input value="'+esc(g.name||("file-"+g.id))+'" id="n'+g.id+'"><div class="mu" style="margin-top:6px">'+idx.length+' '+T("parts")+' \xB7 '+fmt(size)+'</div>'+
    (missing.length?'<div class="err">'+T("miss")+missing.map(i=>"p"+String(i).padStart(4,"0")).join(T("sep"))+'</div>':lastFull?'<div class="mu">'+T("warn")+'</div>':'<div class="ok">'+T("all")+'</div>')+
    '</div><button class="btn" '+(missing.length?"disabled":"")+' onclick="join(\\''+g.id+'\\')">'+T("build")+'</button></div><div class="bar"><i id="b'+g.id+'"></i></div></div>'}).join("")}
async function join(id){const g=groups[id];const name=document.getElementById("n"+id).value.trim()||("file-"+id);const bar=document.getElementById("b"+id);
  const idx=Object.keys(g.parts).map(Number).sort((a,b)=>a-b);
  let w=null;
  if(window.showSaveFilePicker){try{const h=await showSaveFilePicker({suggestedName:name});w=await h.createWritable()}catch(e){if(e.name==="AbortError")return}}
  if(w){let i=0;for(const k of idx){await w.write(g.parts[k]);bar.style.width=(++i/idx.length*100)+"%"}await w.close()}
  else{const blob=new Blob(idx.map(k=>g.parts[k]));bar.style.width="100%";const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
}
ap();
<\/script></body></html>
`;
var UI_HTML = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1d6fd6"><title>TeleDrive</title>
<link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/Vazirmatn-font-face.css">
<link rel="preconnect" href="https://cdn.jsdelivr.net"><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/vazirmatn@33.0.3/Vazirmatn-font-face.css">
<style>
:root{--bg:#f3f6fb;--sf:#ffffff;--sf2:#edf1f7;--tx:#0c1726;--mu:#66768a;--bd:#e2e8f0;--ac:#2aabee;--ac2:#1e88d6;--g1:#2aabee;--g2:#6c5cff;--dn:#ef4565;--ok:#16b47a;--r:18px;--sh:0 1px 2px rgba(15,23,42,.04),0 8px 28px rgba(15,23,42,.07);--glass:rgba(255,255,255,.72)}
@media(prefers-color-scheme:dark){:root{--bg:#070b12;--sf:#0f1621;--sf2:#172131;--tx:#e9f0f8;--mu:#8696ab;--bd:#1d2a3b;--sh:0 1px 0 rgba(255,255,255,.03) inset,0 10px 30px rgba(0,0,0,.35);--glass:rgba(10,15,24,.72)}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:var(--bg);color:var(--tx);font-family:Vazirmatn,system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;font-size:15px;line-height:1.7;-webkit-font-smoothing:antialiased}
body::before{content:"";position:fixed;inset:-20% -10% auto;height:70vh;z-index:-1;background:radial-gradient(40% 50% at 80% 0%,color-mix(in srgb,var(--g1) 22%,transparent),transparent 70%),radial-gradient(35% 45% at 10% 10%,color-mix(in srgb,var(--g2) 16%,transparent),transparent 70%);pointer-events:none}
a{color:var(--ac);text-decoration:none}button{font:inherit;cursor:pointer}input{font:inherit;color:var(--tx)}
[hidden]{display:none!important}
::selection{background:color-mix(in srgb,var(--ac) 30%,transparent)}
.top{position:sticky;top:0;z-index:20;background:var(--glass);backdrop-filter:saturate(180%) blur(18px);-webkit-backdrop-filter:saturate(180%) blur(18px);padding:calc(10px + env(safe-area-inset-top)) 18px 12px;border-bottom:1px solid color-mix(in srgb,var(--bd) 70%,transparent)}
.row{display:flex;align-items:center;gap:10px;max-width:1080px;margin:0 auto}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:17px;letter-spacing:-.01em}.brand img{width:34px;height:34px;border-radius:10px;box-shadow:0 6px 16px color-mix(in srgb,var(--ac) 35%,transparent)}
.sp{flex:1}
.ib{width:40px;height:40px;border-radius:12px;border:0;background:transparent;color:var(--tx);display:grid;place-items:center}.ib:hover{background:var(--sf2)}
.ib svg,.ic svg{width:22px;height:22px}
.search{max-width:1080px;margin:10px auto 0;display:flex;align-items:center;gap:8px;background:var(--sf);border:1px solid var(--bd);border-radius:14px;padding:0 14px;transition:.2s}.search:focus-within{border-color:var(--ac);box-shadow:0 0 0 4px color-mix(in srgb,var(--ac) 15%,transparent)}
.search input{flex:1;border:0;background:transparent;padding:12px 0;outline:0}
.wrap{max-width:1080px;margin:0 auto;padding:14px 18px 130px}
.btn{border:0;border-radius:14px;padding:12px 20px;font-weight:700;background:linear-gradient(135deg,var(--g1),var(--g2));color:#fff;display:inline-flex;align-items:center;gap:8px;justify-content:center;box-shadow:0 8px 22px color-mix(in srgb,var(--g1) 30%,transparent);transition:transform .15s,box-shadow .15s}.btn:hover{transform:translateY(-1px)}.btn:active{transform:scale(.98)}
.btn.g{background:var(--sf);color:var(--tx);border:1px solid var(--bd);box-shadow:none}.btn.w{width:100%}.btn.d{background:var(--dn);box-shadow:none}
.it.sel{outline:2px solid var(--ac);outline-offset:-2px;background:var(--sf2)}#selbar{position:fixed;left:12px;right:12px;bottom:84px;z-index:40;display:flex;gap:8px;align-items:center;padding:10px 12px;border-radius:16px;background:var(--sf);border:1px solid var(--bd);box-shadow:0 8px 30px rgba(0,0,0,.18)}#selbar b{flex:1}textarea.field{min-height:84px;resize:vertical;font:inherit}[hidden]{display:none!important}.btn.dnb{background:var(--dn);color:#fff}#selbar .selm{display:none;position:absolute;bottom:calc(100% + 8px);inset-inline-end:0;min-width:190px;padding:6px;border-radius:16px;background:var(--sf);border:1px solid var(--bd);box-shadow:0 8px 30px rgba(0,0,0,.2)}#selbar.open .selm{display:block}#selbar .x{font-size:16px;color:var(--mu)}.pkc{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-bottom:8px;direction:ltr}.pkc .cb svg{width:16px;height:16px}.pks{color:var(--mu)}.pkl{max-height:42vh;overflow:auto;border:1px solid var(--bd);border-radius:14px;padding:4px}.pkb{display:flex;gap:8px;margin-top:10px}.pkb .btn{flex:1;display:flex;align-items:center;justify-content:center;gap:6px}.lbl{display:block;font-size:12px;color:var(--mu);margin:10px 4px 4px}.field{width:100%;padding:14px 16px;border-radius:14px;border:1px solid var(--bd);background:var(--sf2);outline:0;transition:.2s}.field:focus{border-color:var(--ac);background:var(--sf);box-shadow:0 0 0 4px color-mix(in srgb,var(--ac) 15%,transparent)}
.crumbs{display:flex;gap:6px;overflow-x:auto;padding:4px 0 12px;scrollbar-width:none}.crumbs::-webkit-scrollbar{display:none}
.chip{white-space:nowrap;border:1px solid var(--bd);background:var(--sf);color:var(--tx);border-radius:99px;padding:6px 14px;font-size:13px;font-weight:600;transition:.15s}.chip:hover{border-color:var(--ac)}.chip.on{background:var(--tx);border-color:var(--tx);color:var(--bg)}
.stat{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:4px 0 16px}.stat div{position:relative;overflow:hidden;background:var(--sf);border:1px solid var(--bd);border-radius:var(--r);padding:14px 16px;box-shadow:var(--sh)}.stat div::after{content:"";position:absolute;inset-inline-end:-30px;top:-30px;width:90px;height:90px;border-radius:50%;background:linear-gradient(135deg,var(--g1),var(--g2));opacity:.12}.stat b{display:block;font-size:20px;font-weight:800;letter-spacing:-.01em}.stat span{color:var(--mu);font-size:12px}
.sec{color:var(--mu);font-size:12px;font-weight:800;margin:20px 6px 8px;text-transform:uppercase;letter-spacing:.04em}
.list{background:var(--sf);border:1px solid var(--bd);border-radius:var(--r);overflow:hidden;box-shadow:var(--sh)}
.it{display:flex;align-items:center;gap:14px;padding:12px 16px;border-bottom:1px solid var(--bd);transition:background .15s}.it:last-child{border:0}
.it.click{cursor:pointer}.it.click:hover{background:color-mix(in srgb,var(--sf2) 60%,transparent)}.it.click:active{background:var(--sf2)}
.ic{width:44px;height:44px;border-radius:14px;display:grid;place-items:center;flex:none;font-size:11px;font-weight:800;color:#fff;box-shadow:inset 0 -2px 0 rgba(0,0,0,.12),0 4px 12px rgba(0,0,0,.08)}
.nm{flex:1;min-width:0}.nm b{display:block;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.nm span{color:var(--mu);font-size:12px}.nm .new-badge{display:inline-block;background:var(--ok);color:#fff;border-radius:99px;padding:1px 8px;font-size:10px;font-weight:800;margin-inline-start:6px;vertical-align:middle}
.bar{height:6px;background:var(--sf2);border-radius:99px;overflow:hidden;margin-top:8px}.bar i{display:block;height:100%;background:linear-gradient(90deg,var(--g1),var(--g2));width:0;transition:width .3s;border-radius:99px}
.empty{text-align:center;color:var(--mu);padding:60px 20px}.empty svg{width:72px;height:72px;opacity:.45;color:var(--ac)}
.fab{position:fixed;inset-inline-end:20px;bottom:calc(88px + env(safe-area-inset-bottom));width:60px;height:60px;border-radius:20px;border:0;background:linear-gradient(135deg,var(--g1),var(--g2));color:#fff;box-shadow:0 12px 30px color-mix(in srgb,var(--g2) 45%,transparent);display:grid;place-items:center;z-index:15;transition:transform .15s}.fab:hover{transform:translateY(-2px) rotate(90deg)}.fab svg{width:28px;height:28px}
.nav{position:fixed;bottom:12px;left:12px;right:12px;z-index:16;background:var(--glass);backdrop-filter:saturate(180%) blur(18px);-webkit-backdrop-filter:saturate(180%) blur(18px);border:1px solid var(--bd);border-radius:22px;display:flex;padding:6px;margin-bottom:env(safe-area-inset-bottom);box-shadow:var(--sh);max-width:520px;margin-inline:auto}
.nav button{flex:1;border:0;background:transparent;color:var(--mu);display:flex;flex-direction:column;align-items:center;gap:1px;font-size:11px;font-weight:600;padding:7px;border-radius:16px;transition:.15s}.nav button.on{color:var(--ac);background:color-mix(in srgb,var(--ac) 12%,transparent)}.nav svg{width:23px;height:23px}
.sheet-bg{position:fixed;inset:0;background:rgba(3,7,18,.45);backdrop-filter:blur(3px);z-index:40;opacity:0;pointer-events:none;transition:.2s}.sheet-bg.on{opacity:1;pointer-events:auto}
.sheet{position:fixed;left:0;right:0;bottom:0;z-index:41;background:var(--sf);border-radius:26px 26px 0 0;padding:10px 18px calc(20px + env(safe-area-inset-bottom));transform:translateY(105%);transition:transform .28s cubic-bezier(.2,.8,.2,1);max-width:600px;margin:0 auto;box-shadow:0 -10px 40px rgba(0,0,0,.2)}
.sheet.on{transform:none}.grab{width:42px;height:5px;border-radius:3px;background:var(--bd);margin:0 auto 14px}
.sheet h3{margin:0 0 2px;font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sheet .sub{color:var(--mu);font-size:12px;margin-bottom:12px}
.act{display:flex;align-items:center;gap:14px;width:100%;border:0;background:transparent;color:var(--tx);padding:13px 10px;border-radius:14px;text-align:start;font-weight:600}.act:hover{background:var(--sf2)}.act svg{width:22px;height:22px;color:var(--ac)}.act.dn,.act.dn svg{color:var(--dn)}
.toast{position:fixed;bottom:calc(160px + env(safe-area-inset-bottom));left:50%;transform:translate(-50%,10px);background:var(--tx);color:var(--bg);padding:11px 18px;border-radius:14px;z-index:60;font-size:13px;font-weight:600;opacity:0;transition:.2s;pointer-events:none;white-space:nowrap;box-shadow:0 10px 30px rgba(0,0,0,.25)}.toast.on{opacity:1;transform:translate(-50%,0)}
.hero{text-align:center;padding:56px 4px 16px}.hero img{width:96px;height:96px;border-radius:28px;box-shadow:0 20px 50px color-mix(in srgb,var(--g1) 45%,transparent);animation:fl 5s ease-in-out infinite}
@keyframes fl{50%{transform:translateY(-8px)}}
.hero h1{font-size:clamp(26px,5vw,40px);margin:22px 0 8px;line-height:1.35;font-weight:900;letter-spacing:-.02em;background:linear-gradient(135deg,var(--tx) 30%,var(--g2));-webkit-background-clip:text;background-clip:text;color:transparent}.hero p{color:var(--mu);margin:0 auto 20px;max-width:520px;font-size:16px}
.pill{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:600;padding:6px 14px;border-radius:99px;background:var(--sf);border:1px solid var(--bd);color:var(--mu);margin-bottom:20px}.dot{width:8px;height:8px;border-radius:50%;background:var(--mu)}.dot.ok{background:var(--ok);box-shadow:0 0 0 4px color-mix(in srgb,var(--ok) 20%,transparent)}
.feats{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:30px 0}
.feat{background:var(--sf);border:1px solid var(--bd);border-radius:var(--r);padding:18px;box-shadow:var(--sh);transition:transform .2s}.feat:hover{transform:translateY(-3px)}.feat b{display:block;margin:10px 0 2px}.feat span{color:var(--mu);font-size:13px}
.fi{width:42px;height:42px;border-radius:13px;display:grid;place-items:center;background:linear-gradient(135deg,var(--g1),var(--g2));color:#fff}.fi svg{width:21px;height:21px}
.card{background:var(--sf);border:1px solid var(--bd);border-radius:22px;padding:24px;box-shadow:var(--sh)}
.guide h2{font-size:17px;margin:24px 0 8px}.guide ol,.guide ul{padding-inline-start:20px;margin:0;color:var(--tx)}.guide li{margin:4px 0}.guide p{margin:6px 0}
pre{direction:ltr;text-align:left;background:var(--sf2);border:1px solid var(--bd);border-radius:14px;padding:12px 14px;overflow:auto;font-size:12px;white-space:pre-wrap;word-break:break-all;margin:6px 0}
code{background:var(--sf2);padding:1px 7px;border-radius:7px;font-size:13px;direction:ltr;display:inline-block}
.cp{display:flex;gap:8px;align-items:center}.cp pre{flex:1;margin:0}
.muted{color:var(--mu);font-size:13px}
.lng{border:1px solid var(--bd);background:var(--sf);color:var(--tx);border-radius:12px;padding:7px 12px;font-weight:800;font-size:12px}
.hrow{gap:8px}.hrow .search{flex:1;margin:0}.hrow .lng{height:46px;min-width:46px}
#app .crumbs{max-width:1080px;margin:8px auto 0;padding:0;align-items:center;gap:2px}
.cb{border:0;background:transparent;color:var(--tx);font:inherit;font-size:14px;font-weight:600;padding:5px 8px;border-radius:10px;white-space:nowrap;display:inline-flex;align-items:center}.cb:hover{background:var(--sf2)}.cb.on{color:var(--ac);font-weight:800}
.cb.home{width:36px;height:32px;justify-content:center;border:1px solid var(--bd);background:var(--sf)}.cb.home svg{width:19px;height:19px}.cb.home.on{border-color:transparent;background:color-mix(in srgb,var(--ac) 14%,transparent)}
.sep{width:15px;height:15px;color:var(--mu);flex:none}
@media(min-width:900px){
 #app .nav{top:132px;bottom:auto;left:auto;right:auto;inset-inline-start:max(18px,calc(50vw - 540px));flex-direction:column;width:200px;max-width:none;margin:0;padding:8px;border-radius:20px}
 #app .nav button{flex-direction:row;justify-content:flex-start;gap:12px;font-size:14px;padding:11px 14px}
 #app .wrap{padding-inline-start:240px}
 #app .fab{bottom:28px;inset-inline-end:max(28px,calc(50vw - 520px))}
 #flist .list{display:grid;grid-template-columns:repeat(2,1fr);background:transparent;border:0;box-shadow:none;gap:10px}
 #flist .list .it{background:var(--sf);border:1px solid var(--bd);border-radius:16px;box-shadow:var(--sh)}
 .toast{bottom:40px}
}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body>
<svg width="0" height="0" style="position:absolute"><defs>
<symbol id="i-search" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></symbol>
<symbol id="i-files" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></symbol>
<symbol id="i-book" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/></symbol>
<symbol id="i-user" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></symbol>
<symbol id="i-dl" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></symbol>
<symbol id="i-up" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V9m0 0-4 4m4-4 4 4M5 4h14"/></symbol>
<symbol id="i-link" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/></symbol>
<symbol id="i-edit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></symbol>
<symbol id="i-move" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6m-2-2 2 2-2 2"/></symbol>
<symbol id="i-trash" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></symbol>
<symbol id="i-more" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></symbol>
<symbol id="i-folder-plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></symbol>
<symbol id="i-bot" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01"/></symbol>
<symbol id="i-layers" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/></symbol>
<symbol id="i-cloud" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/></symbol>
<symbol id="i-phone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></symbol>
<symbol id="t-img" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M7.5 10a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0"/><path d="M21 16l-5-5L5 20"/></symbol><symbol id="t-vid" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"/><path d="M16 10l5-3v10l-5-3"/></symbol><symbol id="t-aud" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><path d="M3 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0"/><path d="M14 16a3 3 0 1 0 6 0a3 3 0 1 0-6 0"/></symbol><symbol id="t-pdf" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/><path d="M9 13h6M9 17h4"/></symbol><symbol id="t-doc" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/><path d="M9 12h6M9 15h6M9 18h3"/></symbol><symbol id="t-zip" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/><path d="M11 5h2M11 8h2M11 11h2M10 14h4v4h-4z"/></symbol><symbol id="t-xls" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/><path d="M8 12h8v6H8z M8 15h8M12 12v6"/></symbol><symbol id="t-ppt" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h18M5 4v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V4M12 15v4M8 21l4-2 4 2"/></symbol><symbol id="t-apk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M11 18h2"/></symbol><symbol id="t-code" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/></symbol><symbol id="t-file" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/></symbol>
<symbol id="i-home" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></symbol><symbol id="i-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></symbol><symbol id="i-chevl" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 6-6 6 6 6"/></symbol>
</defs></svg>

<!-- PUBLIC -->
<div id="pub">
<div class="top"><div class="row"><div class="brand"><img src="/icon-192.png" alt="">TeleDrive</div><span class="sp"></span><button class="lng" onclick="toggleLang()" data-t="other"></button> <button class="btn g" onclick="openLogin()" data-t="signin"></button></div></div>
<div class="wrap">
<section id="vHome">
<div class="hero"><img src="/icon-512.png" alt=""><h1 data-t="heroT"></h1>
<p data-t="heroP"></p>
<div class="pill"><span class="dot" id="sdot"></span><span id="stxt"></span></div><br>
<button class="btn" onclick="openLogin()" data-t="openDrive"></button> <a class="btn g" href="/app.apk" id="apkBtn"><svg width="18" height="18"><use href="#i-phone"/></svg><span data-t="androidApp"></span></a>
<p id="setupLink" hidden style="margin-top:14px"><a href="/setup" data-t="setupSvc"></a></p></div>
<div class="feats">
<div class="feat"><div class="fi"><svg><use href="#i-cloud"/></svg></div><b data-t="f1"></b><span data-t="f1d"></span></div>
<div class="feat"><div class="fi"><svg><use href="#i-layers"/></svg></div><b data-t="f2"></b><span data-t="f2d"></span></div>
<div class="feat"><div class="fi"><svg><use href="#i-bot"/></svg></div><b data-t="f3"></b><span data-t="f3d"></span></div>
<div class="feat"><div class="fi"><svg><use href="#i-lock"/></svg></div><b data-t="f4"></b><span data-t="f4d"></span></div>
</div>
<p class="muted" style="text-align:center"><a href="https://dev.staffwind.ir/teledrive/" target="_blank" rel="noopener" data-t="oss"></a></p></section>
<section id="vLogin" hidden><div class="card" style="max-width:400px;margin:40px auto;text-align:center">
<img src="/icon-192.png" style="width:56px;border-radius:16px" alt=""><h2 style="margin:12px 0 4px;font-size:19px" data-t="loginT"></h2><p class="muted" style="margin:0 0 16px" data-t="loginP"></p>
<input id="key" class="field" placeholder="Access Key" style="direction:ltr;text-align:center" onkeydown="if(event.key=='Enter')doLogin()">
<button class="btn w" style="margin-top:12px" onclick="doLogin()" data-t="signin"></button><p class="muted" id="lerr" style="color:var(--dn)"></p>
<a href="#" onclick="show('Home');return false" class="muted" data-t="back"></a></div></section>
</div></div>

<!-- APP -->
<div id="app" hidden>
<div class="top"><div class="row hrow"><label class="search" id="sbox"><svg width="18" height="18" style="color:var(--mu)"><use href="#i-search"/></svg><input id="q" oninput="debounceLoad()"></label><button class="lng" onclick="toggleLang()" data-t="other"></button></div>
<div class="crumbs" id="crumbs"></div><span id="ttl" hidden></span></div>
<div class="wrap">
<section id="tFiles"><div class="stat" id="stat"></div><div id="ups"></div><div id="flist"></div></section>
<section id="tGuide" class="guide" hidden></section>
<section id="tMe" hidden>
<div class="card" style="text-align:center"><img src="/icon-192.png" style="width:56px;border-radius:16px" alt=""><h2 style="font-size:17px;margin:10px 0 2px">TeleDrive</h2><p class="muted" id="meInfo" style="direction:ltr"></p></div>
<div class="sec" data-t="secApp"></div><div class="list">
<a class="it click" href="/app.apk" id="meApk"><div class="ic" style="background:#20a464"><svg><use href="#i-phone"/></svg></div><div class="nm"><b data-t="dlApp"></b><span data-t="dlAppD"></span></div></a>
<a class="it click" id="meLink" href="#"><div class="ic" style="background:#1d8cf0"><svg><use href="#i-link"/></svg></div><div class="nm"><b data-t="linkApp"></b><span data-t="linkAppD"></span></div></a>
<div class="it click" id="meServer" hidden onclick="NATIVE.changeServer()"><div class="ic" style="background:#1d8cf0"><svg><use href="#i-link"/></svg></div><div class="nm"><b data-t="chSrv"></b><span id="srvName" style="direction:ltr;display:block"></span></div></div>
<a class="it click" href="/joiner" target="_blank"><div class="ic" style="background:#8b5cf6"><svg><use href="#i-layers"/></svg></div><div class="nm"><b data-t="joiner"></b><span data-t="joinerD"></span></div></a></div>
<div class="sec" data-t="secPref"></div><div class="list">
<div class="it click" onclick="toggleLang()"><div class="ic" style="background:#64748b">A</div><div class="nm"><b data-t="lang"></b><span data-t="langName"></span></div></div></div>
<div class="sec" data-t="secAcc"></div><div class="list">
<div class="it click" onclick="logout()"><div class="ic" style="background:var(--dn)"><svg><use href="#i-lock"/></svg></div><div class="nm"><b data-t="logout"></b><span data-t="logoutD"></span></div></div></div>
</section>
</div>
<input type="file" id="picker" multiple hidden onchange="up(this.files);this.value=''">
<button class="fab" id="fab" onclick="sheetAdd()"><svg><use href="#i-plus"/></svg></button>
<nav class="nav"><button id="nF" class="on" onclick="tab('Files')"><svg><use href="#i-files"/></svg><span data-t="files"></span></button><button id="nG" onclick="tab('Guide')"><svg><use href="#i-book"/></svg><span data-t="guide"></span></button><button id="nM" onclick="tab('Me')"><svg><use href="#i-user"/></svg><span data-t="me"></span></button></nav>
</div>
<div class="sheet-bg" id="sbg" onclick="closeSheet()"></div><div class="sheet" id="sheet"></div><div class="toast" id="toast"></div>
<script>
const I18N={fa:{other:"EN",signin:"\u0648\u0631\u0648\u062F",heroT:"\u0641\u0636\u0627\u06CC \u0627\u0628\u0631\u06CC \u0634\u062E\u0635\u06CC \u0634\u0645\u0627\u060C<br>\u0631\u0648\u06CC \u062A\u0644\u06AF\u0631\u0627\u0645",heroP:"\u0641\u0627\u06CC\u0644\u200C\u0647\u0627 \u0631\u0627 \u062F\u0631 \u06A9\u0627\u0646\u0627\u0644 \u062E\u0635\u0648\u0635\u06CC \u062A\u0644\u06AF\u0631\u0627\u0645\u062A \u0646\u06AF\u0647 \u062F\u0627\u0631\u060C \u0627\u0632 \u0645\u0648\u0628\u0627\u06CC\u0644 \u0648 \u06A9\u0627\u0645\u067E\u06CC\u0648\u062A\u0631 \u0645\u062F\u06CC\u0631\u06CC\u062A\u0634\u0627\u0646 \u06A9\u0646 \u0648 \u0628\u0647 \u062F\u0633\u062A\u06CC\u0627\u0631 \u0647\u0648\u0634 \u0645\u0635\u0646\u0648\u0639\u06CC\u200C\u0627\u062A \u062F\u0633\u062A\u0631\u0633\u06CC \u0628\u062F\u0647.",
openDrive:"\u0648\u0631\u0648\u062F \u0628\u0647 \u062F\u0631\u0627\u06CC\u0648",androidApp:"\u0627\u067E \u0627\u0646\u062F\u0631\u0648\u06CC\u062F",setupSvc:"\u0631\u0627\u0647\u200C\u0627\u0646\u062F\u0627\u0632\u06CC \u0633\u0631\u0648\u06CC\u0633 \u2190",checking:"\u0628\u0631\u0631\u0633\u06CC \u0648\u0636\u0639\u06CC\u062A\u2026",live:"\u0633\u0631\u0648\u06CC\u0633 \u0641\u0639\u0627\u0644 \u0627\u0633\u062A",notSetup:"\u0647\u0646\u0648\u0632 \u0631\u0627\u0647\u200C\u0627\u0646\u062F\u0627\u0632\u06CC \u0646\u0634\u062F\u0647",
f1:"\u0631\u0627\u06CC\u06AF\u0627\u0646 \u0648 \u0628\u06CC\u200C\u0633\u0642\u0641",f1d:"\u0630\u062E\u06CC\u0631\u0647 \u062F\u0631 \u06A9\u0627\u0646\u0627\u0644 \u062E\u0635\u0648\u0635\u06CC \u062A\u0644\u06AF\u0631\u0627\u0645\u060C \u0628\u062F\u0648\u0646 \u0647\u0632\u06CC\u0646\u0647.",f2:"\u0641\u0627\u06CC\u0644\u200C\u0647\u0627\u06CC \u0628\u0632\u0631\u06AF",f2d:"\u062A\u0642\u0633\u06CC\u0645 \u062E\u0648\u062F\u06A9\u0627\u0631 \u0628\u0647 \u062A\u06A9\u0647\u200C\u0647\u0627\u06CC \u06F1\u06F9 \u0645\u06AF\u0627\u0628\u0627\u06CC\u062A\u06CC.",f3:"\u0627\u062A\u0635\u0627\u0644 MCP",f3d:"Claude \u0648 Cursor \u0628\u0647 \u0641\u0627\u06CC\u0644\u200C\u0647\u0627\u06CC\u062A \u062F\u0633\u062A\u0631\u0633\u06CC \u062F\u0627\u0631\u0646\u062F.",f4:"\u062E\u0635\u0648\u0635\u06CC",f4d:"\u06A9\u0644\u06CC\u062F \u0627\u062E\u062A\u0635\u0627\u0635\u06CC \u0648 \u0644\u06CC\u0646\u06A9\u200C\u0647\u0627\u06CC \u0645\u0648\u0642\u062A \u0627\u0645\u0636\u0627\u0634\u062F\u0647.",
oss:"\u0645\u062A\u0646\u200C\u0628\u0627\u0632 \u0631\u0648\u06CC GitHub \u2014 \u0633\u0631\u0648\u0631 \u062E\u0648\u062F\u062A \u0631\u0627 \u0628\u0633\u0627\u0632",loginT:"\u0648\u0631\u0648\u062F \u0628\u0647 TeleDrive",loginP:"\u06A9\u0644\u06CC\u062F \u062F\u0633\u062A\u0631\u0633\u06CC \u062E\u0648\u062F \u0631\u0627 \u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F.",back:"\u0628\u0627\u0632\u06AF\u0634\u062A",badKey:"\u06A9\u0644\u06CC\u062F \u0627\u0634\u062A\u0628\u0627\u0647 \u0627\u0633\u062A",
files:"\u0641\u0627\u06CC\u0644\u200C\u0647\u0627",guide:"\u0631\u0627\u0647\u0646\u0645\u0627",me:"\u062A\u0646\u0638\u06CC\u0645\u0627\u062A",search:"\u062C\u0633\u062A\u062C\u0648 \u062F\u0631 \u0647\u0645\u0647 \u0641\u0627\u06CC\u0644\u200C\u0647\u0627",home:"\u062E\u0627\u0646\u0647",results:"\u0646\u062A\u0627\u06CC\u062C \u062C\u0633\u062A\u062C\u0648",nFiles:"\u0641\u0627\u06CC\u0644",stored:"\u062D\u062C\u0645 \u0630\u062E\u06CC\u0631\u0647\u200C\u0634\u062F\u0647",folders:"\u067E\u0648\u0634\u0647\u200C\u0647\u0627",incomplete:"\u0646\u0627\u062A\u0645\u0627\u0645",
emptyQ:"\u0686\u06CC\u0632\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.",empty:"\u0627\u06CC\u0646 \u067E\u0648\u0634\u0647 \u062E\u0627\u0644\u06CC \u0627\u0633\u062A.<br>\u0628\u0627 \u062F\u06A9\u0645\u0647 + \u0641\u0627\u06CC\u0644 \u0627\u0636\u0627\u0641\u0647 \u06A9\u0646\u06CC\u062F.",add:"\u0627\u0641\u0632\u0648\u062F\u0646",dest:"\u0645\u0642\u0635\u062F",upload:"\u0622\u067E\u0644\u0648\u062F \u0641\u0627\u06CC\u0644",uploadUrl:"\u0622\u067E\u0644\u0648\u062F \u0627\u0632 \u0644\u06CC\u0646\u06A9",urlPrompt:"\u0622\u062F\u0631\u0633 \u0641\u0627\u06CC\u0644 (HTTP/HTTPS):",fileNamePrompt:"\u0646\u0627\u0645 \u0641\u0627\u06CC\u0644 (\u0627\u062E\u062A\u06CC\u0627\u0631\u06CC)",uploadingUrl:"\u062F\u0631 \u062D\u0627\u0644 \u062F\u0627\u0646\u0644\u0648\u062F \u0648 \u0622\u067E\u0644\u0648\u062F \u0627\u0632 \u0644\u06CC\u0646\u06A9\u2026",newFolder:"\u067E\u0648\u0634\u0647 \u062C\u062F\u06CC\u062F",download:"\u062F\u0627\u0646\u0644\u0648\u062F",shareLink:"\u06A9\u067E\u06CC \u0644\u06CC\u0646\u06A9 \u0627\u0634\u062A\u0631\u0627\u06A9 (\u06F2\u06F4 \u0633\u0627\u0639\u062A)",rename:"\u062A\u063A\u06CC\u06CC\u0631 \u0646\u0627\u0645",move:"\u0627\u0646\u062A\u0642\u0627\u0644 \u0628\u0647 \u067E\u0648\u0634\u0647 \u062F\u06CC\u06AF\u0631",del:"\u062D\u0630\u0641",
folderName:"\u0646\u0627\u0645 \u067E\u0648\u0634\u0647 \u062C\u062F\u06CC\u062F:",folderMade:"\u067E\u0648\u0634\u0647 \u0633\u0627\u062E\u062A\u0647 \u0634\u062F\u061B \u0641\u0627\u06CC\u0644 \u0627\u0636\u0627\u0641\u0647 \u06A9\u0646\u06CC\u062F",preparing:"\u062F\u0631 \u062D\u0627\u0644 \u0622\u0645\u0627\u062F\u0647\u200C\u0633\u0627\u0632\u06CC\u2026",of:"\u0627\u0632",uploaded:"\u2713 \u0622\u067E\u0644\u0648\u062F \u0634\u062F",error:"\u062E\u0637\u0627",dlStarted:"\u062F\u0627\u0646\u0644\u0648\u062F \u0634\u0631\u0648\u0639 \u0634\u062F",dlPart:"\u062F\u0627\u0646\u0644\u0648\u062F",linkCopied:"\u0644\u06CC\u0646\u06A9 \u06A9\u067E\u06CC \u0634\u062F",editInfo:"\u0648\u06CC\u0631\u0627\u06CC\u0634 \u0645\u0634\u062E\u0635\u0627\u062A",save:"\u0630\u062E\u06CC\u0631\u0647",fName:"\u0646\u0627\u0645 \u0641\u0627\u06CC\u0644",fFolder:"\u067E\u0648\u0634\u0647",fType:"\u0646\u0648\u0639 (MIME)",fNote:"\u062A\u0648\u0636\u06CC\u062D\u0627\u062A",saved:"\u0630\u062E\u06CC\u0631\u0647 \u0634\u062F",select:"\u0627\u0646\u062A\u062E\u0627\u0628 \u0686\u0646\u062F\u062A\u0627\u06CC\u06CC",selected:"\u0627\u0646\u062A\u062E\u0627\u0628\u200C\u0634\u062F\u0647",cancel:"\u0644\u063A\u0648",moveHere:"\u0627\u0646\u062A\u0642\u0627\u0644 \u0628\u0647 \u0627\u06CC\u0646 \u067E\u0648\u0634\u0647",newFolderPath:"\u06CC\u0627 \u0645\u0633\u06CC\u0631 \u067E\u0648\u0634\u0647\u0654 \u062C\u062F\u06CC\u062F (\u0645\u062B\u0644\u0627\u064B /Photos/2026)",folderOpts:"\u06AF\u0632\u06CC\u0646\u0647\u200C\u0647\u0627\u06CC \u067E\u0648\u0634\u0647",renameFolder:"\u062A\u063A\u06CC\u06CC\u0631 \u0646\u0627\u0645 / \u0627\u0646\u062A\u0642\u0627\u0644 \u067E\u0648\u0634\u0647",folderPath:"\u0645\u0633\u06CC\u0631 \u062C\u062F\u06CC\u062F \u067E\u0648\u0634\u0647:",root:"\u0631\u06CC\u0634\u0647",open:"\u0628\u0627\u0632 \u06A9\u0631\u062F\u0646",ga:"\u0631\u0627\u0647\u0646\u0645\u0627\u06CC \u0627\u06CC\u062C\u0646\u062A\u200C\u0647\u0627 (AI)",gap:"\u0627\u06CC\u0646 \u0645\u062A\u0646 \u0631\u0627 \u0628\u0647 \u0627\u06CC\u062C\u0646\u062A \u0628\u062F\u0647\u06CC\u062F \u06CC\u0627 \u0644\u06CC\u0646\u06A9\u0634 \u0631\u0627 \u0628\u0641\u0631\u0633\u062A\u06CC\u062F. \u0627\u06CC\u062C\u0646\u062A \u0628\u0627 \u0627\u0628\u0632\u0627\u0631 help \u062F\u0631 MCP \u0647\u0645 \u0647\u0645\u06CC\u0646 \u0631\u0627\u0647\u0646\u0645\u0627 \u0631\u0627 \u0645\u06CC\u200C\u0628\u06CC\u0646\u062F. \u06A9\u0644\u06CC\u062F \u0634\u0645\u0627 \u062F\u0627\u062E\u0644 \u0645\u062A\u0646 \u06A9\u067E\u06CC\u200C\u0634\u062F\u0647 \u0642\u0631\u0627\u0631 \u0645\u06CC\u200C\u06AF\u06CC\u0631\u062F.",gaOpen:"\u0628\u0627\u0632 \u06A9\u0631\u062F\u0646 \u0646\u0633\u062E\u0647\u0654 \u0645\u062A\u0646\u06CC",newName:"\u0646\u0627\u0645 \u062C\u062F\u06CC\u062F:",renamed:"\u062A\u063A\u06CC\u06CC\u0631 \u0646\u0627\u0645 \u062F\u0627\u062F\u0647 \u0634\u062F",ok:"\u062A\u0623\u06CC\u06CC\u062F",actions:"\u0639\u0645\u0644\u06CC\u0627\u062A",selAll:"\u0647\u0645\u0647",confirm2:"\u062A\u0623\u06CC\u06CC\u062F \u062F\u0648\u0645: \u0627\u06CC\u0646 \u06A9\u0627\u0631 \u0628\u0631\u06AF\u0634\u062A\u200C\u067E\u0630\u06CC\u0631 \u0646\u06CC\u0633\u062A \u0648 \u0627\u0632 \u062A\u0644\u06AF\u0631\u0627\u0645 \u0647\u0645 \u067E\u0627\u06A9 \u0645\u06CC\u200C\u0634\u0648\u062F. \u062D\u0630\u0641 \u0634\u0648\u062F\u061F",fmCreate:"\u0633\u0627\u062E\u062A \u067E\u0648\u0634\u0647",fmHere:"\u067E\u0648\u0634\u0647\u0654 \u062C\u062F\u06CC\u062F \u062F\u0631 \u0627\u06CC\u0646\u062C\u0627",fmUp:"\u0628\u0627\u0644\u0627",fmPick:"\u0627\u0646\u062A\u062E\u0627\u0628 \u0645\u0642\u0635\u062F",fmMoveHere:"\u0627\u0646\u062A\u0642\u0627\u0644 \u0628\u0647 \u0627\u06CC\u0646\u062C\u0627",fmMoveF:"\u0627\u0646\u062A\u0642\u0627\u0644 \u067E\u0648\u0634\u0647",fmRen:"\u062A\u063A\u06CC\u06CC\u0631 \u0646\u0627\u0645 \u067E\u0648\u0634\u0647",fmDel:"\u062D\u0630\u0641 \u067E\u0648\u0634\u0647",fmDelQ:"\u0627\u06CC\u0646 \u067E\u0648\u0634\u0647\u0654 \u062E\u0627\u0644\u06CC \u062D\u0630\u0641 \u0634\u0648\u062F\u061F",fmEmpty:"\u0632\u06CC\u0631\u067E\u0648\u0634\u0647\u200C\u0627\u06CC \u0646\u062F\u0627\u0631\u062F",fmNoSelf:"\u0646\u0645\u06CC\u200C\u0634\u0648\u062F \u067E\u0648\u0634\u0647 \u0631\u0627 \u0628\u0647 \u062F\u0627\u062E\u0644 \u062E\u0648\u062F\u0634 \u0628\u0631\u062F",fmSame:"\u0647\u0645\u06CC\u0646\u200C\u062C\u0627\u0633\u062A",fmBrowse:"\u0627\u0646\u062A\u062E\u0627\u0628 \u0627\u0632 \u067E\u0648\u0634\u0647\u200C\u0647\u0627",
moveTo:"\u0645\u0633\u06CC\u0631 \u067E\u0648\u0634\u0647 \u0645\u0642\u0635\u062F (\u0645\u062B\u0644\u0627\u064B /Photos):",moved:"\u0645\u0646\u062A\u0642\u0644 \u0634\u062F",confirmDel:"\u0628\u0631\u0627\u06CC \u0647\u0645\u06CC\u0634\u0647 \u062D\u0630\u0641 \u0634\u0648\u062F\u061F",deleted:"\u062D\u0630\u0641 \u0634\u062F",copied:"\u06A9\u067E\u06CC \u0634\u062F",confirmOut:"\u0627\u0632 \u062F\u0631\u0627\u06CC\u0648 \u062E\u0627\u0631\u062C \u0645\u06CC\u200C\u0634\u0648\u06CC\u062F\u061F",
secApp:"\u0627\u067E\u0644\u06CC\u06A9\u06CC\u0634\u0646",dlApp:"\u062F\u0627\u0646\u0644\u0648\u062F \u0627\u067E \u0627\u0646\u062F\u0631\u0648\u06CC\u062F",dlAppD:"\u0646\u0635\u0628 \u0645\u0633\u062A\u0642\u06CC\u0645 \u0641\u0627\u06CC\u0644 APK",linkApp:"\u0627\u062A\u0635\u0627\u0644 \u0627\u067E \u0628\u0627 \u06CC\u06A9 \u0644\u0645\u0633",linkAppD:"\u0631\u0648\u06CC \u06AF\u0648\u0634\u06CC\u200C\u0627\u06CC \u06A9\u0647 \u0627\u067E \u0646\u0635\u0628 \u0627\u0633\u062A \u0628\u0632\u0646\u06CC\u062F",chSrv:"\u062A\u063A\u06CC\u06CC\u0631 \u0633\u0631\u0648\u0631",joiner:"\u0633\u0631\u0647\u0645\u200C\u06A9\u0646 \u0622\u0641\u0644\u0627\u06CC\u0646 \u062A\u06A9\u0647\u200C\u0647\u0627",joinerD:"\u0633\u0627\u062E\u062A \u0641\u0627\u06CC\u0644 \u0627\u0635\u0644\u06CC \u0627\u0632 \u062A\u06A9\u0647\u200C\u0647\u0627\u06CC \u062A\u0644\u06AF\u0631\u0627\u0645\u060C \u0628\u062F\u0648\u0646 \u0627\u06CC\u0646\u062A\u0631\u0646\u062A",
secPref:"\u062A\u0631\u062C\u06CC\u062D\u0627\u062A",lang:"\u0632\u0628\u0627\u0646",langName:"\u0641\u0627\u0631\u0633\u06CC",secAcc:"\u062D\u0633\u0627\u0628",logout:"\u062E\u0631\u0648\u062C",logoutD:"\u06A9\u0644\u06CC\u062F \u0627\u0632 \u0627\u06CC\u0646 \u062F\u0633\u062A\u06AF\u0627\u0647 \u067E\u0627\u06A9 \u0645\u06CC\u200C\u0634\u0648\u062F",
g0:"\u2713 \u0633\u0631\u0648\u06CC\u0633 \u0641\u0639\u0627\u0644 \u0627\u0633\u062A",g0d:"\u06A9\u0627\u0646\u0627\u0644 \u062A\u0644\u06AF\u0631\u0627\u0645 \u0648\u0635\u0644 \u0627\u0633\u062A \u0648 \u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u06CC\u062F \u0634\u0631\u0648\u0639 \u06A9\u0646\u06CC\u062F.",
g1:"\u06F1. \u0645\u062F\u06CC\u0631\u06CC\u062A \u0641\u0627\u06CC\u0644\u200C\u0647\u0627",g1l:["\u0628\u0627 \u062F\u06A9\u0645\u0647 <b>+</b> \u0641\u0627\u06CC\u0644 \u0622\u067E\u0644\u0648\u062F \u06A9\u0646\u06CC\u062F \u06CC\u0627 \u067E\u0648\u0634\u0647 \u0628\u0633\u0627\u0632\u06CC\u062F.","\u0631\u0648\u06CC \u0647\u0631 \u0641\u0627\u06CC\u0644 \u0628\u0632\u0646\u06CC\u062F: \u062F\u0627\u0646\u0644\u0648\u062F\u060C \u0644\u06CC\u0646\u06A9 \u0627\u0634\u062A\u0631\u0627\u06A9 \u06F2\u06F4\u0633\u0627\u0639\u062A\u0647\u060C \u062A\u063A\u06CC\u06CC\u0631 \u0646\u0627\u0645\u060C \u0627\u0646\u062A\u0642\u0627\u0644 \u06CC\u0627 \u062D\u0630\u0641.","\u062C\u0633\u062A\u062C\u0648 \u062F\u0631 \u0647\u0645\u0647 \u067E\u0648\u0634\u0647\u200C\u0647\u0627 \u0627\u0646\u062C\u0627\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F."],
g2:"\u06F2. \u0627\u067E \u0627\u0646\u062F\u0631\u0648\u06CC\u062F",g2l:["\u0627\u0632 \u062A\u0628 \xAB\u062A\u0646\u0638\u06CC\u0645\u0627\u062A\xBB \u0641\u0627\u06CC\u0644 APK \u0631\u0627 \u062F\u0627\u0646\u0644\u0648\u062F \u0648 \u0646\u0635\u0628 \u06A9\u0646\u06CC\u062F.","\u062F\u0631 \u0627\u067E \u0622\u062F\u0631\u0633 \u0647\u0645\u06CC\u0646 \u0633\u0631\u0648\u0631 \u0648 \u06A9\u0644\u06CC\u062F \u062F\u0633\u062A\u0631\u0633\u06CC \u0631\u0627 \u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F\u060C \u06CC\u0627 \u0631\u0648\u06CC \xAB\u0627\u062A\u0635\u0627\u0644 \u0627\u067E \u0628\u0627 \u06CC\u06A9 \u0644\u0645\u0633\xBB \u0628\u0632\u0646\u06CC\u062F.","\u0627\u0632 \u06AF\u0627\u0644\u0631\u06CC \u06CC\u0627 \u0647\u0631 \u0627\u067E\u06CC \u0641\u0627\u06CC\u0644 \u0631\u0627 <b>Share</b> \u06A9\u0646\u06CC\u062F \u0648 TeleDrive \u0631\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646\u06CC\u062F.","\u0622\u067E\u0644\u0648\u062F \u0648 \u062F\u0627\u0646\u0644\u0648\u062F \u062F\u0631 \u067E\u0633\u200C\u0632\u0645\u06CC\u0646\u0647 \u0628\u0627 \u0627\u0639\u0644\u0627\u0646 \u0627\u0646\u062C\u0627\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F\u061B \u062F\u0627\u0646\u0644\u0648\u062F\u0647\u0627 \u062F\u0631 Download/TeleDrive \u0630\u062E\u06CC\u0631\u0647 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F."],
g3:"\u06F3. \u0627\u062A\u0635\u0627\u0644 \u0628\u0647 Claude \u0648 MCP",g3p:"\u0622\u062F\u0631\u0633 MCP \u0634\u0645\u0627 (\u0645\u062D\u0631\u0645\u0627\u0646\u0647):",g3c:"<b>claude.ai:</b> Settings \u2190 Connectors \u2190 Add custom connector \u2190 \u0622\u062F\u0631\u0633 \u0628\u0627\u0644\u0627.",g3d:"<b>Claude Desktop / Cursor:</b>",g3e:"\u0645\u062B\u0627\u0644: \xAB\u06CC\u0627\u062F\u062F\u0627\u0634\u062A \u062C\u0644\u0633\u0647 \u0631\u0627 \u062F\u0631 /notes \u0630\u062E\u06CC\u0631\u0647 \u06A9\u0646\xBB \u06CC\u0627 \xAB\u0644\u06CC\u0646\u06A9 \u062F\u0627\u0646\u0644\u0648\u062F \u06AF\u0632\u0627\u0631\u0634 \u0631\u0627 \u0628\u062F\u0647\xBB.",
g4:"\u06F4. \u0622\u067E\u0644\u0648\u062F \u0627\u0632 \u062A\u0631\u0645\u06CC\u0646\u0627\u0644",g4p:"\u0627\u0632 \u062F\u0633\u062A\u06CC\u0627\u0631 \u0644\u06CC\u0646\u06A9 \u0622\u067E\u0644\u0648\u062F \u0628\u062E\u0648\u0627\u0647\u06CC\u062F\u060C \u0633\u067E\u0633:",g5:"\u06F5. \u0628\u0627\u0632\u06CC\u0627\u0628\u06CC \u0622\u0641\u0644\u0627\u06CC\u0646",g5p:"\u0627\u06AF\u0631 \u062A\u06A9\u0647\u200C\u0647\u0627 \u0631\u0627 \u0645\u0633\u062A\u0642\u06CC\u0645 \u0627\u0632 \u06A9\u0627\u0646\u0627\u0644 \u062A\u0644\u06AF\u0631\u0627\u0645 \u062F\u0627\u0646\u0644\u0648\u062F \u06A9\u0631\u062F\u06CC\u062F\u060C \u0628\u0627 <a href=\\"/joiner\\" target=\\"_blank\\">\u0633\u0631\u0647\u0645\u200C\u06A9\u0646 \u0622\u0641\u0644\u0627\u06CC\u0646</a> \u06CC\u0627 \u0627\u0633\u06A9\u0631\u06CC\u067E\u062A Python \u0645\u062E\u0632\u0646\u060C \u0641\u0627\u06CC\u0644 \u0627\u0635\u0644\u06CC \u0631\u0627 \u0628\u0633\u0627\u0632\u06CC\u062F.",
g6:"\u06F6. \u0646\u06A9\u062A\u0647\u200C\u0647\u0627",g6l:["\u0647\u0631 \u0641\u0627\u06CC\u0644 \u0628\u0647\u200C\u0635\u0648\u0631\u062A \u06CC\u06A9 \u0633\u0646\u062F \u062A\u0644\u06AF\u0631\u0627\u0645 \u0630\u062E\u06CC\u0631\u0647 \u0645\u06CC\u200C\u0634\u0648\u062F (\u062A\u0627 \u06F2\u06F0\u06F0\u06F0 \u0645\u06AF\u061B \u0641\u0627\u06CC\u0644\u200C\u0647\u0627\u06CC \u0628\u0632\u0631\u06AF\u200C\u062A\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631 \u0628\u0647 \u062A\u06A9\u0647\u200C\u0647\u0627\u06CC \u06F2\u06F0\u06F0\u06F0 \u0645\u06AF\u06CC \u062A\u0642\u0633\u06CC\u0645 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F).","\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u06A9\u0627\u0646\u0627\u0644 \u0631\u0627 \u062F\u0633\u062A\u06CC \u067E\u0627\u06A9 \u0646\u06A9\u0646\u06CC\u062F.","\u06A9\u0644\u06CC\u062F \u0648 \u0622\u062F\u0631\u0633 MCP \u0631\u0627 \u0628\u0627 \u06A9\u0633\u06CC \u0628\u0647 \u0627\u0634\u062A\u0631\u0627\u06A9 \u0646\u06AF\u0630\u0627\u0631\u06CC\u062F."],copy:"\u06A9\u067E\u06CC"},
en:{other:"\u0641\u0627",signin:"Sign in",heroT:"Your personal cloud,<br>on Telegram",heroP:"Keep your files in a private Telegram channel, manage them from your phone and computer, and give your AI assistant access.",
openDrive:"Open drive",androidApp:"Android app",setupSvc:"Set up this server \u2192",checking:"Checking status\u2026",live:"Service is live",notSetup:"Not set up yet",
f1:"Free, no cap",f1d:"Stored in your private Telegram channel at no cost.",f2:"Large files",f2d:"Split automatically into 19 MB parts.",f3:"MCP ready",f3d:"Claude and Cursor can reach your files.",f4:"Private",f4d:"Your own key and signed, expiring links.",
oss:"Open source on GitHub \u2014 run your own server",loginT:"Sign in to TeleDrive",loginP:"Enter your access key.",back:"Back",badKey:"Wrong key",
files:"Files",guide:"Guide",me:"Settings",search:"Search all files",home:"Home",results:"Search results",nFiles:"files",stored:"stored",folders:"Folders",incomplete:"incomplete",
emptyQ:"Nothing found.",empty:"This folder is empty.<br>Tap + to add files.",add:"Add",dest:"To",upload:"Upload files",uploadUrl:"Upload from URL",urlPrompt:"File URL (HTTP/HTTPS):",fileNamePrompt:"File name (optional)",uploadingUrl:"Downloading and uploading from URL\u2026",newFolder:"New folder",download:"Download",shareLink:"Copy share link (24 h)",rename:"Rename",move:"Move to folder",del:"Delete",
folderName:"New folder name:",folderMade:"Folder created \u2014 add files to it",preparing:"Preparing\u2026",of:"of",uploaded:"\u2713 Uploaded",error:"Error",dlStarted:"Download started",dlPart:"Downloading",linkCopied:"Link copied",editInfo:"Edit details",save:"Save",fName:"File name",fFolder:"Folder",fType:"Type (MIME)",fNote:"Note",saved:"Saved",select:"Select multiple",selected:"selected",cancel:"Cancel",moveHere:"Move to this folder",newFolderPath:"or a new folder path (e.g. /Photos/2026)",folderOpts:"Folder options",renameFolder:"Rename / move folder",folderPath:"New folder path:",root:"Root",open:"Open",ga:"Guide for AI agents",gap:"Give this text (or its link) to an agent. Agents also get it from the MCP help tool. Your key is filled in when you copy it.",gaOpen:"Open plain-text version",newName:"New name:",renamed:"Renamed",ok:"OK",actions:"Actions",selAll:"All",confirm2:"Second confirmation: this cannot be undone and removes it from Telegram too. Delete?",fmCreate:"Create folder",fmHere:"New folder here",fmUp:"Up",fmPick:"Choose destination",fmMoveHere:"Move here",fmMoveF:"Move folder",fmRen:"Rename folder",fmDel:"Delete folder",fmDelQ:"Delete this empty folder?",fmEmpty:"No subfolders",fmNoSelf:"A folder cannot go inside itself",fmSame:"Already here",fmBrowse:"Browse folders",
moveTo:"Destination folder (e.g. /Photos):",moved:"Moved",confirmDel:"Delete permanently?",deleted:"Deleted",copied:"Copied",confirmOut:"Sign out of the drive?",
secApp:"App",dlApp:"Download Android app",dlAppD:"Direct APK install",linkApp:"Connect the app in one tap",linkAppD:"Open on a phone with the app installed",chSrv:"Change server",joiner:"Offline part joiner",joinerD:"Rebuild files from Telegram parts, no internet",
secPref:"Preferences",lang:"Language",langName:"English",secAcc:"Account",logout:"Sign out",logoutD:"Removes the key from this device",
g0:"\u2713 Service is live",g0d:"Your Telegram channel is connected \u2014 you're ready to go.",
g1:"1. Managing files",g1l:["Tap <b>+</b> to upload files or create a folder.","Tap a file to download, copy a 24-hour share link, rename, move or delete it.","Search looks through every folder."],
g2:"2. Android app",g2l:["Download and install the APK from Settings.","In the app, enter this server's address and your access key \u2014 or tap \u201CConnect the app in one tap\u201D.","Share a file from your gallery or any app and pick TeleDrive.","Transfers run in the background with notifications; downloads go to Download/TeleDrive."],
g3:"3. Claude & MCP",g3p:"Your MCP address (keep it secret):",g3c:"<b>claude.ai:</b> Settings \u2192 Connectors \u2192 Add custom connector \u2192 paste the address.",g3d:"<b>Claude Desktop / Cursor:</b>",g3e:"Try: \u201CSave the meeting notes to /notes\u201D or \u201CGive me a download link for the report\u201D.",
g4:"4. Upload from a terminal",g4p:"Ask your assistant for an upload link, then:",g5:"5. Offline recovery",g5p:"If you downloaded parts straight from the Telegram channel, rebuild the file with the <a href=\\"/joiner\\" target=\\"_blank\\">offline joiner</a> or the Python script in the repo.",
g6:"6. Notes",g6l:["Each file is stored as one Telegram document (up to 2000 MB; bigger files are split into 2000 MB pieces automatically).","Don't delete channel messages by hand.","Keep your key and MCP address private."],copy:"Copy"}};
let LANG=localStorage.tdlang||(window.TGApp&&TGApp.getLang?TGApp.getLang():"")||((navigator.language||"").startsWith("fa")?"fa":"en");
const t=k=>(I18N[LANG][k]!==undefined?I18N[LANG][k]:I18N.fa[k]);
function applyLang(){document.documentElement.lang=LANG;document.documentElement.dir=LANG=="fa"?"rtl":"ltr";document.querySelectorAll("[data-t]").forEach(e=>e.innerHTML=t(e.dataset.t));$("q").placeholder=t("search")}
function toggleLang(){LANG=LANG=="fa"?"en":"fa";localStorage.tdlang=LANG;if(NATIVE&&NATIVE.setLang)NATIVE.setLang(LANG);applyLang();boot2()}
const NATIVE=window.TGApp||null;
const K=()=>localStorage.tgkey||"";const H=(x={})=>({"x-key":K(),...x});
const $=id=>document.getElementById(id);
const nf=n=>Number(n).toLocaleString(LANG=="fa"?"fa-IR":"en-US");
const fmt=b=>{b=+b||0;const u=["B","KB","MB","GB","TB"];let i=0;while(b>=1024&&i<4){b/=1024;i++}return(i?b.toFixed(1):b)+" "+u[i]};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dt=ms=>new Date(ms).toLocaleDateString(LANG=="fa"?"fa-IR":"en-US",{year:"numeric",month:"short",day:"numeric"});
async function api(p,o={}){const r=await fetch(p,{...o,headers:H(o.headers)});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||r.status);return d}
function toast(x){const e=$("toast");e.textContent=x;e.classList.add("on");clearTimeout(e._t);e._t=setTimeout(()=>e.classList.remove("on"),2200)}
let cfg={configured:false},cur="/",files=[],curTab="Files";
const TYPES=[[/\\.(jpe?g|png|gif|webp|heic|svg|bmp)$/i,"IMG","#e0518d"],[/\\.(mp4|mkv|mov|avi|webm)$/i,"VID","#8b5cf6"],[/\\.(mp3|wav|m4a|flac|ogg)$/i,"AUD","#f59e0b"],[/\\.pdf$/i,"PDF","#e5484d"],[/\\.(zip|rar|7z|tar|gz)$/i,"ZIP","#64748b"],[/\\.(docx?|odt|rtf)$/i,"DOC","#2563eb"],[/\\.(xlsx?|csv)$/i,"XLS","#16a34a"],[/\\.(pptx?)$/i,"PPT","#ea580c"],[/\\.(apk)$/i,"APK","#20a464"],[/\\.(txt|md|json|js|py|html|css|xml|ya?ml)$/i,"TXT","#0ea5e9"]];
const ftype=n=>{for(const x of TYPES)if(x[0].test(n))return x;return[0,(n.split(".").pop()||"FILE").slice(0,4).toUpperCase(),"#94a3b8"]};
const TICON={"IMG": "img", "VID": "vid", "AUD": "aud", "PDF": "pdf", "ZIP": "zip", "DOC": "doc", "XLS": "xls", "PPT": "ppt", "APK": "apk", "TXT": "code"};const icon=n=>{const x=ftype(n);return '<div class="ic" title="'+esc(x[1])+'" style="background:'+x[2]+'"><svg><use href="#t-'+(TICON[x[1]]||'file')+'"/></svg></div>'};

async function boot(){
  applyLang();
  if(NATIVE){document.querySelectorAll("#apkBtn,#meApk,#meLink").forEach(e=>e.hidden=true);if(NATIVE.changeServer){$("meServer").hidden=false;$("srvName").textContent=location.host}
    if(!K()&&NATIVE.getKey&&NATIVE.getKey())localStorage.tgkey=NATIVE.getKey()}
  try{cfg=await (await fetch("/health")).json()}catch(e){}
  if(K()){try{await api("/api/status");return enter()}catch(e){localStorage.removeItem("tgkey")}}
  $("pub").hidden=false;$("app").hidden=true;boot2();show(location.hash=="#login"||location.hash=="#guide"?"Login":"Home")}
function boot2(){$("sdot").classList.toggle("ok",!!cfg.configured);$("stxt").textContent=cfg.configured?t("live"):t("notSetup");$("setupLink").hidden=!!cfg.configured;if(!$("app").hidden)tab(curTab)}
function show(v){$("vHome").hidden=v!="Home";$("vLogin").hidden=v!="Login";scrollTo(0,0)}
function openLogin(){show("Login");setTimeout(()=>$("key").focus(),50)}
async function doLogin(){localStorage.tgkey=$("key").value.trim();try{await api("/api/status");enter()}catch(e){$("lerr").textContent=t("badKey");localStorage.removeItem("tgkey")}}
function enter(){if(NATIVE&&NATIVE.setKey)NATIVE.setKey(K());$("pub").hidden=true;$("app").hidden=false;$("meInfo").textContent=location.host;
  $("meLink").href="teledrive://connect?server="+encodeURIComponent(location.origin)+"&key="+encodeURIComponent(K());tab(location.hash=="#guide"?"Guide":"Files")}
function logout(){if(!confirm(t("confirmOut")))return;localStorage.removeItem("tgkey");if(NATIVE&&NATIVE.setKey)NATIVE.setKey("");location.hash="";location.reload()}
function tab(x){curTab=x;for(const y of["Files","Guide","Me"])$("t"+y).hidden=y!=x;$("nF").classList.toggle("on",x=="Files");$("nG").classList.toggle("on",x=="Guide");$("nM").classList.toggle("on",x=="Me");
  $("fab").hidden=x!="Files";$("sbox").hidden=x!="Files";$("ttl").textContent={Files:t("files"),Guide:t("guide"),Me:t("me")}[x];$("crumbs").hidden=x!="Files";
  if(x=="Files")load();if(x=="Guide")guide();scrollTo(0,0)}
let lt;function debounceLoad(){clearTimeout(lt);lt=setTimeout(load,250)}
let newTimer;const isNewFile=f=>{const ts=Number(f.updated_at||f.created_at||0);return ts>0&&Date.now()-ts<20000};
function scheduleNewTimer(){clearTimeout(newTimer);const times=files.map(f=>Number(f.updated_at||f.created_at||0)+20000).filter(t=>t>Date.now());if(times.length)newTimer=setTimeout(()=>load(),Math.min(...times)-Date.now()+100)}
async function load(){
  const q=$("q").value.trim();
  let [fl,fd]=await Promise.all([api("/api/files?"+new URLSearchParams(q?{q}:{folder:cur,exact:"1"})),api("/api/folders")]);
  const hid=x=>/^\\/\\./.test(x.folder);fd=fd.filter(x=>!hid(x));files=fl=fl.filter(x=>!hid(x));
  const tot=fd.reduce((a,x)=>a+x.files,0),by=fd.reduce((a,x)=>a+(x.bytes||0),0);
  $("stat").hidden=!!(q||cur!="/");$("stat").innerHTML='<div><b>'+nf(tot)+'</b><span>'+t("nFiles")+'</span></div><div><b>'+fmt(by)+'</b><span>'+t("stored")+'</span></div>';
  const parts=cur.split("/").filter(Boolean);let acc="";
  const SEP='<svg class="sep"><use href="#i-chev'+(document.documentElement.dir=="rtl"?"l":"")+'"/></svg>';$("crumbs").innerHTML=q?'<span class="cb on">'+t("results")+'</span>':'<button class="cb home'+(cur=="/"?" on":"")+'" title="'+t("home")+'" data-p="/" onclick="cd(this.dataset.p)"><svg><use href="#i-home"/></svg></button>'+parts.map((p,i)=>{acc+="/"+p;return SEP+'<button class="cb'+(i==parts.length-1?" on":"")+'" data-p="'+esc(acc)+'" onclick="cd(this.dataset.p)">'+esc(p)+'</button>'}).join("");
  const pre=cur=="/"?"/":cur+"/";const subs={};
  if(!q)for(const f of fd){if(f.folder!=cur&&f.folder.startsWith(pre)){const name=f.folder.slice(pre.length).split("/")[0];const s=subs[name]||(subs[name]={n:0,b:0});s.n+=f.files;s.b+=f.bytes||0}}
  let h="";const sk=Object.keys(subs).sort();
  if(sk.length)h+='<div class="sec">'+t("folders")+'</div><div class="list">'+sk.map(n=>'<div class="it click'+(SELF&&SELF.has(pre+n)?' sel':'')+'" data-p="'+esc(pre+n)+'" onclick="fRow(this.dataset.p)"><div class="ic" style="background:#f2b705"><svg><use href="#i-files"/></svg></div><div class="nm"><b>'+esc(n)+'</b><span>'+nf(subs[n].n)+' '+t("nFiles")+' \xB7 '+fmt(subs[n].b)+'</span></div><button class="ib" data-p="'+esc(pre+n)+'" onclick="event.stopPropagation();SEL?fRow(this.dataset.p):folderSheet(this.dataset.p)"><svg><use href="#i-more"/></svg></button></div>').join("")+'</div>';
  if(fl.length)h+='<div class="sec">'+t("files")+'</div><div class="list">'+fl.map(f=>'<div class="it click'+(SEL&&SEL.has(f.id)?' sel':'')+'" data-id="'+f.id+'" onclick="fileSheet(\\''+f.id+'\\')">'+icon(f.name)+'<div class="nm"><b dir="auto">'+esc(f.name)+(isNewFile(f)?'<span class="new-badge">new</span>':'')+'</b><span>'+(f.status=="ready"?fmt(f.size)+" \xB7 "+dt(f.updated_at):t("incomplete"))+(q?" \xB7 "+esc(f.folder):"")+'</span></div><button class="ib" onclick="event.stopPropagation();fileSheet(\\''+f.id+'\\')"><svg><use href="#i-more"/></svg></button></div>').join("")+'</div>';
  if(!h)h='<div class="empty"><svg><use href="#i-cloud"/></svg><p>'+(q?t("emptyQ"):t("empty"))+'</p></div>';
  $("flist").innerHTML=h;scheduleNewTimer()}
function cd(p){cur=p;$("q").value="";load();scrollTo(0,0)}
function openSheet(html){$("sheet").innerHTML='<div class="grab"></div>'+html;$("sheet").classList.add("on");$("sbg").classList.add("on")}
function closeSheet(){$("sheet").classList.remove("on");$("sbg").classList.remove("on");if(ASKR){const r=ASKR;ASKR=null;r(null)}}
let ASKR=null;
function askDone(v){const r=ASKR;ASKR=null;closeSheet();if(r)r(v)}
function askText(title,def){return new Promise(res=>{openSheet('<h3>'+esc(title)+'</h3><input class="field" id="askIn" dir="auto" style="margin-top:8px" value="'+esc(def||"")+'" onkeydown="if(event.key==&quot;Enter&quot;)askDone(this.value.trim())"><div class="pkb"><button class="btn g" onclick="askDone(null)">'+t("cancel")+'</button><button class="btn" onclick="askDone(document.getElementById(&quot;askIn&quot;).value.trim())">'+t("ok")+'</button></div>');ASKR=res;setTimeout(()=>{const e=$("askIn");if(e){e.focus();e.select()}},60)})}
function askYes(msg,step){return new Promise(res=>{openSheet((step?'<div class="sub" style="color:var(--dn);font-weight:700">'+step+'</div>':'')+'<h3 style="white-space:normal">'+esc(msg)+'</h3><div class="pkb" style="margin-top:14px"><button class="btn g" onclick="askDone(false)">'+t("cancel")+'</button><button class="btn dnb" onclick="askDone(true)">'+t("del")+'</button></div>');ASKR=v=>res(!!v)})}
const A=(ic,x,fn,cls="")=>'<button class="act '+cls+'" onclick="'+fn+'"><svg><use href="#i-'+ic+'"/></svg>'+x+'</button>';
function sheetAdd(){openSheet('<h3>'+t("add")+'</h3><div class="sub">'+t("dest")+': <span dir="ltr">'+esc(cur)+'</span></div>'+A("up",t("upload"),"closeSheet();pick()")+A("link",t("uploadUrl"),"closeSheet();uploadUrl()")+A("folder-plus",t("newFolder"),"closeSheet();newFolder()")+A("files",t("select"),"closeSheet();selStart()"))}
function fileSheet(id){if(SEL){selToggle(id);return}const f=files.find(x=>x.id==id);if(!f)return;
  openSheet('<div class="row" style="margin-bottom:8px">'+icon(f.name)+'<div class="nm"><h3 dir="auto">'+esc(f.name)+(isNewFile(f)?'<span class="new-badge">new</span>':'')+'</h3><div class="sub" style="margin:0">'+fmt(f.size)+' \xB7 '+esc(f.folder)+'</div></div></div>'+
  (f.status=="ready"?A("dl",t("download"),"closeSheet();dl('"+id+"')")+A("link",t("shareLink"),"closeSheet();share('"+id+"')"):"")+
  A("edit",t("editInfo"),"closeSheet();editSheet('"+id+"')")+A("move",t("move"),"closeSheet();moveSheet(['"+id+"'])")+A("files",t("select"),"closeSheet();selStart('"+id+"')")+A("trash",t("del"),"closeSheet();del('"+id+"')","dn"))}
function pick(){if(NATIVE&&NATIVE.pickFiles)NATIVE.pickFiles(cur);else $("picker").click()}
async function newFolder(){const n=await askText(t("folderName"));if(!n||!n.trim())return;mkdir((cur=="/"?"":cur)+"/"+n.split("/").join("-").trim()).then(()=>{toast(t("folderMade"));load()}).catch(e=>toast(t("error")+": "+e.message))}
const mkdir=p=>api("/api/folders",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({path:p})});
function uploadUrl(){openSheet('<h3>'+t("uploadUrl")+'</h3><input class="field" id="urlInput" type="url" inputmode="url" dir="ltr" placeholder="https://example.com/file.apk"><input class="field" id="urlName" style="margin-top:10px" placeholder="'+esc(t("fileNamePrompt"))+'"><button class="btn w" style="margin-top:12px" onclick="startUrlUpload()">'+t("uploadUrl")+'</button>');setTimeout(()=>$("urlInput")&&$("urlInput").focus(),50)}
function startUrlUpload(){const url=$("urlInput").value.trim(),name=$("urlName").value.trim();if(!url){toast(t("urlPrompt"));return}closeSheet();toast(t("uploadingUrl"));api("/api/upload-from-url",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url,name:name||undefined,folder:cur})}).then(f=>{toast(t("uploaded")+" \xB7 "+f.name);load()}).catch(e=>toast(t("error")+": "+e.message))}
async function up(list){for(const file of list){
  const row=document.createElement("div");row.className="list";row.style.marginBottom="10px";row.innerHTML='<div class="it">'+icon(file.name)+'<div class="nm"><b dir="auto">'+esc(file.name)+'</b><span>'+t("preparing")+'</span><div class="bar"><i></i></div></div></div>';$("ups").prepend(row);
  const bar=row.querySelector("i"),m=row.querySelector(".nm span");
  try{const {id,chunkSize}=await api("/api/files",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:file.name,folder:cur,size:file.size,mime:file.type})});
    const n=Math.max(1,Math.ceil(file.size/chunkSize));let done=0;const work=[...Array(n).keys()];
    const worker=async()=>{while(work.length){const i=work.shift();for(let k=0;;k++){try{await api("/api/files/"+id+"/chunks/"+i,{method:"PUT",body:file.slice(i*chunkSize,(i+1)*chunkSize)});break}catch(e){if(k>=3)throw e;await new Promise(r=>setTimeout(r,2000*(k+1)))}}
      done++;bar.style.width=(done/n*100)+"%";m.textContent=nf(Math.round(done/n*100))+"% \xB7 "+fmt(Math.min(done*chunkSize,file.size))+" "+t("of")+" "+fmt(file.size)}};
    await Promise.all([worker(),worker(),worker()]);await api("/api/files/"+id+"/complete",{method:"POST"});m.textContent=t("uploaded");setTimeout(()=>row.remove(),2000);load()
  }catch(e){m.textContent=t("error")+": "+e.message;m.style.color="var(--dn)"}}}
async function dl(id){const f=await api("/api/files/"+id);
  if(NATIVE&&NATIVE.download){NATIVE.download(f.id+"~s",f.name,Math.max(1,Math.ceil(f.size/33554432)),f.size,f.mime||"");toast(t("dlStarted"));return}
  if(f.chunks<=40){location.href=f.download_url;return}
  let w=null;try{if(window.showSaveFilePicker){const h=await showSaveFilePicker({suggestedName:f.name});w=await h.createWritable()}}catch(e){return}
  const parts=[];for(let i=0;i<f.chunks;i++){toast(t("dlPart")+" "+nf(i+1)+"/"+nf(f.chunks));const b=await (await fetch("/api/files/"+id+"/chunks/"+i,{headers:H()})).blob();if(w)await w.write(b);else parts.push(b)}
  if(w)await w.close();else{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(parts,{type:f.mime}));a.download=f.name;a.click()}}
async function share(id){const f=await api("/api/files/"+id);
  if(NATIVE&&NATIVE.shareText){NATIVE.shareText(f.download_url);return}
  if(navigator.share){try{await navigator.share({title:f.name,url:f.download_url});return}catch(e){}}
  try{await navigator.clipboard.writeText(f.download_url);toast(t("linkCopied"))}catch(e){prompt("",f.download_url)}}
const patch=(id,b)=>api("/api/files/"+id,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify(b)});
let SEL=null,FOLDERS=[],MV=[];
async function folderList(){try{const fd=await api("/api/folders");const all=new Set(["/"]);for(const x of fd){if(/^[/][.]/.test(x.folder))continue;const p=x.folder.split("/").filter(Boolean);let a="";for(const q of p){a+="/"+q;all.add(a)}}FOLDERS=[...all].sort()}catch(e){}return FOLDERS}
async function editSheet(id){const f=files.find(x=>x.id==id)||await api("/api/files/"+id);await folderList();
  openSheet('<h3>'+t("editInfo")+'</h3><label class="lbl">'+t("fName")+'</label><input class="field" id="eName" dir="auto" value="'+esc(f.name)+'"><label class="lbl">'+t("fFolder")+'</label><input class="field" id="eFolder" dir="ltr" list="eFl" value="'+esc(f.folder)+'"><button class="btn g" style="margin-top:6px" data-id="'+f.id+'" onclick="editPick(this.dataset.id)">'+t("fmBrowse")+'</button><datalist id="eFl">'+FOLDERS.map(x=>'<option value="'+esc(x)+'">').join("")+'</datalist><label class="lbl">'+t("fType")+'</label><input class="field" id="eMime" dir="ltr" value="'+esc(f.mime||"")+'"><label class="lbl">'+t("fNote")+'</label><textarea class="field" id="eNote" dir="auto">'+esc(f.note||"")+'</textarea><button class="btn w" style="margin-top:14px" data-id="'+f.id+'" onclick="saveEdit(this.dataset.id)">'+t("save")+'</button>')}
let ED=null;function editPick(id){ED={id,name:$("eName").value,folder:$("eFolder").value,mime:$("eMime").value,note:$("eNote").value};pickFolder(t("fmPick"),ED.name,ED.folder.trim()||"/",async d=>{await editSheet(ED.id);$("eName").value=ED.name;$("eFolder").value=d;$("eMime").value=ED.mime;$("eNote").value=ED.note})}
async function saveEdit(id){const b={name:$("eName").value.trim(),folder:$("eFolder").value.trim()||"/",mime:$("eMime").value.trim(),note:$("eNote").value};try{await patch(id,b);closeSheet();toast(t("saved"));load()}catch(e){toast(t("error")+": "+e.message)}}
let PK={at:"/",fn:null,no:null,title:"",sub:""};
const kids=p=>{const pre=p=="/"?"/":p+"/";const o=new Set();for(const x of FOLDERS){if(x!=p&&x.startsWith(pre))o.add(x.slice(pre.length).split("/")[0])}return [...o].sort()};
const jn=(a,b)=>(a=="/"?"":a)+"/"+b;const par=p=>{const i=p.lastIndexOf("/");return i<=0?"/":p.slice(0,i)};const bn=p=>p.slice(p.lastIndexOf("/")+1);
async function pickFolder(title,sub,start,fn,no){await folderList();PK={at:FOLDERS.includes(start)?start:"/",fn,no,title,sub};pkDraw()}
function pkDraw(){const p=PK.at,parts=p.split("/").filter(Boolean);let acc="";
  const crumbs='<div class="pkc"><button class="cb'+(p=="/"?" on":"")+'" data-p="/" onclick="pkGo(this.dataset.p)"><svg><use href="#i-home"/></svg></button>'+parts.map((q,i)=>{acc+="/"+q;return '<span class="pks">/</span><button class="cb'+(i==parts.length-1?" on":"")+'" data-p="'+esc(acc)+'" onclick="pkGo(this.dataset.p)">'+esc(q)+'</button>'}).join("")+'</div>';
  const ks=kids(p).filter(n=>!(PK.no&&[].concat(PK.no).includes(jn(p,n))));
  const list=(p!="/"?'<button class="act" data-p="'+esc(par(p))+'" onclick="pkGo(this.dataset.p)"><svg><use href="#i-up"/></svg>.. '+t("fmUp")+'</button>':'')+
    (ks.length?ks.map(n=>'<button class="act" data-p="'+esc(jn(p,n))+'" onclick="pkGo(this.dataset.p)"><svg><use href="#i-files"/></svg><span dir="auto">'+esc(n)+'</span></button>').join(""):'<div class="sub" style="padding:10px">'+t("fmEmpty")+'</div>');
  openSheet('<h3>'+esc(PK.title)+'</h3><div class="sub">'+esc(PK.sub)+'</div>'+crumbs+'<div class="pkl">'+list+'</div><div class="pkb"><button class="btn g" onclick="pkNew()"><svg style="width:18px;height:18px"><use href="#i-folder-plus"/></svg> '+t("fmHere")+'</button><button class="btn" onclick="pkOk()">'+t("fmMoveHere")+'</button></div><div class="sub" dir="ltr" style="margin:8px 4px 0;text-align:center">'+esc(p)+'</div>')}
function pkGo(p){PK.at=p;pkDraw()}
async function pkNew(){const n=await askText(t("folderName"));if(!n||!n.trim()){pkDraw();return}const p=jn(PK.at,n.split("/").join("-").trim());try{await mkdir(p);await folderList();PK.at=p;pkDraw()}catch(e){toast(t("error")+": "+e.message)}}
function pkOk(){const f=PK.fn;if(f)f(PK.at)}
async function moveSheet(ids){MV=ids;const one=files.find(x=>x.id==ids[0])||{};
  pickFolder(t("move"),ids.length>1?nf(ids.length)+" "+t("selected"):(one.name||""),ids.length==1&&one.folder?one.folder:cur,f=>doMove(f))}
async function doMove(folder){if(!folder)return;try{await api("/api/move",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ids:MV,folder})});closeSheet();toast(t("moved"));selEnd();load()}catch(e){toast(t("error")+": "+e.message)}}
let SELF=null;
function selStart(id){SEL=new Set(id?[id]:[]);SELF=new Set();selBar();load()}
function selStartF(p){SEL=new Set();SELF=new Set([p]);selBar();load()}
function selEnd(){SEL=null;SELF=null;const b=$("selbar");if(b)b.remove();$("fab").hidden=curTab!="Files"}
const selN=()=>(SEL?SEL.size:0)+(SELF?SELF.size:0);
function selToggle(id){SEL.has(id)?SEL.delete(id):SEL.add(id);const e=document.querySelector('[data-id="'+id+'"]');if(e)e.classList.toggle("sel",SEL.has(id));if(!selN()){selEnd();load();return}selBar()}
function fRow(p){if(!SEL){cd(p);return}SELF.has(p)?SELF.delete(p):SELF.add(p);const e=[...document.querySelectorAll(".it[data-p]")].find(x=>x.dataset.p==p);if(e)e.classList.toggle("sel",SELF.has(p));if(!selN()){selEnd();load();return}selBar()}
function selAll(){for(const f of files)SEL.add(f.id);for(const e of document.querySelectorAll(".it[data-p]"))SELF.add(e.dataset.p);selBar();load()}
function selBar(){$("fab").hidden=true;let b=$("selbar");if(!b){b=document.createElement("div");b.id="selbar";document.body.appendChild(b)}const o=b.classList.contains("open");b.innerHTML='<div class="selm"><button class="act" onclick="selAll()"><svg><use href="#i-files"/></svg>'+t("selAll")+'</button><button class="act" onclick="selMenu(0);bulkMove()"><svg><use href="#i-move"/></svg>'+t("move")+'</button><button class="act dn" onclick="selMenu(0);bulkDel()"><svg><use href="#i-trash"/></svg>'+t("del")+'</button></div><button class="ib x" onclick="selEnd();load()" title="'+t("cancel")+'">\u2715</button><b>'+nf(selN())+' '+t("selected")+'</b><button class="btn" onclick="selMenu()">'+t("actions")+' \u25BE</button>';b.classList.toggle("open",o)}
function selMenu(v){const b=$("selbar");if(b)b.classList.toggle("open",v===undefined?!b.classList.contains("open"):!!v)}
function bulkMove(){const n=selN();if(!n)return;pickFolder(t("move"),nf(n)+" "+t("selected"),cur,d=>bulkMoveTo(d),[...SELF])}
async function bulkMoveTo(d){try{if(SEL.size)await api("/api/move",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ids:[...SEL],folder:d})});
  for(const p of SELF){if(d==p||d.startsWith(p+"/")){toast(t("fmNoSelf"));continue}const z=jn(d,bn(p));if(z!=p)await api("/api/folders/rename",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({from:p,to:z})})}
  closeSheet();toast(t("moved"));selEnd();load()}catch(e){toast(t("error")+": "+e.message);load()}}
const confirm2=async msg=>(await askYes(msg,"1/2"))&&(await askYes(t("confirm2"),"2/2"));
async function bulkDel(){const ids=new Set(SEL),fs=[...SELF];for(const p of fs){const r=await api("/api/files?"+new URLSearchParams({folder:p,limit:"1000"}));for(const f of r)ids.add(f.id)}
  const msg=nf(ids.size)+" "+t("nFiles")+(fs.length?" + "+nf(fs.length)+" "+t("folders"):"")+" \u2014 "+t("confirmDel");
  if(!(await confirm2(msg)))return;let i=0;
  try{for(const id of ids){i++;toast(t("del")+" "+nf(i)+"/"+nf(ids.size));await api("/api/files/"+id,{method:"DELETE"})}
    for(const p of fs.sort((a,b)=>b.length-a.length))await api("/api/folders?path="+encodeURIComponent(p),{method:"DELETE"}).catch(()=>{});
    toast(t("deleted"));if(fs.some(p=>cur==p||cur.startsWith(p+"/")))cur="/"}catch(e){toast(t("error")+": "+e.message)}selEnd();load()}
function folderSheet(p){const D='data-p="'+esc(p)+'"';openSheet('<h3 dir="auto">'+esc(bn(p))+'</h3><div class="sub" dir="ltr">'+esc(p)+'</div>'+
  '<button class="act" '+D+' onclick="closeSheet();cd(this.dataset.p)"><svg><use href="#i-files"/></svg>'+t("open")+'</button>'+
  '<button class="act" '+D+' onclick="renFolder(this.dataset.p)"><svg><use href="#i-edit"/></svg>'+t("fmRen")+'</button>'+
  '<button class="act" '+D+' onclick="mvFolder(this.dataset.p)"><svg><use href="#i-move"/></svg>'+t("fmMoveF")+'</button>'+
  '<button class="act" '+D+' onclick="closeSheet();selStartF(this.dataset.p)"><svg><use href="#i-files"/></svg>'+t("select")+'</button>'+
  '<button class="act dn" '+D+' onclick="closeSheet();rmFolder(this.dataset.p)"><svg><use href="#i-trash"/></svg>'+t("fmDel")+'</button>')}
async function folderTo(p,z){if(z==p){toast(t("fmSame"));return}if(z.startsWith(p+"/")){toast(t("fmNoSelf"));return}
  try{await api("/api/folders/rename",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({from:p,to:z})});closeSheet();toast(t("moved"));if(cur==p||cur.startsWith(p+"/"))cur=z+cur.slice(p.length);load()}catch(e){toast(t("error")+": "+e.message)}}
async function renFolder(p){closeSheet();const n=await askText(t("newName"),bn(p));if(!n||!n.trim()||n.trim()==bn(p))return;folderTo(p,jn(par(p),n.split("/").join("-").trim()))}
function mvFolder(p){pickFolder(t("fmMoveF"),bn(p),par(p),d=>folderTo(p,jn(d,bn(p))),p)}
async function rmFolder(p){let r=[];try{r=await api("/api/files?"+new URLSearchParams({folder:p,limit:"1000"}))}catch(e){}
  if(!(await confirm2("\xAB"+bn(p)+"\xBB"+(r.length?" ("+nf(r.length)+" "+t("nFiles")+")":"")+" \u2014 "+t("confirmDel"))))return;
  try{let i=0;for(const f of r){i++;toast(t("del")+" "+nf(i)+"/"+nf(r.length));await api("/api/files/"+f.id,{method:"DELETE"})}await api("/api/folders?path="+encodeURIComponent(p),{method:"DELETE"});toast(t("deleted"));if(cur==p||cur.startsWith(p+"/"))cur=par(p);load()}catch(e){toast(t("error")+": "+e.message);load()}}

async function ren(id){const f=files.find(x=>x.id==id);const n=await askText(t("newName"),f.name);if(!n||n==f.name)return;await patch(id,{name:n});toast(t("renamed"));load()}
async function mv(id){const f=files.find(x=>x.id==id);const n=prompt(t("moveTo"),f.folder);if(!n||n==f.folder)return;await patch(id,{folder:n});toast(t("moved"));load()}
async function del(id){const f=files.find(x=>x.id==id);if(!(await confirm2("\xAB"+f.name+"\xBB \u2014 "+t("confirmDel"))))return;await api("/api/files/"+id,{method:"DELETE"});toast(t("deleted"));load()}
function onNativeDone(){if(curTab=="Files")load()}
function guide(){const u=location.origin+"/v1/MCP/"+encodeURIComponent(K());const li=a=>"<li>"+a.join("</li><li>")+"</li>";
$("tGuide").innerHTML='<div class="card"><b>'+t("g0")+'</b><p class="muted" style="margin:4px 0 0">'+t("g0d")+'</p></div>'+
'<h2>'+t("g1")+'</h2><ol>'+li(t("g1l"))+'</ol><h2>'+t("g2")+'</h2><ol>'+li(t("g2l"))+'</ol>'+
'<h2>'+t("g3")+'</h2><p>'+t("g3p")+'</p><div class="cp"><pre id="mu">'+esc(u)+'</pre><button class="btn g" onclick="copyEl(\\'mu\\')">'+t("copy")+'</button></div>'+
'<p>'+t("g3c")+'</p><p>'+t("g3d")+'</p><div class="cp"><pre id="cf">{"mcpServers":{"teledrive":{"command":"npx","args":["mcp-remote","'+esc(u)+'"]}}}</pre><button class="btn g" onclick="copyEl(\\'cf\\')">'+t("copy")+'</button></div>'+
'<p class="muted">'+t("g3e")+'</p><h2>'+t("g4")+'</h2><p>'+t("g4p")+'</p><pre>curl -T myfile.zip "UPLOAD_LINK"</pre>'+
'<h2>'+t("g5")+'</h2><p>'+t("g5p")+'</p><h2>'+t("g6")+'</h2><ul>'+li(t("g6l"))+'</ul>'+
'<h2 id="agentGuide">'+t("ga")+'</h2><p>'+t("gap")+'</p><div class="cp"><pre id="ag" dir="ltr" style="max-height:60vh;overflow:auto;white-space:pre-wrap;text-align:left">...</pre><button class="btn g" onclick="copyEl(&quot;agk&quot;)">'+t("copy")+'</button></div><pre id="agk" hidden></pre><p><a href="/agent-guide" target="_blank" dir="ltr">'+t("gaOpen")+'</a></p>';
fetch("/agent-guide").then(r=>r.text()).then(g=>{$("ag").textContent=g;$("agk").textContent=g.split("<KEY>").join(K())}).catch(()=>{})}
function copyEl(id){const x=$(id).textContent;if(NATIVE&&NATIVE.copy){NATIVE.copy(x);toast(t("copied"));return}navigator.clipboard.writeText(x).then(()=>toast(t("copied")),()=>prompt("",x))}
document.addEventListener("dragover",e=>e.preventDefault());document.addEventListener("drop",e=>{e.preventDefault();if(!$("app").hidden&&e.dataTransfer.files.length)up(e.dataTransfer.files)});
boot();
<\/script></body></html>
`;
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map