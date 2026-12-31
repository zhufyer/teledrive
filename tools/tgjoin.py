#!/usr/bin/env python3
"""Offline joiner for Telegram Drive parts.

Rebuilds original files from parts downloaded from the Telegram channel.
Part names:  <original name>.<16-hex id>.p0000   (current)
             <16-hex id>.part0000                 (older uploads; name it with -o)

Usage:
  python3 tgjoin.py PARTS_DIR_OR_FILES... [-o OUTPUT_DIR] [-n NAME]
Examples:
  python3 tgjoin.py ~/Downloads/Telegram\\ Desktop
  python3 tgjoin.py *.p0* -o ~/restored
"""
import argparse
import os
import re
import sys

RX_NEW = re.compile(r"^(.*)\.([0-9a-f]{16})\.p(\d{4})$", re.I)
RX_OLD = re.compile(r"^([0-9a-f]{16})\.part(\d{4})$", re.I)
CHUNK = 19 * 1024 * 1024


def collect(paths):
    groups = {}
    for p in paths:
        files = [os.path.join(p, f) for f in os.listdir(p)] if os.path.isdir(p) else [p]
        for f in files:
            base = os.path.basename(f)
            m = RX_NEW.match(base)
            if m:
                name, fid, idx = m.group(1), m.group(2).lower(), int(m.group(3))
            else:
                m = RX_OLD.match(base)
                if not m:
                    continue
                name, fid, idx = None, m.group(1).lower(), int(m.group(2))
            g = groups.setdefault(fid, {"name": None, "parts": {}})
            if name:
                g["name"] = name
            g["parts"][idx] = f
    return groups


def main():
    ap = argparse.ArgumentParser(description="Join Telegram Drive parts back into the original files (offline).")
    ap.add_argument("inputs", nargs="+", help="folders or part files")
    ap.add_argument("-o", "--output", default=".", help="output folder (created if missing)")
    ap.add_argument("-n", "--name", help="file name to use (when joining one file, e.g. older parts without a name)")
    ap.add_argument("--force", action="store_true", help="join even if parts are missing")
    a = ap.parse_args()

    groups = collect(a.inputs)
    if not groups:
        sys.exit("No Telegram Drive parts found.")
    os.makedirs(a.output, exist_ok=True)
    ok = True
    for fid, g in groups.items():
        idx = sorted(g["parts"])
        missing = [i for i in range(idx[-1] + 1) if i not in g["parts"]]
        name = (a.name if a.name and len(groups) == 1 else None) or g["name"] or f"file-{fid}"
        if missing and not a.force:
            print(f"✗ {name}: missing parts {', '.join('p%04d' % i for i in missing)}")
            ok = False
            continue
        if os.path.getsize(g["parts"][idx[-1]]) == CHUNK:
            print(f"! {name}: last part is exactly 19 MB, make sure no part is left behind")
        dest = os.path.join(a.output, name)
        total = 0
        with open(dest, "wb") as out:
            for i in idx:
                with open(g["parts"][i], "rb") as src:
                    while True:
                        b = src.read(1 << 20)
                        if not b:
                            break
                        out.write(b)
                        total += len(b)
        print(f"✓ {dest}  ({len(idx)} parts, {total:,} bytes)")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
