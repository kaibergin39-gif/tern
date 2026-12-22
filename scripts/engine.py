#!/usr/bin/env python3
"""Stage the pinned upstream llama.cpp server and only the libraries it uses.

python3 scripts/engine.py                         # Apple silicon app
python3 scripts/engine.py linux-x64               # optional Linux development tests
python3 scripts/engine.py --archives /path/to/dir # pre-downloaded archives
"""
import argparse
import hashlib
import io
from pathlib import Path
import struct
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[1]
# v1.2.0 points to b13368 via nightly-tag.txt. These SHA-256 values are the
# GitHub release asset digests for github.com/ggml-org/llama.cpp/releases/tag/b13368
BUILD = "b13368"
BUILDS = {
    "darwin-arm64": ("macos-arm64", "615d610946ca893197d29d6fe4fced29db4a65aafc06c6883617902cdf8b066c"),
    "linux-x64": ("ubuntu-x64", "20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83"),
}


def read_archive(platform, directory):
    host, expected = BUILDS[platform]
    name = f"llama-{BUILD}-bin-{host}.tar.gz"
    if directory:
        data = (directory / name).read_bytes()
    else:
        url = f"https://github.com/ggml-org/llama.cpp/releases/download/{BUILD}/{name}"
        data = subprocess.check_output([
            "curl", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
            "--retry", "3", "--max-time", "180", url,
        ])
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"{name} does not match the official release SHA-256")
    return tarfile.open(fileobj=io.BytesIO(data), mode='r:gz')


def macho_dependencies(data):
    """Read LC_BUILD_VERSION, LC_RPATH and load commands without requiring otool."""
    magic, cpu, _, _, ncmds, _, _, _ = struct.unpack_from("<8I", data)
    if magic != 0xFEEDFACF or cpu != 0x0100000C:
        raise ValueError("Expected arm64 Mach-O")
    paths, deps, minimum = set(), set(), None
    pos = 32
    for _ in range(ncmds):
        cmd, size, arg, value = struct.unpack_from("<4I", data, pos)
        cmd &= 0x7FFFFFFF
        if cmd == 0x32 and arg == 1:  # macOS
            minimum = value
        elif cmd in (0xC, 0x18, 0x1C, 0x1F, 0x23):
            path = data[pos+arg:pos+size].split(b'\0')[0].decode('utf8')
            if cmd == 0x1C:
                paths.add(path)
            elif path.startswith("@rpath/"):
                deps.add(path[len("@rpath/"):])
            elif not path.startswith(("/usr/lib/", "/System/Library/Frameworks/")):
                raise ValueError(f"Unexpected external dependency {path}")
        pos += size
    if not minimum or minimum > 0x0D0300:
        raise ValueError("Expected macOS deployment target <= 13.3")
    if paths != {"@loader_path"}:
        raise ValueError(f"Unexpected runtime search paths {paths}")
    return deps


def stage(platform, archives=None):
    files = {}
    pending = {"llama-server", "LICENSE"}
    with read_archive(platform, archives) as archive:
        if platform == "linux-x64":
            pending.update(["libllama-server-impl.so", "libggml.so.1", "libggml-base.so.1",
                            "libllama.so.1", "libllama-common.so.1", "libmtmd.so.1"])
            # Runtime CPU dispatch selects the compatible instruction set.
            pending.update(Path(m.name).name for m in archive if m.isfile()
                           and Path(m.name).name.startswith("libggml-cpu-") and m.name.endswith(".so"))
        while pending:
            name = pending.pop()
            if name in files:
                continue
            if Path(name).name != name or name in ('', '.', '..'):
                raise ValueError("Unexpected filename")
            # Dereference the version links inside the authenticated archive,
            # storing a regular file under the exact runtime install name.
            data = archive.extractfile(f"llama-{BUILD}/{name}").read()
            files[name] = data
            if platform == "darwin-arm64" and name != "LICENSE":
                pending.update(macho_dependencies(data))
    if platform == "darwin-arm64" and "libggml-metal.1.dylib" not in files:
        raise ValueError("Missing Metal backend")
    folder = ROOT / "engine" / platform
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        dest = folder / name
        dest.write_bytes(data)
        dest.chmod(0o644 if name == "LICENSE" else 0o755)
    print(f"llama.cpp {BUILD} {platform} • verified {len(files)} files in engine/{platform}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=BUILDS, nargs="?", default="darwin-arm64")
    parser.add_argument("--archives", type=Path, help="directory with downloaded release archives")
    opts = parser.parse_args()
    stage(opts.platform, opts.archives)
