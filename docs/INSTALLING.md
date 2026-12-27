# Install HxEgine

Choose the package for your device. Installing a downloaded app does not require Flutter, Rust, Visual Studio, an Android SDK or ADB. If you want to compile it yourself, use [the build guide](BUILDING.md).

## Get the app

Download the package for your platform from [GitHub Releases](https://github.com/hirakoxv/HxEgine/releases). Release files can be downloaded directly; only the Windows portable ZIP needs extracting. The Linux portable executable/AppImage must be marked executable before launching. Check that the release/version matches the one you intend to install.

For development builds, desktop packages are also attached to [successful main-branch builds](https://github.com/hirakoxv/HxEgine/actions/workflows/native.yml?query=branch%3Amain). GitHub may require sign-in to download these CI artifacts, and older artifacts may expire. The table below lists the release files; CI artifact names follow it.

| Device | Release file |
| --- | --- |
| Windows 10/11 x64 | `HxEgine-VERSION-Windows-Setup.exe` (installer) or `HxEgine-VERSION-Windows-Portable.zip` |
| macOS 11+ | `HxEgine-VERSION-macOS.dmg`; open it and drag HxEgine to Applications. See [macOS](#macos). |
| Linux x64 | `HxEgine-VERSION-Linux.AppImage`, `HxEgine-VERSION-Linux.deb`, `HxEgine-VERSION-Linux-Setup.run` (per-user installer) or `HxEgine-VERSION-Linux-Portable` (one file) |
| Android 7+ (API 24) | `HxEgine-VERSION-Android.apk` works on all supported phones; the `-arm64`, `-armv7` and `-x86_64` APKs are smaller. See [Android](#android). |

CI artifacts keep longer build names: the installer is `HxEgine-VERSION-windows-x64-setup.exe` inside `HxEgine-windows-x64-installer`, the portable build is `HxEgine-windows-x64.zip` inside `HxEgine-windows-x64`, the Linux files are in `HxEgine-linux-x64-portable`, `-packages` and `-installer`, the Mac DMG is in `HxEgine-macos-universal`, and `HxEgine-android-candidates` holds APKs signed with a temporary CI key that need maintainer re-signing before distribution.

The current Windows installer is unsigned. Official GitHub release Android APKs are signed with the maintainer key so later releases with the same package ID can update in place; CI artifact APKs use a temporary runner key and are for testing only. A file named “release” is a build mode, not proof of publisher signing. Review any security warning before choosing to install.

Publisher signing configuration, developer identity verification and the Play Protect appeal procedure are documented in [release maintenance](RELEASING.md#android-signing-and-google-review). Signing only establishes update identity; Google developer verification and Play Protect approval are separate.

Starting with 3.4.2, desktop application identifiers use `io.github.hirakov.hxegine` as well. If an older desktop copy remains registered after updating, uninstall it to avoid duplicate menu entries or shortcuts.

## Browser extension (Chromium, Firefox, Safari)

The browser extension is published as `HxEgine-VERSION-Extension-Chromium.zip` and `HxEgine-VERSION-Extension-Firefox.zip`; `HxEgine-VERSION-Extension-Safari-Unsigned.zip` is an unsigned macOS developer bundle that must be signed with an Apple Developer ID before normal distribution. Supported hosts are chess.com, lichess.org, chess24.com and chess.org only. CI artifacts are named `HxEgine-extension-chromium`, `HxEgine-extension-firefox` and `HxEgine-extension-safari-unsigned`.

1. Download and extract the Chromium or Firefox ZIP, or build the staged folders as described in [docs/EXTENSION.md](EXTENSION.md).
2. Chromium: open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the extracted folder. Firefox: open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on…** and select its `manifest.json` (temporary add-ons reset on browser restart; permanent Firefox distribution requires Mozilla signing).
3. Click the HxEgine toolbar icon to open the dashboard and keep that tab open.
4. Press the setup button in the setup card and allow the browser's screen-share prompt for the tab/window showing the chessboard.
5. Open a game on a supported site in another tab, choose color, engine and settings, then use **Play Next Move**, **Auto Next Moves** or **Live move arrows**.
6. Maia needs a one-time internet download of `maia2-rapid.onnx` from the pinned GitHub release; it is cached in browser storage and verified by size and SHA-256.

Non-browser boards (desktop apps, other sites, local viewers) cannot be played or annotated by the extension because its content script only runs on the four supported hosts. The extension reduces machine-like timing and move-choice signals but does not guarantee bypassing any chess site's anti-cheat. Safari installation needs a signed app built with Xcode on macOS; see [docs/EXTENSION.md](EXTENSION.md).

## Windows x64

The installer requires Windows 10 build 17763 or newer and x64 execution support. Native x64 is the tested build; ARM64 emulation has not been verified.

1. Run `HxEgine-VERSION-Windows-Setup.exe`.
2. Choose the installation folder. The default is `%LOCALAPPDATA%\Programs\HxEgine`; a different writable folder is supported. Installation is per-user and normally needs no administrator access.
3. Choose whether to add a desktop shortcut. Setup creates a Start menu shortcut.
4. Open HxEgine from the shortcut. If Stockfish is missing, the compact downloader installs a CPU-compatible official engine in the app folder, then opens the controls. Keep the first launch online and let setup finish.
5. Open a visible 2D board, choose your color and start Play or Auto on your turn. See [first game](#first-game).

The setup EXE installs the supporting DLLs, model, data and licenses together. Keep those files in the installation folder. For a portable package, extract the whole bundle into a writable folder and run `hxegine.exe` there; do not copy out just that EXE.

**Update:** close HxEgine and run the newer installer into the same folder. Existing engine, settings and cache are preserved. **Uninstall:** use Windows Installed apps or the Start menu uninstaller. Installer-owned files are removed; user-created engine/settings/cache files and existing logs are preserved.

## macOS

The Mac app has been played in real games on an Apple Silicon Mac, with click and drag moves and Auto. If something doesn't work on yours, please [open an issue](https://github.com/hirakoxv/HxEgine/issues) with the log from `~/Library/Logs/HxEgine`.

It is one universal app for Apple Silicon and Intel Macs on macOS 11 Big Sur or newer.

1. Open the `.dmg` download and drag **HxEgine** onto the **Applications** folder in that window, then eject the disk image.
2. Open it. The app is not signed with an Apple Developer ID, so macOS blocks the first launch. Open **System Settings > Privacy & Security**, scroll down and click **Open Anyway** next to the HxEgine message, then confirm. (On older macOS versions, right-click the app and choose **Open**.)
3. Keep the first launch online. HxEgine downloads the official universal Stockfish into `~/Library/Application Support/HxEgine/engine` and checks it.
4. Give it two permissions when asked, in **System Settings > Privacy & Security**:
   - **Screen Recording** (called **Screen & System Audio Recording** on newer macOS), so it can read the board. Quit and reopen HxEgine after allowing it.
   - **Accessibility**, so it can move the mouse and play the move.
5. Open a visible 2D board on your main display, choose your color and start Play or Auto on your turn. See [first game](#first-game).

On macOS, live move arrows draw in a click-through borderless overlay above the board and are excluded from screen capture. If you want a different Maia rating, type any exact whole number from 100 to 3500 in **Custom Elo** and press **Set**; ratings outside Maia's trained bands still map to its nearest outer band inside the model.

Limits on macOS: only the main display is read; the pointer does not return to the Play button after a move; and every new build may need the two permissions granted again because the app is ad-hoc signed. Settings live in `~/Library/Application Support/HxEgine` and logs in `~/Library/Logs/HxEgine`.

## Linux x64

### One-file portable app

Download `HxEgine-VERSION-Linux-Portable`, or extract it from the portable CI artifact. Replace `VERSION` below with the downloaded version:

```sh
chmod +x ./HxEgine-VERSION-Linux-Portable
./HxEgine-VERSION-Linux-Portable
```

This is a self-extracting executable file. It starts HxEgine directly, needs no installer or FUSE, and carries its libraries and detector model. Temporary application files are removed when it exits normally. Keep the file anywhere; no menu entry is installed. Stockfish downloads/cache live under `${XDG_DATA_HOME:-$HOME/.local/share}/hxegine/native`, and engine options live in the enclosing `hxegine` folder. They survive moving or replacing the executable.

For an offline first launch, place a compatible executable named `stockfish` in that `native` folder, keep its license/source notices, and make it executable. To update, close HxEgine and replace the portable executable. Removing that file leaves your engine/settings intact. A complete bundle avoids the extraction work at startup if you prefer that format.

Release CI uses Ubuntu 22.04 as its build baseline for broader compatibility. The host still needs compatible glibc, graphics drivers and a supported display session; this does not cover every distro, Linux architecture or Wayland compositor. Use the CI-built release rather than an Arch-local build when distributing to older systems.

### AppImage

```sh
chmod +x ./HxEgine-VERSION-Linux.AppImage
./HxEgine-VERSION-Linux.AppImage
```

If FUSE mounting is unavailable, launch with `--appimage-extract-and-run`. The AppImage includes the same application payload and uses the same persistent user-data location as the extensionless portable executable. Replace the file to update; no system installation is required.

### Debian / Ubuntu / Mint

```sh
sudo apt install ./HxEgine-VERSION-Linux.deb
```

Open HxEgine from the applications menu or run `hxegine`. The package installs application files in `/opt/hxegine`; Stockfish and options stay in your user-data folder, so the app needs no administrator privileges. Install a newer DEB to update. `sudo apt remove hxegine` removes the application while keeping your user data. The package declares the minimum glibc required by its payload; use a release built on the documented Ubuntu baseline rather than an Arch-built DEB on older distributions.

### Optional installer

Download the single `HxEgine-VERSION-Linux-Setup.run` file from a published release, or extract it from the installer CI artifact. Close HxEgine before installing or updating, then run from the download folder:

```sh
sh ./HxEgine-VERSION-Linux-Setup.run
```

Replace `VERSION` with the downloaded filename's version. No `sudo`, FUSE, Flutter SDK or manual library copying is needed. Setup shows extraction/integrity progress, installs under `${XDG_DATA_HOME:-$HOME/.local/share}/hxegine/app`, and adds **HxEgine** to your applications menu. You can also launch it directly:

```sh
"${XDG_DATA_HOME:-$HOME/.local/share}/hxegine/app/AppRun"
```

The installer includes the Flutter/Rust libraries, ONNX Runtime, exact detector model and GTK runtime dependencies. It shares the portable app's Ubuntu 22.04 build baseline and host/display requirements.

First launch downloads a CPU-compatible Stockfish beside the installed app and reuses it on later launches. **Update:** close HxEgine and run the newer installer; your engine, options, download cache and other user files are preserved. **Uninstall:** run an installer again with:

```sh
sh ./HxEgine-VERSION-Linux-Setup.run -- --uninstall
```

This removes managed application files and the menu entry. Downloaded engines, settings, caches, custom files and ownership metadata remain in the user data folder. No unrelated installation directory is replaced.

### Optional portable bundle

To use the `.tar.gz` developer/portable package instead, extract the **entire bundle** and keep all its files together:

```sh
mkdir -p HxEgine
tar -xzf HxEgine-linux-x64.tar.gz -C HxEgine
cd HxEgine
chmod +x hxegine
./hxegine
```

Keep `lib/`, `data/`, the model and licenses beside the executable. GTK3 and the platform's standard C/C++ runtime libraries must be available. The folder must be writable for first-launch Stockfish setup. Use a package built for your architecture; the current documented desktop artifact is x64.

- **X11:** the session must provide XTEST input. Start with the board on the primary monitor. Live move arrows use a transparent click-through overlay positioned on X11; its pixels are removed from captured frames before detection.
- **wlroots Wayland:** install `grim` and use a compositor exposing screencopy plus `zwlr_virtual_pointer_manager_v1`. On Arch, `sudo pacman -S --needed grim` installs the capture helper. Keep the normal Wayland session environment. The live-arrow overlay uses best-effort fullscreen placement because GTK3 cannot position top-level windows without layer-shell support.
- **GNOME/KDE Wayland:** portal capture/control is not implemented. Use a supported session; successful installation alone does not establish automation support.

On first launch, let Stockfish setup complete. For an offline setup, place a compatible executable named `stockfish` beside `hxegine` and make that engine executable. Preserve its license/source information.

**Portable update:** close the app, retain your existing engine/configuration/cache, and replace application files with the newer complete bundle. **Portable removal:** close the app and remove the extracted folder when you no longer need its contents; keep any settings you want to reuse.

## Android

Starting with 3.4.2, the Android application ID is `io.github.hirakov.hxegine` (previously `io.github.otakuweber.hxegine`). Android treats it as a separate app: to move from 3.4.1 or earlier, uninstall the old package first, then install the new APK. Export anything you need first; old app-private settings and downloaded models are removed. Later builds with the same package and signing key update in place.

Since 3.1.0, each release provides these APKs; older 3.0.0 downloads contain ARM64 only. Each variant includes its matching Rust runtime, ONNX Runtime and Stockfish executable:

| APK suffix | Use |
| --- | --- |
| `Android.apk` | One larger APK covering ARMv7, ARM64 and x86-64; use when unsure |
| `Android-arm64.apk` | Modern phones with a 64-bit ARM Android system |
| `Android-armv7.apk` | 32-bit ARM Android devices |
| `Android-x86_64.apk` | 64-bit Intel/AMD Android systems and emulators |

All require Android 7 / API 24 or newer. Flutter release builds do not support 32-bit x86; an APK from another application does not establish HxEgine compatibility. A universal APK covers the listed architectures, not every Android version/device.

1. Copy the APK matching your device (or the universal APK) to the phone and open it with the file manager. If Android requests permission to install from that source, allow it specifically for the file manager/browser you are using.
2. Open HxEgine and choose your color. Enable **HxEgine touch control** in Android Accessibility when prompted; this lets the app tap and drag pieces.
3. Choose **Share entire display** and approve Android's screen-sharing consent. Sharing only one app can prevent the detector/input coordinates from matching the display.
4. Allow notifications when requested so running controls, Stop and Exit remain accessible. No separate general draw-over-other-apps permission is needed for the accessibility overlay.
5. Switch to the board. Tap the movable logo bubble to expand Play / Auto / Stop, Arrows on / off / Exit, and **Record screen**. The small button at the top right shows your color (W, B or Auto); tap it between moves to switch Auto → White → Black without opening the app. Drag the bubble or panel header away from the board. While busy, tapping the collapsed Stop icon pauses moves. **Arrows on** shows live Stockfish or Maia move arrows and percentages over the board on your turn while you play and while Auto or Play analyzes your move; arrows hide on the opponent's turn and after a move. Turn them off with **Arrows off** or the **Live move arrows** checkbox in the app.

Opening the dashboard or dragging the controls pauses automation. **Stop** pauses moves; **Exit** also ends sharing and closes the engine. After capture loss, screen lock or display changes, reconnect screen sharing rather than expecting old permission tokens to be reused.

#### Record a promotion or demo clip on Android

HxEgine can record its own shared display, so you do not need a second screen-recording app. Start **Record screen** in the floating panel (or the Android setup card in the dashboard) and tap it again to finish. The clip includes the shared display, live move arrows and the visible HxEgine floating controls. Recording uses the existing screen-sharing capture stream and needs no additional permission.

- On Android 10+ the finished clip is saved in **Movies/HxEgine** as `HxEgine-recording-YYYYMMDD-HHMMSS.mp4`; open **Share recording** in the dashboard setup card to send the latest clip to another app. On Android 7–9 the clip is saved in HxEgine's app-specific **Movies/HxEgine** folder and can be shared the same way.
- The recording is capped at a 720p-class short side and a 1600 px long side, with H.264 video. It does not record audio.
- Android permits only one active `MediaProjection` capture session at a time. Because HxEgine holds that session to read the board, another phone screen recorder (including Android's built-in recorder or a second app) cannot record at the same time; starting one stops HxEgine's capture, and HxEgine then finalizes any clip in progress. Use HxEgine's built-in recording instead. From a PC, `scrcpy --record=promo.mp4` or `adb shell screenrecord` can still capture the phone externally if you prefer.
- **Stop screen sharing**, **Exit**, screen lock, display changes and capture loss also finish and save the clip automatically (possibly partial). A recording with no captured frames is discarded as too short.

#### Apps that block screen capture

Some chess apps block screenshots and screen sharing on certain screens. The chess.com app, for example, does this during live online games. Android then gives every screen recorder a black image of that app, HxEgine included, so HxEgine can't see the board and can't play there.

HxEgine can't change this. The block is enforced by Android for the chess app, and getting around it would need a rooted phone, which HxEgine doesn't support. Use HxEgine where the app allows screen capture: games against bots, analysis and practice positions. If a site blocks capture in a mode, treat that as its rule for that mode.

**Update:** install the newer APK over the existing app using the same package ID and signing key; settings are preserved. An APK signed with a different key—or the 3.4.2 package rename from `io.github.otakuweber.hxegine` to `io.github.hirakov.hxegine`—cannot update the installed app in place. For the package rename, uninstall the old app and install the new APK; export anything you need first. Use a matching publisher build instead of uninstalling just to work around a key mismatch. **Uninstall:** Android removes the app and its private settings; export anything you need first.

### Android installation and restricted settings

#### If Google Play Protect blocks installation

If you have reviewed the warning, trust the APK from the official release, and choose to proceed, you can temporarily turn scanning off:

1. Open the **Google Play Store** app.
2. Tap your **profile icon** in the top-right corner.
3. Select **Play Protect**.
4. Tap the **Settings (gear) icon** in the top-right corner.
5. Turn off **Scan apps with Play Protect** and confirm Android's prompt.
6. Open the HxEgine APK again and try installing it.
7. Return to the same menu and turn **Scan apps with Play Protect** back on.

This temporarily reduces protection for all apps. Google recommends keeping Play Protect enabled; turning it back on may flag, block or disable the app again. These steps do not establish Google approval or guarantee installation on every device. See [Google's Play Protect settings](https://support.google.com/googleplay/answer/2812853).

The sensitive-data/financial-fraud warning can affect internet-sideloaded apps using Accessibility. It is separate from CPU architecture and the touch-control restriction below. Publisher review/appeal remains necessary if the app is incorrectly classified; see [Google's developer guidance](https://developers.google.com/android/play-protect/warning-dev-guidance).

#### Enable HxEgine touch control

If Accessibility shows **Restricted setting** or the HxEgine entry is greyed out:

1. Open the phone's **Settings** app directly.
2. Go to **Apps → App management** (or **See all apps**) and select **HxEgine**.
3. Tap the **three-dot menu (⋮) → Allow restricted settings**.
4. Complete the phone's PIN, fingerprint or other confirmation yourself.
5. Return to **Settings → Accessibility → Downloaded apps** (sometimes under **Additional settings**).
6. Select **HxEgine touch control**, turn it on and accept Android's permission dialog.
7. Return to HxEgine and approve screen sharing when you are ready to play.

If the three-dot menu is missing, first try opening HxEgine touch control once so Android shows the restriction warning, then repeat the steps from the main **Settings → Apps** list. Some phones hide the menu when App info is opened from a shortcut. Menu names vary, and managed devices may require an administrator. Turning Play Protect off does not remove this separate restriction. See [Android's restricted-settings instructions](https://support.google.com/android/answer/12623953).

HxEgine's release manifest requests foreground screen sharing and notification permissions. Its accessibility service performs user-enabled gestures, does not retrieve accessibility window content, and does not claim to be an accessibility tool for users with disabilities. Actual screenshot reading uses separate Android screen-sharing consent. Screenshots are processed locally; SMS/contacts/notification-listener permissions are not requested.

**Generic “App not installed”:** check the exact package download, device ABI, Android version, storage and whether an installed version has a different signing certificate or higher version code. If Play Protect also shows a block, resolve that classification first. Preserve app data before considering removal of a differently signed installation; installing another ABI cannot repair a certificate mismatch.

## First game

Keep the whole 2D board visible and clear of the app/overlay. Choose the side you are playing, or **Auto** to let HxEgine find it on Play. Auto takes the side at the bottom of the board as yours, which is how chess sites show the board by default; if you flipped the board, choose your color by hand. Early in a game it always works; in a late endgame with the pieces mixed it may ask you to pick. It looks again on every Play, so if you start a new game as the other side without pressing New game, it notices and starts fresh. Then set applicable castling rights, select Click or Drag, and start **Play Next Move** or **Auto on your turn**. Use **Stop** to pause and **New game** after checkmate/stalemate; with Auto, New game finds your color again. Castling rights update after confirmed moves; a screenshot cannot reveal moves made before tracking started.

The model is included on every platform. Desktop downloads Stockfish only when absent; Android packages its engine/network. Capture, detection and analysis work locally after setup.

**Live move arrows (desktop and Android).** Turn on **Live move arrows** in the setup or playing controls (on Android also **Arrows on** in the floating panel) to show up to three Stockfish or Maia candidate arrows with percentages over the board on your turn, including while Auto analyzes your move. On desktop the overlay is click-through and always on top: Windows and macOS exclude it from screen capture, Linux removes its known pixels before detection, and Linux Wayland placement is best-effort fullscreen. **Arrow style** controls candidate count, color, line style, thickness and opacity on every platform. Arrows hide on the opponent's turn and after a move.

**Maia (human-like play).** The Maia model is not included in any package. It downloads once (42 MB) the first time you choose **Maia**, and its checksum is checked. If you only use Stockfish, nothing extra is downloaded. The rating slider covers 400–2800 in 100-point steps; **Custom Elo** accepts any whole number from 100 to 3500 on all platforms, while Maia maps the value into its trained bands (under 1100, 100-point bands up to 1999, 2000+). Where it is stored:

| Platform | Location |
| --- | --- |
| Windows | `%LOCALAPPDATA%\HxEgine\models` |
| Linux | `~/.local/share/hxegine/models` |
| macOS | `~/Library/Application Support/HxEgine/models` |
| Android | App-private storage |

Android asks for no new permission prompt, but the app now declares internet access, used only for this download. If the download fails, check your connection and tap **Try again**. Engine tuning and defaults are in [ENGINE_CONFIG.md](ENGINE_CONFIG.md).

## Updating

From version 3.3.0 on, HxEgine checks GitHub for a newer release a few seconds after it starts. When there is one, a pop-up says what kind of update it is (bug fixes, new features or a major update) and what changed. Nothing happens until you choose **Update now**:

| Installed as | What Update now does |
| --- | --- |
| Windows installer | Runs the new setup quietly; HxEgine closes, updates and reopens. |
| Windows portable | Builds the new version next to the app folder after HxEgine closes, swaps the two folders and reopens it. Your downloaded engine and settings are kept. If anything fails, the old copy stays and the next update pop-up says why. 3.3.0 to 3.3.2 can't do this; download 3.3.3 once by hand. |
| Mac | Replaces HxEgine.app with the one from the new DMG after HxEgine closes, then reopens it. The app's folder must be writable. |
| Linux AppImage | Replaces the AppImage file and reopens it. |
| Debian package | Installs the new package; your system asks for your password. |
| Linux optional installer | Runs the new installer, then reopens HxEgine. |
| Linux one-file portable | Opens the download page; this file cannot find where it was started from. |
| Android | Opens the APK for your phone's processor in your browser. Tap the finished download to install it over HxEgine; settings stay. HxEgine asks for no install permission: together with touch control, that permission looks like malware to Play Protect. |

Safety:

- HxEgine only reads this project's own GitHub release list. It never downloads from anywhere else and sends no personal data.
- Every desktop download is checked against the SHA-256 checksum GitHub publishes for that file. A file that doesn't match is deleted, and nothing is installed.
- Choosing **Later** changes nothing. If an update fails, the installed version is kept and you can download the update yourself.
- The pop-up never appears during a move or while Auto is on; a small notice appears instead.
- Linux downloads go to your own `~/.cache/hxegine/updates` folder, never the shared `/tmp`, so another account on the computer can't swap the file. Old downloads are removed the next time HxEgine starts.
- What the checksum proves: the file is exactly the one published on the release page. It doesn't protect against someone who takes over the project's GitHub account, which is true of any GitHub download.

On a Mac, macOS treats each update as a new app, so it asks again for Screen Recording and Accessibility. If HxEgine is already listed there, remove it with the minus button and add it again.

## If setup fails

- **Engine setup:** confirm the desktop app folder (or user-data folder for Linux portable/AppImage/DEB) is writable and first-launch downloads have internet access, or supply a compatible offline engine.
- **No board/capture:** keep the board unobstructed, check the supported Linux session or restart full-display sharing on Android.
- **No moves:** choose the correct color, start on your turn, stop Auto before manual Play, and check touch-control/capture readiness.
- **Need details:** open Help/Shortcuts → Diagnostics / logs. Desktop can open the log folder; Android can share logs. Include your app version, OS/device/display server and relevant error when reporting a problem.
