# Stockfish configuration

Hash and Threads are the main settings for normal use. Analysis depth, move mode and capture delay remain app controls. Stockfish runs on the CPU; increasing thread count or memory does not guarantee faster end-to-end moves.

## Location and defaults

On desktop, put `engine_config.txt` beside the executable. Startup preserves existing files; new configs use 256 MB Hash and two threads. Android stores its config privately and creates 128 MB/two-thread defaults. Existing installations keep their values. Restart the app after editing; changing an active engine's configuration is not a UI feature.

The root [engine_config.txt](../engine_config.txt) is the desktop default template and is included directly by Rust, so the template and runtime defaults cannot drift.

```ini
# Leave CPU and memory available for capture, ONNX, the UI and the board/browser.
setoption name Threads value 2
setoption name Hash value 256
```

Hash is megabytes, not total application memory. Choose threads for the device's available CPU/thermal budget; phones can throttle under sustained load. Set Threads before Hash. Do not replace a tuned existing config just to copy these defaults.

## Maia and these settings

For play that feels human, choose **Maia** in the app rather than lowering Stockfish's `Skill Level` or `UCI_Elo`: Maia predicts the moves real players at a chosen rating make. These settings still apply in Maia mode, because Stockfish supplies the legal moves and the quick blunder check (depth 12 on desktop, 10 on Android). The target Elo accepts any whole number from 100 to 3500: drag the 400–2800 slider, step with `←` / `→`, or type an exact value in **Custom Elo** and press **Set**. The dashboard shows the exact entered rating; inside Maia-2 the model maps ratings below 1100 to its under-1100 band, 1100–1999 into 100-point bands, and 2000–3500 to its 2000+ band.

The app's **Human-like play** toggle is separate from Maia: it adds complexity-aware randomized think delay, occasional pauses, time-control timing profiles and varied pointer/touch trajectories on top of either engine. On Maia it can also vary move choice slightly within plausible options: the **Performance guard (IPR)** uses measured average centipawn loss to pull the effective rating toward the target, and the **strong-move streak guard** lowers it after a configured run of strong moves. A Stockfish blunder check still rejects large losses. Session rest settings can pause before a move after a configured number of finished games. All of these are timing/play-style controls, not a guarantee against site anti-cheat detection.

## Optional settings

| Setting | Purpose | Notes |
| --- | --- | --- |
| `Skill Level` | Weaker practice play, 0–20 | 20 is full strength; omitted by default |
| `UCI_LimitStrength` / `UCI_Elo` | Approximate strength targeting | Use the range advertised by your installed engine; disable limiting for full strength |
| `SyzygyPath` | Local endgame tablebases | Requires separately supplied tablebases and storage |
| `MultiPV` | Additional analysis lines | The app requests 3 root moves for live arrows and stockfish analysis; higher values add work. Only the primary line updates the app's main score |
| `UCI_Chess960` | Chess960 variant | Must remain false: this app currently supports standard chess |

Configuration accepts `setoption name ...` lines, blank lines and `#` comments. Arbitrary UCI commands, embedded control characters, oversized configs and malformed supported numeric settings are rejected. Unknown engine-specific options are passed to Stockfish; an option's presence here does not guarantee your engine supports it. The installed engine's `uci` response is authoritative.

Move Overhead is a clock-management setting; this app sends depth-based searches, so it is not a substitute for capture/verification delays. Evaluation networks are packaged with the selected engine; changing them is unnecessary for normal use.

See [Stockfish's upstream option definitions](https://github.com/official-stockfish/Stockfish/blob/master/src/engine.cpp) for engine option semantics. Model confidence and platform capture settings are separate from Stockfish options.
