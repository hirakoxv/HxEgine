#!/usr/bin/env bash
# Build the universal (Apple Silicon + Intel) macOS app and zip it.
# Needs Xcode, Flutter, CMake and rustup with both Apple Rust targets installed.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-11.0}"

cmake -P "$root/tool/prepare_desktop.cmake"
assets="$root/native/target/desktop-assets/macos-universal"

# The Rust runtime is built for both architectures and joined into one universal library.
slices=()
for target in aarch64-apple-darwin x86_64-apple-darwin; do
  cargo build --locked --release --manifest-path "$root/native/Cargo.toml" \
    -p hxegine-runtime --target "$target" --target-dir "$root/native/target"
  slices+=("$root/native/target/$target/release/libhxegine_runtime.dylib")
done
runtime="$root/native/target/macos-universal/libhxegine_runtime.dylib"
mkdir -p "$(dirname "$runtime")"
lipo -create -output "$runtime" "${slices[@]}"
install_name_tool -id "@rpath/libhxegine_runtime.dylib" "$runtime"

(cd "$root/app" && flutter build macos --release --no-pub)
app="$root/app/build/macos/Build/Products/Release/HxEgine.app"
test -d "$app"

# Libraries go in Contents/Frameworks; the model and notices in Contents/Resources.
frameworks="$app/Contents/Frameworks"
resources="$app/Contents/Resources"
mkdir -p "$frameworks" "$resources/licenses/ONNXRuntime"
cp "$runtime" "$assets/libonnxruntime.dylib" "$frameworks/"
cp "$root/assets/models/chess_detection.onnx" "$resources/"
cp "$assets/licenses/"* "$resources/licenses/ONNXRuntime/"
cp "$root/LICENSE" "$resources/HxEgine-LICENSE.txt"
cp "$root/native/runtime/third_party/Pillow-LICENSE.txt" "$resources/licenses/"

# Ad-hoc signature: enough to run on Apple Silicon, but not notarized. On first launch
# macOS asks the user to confirm in System Settings > Privacy & Security ("Open Anyway").
for library in "$frameworks/libhxegine_runtime.dylib" "$frameworks/libonnxruntime.dylib"; do
  codesign --force --sign - --timestamp=none "$library"
done
codesign --force --deep --sign - --timestamp=none \
  --entitlements "$root/app/macos/Runner/Release.entitlements" "$app"
codesign --verify --deep --strict "$app"
for binary in "$frameworks/libhxegine_runtime.dylib" "$frameworks/libonnxruntime.dylib" "$app/Contents/MacOS/HxEgine"; do
  lipo -info "$binary"
done

version="$(sed -nE 's/^version: *([0-9]+\.[0-9]+\.[0-9]+).*/\1/p' "$root/app/pubspec.yaml")"
output="$root/app/build/macos/HxEgine-${version}-macos-universal.zip"
rm -f "$output"
ditto -c -k --sequesterRsrc --keepParent "$app" "$output"
(cd "$(dirname "$output")" && shasum -a 256 "$(basename "$output")" > "$(basename "$output").sha256")
echo "Built $output"

# Disk image for normal installs: open it and drag HxEgine onto Applications.
dmg="${output%.zip}.dmg"
stage="$(mktemp -d)"
ditto "$app" "$stage/HxEgine.app"
ln -s /Applications "$stage/Applications"
rm -f "$dmg"
hdiutil create -volname "HxEgine" -srcfolder "$stage" -fs HFS+ -format UDZO -imagekey zlib-level=9 -ov "$dmg"
rm -rf "$stage"
# Check the image mounts and still holds a validly signed app.
mount="$(mktemp -d)"
hdiutil attach "$dmg" -readonly -nobrowse -mountpoint "$mount" > /dev/null
codesign --verify --deep --strict "$mount/HxEgine.app"
test -L "$mount/Applications"
hdiutil detach "$mount" > /dev/null
(cd "$(dirname "$dmg")" && shasum -a 256 "$(basename "$dmg")" > "$(basename "$dmg").sha256")
echo "Built $dmg"
