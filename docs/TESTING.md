# Testing and platform evidence

All commands start at the repository root unless stated otherwise. Build prerequisites and commands live in [BUILDING.md](BUILDING.md); end-user setup lives in [INSTALLING.md](INSTALLING.md). Recorded physical tests describe the build and device used at the time, not universal compatibility.

## Automated checks

```sh
dart tool/version.dart --check
dart --enable-asserts tool/tests/version_test.dart
cargo fmt --manifest-path native/Cargo.toml --all --check
cargo clippy --manifest-path native/Cargo.toml --workspace --all-targets --locked -- -D warnings
cargo test --manifest-path native/Cargo.toml --workspace --locked
```

Live-arrow regressions cover Stockfish MultiPV candidate parsing and win probabilities, streaming root-candidate updates during a search, Maia's top-three odds, single-move turn tracking (castling, promotion, en passant and two-ply changes), snapshot `live.arrows`/`live.source`/`live.board` coordinate mapping, Auto publishing and clearing live hints on player/opponent turns and after Stop/Played, Android and desktop arrow-layer pixel validation/unblending/stale-frame rejection, Dart crop planning, premultiplied RGBA rendering and sparse pair output, desktop overlay lifecycle/hide/dedupe/failure retry, and the Flutter/Android/desktop toggles. Android packaging checks assert the `io.github.hirakov.hxegine` application ID. These run without a physical capture device; the tests are in `native/runtime/tests/engine.rs`, `native/runtime/tests/android.rs`, `native/runtime/tests/desktop_overlay.rs`, `native/runtime/src/session.rs`, `app/test/android_platform_test.dart`, `app/test/arrow_overlay_test.dart`, `app/test/widget_test.dart` and the overlay/unit-test builds in CI.

Diagnostics regressions cover the bounded calibration preview and counters without requiring a live capture device: `native/runtime/tests/telemetry.rs` checks the PNG preview pixel mapping and chunk CRCs, board rectangle rounding/clamping, detection/overlay/error fields, counter accumulation and inclusion in `diagnostics::snapshot`; unit tests in `native/runtime/src/session.rs` cover verified-move, think-time and capture-loss counters; and the Flutter diagnostics widget test in `app/test/widget_test.dart` checks the preview, boxes/board/overlay/FEN lines and statistics rows at phone size.

Calibration, arrow appearance and human-like regressions run without a capture device:

- `native/core/tests/domain.rs` checks manual FEN field validation and castling normalization.
- `native/runtime/src/calibration.rs` checks manual board replacement, frame scaling and corrected-FEN fallback; `native/runtime/tests/desktop.rs` recovers from a failing model when a manual rectangle and corrected FEN are stored.
- `native/runtime/tests/session.rs` checks defaults, snapshot fields, all-or-nothing configure validation, clearing and live-arrow truncation for `arrow_count`; `native/runtime/tests/controller.rs` checks bounded human think delays and scaled pointer variation; `native/runtime/tests/android.rs` checks varied gesture duration and curve-variation payloads.
- `native/runtime/tests/maia.rs` checks the widened 100–3500 target rating bands, complexity scoring, complexity/time-control/clock-pressure think timing, rated move sampling, IPR and streak guard behavior, blunder counting and streak resets; `native/runtime/src/session.rs` checks new setting defaults/validation, snapshot exposure, performance statistics and tracker reset when target rating or color changes.
- `app/test/widget_test.dart` drives the manual calibration panel against the real runtime (detected board percentages, invalid/valid board apply, Use detected, Clear, fallback color, invalid/valid corrected FEN and Clear), the Arrow style tile (candidate count, dashed style, preset/custom color, thickness, opacity), the Human-like play tile (toggle, delay range, pause chance, variation, Elo guard, time-control selector, streak guard, rest-after-games, break length and performance readout), the Maia rating slider range/steps, the **Custom Elo** field (exact values, 100/3500 bounds, validation and `←`/`→` clamping) and desktop setup/playing **Live move arrows** toggles. The artwork background and translucent cards also have a widget check.
- `app/test/arrow_overlay_test.dart` checks Dart arrow palette/alpha parity with Android, plan validation and bounds, rendered premultiplied RGBA and ascending sparse pairs, overlay publish/dedupe/hide/failure retry and channel-unavailable fallback; `native/runtime/tests/desktop_overlay.rs` checks desktop sparse-layer validation, unblending, FFI export, session-close clearing and malformed input rejection.
- `app/android/app/src/test/kotlin/.../ArrowLookTest.kt` checks arrow count clamping, style/opacity/thickness normalization and combined layer alpha math on the JVM; `OverlaySettingsTest.kt` checks the new guard/rest/time-control helper conversions; `HumanGestureTest.kt` checks bounded cubic control points and optional overshoot/settle behavior.

After building the desktop runtime, run `flutter analyze` and `flutter test` from `app/`. `HXEGINE_LIBRARY_PATH` selects an explicit runtime library. Optional tests use `HXEGINE_STOCKFISH`, `HXEGINE_MODEL` and `HXEGINE_ORT`; each ignored test explains its prerequisites. Run input tests only against their owned, unobstructed fixture window.

## Web extension checks

From the repository root with Node.js 22+ and Python 3.10+:

```sh
node --test extension/tests/*.test.mjs
python3 tool/prepare_extension.py --check
python3 tool/package_extension.py
```

The Node suites cover settings validation and persistence, chess/FEN/calibration and live tracking, vision preprocessing/detection search, Maia encoding/odds/sampling, human timing/selection/tracker logic, shared SVG arrow geometry/rendering, Stockfish UCI protocol against a mock worker, content-script messaging/overlay/input synthesis and runtime configure/stop/launch/error/diagnostics/color-detection paths. `prepare_extension.py --check` verifies all seven prepared asset/vendor hashes without downloading. `package_extension.py` verifies pinned payloads, the manifest version against `app/pubspec.yaml` and excludes tests/`package.json`; CI also inspects both ZIPs for required files and leaked development files.

CI jobs `Web extension packages` (Ubuntu: syntax checks, unit tests, asset preparation, Chromium/Firefox packaging and content checks) and `Safari extension (unsigned)` (macOS: Xcode conversion and unsigned `xcodebuild`) run in `.github/workflows/native.yml`. The Safari app has not been validated locally on non-macOS hosts; only the macOS CI job can build it. Real browser interaction (screen-share picker, live capture, move input on each supported site, Maia runtime download in Cache Storage, Firefox temporary add-on load) still requires manual acceptance in Chromium, Firefox and a signed Safari build; timing and move-selection behavior is covered by unit tests and shared logic parity, not a live site test.

## Maia human mode

Unit tests in `native/runtime/tests/maia.rs` check the board encoding against Maia-2's own preprocessing on 44 reference positions (Black to move, en passant, castling, promotion), the move vocabulary and rating bands, odds and sampling, the blunder check, the opening rule and safe installation of the download. Two ignored tests need the real model:

```sh
HXEGINE_MAIA_MODEL=/path/to/maia2-rapid.onnx HXEGINE_ORT=/path/to/onnxruntime-library \
  cargo test --manifest-path native/Cargo.toml --release --test maia -- --ignored --nocapture --test-threads 1
```

They compare the converted model with reference predictions and play Human mode against real Stockfish (legal, varied moves; no first moves such as Na3 or g4; correct game-over handling). `HXEGINE_STOCKFISH` selects an engine, otherwise one is downloaded into a temporary folder. In `app/`, `HXEGINE_MAIA_LIVE=1 flutter test test/maia_live_test.dart` downloads the published model through the app controller, checks its size and license notice, and confirms switching engines does not download it again.

Desktop CI runs all of these on Windows, Linux and macOS. Maia has not yet been checked on a physical Android phone.

## Global shortcuts

Alt+Shift+P / A / S (`native/runtime/src/hotkeys.rs`) reach HxEgine while another window has focus. A unit test covers how presses are queued and reported. The listeners themselves need a real desktop session. On Windows 11, a 3.4.0 release build had all three shortcuts used in a real game with the browser focused, and Windows refused the same three combinations to a second program while HxEgine was open. Not yet checked on a physical machine: the X11 key grab, macOS Carbon hot keys, and the `SIGUSR1` / `SIGUSR2` bindings for Wayland. On each system, check that every shortcut works with the browser focused, that a held key acts once, that a move leaves the pointer on the board, and that the Shortcuts dialog names a key another program already owns.

## macOS

The `Desktop (macOS)` CI job builds the universal app, runs the native and Flutter tests, real ONNX inference, Human mode and the Stockfish download, and then probes the runner's real display: the 3.2.0 build captured 1024×768 pixels at scale 1 and moved the pointer to the requested pixels. Click, Drag and Auto use the same tested input sequencing as Windows and Linux. On 12 December 2026, 3.3.1 played real games on an Apple Silicon Mac: every click and drag move was delivered and confirmed on the board, in manual Play and Auto. Multi-display setups have not been confirmed; only the main display is read. Run the probe on a real Mac with the command in [BUILDING.md](BUILDING.md#macos).

On a real Mac, also check that the HxEgine window stays above the browser after it clicks the board, on every desktop and over a full-screen browser.

The probe step also opens a plain AppKit window (`tool/macos_click_target.swift`) and checks that HxEgine's real drag and click gestures reach it: three presses, three releases and at least one drag event. The first Mac user report showed moves sent but never received: the pointer was warped, and macOS ignores mouse input for about 0.25 s after a warp. Input now moves the pointer with posted events at a human pace, and Play and Auto first hand focus back to the board's app.

## Windows and desktop packaging

### Isolated packaging check

The CMake fixture builds and installs the same native bundle rules without requiring a Flutter desktop executable:

```sh
cmake -S tool/tests/desktop_bundle -B native/target/bundle-check -G Ninja \
  -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_INSTALL_PREFIX=/absolute/path/to/HxEgine/native/target/bundle-check/install
cmake --build native/target/bundle-check
cmake --install native/target/bundle-check --component Runtime
```

Set `HXEGINE_BUNDLE_TEST` to the absolute installed fixture directory and run `cargo test --manifest-path native/Cargo.toml --test resources relocated_bundle_resolves_default_assets_without_checkout_paths -- --ignored`. The check relocates its own test executable into the fixture, verifies default model/runtime lookup and removes only that owned executable. It refuses paths outside `native/target`.

Set `HXEGINE_MODEL` to the installed model and `HXEGINE_ORT` to the installed ONNX Runtime library, then run `cargo test --manifest-path native/Cargo.toml --test vision actual_onnx_inference_and_zoom_search_match_reference -- --ignored`. This tests real normal/zoom/failure inference against reference fixtures. The Flutter client tests can use the installed DLL through `HXEGINE_LIBRARY_PATH`.

The complete Flutter Windows release compiles with MSVC 19.44 and Windows SDK 10.0.26100. Fifteen client/widget checks pass, including real Stockfish analysis, small-screen/large-text controls and Play remaining disabled while Auto is selected. The SDK integration runner also exercises the actual Windows window, bundled Rust/model/runtime, root-folder engine setup, compact downloader dimensions, exact main-window restoration, always-on-top flag, shortcuts, color/settings flow, native pointer mapping and WM_CLOSE cleanup. The test keeps the window alive just long enough to assert its real Stockfish child has exited and the native session is closed; it never dispatches chess input.

From the Rust project root, with native assets prepared:

```powershell
$env:HXEGINE_UI_TEST_OUTPUT = Join-Path (Get-Location) 'native/target/windows-ui'
$env:HXEGINE_DATA_HOME = Join-Path $env:HXEGINE_UI_TEST_OUTPUT 'data'
$env:HXEGINE_LOG_DIR = Join-Path $env:HXEGINE_UI_TEST_OUTPUT 'logs'
Remove-Item Env:/HXEGINE_LIBRARY_PATH -ErrorAction SilentlyContinue
cd app
flutter test integration_test/windows_app_test.dart -d windows
```

The runner must load its bundled DLL. A private 16 MB / one-thread config isolates this UI check; no user configuration is replaced. First use downloads Stockfish beside the generated Debug executable, later runs reuse it. The progress-layout fixture also checks the full downloader on warm runs. Only this app's Flutter surface is saved under ignored `target/windows-ui`; other desktop windows are not captured. The maintainer reports working Linux gameplay and castling; additional physical monitor/compositor combinations remain unverified. Limited Android phone results are recorded separately in [Android evidence](#android-physical-device-evidence).

### Recorded Windows checkmate (19 November 2026)

The rebuilt Windows release continued an existing Chess.com computer-bot game as White at depth 15. Auto played through the endgame to `Qg7#` (`g5g7`) in approximately 73 seconds. The browser displayed its checkmate result, HxEgine displayed its green **Checkmate!** panel, Play/Auto were disabled, and the worker ended cleanly. This is one recorded session, not a general latency or reliability benchmark.

The result popup had previously hidden a pawn and shifted the detector's board outline, producing a geometry error after a successful mating move. The controller now accepts that limited occlusion only for an engine-confirmed mate in one with no legal reply, after two fresh matching observations retain every friendly piece and both kings without contradictory visible pieces. Regression cases cover both colors, a move that did not happen, missing friendly pieces/kings, stale or changed sources, non-mating scores and a single unconfirmed frame. The Rust suite (111 passed, 13 opt-in tests ignored), 15 Flutter tests, formatting and Clippy passed with the rebuilt native library; the live recording exercised the result-overlay verification path.

### Desktop CI

`.github/workflows/native.yml` builds Windows and Linux bundles with Flutter 3.38.6 and Rust 1.92.0. It verifies the tracked model checksum, native regressions, Flutter checks, actual ONNX/refined-search parity and an Xvfb X11 capture/capability probe. Linux artifacts are tarred to preserve executable permissions. Windows also builds the setup EXE, runs its isolated install/reinstall/uninstall check and uploads a separate installer artifact. The [earlier hosted run](https://github.com/hirakoxv/HxEgine/actions/runs/44147469834) passed both Windows and Linux jobs, including complete bundles, real model parity and the Xvfb probe. This does not replace physical Wayland, phone or live-game tests. Real-engine tests that require an explicit Stockfish path remain opt-in.

### Windows installer lifecycle


```powershell
./tool/test_windows_installer.ps1
```

This builds a separate **HxEgine Installer Test** identity, installs into an ignored workspace directory with spaces in its path, checks DLL/model hashes and the Start menu shortcut, and confirms developer-local engine/config/cache files were excluded. It then creates user-owned sentinel files, reinstalls, verifies their contents, uninstalls and checks cleanup/preservation. It never launches the app or downloads Stockfish. The test refuses an existing test registration rather than modifying it. It does not install over a real HxEgine installation. Logs and fixtures remain under `native/target/windows-installer-smoke/`.

The local smoke check passed. Fresh Windows-machine gameplay, SmartScreen reputation and signing acceptance remain separate from this packaging check.

### Linux installer lifecycle

`bash tool/test_linux_installer.sh` exercises an isolated fixture: install, upgrade with stale-library removal, engine/config/cache/custom-file preservation, launcher argument/environment handling, paths with spaces, uninstall/reinstall, and rejection of unrelated folders, concurrent setup, traversal and escaping symlinks. Passing a real `*-setup.run` additionally checks archive integrity, installs it under ignored `native/target`, starts the installed GTK launcher with `--help` under Xvfb, and runs the relocated native resource probe. It never plays a move or replaces a real HxEgine installation.

The scripts and fixture install/update/uninstall plus an actual self-extracting fixture archive were checked on the Windows host through Git Bash. Native directory-symlink handling and the actual GTK/ELF installer build require Linux; the workflow includes those checks, but no successful Linux installer build is claimed from the Windows-only fixture run.

The portable fixture also runs the extensionless one-file app twice, checks argument forwarding, verifies temporary extraction cleanup, confirms there is no menu installation, and preserves engine/options in its user-data profile. Passing the second argument checks the real portable artifact's checksum, starts its GTK `--help` path and probes model/runtime discovery after extraction. Linux-native tests additionally check engine reuse through the portable profile override. CI's release build baseline is Ubuntu 22.04; this and the other listed distributions still require physical acceptance testing.

## Linux capture and gameplay

The maintainer reported working Linux gameplay and castling on November 18, 2026. CI checks the complete GTK bundle, real ONNX inference and an Xvfb capture/capability probe; broader compositor and monitor combinations remain separate.

### Probe capture without moving the mouse

From the Rust project root on the actual desktop:

```sh
HXEGINE_LINUX_CAPTURE_TEST=1 cargo test \
  --manifest-path native/Cargo.toml -p hxegine-runtime \
  --test linux_live -- --ignored --nocapture
```

This opens the capture and input protocol connections, captures two frames and prints dimensions/origin. It sends no tap, drag or pointer motion and writes no screenshot. Keep the mouse button released during capability initialization.

### Interactive check

Use a local test board with the whole board visible and the HxEgine window beside it. On X11, start on the primary monitor. On Wayland, capture uses the full layout at logical scale; custom compositor mapping of virtual devices can change input coordinates and needs calibration.

1. Choose the actual bottom-side color and request one move on that side's turn. Check both drag and click modes.
2. Confirm the visible board changes before `Move Played` appears; test both enabling Auto directly on your turn and resuming after a verified manual move.
3. Leave the board unchanged: Auto should wait. Make one legal opponent move: it should answer once. Stop it while waiting and during analysis.
4. Check both orientations, zoom, monitor/scale changes, captures, both castling sides and all promotions on the controlled board. An unreadable or changed source must pause rather than blindly repeat input.
5. Check that the desktop window starts at 380×520 and stays above other windows. Wayland may require a compositor window rule for keep-above.
6. Turn on **Live move arrows**, keep a board visible in another window and confirm arrows appear on the player's turn without blocking clicks. On X11 check alignment and that detection remains stable while arrows are visible and after they hide; on Wayland expect best-effort fullscreen overlay placement.

The initial manual position still uses the selected color and placement-based initial history assumptions. Escape and reselect the color when changing games/boards. Linux build rules preserve the portable Stockfish/config/cache across rebuilds and replace generated Flutter assets. The complete GTK bundle builds in CI. Relocated Linux runtime behavior, sustained-play acceptance and portal support remain unverified or unfinished; Android device checks are separate.

## Android physical-device evidence

### Install a test build with ADB

Build the APK using [BUILDING.md](BUILDING.md#android-arm64-apk-built-on-windows). Enable Android Developer options/USB debugging, connect the phone and accept its debugging prompt. From the repository root:

```sh
adb devices
adb -s YOUR_DEVICE_SERIAL install -r app/build/app/outputs/flutter-apk/app-release.apk
```

Replace `YOUR_DEVICE_SERIAL` with the device reported by `adb devices`, then open HxEgine on the phone and follow [Android first launch](INSTALLING.md#android). For a debug build, choose `app-debug.apk`. USB debugging/ADB is for development testing and is not required for end-user installation. Record the version/build and whether the APK is debug or release mode with the results.

### Physical-phone checks (17 November 2026)

An Android test device installed and opened the engineering APK. The packaged Stockfish 19 completed its UCI/options handshake with the private 128 MB/two-thread config. Touch control and screen sharing were enabled. Phone help now replaces desktop keyboard instructions; setup explains the missing capability instead of repeating a generic warning. Personal device identifiers are omitted from public test evidence.

The original accessibility overlay used `FLAG_SECURE`. On this phone, showing it caused screen capture to fail, including a zero-byte ADB screenshot. Removing that flag from our own controls restored screenshots and actual ONNX-to-Stockfish moves. The bridge still masks measured overlay bounds and refuses covered boards or intersecting input. Other applications' secure-window flags are unchanged.

On a controlled Brave/Lichess game against Stockfish level 1:

- Manual **Drag** played and visually verified `g1f3` at depth 15 in 3.18 seconds, including capture, detection, engine analysis, gesture and verification. Manual **Click** later verified `a4c2` at depth 12 in 2.74 seconds. These are individual observations, not a latency benchmark.
- Auto completed four verified responses with opponent replies during a roughly 28-second run. Manual Play stayed disabled during Auto. Stop ended the active worker about 36 ms after its recorded request during analysis.
- The movable 48 dp bubble and expanded 184 dp panel fit above the board in portrait. The runtime now shares detected board bounds so the controls park themselves in a clear margin when their saved spot overlaps the board; if no clear spot fits, Play is rejected with “Move floating controls outside the chessboard” before engine/input execution. Moving it clear allowed the next explicit Play to succeed.
- Screen lock invalidated capture. Overlay Exit stopped projection, closed the Rust session and terminated the active Stockfish child. After teardown settled, the dashboard had no activity records, views or view roots, and no capture/session worker remained. The enabled accessibility service stayed bound and idle for a later launch.
- Main-process PSS fell from approximately 322 MiB after capture/analysis to 121 MiB after Exit settled. Two further dashboard launch/Exit cycles left no child processes or activity records, with approximately 148 and 150 MiB PSS. This is a short debug-build cleanup check; it does not establish leak freedom or release memory usage.
- External ADB-shell attempts to start the private projection service, start the accessibility service without its binding permission, and query the private diagnostics provider were denied. These limited component checks are not a full security audit.

The capture fix passed `:app:assembleDebug` and `:app:testDebugUnitTest` and was installed for these checks. Local screenshots/logs are kept only under ignored `native/target/phone-ui/`. Temporary browser-debug forwarding was removed afterward; device sleep settings were unchanged. Testing ended with HxEgine stopped.

The follow-up overlay redesign uses the existing app logo in white inside the 48 dp bubble, decoded once at reduced resolution. Busy mode uses a separate Stop square on red. The normal expanded panel is about 216 × 111 dp: metadata and status have separate readable lines beside Collapse, with a divider and aligned Play / Auto / Stop / Exit controls below. Auto uses a selected background instead of a wider label; disabled controls are visibly muted. Every action keeps a minimum 48 dp target, and large text stacks the action row. On the same phone, screenshots confirmed the logo and normal-text panel, expansion/collapse and drag/docking were exercised, and Exit stopped capture, removed the dashboard and left no child process. Android assembly/unit tests and lint passed (zero errors; nine advisory warnings). Large-text/landscape acceptance and a new full gameplay run after this visual change remain pending.

Do not run the standard `uiautomator dump` during active capture/input testing: its default automation session suppresses other accessibility services, disconnecting HxEgine and cancelling capture. This happened during this check. Use screenshots, or an instrumentation session explicitly using `UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES`.

### Remaining device checks

Still check live arrows on a physical phone: toggle **Arrows on/off** in the floating panel and **Live move arrows** in the app, confirm percentages and up to three arrows follow the player's turn while playing manually in another chess app and while Auto is analyzing the player's turn, confirm they hide while Auto waits for the opponent or after a move, switch between Stockfish and Maia, and verify detection/Play/Auto still work with arrows visible and after clearing them. Expand **Arrow style** and **Human-like play** inside the floating panel itself and change candidate count, line style, thickness, opacity and color presets there; confirm with three candidates that the best arrow keeps the selected color while the second and third are clearly different colors and their percentage labels are easy to match. Also exercise each arrow color preset, a custom hex color, thickness/opacity extremes, dashed and outline styles, one/two/three candidates, and confirm captured frames are restored cleanly at every opacity.

Check the desktop live-arrow overlay on physical Windows, macOS and Linux X11 sessions: enable **Live move arrows** while playing manually against another board window and during Auto's analysis of your turn; confirm arrows align with the detected board while the HxEgine window is not focused, clicks and drags pass through the overlay, arrows hide on the opponent's turn/after a move/Stop, and capture still works with arrows visible. On Windows and macOS verify the overlay is absent from screenshots or screen recordings; on Linux X11 verify restored frames keep detection stable at several opacities and that the overlay is removed after hiding. Check Linux Wayland overlay placement as best-effort fullscreen only. Also exercise **Arrow style** changes on desktop (candidate count, colors, dashed/outline, thickness, opacity) and the **Custom Elo** field with exact values inside and outside the 400–2800 slider range (100, 1550, 3500) to confirm the label, slider clamp, `←`/`→` steps and Maia bands.

Exercise built-in Android recording on a physical device: start and stop **Record screen** from both the floating panel and the dashboard setup card while playing/analyzing with arrows visible; confirm the recording button shows elapsed time and red active state, the finished MP4 plays upright with the board, arrows and overlay controls visible in a gallery/player, and `Movies/HxEgine` appears on Android 10+ (or the app-specific Movies folder + Share recording on Android 7–9). Verify **Share recording** opens the system share sheet with a v1-compatible video URI. Start recording and end it via **Stop screen sharing**, **Exit**, screen lock and display rotation/capture loss; verify each finalizes a playable clip when frames were captured and discards a zero-frame clip. Confirm no second MediaProjection can run concurrently and that external `scrcpy --record`/`adb shell screenrecord` still captures from a PC if used. Also check the new Kotlin recording unit tests (`RecordingConfigTest`) and the Flutter recording control/action test. Physical-device recording output, encoder behavior on low-end phones and gallery visibility remain unverified until exercised on hardware; do not infer them from unit tests or CI compilation.

Exercise **Manual calibration** on a physical device: force a wrong board rectangle to verify the manual bounds drive detection/input, store a corrected FEN and a fallback color, verify Play/Auto uses them only when automatic reading fails, and clear each fallback. Confirm the main-screen artwork sits behind readable controls in portrait/landscape and large text, and that the compact setup window stays solid.

Exercise **Human-like play** against a real board, including opening its section in the floating panel and toggling/tuning the delay sliders from there: verify think delays stay within the selected range and scale/cap sensibly for Bullet/Blitz/Rapid/Classical, occasional pauses appear, drag paths curve subtly (including the small overshoot/settle near the destination) without missing/promoting wrongly, and Android gesture duration variation works in both drag and click mode. Expand **Session realism** in the floating panel and check the Elo/performance guard, time-control buttons, streak guard and rest-after-games/break length controls; verify the dashboard shows the performance readout after moves, that changing the target rating resets measured performance, that strong-move streaks lower effective Elo once at the configured length, and that rest breaks show "Taking a short break..." and delay the next move by the configured time. Confirm the Maia rating slider traverses 400–2800, the **Custom Elo** field applies exact values from 100 to 3500, and the exact rating label updates accordingly while Maia still maps ratings into its trained bands (under 1100 / 100-point bands / 2000+). Remember these features reduce machine-like signals but cannot be guaranteed to bypass a site's anti-cheat system. Also confirm the renamed `io.github.hirakov.hxegine` package installs alongside the old package check and that the new launcher/notification icon renders cleanly at small sizes. Also check black orientation, castling, all promotions, Stop during gesture delivery, sustained Auto with no duplicate moves, static-screen refresh under long idle, capture-consent revocation and permission denial/recovery. Cover portrait/landscape and rotation, cutouts, gesture navigation, magnification rejection, large text, secure screens, activity recreation and process death. Include both 4 KB and 16 KB page-size devices/images and two physical phones of different performance. Release-mode memory/performance, sustained-play and full security acceptance remain open. Do not infer these results from the limited run above, compilation or broker tests.

The current controls are described in [Android controls](ENGINEERING.md#android-controls). Linux evidence and remaining compositor coverage are recorded separately in [Linux evidence](#linux-capture-and-gameplay).

## Additional Linux release formats

`tool/test_linux_formats.sh APPIMAGE DEB` verifies both artifact checksums, starts the real AppImage without FUSE, extracts both formats without system installation, validates the DEB identity/desktop entry, checks the bundled model, and runs relocated runtime probes. The DEB and AppImage share the existing portable user-data routing. Full package-manager install/update/removal and live gameplay still require acceptance testing on the target distributions.

## Android multi-ABI packaging and setup

`tool/build_android.ps1` builds ARMv7, ARM64, x86-64 and universal APKs. `tool/test_android_packages.ps1` checks version/package identity, matching signing certificates, APK alignment, the complete native ABI set (including the Stockfish executable), exact model/NNUE hashes, license notices and absence of unrelated sensitive permissions. The 32-bit Rust/JNI path is compiled separately; ARM64 is not relabeled as universal.

The phone setup widget test covers consent cancellation/acceptance, restricted-settings instructions, the App info action, and accessible Exit controls after scrolling. Android's restricted-settings menu and Play Protect decisions remain OS-controlled; no device permission has been enabled automatically. The 3.0.1 APKs need broader physical-device testing before claiming these installation/control failures are resolved across devices.

### Android installation and permission checks

On an ARM64 Android test device, copied the 3.0.1 ARM64 APK into Downloads using ADB file transfer, verified the device-side SHA-256, then opened it in the file manager and pressed Install in Android's package installer. Repeated with the universal APK after verifying its hash. No `adb install`, permission overrides or verifier changes were used for these attempts. HxEgine was absent before the attempts and storage was sufficient.

Both attempts ended in `App not installed`. Google Play's `Finsky/VerifyApps` logs identify the file manager and standard package installer, report `APK is not malformed`, then return `result=REJECT`. PackageInstaller records `INSTALL_FAILED_VERIFICATION_FAILURE`. Internal response/verdict `11` was observed, but its classification meaning is not established by these logs. The result confirms verifier rejection rather than a successful normal installation; it does not independently establish the exact server-side reason. The financial-fraud warning is consistent with Google's documented sensitive-access protection.

Tested hashes: ARM64 `e3b75b93488850d696816caecf25d96a23ed73fdbaad14fcd50c5746f4a210bf`; universal `0c4284d3bda953b977ec2a7fe48b2d9b81fa96aecd4f7c6f03f229b963c3fbf5`. Local screenshots and filtered logs are retained under ignored `native/target/phone-install-review/`. No app was installed, so fresh-install permission setup, gameplay and performance could not be exercised in this run. ARMv7 was not retested; x86-64 is incompatible with this physical phone.

Subsequent permission recovery: after the user installed through My Files with Play Protect disabled, `ACCESS_RESTRICTED_SETTINGS` was `ignore` and touch control displayed Android's Restricted setting dialog. The direct App info intent hid the overflow menu. Entering through the main Settings App management list exposed **Allow restricted settings**. The user completed device authentication; the app-op then read `allow`. Enabled touch control using Android's visible toggle/Allow dialog and verified the enabled service plus `HxEgineTouch: Connected` log. No app-op writes or forced accessibility grants were used. Reopened the app for user testing; gameplay was not exercised during this permission check. This does not resolve the earlier Play Protect installation rejection.
