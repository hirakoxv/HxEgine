import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHESSBOARD_CLASS_ID,
  CLASS_TO_FEN,
  LiveTracker,
  algebraicToIndex,
  applyUci,
  bottomColor,
  calibrateBoxes,
  castlingEnabledFor,
  countPieces,
  didCastlingMove,
  didMyPieceMove,
  fenSide,
  fenToList,
  flipBoard,
  getFenFromPosition,
  hasLegalPotential,
  inOpening,
  indexToAlgebraic,
  isCastlingPossible,
  isTwoSquareKingMove,
  listToFen,
  parseUci,
  placement,
  ply,
  readBoard,
  restrictAnalysisRights,
  rookMoveFor,
  sameCaptureSource,
  sameGeometry,
  sameSide,
  singleMoveBy,
  squareCenter,
  squareToScreen,
  uciToBoardCenters,
  updateFenCastlingRights,
  validateFen,
} from '../src/shared/chess.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BLACK_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';

function pieceBox(classId, col, row, { originX = 0, originY = 0, square = 100, size = 20, confidence = 0.9 } = {}) {
  return {
    x: originX + (col + 0.5) * square - size / 2,
    y: originY + (row + 0.5) * square - size / 2,
    width: size,
    height: size,
    confidence,
    class_id: classId,
  };
}

function boardBox({ originX = 0, originY = 0, square = 100, confidence = 0.99 } = {}) {
  return {
    x: originX,
    y: originY,
    width: square * 8,
    height: square * 8,
    confidence,
    class_id: CHESSBOARD_CLASS_ID,
  };
}

test('FEN placement conversion round-trips', () => {
  const cells = fenToList(START);
  assert.equal(cells.length, 64);
  assert.equal(cells[0], 'r');
  assert.equal(cells[4], 'k');
  assert.equal(cells[60], 'K');
  assert.equal(cells[20], ' ');
  assert.equal(listToFen(cells), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
  assert.equal(placement(START), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
  assert.throws(() => fenToList(''), { message: 'Empty FEN' });
  assert.throws(() => fenToList('8/8/8 w - - 0 1'), { message: 'FEN must contain eight rows' });
  assert.throws(() => fenToList('9/8/8/8/8/8/8/8 w - - 0 1'), { message: 'Invalid FEN piece or empty-square count' });
  assert.throws(() => fenToList('7/8/8/8/8/8/8/8 w - - 0 1'), { message: 'FEN row must contain eight squares' });
});

test('validateFen enforces structure, kings, fields and counters', () => {
  assert.equal(validateFen(START), true);
  assert.equal(validateFen('4k3/8/8/8/8/8/8/4K3 b - - 4294967295 4294967295'), true);
  assert.doesNotThrow(() => validateFen(BLACK_TO_MOVE));
  const invalid = [
    ['4k3/8/8/8/8/8/8/4K3 w - - 0 1\n', 'FEN must be a single line'],
    [null, 'FEN must be a single line'],
    ['4k3/8/8/8/8/8/8/4K3 w - - 0', 'Expected six FEN fields'],
    ['8/8/8/8/8/8/8/8 w - - 0 1', 'Expected one king per color'],
    ['4k3/8/8/8/8/8/8/3KK3 w - - 0 1', 'Expected one king per color'],
    ['4k3/8/8/8/8/8/8/4K3 x - - 0 1', 'Invalid FEN side/castling fields'],
    ['4k3/8/8/8/8/8/8/4K3 w KQx - 0 1', 'Invalid FEN side/castling fields'],
    ['4k3/8/8/8/8/8/8/4K3 w - e4 0 1', 'Invalid en-passant square'],
    ['4k3/8/8/8/8/8/8/4K3 w - - x 1', 'Invalid FEN counters'],
    ['4k3/8/8/8/8/8/8/4K3 w - - 0 0', 'Invalid FEN counters'],
    ['4k3/8/8/8/8/8/8/4K3 w - - 4294967296 1', 'Invalid FEN counters'],
  ];
  for (const [fen, message] of invalid) assert.throws(() => validateFen(fen), { message });
  assert.equal(hasLegalPotential(START), true);
  assert.equal(hasLegalPotential('bad'), false);
});

test('flipBoard reverses ranks and files and keeps remaining fields', () => {
  assert.equal(
    flipBoard('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'),
    'RNBKQBNR/PPPPPPPP/8/8/8/8/pppppppp/rnbkqbnr w KQkq - 0 1',
  );
  assert.equal(
    flipBoard('4k3/1p6/8/8/8/8/6P1/4K3 b - - 3 9'),
    '3K4/1P6/8/8/8/8/6p1/3k4 b - - 3 9',
  );
});

test('square coordinates convert between algebraic and board indexes', () => {
  assert.equal(algebraicToIndex('a8'), 0);
  assert.equal(algebraicToIndex('h8'), 7);
  assert.equal(algebraicToIndex('a1'), 56);
  assert.equal(algebraicToIndex('e2'), 52);
  assert.equal(algebraicToIndex('h1'), 63);
  assert.equal(indexToAlgebraic(0), 'a8');
  assert.equal(indexToAlgebraic(52), 'e2');
  assert.equal(indexToAlgebraic(63), 'h1');
  assert.throws(() => algebraicToIndex('i1'), { message: 'Expected square a1 through h8' });
  assert.throws(() => indexToAlgebraic(64), { message: 'Square index out of range' });
  assert.throws(() => indexToAlgebraic(-1), { message: 'Square index out of range' });
  assert.throws(() => indexToAlgebraic(1.5), { message: 'Square index out of range' });
});

test('parseUci accepts normal moves and promotions', () => {
  assert.deepEqual(parseUci('e2e4'), { value: 'e2e4', from: 52, to: 36, promotion: null });
  assert.deepEqual(parseUci('e7e8q'), { value: 'e7e8q', from: 12, to: 4, promotion: 'q' });
  for (const bad of ['', 'e2e9', 'e2e4k', 'Eb2e4', null, 42]) {
    assert.throws(() => parseUci(bad), { message: 'Expected a UCI move such as e2e4 or e7e8q' });
  }
});

test('screen squares follow the player orientation', () => {
  assert.deepEqual(squareToScreen(algebraicToIndex('a8'), 'w'), { col: 0, row: 0 });
  assert.deepEqual(squareToScreen(algebraicToIndex('e2'), 'w'), { col: 4, row: 6 });
  assert.deepEqual(squareToScreen(algebraicToIndex('a8'), 'b'), { col: 7, row: 7 });
  assert.deepEqual(squareToScreen(algebraicToIndex('e2'), 'b'), { col: 3, row: 1 });
  assert.deepEqual(uciToBoardCenters('e7e8q', 'b', { x: 0, y: 0, squareSize: 50 }), {
    from: { col: 3, row: 6 },
    to: { col: 3, row: 7 },
  });
});

test('castling potential checks king/rook placement and rights update', () => {
  assert.equal(isCastlingPossible(START, 'w', true), true);
  assert.equal(isCastlingPossible(START, 'w', false), true);
  assert.equal(isCastlingPossible(START, 'b', true), true);
  assert.equal(isCastlingPossible(START, 'b', false), true);
  assert.equal(isCastlingPossible('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1', 'w', true), false);

  assert.equal(
    updateFenCastlingRights('w', false, true, START),
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w Qkq - 0 1',
  );
  assert.equal(
    updateFenCastlingRights('b', true, false, START),
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQk - 0 1',
  );
  assert.equal(
    updateFenCastlingRights('w', true, true, '4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1'),
    '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
  );
  assert.throws(() => updateFenCastlingRights('w', true, true, 'bad'), { message: 'Expected six FEN fields' });
});

test('applyUci plays normal moves and updates clocks, side and en passant', () => {
  const afterE4 = applyUci(START, 'e2e4');
  assert.equal(afterE4, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
  const afterE5 = applyUci(afterE4, 'e7e5');
  assert.equal(afterE5, 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2');
  const afterNf3 = applyUci(afterE5, 'g1f3');
  assert.equal(afterNf3, 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
  const afterNc6 = applyUci(afterNf3, 'b8c6');
  assert.equal(afterNc6, 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
});

test('applyUci handles captures, en passant, promotion, castling and rights', () => {
  const capture = applyUci('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2', 'e4d5');
  assert.equal(capture, 'rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2');
  assert.equal(parseUci('e4d5').promotion, null);

  const enPassant = applyUci(
    'rnbqkbnr/ppp1p1pp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2',
    'e5d6',
  );
  assert.equal(enPassant, 'rnbqkbnr/ppp1p1pp/3P4/8/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2');
  assert.equal(parseUci('e5d6').promotion, null);

  const promotion = applyUci('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8q');
  assert.equal(promotion, 'Q3k3/8/8/8/8/8/8/4K3 b - - 0 1');
  const blackPromotion = applyUci('4k3/8/8/8/8/8/7p/4K3 b - - 0 1', 'h2h1n');
  assert.equal(blackPromotion, '4k3/8/8/8/8/8/8/4K2n w - - 0 2');
  assert.throws(
    () => applyUci('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8'),
    { message: 'Promotion move is missing its piece' },
  );

  const kingside = applyUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1');
  assert.equal(kingside, 'r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1');
  const queenside = applyUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1c1');
  assert.equal(queenside, 'r3k2r/8/8/8/8/8/8/2KR3R b kq - 1 1');

  const rookCapture = applyUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'a1a8');
  assert.equal(rookCapture, 'R3k2r/8/8/8/8/8/8/4K2R b Kk - 0 1');
  const hRookCapture = applyUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'h1h8');
  assert.equal(hRookCapture, 'r3k2R/8/8/8/8/8/8/R3K3 b Qq - 0 1');
});

test('applyUci rejects illegal local transitions', () => {
  assert.throws(() => applyUci('bad', 'e2e4'));
  assert.throws(() => applyUci(START, 'e4e5'), { message: 'Move starts from an empty square' });
  assert.throws(() => applyUci(START, 'e7e5'), { message: 'Move does not match side to move' });
  assert.throws(() => applyUci(START, 'g1e2'), { message: 'Cannot capture own piece' });
  assert.throws(() => applyUci('8/8/8/8/8/8/8/4K3 w - - 0 1', 'e1e2'), { message: 'Expected one king per color' });
  assert.throws(() => applyUci('4k3/8/8/8/8/8/8/4K3 w - - 0 1', 'd1d2'), { message: 'Move starts from an empty square' });
  assert.throws(() => applyUci('4k3/8/8/8/8/8/8/4K3 w - - 0 1', 'e1e9'), { message: 'Expected a UCI move such as e2e4 or e7e8q' });
});

test('didMyPieceMove recognises normal, promotion and en passant moves only', () => {
  assert.equal(didMyPieceMove('w', START, applyUci(START, 'e2e4'), 'e2e4'), true);
  assert.equal(didMyPieceMove('w', START, applyUci(START, 'e2e4'), 'd2d4'), false);
  assert.equal(didMyPieceMove('b', START, applyUci(START, 'e2e4'), 'e2e4'), false);

  const promotionBefore = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
  const promotionAfter = applyUci(promotionBefore, 'a7a8q');
  assert.equal(didMyPieceMove('w', promotionBefore, promotionAfter, 'a7a8q'), true);
  assert.equal(didMyPieceMove('w', promotionBefore, promotionAfter, 'a7a8n'), false);

  const epBefore = 'rnbqkbnr/ppp1p1pp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2';
  const epAfter = applyUci(epBefore, 'e5d6');
  assert.equal(didMyPieceMove('w', epBefore, epAfter, 'e5d6'), true);
  assert.equal(didMyPieceMove('w', epBefore, epAfter, 'e5e6'), false);

  const castleBefore = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const castleAfter = applyUci(castleBefore, 'e1g1');
  assert.equal(didMyPieceMove('w', castleBefore, castleAfter, 'e1g1'), false);
  const kingOnly = 'r3k2r/8/8/8/8/8/8/R5KR w kq - 1 1';
  assert.equal(didMyPieceMove('w', castleBefore, kingOnly, 'e1g1'), true);
  assert.equal(didCastlingMove('w', castleBefore, kingOnly, 'e1g1', 'h1f1'), false);
  assert.equal(didCastlingMove('w', castleBefore, castleAfter, 'e1g1', 'h1f1'), true);
  assert.equal(didCastlingMove('b', castleBefore, castleAfter, 'e1g1', 'h1f1'), false);
  assert.equal(didMyPieceMove('w', 'bad', 'bad', 'e2e4'), false);
  assert.equal(didCastlingMove('w', 'bad', 'bad', 'e1g1', 'h1f1'), false);
});

test('getFenFromPosition reads piece detections onto the tallest-confidence square', () => {
  const boxes = [
    boardBox(),
    pieceBox(11, 4, 7, { confidence: 0.8 }),
    pieceBox(5, 4, 0),
    pieceBox(6, 4, 6),
    pieceBox(6, 4, 6, { size: 10, confidence: 0.5 }),
    pieceBox(10, 7, 7),
    pieceBox(10, 7, 7, { confidence: 0.97 }),
    pieceBox(0, 0, 1),
  ];
  const whiteView = getFenFromPosition('w', boxes);
  assert.deepEqual(whiteView, {
    geometry: { x: 0, y: 0, squareSize: 100 },
    fen: '4k3/p7/8/8/8/8/4P3/4K2Q w - - 0 1',
  });
  const blackView = getFenFromPosition('b', boxes);
  assert.equal(
    blackView.fen,
    'Q2K4/3P4/8/8/8/8/7p/3k4 b - - 0 1',
  );
  assert.equal(getFenFromPosition('w', [boardBox(), pieceBox(11, 4, 7)]), null);
  assert.equal(getFenFromPosition('w', []), null);
  assert.throws(
    () => getFenFromPosition('w', [{ x: 0, y: 0, width: 0, height: 10, class_id: CHESSBOARD_CLASS_ID }]),
    /Board geometry must be finite with a positive square size/,
  );
  assert.throws(
    () => getFenFromPosition('w', [boardBox(), { x: 0, y: 0, width: 10, height: 10, confidence: 0.9, class_id: 99 }]),
    { message: 'Unknown piece class' },
  );
  assert.throws(
    () => getFenFromPosition('w', [boardBox(), { x: NaN, y: 0, width: 10, height: 10, confidence: 0.9, class_id: 11 }]),
    { message: 'Invalid detection coordinates' },
  );
});

test('getFenFromPosition ignores pieces whose centers fall outside the board', () => {
  const boxes = [
    boardBox(),
    pieceBox(11, 4, 7),
    pieceBox(5, 4, 0),
    pieceBox(6, 9, 7),
  ];
  assert.equal(getFenFromPosition('w', boxes).fen, '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
});

test('bottomColor infers orientation only with enough material on both sides', () => {
  const whiteBottom = [
    boardBox(),
    pieceBox(11, 4, 7),
    pieceBox(7, 0, 7),
    pieceBox(6, 4, 6),
    pieceBox(5, 4, 0),
    pieceBox(1, 0, 0),
    pieceBox(0, 4, 1),
  ];
  assert.equal(bottomColor(whiteBottom), 'w');
  const blackBottom = [
    boardBox(),
    pieceBox(5, 4, 7),
    pieceBox(1, 0, 7),
    pieceBox(0, 4, 6),
    pieceBox(11, 4, 0),
    pieceBox(7, 0, 0),
    pieceBox(6, 4, 1),
  ];
  assert.equal(bottomColor(blackBottom), 'b');
  assert.equal(bottomColor([boardBox(), pieceBox(11, 4, 7), pieceBox(5, 4, 0)]), null);
  assert.equal(bottomColor([]), null);
  assert.equal(bottomColor([
    boardBox(),
    pieceBox(11, 4, 7),
    pieceBox(7, 0, 7),
    pieceBox(6, 4, 7),
    pieceBox(5, 4, 6),
    pieceBox(1, 0, 6),
    pieceBox(0, 2, 6),
  ]), null);
});

test('calibrateBoxes applies the manual board rectangle and keeps piece boxes', () => {
  const raw = [boardBox({ originX: 10, originY: 20 }), pieceBox(11, 4, 7, { originX: 10, originY: 20 })];
  const manual = calibrateBoxes(raw, { manualBoard: [0.25, 0.5, 0.5, 0.25] }, 1000, 800);
  assert.equal(manual.length, 2);
  assert.deepEqual(manual[0], raw[1]);
  assert.notEqual(manual[0], raw[1]);
  assert.deepEqual(manual[1], {
    x: 250,
    y: 400,
    width: 500,
    height: 200,
    confidence: 1,
    class_id: CHESSBOARD_CLASS_ID,
  });
  const unchanged = calibrateBoxes(raw, { manualBoard: null }, 1000, 800);
  assert.deepEqual(unchanged, raw);
  assert.notEqual(unchanged, raw);
});

test('readBoard falls back to manual FEN and rethrows geometry errors', () => {
  const settings = { manualFen: '4k3/8/8/8/8/8/8/4K3 b KQ - 4 9', manualBoard: null };
  const boxes = [boardBox()];
  const board = readBoard('w', boxes, settings);
  assert.deepEqual(board, {
    geometry: { x: 0, y: 0, squareSize: 100 },
    fen: '4k3/8/8/8/8/8/8/4K3 w KQ - 4 9',
  });
  assert.equal(readBoard('b', boxes, settings).fen, '4k3/8/8/8/8/8/8/4K3 b KQ - 4 9');
  assert.equal(readBoard('w', [], settings), null);
  assert.deepEqual(readBoard('w', [boardBox()], { manualFen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1' }), {
    geometry: { x: 0, y: 0, squareSize: 100 },
    fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
  });

  const detected = readBoard('w', [
    boardBox(),
    pieceBox(11, 4, 7),
    pieceBox(5, 4, 0),
  ], settings);
  assert.equal(detected.fen, '4k3/8/8/8/8/8/8/4K3 w - - 0 1');

  assert.throws(
    () => readBoard('w', [{ ...boardBox(), width: 0 }], settings),
    /Board geometry must be finite with a positive square size/,
  );
});

test('squareCenter and utility helpers match native conventions', () => {
  const geometry = { x: 10, y: 20, squareSize: 80 };
  assert.deepEqual(squareCenter(geometry, 0, 0), { x: 50, y: 60 });
  assert.deepEqual(squareCenter(geometry, 7, 7), { x: 610, y: 620 });
  assert.throws(() => squareCenter(geometry, 8, 0), { message: 'Square is outside the board' });
  assert.throws(() => squareCenter(geometry, 0, -1), { message: 'Square is outside the board' });
  assert.equal(ply(START), 0);
  assert.equal(ply(BLACK_TO_MOVE), 1);
  assert.equal(ply('4k3/8/8/8/8/8/8/4K3 w - - 0 9'), 16);
  assert.equal(ply('4k3/8/8/8/8/8/8/4K3 w - - 0 9 extra'), 16);
  assert.equal(countPieces(START), 32);
  assert.equal(countPieces('4k3/8/8/8/8/8/8/4K3 w - - 0 1'), 2);
  assert.equal(inOpening(START), true);
  assert.equal(inOpening('4k3/8/8/8/8/8/8/4K3 w - - 0 9'), false);
  assert.equal(rookMoveFor('w', true), 'h1f1');
  assert.equal(rookMoveFor('w', false), 'a1d1');
  assert.equal(rookMoveFor('b', true), 'h8f8');
  assert.equal(rookMoveFor('b', false), 'a8d8');
});

test('castling move detection and analysis rights filtering', () => {
  const before = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  assert.equal(isTwoSquareKingMove('e1g1', before, 'w'), 'kingside');
  assert.equal(isTwoSquareKingMove('e1c1', before, 'w'), 'queenside');
  assert.equal(isTwoSquareKingMove('e1f1', before, 'w'), null);
  assert.equal(isTwoSquareKingMove('e1g1', before, 'b'), null);
  assert.equal(isTwoSquareKingMove('(none)', before, 'w'), null);
  assert.equal(isTwoSquareKingMove('e1g9', before, 'w'), null);
  assert.equal(fenSide(START), 'w');
  assert.equal(fenSide('bad'), '');
  assert.equal(castlingEnabledFor(before, 'w', true), true);
  assert.equal(castlingEnabledFor(before, 'w', false), true);
  assert.equal(castlingEnabledFor('4k3/8/8/8/8/8/8/4K3 w KQ - 0 1', 'w', true), false);
  assert.equal(castlingEnabledFor('4k3/8/8/8/8/8/8/4K3 w KQ - 0 1', 'w', false), false);
  assert.equal(
    restrictAnalysisRights(START, 'w', false, true),
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w Qkq - 0 1',
  );
  assert.equal(
    restrictAnalysisRights(START, 'b', true, false),
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQk - 0 1',
  );
  assert.equal(
    restrictAnalysisRights('4k3/8/8/8/8/8/8/4K3 w - - 0 1', 'w', true, true),
    '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
  );
  assert.throws(() => restrictAnalysisRights('bad', 'w', true, true), { message: 'Expected six FEN fields' });
});

test('geometry and capture source comparisons use bounded tolerances', () => {
  const a = { x: 10, y: 20, squareSize: 80 };
  assert.equal(sameGeometry(a, { ...a }), true);
  assert.equal(sameGeometry(a, { x: 12, y: 22, squareSize: 80 }), true);
  assert.equal(sameGeometry(a, { x: 16, y: 20, squareSize: 80 }), false);
  assert.equal(sameGeometry(a, { x: 10, y: 20, squareSize: 81 }), false);
  assert.equal(sameGeometry(a, null), false);
  const capture = { x: 0, y: 0, width: 800, height: 600 };
  assert.equal(sameCaptureSource(capture, { ...capture }), true);
  assert.equal(sameCaptureSource(capture, { ...capture, width: 801 }), false);
  assert.equal(sameCaptureSource(capture, null), false);
  assert.equal(sameSide('K', 'w'), true);
  assert.equal(sameSide('k', 'w'), false);
  assert.equal(sameSide('p', 'b'), true);
  assert.equal(sameSide(' ', 'b'), false);
});

test('singleMoveBy accepts one normal, promotion, en passant or castling move', () => {
  assert.equal(singleMoveBy(START, applyUci(START, 'e2e4'), 'w'), true);
  assert.equal(singleMoveBy(START, applyUci(START, 'e2e4'), 'b'), false);
  const afterBlack = applyUci(BLACK_TO_MOVE, 'e7e5');
  assert.equal(singleMoveBy(START, afterBlack, 'b'), true);

  const promoBefore = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
  assert.equal(singleMoveBy(promoBefore, applyUci(promoBefore, 'a7a8q'), 'w'), true);
  assert.equal(singleMoveBy(promoBefore, applyUci(promoBefore, 'a7a8q'), 'b'), false);

  const epBefore = 'rnbqkbnr/ppp1p1pp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2';
  assert.equal(singleMoveBy(epBefore, applyUci(epBefore, 'e5d6'), 'w'), true);
  assert.equal(singleMoveBy(epBefore, applyUci(epBefore, 'e5d6'), 'b'), false);

  const castleBefore = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  assert.equal(singleMoveBy(castleBefore, applyUci(castleBefore, 'e1g1'), 'w'), true);
  assert.equal(singleMoveBy(castleBefore, applyUci(castleBefore, 'e1c1'), 'w'), true);
  assert.equal(singleMoveBy(castleBefore, applyUci(castleBefore, 'e1g1'), 'b'), false);

  const twoMoves = applyUci(applyUci(START, 'e2e4'), 'e7e5');
  assert.equal(singleMoveBy(START, twoMoves, 'w'), false);
  assert.equal(singleMoveBy('bad', START, 'w'), false);
  assert.equal(singleMoveBy(START, START, 'w'), false);
});

test('singleMoveBy rejects unrelated or multi-piece placement changes', () => {
  const a = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  const b = '3k4/8/8/8/8/8/8/4K3 w - - 0 1';
  assert.equal(singleMoveBy(a, b, 'b'), true);
  assert.equal(singleMoveBy(b, a, 'b'), true);
  const c = '3k4/8/8/8/8/8/8/3K4 w - - 0 1';
  assert.equal(singleMoveBy(a, c, 'w'), false);
});

test('LiveTracker follows turns across single moves and known FENs', () => {
  const tracker = new LiveTracker();
  assert.equal(tracker.turnFor(START, 'w', null), 'w');
  const afterE4 = applyUci(START, 'e2e4');
  assert.equal(tracker.turnFor(afterE4, 'w', null), 'b');
  // Same placement with a different side field keeps the tracked turn.
  assert.equal(tracker.turnFor(afterE4.replace(' b ', ' w '), 'w', null), 'b');
  const afterE5 = applyUci(afterE4, 'e7e5');
  assert.equal(tracker.turnFor(afterE5, 'w', null), 'w');
  const afterTwoPlies = applyUci(afterE5, 'g1f3');
  assert.equal(tracker.turnFor(afterTwoPlies, 'w', null), 'b');
  assert.equal(tracker.turnFor(afterTwoPlies, 'w', { fen: START.replace(' w ', ' b ') }), 'b');
  assert.equal(tracker.turnFor(afterTwoPlies, 'w', { fen: '4k3/8/8/8/8/8/8/4K3 b - - 0 1' }), 'b');
  const known = { fen: afterE5 };
  assert.equal(tracker.turnFor(afterE5, 'b', known), 'w');
  assert.equal(tracker.turnFor(afterE5, 'b', null), 'w');
  assert.equal(tracker.turnFor(START, 'w', null), 'w');

  assert.equal(tracker.alreadyAnalyzed(START), false);
  tracker.markAnalyzed(START);
  assert.equal(tracker.alreadyAnalyzed(START), true);
  assert.equal(tracker.alreadyAnalyzed(afterE4), false);
  tracker.reset();
  assert.equal(tracker.alreadyAnalyzed(START), false);
  assert.equal(tracker.placement, null);
  assert.equal(tracker.turn, null);
  assert.equal(tracker.player, null);
});

test('class-to-FEN table covers all 12 piece classes', () => {
  assert.deepEqual(CLASS_TO_FEN, ['p', 'r', 'n', 'b', 'q', 'k', 'P', 'R', 'N', 'B', 'Q', 'K']);
});
