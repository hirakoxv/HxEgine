# HxEgine design notes

## Direction

- **Product**: a compact control panel that runs beside the board during a game.
- **Character**: quiet, precise, low-glare.
- **World**: a tournament board under warm evening light; dark lacquer with
  oxidized red accents.
- **Signature**: the single red board-square glyph beside the HxEgine wordmark
  and on the status/setup highlights. Nothing else competes with state.
- **Main screen artwork**: the supplied dark-rose character illustration sits
  behind the dashboard (`app/assets/background.jpg`, `BoxFit.cover`) under a
  flat `#171011` scrim at 60% opacity. Cards stay translucent dark surfaces so
  the art remains visible without competing with controls; the compact setup
  window and its cards stay solid.

## Palette

| Role | Value | Use |
| --- | --- | --- |
| Background | `#171011` | App canvas, launch screen |
| Surface | `#211617` | Cards, dialogs |
| Surface raised | `#2A1B1C` | Nested readouts, status card |
| Surface high | `#342223` | Disabled fills, tracks |
| Border | `#4A2D2F` | Hairline card/dialog borders |
| Border strong | `#6A3A3B` | Outlined controls |
| Accent | `#C94A40` | Primary action, active slider/progress, brand mark |
| Accent pressed | `#B23E35` | Pressed primary action |
| Accent soft | `#F0A39A` | Text links and accent labels on dark |
| Text | `#F6EAE7` | Primary text |
| Text secondary | `#CDB6B2` | Supporting copy, labels |
| Text muted | `#A08884` | Meta, disabled text |
| Success | `#94C7A4` | Checkmate/game result and enabled touch state |
| Error | `#FFB4AB` | Errors and invalid position state |
| Warning | `#E8B56C` | Diagnostics warnings |

Contrast: primary action white on `#C94A40` is 4.6:1; body text on surface is
above 9:1; muted text on surface is about 5:1. Semantic colors are reserved for
state; the red accent is never used for errors.

## Layout and shape

- Spacing follows a 4px grid: 8, 12, 16, 20, 24.
- Controls use 10px radius, cards 14px, dialogs 16px, checkboxes 4px.
- Desktop target is a compact 380x520 window; Android uses the same single
  column with a floating overlay for in-game controls.
- No decorative gradients or glows on controls, cards or overlays. The main
  screen uses the supplied artwork behind its flat scrim; depth comes from
  surface steps and 1px hairlines.
- Motion is limited to control feedback, sliders and progress indicators.

## Typography

System UI face for labels and body copy, weights 500 and 600 with one hierarchy
step per level. Numeric readouts (timers, file sizes, depth/rating, update
version) use tabular figures or monospace so values do not jitter. No uppercase
tracked eyebrow labels, no gradient text, no italic emphasis.

## Components

- Color selection: Auto is the single filled accent action; White and Black are
  raised outlined choices.
- Engine block: segmented Stockfish/Maia switch, slider, tabular readout.
- Move status: raised card with a tonal icon tile and semantic accent, never
  emoji.
- Setup/progress: hairline card with accent progress bar and one secondary
  cancel/retry action.
- Arrow style and Human-like play: collapsed expansion tiles with a compact
  summary line (candidate count, line style, opacity; or delay range, pause and
  variation percentages) and in-place segmented controls, sliders and circular
  color swatches. The Android floating panel repeats the same collapsed
  summary rows and inline controls so both settings are reachable in-game;
  Custom color uses a validated hex dialog in the dashboard.
- Manual calibration: an expansion tile inside Diagnostics for frame-percent
  board bounds, fallback color and corrected FEN, with an inline error or
  confirmation line and Clear actions for each stored fallback.
- Update dialog and diagnostics: same surface, border and accent rules; the
  update dialog keeps its actions visible at large text sizes.

## Anti-references

- Green MI-green stock accent and generic dark-grey Material defaults
- Neon glow, glassmorphism, gradient buttons, emoji status labels
- Purple/blue "AI" gradients, pill overload, oversized display headings
