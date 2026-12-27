import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, applyConfigure } from '../src/shared/config.js';
import {
  BLUNDER_LOSS,
  CANDIDATES,
  HumanTracker,
  OPENING_LOSS,
  afterOurMove,
  chooseHumanMove,
  isBlunder,
  pickFromOdds,
  positionComplexity,
  scoreValue,
  thinkSeconds,
  winProbability,
} from '../src/shared/human.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
const BARE = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';

function sequenceRandom(values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

const humanSnapshot = applyConfigure(DEFAULT_SETTINGS, {
  humanize: true,
  human_delay_min: 0.8,
  human_delay_max: 3,
  human_pause_chance: 0.2,
  time_control: 'blitz',
});

test('score helpers convert centipawns and mate values', () => {
  assert.equal(BLUNDER_LOSS, 300);
  assert.equal(OPENING_LOSS, 50);
  assert.equal(CANDIDATES, 4);
  assert.equal(scoreValue(null), 0);
  assert.equal(scoreValue({ kind: 'cp', value: 42 }), 42);
  assert.equal(scoreValue({ kind: 'mate', value: 3 }), 99997);
  assert.equal(scoreValue({ kind: 'mate', value: -3 }), -99997);

  assert.equal(afterOurMove(null), null);
  assert.deepEqual(afterOurMove({ kind: 'cp', value: 42 }), { kind: 'cp', value: -42 });
  assert.deepEqual(afterOurMove({ kind: 'mate', value: 2 }), { kind: 'mate', value: -2 });
  assert.deepEqual(afterOurMove({ kind: 'mate', value: -2 }), { kind: 'mate', value: 3 });
  assert.deepEqual(afterOurMove({ kind: 'mate', value: 0 }), { kind: 'mate', value: 1 });

  assert.equal(isBlunder(0, -300), true);
  assert.equal(isBlunder(400, 100), true);
  assert.equal(isBlunder(400, 100) && 100 < 300, true);
  assert.equal(isBlunder(400, 300), false);
  assert.equal(isBlunder(200, -100), true);
  assert.equal(isBlunder(0, 0), false);
});

test('winProbability maps centipawns and mates into whole percentages', () => {
  assert.equal(winProbability(null), 0);
  assert.equal(winProbability({ kind: 'cp', value: 0 }), 50);
  assert.equal(winProbability({ kind: 'cp', value: 100 }), 59);
  assert.equal(winProbability({ kind: 'cp', value: -100 }), 41);
  assert.equal(winProbability({ kind: 'cp', value: 100000 }), 100);
  assert.equal(winProbability({ kind: 'cp', value: -100000 }), 0);
  assert.equal(winProbability({ kind: 'mate', value: 1 }), 100);
  assert.equal(winProbability({ kind: 'mate', value: -1 }), 0);
});

test('positionComplexity combines material, mobility, balance and closeness', () => {
  assert.equal(positionComplexity(START, 20, { kind: 'cp', value: 0 }, [
    { score: { kind: 'cp', value: 0 } },
    { score: { kind: 'cp', value: 0 } },
  ]), 81);
  assert.equal(positionComplexity(START, 100, { kind: 'mate', value: 2 }, [
    { score: { kind: 'cp', value: 0 } },
    { score: { kind: 'cp', value: 0 } },
  ]), 83);
  assert.equal(positionComplexity(BARE, 0, null, []), 18);
  assert.equal(positionComplexity(BARE, 0, null, [{ score: { kind: 'cp', value: 0 } }]), 18);
  assert.equal(positionComplexity(BARE, 0, { kind: 'cp', value: -500 }, [
    { score: { kind: 'cp', value: 100 } },
    { score: { kind: 'cp', value: 220 } },
  ]), 0);
});

test('thinkSeconds follows complexity, pauses, pressure and time control', () => {
  assert.equal(thinkSeconds({ ...humanSnapshot, humanize: false }, 100, 0, 1, 1), 0);
  const max = thinkSeconds(humanSnapshot, 100, 0, 1, 1);
  assert.ok(Math.abs(max - 2.692) < 1e-9, String(max));
  const pressured = thinkSeconds(humanSnapshot, 100, 1, 1, 1);
  assert.ok(Math.abs(pressured - 2.692 * 0.45) < 1e-9, String(pressured));
  const paused = thinkSeconds(humanSnapshot, 100, 0, 1, 0);
  assert.ok(Math.abs(paused - 6.192) < 1e-9, String(paused));
  const bullet = thinkSeconds({ ...humanSnapshot, time_control: 'bullet' }, 100, 0, 1, 0);
  assert.ok(Math.abs(bullet - Math.min(2.5, 6.192 * 0.35)) < 1e-9, String(bullet));
  const slow = thinkSeconds(
    { ...humanSnapshot, human_delay_min: 10, human_delay_max: 15, time_control: 'classical' },
    100,
    0,
    1,
    0,
  );
  assert.ok(slow <= 15, String(slow));
  const negative = thinkSeconds(
    { ...humanSnapshot, human_delay_min: -5, human_delay_max: -1 },
    0,
    0,
    0,
    0,
  );
  assert.ok(negative >= 0, String(negative));
});

test('HumanTracker tracks accuracy, IPR, streaks, pressure and effective Elo', () => {
  const tracker = new HumanTracker(1500);
  assert.equal(tracker.averageLoss(), 0);
  assert.equal(tracker.accuracy(), 0);
  assert.equal(tracker.estimatedIpr(), 1500);
  assert.equal(tracker.pressure('blitz'), 0);
  assert.equal(tracker.effectiveElo(1500, true, 0), 1500);

  tracker.recordMove(1500, 100, 20, 0, 50, humanSnapshot);
  tracker.recordMove(1500, 100, 20, 0, 50, humanSnapshot);
  assert.equal(tracker.moves, 2);
  assert.equal(tracker.averageLoss(), 80);
  assert.equal(tracker.blunders, 0);
  assert.equal(tracker.strongStreak, 0);
  assert.ok(Math.abs(tracker.accuracy() - 1 / 1.8) < 1e-12);
  const expectedIpr = Math.min(2800, Math.max(400, 2800 / (1 + (80 / 55) ** 1.15)));
  assert.ok(Math.abs(tracker.estimatedIpr() - expectedIpr) < 1e-9);
  assert.equal(tracker.effectiveElo(1500, true, 0), 1500, 'guard activates only after three moves');
  tracker.recordMove(1500, 100, 20, 0, 50, humanSnapshot);
  const guarded = tracker.effectiveElo(1500, true, 0);
  const gap = expectedIpr - 1500;
  assert.ok(Math.abs(guarded - Math.min(2900, Math.max(300, 1500 - Math.min(220, Math.max(-180, gap * 0.35))))) < 1e-9);

  tracker.recordMove(1500, 100, -400, 0, 50, humanSnapshot);
  assert.equal(tracker.blunders, 1);
  assert.equal(tracker.strongStreak, 0);
  for (let i = 0; i < 6; i += 1) tracker.recordMove(1500, 100, 100, 0, 50, humanSnapshot);
  assert.equal(tracker.strongStreak, 6);

  const snapshot = tracker.snapshot({ ...humanSnapshot, streak_guard: 6 }, 1500);
  assert.equal(snapshot.moves, 10);
  assert.equal(snapshot.blunders, 1);
  assert.equal(snapshot.streak, 6);
  assert.equal(typeof snapshot.accuracy, 'number');
  assert.equal(typeof snapshot.effective_elo, 'number');
  assert.equal(typeof snapshot.think_seconds, 'number');
  const streakElo = tracker.effectiveElo(1500, false, 6);
  assert.equal(streakElo, 1380);

  tracker.noteGameFinished();
  assert.equal(tracker.gamesFinished, 1);
  tracker.reset(1800);
  assert.equal(tracker.targetElo, 1800);
  assert.equal(tracker.moves, 0);
  assert.equal(tracker.lossSum, 0);
  assert.equal(tracker.blunders, 0);
  assert.equal(tracker.strongStreak, 0);
  assert.equal(tracker.thinkSecondsTotal, 0);
  assert.equal(tracker.gamesFinished, 0);
});

test('thinkSeconds in recordMove uses the current time-control pressure', () => {
  const tracker = new HumanTracker(1500);
  tracker.recordMove(1500, 100, 100, 0, 50, humanSnapshot);
  const expected = thinkSeconds(humanSnapshot, 50, 0, 0.5, 0.5);
  assert.ok(Math.abs(tracker.thinkSecondsTotal - expected) < 1e-9);
  const pressure = tracker.pressure('blitz');
  assert.ok(Math.abs(pressure - expected / 135) < 1e-9);
  const bulletTracker = new HumanTracker(1500);
  bulletTracker.recordMove(1500, 100, 100, 0, 50, { ...humanSnapshot, time_control: 'bullet' });
  assert.ok(bulletTracker.pressure('bullet') > bulletTracker.pressure('blitz'));
});

test('chooseHumanMove explores sound openings with Maia odds weights', async () => {
  const best = {
    bestMove: 'e2e4',
    updatedFen: AFTER_E4,
    score: { kind: 'cp', value: 25 },
    depth: 15,
  };
  const evaluated = [];
  const result = await chooseHumanMove({
    fen: START,
    odds: [['e2e4', 0.6], ['d2d4', 0.3], ['g1f3', 0.1]],
    best,
    rating: 1500,
    effectiveElo: 1500,
    complexity: 20,
    snapshot: humanSnapshot,
    random: () => 0.99,
    evaluateMove: async (_fen, mv) => {
      evaluated.push(mv);
      return { afterFen: `after:${mv}`, score: { kind: 'cp', value: 10 } };
    },
  });
  assert.deepEqual(evaluated, ['d2d4', 'g1f3']);
  assert.equal(result.analysis.bestMove, 'g1f3');
  assert.equal(result.analysis.updatedFen, 'after:g1f3');
  assert.deepEqual(result.analysis.score, { kind: 'cp', value: 10 });
  assert.equal(result.analysis.depth, 15);
  assert.equal(result.analysis.complexity, 20);
  assert.equal(result.analysis.clockPressure, 0);
  assert.deepEqual(result.analysis.candidates.map((c) => [c.mv, c.probability]), [
    ['e2e4', 60],
    ['d2d4', 30],
    ['g1f3', 10],
  ]);
  assert.deepEqual(result.record, { bestValue: 25, chosenValue: 10, rank: 2, complexity: 20 });
  assert.equal(result.report, 'Maia 1500: e2e4 60%, d2d4 30%, g1f3 10% (opening)');
});

test('chooseHumanMove falls back to Stockfish when opening moves lose material', async () => {
  const best = {
    bestMove: 'e2e4',
    updatedFen: AFTER_E4,
    score: { kind: 'cp', value: 100 },
    depth: 15,
  };
  const evaluated = [];
  const result = await chooseHumanMove({
    fen: START,
    odds: [['d2d4', 0.7], ['g1f3', 0.3]],
    best,
    rating: 1500,
    effectiveElo: 1500,
    complexity: 30,
    snapshot: humanSnapshot,
    random: () => 0,
    evaluateMove: async (_fen, mv) => {
      evaluated.push(mv);
      return { afterFen: `after:${mv}`, score: { kind: 'cp', value: -500 } };
    },
  });
  assert.deepEqual(evaluated, ['d2d4', 'g1f3']);
  assert.equal(result.analysis.bestMove, 'e2e4');
  assert.equal(result.analysis.updatedFen, AFTER_E4);
  assert.deepEqual(result.record, { bestValue: 100, chosenValue: 100, rank: 0, complexity: 30 });
  assert.equal(result.report, 'Maia 1500: d2d4 70%, g1f3 30%');
});

test('chooseHumanMove includes Stockfish best move in the opening pool', async () => {
  const afterBest = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3 0 1';
  const best = {
    bestMove: 'd2d4',
    updatedFen: afterBest,
    score: { kind: 'cp', value: 30 },
    depth: 14,
  };
  const odds = [
    ['a2a3', 0.2], ['b2b3', 0.15], ['c2c3', 0.12], ['d2d3', 0.1], ['e2e3', 0.09],
    ['f2f3', 0.08], ['g2g3', 0.07], ['h2h3', 0.06], ['d2d4', 0.05],
  ];
  const result = await chooseHumanMove({
    fen: START,
    odds,
    best,
    rating: 1500,
    effectiveElo: 1500,
    complexity: 20,
    snapshot: humanSnapshot,
    // Picks the last pool entry (the appended Stockfish best move at index 8).
    random: () => 0.999999,
    evaluateMove: async (_fen, mv) => ({
      afterFen: `after:${mv}`,
      score: { kind: 'cp', value: 25 },
    }),
  });
  assert.equal(result.analysis.bestMove, 'd2d4');
  assert.equal(result.analysis.updatedFen, afterBest);
  assert.deepEqual(result.analysis.score, { kind: 'cp', value: 30 });
  assert.deepEqual(result.analysis.candidates.map((c) => [c.mv, c.probability]), [
    ['a2a3', 20], ['b2b3', 15], ['c2c3', 12],
  ]);
  assert.equal(result.record.rank, 8);
  assert.equal(result.report, 'Maia 1500: a2a3 20%, b2b3 15%, c2c3 12% (opening)');
});

test('chooseHumanMove returns the Stockfish analysis when it is the sampled move', async () => {
  const best = {
    bestMove: 'e1e2',
    updatedFen: '4k3/8/8/8/8/8/4K3/8 b - - 1 1',
    score: { kind: 'cp', value: 20 },
    depth: 12,
  };
  let evaluations = 0;
  const result = await chooseHumanMove({
    fen: BARE,
    odds: [['e1e2', 0.7], ['e1d1', 0.3]],
    best,
    rating: 1500,
    effectiveElo: 1500,
    complexity: 15,
    clockPressure: 33.6,
    snapshot: humanSnapshot,
    random: sequenceRandom([0.1, 0.99]),
    evaluateMove: async () => {
      evaluations += 1;
      return { afterFen: BARE, score: { kind: 'cp', value: 20 } };
    },
  });
  assert.equal(evaluations, 0);
  assert.equal(result.analysis.bestMove, 'e1e2');
  assert.equal(result.analysis.complexity, 15);
  assert.equal(result.analysis.clockPressure, 34);
  assert.deepEqual(result.record, { bestValue: 20, chosenValue: 20, rank: 0, complexity: 15 });
  assert.equal(result.report, 'Maia 1500: e1e2 70%, e1d1 30%');
});

test('chooseHumanMove skips blundering alternatives and falls back when all lose', async () => {
  const best = {
    bestMove: 'e1d1',
    updatedFen: '4k3/8/8/8/8/8/8/3K4 b - - 1 1',
    score: { kind: 'cp', value: 300 },
    depth: 12,
  };
  const evaluated = [];
  const result = await chooseHumanMove({
    fen: BARE,
    odds: [['e1e2', 0.6], ['e1d1', 0.4]],
    best,
    rating: 1500,
    effectiveElo: 1500,
    complexity: 15,
    snapshot: humanSnapshot,
    random: sequenceRandom([0.1, 0.99]),
    evaluateMove: async (_fen, mv) => {
      evaluated.push(mv);
      return { afterFen: `after:${mv}`, score: { kind: 'cp', value: -100 } };
    },
  });
  assert.deepEqual(evaluated, ['e1e2']);
  assert.equal(result.analysis.bestMove, 'e1d1');
  assert.deepEqual(result.record, { bestValue: 300, chosenValue: 300, rank: 1, complexity: 15 });

  const fallback = await chooseHumanMove({
    fen: BARE,
    odds: [['e1e2', 0.6], ['e1d1', 0.4]],
    best: { ...best, bestMove: 'a2a3' },
    rating: 1500,
    effectiveElo: 1500,
    complexity: 15,
    snapshot: humanSnapshot,
    random: sequenceRandom([0.1, 0.99]),
    evaluateMove: async (_fen, mv) => ({
      afterFen: `after:${mv}`,
      score: { kind: 'cp', value: -100 },
    }),
  });
  assert.equal(fallback.analysis.bestMove, 'a2a3');
  assert.deepEqual(fallback.record, { bestValue: 300, chosenValue: 300, rank: 0, complexity: 15 });
  assert.equal(
    fallback.report,
    "Maia 1500: e1e2 60%, e1d1 40%. Its likely moves lost material, so Stockfish's move was played.",
  );
});

test('chooseHumanMove returns no-legal-move report and clamps candidate probabilities', async () => {
  const best = {
    bestMove: 'e1e2',
    updatedFen: 'after',
    score: { kind: 'cp', value: 20 },
    depth: 12,
  };
  const noOdds = await chooseHumanMove({
    fen: BARE,
    odds: [],
    best,
    rating: 1500,
    effectiveElo: 1500,
    complexity: 15,
    snapshot: humanSnapshot,
    random: () => 0,
    evaluateMove: async () => ({ afterFen: 'after', score: null }),
  });
  assert.equal(noOdds.report, 'No legal moves');
  assert.equal(noOdds.analysis.bestMove, 'e1e2');
  assert.equal(noOdds.record, undefined);

  const noBest = await chooseHumanMove({
    fen: BARE,
    odds: [['e1e2', 0.5]],
    best: { ...best, bestMove: null },
    rating: 1500,
    effectiveElo: 1500,
    complexity: 15,
    snapshot: humanSnapshot,
    random: () => 0,
    evaluateMove: async () => ({ afterFen: 'after', score: null }),
  });
  assert.equal(noBest.report, 'No legal moves');

  const opening = await chooseHumanMove({
    fen: START,
    odds: [['e2e4', 1.4], ['d2d4', -0.2]],
    best: { ...best, bestMove: 'e2e4', updatedFen: AFTER_E4 },
    rating: 1500,
    effectiveElo: 1500,
    complexity: 15,
    snapshot: humanSnapshot,
    random: () => 0,
    evaluateMove: async () => ({ afterFen: 'after', score: { kind: 'cp', value: 20 } }),
  });
  assert.deepEqual(opening.analysis.candidates.map((c) => c.probability), [100, 0]);
});

test('pickFromOdds clamps its index', () => {
  const odds = [['a', 0.5], ['b', 0.5]];
  assert.equal(pickFromOdds(odds, 0), 'a');
  assert.equal(pickFromOdds(odds, 1), 'b');
  assert.equal(pickFromOdds(odds, 9), 'b');
  assert.equal(pickFromOdds(odds, -4), 'a');
  assert.equal(pickFromOdds([], 0), null);
});
