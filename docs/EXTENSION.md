# HxEgine web extension

HxEgine ships as a Manifest V3 browser extension for Chromium browsers, Firefox and Safari. It
provides Stockfish, Maia-2 with exact custom Elo, live move arrows, human-like play, auto-play,
manual calibration and diagnostics on **supported chess sites** — chess.com, lichess.org,
chess24.com and chess.org.

The extension reads the board in one of two ways. On desktop browsers with
`getDisplayMedia`, it uses the browser's shared screen or tab picker and the packaged board
detection model. When `getDisplayMedia` is unavailable — common in mobile Chromium browsers — the
content script reads piece placement and board orientation directly from the rendered board DOM on
the active supported chess tab, with no screen-share prompt. Everything runs locally in the
browser; the only network download is the one-time Maia-2 model, fetched at runtime from the
pinned GitHub release and verified before use. No remote code is loaded under MV3: Stockfish WASM,
ONNX Runtime Web WASM/JS and the board detection model are packaged inside the extension.

Anti-detection features reduce machine-like timing and move-choice signals. They do not guarantee
bypassing any chess site's anti-cheat system, and the extension is used at the operator's own risk.

## Browser and site support

| Browser | Minimum version | Install source |
| --- | --- | --- |
| Chromium (Chrome, Edge, Brave, Opera, Vivaldi) | 116 | Load unpacked or the packaged ZIP |
| Mobile Chromium browsers with extension support | Browser-dependent | Use a build that loads the Chromium ZIP; DOM board reading is used when `getDisplayMedia` is unavailable |
| Firefox | 128 | Temporary add-on, or signed through addons.mozilla.org |
| Safari (macOS) | Safari 17+ with Xcode converter output | Requires Apple Developer signing to install permanently |

Supported sites are the four hosts matched by the content script:

- `https://*.chess.com/*`
- `https://lichess.org/*`
- `https://*.chess24.com/*`
- `https://*.chess.org/*`

**Non-browser boards are not supported for play or arrows in the extension.** The content script
is the only component that locates the board DOM, draws the arrow overlay, reads DOM board state
and synthesizes pointer input; it is injected only on the four hosts above. Opening HxEgine on an
arbitrary desktop app, a local board viewer, another chess site or a browser window outside those
hosts can still use screen capture for detection/diagnostics where `getDisplayMedia` exists, but
Play, Auto and live arrows report that no supported chess tab is open. On browsers without
`getDisplayMedia`, board reading works only on supported tabs through the content script.

Site DOM changes can break board discovery, DOM piece reading, arrow alignment or move input. The
selectors and parsers live in `extension/src/content/content.js`; fix them there when a supported
site changes its markup.

## Build the extension

Requirements: Python 3.10+ (standard library only), Node.js 22+ for the unit tests, and internet
for the first `prepare_extension.py` run unless `--cache-dir` already holds the pinned files. The
vendored binaries are not committed.

From the repository root:

```sh
python3 tool/prepare_extension.py
python3 tool/prepare_extension.py --check
node --test extension/tests/*.test.mjs
python3 tool/package_extension.py
```

`tool/prepare_extension.py` downloads the pinned Stockfish 19 lite single and ONNX Runtime Web
1.31.1 files listed in `extension/third_party.json`, verifies their size and SHA-256, and copies
the bundled board detection model and Maia-2 vocabulary into `extension/src/`. Options:

- `--cache-dir DIR` copies from a local directory instead of downloading.
- `--check` verifies the prepared files without changing them.
- `--only-assets` refreshes only `extension/src/assets/` from the repository.

`tool/package_extension.py` re-verifies every pinned payload, compares the manifest versions with
`app/pubspec.yaml`, stages the extension and writes:

- `build/extension/hxegine-<version>-chromium.zip`
- `build/extension/hxegine-<version>-firefox.zip`
- `build/extension/hxegine-<version>-safari/` (unsigned MV3 source for Safari conversion)

`--targets chromium,firefox,safari` selects a subset. `extension/package.json`, `tests/` and
`*.test.mjs` are excluded from staged payloads. Both ZIPs contain `manifest.json`, `assets/`,
`src/`, `LICENSE` and `THIRD_PARTY_NOTICES.md`.

### Load in Chromium

1. Run `python3 tool/prepare_extension.py` and `python3 tool/package_extension.py --targets chromium`.
2. Open `chrome://extensions` (or the equivalent page in Edge/Brave).
3. Enable **Developer mode**.
4. Choose **Load unpacked** and select `build/extension/hxegine-<version>-chromium`.
5. Pin HxEgine from the extensions menu, then click its toolbar icon to open the dashboard.

Chromium brands may require enabling developer mode or allowing extensions from outside the store;
the packaged ZIP can also be distributed to Chromium users for manual extraction.

### Load in Firefox

1. Run `python3 tool/prepare_extension.py` and `python3 tool/package_extension.py --targets firefox`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Choose **Load Temporary Add-on…** and select `manifest.json` inside
   `build/extension/hxegine-<version>-firefox`.
4. Temporary add-ons are removed when Firefox restarts.

For a permanent Firefox installation, submit the packaged ZIP for Mozilla signing through
addons.mozilla.org. The manifest uses `browser_specific_settings.gecko.id`
`hxegine@hirakox.github.io` and `strict_min_version` 128.0. Unsigned permanent installs require a
Firefox Developer Edition / Nightly profile with signature enforcement disabled, which is not a
supported distribution path.

### Build and sign for Safari

Safari cannot load a Chromium or Firefox package directly. On macOS with Xcode command line tools:

```sh
python3 tool/prepare_extension.py
python3 tool/package_extension.py --targets safari
bash tool/build_safari.sh
```

`tool/build_safari.sh` converts the staged MV3 source with
`xcrun safari-web-extension-converter` into `build/extension/safari-project/`, then runs
`xcodebuild` with code signing disabled. Output is an unsigned `HxEgine.app` under
`build/extension/safari-derived/Build/Products/Release/`.

**Signing requirements:** an unsigned app cannot be installed permanently or trusted by Safari on
another Mac. To distribute it, open the generated Xcode project on macOS, select a Developer ID
Application certificate and team for both the app and extension targets, set the bundle
identifiers, archive the app, notarize it with Apple's notary service, and staple the ticket.
Recipients then enable the extension under **Safari Settings > Extensions** and allow it on the
supported chess sites. The CI artifact `HxEgine-extension-safari-unsigned` and the release file
`HxEgine-<version>-Extension-Safari-Unsigned.zip` are developer builds for signing/testing; they
are not ready-to-run signed Safari releases.

## Use

1. Open a supported game in a regular tab, then open the dashboard from the extension toolbar
   button. Keep the dashboard tab open while playing: hidden background pages and service workers
   throttle timers, so the visible dashboard owns the engines, observation loop and live arrows.
2. In the setup card, press the setup button (shown as **Try again** while initializing). On
   browsers with `getDisplayMedia`, this requests the browser's screen-share prompt; pick the tab,
   window or screen that shows the board. The request must come from that click so the browser
   keeps transient activation. When `getDisplayMedia` is unavailable, the same button reads the
   active supported chess tab's board DOM instead and needs no screen-share permission.
3. The content script injects on the four supported sites. In screen-capture mode, the board can
   be any visible board for detection and diagnostics, but Play, Auto and arrows still require an
   active supported chess tab. In DOM mode, the board is read directly from that tab.
4. Choose **Auto**, **White** or **Black**. Auto finds your side from the bottom of the board
   after the board is read.
5. Choose **Stockfish** (depth 10–30) or **Maia** (rating slider, **Custom Elo** accepts any whole
   number from 100 to 3500, then press **Set**). The first Maia use downloads
   `maia2-rapid.onnx` (42,524,681 bytes) into Cache Storage `hxegine-models-v1` and verifies its
   SHA-256 `07f9eb965fa4c07aa5311d55f4173efa30dca13daed721ac25d1e5f3c3c3d352`. Later sessions reuse
   the cached model.
6. Pick **Drag** or **Click** move mode and set castling rights if the board scan is not used.
7. Turn **Live move arrows** on or off, and expand **Arrow style** (candidate count 1–3, primary
   color, thickness, opacity, solid/dashed/outline) or **Human-like play** (complexity-aware
   think delay, pause chance, variation, Elo guard, time control, streak guard, rest breaks).
8. Press **Play Next Move** or enable **Auto Next Moves**. Auto plays your turn, waits for the
   opponent to move, and continues until the game ends or you press **Stop**.

The arrow overlay is drawn on the chess tab above the board and is click-through. While Auto is
running, live arrows update on your turn. If screen-captured board detection fails, open
**Diagnostics / logs** from the help menu and use **Manual calibration**: enter the board
rectangle in percent of the captured frame or press **Use detected**, pick a fallback color for
Auto, and optionally store a corrected FEN. The corrected FEN is used when automatic reading
fails; **Copy logs** and **Download logs** export the log. In DOM mode the board rectangle comes
from the page layout, so screen-rectangle calibration is skipped; the corrected FEN fallback is
still available.

### Keyboard shortcuts in the dashboard

| Key | Action |
| --- | --- |
| `W` / `B` / `F` | Choose White, Black or Auto on the color screen |
| `D` / `C` | Drag or Click move mode on the color screen |
| `↑` / `↓` | Screenshot delay ±0.1 s |
| `←` / `→` | Depth ±1 (Stockfish) or rating ±100 (Maia) |
| `K` / `Q` | Toggle kingside / queenside castling rights |
| `P` | Play next move |
| `A` | Toggle Auto |
| `Esc` | Stop and return to the color screen |
| `Enter` | Confirm the Custom Elo field or color dialog |

The help button in the header opens the Shortcuts, Color guide, Move details and Diagnostics / logs
dialogs.

## Permissions and privacy

- `storage`, `unlimitedStorage`: settings and the cached Maia-2 model.
- `tabs`: find the supported chess tab to query the board, draw arrows and send move input.
- Host permissions: the four supported chess sites for the content script, and the GitHub release
  hosts (`github.com/OTAKUWeBer`, `objects.githubusercontent.com`,
  `release-assets.githubusercontent.com`) for the one-time Maia download.
- `getDisplayMedia` screen capture (only when supported): the browser shows a picker every
  session; capture stops when you stop sharing or close the dashboard. Browsers without this API
  use the content script's DOM reader instead and never request screen sharing.
- Board detection, DOM reading, Stockfish, Maia inference, calibration and diagnostics run
  locally. No board image, FEN or game data leaves the browser. The Maia download request reveals
  only the model URL fetch to GitHub.

Third-party components and licenses are listed in `extension/THIRD_PARTY_NOTICES.md` and bundled in
the packaged extension. The Maia model is downloaded at runtime and is not part of the archive.

## Troubleshooting

- **"Chess page is not reachable" / no supported tab**: keep the game open in a regular tab on one
  of the four supported hosts and reload it after installing the extension.
- **"Chessboard was not found on the active chess tab" / "Chessboard pieces could not be read"**:
  this comes from DOM board reading when `getDisplayMedia` is unavailable. Keep the supported game
  tab open and visible, wait for the board to finish loading, then press **Try again**. If the site
  changed its markup, update the selectors/parser in `extension/src/content/content.js`.
- **"Screen sharing was cancelled"**: press the setup button again and allow the share picker.
  Capture stops if you press the browser's Stop sharing control; reconnect from the setup card.
  On mobile browsers without `getDisplayMedia`, the setup button uses DOM reading instead.
- **Black frames or "Capture produced no frames"**: share the window or tab showing the board, not
  a minimized window. On some systems sharing an entire screen is more reliable than a single tab.
- **Maia download fails**: check network access to GitHub release assets, then retry from the
  Maia setup prompt. A corrupt cached file is rejected by the size/SHA-256 check and removed.
- **Wrong board area or failed piece reading**: use Manual calibration in Diagnostics / logs.
- **Wrong arrow position**: reload the chess tab so the content script refreshes its board rect;
  if the site changed its layout, update the selectors in `extension/src/content/content.js`.
- **Safari says the extension is unsigned**: see the signing requirements above; an unsigned
  developer build cannot be installed normally.

## Tests and artifacts

`node --test extension/tests/*.test.mjs` covers settings validation, chess/FEN/calibration, vision
preprocessing and board search, Maia encoding and human-mode logic, arrow geometry/rendering,
Stockfish worker protocol (mock worker), content-script message handling, DOM piece extraction,
input synthesis and runtime configure/stop/launch/error/diagnostics/color detection plus DOM
fallback paths.

GitHub Actions `.github/workflows/native.yml` runs these tests, checks pinned assets, packages the
Chromium and Firefox ZIPs (`HxEgine-extension-chromium`, `HxEgine-extension-firefox`) and builds
the unsigned Safari app on macOS (`HxEgine-extension-safari-unsigned`). The release workflow
publishes the browser ZIPs and the unsigned Safari app as
`HxEgine-<version>-Extension-Chromium.zip`, `HxEgine-<version>-Extension-Firefox.zip` and
`HxEgine-<version>-Extension-Safari-Unsigned.zip`.
