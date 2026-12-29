#!/usr/bin/env python3
"""Re-embed ui.html and tools/joiner.html into worker.js (single-file Worker, no bundler)."""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
w = (root / "worker.js").read_text(encoding="utf-8")
head = w.split("const JOINER_HTML = ")[0] if "const JOINER_HTML = " in w else w.split("const UI_HTML = ")[0]
head += "const JOINER_HTML = " + json.dumps((root / "tools/joiner.html").read_text(encoding="utf-8"), ensure_ascii=False) + ";\n\n"
head += "const UI_HTML = " + json.dumps((root / "ui.html").read_text(encoding="utf-8"), ensure_ascii=False) + ";\n"
(root / "worker.js").write_text(head, encoding="utf-8")
print("worker.js updated")
