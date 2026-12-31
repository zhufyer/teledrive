#!/usr/bin/env python3
"""TeleDrive staging helper (runs next to telegram-bot-api --local).

Lets the Worker upload a file as ONE Telegram document (up to 2000 MB) even
though Cloudflare caps each request at ~100 MB: parts are staged on disk,
joined, then sent with document=file:///path. Long jobs answer with a
heartbeat stream (a space every few seconds, JSON on the last line) so the
Cloudflare 100 s origin timeout never fires.
"""
import json, os, re, shutil, threading, time, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DATA = "/opt/tgapi/data"
STAGE = "/opt/tgapi/stage"
BOTAPI = "http://127.0.0.1:8082"
TG_MAX = 2000 * 1024 * 1024          # local Bot API limit per document
URL_MAX = 8 * 1024 * 1024 * 1024     # hard cap for upload_from_url
FID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
os.makedirs(STAGE, exist_ok=True)


def valid_token(t):
    return bool(t) and ":" in t and "/" not in t and os.path.isdir(os.path.join(DATA, t))


def safe_name(n):
    n = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", str(n or "file")).strip(" .") or "file"
    return n[:150]


def tg(token, method, fields, timeout=3600):
    body = urllib.parse.urlencode(fields).encode()
    req = urllib.request.Request(f"{BOTAPI}/bot{token}/{method}", data=body,
                                 headers={"content-type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            d = json.loads(r.read())
    except urllib.error.HTTPError as e:
        d = json.loads(e.read() or b"{}")
    if not d.get("ok"):
        raise RuntimeError(f"Telegram {method}: {d.get('description')}")
    return d["result"]


def send_pieces(token, chat, fid, src, name, caption_base):
    """Send src (one file on disk) as 1..n documents of <= TG_MAX. Returns pieces."""
    size = os.path.getsize(src)
    out = os.path.join(STAGE, fid, "out")
    os.makedirs(out, exist_ok=True)
    n = max(1, -(-size // TG_MAX))
    pieces = []
    for i in range(n):
        fname = safe_name(name) if n == 1 else f"{safe_name(name)}.p{i:04d}"
        path = os.path.join(out, fname)
        if n == 1:
            os.replace(src, path)
        else:
            with open(src, "rb") as fi, open(path, "wb") as fo:
                fi.seek(i * TG_MAX)
                left = min(TG_MAX, size - i * TG_MAX)
                while left:
                    b = fi.read(min(8 << 20, left))
                    if not b:
                        break
                    fo.write(b)
                    left -= len(b)
        cap = f"{caption_base} | part {i}" if n > 1 else caption_base
        m = tg(token, "sendDocument", {"chat_id": chat, "document": "file://" + path,
                                       "caption": cap[:1000], "disable_notification": "true",
                                       "disable_content_type_detection": "true"})
        doc = m.get("document") or m.get("video") or m.get("audio") or m.get("animation") or {}
        pieces.append({"idx": i, "tg_file_id": doc["file_id"], "msg_id": m["message_id"],
                       "size": os.path.getsize(path)})
        os.remove(path)
    return pieces


def remote_name(final_url, disp):
    disp = disp or ""
    m = re.search(r"filename\*\s*=\s*(?:UTF-8'')?([^;]+)", disp, re.I)
    if m:
        return urllib.parse.unquote(m[1].strip().strip('"'))[:255]
    m = re.search(r'filename\s*=\s*"?([^";]+)"?', disp, re.I)
    if m:
        return m[1][:255]
    seg = [x for x in urllib.parse.urlparse(final_url).path.split("/") if x]
    return (urllib.parse.unquote(seg[-1]) if seg else "download")[:255]


def join_parts(fid, expect_size=0):
    d = os.path.join(STAGE, fid)
    parts = sorted(int(x[:-5]) for x in os.listdir(d) if x.endswith(".part") and x[:-5].isdigit())
    if not parts:
        raise RuntimeError("no parts staged")
    if parts != list(range(len(parts))):
        raise RuntimeError(f"missing parts: have {len(parts)}, highest index {parts[-1]}")
    total = sum(os.path.getsize(os.path.join(d, f"{i}.part")) for i in parts)
    if expect_size and total != expect_size:
        raise RuntimeError(f"size mismatch: staged {total}, expected {expect_size}")
    whole = os.path.join(d, "whole.bin")
    first = os.path.join(d, "0.part")
    if len(parts) == 1:
        os.replace(first, whole)
    else:
        os.replace(first, whole)
        with open(whole, "ab") as fo:
            for i in parts[1:]:
                p = os.path.join(d, f"{i}.part")
                with open(p, "rb") as fi:
                    shutil.copyfileobj(fi, fo, 8 << 20)
                os.remove(p)
    return whole, total


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *a):
        pass

    def reply(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def heartbeat(self, fn):
        """Answer at once and keep the line warm; the JSON result is the last line."""
        self.send_response(200)
        self.send_header("content-type", "text/plain; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.end_headers()
        done = threading.Event()
        lock = threading.Lock()

        def beat():
            while not done.wait(5):
                try:
                    with lock:
                        self.wfile.write(b" \n")
                        self.wfile.flush()
                except Exception:
                    return
        threading.Thread(target=beat, daemon=True).start()
        try:
            res = {"ok": True, "result": fn()}
        except Exception as e:
            res = {"ok": False, "error": str(e)}
        done.set()
        with lock:
            try:
                self.wfile.write(("\n" + json.dumps(res) + "\n").encode())
            except Exception:
                pass

    def auth(self):
        t = self.headers.get("x-bot-token", "")
        if not valid_token(t):
            self.reply(401, {"ok": False, "error": "unauthorized"})
            return None
        return t

    def body_json(self):
        n = int(self.headers.get("content-length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_PUT(self):
        tok = self.auth()
        if not tok:
            return
        m = re.match(r"^/stage/part/([^/]+)/(\d+)$", self.path)
        if not m or not FID.match(m[1]):
            return self.reply(404, {"ok": False, "error": "not found"})
        fid, idx = m[1], int(m[2])
        d = os.path.join(STAGE, fid)
        os.makedirs(d, exist_ok=True)
        n = int(self.headers.get("content-length") or -1)
        tmp = os.path.join(d, f"{idx}.tmp{threading.get_ident()}")
        got = 0
        with open(tmp, "wb") as fo:
            if n >= 0:
                while got < n:
                    b = self.rfile.read(min(1 << 20, n - got))
                    if not b:
                        break
                    fo.write(b)
                    got += len(b)
            else:  # chunked
                while True:
                    line = self.rfile.readline().strip()
                    k = int(line.split(b";")[0] or b"0", 16)
                    if k == 0:
                        self.rfile.readline()
                        break
                    while k:
                        b = self.rfile.read(min(1 << 20, k))
                        fo.write(b)
                        got += len(b)
                        k -= len(b)
                    self.rfile.readline()
        if n >= 0 and got != n:
            os.remove(tmp)
            return self.reply(400, {"ok": False, "error": f"short body {got}/{n}"})
        os.replace(tmp, os.path.join(d, f"{idx}.part"))
        self.reply(200, {"ok": True, "idx": idx, "size": got})

    def do_DELETE(self):
        tok = self.auth()
        if not tok:
            return
        m = re.match(r"^/stage/([^/]+)$", self.path)
        if m and FID.match(m[1]):
            shutil.rmtree(os.path.join(STAGE, m[1]), ignore_errors=True)
        self.reply(200, {"ok": True})

    def do_GET(self):
        if self.path == "/stage/health":
            return self.reply(200, {"ok": True, "tg_max": TG_MAX})
        self.reply(404, {"ok": False})

    def do_POST(self):
        tok = self.auth()
        if not tok:
            return
        p = self.path
        a = self.body_json()
        if p.startswith("/stage/commit/"):
            fid = p.rsplit("/", 1)[1]
            if not FID.match(fid):
                return self.reply(404, {"ok": False})

            def job():
                whole, total = join_parts(fid, int(a.get("size") or 0))
                try:
                    pieces = send_pieces(tok, a["chat"], fid, whole, a["name"], f"{a['name']} | {fid}")
                finally:
                    shutil.rmtree(os.path.join(STAGE, fid), ignore_errors=True)
                return {"size": total, "pieces": pieces}
            return self.heartbeat(job)
        if p == "/stage/fetch":
            fid = a.get("fid", "")
            if not FID.match(fid):
                return self.reply(400, {"ok": False, "error": "bad fid"})

            def job():
                d = os.path.join(STAGE, fid)
                os.makedirs(d, exist_ok=True)
                dst = os.path.join(d, "whole.bin")
                req = urllib.request.Request(a["url"], headers={"user-agent": "Mozilla/5.0 TeleDrive"})
                try:
                    with urllib.request.urlopen(req, timeout=120) as r, open(dst, "wb") as fo:
                        info = {"status": r.status, "final_url": r.geturl(),
                                "content_type": r.headers.get("content-type"),
                                "disposition": r.headers.get("content-disposition"),
                                "declared": int(r.headers.get("content-length") or 0)}
                        cap = int(a.get("max") or URL_MAX)
                        if info["declared"] > cap:
                            raise RuntimeError(f"file exceeds {cap // 1048576} MB limit")
                        got = 0
                        while True:
                            b = r.read(8 << 20)
                            if not b:
                                break
                            got += len(b)
                            if got > cap:
                                raise RuntimeError(f"file exceeds {cap // 1048576} MB limit")
                            fo.write(b)
                    name = a.get("name") or remote_name(info["final_url"], info["disposition"])
                    info["name"] = name
                    pieces = send_pieces(tok, a["chat"], fid, dst, name, f"{name} | {fid}")
                    return {**info, "size": got, "pieces": pieces}
                finally:
                    shutil.rmtree(d, ignore_errors=True)
            return self.heartbeat(job)
        if p == "/stage/merge":
            fid = a.get("fid", "")
            if not FID.match(fid):
                return self.reply(400, {"ok": False, "error": "bad fid"})

            def job():
                d = os.path.join(STAGE, fid)
                shutil.rmtree(d, ignore_errors=True)
                os.makedirs(d)
                whole = os.path.join(d, "whole.bin")
                try:
                    with open(whole, "wb") as fo:
                        for tfid in a["parts"]:
                            f = tg(tok, "getFile", {"file_id": tfid})
                            with open(f["file_path"], "rb") as fi:
                                shutil.copyfileobj(fi, fo, 8 << 20)
                            try:
                                os.remove(f["file_path"])
                            except OSError:
                                pass
                    total = os.path.getsize(whole)
                    if a.get("size") and total != int(a["size"]):
                        raise RuntimeError(f"size mismatch: joined {total}, expected {a['size']}")
                    pieces = send_pieces(tok, a["chat"], fid, whole, a["name"], f"{a['name']} | {fid}")
                    return {"size": total, "pieces": pieces}
                finally:
                    shutil.rmtree(d, ignore_errors=True)
            return self.heartbeat(job)
        if p == "/stage/resolve":
            return self.heartbeat(lambda: tg(tok, "getFile", {"file_id": a["file_id"]}))
        self.reply(404, {"ok": False, "error": "not found"})


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 8083), H).serve_forever()
