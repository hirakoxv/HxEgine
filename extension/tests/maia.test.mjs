import assert from 'node:assert/strict';
import test from 'node:test';
import {
  encodeMaia,
  legalOdds,
  mirrorMove,
  parseVocabulary,
  ratingCategory,
  ratingLabel,
  sampleOdds,
  sampleRated,
  slippageChance,
} from '../src/shared/maia.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

test('rating bands clamp below 1100 and above 2000', () => {
  assert.equal(ratingCategory(100), 0);
  assert.equal(ratingCategory(1099), 0);
  assert.equal(ratingCategory(1100), 1);
  assert.equal(ratingCategory(1199), 1);
  assert.equal(ratingCategory(1200), 2);
  assert.equal(ratingCategory(1999), 9);
  assert.equal(ratingCategory(2000), 10);
  assert.equal(ratingCategory(3500), 10);
  assert.equal(ratingLabel(100), 'under 1100');
  assert.equal(ratingLabel(1099), 'under 1100');
  assert.equal(ratingLabel(1100), '1100');
  assert.equal(ratingLabel(1999), '1999');
  assert.equal(ratingLabel(2000), '2000+');
  assert.equal(ratingLabel(3500), '2000+');
});

test('mirrorMove flips ranks only', () => {
  assert.equal(mirrorMove('e2e4'), 'e7e5');
  assert.equal(mirrorMove('g1f3'), 'g8f6');
  assert.equal(mirrorMove('e7e8q'), 'e2e1q');
  assert.equal(mirrorMove('a1h8'), 'a8h1');
});

test('encodeMaia builds the 18x8x8 planes for white and mirrored black positions', () => {
  const white = encodeMaia(START, []);
  assert.equal(white.mirrored, false);
  assert.equal(white.planes.length, 18 * 64);
  assert.equal(white.planes[0 * 64 + 1 * 8 + 4], 1, 'white e2 pawn');
  assert.equal(white.planes[6 * 64 + 6 * 8 + 4], 1, 'black e7 pawn');
  assert.equal(white.planes[5 * 64 + 0 * 8 + 4], 1, 'black e8 king');
  assert.equal(white.planes[11 * 64 + 7 * 8 + 4], 1, 'white e1 king');
  for (let i = 12 * 64; i < 13 * 64; i += 1) assert.equal(white.planes[i], 1, 'side-to-move plane');
  for (let i = 13 * 64; i < 17 * 64; i += 1) assert.equal(white.planes[i], 1, 'castling planes');
  for (let i = 17 * 64; i < 18 * 64; i += 1) assert.equal(white.planes[i], 0, 'en passant plane');
  assert.equal(white.planes.reduce((sum, value) => sum + value, 0), 32 + 64 + 4 * 64);

  const black = encodeMaia(AFTER_E4, []);
  assert.equal(black.mirrored, true);
  // Mirrored board: black e7 pawn becomes a white pawn on e2; white e4 pawn on e5 of the seen board.
  assert.equal(black.planes[0 * 64 + 1 * 8 + 4], 1);
  assert.equal(black.planes[6 * 64 + 4 * 8 + 4], 1);
  assert.equal(black.planes[5 * 64 + 0 * 8 + 4], 1);
  assert.equal(black.planes[11 * 64 + 7 * 8 + 4], 1);
  for (let i = 12 * 64; i < 13 * 64; i += 1) assert.equal(black.planes[i], 1);
  for (let i = 13 * 64; i < 17 * 64; i += 1) assert.equal(black.planes[i], 1);
});

test('encodeMaia only sets castling planes when rights and pieces agree', () => {
  const noRights = encodeMaia('r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1', []);
  for (let i = 13 * 64; i < 17 * 64; i += 1) assert.equal(noRights.planes[i], 0);
  const partial = encodeMaia('r3k2r/8/8/8/8/8/8/R3K2R w Kq - 0 1', []);
  assert.equal(partial.planes[13 * 64], 1);
  assert.equal(partial.planes[14 * 64], 0);
  assert.equal(partial.planes[15 * 64], 0);
  assert.equal(partial.planes[16 * 64], 1);
  const missingRook = encodeMaia('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1', []);
  for (let i = 13 * 64; i < 17 * 64; i += 1) assert.equal(missingRook.planes[i], 0);
});

test('encodeMaia sets the en passant plane only for a legal capturing pawn', () => {
  const epFen = 'rnbqkbnr/pppppppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
  const withLegal = encodeMaia(epFen, ['d4e3']);
  assert.equal(withLegal.mirrored, true);
  assert.equal(withLegal.planes[17 * 64 + 5 * 8 + 4], 1);
  const noLegal = encodeMaia(epFen, ['e7e5']);
  for (let i = 17 * 64; i < 18 * 64; i += 1) assert.equal(noLegal.planes[i], 0);
  const wrongCapture = encodeMaia(epFen, ['d4d3']);
  for (let i = 17 * 64; i < 18 * 64; i += 1) assert.equal(wrongCapture.planes[i], 0);
});

test('encodeMaia rejects malformed FEN input', () => {
  assert.throws(() => encodeMaia('8/8/8/8/8/8/8/8 w -', []), {
    message: 'FEN needs placement, side, castling and en-passant fields',
  });
  assert.throws(() => encodeMaia('8/8/8/8/8/8/8/8 x - - 0 1', []), {
    message: 'FEN side to move must be w or b',
  });
  assert.throws(() => encodeMaia('8/8/8/8/8/8/8 w - - 0 1', []), {
    message: 'FEN placement needs eight ranks',
  });
  assert.throws(() => encodeMaia('8/8/8/8/8/8/8/7 w - - 0 1', []), {
    message: 'FEN rank does not have eight files',
  });
  assert.throws(() => encodeMaia('8/8/8/8/8/8/8/7x w - - 0 1', []), {
    message: 'Invalid FEN placement character x',
  });
});

test('legalOdds normalises logits over legal moves and sorts by probability', () => {
  const vocab = parseVocabulary('e2e4\nd2d4\ng1f3\n');
  const odds = legalOdds(new Float32Array([2, 1, 0]), ['e2e4', 'd2d4', 'g1f3'], vocab, false);
  assert.equal(odds.length, 3);
  assert.equal(odds[0][0], 'e2e4');
  assert.equal(odds[1][0], 'd2d4');
  assert.equal(odds[2][0], 'g1f3');
  const total = odds.reduce((sum, [, p]) => sum + p, 0);
  assert.ok(Math.abs(total - 1) < 1e-5, String(total));
  assert.ok(odds[0][1] > odds[1][1] && odds[1][1] > odds[2][1]);
  assert.ok(Math.abs(odds[2][1] - Math.fround(Math.exp(-2) / (1 + Math.exp(-1) + Math.exp(-2)))) < 1e-5);
});

test('legalOdds mirrors moves for black positions', () => {
  const vocab = parseVocabulary('e7e5\ne2e4\ng8f6\ng1f3\n');
  const odds = legalOdds(new Float32Array([0, 3, 0, 0]), ['e7e5', 'g8f6'], vocab, true);
  assert.equal(odds[0][0], 'e7e5');
  assert.ok(odds[0][1] > 0.95);
  assert.throws(() => legalOdds(new Float32Array([1]), ['a2a3'], vocab, true), {
    message: 'Move a2a3 is not in the Maia-2 vocabulary',
  });
  assert.throws(() => legalOdds(new Float32Array([1, 2]), ['a2a3'], vocab, false), {
    message: 'Move a2a3 is not in the Maia-2 vocabulary',
  });
  const tiny = parseVocabulary('a2a3\na7a6\n');
  assert.throws(() => legalOdds(new Float32Array([1]), ['a2a3', 'a7a6'], tiny, false), {
    message: 'Short Maia-2 output',
  });
  assert.throws(() => legalOdds(new Float32Array([1]), [], vocab, false), {
    message: 'No legal moves',
  });
});

test('sampleOdds excludes moves below ten percent of the top probability', () => {
  const odds = [['a', 0.74], ['b', 0.2], ['c', 0.05], ['d', 0.01]];
  assert.equal(sampleOdds(odds, 0), 0);
  assert.equal(sampleOdds(odds, 0.5), 0);
  assert.equal(sampleOdds(odds, 0.75), 0);
  assert.equal(sampleOdds(odds, 0.8), 1);
  assert.equal(sampleOdds(odds, 0.99), 1);
  assert.equal(sampleOdds(odds, -1), 0);
  assert.equal(sampleOdds(odds, 2), 1);
  assert.equal(sampleOdds([], 0.5), 0);
});

test('slippageChance and sampleRated stay inside expected bounds', () => {
  assert.ok(slippageChance(300, 0) >= 0.02);
  assert.ok(slippageChance(2900, 100) <= 0.65);
  assert.ok(Math.abs(slippageChance(2000, 0) - 0.06) < 1e-9);
  assert.ok(slippageChance(1500, 0) > slippageChance(2000, 0));
  assert.ok(slippageChance(1500, 100) > slippageChance(1500, 0));
  assert.ok(Math.abs(slippageChance(1000, 0) - 0.59) < 1e-9);

  const odds = [['best', 0.7], ['second', 0.2], ['third', 0.07], ['fourth', 0.02], ['fifth', 0.01]];
  assert.equal(sampleRated([['only', 1]], 1200, 50, 0.9, 0), 0);
  const neverSlip = sampleRated(odds, 2000, 0, 0.99, 1);
  assert.equal(neverSlip, 2);
  const slip = sampleRated(odds, 900, 50, 0.1, 0);
  assert.ok(slip >= 0 && slip < odds.length);
  assert.equal(slip, 1);
  const lowPool = sampleRated([['best', 0.999], ['second', 0.001]], 900, 50, 0.999, 0);
  assert.equal(lowPool, 0);
});
