//! Human mode: Maia-2 chooses the move a player at the chosen rating would make; Stockfish
//! supplies legal moves and vetoes moves that throw away a piece or walk into mate.
use crate::{
    controller::{AnalysisProgress, Analyzer, History},
    engine::{Analysis, Candidate, EngineService, Score},
    maia::{sample, MaiaModel, Random},
};
use hxegine_core::config::{Settings, TimeControl, MAX_HUMAN_DELAY};
use std::sync::{atomic::AtomicBool, Arc, Mutex, MutexGuard};

/// A move is a big blunder when it loses at least this much (centipawns) against Stockfish's
/// best move and does not leave the player clearly winning anyway.
pub const BLUNDER_LOSS: i32 = 300;
/// How many of Maia's likeliest moves to try before falling back to Stockfish's move.
const CANDIDATES: usize = 4;
/// Maia-2 was not trained on the first ten plies, so there its odds are only a guide:
/// HxEgine picks among its top moves that Stockfish rates as sound openings.
pub const OPENING_PLIES: u32 = 10;
const OPENING_CANDIDATES: usize = 8;
pub const OPENING_LOSS: i32 = 50;

/// Plies played so far, from the FEN's full-move number and side to move.
pub fn ply(fen: &str) -> u32 {
    let mut fields = fen.split_whitespace().skip(1);
    let black = fields.next() == Some("b");
    let full: u32 = fields
        .nth(3)
        .and_then(|n| n.parse().ok())
        .unwrap_or(1)
        .max(1);
    2 * (full - 1) + u32::from(black)
}

/// True only for positions that really look like the first ten plies. A captured board
/// has no move history (its FEN says move 1), so a full-move count alone would treat
/// a captured middlegame as an opening; also require nearly all pieces on the board.
pub fn in_opening(fen: &str) -> bool {
    let pieces = fen
        .split_whitespace()
        .next()
        .unwrap_or("")
        .chars()
        .filter(char::is_ascii_alphabetic)
        .count();
    ply(fen) < OPENING_PLIES && pieces >= 30
}

/// One number per score from the mover's view; mates rank above any material.
pub fn value(score: Option<Score>) -> i32 {
    match score {
        None => 0,
        Some(Score::Centipawns(n)) => n,
        Some(Score::Mate(n)) if n > 0 => 100_000 - n,
        Some(Score::Mate(n)) => -100_000 - n,
    }
}
/// Turn the opponent's score after our move into our score for that move.
pub fn after_our_move(reply: Option<Score>) -> Option<Score> {
    reply.map(|score| match score {
        Score::Centipawns(n) => Score::Centipawns(-n),
        // The opponent is mated now (0) or later (-n): we mate in n + 1.
        Score::Mate(n) if n <= 0 => Score::Mate(1 - n),
        Score::Mate(n) => Score::Mate(-n),
    })
}
pub fn is_blunder(best: i32, chosen: i32) -> bool {
    best.saturating_sub(chosen) >= BLUNDER_LOSS && chosen < BLUNDER_LOSS
}

pub fn rating_label(rating: u32) -> String {
    match rating {
        0..=1099 => "under 1100".into(),
        2000.. => "2000+".into(),
        r => r.to_string(),
    }
}

/// Measures how messy a position is (0-100) from mobility, material, evaluation balance
/// and how close the best Stockfish lines are.
pub fn position_complexity(
    fen: &str,
    legal_count: usize,
    best_score: Option<Score>,
    candidates: &[Candidate],
) -> u8 {
    let pieces = fen
        .split_whitespace()
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .count() as f64;
    let midgame = ((pieces - 6.0) / 24.0).clamp(0.0, 1.0) * 0.35;
    let mobility = ((legal_count as f64 - 8.0) / 32.0).clamp(0.0, 1.0) * 0.30;
    let balance = match best_score {
        Some(Score::Centipawns(cp)) => (1.0 - cp.abs() as f64 / 500.0).clamp(0.0, 1.0) * 0.20,
        Some(Score::Mate(_)) => 0.03,
        None => 0.10,
    };
    let closeness = if candidates.len() >= 2 {
        match (candidates[0].score, candidates[1].score) {
            (Some(Score::Centipawns(a)), Some(Score::Centipawns(b))) => {
                let gap = (a - b).abs() as f64;
                (1.0 - (gap / 120.0)).clamp(0.0, 1.0) * 0.15
            }
            _ => 0.075,
        }
    } else {
        0.075
    };
    ((midgame + mobility + balance + closeness).clamp(0.0, 1.0) * 100.0).round() as u8
}

/// Probability of deliberately picking a plausible non-Maia-favourite move. Lower rated
/// players slip more often, complex positions invite more slips, and the IPR guard feeds a
/// lower effective rating when performance runs above the target.
pub fn slippage_chance(effective_elo: f64, complexity: u8) -> f64 {
    let elo_factor = ((2000.0 - effective_elo) / 1500.0).clamp(0.02, 0.55);
    let complexity_factor = 0.04 + 0.12 * f64::from(complexity.min(100)) / 100.0;
    (elo_factor + complexity_factor).clamp(0.02, 0.65)
}

/// Sample Maia's odds, with a bounded chance of a second/third choice whose probability is
/// not negligible for this rating. `sample()` remains the plain odds sampler for callers
/// and reference parity tests.
pub fn sample_rated(
    odds: &[(String, f32)],
    effective_elo: f64,
    complexity: u8,
    random_pick: f64,
    random_slip: f64,
) -> usize {
    let favourite = sample(odds, random_pick);
    if odds.len() <= 1 || random_slip.clamp(0.0, 1.0) >= slippage_chance(effective_elo, complexity)
    {
        return favourite;
    }
    let limit = odds.len().min(if effective_elo < 1200.0 { 5 } else { 4 });
    let floor = odds.first().map_or(0.0, |m| {
        m.1 * if effective_elo < 1200.0 { 0.01 } else { 0.05 }
    });
    let pool: Vec<usize> = (0..limit)
        .filter(|&i| i != favourite && odds[i].1 >= floor)
        .collect();
    if pool.is_empty() {
        return favourite;
    }
    let total: f64 = pool.iter().map(|&i| f64::from(odds[i].1).sqrt()).sum();
    let mut target = random_pick.clamp(0.0, 1.0) * total;
    for i in pool {
        target -= f64::from(odds[i].1).sqrt();
        if target < 0.0 {
            return i;
        }
    }
    favourite
}

/// Complexity-aware think time in seconds. Returns 0 when human-like timing is disabled.
pub fn think_seconds(
    settings: &Settings,
    complexity: u8,
    pressure: f64,
    random_a: f64,
    random_b: f64,
) -> f64 {
    if !settings.humanize {
        return 0.0;
    }
    let min = settings.human_delay_min.max(0.0);
    let max = settings.human_delay_max.max(min);
    let hard = f64::from(complexity.min(100)) / 100.0;
    let a = random_a.clamp(0.0, 1.0);
    let base = min + (max - min) * (((0.25 + 0.55 * hard) * 0.7 + 0.3 * a).clamp(0.0, 1.0));
    let scale = settings.time_control.think_scale();
    let mut seconds = base * scale;
    if random_b.clamp(0.0, 1.0) < settings.human_pause_chance.clamp(0.0, 1.0) {
        seconds += (1.0 + a * 2.5) * scale;
    }
    // Running low on the time-control budget speeds decisions up instead of flagging.
    seconds *= 1.0 - 0.55 * pressure.clamp(0.0, 1.0);
    let cap = settings.time_control.think_cap().min(MAX_HUMAN_DELAY);
    seconds.clamp(0.0, cap)
}

/// Session-level human profile: performance estimate, IPR guard, streak guard and clock use.
#[derive(Debug, Clone, PartialEq)]
pub struct HumanTracker {
    pub target_elo: u32,
    pub moves: u32,
    pub loss_sum: f64,
    pub blunders: u32,
    pub strong_streak: u32,
    pub think_seconds: f64,
    pub games_finished: u32,
}
impl HumanTracker {
    pub fn new(target_elo: u32) -> Self {
        Self {
            target_elo,
            moves: 0,
            loss_sum: 0.0,
            blunders: 0,
            strong_streak: 0,
            think_seconds: 0.0,
            games_finished: 0,
        }
    }
    pub fn reset(&mut self, target_elo: u32) {
        *self = Self::new(target_elo);
    }
    pub fn average_loss(&self) -> f64 {
        if self.moves == 0 {
            0.0
        } else {
            self.loss_sum / f64::from(self.moves)
        }
    }
    /// Human-readable accuracy (0-1) derived from average centipawn loss.
    pub fn accuracy(&self) -> f64 {
        if self.moves == 0 {
            0.0
        } else {
            (1.0 / (1.0 + self.average_loss() / 100.0)).clamp(0.0, 1.0)
        }
    }
    /// Intrinsic performance rating from move quality, independent of the target setting.
    pub fn estimated_ipr(&self) -> f64 {
        if self.moves == 0 {
            return f64::from(self.target_elo);
        }
        (2800.0 / (1.0 + (self.average_loss() / 55.0).powf(1.15))).clamp(400.0, 2800.0)
    }
    pub fn pressure(&self, time_control: TimeControl) -> f64 {
        (self.think_seconds / time_control.think_budget()).clamp(0.0, 1.0)
    }
    /// Effective rating used for this move after IPR and streak guards.
    pub fn effective_elo(&self, target: u32, guard: bool, streak_guard: u32) -> f64 {
        let mut elo = f64::from(target);
        if guard && self.moves >= 3 {
            let gap = self.estimated_ipr() - elo;
            elo -= (gap * 0.35).clamp(-180.0, 220.0);
        }
        if streak_guard > 0 && self.strong_streak >= streak_guard {
            elo -= 120.0;
        }
        elo.clamp(300.0, 2900.0)
    }
    pub fn record_move(
        &mut self,
        target_elo: u32,
        best_value: i32,
        chosen_value: i32,
        _rank: usize,
        complexity: u8,
        settings: &Settings,
    ) {
        let loss = best_value.saturating_sub(chosen_value).max(0);
        self.target_elo = target_elo;
        self.moves = self.moves.saturating_add(1);
        self.loss_sum += f64::from(loss.min(1000));
        if is_blunder(best_value, chosen_value) {
            self.blunders = self.blunders.saturating_add(1);
        }
        if loss <= 25 {
            self.strong_streak = self.strong_streak.saturating_add(1);
        } else {
            self.strong_streak = 0;
        }
        let pressure = self.pressure(settings.time_control);
        self.think_seconds += think_seconds(settings, complexity, pressure, 0.5, 0.5);
    }
    pub fn note_game_finished(&mut self) {
        self.games_finished = self.games_finished.saturating_add(1);
    }
}

fn tracker_lock(tracker: &Arc<Mutex<HumanTracker>>) -> MutexGuard<'_, HumanTracker> {
    tracker.lock().unwrap_or_else(|e| e.into_inner())
}

#[allow(clippy::too_many_arguments)]
fn record_choice(
    tracker: &Arc<Mutex<HumanTracker>>,
    settings: &Settings,
    target: u32,
    best_value: i32,
    chosen_value: i32,
    rank: usize,
    complexity: u8,
) {
    tracker_lock(tracker).record_move(target, best_value, chosen_value, rank, complexity, settings);
}

pub struct HumanPlayer<'a> {
    pub engine: &'a mut EngineService,
    pub model: &'a mut MaiaModel,
    pub rating: u32,
    /// Depth of the Stockfish safety check (kept low: it is a veto, not the move choice).
    pub check_depth: u32,
    pub random: Random,
    /// Receives a one-line summary of each choice for the move details.
    pub report: &'a mut dyn FnMut(String),
    /// Target Elo, timing profile and guard settings.
    pub settings: &'a Settings,
    /// Session performance/IPR/clock tracker shared across moves.
    pub tracker: Arc<Mutex<HumanTracker>>,
}
impl HumanPlayer<'_> {
    /// The position after `mv` and Stockfish's score for it from our side.
    fn after(
        &mut self,
        fen: &str,
        mv: &str,
        best: &Analysis,
        cancelled: &AtomicBool,
    ) -> Result<(String, Option<Score>), String> {
        if best.best_move.as_deref() == Some(mv) {
            if let Some(after) = &best.updated_fen {
                return Ok((after.clone(), best.score));
            }
        }
        let after = self
            .engine
            .position_after(fen, mv, cancelled)
            .map_err(|e| e.to_string())?;
        let reply = self
            .engine
            .get_best_move(
                self.check_depth.saturating_sub(1).max(1),
                &after,
                cancelled,
                |_, _| {},
            )
            .map_err(|e| e.to_string())?;
        Ok((after, after_our_move(reply.score)))
    }
}
impl Analyzer for HumanPlayer<'_> {
    fn analyze(
        &mut self,
        _depth: u32,
        fen: &str,
        cancelled: &AtomicBool,
        progress: &mut AnalysisProgress<'_>,
    ) -> Result<Analysis, String> {
        let legal = self
            .engine
            .legal_moves(fen, cancelled)
            .map_err(|e| e.to_string())?;
        let mut best = self
            .engine
            .get_best_move(self.check_depth, fen, cancelled, &mut |depth, score| {
                progress(depth, score, &[])
            })
            .map_err(|e| e.to_string())?;
        let complexity = position_complexity(fen, legal.len(), best.score, &best.candidates);
        let (effective_elo, pressure) = {
            let tracker = tracker_lock(&self.tracker);
            (
                tracker.effective_elo(
                    self.rating,
                    self.settings.elo_guard,
                    self.settings.streak_guard,
                ),
                tracker.pressure(self.settings.time_control),
            )
        };
        let clock_pressure = (pressure * 100.0).round().clamp(0.0, 100.0) as u8;
        best.complexity = complexity;
        best.clock_pressure = clock_pressure;
        if legal.is_empty() || best.best_move.is_none() {
            // Mate or stalemate on the board: Stockfish's result says which.
            return Ok(best);
        }
        let prediction = self.model.predict(fen, &legal, self.rating, self.rating)?;
        let odds = prediction.odds;
        let best_value = value(best.score);
        let top: Vec<_> = odds
            .iter()
            .take(3)
            .map(|(m, p)| format!("{m} {:.0}%", p * 100.0))
            .collect();
        let summary = format!("Maia {}: {}", rating_label(self.rating), top.join(", "));
        let maia_candidates: Vec<Candidate> = odds
            .iter()
            .take(crate::engine::MULTIPV)
            .map(|(mv, p)| Candidate {
                mv: mv.clone(),
                score: None,
                probability: (p * 100.0).round().clamp(0.0, 100.0) as u8,
            })
            .collect();
        let chosen = |mv: &str, after: String, score: Option<Score>| Analysis {
            best_move: Some(mv.to_owned()),
            updated_fen: Some(after),
            score,
            depth: best.depth,
            stopped: false,
            candidates: maia_candidates.clone(),
            complexity,
            clock_pressure,
        };
        if in_opening(fen) {
            let mut pool = Vec::new();
            let favourites = (0..odds.len().min(OPENING_CANDIDATES)).chain(
                odds.iter()
                    .position(|m| best.best_move.as_deref() == Some(&m.0)),
            );
            // Lower ratings explore a flatter opening repertoire; higher ratings stay
            // closer to Maia's preferred setup while still varying between games.
            let exponent = if effective_elo < 1400.0 {
                0.35
            } else if effective_elo > 1900.0 {
                0.75
            } else {
                0.5
            };
            let mut seen = Vec::new();
            for i in favourites {
                if seen.contains(&i) {
                    continue;
                }
                seen.push(i);
                let (after, score) = self.after(fen, &odds[i].0, &best, cancelled)?;
                if best_value.saturating_sub(value(score)) <= OPENING_LOSS {
                    pool.push((i, after, score, f64::from(odds[i].1).powf(exponent)));
                }
            }
            if pool.is_empty() {
                record_choice(
                    &self.tracker,
                    self.settings,
                    self.rating,
                    best_value,
                    best_value,
                    0,
                    complexity,
                );
                (self.report)(summary);
                return Ok(best);
            }
            let total: f64 = pool.iter().map(|c| c.3).sum();
            let mut target = self.random.uniform() * total;
            let pick = pool
                .iter()
                .position(|c| {
                    target -= c.3;
                    target < 0.0
                })
                .unwrap_or(0);
            let (i, after, score, _) = pool.swap_remove(pick);
            record_choice(
                &self.tracker,
                self.settings,
                self.rating,
                best_value,
                value(score),
                i,
                complexity,
            );
            (self.report)(format!("{summary} (opening)"));
            return Ok(chosen(&odds[i].0, after, score));
        }
        let first = sample_rated(
            &odds,
            effective_elo,
            complexity,
            self.random.uniform(),
            self.random.uniform(),
        );
        let order = std::iter::once(first)
            .chain((0..odds.len()).filter(|&i| i != first))
            .take(CANDIDATES);
        for i in order {
            let mv = &odds[i].0;
            if best.best_move.as_deref() == Some(mv.as_str()) {
                record_choice(
                    &self.tracker,
                    self.settings,
                    self.rating,
                    best_value,
                    best_value,
                    i,
                    complexity,
                );
                (self.report)(summary);
                return Ok(best);
            }
            let (after, score) = self.after(fen, mv, &best, cancelled)?;
            if is_blunder(best_value, value(score)) {
                log::info!(target:"maia","Skipped {mv}: Stockfish {best_value} vs {}", value(score));
                continue;
            }
            record_choice(
                &self.tracker,
                self.settings,
                self.rating,
                best_value,
                value(score),
                i,
                complexity,
            );
            (self.report)(summary);
            return Ok(chosen(mv, after, score));
        }
        record_choice(
            &self.tracker,
            self.settings,
            self.rating,
            best_value,
            best_value,
            0,
            complexity,
        );
        (self.report)(format!(
            "{summary}. Its likely moves lost material, so Stockfish's move was played."
        ));
        Ok(best)
    }
    fn reconcile_reply(
        &mut self,
        before: &str,
        observed: &str,
        cancelled: &AtomicBool,
    ) -> Result<Option<String>, String> {
        Analyzer::reconcile_reply(&mut *self.engine, before, observed, cancelled)
    }
}
impl History for HumanPlayer<'_> {
    fn has_legal_moves(&mut self, fen: &str, cancelled: &AtomicBool) -> Result<bool, String> {
        History::has_legal_moves(&mut *self.engine, fen, cancelled)
    }
}

/// Lets the move loop drive either engine through one type.
pub enum Player<'a, 'b> {
    Stockfish(&'a mut EngineService),
    Human(&'a mut HumanPlayer<'b>),
}
impl Analyzer for Player<'_, '_> {
    fn analyze(
        &mut self,
        depth: u32,
        fen: &str,
        cancelled: &AtomicBool,
        progress: &mut AnalysisProgress<'_>,
    ) -> Result<Analysis, String> {
        match self {
            Player::Stockfish(e) => Analyzer::analyze(&mut **e, depth, fen, cancelled, progress),
            Player::Human(h) => h.analyze(depth, fen, cancelled, progress),
        }
    }
    fn reconcile_reply(
        &mut self,
        before: &str,
        observed: &str,
        cancelled: &AtomicBool,
    ) -> Result<Option<String>, String> {
        match self {
            Player::Stockfish(e) => {
                Analyzer::reconcile_reply(&mut **e, before, observed, cancelled)
            }
            Player::Human(h) => h.reconcile_reply(before, observed, cancelled),
        }
    }
}
impl History for Player<'_, '_> {
    fn has_legal_moves(&mut self, fen: &str, cancelled: &AtomicBool) -> Result<bool, String> {
        match self {
            Player::Stockfish(e) => History::has_legal_moves(&mut **e, fen, cancelled),
            Player::Human(h) => h.has_legal_moves(fen, cancelled),
        }
    }
}
