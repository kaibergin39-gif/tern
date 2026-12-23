#!/usr/bin/env python3
"""Build a self-contained Apple silicon Tern.app from the npm ci install.

Requires Python 3.9+, unzip, curl, and either macOS codesign or x86-64 Linux.
Run scripts/engine.py before packaging. The offline edition additionally takes
--model PATH to the pinned Qwen GGUF. No code-signing account is used.
"""
import argparse
import hashlib
import json
import mmap
import os
from pathlib import Path
import platform
import plistlib
import shutil
import stat
import struct
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BUNDLE_ID = "studio.tern.writer"
MODEL = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"
SMALL = "Qwen3-1.7B-Q4_K_M.gguf"
SMALL_SHA = "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897"
MODEL_SHA = "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597"
ELECTRON = (
    "https://github.com/electron/electron/releases/download/v45.8.2/"
    "electron-v45.8.2-darwin-arm64.zip",
    "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e",
)
RCODESIGN = (
    "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/"
    "apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz",
    "dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002",
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.digest()


def fetch(cache, url, expected):
    target = cache / url.rsplit("/", 1)[1]
    if not target.is_file():
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            part = Path(tmp) / target.name
            subprocess.run(["curl", "-fsSL", "--proto", "=https", "--retry", "3",
                            "--max-time", "300", "-o", str(part), url], check=True)
            require(sha(part).hex() == expected, f"Bad download checksum for {url}")
            part.replace(target)
    require(sha(target).hex() == expected, f"Bad cached checksum for {target}")
    return target


def configure_executable(app, label, identifier, version, main=False):
    contents = app / "Contents"
    info = contents / "Info.plist"
    meta = plistlib.loads(info.read_bytes())
    original = meta.get("CFBundleExecutable", meta["CFBundleName"])
    (contents / "MacOS" / original).rename(contents / "MacOS" / label)
    meta.update(CFBundleIdentifier=identifier, CFBundleExecutable=label,
                CFBundleName=label, CFBundleDisplayName=label,
                CFBundleVersion=version, CFBundleShortVersionString=version,
                LSMinimumSystemVersion="13.3")
    if main:
        # Electron's sample application's ASAR integrity record, broad network
        # exception, and camera/microphone permissions do not apply to Tern.
        for key in list(meta):
            if key in ("ElectronAsarIntegrity", "NSAppTransportSecurity") or key.endswith("UsageDescription"):
                del meta[key]
        meta.update(CFBundleIconFile="Tern.icns",
                    LSApplicationCategoryType="public.app-category.productivity")
    info.write_bytes(plistlib.dumps(meta))
    return app.rename(app.with_name(label + ".app"))


def configure_fuses(framework):
    # Electron's documented v1 fuse wire. Limit this operation to the pinned
    # framework's exact original bytes. Refuse unknown versions and layouts.
    sentinel = b"dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"
    wire = sentinel + b"\x01\x09101100011"
    with framework.open("r+b") as f, mmap.mmap(f.fileno(), 0) as data:
        pos = data.find(wire)
        require(pos >= 0 and data.find(sentinel, pos + 1) == -1, "Unknown Electron fuses")
        # Disable RunAsNode, NODE_OPTIONS and Node CLI inspect arguments.
        for index in (0, 2, 3):
            data[pos + len(sentinel) + 2 + index] = ord("0")


def assemble(work, cache, model, small=None):
    # /usr/bin/unzip restores the relative symlinks in Electron's frameworks.
    subprocess.run(["unzip", "-q", str(fetch(cache, *ELECTRON)), "-d", str(work)], check=True)
    package = json.loads((ROOT / "package.json").read_text())
    version = package["version"]
    app = configure_executable(work / "Electron.app", "Tern", BUNDLE_ID, version, True)
    frameworks = app / "Contents/Frameworks"
    for role in ("", "GPU", "Renderer", "Plugin"):
        suffix = " (" + role + ")" if role else ""
        identifier = BUNDLE_ID + ".helper" + ("." + role.lower() if role else "")
        configure_executable(frameworks / ("Electron Helper" + suffix + ".app"),
                             "Tern Helper" + suffix, identifier, version)
    configure_fuses(frameworks / "Electron Framework.framework/Versions/A/Electron Framework")

    resources = app / "Contents/Resources"
    for name in ("default_app.asar", "electron.icns"):
        (resources / name).unlink()
    shutil.copyfile(ROOT / "scripts/Tern.icns", resources / "Tern.icns")
    shutil.copyfile(work / "LICENSE", resources / "LICENSE.Electron")
    shutil.copyfile(work / "LICENSES.chromium.html", resources / "LICENSES.chromium.html")
    installed = resources / "app"
    installed.mkdir()
    for name in ("main.cjs", "preload.cjs", "package.json"):
        shutil.copyfile(ROOT / name, installed / name)
    for name in ("lib", "ui", "notices"):
        shutil.copytree(ROOT / name, installed / name)
    (installed / 'training').mkdir()
    shutil.copyfile(ROOT / "training/worker.py", installed / "training/worker.py")
    # Copy only production JS packages, even if Electron or optional native
    # canvas libraries have also been installed on the developer's host.
    lock = json.loads((ROOT / "package-lock.json").read_text())
    for name, metadata in lock["packages"].items():
        if not name or metadata.get("dev") or metadata.get("optional"):
            continue
        require(name.startswith("node_modules/") and ".." not in Path(name).parts, name)
        require(json.loads((ROOT / name / "package.json").read_text())["version"] == metadata["version"],
                f"Run npm ci first to install the pinned {name}")
        ignore = ["node_modules"]
        if name == "node_modules/harper.js":
            # Use only the bundled, inlined proofreading binary. Other builds
            # include duplicate WASM assets that the offline worker never uses.
            ignore += ["*.wasm", "slimBinary*.js", "binary.js", "*.d.ts", "tsdoc-metadata.json"]
        shutil.copytree(ROOT / name, installed / name, ignore=shutil.ignore_patterns(*ignore))
    shutil.copytree(ROOT / "engine/darwin-arm64", resources / "engine")
    if model:
        # Use a private copy. Signing must never modify the original GGUF.
        shutil.copyfile(model, resources / MODEL)
        require(sha(resources / MODEL).hex() == MODEL_SHA, "Expected the pinned Qwen model")
    if small:
        shutil.copyfile(small, resources / SMALL)
        require(sha(resources / SMALL).hex() == SMALL_SHA, "Expected the pinned Qwen 1.7B model")
    for p in (app, *app.rglob("*")):
        if p.is_symlink():
            require(p.resolve(strict=True).is_relative_to(app), "Broken or external framework link")
        else:
            p.chmod(0o755 if p.is_dir() or p.stat().st_mode & 0o111 else 0o644)
    return app


def executables(app):
    for p in app.rglob("*"):
        if p.is_file() and not p.is_symlink():
            with p.open("rb") as f:
                if f.read(4) == b"\xcf\xfa\xed\xfe":
                    yield p


def sign(app, cache):
    # Ad hoc signatures without the hardened runtime let the V8 JIT run.
    if platform.system() == "Darwin":
        sign_cmd = ["/usr/bin/codesign", "--force", "--timestamp=none", "--sign", "-"]
        for path in executables(app):
            subprocess.run([*sign_cmd, path], check=True)
        for bundle in (*app.rglob("*.framework"), *app.rglob("*.app"), app):
            subprocess.run([*sign_cmd, bundle], check=True)
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", app], check=True)
    else:
        require(platform.machine() == "x86_64" and platform.system() == "Linux",
                "Build on macOS or Linux x86_64")
        signer = app.parent / "rcodesign"
        with tarfile.open(fetch(cache, *RCODESIGN)) as archive:
            tool = archive.extractfile("apple-codesign-0.29.0-x86_64-unknown-linux-musl/rcodesign")
            signer.write_bytes(tool.read())
        signer.chmod(0o755)
        subprocess.run([signer, "--config-file", "/dev/null", "sign", "--timestamp-url", "none", app],
                       check=True)


def verify_binary(path):
    """Check thin arm64, deployment target and ad hoc code page hashes.

    rcodesign verify expects a CMS certificate, which an ad hoc build lacks.
    Check CodeDirectory directly including the bundle's special digest slots.
    """
    with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
        require(path.stat().st_mode & stat.S_IXUSR, f"Not executable: {path}")
        require(struct.unpack_from("<I", data, 4)[0] == 0x0100000C, f"Not arm64: {path}")
        pos, signature, minimum = 32, None, None
        for _ in range(struct.unpack_from("<I", data, 16)[0]):
            cmd, size = struct.unpack_from("<II", data, pos)
            if cmd == 0x1D:
                signature = struct.unpack_from("<I", data, pos + 8)[0]
            if cmd == 0x32:
                minimum = struct.unpack_from("<I", data, pos + 12)[0]
            pos += size
        require(minimum and minimum <= 0x0D0300, f"Expected macOS 13.3 or earlier: {path}")
        require(signature, f"Missing signature on {path}")
        magic, _, n = struct.unpack_from(">3I", data, signature)
        require(magic == 0xFADE0CC0, f"Missing code signing superblob: {path}")
        entries = {}
        for i in range(n):
            slot, offset = struct.unpack_from(">II", data, signature + 12 + i * 8)
            start = signature + offset
            entries[slot] = data[start:start + struct.unpack_from(">I", data, start + 4)[0]]
        cd = entries[0]
        magic, _, _, flags, table, _, special, pages, limit, width, algorithm, _, shift = \
            struct.unpack_from(">9I4B", cd)
        require(magic == 0xFADE0C02 and flags & 2 and not flags & 0x10000 and
                width == 32 and algorithm == 2 and limit == signature, f"Unexpected CodeDirectory: {path}")
        stride = 1 << shift
        require(pages == (limit + stride - 1) // stride, f"Incomplete code signature: {path}")
        for page in range(pages):
            start = page * stride
            digest = hashlib.sha256(data[start:min(start + stride, limit)]).digest()
            require(digest == cd[table + page * width:table + (page + 1) * width],
                    f"Signed page mismatch: {path} page {page}")
        if path.parent.name == "MacOS":
            base = path.parent.parent
            require(special >= 3, f"Missing bundle seals: {path}")
            for slot, resource in ((1, "Info.plist"), (3, "_CodeSignature/CodeResources")):
                require(sha(base / resource) == cd[table - slot * width:table - (slot - 1) * width],
                        f"Invalid {resource} seal for {path}")
        return hashlib.sha256(cd).digest()[:20]


def verify(app):
    signed = {file: verify_binary(file) for file in executables(app)}
    root = app / "Contents"
    for p in (root / "MacOS/Tern", root / "Resources/engine/llama-server",
              root / "Resources/engine/libggml-metal.1.dylib"):
        require(p in signed, f"Missing signed executable {p}")
    for plist in app.rglob("_CodeSignature/CodeResources"):
        base = plist.parent.parent
        entries = plistlib.loads(plist.read_bytes())["files2"]
        for name, seals in entries.items():
            path = base / name
            if "hash2" in seals:
                require(sha(path) == seals["hash2"], f"Resource hash mismatch for {path}")
            if "cdhash" in seals:
                if path.suffix == ".app":
                    path = path / "Contents/MacOS" / path.stem
                if path.suffix == ".framework":
                    path = (path / path.stem).resolve()
                require(signed.get(path) == seals["cdhash"], f"Nested signature mismatch for {path}")
        if base == root:
            required = ["Resources/app/training/worker.py", "Resources/app/lib/pack.json", "Resources/app/ui/training.js", "Resources/app/main.cjs", "Resources/app/preload.cjs", "Resources/engine/llama-server"]
            required += ["Resources/app/ui/" + f for f in (
                "project-state.js", "projects.js", "projects.css", "workspaces.js", "workspaces.css",
                "draft-tools.js", "draft-tools.css", "app-updates.js", "style.css", "app.js",
                "art.svg", "coast.svg",
                "format-state.js", "formatting.js", "formatting.css", "prosemirror.js",
                "word-view.js", "word-view.css", "word-state.js",
            )]
            required += ["Resources/app/lib/" + f for f in (
                "import.cjs", "import-common.cjs", "import-markdown.cjs", "import-word.cjs",
                "appearance.cjs", "updates.cjs",
                "word-sources.cjs", "word-structure.cjs", "word-roundtrip.cjs",
                "document-formats.cjs", "draft-files.cjs", "print.html", "proofread.cjs", "proofreader.mjs",
            )]
            required.append("Resources/app/node_modules/markdown-it/package.json")
            required.append("Resources/app/node_modules/harper.js/dist/binaryInlined.js")
            required += [f"Frameworks/{p.name}" for p in (base / "Frameworks").iterdir()
                         if p.suffix in (".app", ".framework")]
            if (root / "Resources" / SMALL).exists():
                required.append("Resources/" + SMALL)
            if (root / "Resources" / MODEL).exists():
                required.append("Resources/" + MODEL)
            for name in required:
                require(name in entries, f"Unsigned app resource {name}")
    print(f"Verified {len(signed)} Apple silicon Mach-O ad hoc signatures and signed resources.", flush=True)


def write_zip(app, target, weights=None):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        archive = Path(temp) / target.name
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=5) as z:
            helper = ROOT / "scripts/Prepare Training.command"
            require(helper.stat().st_mode & 0o100, "Missing setup executable bit")
            z.write(helper, helper.name)
            z.write(ROOT / "START-HERE.txt", "START-HERE.txt")
            for path in sorted((app, *app.rglob("*"))):
                name = str(path.relative_to(app.parent))
                if weights and path in weights:
                    # This copy belongs to the temporary signed bundle. After
                    # verification, release it before streaming the same pinned
                    # bytes into the archive. Keep the bundle's file metadata.
                    original, expected = weights[path]
                    require(path.is_file() and not path.is_symlink() and
                            not path.samefile(original), "Expected a temporary model copy")
                    info = zipfile.ZipInfo.from_file(path, name)
                    info.compress_type = zipfile.ZIP_STORED
                    path.unlink()
                    digest = hashlib.sha256()
                    with original.open('rb') as raw, z.open(info, 'w', force_zip64=True) as entry:
                        for chunk in iter(lambda: raw.read(1024 * 1024), b''):
                            digest.update(chunk)
                            entry.write(chunk)
                    require(digest.hexdigest() == expected, "The model changed during packaging")
                elif path.is_symlink():
                    info = zipfile.ZipInfo(name)
                    info.create_system = 3
                    info.external_attr = (stat.S_IFLNK | 0o777) << 16
                    z.writestr(info, os.readlink(path))
                else:
                    z.write(path, name, compress_type=zipfile.ZIP_STORED if path.name in (MODEL, SMALL) else None)
        with zipfile.ZipFile(archive) as z:
            require(z.testzip() is None, "Damaged app zip")
            require(z.getinfo("Prepare Training.command").external_attr >> 16 & 0o100, "Lost installer permissions")
            executable = z.getinfo("Tern.app/Contents/MacOS/Tern")
            require(executable.external_attr >> 16 & 0o111, "Lost executable permissions")
            link = z.getinfo("Tern.app/Contents/Frameworks/Electron Framework.framework/Versions/Current")
            require(stat.S_ISLNK(link.external_attr >> 16) and z.read(link) == b"A", "Lost symlink")
        archive.replace(target)
    print(f"{target.name}  {target.stat().st_size:,} bytes  SHA-256 {sha(target).hex()}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT.parent / "scratch/build")
    parser.add_argument("--model", type=Path, help="Include the pinned Qwen3 4B GGUF for offline setup")
    parser.add_argument("--small",type=Path,help="Also include the pinned Qwen3 1.7B GGUF")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    subprocess.run(["node", "scripts/build-editor.mjs"], cwd=ROOT, check=True)
    args.cache.mkdir(parents=True, exist_ok=True)
    output = args.output or ROOT.parent / ("Tern-3.1-Offline.zip" if args.model else "Tern-3.1-Mac.zip")
    with tempfile.TemporaryDirectory(dir=args.cache.resolve()) as tmp:
        app = assemble(Path(tmp), args.cache, args.model, args.small)
        sign(app, args.cache)
        verify(app)
        weights = {app / "Contents/Resources" / name: (source, expected)
                   for name, source, expected in [(MODEL, args.model, MODEL_SHA), (SMALL, args.small, SMALL_SHA)]
                   if source}
        write_zip(app, output, weights)


if __name__ == "__main__":
    main()
