// Pure chess/domain helpers: FEN validation, move notation, board geometry and move updates.

export const CHESSBOARD_CLASS_ID = 12;
export const CLASS_TO_FEN = ['p', 'r', 'n', 'b', 'q', 'k', 'P', 'R', 'N', 'B', 'Q', 'K'];
export const PROMOTION_PIECE_IDS = [10, 7, 9, 8];
export const PROMOTION_PIECE_IDS_BLACK = [4, 1, 3, 2];

export function fenToList(fen) {
  const placement = String(fen).trim().split(/\s+/)[0];
  if (!placement) throw new Error('Empty FEN');
  const rows = placement.split('/');
  if (rows.length !== 8) throw new Error('FEN must contain eight rows');
  const cells = [];
  for (const row of rows) {
    let count = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        const n = Number(ch);
        for (let i = 0; i < n; i += 1) cells.push(' ');
        count += n;
      } else if ('pnbrqkPNBRQK'.includes(ch)) {
        cells.push(ch);
        count += 1;
      } else throw new Error('Invalid FEN piece or empty-square count');
    }
    if (count !== 8) throw new Error('FEN row must contain eight squares');
  }
  if (cells.length !== 64) throw new Error('FEN must contain 64 squares');
  return cells;
}

export function listToFen(cells) {
  const rows = [];
  for (let row = 0; row < 8; row += 1) {
    let text = '';
    let empty = 0;
    for (let col = 0; col < 8; col += 1) {
      const cell = cells[row * 8 + col];
      if (cell === ' ') empty += 1;
      else {
        if (empty) text += String(empty);
        empty = 0;
        text += cell;
      }
    }
    if (empty) text += String(empty);
    rows.push(text);
  }
  return rows.join('/');
}

export function validateFen(fen) {
  if (typeof fen !== 'string' || /[\n\r\0]/.test(fen)) throw new Error('FEN must be a single line');
  const fields = fen.trim().split(/\s+/);
  if (fields.length !== 6) throw new Error('Expected six FEN fields');
  const cells = fenToList(fen);
  if (cells.filter((c) => c === 'K').length !== 1 || cells.filter((c) => c === 'k').length !== 1) {
    throw new Error('Expected one king per color');
  }
  if (!['w', 'b'].includes(fields[1])) throw new Error('Invalid FEN side/castling fields');
  if (!(fields[2] === '-' || /^[KQkq]+$/.test(fields[2]))) throw new Error('Invalid FEN side/castling fields');
  if (fields[3] !== '-' && !/^[a-h][36]$/.test(fields[3])) throw new Error('Invalid en-passant square');
  const u32 = (text) => /^\d+$/.test(text) && Number(text) <= 0xffffffff;
  if (!u32(fields[4]) || !u32(fields[5]) || Number(fields[5]) === 0) {
    throw new Error('Invalid FEN counters');
  }
  return true;
}

export function placement(fen) {
  return String(fen).trim().split(/\s+/)[0];
}

export function flipBoard(fen) {
  fenToList(fen);
  const fields = fen.trim().split(/\s+/);
  fields[0] = fields[0]
    .split('/')
    .reverse()
    .map((row) => [...row].reverse().join(''))
    .join('/');
  return fields.join(' ');
}

export function algebraicToIndex(square) {
  if (!/^[a-h][1-8]$/.test(square)) throw new Error('Expected square a1 through h8');
  const file = square.charCodeAt(0) - 97;
  const rank = square.charCodeAt(1) - 49;
  return (7 - rank) * 8 + file;
}

export function indexToAlgebraic(index) {
  if (!Number.isInteger(index) || index < 0 || index > 63) throw new Error('Square index out of range');
  const row = Math.floor(index / 8);
  const col = index % 8;
  return `${String.fromCharCode(97 + col)}${8 - row}`;
}

export function parseUci(value) {
  if (typeof value !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value)) {
    throw new Error('Expected a UCI move such as e2e4 or e7e8q');
  }
  return {
    value,
    from: algebraicToIndex(value.slice(0, 2)),
    to: algebraicToIndex(value.slice(2, 4)),
    promotion: value.length === 5 ? value[4] : null,
  };
}

/** Screen square for a UCI square given the player's orientation (color at bottom). */
export function squareToScreen(index, color) {
  const file = index % 8;
  const row = Math.floor(index / 8); // 0 = rank 8
  if (color === 'b') return { col: 7 - file, row: 7 - row };
  return { col: file, row };
}

export function isCastlingPossible(fen, color, kingside) {
  const board = fenToList(fen);
  const base = color === 'w' ? 56 : 0;
  const king = color === 'w' ? 'K' : 'k';
  const rook = color === 'w' ? 'R' : 'r';
  return board[base + 4] === king && board[base + (kingside ? 7 : 0)] === rook;
}

/** Keep only placement-compatible rights; player's own rights follow the UI toggles. */
export function updateFenCastlingRights(player, kingside, queenside, fen) {
  const fields = fen.trim().split(/\s+/);
  if (fields.length !== 6) throw new Error('Expected six FEN fields');
  let rights = '';
  for (const [color, isKing, symbol, enabled] of [
    ['w', true, 'K', kingside],
    ['w', false, 'Q', queenside],
    ['b', true, 'k', kingside],
    ['b', false, 'q', queenside],
  ]) {
    if (isCastlingPossible(fen, color, isKing) && (color !== player || enabled)) rights += symbol;
  }
  fields[2] = rights || '-';
  return fields.join(' ');
}

export function hasLegalPotential(fen) {
  try {
    validateFen(fen);
    return true;
  } catch {
    return false;
  }
}

/**
 * Apply one UCI move to a FEN. This covers legal normal moves, captures, castling,
 * en passant and promotion for local tracking; Stockfish remains the legality oracle.
 */
export function applyUci(fen, uci) {
  validateFen(fen);
  const fields = fen.trim().split(/\s+/);
  const board = fenToList(fen);
  const move = parseUci(uci);
  const piece = board[move.from];
  if (!piece || piece === ' ') throw new Error('Move starts from an empty square');
  const white = piece === piece.toUpperCase();
  if ((fields[1] === 'w') !== white) throw new Error('Move does not match side to move');
  const lower = piece.toLowerCase();
  const target = board[move.to];
  if (target !== ' ' && (target === target.toUpperCase()) === white) throw new Error('Cannot capture own piece');
  let captured = target !== ' ' ? target.toLowerCase() : '';

  board[move.from] = ' ';
  // En passant capture.
  if (lower === 'p' && fields[3] !== '-' && uci.slice(2, 4) === fields[3] && target === ' ') {
    const file = move.to % 8;
    const capturedIndex = move.to + (white ? 8 : -8);
    if (board[capturedIndex] && board[capturedIndex].toLowerCase() === 'p') {
      captured = 'p';
      board[capturedIndex] = ' ';
    }
  }
  // Castling: move the rook as well. The UI serializes the castling move as king uci.
  let castling = false;
  if (lower === 'k' && Math.abs((move.to % 8) - (move.from % 8)) === 2) {
    castling = true;
    const row = Math.floor(move.from / 8);
    if (move.to % 8 === 6) {
      board[row * 8 + 5] = board[row * 8 + 7];
      board[row * 8 + 7] = ' ';
    } else {
      board[row * 8 + 3] = board[row * 8 + 0];
      board[row * 8 + 0] = ' ';
    }
  }
  let placed = piece;
  if (lower === 'p') {
    const lastRow = white ? 0 : 7;
    if (Math.floor(move.to / 8) === lastRow) {
      if (!move.promotion) throw new Error('Promotion move is missing its piece');
      placed = white ? move.promotion.toUpperCase() : move.promotion;
    }
  }
  board[move.to] = placed;

  // Update castling rights.
  let rights = fields[2] === '-' ? '' : fields[2];
  const remove = (...letters) => {
    for (const ch of letters) rights = rights.replaceAll(ch, '');
  };
  if (piece === 'K') remove('K', 'Q');
  if (piece === 'k') remove('k', 'q');
  if (piece === 'R' && move.from === 63) remove('K');
  if (piece === 'R' && move.from === 56) remove('Q');
  if (piece === 'r' && move.from === 7) remove('k');
  if (piece === 'r' && move.from === 0) remove('q');
  if (captured === 'r' && move.to === 63) remove('K');
  if (captured === 'r' && move.to === 56) remove('Q');
  if (captured === 'r' && move.to === 7) remove('k');
  if (captured === 'r' && move.to === 0) remove('q');
  fields[2] = rights || '-';

  // En passant target only after a two-square pawn advance.
  if (lower === 'p' && Math.abs(move.to - move.from) === 16) {
    const epIndex = (move.from + move.to) / 2;
    fields[3] = indexToAlgebraic(epIndex);
  } else fields[3] = '-';

  const pawnMoveOrCapture = lower === 'p' || captured !== '';
  fields[4] = pawnMoveOrCapture ? '0' : String(Number(fields[4]) + 1);
  if (fields[1] === 'b') fields[5] = String(Number(fields[5]) + 1);
  fields[1] = fields[1] === 'w' ? 'b' : 'w';
  fields[0] = listToFen(board);
  return fields.join(' ');
}

export function didMyPieceMove(color, beforeFen, afterFen, uci) {
  try {
    const before = fenToList(beforeFen);
    const after = fenToList(afterFen);
    const move = parseUci(uci);
    const piece = before[move.from];
    let target = piece;
    if (piece === 'P' || piece === 'p') {
      target = move.promotion
        ? color === 'w'
          ? move.promotion.toUpperCase()
          : move.promotion
        : piece;
    }
    const allowed = new Array(64).fill(false);
    allowed[move.from] = true;
    allowed[move.to] = true;
    if (
      (piece === 'P' || piece === 'p') &&
      Math.abs((move.from % 8) - (move.to % 8)) === 1 &&
      before[move.to] === ' '
    ) {
      const captured = Math.floor(move.from / 8) * 8 + (move.to % 8);
      const opponent = color === 'w' ? 'p' : 'P';
      if (before[captured] === opponent && after[captured] === ' ') allowed[captured] = true;
    }
    const owns = color === 'w' ? piece >= 'A' && piece <= 'Z' : piece >= 'a' && piece <= 'z';
    return (
      owns &&
      after[move.from] === ' ' &&
      after[move.to] === target &&
      before.every((cell, i) => cell === after[i] || allowed[i])
    );
  } catch {
    return false;
  }
}

export function didCastlingMove(color, beforeFen, afterFen, uci, rookMove) {
  try {
    const before = fenToList(beforeFen);
    const after = fenToList(afterFen);
    const moves = [parseUci(uci), parseUci(rookMove)];
    const owns = (piece) =>
      color === 'w' ? piece >= 'A' && piece <= 'Z' : piece >= 'a' && piece <= 'z';
    return moves.every((mv) => owns(before[mv.from]) && after[mv.from] === ' ' && after[mv.to] === before[mv.from]);
  } catch {
    return false;
  }
}

export function getFenFromPosition(color, boxes) {
  const board = boxes.find((b) => b.class_id === CHESSBOARD_CLASS_ID);
  if (!board) return null;
  const squareSize = board.width / 8;
  if (!Number.isFinite(board.x) || !Number.isFinite(board.y) || !(squareSize > 0)) {
    throw new Error('Board geometry must be finite with a positive square size');
  }
  const geometry = { x: board.x, y: board.y, squareSize };
  const grid = Array.from({ length: 8 }, () => Array(8).fill(' '));
  const conf = Array.from({ length: 8 }, () => Array(8).fill(0));
  for (const b of boxes) {
    if (b.class_id === CHESSBOARD_CLASS_ID) continue;
    if (![b.x, b.y, b.width, b.height, b.confidence].every(Number.isFinite) || b.width < 0 || b.height < 0) {
      throw new Error('Invalid detection coordinates');
    }
    const col = Math.floor((b.x + b.width / 2 - board.x) / squareSize);
    const row = Math.floor((b.y + b.height / 2 - board.y) / squareSize);
    if (!(col >= 0 && col < 8) || !(row >= 0 && row < 8)) continue;
    if (b.confidence > conf[row][col]) {
      const ch = CLASS_TO_FEN[b.class_id];
      if (!ch) throw new Error('Unknown piece class');
      grid[row][col] = ch;
      conf[row][col] = b.confidence;
    }
  }
  let whiteKings = 0;
  let blackKings = 0;
  for (const row of grid) {
    for (const ch of row) {
      if (ch === 'K') whiteKings += 1;
      if (ch === 'k') blackKings += 1;
    }
  }
  if (whiteKings !== 1 || blackKings !== 1) return null;
  const placementText = grid.map((row) => {
    let out = '';
    let empty = 0;
    for (const ch of row) {
      if (ch === ' ') empty += 1;
      else {
        if (empty) out += String(empty);
        empty = 0;
        out += ch;
      }
    }
    if (empty) out += String(empty);
    return out;
  }).join('/');
  let fen = `${placementText} ${color} - - 0 1`;
  if (color === 'b') fen = flipBoard(fen);
  return { geometry, fen };
}

export function bottomColor(boxes) {
  const detected = getFenFromPosition('w', boxes);
  if (!detected) return null;
  let whiteSum = 0, whiteCount = 0, blackSum = 0, blackCount = 0;
  const rows = placement(detected.fen).split('/');
  rows.forEach((row, rowIndex) => {
    for (const ch of row) {
      if (!/[pnbrqkPNBRQK]/.test(ch)) continue;
      if (ch === ch.toUpperCase()) {
        whiteSum += rowIndex;
        whiteCount += 1;
      } else {
        blackSum += rowIndex;
        blackCount += 1;
      }
    }
  });
  if (whiteCount < 3 || blackCount < 3) return null;
  const gap = whiteSum / whiteCount - blackSum / blackCount;
  if (gap >= 2) return 'w';
  if (gap <= -2) return 'b';
  return null;
}

/** Apply manual board rectangle and corrected-FEN fallback, matching calibration.rs. */
export function calibrateBoxes(rawBoxes, settings, frameWidth, frameHeight) {
  const boxes = rawBoxes.map((b) => ({ ...b }));
  if (settings.manualBoard) {
    const [x, y, w, h] = settings.manualBoard;
    const kept = boxes.filter((b) => b.class_id !== CHESSBOARD_CLASS_ID);
    kept.push({
      x: x * frameWidth,
      y: y * frameHeight,
      width: w * frameWidth,
      height: h * frameHeight,
      confidence: 1,
      class_id: CHESSBOARD_CLASS_ID,
    });
    return kept;
  }
  return boxes;
}

export function readBoard(color, boxes, settings) {
  let error = null;
  try {
    const board = getFenFromPosition(color, boxes);
    if (board) return board;
  } catch (reason) {
    error = reason;
  }
  if (settings.manualFen) {
    const board = boxes.find((b) => b.class_id === CHESSBOARD_CLASS_ID);
    if (board && [board.x, board.y, board.width].every(Number.isFinite) && board.width > 0) {
      const squareSize = board.width / 8;
      const fields = settings.manualFen.trim().split(/\s+/);
      if (fields.length === 6) {
        fields[1] = color;
        return { geometry: { x: board.x, y: board.y, squareSize }, fen: fields.join(' ') };
      }
    }
  }
  if (error) throw error;
  return null;
}

export function squareCenter(geometry, col, row) {
  if (col < 0 || col > 7 || row < 0 || row > 7) throw new Error('Square is outside the board');
  const half = Math.floor(geometry.squareSize / 2);
  return {
    x: geometry.x + col * geometry.squareSize + half,
    y: geometry.y + row * geometry.squareSize + half,
  };
}

export function uciToBoardCenters(uci, orientation, geometry) {
  const mv = parseUci(uci);
  const from = squareToScreen(mv.from, orientation);
  const to = squareToScreen(mv.to, orientation);
  return { from, to };
}

export function ply(fen) {
  const fields = String(fen).trim().split(/\s+/);
  const black = fields[1] === 'b';
  const raw = fields[5] ?? '';
  const full = Math.max(1, /^\d+$/.test(raw) ? Number(raw) : 1);
  return 2 * (full - 1) + (black ? 1 : 0);
}

export function countPieces(fen) {
  const placementText = String(fen).trim().split(/\s+/)[0] ?? '';
  return (placementText.match(/[A-Za-z]/g) ?? []).length;
}

export function inOpening(fen) {
  return ply(fen) < 10 && countPieces(fen) >= 30;
}

export function rookMoveFor(color, kingside) {
  if (color === 'w') return kingside ? 'h1f1' : 'a1d1';
  return kingside ? 'h8f8' : 'a8d8';
}

export function isTwoSquareKingMove(uci, fen, color) {
  try {
    if (!uci || uci === '(none)') return null;
    const mv = parseUci(uci);
    const board = fenToList(fen);
    const king = color === 'w' ? 'K' : 'k';
    if (Math.floor(mv.from / 8) !== Math.floor(mv.to / 8)) return null;
    if (Math.abs((mv.from % 8) - (mv.to % 8)) !== 2 || board[mv.from] !== king) return null;
    return mv.to > mv.from ? 'kingside' : 'queenside';
  } catch {
    return null;
  }
}

export function fenSide(fen) {
  return String(fen).trim().split(/\s+/)[1] ?? '';
}

/** True when a move by `color` can castle given the FEN placement and rights. */
export function castlingEnabledFor(fen, color, kingside) {
  const fields = String(fen).trim().split(/\s+/);
  const rights = fields[2] ?? '-';
  const symbol = color === 'w' ? (kingside ? 'K' : 'Q') : kingside ? 'k' : 'q';
  return rights.includes(symbol) && isCastlingPossible(fen, color, kingside);
}

/** Filter only the player's analysis castling rights; opponent rights stay untouched. */
export function restrictAnalysisRights(fen, player, kingside, queenside) {
  const fields = String(fen).trim().split(/\s+/);
  if (fields.length !== 6) throw new Error('Expected six FEN fields');
  const rights = [...(fields[2] === '-' ? '' : fields[2])]
    .filter((ch) => {
      if (player === 'w' && ch === 'K') return kingside;
      if (player === 'w' && ch === 'Q') return queenside;
      if (player === 'b' && ch === 'k') return kingside;
      if (player === 'b' && ch === 'q') return queenside;
      return true;
    })
    .join('');
  fields[2] = rights || '-';
  return fields.join(' ');
}

export function sameGeometry(a, b) {
  if (!a || !b) return false;
  const tolerance = Math.min(6, Math.max(2, Math.min(a.squareSize, b.squareSize) * 0.04));
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.x + a.squareSize * 8 - (b.x + b.squareSize * 8)) <= tolerance &&
    Math.abs(a.y + a.squareSize * 8 - (b.y + b.squareSize * 8)) <= tolerance
  );
}

export function sameCaptureSource(a, b) {
  return Boolean(
    a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height,
  );
}

export function sameSide(piece, color) {
  return color === 'w'
    ? piece >= 'A' && piece <= 'Z'
    : piece >= 'a' && piece <= 'z';
}

/** True when the placement diff is exactly one move by `mover` (castling/promotion/en passant included). */
export function singleMoveBy(previous, current, mover) {
  let before;
  let after;
  try {
    before = fenToList(previous);
    after = fenToList(current);
  } catch {
    return false;
  }
  const diffs = [];
  for (let i = 0; i < 64; i += 1) if (before[i] !== after[i]) diffs.push(i);
  const moved = (piece) => sameSide(piece, mover);
  const king = mover === 'w' ? 'K' : 'k';
  const rook = mover === 'w' ? 'R' : 'r';
  const pawn = mover === 'w' ? 'P' : 'p';
  if (diffs.length === 2) {
    const [first, second] = diffs;
    const originOf = (i) => before[i] !== ' ' && after[i] === ' ' && moved(before[i]);
    const destinationOf = (i) => after[i] !== ' ' && moved(after[i]) && !moved(before[i]);
    let origin;
    let destination;
    if (originOf(first) && destinationOf(second)) {
      origin = first;
      destination = second;
    } else if (originOf(second) && destinationOf(first)) {
      origin = second;
      destination = first;
    } else return false;
    if (before[origin] === pawn) {
      if (after[destination] === pawn) return true;
      return (mover === 'w' ? 'QRBN' : 'qrbn').includes(after[destination]);
    }
    return after[destination] === before[origin];
  }
  if (diffs.length === 3) {
    const enemyPawn = mover === 'w' ? 'p' : 'P';
    const squares = diffs;
    const find = (beforePiece, afterPiece) =>
      squares.find((i) => before[i] === beforePiece && after[i] === afterPiece);
    const origin = find(pawn, ' ');
    const destination = find(' ', pawn);
    const captured = find(enemyPawn, ' ');
    if (origin === undefined || destination === undefined || captured === undefined) return false;
    const fromRow = Math.floor(origin / 8);
    const fromCol = origin % 8;
    const toRow = Math.floor(destination / 8);
    const toCol = destination % 8;
    return (
      Math.floor(captured / 8) === fromRow &&
      (captured % 8) === toCol &&
      Math.abs(fromRow - toRow) === 1 &&
      Math.abs(fromCol - toCol) === 1 &&
      (mover === 'w' ? toRow + 1 === fromRow : toRow === fromRow + 1)
    );
  }
  if (diffs.length === 4) {
    const row = mover === 'w' ? 7 : 0;
    const kingOrigin = row * 8 + 4;
    for (const [kingCol, rookFrom, rookTo] of [[6, 7, 5], [2, 0, 3]]) {
      const kingDestination = row * 8 + kingCol;
      const rookOrigin = row * 8 + rookFrom;
      const rookDestination = row * 8 + rookTo;
      const squares = [kingOrigin, kingDestination, rookOrigin, rookDestination].sort((a, b) => a - b);
      if (
        diffs.every((value, index) => value === squares[index]) &&
        before[kingOrigin] === king &&
        after[kingOrigin] === ' ' &&
        before[kingDestination] === ' ' &&
        after[kingDestination] === king &&
        before[rookOrigin] === rook &&
        after[rookOrigin] === ' ' &&
        before[rookDestination] === ' ' &&
        after[rookDestination] === rook
      ) return true;
    }
  }
  return false;
}

/** Tracks whose turn it is between sampled boards while live arrows run without move history. */
export class LiveTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.placement = null;
    this.turn = null;
    this.player = null;
    this.analyzed = null;
  }

  turnFor(fen, player, known) {
    const placementText = placement(fen);
    const knownTurn =
      known && placement(known.fen) === placementText ? fenSide(known.fen) || null : null;
    let turn;
    if (knownTurn === 'w' || knownTurn === 'b') turn = knownTurn;
    else if (this.placement !== null && this.turn && this.player === player) {
      if (this.placement === placementText) turn = this.turn;
      else if (singleMoveBy(this.placement, placementText, this.turn)) {
        turn = this.turn === 'w' ? 'b' : 'w';
      } else turn = this.turn;
    } else turn = player;
    this.placement = placementText;
    this.turn = turn;
    this.player = player;
    return turn;
  }

  alreadyAnalyzed(fen) {
    return this.analyzed === placement(fen);
  }

  markAnalyzed(fen) {
    this.analyzed = placement(fen);
  }
}
