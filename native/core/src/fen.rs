//! FEN transformations and placement-based castling checks.
use crate::{board::fen_to_list, notation::Move, Color};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CastleSide {
    Kingside,
    Queenside,
}
pub fn rook_move(color: Color, side: CastleSide) -> &'static str {
    match (color, side) {
        (Color::White, CastleSide::Kingside) => "h1f1",
        (Color::White, CastleSide::Queenside) => "a1d1",
        (Color::Black, CastleSide::Kingside) => "h8f8",
        (Color::Black, CastleSide::Queenside) => "a8d8",
    }
}

/// Accepts a placement or a full FEN, validates it, and returns six fields.
pub fn normalize_manual_fen(value: &str) -> Result<String, String> {
    let fields: Vec<&str> = value.split_whitespace().collect();
    if fields.is_empty() {
        return Err("Manual FEN is empty".into());
    }
    if fields.len() > 6 {
        return Err("Manual FEN can have at most six fields".into());
    }
    let cells = fen_to_list(fields[0])?;
    if cells.iter().filter(|&&piece| piece == 'K').count() != 1
        || cells.iter().filter(|&&piece| piece == 'k').count() != 1
    {
        return Err("Manual FEN needs exactly one white king and one black king".into());
    }
    let active = fields.get(1).copied().unwrap_or("w");
    if !matches!(active, "w" | "b") {
        return Err("Manual FEN active color must be w or b".into());
    }
    let castling = fields.get(2).copied().unwrap_or("-");
    let mut rights = String::new();
    if castling != "-" {
        let mut seen = 0u8;
        for ch in castling.chars() {
            let bit = match ch {
                'K' => 1,
                'Q' => 2,
                'k' => 4,
                'q' => 8,
                _ => 0,
            };
            if bit == 0 || seen & bit != 0 {
                return Err("Manual FEN castling field must contain K, Q, k, q or -".into());
            }
            seen |= bit;
        }
        for ch in ['K', 'Q', 'k', 'q'] {
            if castling.contains(ch) {
                rights.push(ch);
            }
        }
    } else {
        rights.push('-');
    }
    let en_passant = fields.get(3).copied().unwrap_or("-");
    if en_passant != "-"
        && !(en_passant.len() == 2
            && (b'a'..=b'h').contains(&en_passant.as_bytes()[0])
            && (b'1'..=b'8').contains(&en_passant.as_bytes()[1]))
    {
        return Err("Manual FEN en passant field must be a square or -".into());
    }
    let halfmove = fields.get(4).copied().unwrap_or("0");
    let fullmove = fields.get(5).copied().unwrap_or("1");
    if halfmove.is_empty() || !halfmove.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("Manual FEN halfmove clock must be a non-negative number".into());
    }
    if fullmove.is_empty()
        || !fullmove.bytes().all(|byte| byte.is_ascii_digit())
        || fullmove.starts_with('0')
    {
        return Err("Manual FEN fullmove number must be a positive number".into());
    }
    Ok([fields[0], active, &rights, en_passant, halfmove, fullmove].join(" "))
}

pub fn flip_board(fen: &str) -> Result<String, String> {
    fen_to_list(fen)?;
    let mut fields: Vec<String> = fen.split_whitespace().map(str::to_owned).collect();
    fields[0] = fields[0]
        .split('/')
        .rev()
        .map(|row| row.chars().rev().collect::<String>())
        .collect::<Vec<_>>()
        .join("/");
    Ok(fields.join(" "))
}

/// Placement-based compatibility check, not a reconstruction of legal move history.
pub fn is_castling_possible(fen: &str, color: Color, side: CastleSide) -> Result<bool, String> {
    let board = fen_to_list(fen)?;
    let (base, king, rook) = match color {
        Color::White => (56, 'K', 'R'),
        Color::Black => (0, 'k', 'r'),
    };
    Ok(board[base + 4] == king
        && board[base
            + match side {
                CastleSide::Kingside => 7,
                CastleSide::Queenside => 0,
            }]
            == rook)
}

pub fn is_two_square_king_move(
    value: &str,
    fen: &str,
    color: Color,
) -> Result<Option<CastleSide>, String> {
    if value.is_empty() || value == "(none)" {
        return Ok(None);
    }
    let mv = Move::parse(value)?;
    let board = fen_to_list(fen)?;
    let king = if color == Color::White { 'K' } else { 'k' };
    if mv.from / 8 != mv.to / 8 || (mv.from % 8).abs_diff(mv.to % 8) != 2 || board[mv.from] != king
    {
        return Ok(None);
    }
    Ok(Some(if mv.to > mv.from {
        CastleSide::Kingside
    } else {
        CastleSide::Queenside
    }))
}

pub fn update_fen_castling_rights(
    player: Color,
    kingside: bool,
    queenside: bool,
    fen: &str,
) -> Result<String, String> {
    let mut fields: Vec<_> = fen.split_whitespace().map(str::to_owned).collect();
    if fields.len() != 6 {
        return Err("Expected six FEN fields".into());
    }
    let mut rights = String::new();
    for (color, side, symbol, enabled) in [
        (Color::White, CastleSide::Kingside, 'K', kingside),
        (Color::White, CastleSide::Queenside, 'Q', queenside),
        (Color::Black, CastleSide::Kingside, 'k', kingside),
        (Color::Black, CastleSide::Queenside, 'q', queenside),
    ] {
        if is_castling_possible(fen, color, side)? && (color != player || enabled) {
            rights.push(symbol);
        }
    }
    fields[2] = if rights.is_empty() {
        "-".into()
    } else {
        rights
    };
    Ok(fields.join(" "))
}
