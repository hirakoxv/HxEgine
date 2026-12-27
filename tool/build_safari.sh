#!/usr/bin/env bash
# Convert the staged MV3 extension into an unsigned Safari Web Extension macOS project.
# Requires macOS with Xcode (xcrun safari-web-extension-converter and xcodebuild).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v xcrun >/dev/null 2>&1; then
  echo "build_safari.sh requires macOS with Xcode command line tools" >&2
  exit 1
fi
if ! xcrun --find safari-web-extension-converter >/dev/null 2>&1; then
  echo "safari-web-extension-converter is not installed; install Xcode" >&2
  exit 1
fi

python3 tool/package_extension.py --targets safari
version="$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' extension/manifest.chromium.json | head -n 1)"
source_dir="$ROOT/build/extension/hxegine-${version}-safari"
project_root="$ROOT/build/extension/safari-project"
if [[ ! -d "$source_dir" ]]; then
  echo "staged source not found at $source_dir" >&2
  exit 1
fi
rm -rf "$project_root"
mkdir -p "$project_root"

xcrun safari-web-extension-converter "$source_dir" \
  --project-location "$project_root" \
  --app-name "HxEgine" \
  --bundle-identifier "io.github.hirakox.hxegine" \
  --no-open \
  --force \
  --swift

project_file="$(find "$project_root" -name '*.xcodeproj' -maxdepth 3 -print -quit)"
if [[ -z "$project_file" ]]; then
  echo "safari-web-extension-converter produced no Xcode project" >&2
  exit 1
fi

schemes="$(xcodebuild -project "$project_file" -list 2>/dev/null | awk '/Schemes:/{flag=1;next}/^$/{flag=0}flag{print}' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
# The converter emits shared iOS/macOS schemes; build the macOS app scheme.
scheme="$(printf '%s\n' "$schemes" | awk '$0 == "HxEgine (macOS)" {print; exit}')"
if [[ -z "$scheme" ]]; then
  scheme="$(printf '%s\n' "$schemes" | awk '$0 ~ /^HxEgine/ && $0 ~ /macOS/ && $0 !~ /Extension/ {print; exit}')"
fi
if [[ -z "$scheme" ]]; then
  scheme="$(printf '%s\n' "$schemes" | awk '$0 == "HxEgine" {print; exit}')"
fi
if [[ -z "$scheme" ]]; then
  echo "could not identify the macOS HxEgine app scheme; available schemes:" >&2
  printf '%s\n' "$schemes" >&2
  exit 1
fi
echo "building Safari app scheme: $scheme"

xcodebuild \
  -project "$project_file" \
  -scheme "$scheme" \
  -configuration Release \
  -sdk macosx \
  -derivedDataPath "$ROOT/build/extension/safari-derived" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  DEVELOPMENT_TEAM="" \
  build

app_path="$(find "$ROOT/build/extension/safari-derived/Build/Products/Release" -maxdepth 1 -name '*.app' -print -quit)"
if [[ -z "$app_path" ]]; then
  echo "xcodebuild produced no unsigned .app bundle" >&2
  exit 1
fi
echo "Unsigned Safari app: $app_path"
