# Architecture and development

The repository root contains `app/` (Flutter and native runners), `native/` (Rust workspace), `tool/` (build/release helpers), `assets/` (model and artwork) and `packaging/` (Windows installer).

## Runtime flow

Rust owns a session and one serialized worker: in-memory capture → persistent ONNX detection → Stockfish analysis → fresh pre-input board check → native input → visual confirmation. Predicted positions remain separate from confirmed history. Cancellation/generation IDs prevent late work from committing after Stop or a settings change. Uncertain gestures are not automatically repeated.

The detector uses RGB Lanczos/letterbox preprocessing, validated output mappings and bounded crop/tile refinement. The exact model is checked by SHA-256. Frozen tensor, geometry, promotion and protocol fixtures cover regression behavior; their provenance is documented alongside the data.

Stockfish is a persistent UCI child with bounded handshake/search/stop waits, drained output/error streams and restart on the next request after failure. Exit sends `quit`, then kills/reaps an unresponsive child. Stop may retain a healthy engine for reuse. Desktop downloads are CPU-compatible, hash/architecture/UCI checked and cached; Android packages compatible PIE executables and network data.

Stockfish runs with `MultiPV=3`; each root move carries its engine score and a win probability derived from the UCI score. Maia human mode exposes its three likeliest moves with their model percentages. Both feed the snapshot's `analysis.candidates` and, on Android, `live.candidates` plus screen-space `live.arrows`. An idle live analysis worker samples the shared screen and publishes those arrows while lowering Stockfish to at most depth 12; it pauses whenever Play/Auto or an initialization operation owns the session. While Auto or Play owns the session, its own search streams candidate updates through `Progress::Live` so arrows stay live on the player's turn without sharing the engine lock. Waiting for the opponent, confirming a played move, Stop and Terminal clear the live hint, and turns are inferred from single-move placement diffs (castling, promotion and en passant included) when no confirmed history exists. The idle worker uses its own cancellation token and the session generation/settings key so late results cannot replace newer state.

Arrow appearance is also session settings: `arrow_color` (normalized `#rrggbb`), `arrow_thickness` (0.6–2.0×), `arrow_opacity` (0.2–1.0), `arrow_style` (`solid`, `dashed` or `outline`) and `arrow_count` (1–3). The snapshot truncates `live.arrows` to `arrow_count` while keeping up to three `live.candidates`. Kotlin `ArrowOverlay` reads the same snapshot, caps candidate parsing, renders arrows with the chosen color/line style and reports each sparse pixel's combined alpha. The first candidate keeps the chosen arrow color; second and third candidates use fixed contrasting palette colors picked to stay far from the first and from each other, and each percentage label border matches its arrow color so candidates remain attributable. The overlay view is drawn at the same effective layer alpha sent to the bridge so removing arrows from captured frames stays stable.

Manual calibration is stored in `manual_board` (a normalized `[x, y, width, height]` rectangle), `manual_color` (`w`/`b`/`auto`) and `manual_fen`. `calibration::calibrated_boxes` replaces only the board box with the manual rectangle in captured-frame pixels, keeping automatic piece detections. `calibration::read_board` uses the corrected FEN only when automatic piece reading fails or yields no board; the FEN's active color is replaced by the color currently being played. When the model itself fails during capture, a configured corrected FEN plus a board rectangle (manual or detected) can still recover the observation and geometry. Configure validation is all-or-nothing, and changing any of these settings clears stale analysis/live hints.

Human-like play is the `humanize` toggle with `human_delay_min`/`human_delay_max` (0–15 s), `human_pause_chance` (0–1) and `human_variation` (0–1). When enabled, the controller waits a random think delay before input, sometimes adds a 1.0–3.5 s pause, and scales cursor jitter; Android input also varies drag/tap durations and inserts a curved control point into drag paths. When disabled, legacy fixed timings and full cursor jitter apply. Maia remains the move-choice model; human-like play only changes timing and input trajectory.

## Platform boundaries

- Windows: GDI capture and SendInput, physical-pixel coordinates with monitor origin and scoped DPI context.
- Linux: native X11/XTEST or wlroots screencopy/virtual-pointer with `grim`. Portal control is unfinished. Keep the session's normal display environment.
- Android: Kotlin owns MediaProjection, accessibility gestures, foreground lifecycle and the movable overlay. JNI connects the process-owned Rust session; Flutter adopts that session across Activity recreation. Measured overlay bounds are masked and guarded against input intersections.

Flutter snapshots contain presentation state; Rust owns settings, readiness, analysis, confirmed history and game results. Dart/native buffers have paired allocation/free functions. See [the native runtime contract](../native/runtime/README.md) for commands and ABI details.

## Android controls

The full Flutter dashboard holds setup/settings. The accessibility service owns a movable 48 dp logo bubble and a 216 dp expanded panel with two action rows (Play / Auto / Stop, then Arrows / Exit), two collapsible settings sections (**Arrow style** and **Human-like play**) below them, and metadata/status above. Each settings section shows a compact summary when collapsed and expands inline to candidate count, line style, sliders and color swatches (Android panel: seven presets; dashboard also offers a custom hex color) or the human-like toggle and sliders; only one section expands at a time and expansion state is remembered. Large text keeps the fixed button sizes readable inside the rows. Actions have at least 48 dp touch targets. Dragging or opening the dashboard pauses automation.

Controls respect system-bar/cutout bounds, remember edge/relative placement, and automatically park outside the detected board bounds shared by the runtime. The dashboard window and the visible overlay keep the screen awake (`FLAG_KEEP_SCREEN_ON`) so the Android inactivity timeout does not end screen sharing between Auto moves; manually locking or switching off the display still ends capture as required. The runtime masks measured overlay bounds, rejects any remaining covered board and gestures crossing the controls, and discards stale geometry after movement/rotation. Expanding/collapsing does not initiate a move. Notification controls provide another route to Stop/Exit. Physical cases and remaining device checks are recorded in the test guide.

Live arrows use a separate non-touchable, non-focusable overlay parked on the detected board rectangle, toggled by **Arrows on/off** in the panel or **Live move arrows** in the app. They are never added to the blocking-controls mask and receive no input, so clicks and drags pass through. Because MediaProjection also captures this overlay, the arrow bitmap is rendered locally at the chosen layer alpha, its sparse translucent pixels are sent to the Rust bridge before the window is shown, and the bridge unblends those known pixels from each new frame before detection. Registration clears the cached frame, requests a fresh capture and rejects frames until the compositor has settled; clearing the arrows likewise drops old frames so they cannot corrupt the next observation. No overlay uses `FLAG_SECURE`, because that made screen capture return empty frames on the test phone. **Arrow style** in the dashboard controls candidates, color (seven presets plus custom hex), line style, thickness and opacity.

The Flutter dashboard uses `app/assets/background.jpg` as `BoxFit.cover` artwork behind a flat `#171011` scrim and 86%-alpha surface cards; the compact setup window keeps a solid surface. **Human-like play** is available for both engines as an expansion tile with the think-delay range, occasional pause chance and variation sliders.

## Diagnostics

The help-menu diagnostics dialog shows system information, a board-calibration panel, session statistics and the bounded log tail. The calibration panel renders the latest captured frame as an at-most-360-pixel stored-deflate PNG with raw detector boxes, detected board bounds, Android overlay bounds and the last FEN/error, including frames whose detection or validation failed. Android overlay bounds are physical display pixels in full-display capture coordinates; desktop has no overlay. The Android overlay rectangle is masked in the RGB frame before detection; the preview keeps that masked frame and draws the measured overlay bounds over it so covered-board rejections are visible.

The same panel contains the **Manual calibration** expansion tile. Its board fields accept percent coordinates of the captured frame (X, Y, width, height), can copy the currently detected board with **Use detected**, and clamp/validate the rectangle before applying. The color segmented control stores the Auto fallback side (`White`, `Black` or `Auto`). The corrected FEN field validates and normalizes one full FEN (or placement only) before storing it; invalid values or out-of-range rectangles stay in the dialog as inline errors and do not change the session.

Session statistics count visually verified moves, average think time from `Analyzing board...` to the candidate analysis, detection retries, detection failures and capture losses for the current process. They reset on restart and are exposed in the same native snapshot as the calibration view. The preview stays in memory, is not written to logs, and remains well below the native 1 MiB response cap.

## Development guides

- [Installation and first launch](INSTALLING.md)
- [Build prerequisites and commands](BUILDING.md)
- [Tests and platform evidence](TESTING.md)
- [Engine configuration](ENGINE_CONFIG.md)
- [Version and release maintenance](RELEASING.md)
