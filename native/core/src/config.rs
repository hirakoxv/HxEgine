//! Application defaults; Android uses a lower analysis depth for responsiveness.
use crate::Color;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const WINDOW_WIDTH: f64 = 380.0;
pub const WINDOW_HEIGHT: f64 = 520.0;
pub const DEFAULT_DEPTH: u32 = if cfg!(target_os = "android") { 10 } else { 15 };
pub const MIN_DEPTH: u32 = if cfg!(target_os = "android") { 8 } else { 10 };
pub const MAX_DEPTH: u32 = 30;
pub const DEFAULT_SCREENSHOT_DELAY: f64 = 0.4;
pub const OPPONENT_MOVE_SETTLE_DELAY: f64 = 0.5;
pub const AUTO_MODE_POLL_INTERVAL: f64 = 0.1;
pub const MAX_FEN_EXTRACTION_RETRIES: usize = 3;
pub const FEN_RETRY_DELAY: f64 = 0.5;
pub const MIN_MOVE_INTERVAL: f64 = 0.3;
pub const MAX_CONSECUTIVE_FAILURES: usize = 3;
pub const BOARD_DETECTION_CONFIDENCE: f32 = 0.5;
pub const DEFAULT_ARROW_COLOR: &str = "#c94a40";
pub const MIN_ARROW_THICKNESS: f64 = 0.6;
pub const MAX_ARROW_THICKNESS: f64 = 2.0;
pub const DEFAULT_ARROW_THICKNESS: f64 = 1.0;
pub const MIN_ARROW_OPACITY: f64 = 0.2;
pub const MAX_ARROW_OPACITY: f64 = 1.0;
pub const DEFAULT_ARROW_OPACITY: f64 = 0.8;
pub const MIN_ARROW_COUNT: u32 = 1;
pub const MAX_ARROW_COUNT: u32 = 3;
pub const DEFAULT_ARROW_COUNT: u32 = 3;
pub const MAX_HUMAN_DELAY: f64 = 15.0;
pub const DEFAULT_HUMAN_DELAY_MIN: f64 = 0.8;
pub const DEFAULT_HUMAN_DELAY_MAX: f64 = 3.0;
pub const DEFAULT_HUMAN_PAUSE_CHANCE: f64 = 0.2;
pub const DEFAULT_HUMAN_VARIATION: f64 = 0.5;
pub const DEFAULT_ELO_GUARD: bool = true;
pub const MIN_STREAK_GUARD: u32 = 0;
pub const MAX_STREAK_GUARD: u32 = 20;
pub const DEFAULT_STREAK_GUARD: u32 = 6;
pub const MIN_REST_GAMES: u32 = 0;
pub const MAX_REST_GAMES: u32 = 50;
pub const DEFAULT_REST_GAMES: u32 = 0;
pub const MAX_REST_SECONDS: f64 = 120.0;
pub const DEFAULT_REST_SECONDS: f64 = 30.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum MoveMode {
    #[default]
    Drag,
    Click,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ArrowStyle {
    #[default]
    Solid,
    Dashed,
    Outline,
}

/// Time-control profiles scale and cap human think delays and pace the session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TimeControl {
    Bullet,
    #[default]
    Blitz,
    Rapid,
    Classical,
}
impl TimeControl {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "bullet" => Ok(Self::Bullet),
            "blitz" => Ok(Self::Blitz),
            "rapid" => Ok(Self::Rapid),
            "classical" => Ok(Self::Classical),
            _ => Err("Expected bullet, blitz, rapid or classical time control".into()),
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Bullet => "bullet",
            Self::Blitz => "blitz",
            Self::Rapid => "rapid",
            Self::Classical => "classical",
        }
    }
    /// Multiplier applied to the user's think delay range.
    pub fn think_scale(self) -> f64 {
        match self {
            Self::Bullet => 0.35,
            Self::Blitz => 1.0,
            Self::Rapid => 1.4,
            Self::Classical => 2.0,
        }
    }
    /// Hard cap in seconds so a long configured delay cannot stall fast formats.
    pub fn think_cap(self) -> f64 {
        match self {
            Self::Bullet => 2.5,
            Self::Blitz => 8.0,
            Self::Rapid => 12.0,
            Self::Classical => MAX_HUMAN_DELAY,
        }
    }
    /// Nominal seconds available for our thinking in a typical game (for clock pressure).
    pub fn think_budget(self) -> f64 {
        match self {
            Self::Bullet => 45.0,
            Self::Blitz => 135.0,
            Self::Rapid => 450.0,
            Self::Classical => 1350.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Settings {
    pub depth: u32,
    pub screenshot_delay: f64,
    pub move_mode: MoveMode,
    pub kingside: bool,
    pub queenside: bool,
    /// Manual calibration fallback; `None` keeps automatic detection.
    pub manual_board: Option<[f64; 4]>,
    pub manual_color: Option<Color>,
    pub manual_fen: Option<String>,
    pub arrow_color: String,
    pub arrow_thickness: f64,
    pub arrow_opacity: f64,
    pub arrow_style: ArrowStyle,
    pub arrow_count: u32,
    /// Human-like timing on top of the selected engine's move choice.
    pub humanize: bool,
    pub human_delay_min: f64,
    pub human_delay_max: f64,
    pub human_pause_chance: f64,
    pub human_variation: f64,
    /// Keeps performance near the configured target Elo instead of only changing timing.
    pub elo_guard: bool,
    /// Bullet/blitz/rapid/classical timing profile.
    pub time_control: TimeControl,
    /// After this many strong moves in a row, loosen move choice. 0 disables.
    pub streak_guard: u32,
    /// Take a short break after this many completed games. 0 disables.
    pub rest_after_games: u32,
    pub rest_seconds: f64,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            depth: DEFAULT_DEPTH,
            screenshot_delay: DEFAULT_SCREENSHOT_DELAY,
            move_mode: MoveMode::Drag,
            kingside: false,
            queenside: false,
            manual_board: None,
            manual_color: None,
            manual_fen: None,
            arrow_color: DEFAULT_ARROW_COLOR.into(),
            arrow_thickness: DEFAULT_ARROW_THICKNESS,
            arrow_opacity: DEFAULT_ARROW_OPACITY,
            arrow_style: ArrowStyle::Solid,
            arrow_count: DEFAULT_ARROW_COUNT,
            humanize: false,
            human_delay_min: DEFAULT_HUMAN_DELAY_MIN,
            human_delay_max: DEFAULT_HUMAN_DELAY_MAX,
            human_pause_chance: DEFAULT_HUMAN_PAUSE_CHANCE,
            human_variation: DEFAULT_HUMAN_VARIATION,
            elo_guard: DEFAULT_ELO_GUARD,
            time_control: TimeControl::Blitz,
            streak_guard: DEFAULT_STREAK_GUARD,
            rest_after_games: DEFAULT_REST_GAMES,
            rest_seconds: DEFAULT_REST_SECONDS,
        }
    }
}
impl ArrowStyle {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "solid" => Ok(Self::Solid),
            "dashed" => Ok(Self::Dashed),
            "outline" => Ok(Self::Outline),
            _ => Err("Expected solid, dashed or outline arrow style".into()),
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Solid => "solid",
            Self::Dashed => "dashed",
            Self::Outline => "outline",
        }
    }
}
