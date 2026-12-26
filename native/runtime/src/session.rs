//! Session ownership behind the Flutter/native boundary. Heavy work stays off Dart's UI isolate.
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
use crate::controller::{MoveOutcome, Progress};
use crate::{
    controller::KnownPosition,
    desktop::{Capture, CaptureBounds},
    engine::{Analysis, Candidate, EngineService, Score, Timeouts, MULTIPV},
    resources,
    vision::{BoardReader, OnnxPredictor},
};
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android",
    test
))]
use hxegine_core::board::fen_to_list;
use hxegine_core::{
    board::BoardGeometry,
    config::{
        ArrowStyle, MoveMode, Settings, TimeControl, MAX_ARROW_COUNT, MAX_ARROW_OPACITY,
        MAX_ARROW_THICKNESS, MAX_DEPTH, MAX_HUMAN_DELAY, MAX_REST_GAMES, MAX_REST_SECONDS,
        MAX_STREAK_GUARD, MIN_ARROW_COUNT, MIN_ARROW_OPACITY, MIN_ARROW_THICKNESS, MIN_DEPTH,
    },
    fen::normalize_manual_fen,
    notation::Move,
    state::GameState,
    Color,
};
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
use hxegine_core::{detection::bottom_color, fen::update_fen_castling_rights};
use serde_json::{json, Value};
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
use std::time::Duration;
use std::{
    path::PathBuf,
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::Instant,
};
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
static DESKTOP_INPUT_OWNER: Mutex<()> = Mutex::new(());

/// Live evaluation for the arrows overlay; the geometry is in captured-frame coordinates.
#[derive(Clone)]
struct LiveHint {
    fen: String,
    geometry: BoardGeometry,
    source: CaptureBounds,
    orientation: Color,
    depth: u32,
    score: Option<Score>,
    candidates: Vec<Candidate>,
}
fn candidate_json(candidate: &Candidate) -> Value {
    json!({"move": candidate.mv, "score": score(candidate.score), "probability": candidate.probability})
}
fn live_json(live: &LiveHint, arrow_count: usize) -> Value {
    let candidates: Vec<Value> = live
        .candidates
        .iter()
        .take(MULTIPV)
        .map(candidate_json)
        .collect();
    let arrows: Vec<Value> = live
        .candidates
        .iter()
        .take(MULTIPV.min(arrow_count))
        .filter_map(|candidate| {
            let mv = Move::parse(&candidate.mv).ok()?;
            let (from, to) = mv.indices(live.orientation);
            let start = live.geometry.center(from.0, from.1).ok()?;
            let end = live.geometry.center(to.0, to.1).ok()?;
            let start = live.source.input_point(start).ok()?;
            let end = live.source.input_point(end).ok()?;
            Some(json!({
                "move": candidate.mv,
                "probability": candidate.probability,
                "x1": start.x, "y1": start.y, "x2": end.x, "y2": end.y,
            }))
        })
        .collect();
    json!({
        "fen": live.fen,
        "orientation": live.orientation.fen(),
        "depth": live.depth,
        "score": score(live.score),
        "candidates": candidates,
        "arrows": arrows,
        "source": {
            "x": live.source.x,
            "y": live.source.y,
            "width": live.source.width,
            "height": live.source.height,
        },
        "board": board_json(live),
    })
}
fn board_json(live: &LiveHint) -> Value {
    let [left, top, right, bottom] =
        crate::telemetry::board_rect(live.geometry, live.source.width, live.source.height);
    json!({
        "x": live.source.x.saturating_add(left),
        "y": live.source.y.saturating_add(top),
        "width": right.saturating_sub(left),
        "height": bottom.saturating_sub(top),
    })
}
/// Tracks whose turn it is between sampled boards while arrows run without move history.
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android",
    test
))]
#[derive(Default)]
struct LiveTracker {
    placement: Option<String>,
    turn: Option<Color>,
    player: Option<Color>,
    /// Caches the last analyzed placement so unchanged boards skip a second search.
    analyzed: Option<String>,
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android",
    test
))]
impl LiveTracker {
    fn reset(&mut self) {
        *self = Self::default();
    }
    fn turn_for(&mut self, fen: &str, player: Color, known: Option<&KnownPosition>) -> Color {
        let placement = fen.split_whitespace().next().unwrap_or("").to_owned();
        let known_turn = known
            .filter(|known| known.fen.split_whitespace().next() == Some(placement.as_str()))
            .and_then(|known| known.fen.split_whitespace().nth(1))
            .and_then(|side| Color::parse(side).ok());
        let turn = if let Some(turn) = known_turn {
            turn
        } else {
            match (self.placement.as_deref(), self.turn, self.player) {
                (Some(previous), Some(turn), Some(last_player)) if last_player == player => {
                    if previous == placement {
                        turn
                    } else if single_move_by(previous, &placement, turn) {
                        opposite(turn)
                    } else {
                        // A fast opponent reply can advance two plies between samples;
                        // a single-move diff is the only evidence one ply was played.
                        turn
                    }
                }
                _ => player,
            }
        };
        self.placement = Some(placement);
        self.turn = Some(turn);
        self.player = Some(player);
        turn
    }
    fn already_analyzed(&self, fen: &str) -> bool {
        self.analyzed.as_deref() == fen.split_whitespace().next()
    }
    fn mark_analyzed(&mut self, fen: &str) {
        self.analyzed = Some(fen.split_whitespace().next().unwrap_or("").to_owned());
    }
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android",
    test
))]
fn opposite(color: Color) -> Color {
    if color == Color::White {
        Color::Black
    } else {
        Color::White
    }
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android",
    test
))]
fn same_side(piece: char, color: Color) -> bool {
    match color {
        Color::White => piece.is_ascii_uppercase(),
        Color::Black => piece.is_ascii_lowercase(),
    }
}
/// True when the placement change is exactly one move by `mover` (including castling,
/// promotion and en passant). Two plies by both sides normally change more squares.
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android",
    test
))]
fn single_move_by(previous: &str, current: &str, mover: Color) -> bool {
    let (Ok(before), Ok(after)) = (fen_to_list(previous), fen_to_list(current)) else {
        return false;
    };
    let diffs: Vec<usize> = (0..64).filter(|&i| before[i] != after[i]).collect();
    let moved = |piece: char| same_side(piece, mover);
    let king = if mover == Color::White { 'K' } else { 'k' };
    let rook = if mover == Color::White { 'R' } else { 'r' };
    let pawn = if mover == Color::White { 'P' } else { 'p' };
    match diffs.as_slice() {
        [first, second] => {
            let origin_of = |i: usize| before[i] != ' ' && after[i] == ' ' && moved(before[i]);
            let destination_of = |i: usize| after[i] != ' ' && moved(after[i]) && !moved(before[i]);
            // Diffs are sorted by square index, so either order can be the origin.
            let (origin, destination) = if origin_of(*first) && destination_of(*second) {
                (*first, *second)
            } else if origin_of(*second) && destination_of(*first) {
                (*second, *first)
            } else {
                return false;
            };
            if before[origin] == pawn {
                if after[destination] == pawn {
                    return true;
                }
                let promotion = match mover {
                    Color::White => "QRBN",
                    Color::Black => "qrbn",
                };
                promotion.contains(after[destination])
            } else {
                after[destination] == before[origin]
            }
        }
        [a, b, c] => {
            let squares = [*a, *b, *c];
            let enemy_pawn = if mover == Color::White { 'p' } else { 'P' };
            let find = |before_piece: char, after_piece: char| {
                squares
                    .iter()
                    .copied()
                    .find(|&i| before[i] == before_piece && after[i] == after_piece)
            };
            let (Some(origin), Some(destination), Some(captured)) =
                (find(pawn, ' '), find(' ', pawn), find(enemy_pawn, ' '))
            else {
                return false;
            };
            let (from_row, from_col) = (origin / 8, origin % 8);
            let (to_row, to_col) = (destination / 8, destination % 8);
            captured / 8 == from_row
                && captured % 8 == to_col
                && from_row.abs_diff(to_row) == 1
                && from_col.abs_diff(to_col) == 1
                && match mover {
                    Color::White => to_row + 1 == from_row,
                    Color::Black => to_row == from_row + 1,
                }
        }
        [_, _, _, _] => {
            let row = if mover == Color::White { 7 } else { 0 };
            let king_origin = row * 8 + 4;
            for (king_col, rook_from, rook_to) in [(6, 7, 5), (2, 0, 3)] {
                let king_destination = row * 8 + king_col;
                let rook_origin = row * 8 + rook_from;
                let rook_destination = row * 8 + rook_to;
                let mut squares = [king_origin, king_destination, rook_origin, rook_destination];
                squares.sort_unstable();
                if diffs.as_slice() == squares.as_slice() {
                    return before[king_origin] == king
                        && after[king_origin] == ' '
                        && before[king_destination] == ' '
                        && after[king_destination] == king
                        && before[rook_origin] == rook
                        && after[rook_origin] == ' '
                        && before[rook_destination] == ' '
                        && after[rook_destination] == rook;
                }
            }
            false
        }
        _ => false,
    }
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
#[derive(Clone, Copy, PartialEq)]
struct LiveKey {
    generation: u64,
    color: Option<Color>,
    auto_color: bool,
    human: bool,
    rating: u32,
    depth: u32,
    kingside: bool,
    queenside: bool,
    reset: u64,
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
fn live_key(s: &State, generation: u64) -> LiveKey {
    LiveKey {
        generation,
        color: s.game.color_indicator,
        auto_color: s.auto_color,
        human: s.human,
        rating: s.rating,
        depth: s.settings.depth,
        kingside: s.settings.kingside,
        queenside: s.settings.queenside,
        reset: s.live_reset,
    }
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
fn live_ready(s: &State) -> bool {
    !s.busy
        && s.engine_ready
        && s.capture_ready
        && s.game_result.is_none()
        && (s.game.color_indicator.is_some() || s.auto_color)
        && (!s.human || s.human_ready)
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
enum LiveOutcome {
    Hint(LiveHint),
    Unchanged,
    Skip,
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
const LIVE_INTERVAL: Duration = Duration::from_millis(650);
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
const LIVE_DEPTH_CAP: u32 = 12;
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
fn wait_for_rest(cancelled: &AtomicBool, seconds: f64) -> bool {
    let deadline = Instant::now() + std::time::Duration::from_secs_f64(seconds.max(0.0));
    while Instant::now() < deadline {
        if cancelled.load(Ordering::Acquire) {
            return false;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        thread::sleep(remaining.min(std::time::Duration::from_millis(25)));
    }
    !cancelled.load(Ordering::Acquire)
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
fn live_sleep(cancel: &AtomicBool, duration: Duration) {
    let deadline = Instant::now() + duration;
    while !cancel.load(Ordering::Acquire) {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        thread::sleep(remaining.min(Duration::from_millis(25)));
    }
}
struct State {
    settings: Settings,
    game: GameState,
    busy: bool,
    operation: Option<&'static str>,
    status: String,
    game_result: Option<&'static str>,
    engine_ready: bool,
    capture_ready: bool,
    analysis: Option<Analysis>,
    error: Option<String>,
    auto_mode: bool,
    /// Find the player's color from the board on the next Play or Auto.
    auto_color: bool,
    /// Realtime move arrows over the captured board (Android and desktop overlays).
    show_arrows: bool,
    /// Latest live evaluation of the captured board, separate from a move operation.
    live: Option<LiveHint>,
    /// Resets the live turn tracker when the user explicitly starts over.
    live_reset: u64,
    history_valid: bool,
    input_in_flight: bool,
    confirmed_source: Option<CaptureBounds>,
    download: Option<Value>,
    human: bool,
    rating: u32,
    human_ready: bool,
    human_missing: bool,
    human_path: Option<PathBuf>,
    think_started: Option<Instant>,
    /// Completed games since the last forced session break.
    games_since_break: u32,
}
impl Default for State {
    fn default() -> Self {
        Self {
            settings: Settings::default(),
            game: GameState::default(),
            busy: false,
            operation: None,
            status: "Choose your color".into(),
            game_result: None,
            engine_ready: false,
            capture_ready: false,
            analysis: None,
            error: None,
            auto_mode: false,
            auto_color: false,
            show_arrows: true,
            live: None,
            live_reset: 0,
            history_valid: false,
            input_in_flight: false,
            confirmed_source: None,
            download: None,
            human: false,
            rating: crate::maia::DEFAULT_RATING,
            human_ready: false,
            human_missing: false,
            human_path: None,
            think_started: None,
            games_since_break: 0,
        }
    }
}
pub struct Session {
    state: Mutex<State>,
    engine: Mutex<Option<EngineService>>,
    vision: Mutex<Option<BoardReader<OnnxPredictor>>>,
    maia: Mutex<Option<crate::maia::MaiaModel>>,
    human_tracker: Arc<Mutex<crate::human::HumanTracker>>,
    cancelled: AtomicBool,
    closed: AtomicBool,
    generation: AtomicU64,
    worker: Mutex<Option<JoinHandle<()>>>,
    live_worker: Mutex<Option<(Arc<AtomicBool>, JoinHandle<()>)>>,
}
impl Default for Session {
    fn default() -> Self {
        Self {
            state: Mutex::new(State::default()),
            engine: Mutex::new(None),
            vision: Mutex::new(None),
            maia: Mutex::new(None),
            human_tracker: Arc::new(Mutex::new(crate::human::HumanTracker::new(
                crate::maia::DEFAULT_RATING,
            ))),
            cancelled: AtomicBool::new(false),
            closed: AtomicBool::new(false),
            generation: AtomicU64::new(0),
            worker: Mutex::new(None),
            live_worker: Mutex::new(None),
        }
    }
}
fn lock<T>(value: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    value.lock().unwrap_or_else(|e| e.into_inner())
}
fn score(value: Option<Score>) -> Value {
    match value {
        Some(Score::Centipawns(n)) => json!({"kind":"cp","value":n}),
        Some(Score::Mate(n)) => json!({"kind":"mate","value":n}),
        None => Value::Null,
    }
}
fn known_position(state: &State) -> Option<KnownPosition> {
    if !state.history_valid || state.game.last_fen.is_empty() {
        return None;
    }
    Some(KnownPosition {
        fen: state.game.last_fen.clone(),
        geometry: state.game.geometry?,
        source: state.confirmed_source?,
    })
}
fn sync_castling(state: &mut State) {
    if let Some(color) = state.game.color_indicator {
        if !state.game.last_fen.is_empty() {
            let rights = state.game.last_fen.split_whitespace().nth(2).unwrap_or("-");
            let (king, queen) = if color == Color::White {
                ('K', 'Q')
            } else {
                ('k', 'q')
            };
            // Confirmed FEN retains lost rights even if the king or rook returns home.
            state.settings.kingside &= rights.contains(king);
            state.settings.queenside &= rights.contains(queen);
        }
    }
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
fn confirm(state: &mut State, position: KnownPosition) -> Result<(), String> {
    state.game.update_last_fen_for_color(&position.fen)?;
    state.game.last_fen = position.fen;
    sync_castling(state);
    state.game.geometry = Some(position.geometry);
    state.confirmed_source = Some(position.source);
    state.history_valid = true;
    state.input_in_flight = false;
    Ok(())
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
fn played(state: &mut State, outcome: MoveOutcome) -> Result<(), String> {
    if let Some(position) = outcome.position() {
        confirm(state, position)?;
        crate::telemetry::record_verified_move();
        let value = outcome.analysis.best_move.as_deref().unwrap_or("");
        state.status = if state.human {
            format!("Move Played: {value}")
        } else {
            format!("Best Move: {value}\nMove Played: {value}")
        };
        // A verified mate-in-one is checkmate; a negative mate score is still a future threat.
        if outcome.analysis.score == Some(Score::Mate(1)) {
            if state.game_result.is_none() {
                state.games_since_break = state.games_since_break.saturating_add(1);
            }
            state.game_result = Some("checkmate");
            state.status = format!("Checkmate!\nMove played: {value}");
        }
    } else {
        state.history_valid = false;
        let score = outcome
            .analysis
            .score
            .or_else(|| state.analysis.as_ref().and_then(|analysis| analysis.score));
        finish_game(state, score);
    }
    state.analysis = Some(outcome.analysis);
    Ok(())
}
fn finish_game(state: &mut State, score: Option<Score>) {
    if state.game_result.is_none() {
        state.games_since_break = state.games_since_break.saturating_add(1);
    }
    state.game_result = state.game_result.or(Some(match score {
        Some(Score::Mate(0 | 1)) => "checkmate",
        Some(Score::Centipawns(_)) => "stalemate",
        _ => "game_over",
    }));
    state.auto_mode = false;
    state.status = match state.game_result {
        Some("checkmate") => "Checkmate!",
        Some("stalemate") => "Draw by stalemate",
        _ => "Game over",
    }
    .into();
}
#[cfg(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
))]
fn move_failed(state: &mut State, error: &crate::controller::PlayError) {
    use crate::controller::PlayError;
    // EngineService restarts a failed process on the next request; this is not a setup failure.
    if state.input_in_flight
        || matches!(
            error,
            PlayError::GeometryChanged | PlayError::PositionChanged | PlayError::HistoryMismatch
        )
    {
        state.history_valid = false;
    }
}
impl Session {
    pub fn snapshot(&self) -> Value {
        let s = lock(&self.state);
        let tracker = lock(&self.human_tracker);
        let performance = json!({
            "moves": tracker.moves,
            "accuracy": (tracker.accuracy() * 1000.0).round() / 10.0,
            "blunders": tracker.blunders,
            "ipr": tracker.estimated_ipr().round(),
            "streak": tracker.strong_streak,
            "effective_elo": tracker
                .effective_elo(s.rating, s.settings.elo_guard, s.settings.streak_guard)
                .round(),
            "think_seconds": (tracker.think_seconds * 10.0).round() / 10.0,
        });
        json!({"depth":s.settings.depth,"delay":s.settings.screenshot_delay,
            "mode":if s.settings.move_mode==MoveMode::Drag {"drag"} else {"click"},
            "kingside":s.settings.kingside,"queenside":s.settings.queenside,
            "color":s.game.color_indicator.map(Color::fen),"auto_color":s.auto_color,"busy":s.busy,"operation":s.operation,"status":s.status,
            "game_result":s.game_result,
            "engine_ready":s.engine_ready,"capture_ready":s.capture_ready,"automation_ready":s.capture_ready && crate::desktop::SUPPORTED,
            "confirmed_fen":if s.game.last_fen.is_empty(){None}else{Some(&s.game.last_fen)},
            "auto_mode":s.auto_mode,"auto_available":s.game_result.is_none() && s.engine_ready && s.capture_ready && (s.game.color_indicator.is_some() || s.auto_color),
            "generation":self.generation.load(Ordering::Acquire),"error":s.error,
            "download":s.download,
            "engine":if s.human {"maia"} else {"stockfish"},"rating":s.rating,
            "human":{"ready":s.human_ready,"missing":s.human_missing,"path":s.human_path.as_ref().map(|p|p.to_string_lossy()),
                "url":crate::maia::MODEL_URL,"sha256":crate::maia::MODEL_SHA256,"size":crate::maia::MODEL_SIZE},
            "show_arrows":s.show_arrows,
            "manual_board":s.settings.manual_board,
            "manual_color":s.settings.manual_color.map(Color::fen),
            "manual_fen":s.settings.manual_fen,
            "arrow_color":s.settings.arrow_color,
            "arrow_thickness":s.settings.arrow_thickness,
            "arrow_opacity":s.settings.arrow_opacity,
            "arrow_style":s.settings.arrow_style.name(),
            "arrow_count":s.settings.arrow_count,
            "humanize":s.settings.humanize,
            "human_delay_min":s.settings.human_delay_min,
            "human_delay_max":s.settings.human_delay_max,
            "human_pause_chance":s.settings.human_pause_chance,
            "human_variation":s.settings.human_variation,
            "elo_guard":s.settings.elo_guard,
            "time_control":s.settings.time_control.name(),
            "streak_guard":s.settings.streak_guard,
            "rest_after_games":s.settings.rest_after_games,
            "rest_seconds":s.settings.rest_seconds,
            "performance":performance,
            "live":s.live.as_ref().map(|live| live_json(live, s.settings.arrow_count as usize)),
            "analysis":s.analysis.as_ref().map(|a|json!({"best_move":a.best_move,"updated_fen":a.updated_fen,"depth":a.depth,"score":score(a.score),"stopped":a.stopped,"candidates":a.candidates.iter().take(MULTIPV).map(candidate_json).collect::<Vec<_>>()}))})
    }
    /// Maia's model takes roughly 100-200 MB; free it while Stockfish is selected. Switching
    /// back reloads it from disk in well under a second, with no download.
    fn unload_unused_maia(&self, state: &mut State) {
        if state.human {
            return;
        }
        // try_lock: a running move holds the model; the operation's end retries.
        if let Ok(mut model) = self.maia.try_lock() {
            if model.take().is_some() {
                log::info!(target:"maia", "Freed Maia while Stockfish is selected");
            }
            state.human_ready = false;
        }
    }
    pub fn configure(&self, args: &Value) -> Result<(), String> {
        let mut s = lock(&self.state);
        if self.closed.load(Ordering::Acquire) {
            return Err("Session is closed".into());
        }
        let mut settings = s.settings.clone();
        let mut color = s.game.color_indicator;
        let mut auto_color = s.auto_color;
        let mut human = s.human;
        let mut rating = s.rating;
        if let Some(value) = args.get("engine") {
            human = match value.as_str() {
                Some("maia") => true,
                Some("stockfish") => false,
                _ => return Err("Expected stockfish or maia engine".into()),
            };
        }
        if let Some(value) = args.get("rating") {
            rating = value
                .as_u64()
                .filter(|n| {
                    (u64::from(crate::maia::MIN_RATING)..=u64::from(crate::maia::MAX_RATING))
                        .contains(n)
                })
                .ok_or_else(|| {
                    format!(
                        "Rating must be a whole number from {} to {}",
                        crate::maia::MIN_RATING,
                        crate::maia::MAX_RATING
                    )
                })? as u32;
        }
        if let Some(value) = args.get("depth") {
            settings.depth = value
                .as_u64()
                .filter(|n| (u64::from(MIN_DEPTH)..=u64::from(MAX_DEPTH)).contains(n))
                .ok_or_else(|| format!("Depth must be between {MIN_DEPTH} and {MAX_DEPTH}"))?
                as u32;
        }
        if let Some(value) = args.get("delay") {
            settings.screenshot_delay = value
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=1.0).contains(n))
                .ok_or("Delay must be between 0 and 1")?;
        }
        if let Some(value) = args.get("mode") {
            settings.move_mode = match value.as_str() {
                Some("drag") => MoveMode::Drag,
                Some("click") => MoveMode::Click,
                _ => return Err("Expected drag or click mode".into()),
            };
        }
        if let Some(value) = args.get("kingside") {
            settings.kingside = value.as_bool().ok_or("Expected kingside boolean")?;
        }
        if let Some(value) = args.get("queenside") {
            settings.queenside = value.as_bool().ok_or("Expected queenside boolean")?;
        }
        if let Some(value) = args.get("manual_board") {
            settings.manual_board = if value.is_null() {
                None
            } else {
                let rect = value
                    .as_array()
                    .filter(|values| values.len() == 4)
                    .ok_or("Manual board must be [x, y, width, height]")?;
                let values: Vec<f64> = rect
                    .iter()
                    .map(|v| v.as_f64().filter(|n| n.is_finite()))
                    .collect::<Option<Vec<_>>>()
                    .ok_or("Manual board must be [x, y, width, height]")?;
                let [x, y, width, height] = [values[0], values[1], values[2], values[3]];
                if x < 0.0
                    || y < 0.0
                    || width <= 0.0
                    || height <= 0.0
                    || x + width > 1.0001
                    || y + height > 1.0001
                {
                    return Err(
                        "Manual board must be a positive rectangle inside the captured frame"
                            .into(),
                    );
                }
                Some([x, y, width, height])
            };
        }
        if let Some(value) = args.get("manual_color") {
            settings.manual_color = if value.is_null() {
                None
            } else {
                match value.as_str() {
                    Some("auto") => None,
                    Some(text) => Some(Color::parse(text)?),
                    None => return Err("Expected manual color w, b, auto or null".into()),
                }
            };
        }
        if let Some(value) = args.get("manual_fen") {
            settings.manual_fen = if value.is_null() {
                None
            } else {
                let text = value.as_str().ok_or("Expected manual FEN string")?;
                if text.trim().is_empty() {
                    None
                } else {
                    Some(normalize_manual_fen(text)?)
                }
            };
        }
        if let Some(value) = args.get("arrow_color") {
            let text = value.as_str().ok_or("Expected arrow color hex")?.trim();
            let hex = text.strip_prefix('#').unwrap_or(text);
            if hex.len() != 6 || !hex.chars().all(|ch| ch.is_ascii_hexdigit()) {
                return Err("Arrow color must be a six-digit hex color".into());
            }
            settings.arrow_color = format!("#{}", hex.to_ascii_lowercase());
        }
        if let Some(value) = args.get("arrow_thickness") {
            settings.arrow_thickness = value
                .as_f64()
                .filter(|n| {
                    n.is_finite() && (MIN_ARROW_THICKNESS..=MAX_ARROW_THICKNESS).contains(n)
                })
                .ok_or("Arrow thickness must be between 0.6 and 2")?;
        }
        if let Some(value) = args.get("arrow_opacity") {
            settings.arrow_opacity = value
                .as_f64()
                .filter(|n| n.is_finite() && (MIN_ARROW_OPACITY..=MAX_ARROW_OPACITY).contains(n))
                .ok_or("Arrow opacity must be between 0.2 and 1")?;
        }
        if let Some(value) = args.get("arrow_style") {
            settings.arrow_style = ArrowStyle::parse(
                value
                    .as_str()
                    .ok_or("Expected solid, dashed or outline arrow style")?,
            )?;
        }
        if let Some(value) = args.get("arrow_count") {
            settings.arrow_count = value
                .as_u64()
                .filter(|n| (u64::from(MIN_ARROW_COUNT)..=u64::from(MAX_ARROW_COUNT)).contains(n))
                .ok_or("Arrow count must be between 1 and 3")?
                as u32;
        }
        if let Some(value) = args.get("humanize") {
            settings.humanize = value.as_bool().ok_or("Expected humanize boolean")?;
        }
        if let Some(value) = args.get("human_delay_min") {
            settings.human_delay_min = value
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=MAX_HUMAN_DELAY).contains(n))
                .ok_or("Human delay must be between 0 and 15 seconds")?;
        }
        if let Some(value) = args.get("human_delay_max") {
            settings.human_delay_max = value
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=MAX_HUMAN_DELAY).contains(n))
                .ok_or("Human delay must be between 0 and 15 seconds")?;
        }
        if settings.human_delay_min > settings.human_delay_max {
            return Err("Minimum human delay cannot exceed maximum human delay".into());
        }
        if let Some(value) = args.get("human_pause_chance") {
            settings.human_pause_chance = value
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=1.0).contains(n))
                .ok_or("Human pause chance must be between 0 and 1")?;
        }
        if let Some(value) = args.get("human_variation") {
            settings.human_variation = value
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=1.0).contains(n))
                .ok_or("Human variation must be between 0 and 1")?;
        }
        if let Some(value) = args.get("elo_guard") {
            settings.elo_guard = value.as_bool().ok_or("Expected elo_guard boolean")?;
        }
        if let Some(value) = args.get("time_control") {
            settings.time_control = TimeControl::parse(
                value
                    .as_str()
                    .ok_or("Expected bullet, blitz, rapid or classical time control")?,
            )?;
        }
        if let Some(value) = args.get("streak_guard") {
            settings.streak_guard = value
                .as_u64()
                .filter(|n| (0..=u64::from(MAX_STREAK_GUARD)).contains(n))
                .ok_or("Streak guard must be between 0 and 20 moves")?
                as u32;
        }
        if let Some(value) = args.get("rest_after_games") {
            settings.rest_after_games = value
                .as_u64()
                .filter(|n| (0..=u64::from(MAX_REST_GAMES)).contains(n))
                .ok_or("Rest after games must be between 0 and 50")?
                as u32;
        }
        if let Some(value) = args.get("rest_seconds") {
            settings.rest_seconds = value
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=MAX_REST_SECONDS).contains(n))
                .ok_or("Rest seconds must be between 0 and 120")?;
        }
        let starts_over = args.get("color").is_some();
        if let Some(value) = args.get("color") {
            // "auto" also starts over, so New game finds the color again.
            auto_color = value.as_str() == Some("auto");
            color = if value.is_null() || auto_color {
                None
            } else {
                Some(Color::parse(
                    value.as_str().ok_or("Expected color w, b or auto")?,
                )?)
            };
        }
        if color != s.game.color_indicator
            || auto_color != s.auto_color
            || settings != s.settings
            || human != s.human
            || rating != s.rating
        {
            s.auto_mode = false;
            if s.input_in_flight {
                s.history_valid = false;
            }
            // Startup services are independent of the selected side/settings.
            if !s
                .operation
                .is_some_and(|name| name.starts_with("initialize"))
            {
                self.generation.fetch_add(1, Ordering::AcqRel);
                self.cancel();
            }
            s.analysis = None;
            s.live = None;
        }
        if starts_over {
            s.live_reset = s.live_reset.wrapping_add(1);
            s.live = None;
        }
        if color != s.game.color_indicator {
            s.game_result = None;
            s.game.last_fen.clear();
            s.game.last_fen_by_color = [None, None];
            s.game.geometry = None;
            s.history_valid = false;
            s.confirmed_source = None;
        }
        let reset_tracker = rating != s.rating || color != s.game.color_indicator;
        s.settings = settings;
        s.human = human;
        s.rating = rating;
        if reset_tracker {
            lock(&self.human_tracker).reset(rating);
        }
        self.unload_unused_maia(&mut s);
        s.error = None;
        s.game.color_indicator = color;
        s.auto_color = auto_color;
        sync_castling(&mut s);
        s.game.move_mode = s.settings.move_mode;
        if !s.busy {
            s.status = match color {
                Some(Color::White) => "Playing as White",
                Some(Color::Black) => "Playing as Black",
                None if auto_color => "Your color is found from the board when you press Play",
                None => "Choose your color",
            }
            .into();
        }
        Ok(())
    }
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        #[cfg(target_os = "android")]
        crate::android::bridge().cancel_pending();
    }
    pub fn stop(&self) {
        let mut s = lock(&self.state);
        self.cancel();
        self.generation.fetch_add(1, Ordering::AcqRel);
        s.auto_mode = false;
        s.live = None;
        if s.input_in_flight {
            s.history_valid = false;
        }
        s.status = if s.busy { "Stopping..." } else { "Stopped" }.into();
    }
    pub fn capture_lost(&self, reason: &str) {
        log::warn!(target:"capture","Capture lost: {reason}");
        crate::telemetry::record_capture_loss();
        self.stop();
        {
            let mut s = lock(&self.state);
            s.capture_ready = false;
            s.history_valid = false;
            s.live = None;
            s.status = "Capture stopped; reconnect to continue".into();
            s.error = Some(reason.chars().take(512).collect());
        }
        #[cfg(any(
            windows,
            target_os = "linux",
            target_os = "macos",
            target_os = "android"
        ))]
        self.interrupt_live_worker();
    }
    fn launch(
        self: &Arc<Self>,
        operation: &'static str,
        task: impl FnOnce(&Arc<Self>, u64) -> Result<(), String> + Send + 'static,
    ) -> Result<(), String> {
        let mut slot = lock(&self.worker);
        let id;
        {
            let mut state = lock(&self.state);
            if self.closed.load(Ordering::Acquire) {
                return Err("Session is closed".into());
            }
            if state.busy {
                return Err("A native operation is already running".into());
            }
            state.busy = true;
            state.auto_mode = operation == "auto";
            state.input_in_flight = false;
            state.operation = Some(operation);
            state.error = None;
            state.download = None;
            state.live = None;
            self.cancelled.store(false, Ordering::Release);
            id = self.generation.fetch_add(1, Ordering::AcqRel) + 1;
        }
        if let Some(old) = slot.take() {
            let _ = old.join();
        }
        #[cfg(any(
            windows,
            target_os = "linux",
            target_os = "macos",
            target_os = "android"
        ))]
        self.interrupt_live_worker();
        let session = self.clone();
        log::info!(target:"session","Starting {operation} generation {id}");
        match thread::Builder::new()
            .name("hxegine-session".into())
            .spawn(move || {
                let started=std::time::Instant::now();
                let result =
                    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| task(&session, id)))
                        .unwrap_or_else(|_| Err("Native operation panicked".into()));
                let mut state = lock(&session.state);
                // A switch to Stockfish during this operation could not free Maia while
                // the operation held it; free it now.
                session.unload_unused_maia(&mut state);
                if session.generation.load(Ordering::Acquire) == id {
                    if let Err(error) = result {
                        log::error!(target:"session","{operation} generation {id} failed: {error}");
                        state.status = error.clone();
                        state.error = Some(error);
                    }
                } else {
                    state.status = "Stopped".into();
                }
                // A finished or failed operation must not leave its last search arrows
                // behind; the idle live worker (Android) can publish fresh hints again.
                state.live = None;
                state.busy = false;
                state.think_started = None;
                log::info!(target:"session","{operation} generation {id} ended after {:?}: {}",started.elapsed(),state.status);
                state.auto_mode = false;
                if state.input_in_flight {
                    state.history_valid = false;
                    state.input_in_flight = false;
                }
                state.operation = None;
                drop(state);
                #[cfg(any(
                    windows,
                    target_os = "linux",
                    target_os = "macos",
                    target_os = "android"
                ))]
                session.ensure_live_worker();
            }) {
            Ok(worker) => {
                *slot = Some(worker);
                Ok(())
            }
            Err(error) => {
                let mut state = lock(&self.state);
                state.busy = false;
                state.auto_mode = false;
                state.operation = None;
                drop(state);
                #[cfg(any(
                    windows,
                    target_os = "linux",
                    target_os = "macos",
                    target_os = "android"
                ))]
                self.ensure_live_worker();
                Err(error.to_string())
            }
        }
    }
    pub fn initialize_engine(self: &Arc<Self>, args: &Value) -> Result<(), String> {
        self.initialize(args, false)
    }
    pub fn initialize(self: &Arc<Self>, args: &Value, with_capture: bool) -> Result<(), String> {
        let path = args
            .get("engine_path")
            .map(|v| v.as_str().map(PathBuf::from).ok_or("Expected engine path"))
            .transpose()?;
        let config = args
            .get("config_path")
            .map(|v| v.as_str().map(PathBuf::from).ok_or("Expected config path"))
            .transpose()?;
        let fallback = args
            .get("fallback_engine_path")
            .map(|v| {
                v.as_str()
                    .map(PathBuf::from)
                    .ok_or("Expected fallback engine path")
            })
            .transpose()?;
        let working_directory = args
            .get("engine_working_directory")
            .map(|v| {
                v.as_str()
                    .map(PathBuf::from)
                    .ok_or("Expected engine working directory")
            })
            .transpose()?;
        if working_directory.as_ref().is_some_and(|p| !p.is_absolute()) {
            return Err("Engine working directory must be absolute".into());
        }
        let args = args.clone();
        self.launch(
            if with_capture {
                "initialize"
            } else {
                "initialize_engine"
            },
            move |session, id| {
                let config = config
                    .map(Ok)
                    .unwrap_or_else(resources::default_config_path)
                    .map_err(|e| e.to_string())?;
                let options = resources::load_options(&config).map_err(|e| e.to_string())?;
                let path = match path {
                    Some(path) => path,
                    None => crate::installer::ensure_stockfish(&session.cancelled, |progress| {
                        let mut state = lock(&session.state);
                        if session.generation.load(Ordering::Acquire) == id {
                            state.status = progress["stage"]
                                .as_str()
                                .unwrap_or("Preparing engine")
                                .into();
                            state.download = Some(progress);
                        }
                    })?,
                };
                if session.cancelled.load(Ordering::Acquire) {
                    return Err("Engine setup cancelled".into());
                }
                {
                    let mut state = lock(&session.state);
                    if session.generation.load(Ordering::Acquire) != id {
                        return Ok(());
                    }
                    state.status = "Initializing Stockfish...".into();
                    state.engine_ready = false;
                }
                let old = lock(&session.engine).take();
                drop(old);
                let start = |path: &std::path::Path| -> Result<EngineService, String> {
                    let mut command=Command::new(path);
                    if let Some(directory)=&working_directory { command.current_dir(directory); }
                    let mut engine=EngineService::new(command,options.clone(),Timeouts::default()).map_err(|e|e.to_string())?;
                    engine.initialize(&session.cancelled).map_err(|e|e.to_string())?;
                    Ok(engine)
                };
                let engine=match start(&path) {
                    Ok(engine)=>engine,
                    Err(error)=> {
                        if session.cancelled.load(Ordering::Acquire) { return Err("Engine setup cancelled".into()); }
                        match fallback.filter(|p|p!=&path) {
                            Some(fallback)=> {
                                log::warn!(target:"setup","Optimized engine startup failed: {error}; trying {}",fallback.display());
                                start(&fallback).map_err(|e|format!("Engine startup failed: {error}; baseline fallback: {e}"))?
                            },
                            None=>return Err(error),
                        }
                    }
                };
                {
                    let mut state = lock(&session.state);
                    if session.generation.load(Ordering::Acquire) != id {
                        return Ok(());
                    }
                    *lock(&session.engine) = Some(engine);
                    state.engine_ready = true;
                    state.status = "Stockfish ready".into();
                    state.download = None;
                }
                #[cfg(any(
                    windows,
                    target_os = "linux",
                    target_os = "macos",
                    target_os = "android"
                ))]
                session.ensure_live_worker();
                if with_capture {
                    session.load_capture(id, &args)?;
                }
                Ok(())
            },
        )
    }
    fn load_capture(self: &Arc<Self>, id: u64, args: &Value) -> Result<(), String> {
        {
            let mut state = lock(&self.state);
            if self.generation.load(Ordering::Acquire) != id {
                return Ok(());
            }
            state.capture_ready = false;
            state.live = None;
            state.status = "Initializing board detection...".into();
        }
        *lock(&self.vision) = None;
        let path = |key| -> Result<Option<&str>, String> {
            args.get(key)
                .map(|v| v.as_str().ok_or_else(|| format!("Expected {key} string")))
                .transpose()
        };
        let (model, runtime) = resources::vision_paths(path("model_path")?, path("runtime_path")?)
            .map_err(|e| e.to_string())?;
        let reader = BoardReader::new(OnnxPredictor::load(&model, &runtime)?);
        #[cfg(any(
            windows,
            target_os = "linux",
            target_os = "macos",
            target_os = "android"
        ))]
        {
            let (mut capture, _input) = crate::desktop::open()?;
            capture.capture()?;
        }
        if !crate::desktop::SUPPORTED {
            return Err("Native capture/input for this platform is not connected yet".into());
        }
        let mut state = lock(&self.state);
        if self.generation.load(Ordering::Acquire) != id {
            return Ok(());
        }
        *lock(&self.vision) = Some(reader);
        state.capture_ready = true;
        state.status = "Ready to play".into();
        drop(state);
        #[cfg(any(
            windows,
            target_os = "linux",
            target_os = "macos",
            target_os = "android"
        ))]
        self.ensure_live_worker();
        Ok(())
    }
    /// Stops an in-flight live sample before a Play/Auto/initialization operation takes over.
    #[cfg(any(
        windows,
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    ))]
    fn interrupt_live_worker(&self) {
        if let Some((cancel, worker)) = lock(&self.live_worker).take() {
            cancel.store(true, Ordering::Release);
            drop(worker);
        }
    }
    /// Realtime arrows use a separate worker from move execution; it only reads the display.
    #[cfg(any(
        windows,
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    ))]
    fn ensure_live_worker(self: &Arc<Self>) {
        let mut slot = lock(&self.live_worker);
        if let Some((cancel, worker)) = slot.as_ref() {
            if !worker.is_finished() && !cancel.load(Ordering::Acquire) {
                return;
            }
        }
        if let Some((cancel, _worker)) = slot.take() {
            // The previous worker was already cancelled; it exits on its own without
            // touching state. A fresh worker starts with its own cancellation token.
            cancel.store(true, Ordering::Release);
        }
        if self.closed.load(Ordering::Acquire) || !lock(&self.state).show_arrows {
            return;
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let session = self.clone();
        let thread_cancel = cancel.clone();
        match thread::Builder::new()
            .name("hxegine-live".into())
            .spawn(move || session.live_loop(thread_cancel))
        {
            Ok(worker) => *slot = Some((cancel, worker)),
            Err(error) => log::warn!(target:"live", "Cannot start live analysis: {error}"),
        }
    }
    pub fn set_arrows(self: &Arc<Self>, enabled: bool) -> Result<(), String> {
        if self.closed.load(Ordering::Acquire) {
            return Err("Session is closed".into());
        }
        {
            let mut state = lock(&self.state);
            state.show_arrows = enabled;
            if !enabled {
                state.live = None;
            }
        }
        if !enabled {
            if let Some((cancel, worker)) = lock(&self.live_worker).take() {
                cancel.store(true, Ordering::Release);
                // Do not join on the caller's thread: the worker stops on its own after
                // cancelling any in-flight search. A later enable uses its own token.
                drop(worker);
            }
        } else {
            #[cfg(any(
                windows,
                target_os = "linux",
                target_os = "macos",
                target_os = "android"
            ))]
            self.ensure_live_worker();
        }
        Ok(())
    }
    #[cfg(any(
        windows,
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    ))]
    fn live_loop(self: &Arc<Self>, cancel: Arc<AtomicBool>) {
        let mut tracker = LiveTracker::default();
        let mut key: Option<LiveKey> = None;
        loop {
            if cancel.load(Ordering::Acquire) || self.closed.load(Ordering::Acquire) {
                break;
            }
            let (enabled, ready, next_key, known, has_live) = {
                let generation = self.generation.load(Ordering::Acquire);
                let mut s = lock(&self.state);
                // A switch to Stockfish could not free Maia while this worker held it.
                self.unload_unused_maia(&mut s);
                (
                    s.show_arrows,
                    live_ready(&s),
                    live_key(&s, generation),
                    known_position(&s),
                    s.live.is_some(),
                )
            };
            if !enabled {
                break;
            }
            if !ready {
                live_sleep(&cancel, Duration::from_millis(180));
                continue;
            }
            if key.as_ref() != Some(&next_key) {
                tracker.reset();
                key = Some(next_key);
            }
            if !has_live {
                tracker.analyzed = None;
            }
            match self.live_sample(&cancel, &mut tracker, known.as_ref()) {
                Ok(LiveOutcome::Hint(hint)) => {
                    let mut s = lock(&self.state);
                    let generation = self.generation.load(Ordering::Acquire);
                    if !cancel.load(Ordering::Acquire)
                        && !self.closed.load(Ordering::Acquire)
                        && s.show_arrows
                        && live_ready(&s)
                        && live_key(&s, generation) == next_key
                    {
                        s.live = Some(hint);
                    }
                }
                Ok(LiveOutcome::Unchanged) => {}
                Ok(LiveOutcome::Skip) => {
                    live_sleep(&cancel, Duration::from_millis(120));
                    continue;
                }
                Err(error) => {
                    log::debug!(target:"live", "Live analysis skipped: {error}");
                    {
                        let mut s = lock(&self.state);
                        let generation = self.generation.load(Ordering::Acquire);
                        if !cancel.load(Ordering::Acquire)
                            && !self.closed.load(Ordering::Acquire)
                            && s.show_arrows
                            && live_key(&s, generation) == next_key
                        {
                            s.live = None;
                        }
                    }
                    live_sleep(&cancel, Duration::from_millis(350));
                    continue;
                }
            }
            live_sleep(&cancel, LIVE_INTERVAL);
        }
    }
    #[cfg(any(
        windows,
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    ))]
    fn live_sample(
        &self,
        cancel: &AtomicBool,
        tracker: &mut LiveTracker,
        known: Option<&KnownPosition>,
    ) -> Result<LiveOutcome, String> {
        let (color, auto_color, settings, human, rating) = {
            let s = lock(&self.state);
            if self.closed.load(Ordering::Acquire) || !s.show_arrows || !live_ready(&s) {
                return Ok(LiveOutcome::Skip);
            }
            (
                s.game.color_indicator,
                s.auto_color,
                s.settings.clone(),
                s.human,
                s.rating,
            )
        };
        let mut vision = match self.vision.try_lock() {
            Ok(vision) => vision,
            Err(_) => return Ok(LiveOutcome::Skip),
        };
        let Some(reader) = vision.as_mut() else {
            return Ok(LiveOutcome::Skip);
        };
        let (mut capture, _input) = crate::desktop::open()?;
        let raw = crate::desktop::capture_positions(&mut capture, reader, true, &settings, cancel)?;
        // Release the predictor before engine analysis so Play/Auto only waits for inference,
        // not for the realtime search as well.
        drop(vision);
        if cancel.load(Ordering::Acquire) {
            return Ok(LiveOutcome::Skip);
        }
        let boxes = crate::calibration::calibrated_boxes(&raw, &settings);
        let orientation = match (auto_color, settings.manual_color, color) {
            (true, Some(manual), _) => manual,
            // Auto follows the side at the bottom even when the existing game stored a color.
            (true, None, _) => match bottom_color(&boxes)? {
                Some(color) => color,
                None => return Ok(LiveOutcome::Skip),
            },
            (false, _, Some(color)) => color,
            (false, _, None) => return Ok(LiveOutcome::Skip),
        };
        let Some(board) = crate::calibration::read_board(orientation, &boxes, &settings)? else {
            return Ok(LiveOutcome::Skip);
        };
        capture.validate_board(board.geometry)?;
        let turn = tracker.turn_for(&board.fen, orientation, known);
        if turn != orientation {
            tracker.analyzed = None;
            return Ok(LiveOutcome::Hint(LiveHint {
                fen: board.fen,
                geometry: board.geometry,
                source: raw.source,
                orientation,
                depth: 0,
                score: None,
                candidates: Vec::new(),
            }));
        }
        let fen = update_fen_castling_rights(
            orientation,
            settings.kingside,
            settings.queenside,
            &board.fen,
        )?;
        if tracker.already_analyzed(&fen) {
            return Ok(LiveOutcome::Unchanged);
        }
        if lock(&self.state).busy {
            return Ok(LiveOutcome::Skip);
        }
        let (depth, score_value, candidates) = if human {
            let mut engine = match self.engine.try_lock() {
                Ok(engine) => engine,
                Err(_) => return Ok(LiveOutcome::Skip),
            };
            let engine = engine.as_mut().ok_or("Engine is unavailable")?;
            let legal = engine
                .legal_moves(&fen, cancel)
                .map_err(|e| e.to_string())?;
            if legal.is_empty() {
                tracker.mark_analyzed(&fen);
                return Ok(LiveOutcome::Hint(LiveHint {
                    fen,
                    geometry: board.geometry,
                    source: raw.source,
                    orientation,
                    depth: 0,
                    score: None,
                    candidates: Vec::new(),
                }));
            }
            let mut maia = match self.maia.try_lock() {
                Ok(maia) => maia,
                Err(_) => return Ok(LiveOutcome::Skip),
            };
            let model = maia.as_mut().ok_or("Maia model is unavailable")?;
            let prediction = model.predict(&fen, &legal, rating, rating)?;
            let candidates = prediction
                .odds
                .iter()
                .take(MULTIPV)
                .map(|(mv, p)| Candidate {
                    mv: mv.clone(),
                    score: None,
                    probability: (p * 100.0).round().clamp(0.0, 100.0) as u8,
                })
                .collect();
            (0, None, candidates)
        } else {
            let mut engine = match self.engine.try_lock() {
                Ok(engine) => engine,
                Err(_) => return Ok(LiveOutcome::Skip),
            };
            let engine = engine.as_mut().ok_or("Engine is unavailable")?;
            let depth = settings.depth.clamp(1, LIVE_DEPTH_CAP);
            let analysis = engine
                .get_best_move(depth, &fen, cancel, |_, _| {})
                .map_err(|e| e.to_string())?;
            let mut candidates = analysis.candidates;
            if candidates.is_empty() {
                if let Some(mv) = analysis.best_move {
                    candidates.push(Candidate {
                        mv,
                        score: analysis.score,
                        probability: crate::engine::win_probability(analysis.score),
                    });
                }
            }
            (analysis.depth, analysis.score, candidates)
        };
        if cancel.load(Ordering::Acquire) {
            return Ok(LiveOutcome::Skip);
        }
        {
            let s = lock(&self.state);
            if self.closed.load(Ordering::Acquire)
                || !s.show_arrows
                || !live_ready(&s)
                || (!auto_color && s.game.color_indicator != color)
            {
                return Ok(LiveOutcome::Skip);
            }
        }
        tracker.mark_analyzed(&fen);
        Ok(LiveOutcome::Hint(LiveHint {
            fen,
            geometry: board.geometry,
            source: raw.source,
            orientation,
            depth,
            score: score_value,
            candidates,
        }))
    }
    pub fn initialize_capture(self: &Arc<Self>, args: &Value) -> Result<(), String> {
        let args = args.clone();
        self.launch("initialize_capture", move |session, id| {
            session.load_capture(id, &args)
        })
    }
    /// Load the Maia-2 model if it is present and verified; otherwise report that the app
    /// must download it to `human.path` (as `.part`) and call this again.
    pub fn initialize_human(self: &Arc<Self>, args: &Value) -> Result<(), String> {
        let text = |key: &str| -> Result<Option<String>, String> {
            args.get(key)
                .map(|v| {
                    v.as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| format!("Expected {key} string"))
                })
                .transpose()
        };
        let model_path = text("model_path")?;
        let runtime_path = text("runtime_path")?;
        let folder = if cfg!(target_os = "android") {
            Some(
                PathBuf::from(
                    model_path
                        .as_deref()
                        .ok_or("Android needs its model folder")?,
                )
                .parent()
                .ok_or("Android model folder is missing")?
                .to_path_buf(),
            )
        } else {
            None
        };
        let path = crate::maia::model_path(folder.as_deref())?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Cannot create {}: {e}", parent.display()))?;
        }
        lock(&self.state).human_path = Some(path.clone());
        self.launch("initialize_human", move |session, id| {
            {
                let mut state = lock(&session.state);
                state.status = "Checking Maia model...".into();
                state.human_missing = false;
            }
            let present = crate::maia::install_downloaded(&path)?;
            if !present {
                let mut state = lock(&session.state);
                if session.generation.load(Ordering::Acquire) == id {
                    state.human_missing = true;
                    state.human_ready = false;
                    state.status = "Maia needs a one-time download".into();
                }
                return Ok(());
            }
            // Maia needs only ONNX Runtime, not the board-detection model; reuse the one
            // board detection already loaded.
            let runtime = match runtime_path
                .map(PathBuf::from)
                .or_else(crate::vision::onnx_runtime_in_use)
            {
                Some(path) => path,
                None => resources::onnx_runtime_path(None)
                    .map_err(|e| format!("ONNX Runtime for Maia: {e}"))?,
            };
            let model = crate::maia::MaiaModel::load(&path, &runtime)?;
            let mut state = lock(&session.state);
            if session.generation.load(Ordering::Acquire) != id {
                return Ok(());
            }
            *lock(&session.maia) = Some(model);
            state.human_ready = true;
            state.human_missing = false;
            state.status = "Maia ready".into();
            Ok(())
        })
    }
    pub fn play(self: &Arc<Self>, args: &Value) -> Result<(), String> {
        let target = args
            .get("return_target")
            .map(crate::desktop::return_target::ReturnTarget::parse)
            .transpose()?;
        if cfg!(target_os = "android") && target.is_some() {
            return Err("Android has no desktop pointer".into());
        }
        self.run_moves(false, target)
    }
    pub fn start_auto(self: &Arc<Self>) -> Result<(), String> {
        self.run_moves(true, None)
    }
    #[cfg(any(
        windows,
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    ))]
    fn progress(&self, id: u64, target_depth: u32, progress: Progress) -> Result<(), String> {
        let mut state = lock(&self.state);
        if self.generation.load(Ordering::Acquire) != id {
            return Ok(());
        }
        match progress {
            Progress::Status(status) => {
                if status == "Analyzing board..." {
                    state.think_started = Some(Instant::now());
                }
                // Opponent turns do not show the player's move arrows.
                if status.starts_with("Waiting") || status.starts_with("Checking for your opponent")
                {
                    state.live = None;
                }
                log::debug!(target:"session", "Generation {id}: {status}");
                state.status = status.into();
            }
            Progress::Dispatching => {
                state.input_in_flight = true;
                state.status = "Playing move...".into();
            }
            Progress::Analysis(depth, score) => {
                // In Maia mode the depth belongs to Stockfish's quick check, not the choice.
                state.status = if state.human {
                    "Maia is choosing a move...".into()
                } else {
                    format!("Processing... Depth {depth}/{target_depth}")
                };
                state.analysis = Some(Analysis {
                    best_move: None,
                    updated_fen: None,
                    depth,
                    score,
                    stopped: false,
                    candidates: Vec::new(),
                    complexity: 0,
                    clock_pressure: 0,
                });
            }
            Progress::Live(live) => {
                // Auto/Play owns the engine while it runs, so its own analysis feeds the
                // same arrows the idle live worker publishes on the player's turn.
                state.live = state.show_arrows.then_some(LiveHint {
                    fen: live.fen,
                    geometry: live.geometry,
                    source: live.source,
                    orientation: live.orientation,
                    depth: live.depth,
                    score: live.score,
                    candidates: live.candidates,
                });
            }
            Progress::Candidate(analysis) => {
                if let Some(started) = state.think_started.take() {
                    crate::telemetry::record_think_time(started.elapsed());
                }
                state.analysis = Some(analysis);
            }
            Progress::Observed(position) => {
                confirm(&mut state, position)?;
                state.live = None;
            }
            Progress::Played(outcome) => {
                played(&mut state, outcome)?;
                state.live = None;
            }
            Progress::Terminal => {
                state.history_valid = false;
                state.live = None;
                let score = state.analysis.as_ref().and_then(|analysis| analysis.score);
                finish_game(&mut state, score);
            }
        }
        Ok(())
    }
    fn run_moves(
        self: &Arc<Self>,
        automatic: bool,
        return_target: Option<crate::desktop::return_target::ReturnTarget>,
    ) -> Result<(), String> {
        #[cfg(not(any(
            windows,
            target_os = "linux",
            target_os = "macos",
            target_os = "android"
        )))]
        {
            let _ = (automatic, return_target);
            Err("Native capture/input for this platform is not connected yet".into())
        }
        #[cfg(any(
            windows,
            target_os = "linux",
            target_os = "macos",
            target_os = "android"
        ))]
        {
            {
                let state = lock(&self.state);
                if !state.engine_ready || !state.capture_ready {
                    return Err("Initialize the engine and board capture first".into());
                }
                if state.game_result.is_some() {
                    return Err("This game is over. Choose New game to play again".into());
                }
                if state.game.color_indicator.is_none() && !state.auto_color {
                    return Err("Choose your color first".into());
                }
                if state.human && !state.human_ready {
                    return Err(
                        "Maia isn't set up yet. Switch to Maia again to finish setup".into(),
                    );
                }
            }
            self.launch(
                if automatic { "auto" } else { "play" },
                move |session, id| {
                    let _owner =
                        match DESKTOP_INPUT_OWNER.try_lock() {
                            Ok(owner) => owner,
                            Err(std::sync::TryLockError::Poisoned(error)) => error.into_inner(),
                            Err(std::sync::TryLockError::WouldBlock) => return Err(
                                "Another session is controlling the desktop; wait for it to finish"
                                    .into(),
                            ),
                        };
                    use crate::controller::{self, Automation, Perception};
                    let (settings, color, auto_color, position, human, rating) = {
                        let state = lock(&session.state);
                        if session.generation.load(Ordering::Acquire) != id {
                            return Ok(());
                        }
                        (
                            state.settings.clone(),
                            state.game.color_indicator,
                            state.auto_color,
                            known_position(&state),
                            state.human,
                            state.rating,
                        )
                    };
                    let needs_break = {
                        let state = lock(&session.state);
                        let s = &state.settings;
                        s.rest_after_games > 0
                            && state.games_since_break >= s.rest_after_games
                            && s.rest_seconds > 0.0
                    };
                    if needs_break {
                        {
                            let mut state = lock(&session.state);
                            if session.generation.load(Ordering::Acquire) != id {
                                return Ok(());
                            }
                            state.status = "Taking a short break...".into();
                        }
                        if !wait_for_rest(&session.cancelled, settings.rest_seconds) {
                            return Ok(());
                        }
                        let mut state = lock(&session.state);
                        if session.generation.load(Ordering::Acquire) == id {
                            state.games_since_break = 0;
                        }
                    }
                    let mut vision = lock(&session.vision);
                    let (capture, mut input) = crate::desktop::open()?;
                    input.configure(&settings);
                    let mut source = Perception {
                        capture,
                        reader: vision.as_mut().ok_or("Board detector is unavailable")?,
                        settings: &settings,
                    };
                    // With Auto, every run looks again: a new game may have started
                    // without New game, with the player on the other side.
                    let (color, position) = match (color, auto_color) {
                        (Some(color), false) => (color, position),
                        (None, false) => return Err("Choose your color first".into()),
                        (current, true) => match session.find_color(id, &mut source, current)? {
                            Some(found) if Some(found) == current => (found, position),
                            Some(found) => (found, None),
                            None => return Ok(()),
                        },
                    };
                    let mut engine = lock(&session.engine);
                    let mut progress_error = None;
                    let check_depth = if cfg!(target_os = "android") { 10 } else { 12 };
                    let mut progress = |event| {
                        let target = if human { check_depth } else { settings.depth };
                        if let Err(error) = session.progress(id, target, event) {
                            progress_error = Some(error);
                            session.cancel();
                        }
                    };
                    let engine = engine.as_mut().ok_or("Engine is unavailable")?;
                    let mut maia = lock(&session.maia);
                    // Maia's top choices go to the log for troubleshooting; the UI shows
                    // only the move that was played.
                    let mut report = |note: String| log::info!(target:"maia", "{note}");
                    let mut human_player;
                    let mut engine = if human {
                        human_player = crate::human::HumanPlayer {
                            engine,
                            model: maia.as_mut().ok_or("Maia model is unavailable")?,
                            rating,
                            check_depth,
                            random: crate::maia::Random::from_clock(),
                            report: &mut report,
                            settings: &settings,
                            tracker: session.human_tracker.clone(),
                        };
                        crate::human::Player::Human(&mut human_player)
                    } else {
                        crate::human::Player::Stockfish(engine)
                    };
                    let engine = &mut engine;
                    let result = if automatic {
                        controller::auto_play(
                            &mut source,
                            &mut input,
                            engine,
                            controller::AutoRequest {
                                settings: &settings,
                                color,
                                position,
                            },
                            &session.cancelled,
                            &mut progress,
                        )
                        .map(|_| None)
                    } else {
                        controller::play_position(
                            &mut source,
                            &mut input,
                            engine,
                            controller::PlayRequest {
                                settings: &settings,
                                color,
                                known_position: position.as_ref(),
                            },
                            &session.cancelled,
                            &mut progress,
                        )
                        .map(Some)
                    };
                    if let (Ok(Some(outcome)),Some(target))=(&result,return_target) {
                        if outcome.confirmed_fen.is_some() && !session.cancelled.load(Ordering::Acquire) {
                            if let Err(error)=input.return_pointer(target,&session.cancelled) {
                                log::warn!(target:"input","Move verified; pointer return skipped: {error}");
                            }
                        }
                    }
                    let mut state = lock(&session.state);
                    if session.generation.load(Ordering::Acquire) != id {
                        return Ok(());
                    }
                    if let Some(error) = progress_error {
                        return Err(error);
                    }
                    match result {
                        Ok(Some(outcome)) => played(&mut state, outcome),
                        Ok(None) => Ok(()),
                        // Not a failure: tell the user and keep the game history.
                        Err(error @ crate::controller::PlayError::OpponentToMove) => {
                            state.status = error.to_string();
                            Ok(())
                        }
                        Err(error) => {
                            move_failed(&mut state, &error);
                            Err(error.to_string())
                        }
                    }
                },
            )
        }
    }
    #[cfg(any(
        windows,
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    ))]
    /// Reads the board once and takes the side at the bottom as the player's color.
    /// `None` when this run was replaced meanwhile.
    /// An unclear board keeps a color already found; with none yet, it asks.
    fn find_color(
        &self,
        id: u64,
        source: &mut impl crate::controller::BoardSource,
        current: Option<Color>,
    ) -> Result<Option<Color>, String> {
        let settings = lock(&self.state).settings.clone();
        let raw = source.raw(&self.cancelled)?;
        let boxes = crate::calibration::calibrated_boxes(&raw, &settings);
        let detected = if settings.manual_color.is_some() {
            None
        } else {
            hxegine_core::detection::bottom_color(&boxes)?
        };
        let color = match (settings.manual_color.or(detected), current) {
            (Some(found), _) => found,
            (None, Some(current)) => return Ok(Some(current)),
            (None, None) => {
                return Err(
                    "Couldn't tell your color from the board. Choose White or Black instead".into(),
                )
            }
        };
        if Some(color) == current {
            return Ok(Some(color));
        }
        let mut state = lock(&self.state);
        if self.generation.load(Ordering::Acquire) != id {
            return Ok(None);
        }
        if current.is_some() {
            // The board turned around: a new game, so forget the old one.
            log::info!(target:"game", "The board now shows the other side; starting a new game");
            state.game_result = None;
            state.game.last_fen.clear();
            state.game.last_fen_by_color = [None, None];
            state.game.geometry = None;
            state.history_valid = false;
            state.confirmed_source = None;
            state.analysis = None;
        }
        state.game.color_indicator = Some(color);
        sync_castling(&mut state);
        state.status = format!(
            "Playing as {} (found from the board)",
            if color == Color::White {
                "White"
            } else {
                "Black"
            }
        );
        log::info!(target:"game", "Detected color {} from the board", color.fen());
        Ok(Some(color))
    }
    pub fn analyze(self: &Arc<Self>, fen: String) -> Result<(), String> {
        if !lock(&self.state).engine_ready {
            return Err("Initialize Stockfish first".into());
        }
        self.launch("analyze", move |session, id| {
            let depth = lock(&session.state).settings.depth;
            let result = lock(&session.engine)
                .as_mut()
                .ok_or("Engine is unavailable")?
                .get_best_move(depth, &fen, &session.cancelled, |depth, score_value| {
                    let mut state = lock(&session.state);
                    if session.generation.load(Ordering::Acquire) == id {
                        state.status = format!("Processing... Depth {depth}");
                        state.analysis = Some(Analysis {
                            best_move: None,
                            updated_fen: None,
                            score: score_value,
                            depth,
                            stopped: false,
                            candidates: Vec::new(),
                            complexity: 0,
                            clock_pressure: 0,
                        });
                    }
                });
            match result {
                Ok(analysis) => {
                    let mut state = lock(&session.state);
                    if session.generation.load(Ordering::Acquire) != id {
                        return Ok(());
                    }
                    if let Some(mv) = &analysis.best_move {
                        state.status = format!("Best move found: {mv}");
                    } else {
                        finish_game(&mut state, analysis.score);
                    }
                    state.analysis = Some(analysis);
                    Ok(())
                }
                Err(error) => Err(error.to_string()),
            }
        })
    }
    pub fn close(&self) {
        if self.closed.swap(true, Ordering::AcqRel) {
            return;
        }
        crate::desktop::clear_arrow_layer();
        self.stop();
        let live = lock(&self.live_worker).take();
        if let Some((cancel, _)) = &live {
            cancel.store(true, Ordering::Release);
        }
        if let Some(worker) = lock(&self.worker).take() {
            let _ = worker.join();
        }
        if let Some((_, worker)) = live {
            let _ = worker.join();
        }
        *lock(&self.engine) = None;
        *lock(&self.vision) = None;
        *lock(&self.maia) = None;
        let mut state = lock(&self.state);
        state.engine_ready = false;
        state.capture_ready = false;
    }
}

#[cfg(all(
    test,
    any(
        windows,
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    )
))]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};
    #[test]
    fn castling_checkboxes_follow_confirmed_rights_for_both_colors() {
        for (color, rights, king, queen) in [
            ("w", "Qkq", false, true),
            ("w", "Kkq", true, false),
            ("w", "kq", false, false),
            ("w", "KQq", true, true),
            ("b", "KQq", false, true),
            ("b", "KQk", true, false),
            ("b", "KQ", false, false),
            ("b", "Qkq", true, true),
        ] {
            let session = Session::default();
            session
                .configure(&json!({"color":color,"kingside":true,"queenside":true}))
                .unwrap();
            let position = KnownPosition {
                // Returning to the original squares must not restore lost rights.
                fen: format!("r3k2r/8/8/8/8/8/8/R3K2R w {rights} - 0 1"),
                geometry: hxegine_core::board::BoardGeometry::new(0., 0., 80.).unwrap(),
                source: CaptureBounds {
                    x: 0,
                    y: 0,
                    width: 800,
                    height: 800,
                },
            };
            confirm(&mut lock(&session.state), position.clone()).unwrap();
            assert_eq!(session.snapshot()["kingside"], king, "{color} {rights}");
            assert_eq!(session.snapshot()["queenside"], queen, "{color} {rights}");
            session
                .configure(&json!({"kingside":true,"queenside":true}))
                .unwrap();
            assert_eq!(session.snapshot()["kingside"], king);
            assert_eq!(session.snapshot()["queenside"], queen);
            session
                .configure(&json!({"kingside":false,"queenside":false}))
                .unwrap();
            confirm(&mut lock(&session.state), position).unwrap();
            assert_eq!(session.snapshot()["kingside"], false);
            assert_eq!(session.snapshot()["queenside"], false);
            session.configure(&json!({"color":null})).unwrap();
            session
                .configure(&json!({"color":color,"kingside":true,"queenside":true}))
                .unwrap();
            assert_eq!(session.snapshot()["kingside"], true);
            assert_eq!(session.snapshot()["queenside"], true);
        }
    }
    #[test]
    fn game_results_preserve_readiness_and_only_reset_for_a_new_game() {
        for (score, confirmed, expected) in [
            (Some(Score::Mate(1)), true, Some("checkmate")),
            (Some(Score::Mate(-1)), true, None),
            (Some(Score::Mate(3)), true, None),
            (Some(Score::Mate(0)), false, Some("checkmate")),
            (Some(Score::Centipawns(0)), false, Some("stalemate")),
            (None, false, Some("game_over")),
            (None, false, Some("stalemate")),
        ] {
            let session = Arc::new(Session::default());
            session.configure(&json!({"color":"w"})).unwrap();
            {
                let mut state = lock(&session.state);
                state.engine_ready = true;
                state.capture_ready = true;
                if score.is_none() && expected == Some("stalemate") {
                    state.analysis = Some(Analysis {
                        best_move: Some("b6a6".into()),
                        updated_fen: None,
                        score: Some(Score::Centipawns(0)),
                        depth: 10,
                        stopped: false,
                        candidates: Vec::new(),
                        complexity: 0,
                        clock_pressure: 0,
                    });
                }
                played(
                    &mut state,
                    MoveOutcome {
                        analysis: Analysis {
                            best_move: confirmed.then(|| "b6b7".into()),
                            updated_fen: None,
                            score,
                            depth: 10,
                            stopped: false,
                            candidates: Vec::new(),
                            complexity: 0,
                            clock_pressure: 0,
                        },
                        confirmed_fen: confirmed.then(|| "k7/1Q6/2K5/8/8/8/8/8 b - - 1 1".into()),
                        geometry: hxegine_core::board::BoardGeometry::new(0., 0., 80.).unwrap(),
                        source: CaptureBounds {
                            x: 0,
                            y: 0,
                            width: 800,
                            height: 800,
                        },
                    },
                )
                .unwrap();
            }
            assert_eq!(session.snapshot()["game_result"], json!(expected));
            assert_eq!(session.snapshot()["error"], Value::Null);
            if expected.is_some() {
                assert!(session.play(&json!({})).unwrap_err().contains("New game"));
                assert_eq!(session.snapshot()["busy"], false);
                assert_eq!(session.snapshot()["auto_available"], false);
                session
                    .progress(
                        session.generation.load(Ordering::Acquire),
                        10,
                        Progress::Terminal,
                    )
                    .unwrap();
                assert_eq!(session.snapshot()["game_result"], json!(expected));
                session.configure(&json!({"depth":16})).unwrap();
                assert_eq!(session.snapshot()["game_result"], json!(expected));
            }
            session.configure(&json!({"color":null})).unwrap();
            assert_eq!(session.snapshot()["game_result"], Value::Null);
            assert_eq!(session.snapshot()["confirmed_fen"], Value::Null);
            assert_eq!(session.snapshot()["engine_ready"], true);
            assert_eq!(session.snapshot()["capture_ready"], true);
        }
    }
    #[test]
    fn a_position_error_does_not_turn_a_ready_engine_into_a_setup_failure() {
        let mut state = State {
            engine_ready: true,
            capture_ready: true,
            ..State::default()
        };
        move_failed(
            &mut state,
            &crate::controller::PlayError::Engine(
                "Unsupported position. King can be captured".into(),
            ),
        );
        assert!(state.engine_ready);
        assert!(state.capture_ready);
        assert!(state.game_result.is_none());
    }
    #[test]
    fn a_rejected_baseline_is_discarded_so_the_next_play_can_resynchronize() {
        use crate::controller::PlayError;
        for error in [
            PlayError::PositionChanged,
            PlayError::HistoryMismatch,
            PlayError::GeometryChanged,
        ] {
            let mut state = State::default();
            let position = KnownPosition {
                fen: "4k3/8/8/8/4P3/8/8/4K3 b - e3 0 1".into(),
                geometry: hxegine_core::board::BoardGeometry::new(0., 0., 80.).unwrap(),
                source: CaptureBounds {
                    x: 0,
                    y: 0,
                    width: 800,
                    height: 800,
                },
            };
            confirm(&mut state, position.clone()).unwrap();
            assert!(known_position(&state).is_some());
            move_failed(&mut state, &error);
            assert!(known_position(&state).is_none(), "{error}");
            assert_eq!(state.game.last_fen, position.fen);
            confirm(&mut state, position).unwrap();
            assert!(known_position(&state).is_some());
        }
    }
    #[test]
    fn auto_is_available_before_the_first_manual_move_when_services_and_color_are_ready() {
        let session = Session::default();
        assert_eq!(session.snapshot()["auto_available"], false);
        {
            let mut state = lock(&session.state);
            state.engine_ready = true;
            state.capture_ready = true;
        }
        assert_eq!(session.snapshot()["auto_available"], false);
        session.configure(&json!({"color":"w"})).unwrap();
        assert_eq!(session.snapshot()["auto_available"], true);
        assert_eq!(session.snapshot()["confirmed_fen"], Value::Null);
        session.configure(&json!({"color":null})).unwrap();
        assert_eq!(session.snapshot()["auto_available"], false);
    }
    #[test]
    fn auto_color_waits_for_the_board_and_starts_over_on_new_game() {
        let session = Session::default();
        {
            let mut state = lock(&session.state);
            state.engine_ready = true;
            state.capture_ready = true;
        }
        session.configure(&json!({"color":"auto"})).unwrap();
        let snapshot = session.snapshot();
        assert_eq!(snapshot["auto_color"], true);
        assert_eq!(snapshot["color"], Value::Null);
        assert_eq!(snapshot["auto_available"], true);
        // A detected color is kept until New game, which asks the board again.
        lock(&session.state).game.color_indicator = Some(Color::Black);
        lock(&session.state).game.last_fen = "8/8/8/8/8/8/8/k6K b - - 0 1".into();
        session.configure(&json!({"color":"auto"})).unwrap();
        let snapshot = session.snapshot();
        assert_eq!(snapshot["color"], Value::Null);
        assert_eq!(snapshot["confirmed_fen"], Value::Null);
        assert_eq!(snapshot["auto_color"], true);
        session.configure(&json!({"color":"w"})).unwrap();
        assert_eq!(session.snapshot()["auto_color"], false);
        session.configure(&json!({"color":null})).unwrap();
        assert_eq!(session.snapshot()["auto_available"], false);
        assert!(session.configure(&json!({"color":"x"})).is_err());
    }
    #[test]
    fn capture_loss_stops_work_and_invalidates_auto_history() {
        let session = Session::default();
        {
            let mut s = lock(&session.state);
            s.engine_ready = true;
            s.capture_ready = true;
            s.auto_mode = true;
            s.history_valid = true;
            s.busy = true;
            s.input_in_flight = true;
        }
        let before = crate::telemetry::stats_json();
        session.capture_lost("Display rotated");
        let snapshot = session.snapshot();
        assert_eq!(snapshot["engine_ready"], true);
        assert_eq!(snapshot["capture_ready"], false);
        assert_eq!(snapshot["auto_mode"], false);
        assert_eq!(snapshot["auto_available"], false);
        assert_eq!(snapshot["error"], "Display rotated");
        assert!(!lock(&session.state).history_valid);
        assert!(session.cancelled.load(Ordering::Acquire));
        assert!(
            crate::telemetry::stats_json()["capture_losses"]
                .as_u64()
                .unwrap()
                > before["capture_losses"].as_u64().unwrap()
        );
    }
    #[test]
    fn stop_preserves_waiting_history_but_invalidates_uncertain_input_and_ignores_late_events() {
        for dispatched in [false, true] {
            let session = Session::default();
            let position = KnownPosition {
                fen: "4k3/8/8/8/4P3/8/8/4K3 b - e3 0 1".into(),
                geometry: hxegine_core::board::BoardGeometry::new(0., 0., 80.).unwrap(),
                source: CaptureBounds {
                    x: 0,
                    y: 0,
                    width: 800,
                    height: 800,
                },
            };
            {
                let mut state = lock(&session.state);
                state.engine_ready = true;
                state.capture_ready = true;
                state.game.color_indicator = Some(Color::White);
                confirm(&mut state, position.clone()).unwrap();
                state.auto_mode = true;
            }
            assert_eq!(session.snapshot()["auto_available"], true);
            if dispatched {
                session.progress(0, 15, Progress::Dispatching).unwrap();
            }
            session.stop();
            assert_eq!(session.snapshot()["auto_mode"], false);
            assert_eq!(session.snapshot()["auto_available"], true);
            assert_eq!(lock(&session.state).history_valid, !dispatched);
            session
                .progress(
                    0,
                    15,
                    Progress::Observed(KnownPosition {
                        fen: "4k3/8/8/8/4P3/8/8/4K3 w - - 0 2".into(),
                        ..position.clone()
                    }),
                )
                .unwrap();
            assert_eq!(session.snapshot()["confirmed_fen"], position.fen);
        }
    }
    #[test]
    fn session_statistics_track_verified_moves_and_think_time() {
        let session = Session::default();
        {
            let mut state = lock(&session.state);
            state.engine_ready = true;
            state.capture_ready = true;
            state.game.color_indicator = Some(Color::White);
        }
        let before = crate::telemetry::stats_json();
        session
            .progress(0, 15, Progress::Status("Analyzing board..."))
            .unwrap();
        session
            .progress(
                0,
                15,
                Progress::Candidate(Analysis {
                    best_move: Some("e2e4".into()),
                    updated_fen: None,
                    score: None,
                    depth: 15,
                    stopped: false,
                    candidates: Vec::new(),
                    complexity: 0,
                    clock_pressure: 0,
                }),
            )
            .unwrap();
        let fen = "4k3/8/8/8/4P3/8/8/4K3 b - - 0 1";
        session
            .progress(
                0,
                15,
                Progress::Played(MoveOutcome {
                    analysis: Analysis {
                        best_move: Some("e2e4".into()),
                        updated_fen: None,
                        score: None,
                        depth: 15,
                        stopped: false,
                        candidates: Vec::new(),
                        complexity: 0,
                        clock_pressure: 0,
                    },
                    confirmed_fen: Some(fen.into()),
                    geometry: hxegine_core::board::BoardGeometry::new(0., 0., 80.).unwrap(),
                    source: CaptureBounds {
                        x: 0,
                        y: 0,
                        width: 800,
                        height: 800,
                    },
                }),
            )
            .unwrap();
        assert_eq!(session.snapshot()["confirmed_fen"], fen);
        let after = crate::telemetry::stats_json();
        assert!(
            after["verified_moves"].as_u64().unwrap() > before["verified_moves"].as_u64().unwrap()
        );
        assert_eq!(
            after["think_samples"].as_u64().unwrap(),
            before["think_samples"].as_u64().unwrap() + 1
        );
        assert!(after["average_think_ms"].is_number());
    }
    #[test]
    fn single_move_detection_covers_castling_promotion_and_en_passant() {
        let start = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
        assert!(single_move_by(
            start,
            "r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1",
            Color::White
        ));
        assert!(single_move_by(
            start,
            "r3k2r/8/8/8/8/8/8/2KR3R b kq - 1 1",
            Color::White
        ));
        let black = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1";
        assert!(single_move_by(
            black,
            "r4rk1/8/8/8/8/8/8/R3K2R w KQ - 1 1",
            Color::Black
        ));
        assert!(single_move_by(
            black,
            "2kr3r/8/8/8/8/8/8/R3K2R w KQ - 1 1",
            Color::Black
        ));
        // Castling is not a move by the other side or a two-ply sequence.
        assert!(!single_move_by(
            start,
            "r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1",
            Color::Black
        ));
        assert!(single_move_by(
            "4k3/P7/8/8/8/8/8/4K3 w - - 0 1",
            "N3k3/8/8/8/8/8/8/4K3 b - - 0 1",
            Color::White
        ));
        // A promotion capture replaces the enemy piece and hollows the origin square.
        assert!(single_move_by(
            "r3k3/1P6/8/8/8/8/8/4K3 w - - 0 1",
            "Q3k3/8/8/8/8/8/8/4K3 b - - 0 1",
            Color::White
        ));
        assert!(single_move_by(
            "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1",
            "4k3/8/3P4/8/8/8/8/4K3 b - - 0 1",
            Color::White
        ));
        assert!(single_move_by(
            "4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1",
            "4k3/8/8/8/8/3p4/8/4K3 w - - 0 1",
            Color::Black
        ));
        assert!(!single_move_by(
            "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2",
            Color::White
        ));
    }
    #[test]
    fn live_tracker_alternates_turns_and_follows_known_history() {
        let mut tracker = LiveTracker::default();
        let white_turn = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        let black_turn = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
        let white_reply = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2";
        assert_eq!(
            tracker.turn_for(white_turn, Color::White, None),
            Color::White
        );
        assert_eq!(
            tracker.turn_for(black_turn, Color::White, None),
            Color::Black
        );
        assert_eq!(
            tracker.turn_for(white_reply, Color::White, None),
            Color::White
        );
        let known = KnownPosition {
            fen: black_turn.into(),
            geometry: BoardGeometry::new(0., 0., 80.).unwrap(),
            source: CaptureBounds {
                x: 0,
                y: 0,
                width: 800,
                height: 800,
            },
        };
        assert_eq!(
            tracker.turn_for(black_turn, Color::White, Some(&known)),
            Color::Black
        );
        tracker.reset();
        assert_eq!(
            tracker.turn_for(black_turn, Color::Black, None),
            Color::Black
        );
    }
    #[test]
    fn live_snapshot_exposes_candidates_and_screen_arrows_and_can_be_disabled() {
        let session = Arc::new(Session::default());
        {
            let mut state = lock(&session.state);
            state.game.color_indicator = Some(Color::White);
            state.live = Some(LiveHint {
                fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1".into(),
                geometry: BoardGeometry::new(100., 50., 80.).unwrap(),
                source: CaptureBounds {
                    x: -1000,
                    y: 200,
                    width: 1920,
                    height: 1080,
                },
                orientation: Color::White,
                depth: 10,
                score: Some(Score::Centipawns(35)),
                candidates: vec![
                    Candidate {
                        mv: "e2e4".into(),
                        score: Some(Score::Centipawns(35)),
                        probability: 55,
                    },
                    Candidate {
                        mv: "d2d4".into(),
                        score: Some(Score::Centipawns(20)),
                        probability: 53,
                    },
                ],
            });
        }
        let snapshot = session.snapshot();
        assert_eq!(snapshot["show_arrows"], true);
        let live = &snapshot["live"];
        assert_eq!(live["orientation"], "w");
        assert_eq!(live["candidates"][0]["move"], "e2e4");
        assert_eq!(live["candidates"][0]["probability"], 55);
        let arrow = &live["arrows"][0];
        assert_eq!(arrow["move"], "e2e4");
        assert_eq!(arrow["probability"], 55);
        // e2 -> e4 on a White-bottom board using frame plus source coordinates.
        assert_eq!(arrow["x1"].as_f64(), Some(-540.0));
        assert_eq!(arrow["y1"].as_f64(), Some(770.0));
        assert_eq!(arrow["x2"].as_f64(), Some(-540.0));
        assert_eq!(arrow["y2"].as_f64(), Some(610.0));
        assert_eq!(live["source"]["x"], -1000);
        assert_eq!(live["source"]["y"], 200);
        assert_eq!(live["source"]["width"], 1920);
        assert_eq!(live["source"]["height"], 1080);
        assert_eq!(live["board"]["x"], -900);
        assert_eq!(live["board"]["y"], 250);
        assert_eq!(live["board"]["width"], 640);
        assert_eq!(live["board"]["height"], 640);
        session.set_arrows(false).unwrap();
        let snapshot = session.snapshot();
        assert_eq!(snapshot["show_arrows"], false);
        assert_eq!(snapshot["live"], Value::Null);
    }
    #[test]
    fn live_arrow_count_limits_candidates_in_the_snapshot() {
        let session = Arc::new(Session::default());
        let candidates = vec![
            Candidate {
                mv: "e2e4".into(),
                score: Some(Score::Centipawns(35)),
                probability: 55,
            },
            Candidate {
                mv: "d2d4".into(),
                score: Some(Score::Centipawns(20)),
                probability: 53,
            },
            Candidate {
                mv: "g1f3".into(),
                score: Some(Score::Centipawns(10)),
                probability: 48,
            },
        ];
        for (count, expected) in [(1, 1), (2, 2), (3, 3)] {
            session.configure(&json!({"arrow_count": count})).unwrap();
            {
                let mut state = lock(&session.state);
                state.game.color_indicator = Some(Color::White);
                state.live = Some(LiveHint {
                    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1".into(),
                    geometry: BoardGeometry::new(100., 50., 80.).unwrap(),
                    source: CaptureBounds {
                        x: 0,
                        y: 0,
                        width: 800,
                        height: 800,
                    },
                    orientation: Color::White,
                    depth: 10,
                    score: None,
                    candidates: candidates.clone(),
                });
            }
            let snapshot = session.snapshot();
            assert_eq!(snapshot["arrow_count"], count);
            assert_eq!(snapshot["live"]["candidates"].as_array().unwrap().len(), 3);
            let arrows = snapshot["live"]["arrows"].as_array().unwrap();
            assert_eq!(arrows.len(), expected);
            assert_eq!(arrows[0]["move"], "e2e4");
        }
    }
    #[test]
    fn auto_analysis_publishes_live_arrows_on_the_players_turn_and_clears_them_after() {
        let session = Arc::new(Session::default());
        {
            let mut state = lock(&session.state);
            state.engine_ready = true;
            state.capture_ready = true;
            state.game.color_indicator = Some(Color::White);
            state.busy = true;
            state.auto_mode = true;
            state.operation = Some("auto");
        }
        let geometry = BoardGeometry::new(100., 50., 80.).unwrap();
        let source = CaptureBounds {
            x: -1000,
            y: 200,
            width: 1920,
            height: 1080,
        };
        let live = || crate::controller::LiveEvaluation {
            fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1".into(),
            geometry,
            source,
            orientation: Color::White,
            depth: 5,
            score: Some(Score::Centipawns(35)),
            candidates: vec![Candidate {
                mv: "e2e4".into(),
                score: Some(Score::Centipawns(35)),
                probability: 55,
            }],
        };
        session.progress(0, 8, Progress::Live(live())).unwrap();
        let snapshot = session.snapshot();
        assert_eq!(snapshot["busy"], true);
        assert_eq!(snapshot["auto_mode"], true);
        assert_eq!(snapshot["live"]["candidates"][0]["move"], "e2e4");
        assert_eq!(snapshot["live"]["arrows"][0]["x1"].as_f64(), Some(-540.0));
        assert_eq!(snapshot["live"]["arrows"][0]["y1"].as_f64(), Some(770.0));
        // Opponent turns and completed moves do not leave stale player arrows on screen.
        session
            .progress(0, 8, Progress::Status("Waiting for opponent..."))
            .unwrap();
        assert_eq!(session.snapshot()["live"], Value::Null);
        session.progress(0, 8, Progress::Live(live())).unwrap();
        assert!(session.snapshot()["live"].is_object());
        session
            .progress(
                0,
                8,
                Progress::Played(MoveOutcome {
                    analysis: Analysis {
                        best_move: Some("e2e4".into()),
                        updated_fen: None,
                        score: Some(Score::Centipawns(35)),
                        depth: 8,
                        stopped: false,
                        candidates: Vec::new(),
                        complexity: 0,
                        clock_pressure: 0,
                    },
                    confirmed_fen: Some(
                        "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1".into(),
                    ),
                    geometry,
                    source,
                }),
            )
            .unwrap();
        assert_eq!(session.snapshot()["live"], Value::Null);
    }
    #[test]
    fn another_session_cannot_start_desktop_work_while_a_move_owns_input() {
        let owner = lock(&DESKTOP_INPUT_OWNER);
        let session = Arc::new(Session::default());
        {
            let mut state = lock(&session.state);
            state.engine_ready = true;
            state.capture_ready = true;
            state.game.color_indicator = Some(Color::White);
        }
        session.play(&json!({})).unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        while session.snapshot()["busy"] == true {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(session.snapshot()["error"]
            .as_str()
            .unwrap()
            .contains("Another session"));
        drop(owner);
        session.close();
    }
    #[test]
    fn human_guard_and_session_settings_validate_and_report_performance() {
        let session = Session::default();
        let snapshot = session.snapshot();
        assert_eq!(snapshot["rating"], 1500);
        assert_eq!(snapshot["elo_guard"], true);
        assert_eq!(snapshot["time_control"], "blitz");
        assert_eq!(snapshot["streak_guard"], 6);
        assert_eq!(snapshot["rest_after_games"], 0);
        assert_eq!(snapshot["rest_seconds"], 30.0);
        assert_eq!(snapshot["performance"]["moves"], 0);
        assert_eq!(
            snapshot["performance"]["effective_elo"].as_f64(),
            Some(1500.0)
        );

        session
            .configure(&json!({
                "rating": 1550,
                "humanize": true,
                "elo_guard": false,
                "time_control": "rapid",
                "streak_guard": 12,
                "rest_after_games": 3,
                "rest_seconds": 45.0,
            }))
            .unwrap();
        let snapshot = session.snapshot();
        assert_eq!(snapshot["rating"], 1550);
        assert_eq!(snapshot["elo_guard"], false);
        assert_eq!(snapshot["time_control"], "rapid");
        assert_eq!(snapshot["streak_guard"], 12);
        assert_eq!(snapshot["rest_after_games"], 3);
        assert_eq!(snapshot["rest_seconds"], 45.0);

        for rating in [100, 400, 1550, 2800, 3500] {
            session.configure(&json!({"rating": rating})).unwrap();
            assert_eq!(session.snapshot()["rating"], rating);
        }
        for invalid in [
            json!({"rating": 99}),
            json!({"rating": 3501}),
            json!({"rating": 1550.5}),
            json!({"rating": "1500"}),
            json!({"rating": 0}),
            json!({"elo_guard": "yes"}),
            json!({"time_control": "hyper"}),
            json!({"streak_guard": 21}),
            json!({"streak_guard": -1}),
            json!({"rest_after_games": 51}),
            json!({"rest_seconds": 121.0}),
            json!({"rest_seconds": -1.0}),
        ] {
            assert!(session.configure(&invalid).is_err(), "{invalid}");
        }

        {
            let settings = Settings {
                humanize: true,
                human_delay_min: 0.5,
                human_delay_max: 1.0,
                ..Settings::default()
            };
            let mut tracker = lock(&session.human_tracker);
            for _ in 0..5 {
                tracker.record_move(2800, 20, 20, 0, 40, &settings);
            }
        }
        let snapshot = session.snapshot();
        assert_eq!(snapshot["performance"]["moves"], 5);
        assert!(snapshot["performance"]["accuracy"].as_f64().unwrap() > 80.0);
        assert!(snapshot["performance"]["ipr"].as_f64().unwrap() > 2000.0);
        assert!(snapshot["performance"]["think_seconds"].as_f64().unwrap() > 0.0);
        // Changing the target starts a fresh performance sample.
        session.configure(&json!({"rating": 1600})).unwrap();
        assert_eq!(session.snapshot()["performance"]["moves"], 0);
        assert!(
            session.snapshot()["performance"]["effective_elo"]
                .as_f64()
                .unwrap()
                >= 1600.0
        );
    }
}
