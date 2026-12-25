# Architecture and development

The repository root contains `app/` (Flutter and native runners), `native/` (Rust workspace), `tool/` (build/release helpers), `assets/` (model and artwork) and `packaging/` (Windows installer).

## Runtime flow

Rust owns a session and one serialized worker: in-memory capture → persistent ONNX detection → Stockfish analysis → fresh pre-input board check → native input → visual confirmation. Predicted positions remain separate from confirmed history. Cancellation/generation IDs prevent late work from committing after Stop or a settings change. Uncertain gestures are not automatically repeated.

The detector uses RGB Lanczos/letterbox preprocessing, validated output mappings and bounded crop/tile refinement. The exact model is checked by SHA-256. Frozen tensor, geometry, promotion and protocol fixtures cover regression behavior; their provenance is documented alongside the data.

Stockfish is a persistent UCI child with bounded handshake/search/stop waits, drained output/error streams and restart on the next request after failure. Exit sends `quit`, then kills/reaps an unresponsive child. Stop may retain a healthy engine for reuse. Desktop downloads are CPU-compatible, hash/architecture/UCI checked and cached; Android packages compatible PIE executables and network data.

Stockfish runs with `MultiPV=3`; each root move carries its engine score and a win probability derived from the UCI score. Maia human mode exposes its three likeliest moves with their model percentages. Both feed the snapshot's `analysis.candidates` and, on Android, `live.candidates` plus screen-space `live.arrows`. An idle live analysis worker samples the shared screen and publishes those arrows while lowering Stockfish to at most depth 12; it pauses whenever Play/Auto or an initialization operation owns the session. While Auto or Play owns the session, its own search streams candidate updates through `Progress::Live` so arrows stay live on the player's turn without sharing the engine lock. Waiting for the opponent, confirming a played move, Stop and Terminal clear the live hint, and turns are inferred from single-move placement diffs (castling, promotion and en passant included) when no confirmed history exists. The idle worker uses its own cancellation token and the session generation/settings key so late results cannot replace newer state.

## Platform boundaries

- Windows: GDI capture and SendInput, physical-pixel coordinates with monitor origin and scoped DPI context.
- Linux: native X11/XTEST or wlroots screencopy/virtual-pointer with `grim`. Portal control is unfinished. Keep the session's normal display environment.
- Android: Kotlin owns MediaProjection, accessibility gestures, foreground lifecycle and the movable overlay. JNI connects the process-owned Rust session; Flutter adopts that session across Activity recreation. Measured overlay bounds are masked and guarded against input intersections.

Flutter snapshots contain presentation state; Rust owns settings, readiness, analysis, confirmed history and game results. Dart/native buffers have paired allocation/free functions. See [the native runtime contract](../native/runtime/README.md) for commands and ABI details.

## Android controls

The full Flutter dashboard holds setup/settings. The accessibility service owns a movable 48 dp logo bubble and a 216 dp expanded panel with two action rows (Play / Auto / Stop, then Arrows / Exit) below metadata and status. Large text keeps the fixed button sizes readable inside the rows. Actions have at least 48 dp touch targets. Dragging or opening the dashboard pauses automation.

Controls respect system-bar/cutout bounds, remember edge/relative placement, and automatically park outside the detected board bounds shared by the runtime. The dashboard window and the visible overlay keep the screen awake (`FLAG_KEEP_SCREEN_ON`) so the Android inactivity timeout does not end screen sharing between Auto moves; manually locking or switching off the display still ends capture as required. The runtime masks measured overlay bounds, rejects any remaining covered board and gestures crossing the controls, and discards stale geometry after movement/rotation. Expanding/collapsing does not initiate a move. Notification controls provide another route to Stop/Exit. Physical cases and remaining device checks are recorded in the test guide.

Live arrows use a separate non-touchable, non-focusable overlay parked on the detected board rectangle, toggled by **Arrows on/off** in the panel or **Live move arrows** in the app. They are never added to the blocking-controls mask and receive no input, so clicks and drags pass through. Because MediaProjection also captures this overlay, the arrow bitmap is rendered locally at a fixed layer alpha, its sparse translucent pixels are sent to the Rust bridge before the window is shown, and the bridge unblends those known pixels from each new frame before detection. Registration clears the cached frame, requests a fresh capture and rejects frames until the compositor has settled; clearing the arrows likewise drops old frames so they cannot corrupt the next observation. No overlay uses `FLAG_SECURE`, because that made screen capture return empty frames on the test phone.

## Diagnostics

The help-menu diagnostics dialog shows system information, a board-calibration panel, session statistics and the bounded log tail. The calibration panel renders the latest captured frame as an at-most-360-pixel stored-deflate PNG with raw detector boxes, detected board bounds, Android overlay bounds and the last FEN/error, including frames whose detection or validation failed. Android overlay bounds are physical display pixels in full-display capture coordinates; desktop has no overlay. The Android overlay rectangle is masked in the RGB frame before detection; the preview keeps that masked frame and draws the measured overlay bounds over it so covered-board rejections are visible.

Session statistics count visually verified moves, average think time from `Analyzing board...` to the candidate analysis, detection retries, detection failures and capture losses for the current process. They reset on restart and are exposed in the same native snapshot as the calibration view. The preview stays in memory, is not written to logs, and remains well below the native 1 MiB response cap.

## Development guides

- [Installation and first launch](INSTALLING.md)
- [Build prerequisites and commands](BUILDING.md)
- [Tests and platform evidence](TESTING.md)
- [Engine configuration](ENGINE_CONFIG.md)
- [Version and release maintenance](RELEASING.md)
