#!/usr/bin/env python3
"""Prepare pinned vendor libraries and runtime assets for the HxEgine web extension.

Downloads the exact Stockfish and ONNX Runtime Web builds pinned in extension/third_party.json
(or copies them from --cache-dir), verifies size and SHA-256, and copies the bundled detection
model and Maia-2 vocabulary into extension/src/assets/. No GPU or browser is required.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXTENSION = ROOT / "extension"
PIN_FILE = EXTENSION / "third_party.json"
CHUNK = 1024 * 1024
USER_AGENT = "HxEgine-extension-prepare/1.0"


class PrepareError(RuntimeError):
    pass


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            block = handle.read(CHUNK)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def verify(path: Path, size: int, sha256: str) -> str | None:
    if not path.is_file():
        return "missing"
    actual_size = path.stat().st_size
    if actual_size != size:
        return f"size {actual_size} != {size}"
    actual_hash = sha256_file(path)
    if actual_hash != sha256:
        return f"sha256 {actual_hash} != {sha256}"
    return None


def copy_verified(source: Path, destination: Path, size: int, sha256: str, label: str) -> None:
    problem = verify(source, size, sha256)
    if problem:
        raise PrepareError(f"{label}: source {source} failed verification ({problem})")
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(destination.name + ".part")
    try:
        shutil.copyfile(source, temporary)
        problem = verify(temporary, size, sha256)
        if problem:
            raise PrepareError(f"{label}: copied file failed verification ({problem})")
        os.replace(temporary, destination)
    finally:
        if temporary.exists():
            temporary.unlink()


def download_verified(url: str, destination: Path, size: int, sha256: str, label: str) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(destination.name + ".part")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            if response.status != 200:
                raise PrepareError(f"{label}: HTTP {response.status} from {url}")
            with temporary.open("wb") as handle:
                shutil.copyfileobj(response, handle, CHUNK)
        problem = verify(temporary, size, sha256)
        if problem:
            raise PrepareError(f"{label}: download from {url} failed verification ({problem})")
        os.replace(temporary, destination)
    except urllib.error.URLError as error:
        raise PrepareError(f"{label}: download from {url} failed: {error}") from error
    finally:
        if temporary.exists():
            temporary.unlink()


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify prepared files without changing anything")
    parser.add_argument("--force", action="store_true", help="re-copy or re-download even when targets verify")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        help="use already-downloaded vendor files from this directory by basename instead of the network",
    )
    args = parser.parse_args(argv)

    manifest = json.loads(PIN_FILE.read_text(encoding="utf-8"))
    failures: list[str] = []
    prepared = 0

    for entry in manifest["assets"]:
        source = ROOT / entry["source"]
        target = EXTENSION / entry["target"]
        label = entry["name"]
        if args.check:
            problem = verify(target, entry["size"], entry["sha256"])
            if problem:
                failures.append(f"{label}: {target.relative_to(ROOT)} {problem}")
            else:
                print(f"ok   {target.relative_to(ROOT)}")
            continue
        existing = verify(target, entry["size"], entry["sha256"])
        if existing is None and not args.force:
            print(f"ok   {target.relative_to(ROOT)} (already prepared)")
            prepared += 1
            continue
        if not source.is_file():
            failures.append(f"{label}: repository source {source.relative_to(ROOT)} is missing")
            continue
        try:
            copy_verified(source, target, entry["size"], entry["sha256"], label)
        except PrepareError as error:
            failures.append(str(error))
            continue
        print(f"copy {target.relative_to(ROOT)}")
        prepared += 1

    for entry in manifest["vendor"]:
        directory = EXTENSION / entry["target_dir"]
        for item in entry["files"]:
            target = directory / item["name"]
            label = f"{entry['name']} / {item['name']}"
            if args.check:
                problem = verify(target, item["size"], item["sha256"])
                if problem:
                    failures.append(f"{label}: {target.relative_to(ROOT)} {problem}")
                else:
                    print(f"ok   {target.relative_to(ROOT)}")
                continue
            existing = verify(target, item["size"], item["sha256"])
            if existing is None and not args.force:
                print(f"ok   {target.relative_to(ROOT)} (already prepared)")
                prepared += 1
                continue
            try:
                if args.cache_dir:
                    source = args.cache_dir / item["name"]
                    if not source.is_file():
                        raise PrepareError(f"{label}: cache file {source} is missing")
                    copy_verified(source, target, item["size"], item["sha256"], label)
                    print(f"copy {target.relative_to(ROOT)} (cache)")
                else:
                    download_verified(item["url"], target, item["size"], item["sha256"], label)
                    print(f"get  {target.relative_to(ROOT)}")
            except PrepareError as error:
                failures.append(str(error))
                continue
            prepared += 1

    if failures:
        for failure in failures:
            print(f"FAIL {failure}", file=sys.stderr)
        return 1
    if not args.check:
        print(f"Prepared {prepared} extension file(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
