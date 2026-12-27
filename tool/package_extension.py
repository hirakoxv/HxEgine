#!/usr/bin/env python3
"""Stages and zips the prepared HxEgine extension for Chromium, Firefox and Safari conversion.

Vendored binaries are not committed; run tool/prepare_extension.py first. Every staged payload
is re-verified against extension/third_party.json before an archive is written. Safari conversion
and signing happen on macOS with Xcode (see tool/build_safari.sh).
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXTENSION = ROOT / "extension"
PIN_FILE = EXTENSION / "third_party.json"
BUILD = ROOT / "build" / "extension"
FIXED_TIMESTAMP = (2026, 1, 1, 0, 0, 0)


class PackageError(RuntimeError):
    pass


def sha256_file(path: Path) -> str:
    import hashlib

    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            block = handle.read(1024 * 1024)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def require_file(path: Path, size: int, sha256: str, label: str) -> None:
    if not path.is_file():
        raise PackageError(f"{label}: missing {path.relative_to(ROOT)} (run tool/prepare_extension.py)")
    if path.stat().st_size != size:
        raise PackageError(f"{label}: unexpected size {path.stat().st_size} != {size}")
    actual = sha256_file(path)
    if actual != sha256:
        raise PackageError(f"{label}: unexpected sha256 {actual} != {sha256}")


def check_prepared(manifest: dict) -> None:
    for entry in manifest["assets"]:
        target = EXTENSION / entry["target"]
        require_file(target, entry["size"], entry["sha256"], entry["name"])
    for entry in manifest["vendor"]:
        for item in entry["files"]:
            target = EXTENSION / entry["target_dir"] / item["name"]
            require_file(target, item["size"], item["sha256"], f"{entry['name']} / {item['name']}")


def read_version() -> str:
    manifests = []
    for name in ("manifest.chromium.json", "manifest.firefox.json"):
        data = json.loads((EXTENSION / name).read_text(encoding="utf-8"))
        manifests.append(data["version"])
    if len(set(manifests)) != 1:
        raise PackageError(f"Manifest versions disagree: {manifests}")
    pubspec = (ROOT / "app" / "pubspec.yaml").read_text(encoding="utf-8")
    match = re.search(r"^version:\s*([^+\s]+)\+", pubspec, re.MULTILINE)
    if not match:
        raise PackageError("Could not read the app version from app/pubspec.yaml")
    if match.group(1) != manifests[0]:
        raise PackageError(
            f"Manifest version {manifests[0]} does not match app/pubspec.yaml {match.group(1)}"
        )
    return manifests[0]


EXCLUDED_NAMES = {"package.json", "package-lock.json"}
EXCLUDED_DIRS = {"tests", "__tests__", "node_modules"}


def is_artifact_source(path: Path, root: Path) -> bool:
    if not path.is_file() or path.name == ".DS_Store":
        return False
    relative = path.relative_to(root)
    if any(part in EXCLUDED_DIRS for part in relative.parts[:-1]):
        return False
    if path.name in EXCLUDED_NAMES or path.name.endswith(".test.mjs"):
        return False
    return True


def copy_tree(source: Path, destination: Path) -> None:
    if not source.is_dir():
        raise PackageError(f"Missing directory {source}")
    for path in sorted(source.rglob("*")):
        if not is_artifact_source(path, source):
            continue
        relative = path.relative_to(source)
        target = destination / source.name / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)


def stage(target: str, manifest_name: str, version: str) -> Path:
    stage_dir = BUILD / f"hxegine-{version}-{target}"
    if stage_dir.exists():
        shutil.rmtree(stage_dir)
    stage_dir.mkdir(parents=True)
    for directory in ("assets", "src"):
        copy_tree(EXTENSION / directory, stage_dir)
    shutil.copy2(EXTENSION / manifest_name, stage_dir / "manifest.json")
    shutil.copy2(EXTENSION / "THIRD_PARTY_NOTICES.md", stage_dir / "THIRD_PARTY_NOTICES.md")
    shutil.copy2(ROOT / "LICENSE", stage_dir / "LICENSE")
    return stage_dir


def make_zip(stage_dir: Path, archive: Path) -> None:
    archive.parent.mkdir(parents=True, exist_ok=True)
    files = sorted(path for path in stage_dir.rglob("*") if path.is_file())
    temp = archive.with_name(archive.name + ".part")
    with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        for path in files:
            arcname = path.relative_to(stage_dir).as_posix()
            info = zipfile.ZipInfo(arcname, date_time=FIXED_TIMESTAMP)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            bundle.writestr(info, path.read_bytes())
    temp.replace(archive)
    print(f"built {archive.relative_to(ROOT)} ({archive.stat().st_size} bytes, {len(files)} files)")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--targets",
        default="chromium,firefox,safari",
        help="comma-separated: chromium, firefox, safari (safari stages an unsigned MV3 source folder)",
    )
    args = parser.parse_args(argv)
    targets = [item.strip().lower() for item in args.targets.split(",") if item.strip()]
    allowed = {"chromium", "firefox", "safari"}
    unknown = [item for item in targets if item not in allowed]
    if unknown:
        parser.error(f"unknown target(s): {', '.join(unknown)}")

    manifest = json.loads(PIN_FILE.read_text(encoding="utf-8"))
    check_prepared(manifest)
    version = read_version()

    for target in targets:
        if target == "chromium":
            stage_dir = stage("chromium", "manifest.chromium.json", version)
            make_zip(stage_dir, BUILD / f"hxegine-{version}-chromium.zip")
        elif target == "firefox":
            stage_dir = stage("firefox", "manifest.firefox.json", version)
            make_zip(stage_dir, BUILD / f"hxegine-{version}-firefox.zip")
        else:
            stage_dir = stage("safari", "manifest.chromium.json", version)
            print(f"staged Safari source {stage_dir.relative_to(ROOT)} (convert with Xcode on macOS)")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv[1:]))
    except PackageError as error:
        print(f"package_extension: {error}", file=sys.stderr)
        raise SystemExit(1)
