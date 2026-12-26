use hxegine_core::config::{Settings, TimeControl};
use hxegine_runtime::{
    engine::{Candidate, Score},
    human::{
        after_our_move, in_opening, is_blunder, position_complexity, rating_label, sample_rated,
        slippage_chance, think_seconds, value, HumanTracker,
    },
    maia::{self, encode, legal_odds, mirror_move, rating_category, sample},
};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn fixture() -> Vec<Value> {
    serde_json::from_str(include_str!("fixtures/maia2.json")).unwrap()
}
fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn vocabulary_and_rating_bands_match_maia2() {
    assert_eq!(maia::vocabulary_size(), 1880);
    let bands: Vec<_> = [0, 1099, 1100, 1199, 1200, 1500, 1999, 2000, 2800]
        .into_iter()
        .map(rating_category)
        .collect();
    assert_eq!(bands, [0, 0, 1, 1, 2, 5, 9, 10, 10]);
    assert_eq!(mirror_move("e7e8q"), "e2e1q");
    assert_eq!(mirror_move("e1g1"), "e8g8");
    assert_eq!(rating_label(1000), "under 1100");
    assert_eq!(rating_label(1500), "1500");
    assert_eq!(rating_label(2000), "2000+");
}

/// Reference planes come from the original Python preprocessing (python-chess), including
/// mirrored Black positions, legal en passant and castling rights without their rook.
#[test]
fn board_encoding_matches_reference_preprocessing() {
    for case in fixture() {
        let fen = case["fen"].as_str().unwrap();
        let legal = strings(&case["legal"]);
        let encoded = encode(fen, &legal).unwrap();
        let ones: Vec<usize> = encoded
            .planes
            .iter()
            .enumerate()
            .filter(|(_, v)| **v == 1.0)
            .map(|(i, _)| i)
            .collect();
        let expected: Vec<usize> = case["ones"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_u64().unwrap() as usize)
            .collect();
        assert_eq!(ones, expected, "{fen}");
        assert_eq!(encoded.mirrored, fen.contains(" b "), "{fen}");
        // Every legal move must exist in the vocabulary in the model's orientation.
        legal_odds(&vec![0.0; 1880], &legal, encoded.mirrored).unwrap();
    }
}

#[test]
fn en_passant_counts_only_when_the_capture_is_legal() {
    let fen = "rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3";
    let with = encode(fen, &["e5f6".into()]).unwrap();
    let without = encode(fen, &["e2e4".into()]).unwrap();
    let ep = 17 * 64 + 5 * 8 + 5;
    assert_eq!(with.planes[ep], 1.0);
    assert_eq!(without.planes[ep], 0.0);
    assert!(encode("8/8/8/8 w - -", &[]).is_err());
    assert!(encode("8/8/8/8/8/8/8/8 x - -", &[]).is_err());
}

#[test]
fn odds_cover_only_legal_moves_and_sampling_skips_unlikely_ones() {
    let mut logits = vec![-50.0f32; 1880];
    let legal: Vec<String> = ["e2e4", "d2d4", "a2a3"].map(String::from).into();
    let index = |m: &str| {
        include_str!("../src/maia2_moves.txt")
            .lines()
            .position(|l| l == m)
            .unwrap()
    };
    logits[index("e2e4")] = 2.0;
    logits[index("d2d4")] = 1.0;
    logits[index("a2a3")] = -6.0;
    logits[index("g1f3")] = 9.0; // Not legal here, so it must be ignored.
    let odds = legal_odds(&logits, &legal, false).unwrap();
    assert_eq!(odds[0].0, "e2e4");
    assert!((odds.iter().map(|m| m.1).sum::<f32>() - 1.0).abs() < 1e-5);
    // a2a3 is far under a tenth of e2e4's odds, so no draw picks it.
    let picks: Vec<_> = (0..100)
        .map(|i| sample(&odds, f64::from(i) / 100.0))
        .collect();
    assert!(picks.contains(&0) && picks.contains(&1) && !picks.contains(&2));
    // Black moves are looked up mirrored and returned in real orientation.
    let mirrored = legal_odds(&logits, &["e7e5".into(), "d7d5".into()], true).unwrap();
    assert_eq!(mirrored[0].0, "e7e5");
    assert!(legal_odds(&logits, &["e2e9".into()], false).is_err());
}

#[test]
fn blunder_check_scores_from_the_movers_side() {
    assert_eq!(after_our_move(Some(Score::Mate(0))), Some(Score::Mate(1)));
    assert_eq!(after_our_move(Some(Score::Mate(-2))), Some(Score::Mate(3)));
    assert_eq!(after_our_move(Some(Score::Mate(2))), Some(Score::Mate(-2)));
    assert_eq!(
        after_our_move(Some(Score::Centipawns(40))),
        Some(Score::Centipawns(-40))
    );
    assert!(value(Some(Score::Mate(1))) > value(Some(Score::Mate(3))));
    assert!(value(Some(Score::Mate(-3))) > value(Some(Score::Mate(-1))));
    // Hanging a piece is vetoed; a small inaccuracy or a still-winning slip is allowed.
    assert!(is_blunder(50, -300));
    assert!(!is_blunder(50, -100));
    assert!(!is_blunder(900, 500));
    assert!(is_blunder(0, value(Some(Score::Mate(-2)))));
    assert!(!is_blunder(value(Some(Score::Mate(2))), 700));
}

#[test]
fn only_a_complete_matching_download_is_installed() {
    let dir = std::env::temp_dir().join(format!("hxegine-maia-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let target = dir.join(maia::MODEL_FILE);
    assert!(!maia::install_downloaded(&target).unwrap());
    // An unfinished download stays until it is complete.
    std::fs::write(maia::part_path(&target), b"partial").unwrap();
    assert!(!maia::install_downloaded(&target).unwrap());
    // A wrong file at the final path is removed rather than loaded.
    std::fs::write(&target, b"not the model").unwrap();
    assert!(!maia::install_downloaded(&target).unwrap());
    assert!(!target.exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

/// The converted model must pick the same favourite move as the original PyTorch model and
/// give nearly the same odds. CI sets HXEGINE_MAIA_MODEL and HXEGINE_ORT.
#[test]
#[ignore = "Requires HXEGINE_MAIA_MODEL and HXEGINE_ORT"]
fn converted_model_matches_reference_predictions() {
    let model = PathBuf::from(std::env::var_os("HXEGINE_MAIA_MODEL").unwrap());
    let runtime = PathBuf::from(std::env::var_os("HXEGINE_ORT").unwrap());
    assert_eq!(maia::sha256_file(&model).unwrap(), maia::MODEL_SHA256);
    // An installed copy is reused without re-hashing, yet any change is still caught.
    let dir = std::env::temp_dir().join(format!("hxegine-maia-cache-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let copy = dir.join(maia::MODEL_FILE);
    std::fs::copy(&model, maia::part_path(&copy)).unwrap();
    assert!(maia::install_downloaded(&copy).unwrap());
    assert!(maia::install_downloaded(&copy).unwrap());
    std::fs::OpenOptions::new()
        .append(true)
        .open(&copy)
        .and_then(|mut file| std::io::Write::write_all(&mut file, b"x"))
        .unwrap();
    assert!(!maia::install_downloaded(&copy).unwrap());
    assert!(!copy.exists());
    std::fs::remove_dir_all(&dir).unwrap();
    let mut maia = maia::MaiaModel::load(&model, &runtime).unwrap();
    let cases = fixture();
    let mut same = 0;
    for case in &cases {
        let fen = case["fen"].as_str().unwrap();
        let legal = strings(&case["legal"]);
        let rating = case["elo_self"].as_u64().unwrap() as u32;
        let opponent = case["elo_oppo"].as_u64().unwrap() as u32;
        let started = std::time::Instant::now();
        let prediction = maia.predict(fen, &legal, rating, opponent).unwrap();
        let elapsed = started.elapsed();
        let top = case["top"].as_array().unwrap();
        if prediction.odds[0].0 == top[0][0].as_str().unwrap() {
            same += 1;
        }
        for expected in top {
            let name = expected[0].as_str().unwrap();
            let p = expected[1].as_f64().unwrap() as f32;
            let ours = prediction.odds.iter().find(|m| m.0 == name).unwrap().1;
            assert!((ours - p).abs() < 0.01, "{fen} {name}: {ours} vs {p}");
        }
        let score = case["white_score"].as_f64().unwrap() as f32;
        assert!((prediction.white_score - score).abs() < 0.01, "{fen}");
        println!("{fen}: {} in {elapsed:?}", prediction.odds[0].0);
    }
    // Near-ties may swap after fp16 storage; nearly every favourite must still agree.
    assert!(same * 100 >= cases.len() * 95, "{same}/{}", cases.len());
}

/// Human mode end to end: real Stockfish and the converted model. CI sets the paths.
#[test]
#[ignore = "Requires HXEGINE_MAIA_MODEL and HXEGINE_ORT; downloads Stockfish unless HXEGINE_STOCKFISH is set"]
fn human_player_picks_varied_legal_moves_and_handles_game_over() {
    use hxegine_runtime::{
        controller::Analyzer,
        engine::{EngineService, Timeouts},
        human::HumanPlayer,
    };
    use std::sync::atomic::AtomicBool;
    let path = |name| PathBuf::from(std::env::var_os(name).unwrap());
    let cancelled = AtomicBool::new(false);
    // CI installs an official Stockfish the way the app does when none is given.
    let temp = std::env::temp_dir().join(format!("hxegine-maia-sf-{}", std::process::id()));
    let stockfish = match std::env::var_os("HXEGINE_STOCKFISH") {
        Some(path) => PathBuf::from(path),
        None => {
            std::fs::create_dir_all(&temp).unwrap();
            hxegine_runtime::installer::install_stockfish(&temp, &cancelled, |_| {}).unwrap()
        }
    };
    let mut engine = EngineService::new(
        std::process::Command::new(&stockfish),
        vec!["setoption name Threads value 1".into()],
        Timeouts::default(),
    )
    .unwrap();
    let mut model =
        maia::MaiaModel::load(&path("HXEGINE_MAIA_MODEL"), &path("HXEGINE_ORT")).unwrap();
    let cancelled = AtomicBool::new(false);
    let mut notes = Vec::new();
    let mut report = |note: String| notes.push(note);
    let mut player = HumanPlayer {
        engine: &mut engine,
        model: &mut model,
        rating: 1100,
        check_depth: 10,
        random: maia::Random::from_clock(),
        report: &mut report,
        settings: &Settings::default(),
        tracker: Arc::new(Mutex::new(HumanTracker::new(1100))),
    };
    let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    let mut seen = std::collections::BTreeSet::new();
    for _ in 0..12 {
        let started = std::time::Instant::now();
        let analysis = player
            .analyze(0, start, &cancelled, &mut |_, _, _| {})
            .unwrap();
        let chosen = analysis.best_move.unwrap();
        assert!(analysis.updated_fen.unwrap().contains(" b "));
        println!("{chosen} in {:?}", started.elapsed());
        seen.insert(chosen);
    }
    // A 1100 player does not open the same way every game, but never with an unsound move.
    assert!(seen.len() >= 2, "{seen:?}");
    assert!(
        seen.iter()
            .all(|m| !["b1a3", "g1h3", "f2f3", "g2g4"].contains(&m.as_str())),
        "{seen:?}"
    );
    for case in fixture().iter().take(20) {
        let fen = case["fen"].as_str().unwrap();
        let legal = strings(&case["legal"]);
        let analysis = player
            .analyze(0, fen, &cancelled, &mut |_, _, _| {})
            .unwrap();
        assert!(
            legal.contains(analysis.best_move.as_ref().unwrap()),
            "{fen}"
        );
    }
    // Checkmated side: no move, and Stockfish's mate score is kept for the game result.
    let mated = "R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1";
    let analysis = player
        .analyze(0, mated, &cancelled, &mut |_, _, _| {})
        .unwrap();
    assert_eq!(analysis.best_move, None);
    assert_eq!(analysis.score, Some(Score::Mate(0)));
    assert!(
        notes.iter().all(|n| n.starts_with("Maia 1100: ")),
        "{notes:?}"
    );
    let _ = std::fs::remove_dir_all(&temp);
}

#[test]
fn only_real_openings_use_the_opening_rule() {
    // Start position and an early opening: full board, low move number.
    assert!(in_opening(
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    ));
    assert!(in_opening(
        "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"
    ));
    // A captured middlegame has no history, so its FEN says move 1.
    assert!(!in_opening(
        "r4rk1/pp3ppp/2n5/3q4/3P4/5N2/PP3PPP/R2Q1RK1 w - - 0 1"
    ));
    // Past the tenth ply, even with every piece on the board.
    assert!(!in_opening(
        "r1bqkb1r/pppp1ppp/2n2n2/4p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 4 6"
    ));
}

#[test]
fn target_elo_ranges_and_complexity_timing_are_bounded() {
    assert_eq!(rating_category(100), 0);
    assert_eq!(rating_category(400), 0);
    assert_eq!(rating_category(1550), 5);
    assert_eq!(rating_category(2800), 10);
    assert_eq!(rating_category(3500), 10);
    let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    let quiet = position_complexity(start, 20, Some(Score::Centipawns(0)), &[]);
    let sharp = position_complexity(
        "r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7",
        40,
        Some(Score::Centipawns(10)),
        &[
            Candidate {
                mv: "c1g5".into(),
                score: Some(Score::Centipawns(10)),
                probability: 40,
            },
            Candidate {
                mv: "d1d2".into(),
                score: Some(Score::Centipawns(-10)),
                probability: 35,
            },
        ],
    );
    assert!(quiet > 0 && quiet <= 100);
    assert!(sharp > quiet, "{sharp} vs {quiet}");
    assert!(position_complexity(start, 0, Some(Score::Mate(1)), &[]) < sharp);

    let mut settings = Settings {
        humanize: true,
        human_delay_min: 1.0,
        human_delay_max: 5.0,
        human_pause_chance: 0.0,
        time_control: TimeControl::Blitz,
        ..Settings::default()
    };
    let calm = think_seconds(&settings, 0, 0.0, 0.0, 1.0);
    let hard = think_seconds(&settings, 100, 0.0, 0.0, 1.0);
    assert!((1.0..=5.0).contains(&calm), "{calm}");
    assert!(hard > calm && hard <= 8.0, "{hard}");
    let pressured = think_seconds(&settings, 100, 1.0, 0.0, 1.0);
    assert!(pressured < hard, "{pressured} vs {hard}");
    settings.time_control = TimeControl::Bullet;
    let bullet = think_seconds(&settings, 100, 0.0, 0.0, 1.0);
    assert!(bullet <= TimeControl::Bullet.think_cap(), "{bullet}");
    settings.humanize = false;
    assert_eq!(think_seconds(&settings, 100, 0.0, 0.0, 0.0), 0.0);
    settings.humanize = true;
    settings.human_pause_chance = 1.0;
    settings.time_control = TimeControl::Rapid;
    let paused = think_seconds(&settings, 0, 0.0, 1.0, 0.0);
    assert!(paused > calm, "{paused} vs {calm}");
}

#[test]
fn rated_sampling_varies_moves_and_ipr_guard_pulls_performance_to_target() {
    let odds = [
        ("e2e4".to_string(), 0.55f32),
        ("d2d4".to_string(), 0.30),
        ("g1f3".to_string(), 0.10),
        ("a2a3".to_string(), 0.05),
    ];
    // At a high rating slips are rare, at a low rating second choices appear.
    assert!(slippage_chance(2400.0, 20) < slippage_chance(1200.0, 20));
    assert!(slippage_chance(1500.0, 90) > slippage_chance(1500.0, 5));
    let low: Vec<_> = (0..40)
        .map(|i| sample_rated(&odds, 900.0, 70, i as f64 / 40.0, 0.0))
        .collect();
    let high: Vec<_> = (0..40)
        .map(|i| sample_rated(&odds, 2600.0, 20, i as f64 / 40.0, 0.99))
        .collect();
    let plain: Vec<_> = (0..40).map(|i| sample(&odds, i as f64 / 40.0)).collect();
    // Below the slip threshold rated sampling follows Maia's odds exactly.
    assert_eq!(high, plain);
    assert!(low.iter().zip(&plain).any(|(a, b)| a != b));
    assert!(low.iter().all(|&i| i < odds.len()));

    let settings = Settings {
        humanize: true,
        human_delay_min: 0.5,
        human_delay_max: 1.0,
        ..Settings::default()
    };
    let mut tracker = HumanTracker::new(1200);
    // Several perfect moves raise the measured performance well above the target.
    for _ in 0..6 {
        tracker.record_move(1200, 20, 20, 0, 30, &settings);
    }
    assert!(
        tracker.estimated_ipr() > 2000.0,
        "{}",
        tracker.estimated_ipr()
    );
    let guarded = tracker.effective_elo(1200, true, 0);
    let raw = tracker.effective_elo(1200, false, 0);
    assert!(guarded < raw - 100.0, "{guarded} vs {raw}");
    // A streak guard lowers the rating further once the streak reaches its limit.
    let streaked = tracker.effective_elo(1200, true, 3);
    assert!(streaked < guarded, "{streaked} vs {guarded}");
    assert!(tracker.think_seconds > 0.0);
    assert!((0.0..=1.0).contains(&tracker.accuracy()));
    // Blunders are counted and reset the perfect streak.
    tracker.record_move(1200, 100, -300, 3, 90, &settings);
    assert_eq!(tracker.blunders, 1);
    assert_eq!(tracker.strong_streak, 0);
    let _ = value(Some(Score::Mate(1)));
    let _ = after_our_move(Some(Score::Mate(0)));
    let _ = is_blunder(0, -500);
}
