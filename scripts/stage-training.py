#!/usr/bin/env python3
"""Prepare transfer media for a Mac that will never go online.

From the Tern source on a connected computer, use Python 3.9 or later:
    python3 scripts/stage-training.py qwen17 /path/to/transfer
Use qwen4 or both as needed. Copy the resulting folder intact to the target Mac.
Open Prepare Training.command there and select the staged model. The helper
checks all local files again and never falls back to the network in this mode.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile
from urllib.parse import unquote, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler


HERE = Path(__file__).resolve().parent
INSTALLER = HERE / "Prepare Training.command"


class HTTPSOnly(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urlsplit(newurl).scheme != "https":
            raise ValueError("Refusing an insecure redirect.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def inputs(which):
    source = INSTALLER.read_text(encoding="utf-8")
    lock = json.loads(source.split("PACK = ", 1)[1].split("\nWHEELS = ", 1)[0])
    if lock != json.loads((HERE.parent / "lib/pack.json").read_text(encoding="utf-8")):
        raise ValueError("Installer and app pins differ. Use a matching release.")
    archive = re.search(r"'(https://github.com/astral-sh/[^']+\.tar\.gz)'", source)[1]
    expected = re.search(r"^expected=([a-f0-9]{64})$", source, re.M)[1]
    yield unquote(archive.rsplit("/", 1)[-1]), archive, 30_000_000, expected
    wheels = json.loads(source.split("WHEELS = ", 1)[1].split("\n\nSTAGE =", 1)[0])
    for wheel in wheels:
        yield wheel["url"].rsplit("/", 1)[1], wheel["url"], wheel["size"], wheel["digest"]
    for key in lock["models"] if which == "both" else (which,):
        model = lock["models"][key]
        for name, spec in model["files"].items():
            yield key + "/" + name, model["url"] + name, spec["size"], spec["digest"]


def verify(stream, target, limit, digest):
    total = 0
    check = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        total += len(chunk)
        if total > limit:
            raise ValueError("Unexpected file size.")
        check.update(chunk)
        if target is not None:
            target.write(chunk)
    if check.hexdigest() != digest:
        raise ValueError("Unexpected checksum. Remove the affected file and try again.")


def stage(which, output):
    output = output.absolute()
    assets = output / "Training Assets"
    installer = output / INSTALLER.name
    if output.is_symlink() or assets.is_symlink() or installer.is_symlink():
        raise ValueError("Choose a local folder without symbolic links.")
    if installer.exists() and installer.read_bytes() != INSTALLER.read_bytes():
        raise ValueError("Use an empty folder for this Tern release.")
    rows = list(inputs(which))
    assets.mkdir(mode=0o700, parents=True, exist_ok=True)
    opener = build_opener(HTTPSOnly())
    for i, (name, url, size, digest) in enumerate(rows, 1):
        print(f"[{i}/{len(rows)}] {name}", flush=True)
        dst = assets / name
        if (urlsplit(url).scheme != "https" or not dst.is_relative_to(assets)
                or ".." in dst.parts or dst.parent.is_symlink() or dst.is_symlink()):
            raise ValueError("Unexpected asset location.")
        dst.parent.mkdir(mode=0o700, exist_ok=True)
        if dst.is_file():
            with dst.open("rb") as f:
                verify(f, None, size, digest)
            continue
        if shutil.disk_usage(dst.parent).free < size:
            raise ValueError("Insufficient space on the transfer drive.")
        with tempfile.TemporaryDirectory(dir=dst.parent) as tmp:
            part = Path(tmp) / "download"
            with opener.open(url, timeout=180) as response, part.open("xb") as f:
                verify(response, f, size, digest)
            part.replace(dst)
    if not installer.exists():
        shutil.copyfile(INSTALLER, installer)
    installer.chmod(0o700)
    print("Transfer the complete folder to the Mac and open Prepare Training.command.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=("qwen17", "qwen4", "both"))
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    try:
        stage(args.model, args.folder)
    except (OSError, ValueError) as error:
        sys.exit(f"Preparation stopped — {error}")
