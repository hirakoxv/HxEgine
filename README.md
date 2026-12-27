# HxEgine

Offline chess board detection and Stockfish automation for desktop, Android and the
browser. HxEgine reads the board from a shared screen, finds the position, asks
Stockfish (or Maia-2 in human mode) for the move, and plays it with drag or click
input.

Everything during play stays on the device. A network connection is needed only
for the one-time engine/model download and optional update checks.

## Features

- Local ONNX board detection from screen capture; no board images leave the device
- Stockfish engine with configurable depth and screenshot delay
- Maia-2 human mode with any whole-number target rating from 100 to 3500 (slider 400–2800 in 100-point steps plus a custom Elo field; Maia maps into its trained bands)
- Auto play, castling rights, drag or click move input
- Live move arrows with percentages on desktop and Android, including while Auto analyzes your turn, drawn over the board without blocking input
- Arrow customization: one to three candidates in distinct colors, custom primary color, thickness, opacity and solid, dashed or outline lines
- Arrow style and human-like play controls also available inside the Android floating panel
- Manual board calibration fallback in Diagnostics: board rectangle, fallback color, and corrected FEN when automatic detection or piece reading fails
- Human-like play: complexity-aware randomized think delay, occasional longer pauses, time-control timing profiles, varied pointer/touch trajectories, optional performance/IPR and strong-move streak guards, and session rest breaks
- Global shortcuts on desktop and a floating control bubble on Android
- Cross-browser WebExtension for Chromium, Firefox and Safari with the same engines, arrows, arrow styling, human-like play, auto-play, manual calibration and diagnostics on supported chess sites (chess.com, lichess.org, chess24.com, chess.org)
- Windows, Linux, macOS, Android and browser extension builds

## Download

Prebuilt packages and development artifacts are published from GitHub Actions.
See [docs/INSTALLING.md](docs/INSTALLING.md) for package names, platform notes
and setup steps.

## Build from source

See [docs/BUILDING.md](docs/BUILDING.md) for the full platform toolchains.
The short version:

```sh
git clone --single-branch --branch main https://github.com/hirakoxv/HxEgine.git HxEgine
cd HxEgine
cmake -P tool/prepare_desktop.cmake
cd app
flutter pub get
flutter build linux --release
```

Android, desktop and web extension CI are defined in
[.github/workflows/native.yml](.github/workflows/native.yml). The browser extension has
its own preparation, packaging and Safari/Xcode steps in
[docs/EXTENSION.md](docs/EXTENSION.md).

## Usage

1. Choose Auto, White or Black.
2. Select Stockfish or Maia and set depth or rating. For Maia, drag the
   slider or type any exact whole-number Elo from 100 to 3500 in **Custom Elo**
   and press **Set**.
3. Choose drag or click move mode and castling rights.
4. On desktop press Play next move or enable Auto next moves. On Android share
   the display and use the floating controls. Tap **Arrows on / Arrows off** in the
   floating panel, or turn on **Live move arrows** in the app on any platform, to
   show Stockfish or Maia candidates over the board on your turn, including while
   Auto is analyzing. Desktop draws the arrows in a click-through always-on-top
   overlay; Windows and macOS exclude it from screen capture, while Linux removes
   its known pixels before board detection. On Linux Wayland the overlay is
   best-effort fullscreen placement. On Android, **Record screen** in the floating
   panel or the dashboard setup card saves a promotion clip of the shared display
   (with arrows and controls) to `Movies/HxEgine`; Android allows only one active
   screen-capture session, so HxEgine records from its existing capture stream
   instead of a second screen-recorder app. See [Android recording notes](docs/INSTALLING.md#record-a-promotion-or-demo-clip-on-android).

While playing, `P` plays the next move, `A` toggles Auto, `Esc` stops and goes
back to the color screen. `←` / `→` change depth (Stockfish) or rating (Maia).

**Arrow style** under the settings controls candidate
count, line style, thickness, opacity and color (presets or a custom hex value)
on every platform. The same **Arrow style** and **Human-like play** sections are
available directly in the Android floating panel by tapping their summary rows.
When multiple candidates are
shown, the first arrow keeps your chosen color while the second and third use
contrasting fixed colors (with matching percentage-label borders) so each
percentage is easy to attribute. **Human-like play** adds a complexity-aware randomized think
delay, an occasional longer pause, Bullet/Blitz/Rapid/Classical timing profiles
and variable pointer/touch timing and trajectories on top of either engine.
Its **Performance guard (IPR)** keeps measured move quality near the chosen Maia
target Elo, the **strong-move streak guard** loosens play after a run of best
moves, and the optional **session rest** settings take a short break after a
chosen number of finished games. Maia's target rating slider covers 400 to 2800,
and the **Custom Elo** field accepts any whole number from 100 to 3500. Maia-2
itself has eleven trained rating bands, so ratings below 1100 use its under-1100
band, 1100–1999 map into 100-point bands, and 2000–3500 use its 2000+ band;
`←` / `→` step the rating in 100-point increments. These controls reduce
machine-like timing and move-choice signals, but cannot guarantee bypassing any
chess site's anti-cheat system.

If automatic detection picks the wrong board area, or piece reading fails, open
**Diagnostics / logs** in the help menu and expand **Manual calibration**. Enter
the board rectangle in percent of the captured frame (or tap **Use detected**),
pick a fallback color for Auto, and optionally store a corrected FEN. The
corrected FEN is only used when automatic piece reading fails; its active side
follows the selected Play/Auto color, and manual calibration can be cleared at
any time.

### Browser extension

The WebExtension targets Chromium 116+, Firefox 128+, Safari via Xcode conversion and
mobile Chromium builds that load extensions. It only automates the four supported chess sites
listed above (chess.com, lichess.org, chess24.com, chess.org); arbitrary non-browser boards
are not supported for Play, Auto or arrows. Open a supported game in a regular tab, open the
dashboard from the toolbar and press the setup button, keeping the dashboard tab open. On
desktop browsers the setup button requests screen capture; when `getDisplayMedia` is
unavailable, such as in many mobile Chromium browsers, the content script reads the board
directly from the active chess tab's DOM instead and no screen-share prompt is needed. Maia
downloads its model once at runtime into browser Cache Storage with size and SHA-256
verification. Stockfish, ONNX Runtime Web and the board detector are bundled; no remote code
is loaded. See [docs/EXTENSION.md](docs/EXTENSION.md) for build, install, Safari signing
requirements, permissions and troubleshooting.

## Troubleshooting and logs

Open the help button in the header and choose **Diagnostics / logs**. The log
folder path and recent records are shown there. Common checks:

- Make sure the whole chessboard is visible and not covered by an overlay.
- Verify the selected color matches the side at the bottom of the board.
- On Linux Wayland, global shortcuts may need a compositor key binding; use the
  in-app buttons if global keys are unavailable.
- On Android, enable HxEgine touch control in Accessibility and allow screen
  sharing for the capture permission.

More notes live in [docs/ENGINE_CONFIG.md](docs/ENGINE_CONFIG.md) and
[docs/TESTING.md](docs/TESTING.md).

## Design

The interface uses a low-glare red-charcoal palette and a compact instrument
layout over the main-screen artwork. Tokens and rules are documented in
[docs/DESIGN.md](docs/DESIGN.md).

## License

MIT. See [LICENSE](LICENSE). Third-party notices are retained in the packaged
`licenses/` folder and `native/runtime/third_party/`.
