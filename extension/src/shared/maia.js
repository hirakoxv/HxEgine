// Maia-2 input encoding, move vocabulary and odds, ported from native/runtime/src/maia.rs.
export { parseVocabulary } from './config.js';

export function ratingCategory(rating) {
  if (rating <= 1099) return 0;
  if (rating >= 2000) return 10;
  return 1 + Math.floor((rating - 1100) / 100);
}

export function ratingLabel(rating) {
  if (rating <= 1099) return 'under 1100';
  if (rating >= 2000) return '2000+';
  return String(rating);
}

export function mirrorMove(uci) {
  return [...uci]
    .map((ch) => (ch >= '1' && ch <= '8' ? String.fromCharCode(49 + (56 - ch.charCodeAt(0))) : ch))
    .join('');
}

/** Encode FEN as Maia-2's 18×8×8 planes. `legal` is the real-orientation UCI list. */
export function encodeMaia(fen, legal) {
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 4) throw new Error('FEN needs placement, side, castling and en-passant fields');
  const mirrored = fields[1] === 'b';
  if (!mirrored && fields[1] !== 'w') throw new Error('FEN side to move must be w or b');
  // board[rank][file], rank 0 = rank 1, from the real position.
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  const rows = fields[0].split('/');
  if (rows.length !== 8) throw new Error('FEN placement needs eight ranks');
  rows.forEach((row, i) => {
    const rank = 7 - i;
    let file = 0;
    for (const ch of row) {
      if (ch >= '0' && ch <= '9') file += Number(ch);
      else if ('pnbrqkPNBRQK'.includes(ch) && file < 8) board[rank][file++] = ch;
      else throw new Error(`Invalid FEN placement character ${ch}`);
    }
    if (file !== 8) throw new Error('FEN rank does not have eight files');
  });
  const at = (file, rank) => {
    if (mirrored) {
      const c = board[7 - rank][file];
      if (!c) return null;
      return c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase();
    }
    return board[rank][file];
  };
  const planes = new Float32Array(18 * 64);
  for (let rank = 0; rank < 8; rank += 1) {
    for (let file = 0; file < 8; file += 1) {
      const ch = at(file, rank);
      if (!ch) continue;
      const kind = 'pnbrqk'.indexOf(ch.toLowerCase());
      const channel = kind + (ch === ch.toUpperCase() ? 0 : 6);
      planes[channel * 64 + rank * 8 + file] = 1;
    }
  }
  for (let i = 12 * 64; i < 13 * 64; i += 1) planes[i] = 1;
  const rights = mirrored
    ? [...fields[2]].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('')
    : fields[2];
  const castling = [
    ['K', 'K', 0, 7],
    ['Q', 'K', 0, 0],
    ['k', 'k', 7, 7],
    ['q', 'k', 7, 0],
  ];
  castling.forEach(([right, king, rank, rookFile], i) => {
    const rook = king === 'K' ? 'R' : 'r';
    if (rights.includes(right) && at(4, rank) === king && at(rookFile, rank) === rook) {
      for (let k = 0; k < 64; k += 1) planes[(13 + i) * 64 + k] = 1;
    }
  });
  if (/^[a-h][1-8]$/.test(fields[3])) {
    const target = fields[3];
    const file = target.charCodeAt(0) - 97;
    const rank = Number(target[1]) - 1;
    const pawn = mirrored ? 'p' : 'P';
    const captureLegal = legal.some((m) => {
      if (m.length < 4 || m.slice(2, 4) !== target) return false;
      const fromFile = m.charCodeAt(0) - 97;
      const fromRank = Number(m[1]) - 1;
      return Math.abs(fromFile - file) === 1 && board[fromRank]?.[fromFile] === pawn;
    });
    if (captureLegal) {
      const seenRank = mirrored ? 7 - rank : rank;
      planes[17 * 64 + seenRank * 8 + file] = 1;
    }
  }
  return { planes, mirrored };
}

/** Convert logits into normalized odds over legal moves, best first. */
export function legalOdds(logits, legal, vocabulary, mirrored) {
  const scored = [];
  for (const real of legal) {
    const seen = mirrored ? mirrorMove(real) : real;
    const i = vocabulary.index.get(seen);
    if (i === undefined) throw new Error(`Move ${real} is not in the Maia-2 vocabulary`);
    if (!(i < logits.length)) throw new Error('Short Maia-2 output');
    scored.push([real, Math.fround(logits[i])]);
  }
  if (scored.length === 0) throw new Error('No legal moves');
  let max = -Infinity;
  for (const m of scored) if (m[1] > max) max = m[1];
  let total = 0;
  for (const m of scored) {
    m[1] = Math.fround(Math.exp(Math.fround(m[1] - max)));
    total = Math.fround(total + m[1]);
  }
  for (const m of scored) m[1] = Math.fround(m[1] / total);
  scored.sort((a, b) => b[1] - a[1]);
  return scored;
}

export function sampleOdds(odds, random) {
  const floor = odds.length ? odds[0][1] * 0.1 : 0;
  let total = 0;
  for (const m of odds) if (m[1] >= floor) total += m[1];
  let target = Math.min(1, Math.max(0, random)) * total;
  for (let i = 0; i < odds.length; i += 1) {
    const m = odds[i];
    if (m[1] < floor) continue;
    target -= m[1];
    if (target < 0) return i;
  }
  return 0;
}

export function sampleRated(odds, effectiveElo, complexity, randomPick, randomSlip) {
  const favourite = sampleOdds(odds, randomPick);
  if (odds.length <= 1 || Math.min(1, Math.max(0, randomSlip)) >= slippageChance(effectiveElo, complexity)) {
    return favourite;
  }
  const limit = Math.min(odds.length, effectiveElo < 1200 ? 5 : 4);
  const floor = (odds[0]?.[1] ?? 0) * (effectiveElo < 1200 ? 0.01 : 0.05);
  const pool = [];
  for (let i = 0; i < limit; i += 1) {
    if (i !== favourite && odds[i][1] >= floor) pool.push(i);
  }
  if (!pool.length) return favourite;
  const total = pool.reduce((sum, i) => sum + Math.sqrt(odds[i][1]), 0);
  let target = Math.min(1, Math.max(0, randomPick)) * total;
  for (const i of pool) {
    target -= Math.sqrt(odds[i][1]);
    if (target < 0) return i;
  }
  return favourite;
}

export function slippageChance(effectiveElo, complexity) {
  const eloFactor = Math.min(0.55, Math.max(0.02, (2000 - effectiveElo) / 1500));
  const complexityFactor = 0.04 + (0.12 * Math.min(100, complexity)) / 100;
  return Math.min(0.65, Math.max(0.02, eloFactor + complexityFactor));
}
