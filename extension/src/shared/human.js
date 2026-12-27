// Human-like move selection helpers, IPR/streak guards, timing and session tracker.
import { TIME_CONTROL_PROFILES, MAX_HUMAN_DELAY } from './config.js';
import { countPieces, inOpening } from './chess.js';
import { ratingLabel, sampleRated } from './maia.js';

export const BLUNDER_LOSS = 300;
export const OPENING_CANDIDATES = 8;
export const OPENING_LOSS = 50;
export const CANDIDATES = 4;

/** Scores use {kind:'cp'|'mate', value} or null. */
export function scoreValue(score) {
  if (!score) return 0;
  if (score.kind === 'cp') return score.value;
  if (score.value > 0) return 100000 - score.value;
  return -100000 - score.value;
}

export function afterOurMove(reply) {
  if (!reply) return null;
  if (reply.kind === 'cp') return { kind: 'cp', value: -reply.value };
  if (reply.value <= 0) return { kind: 'mate', value: 1 - reply.value };
  return { kind: 'mate', value: -reply.value };
}

export function isBlunder(best, chosen) {
  return best - chosen >= BLUNDER_LOSS && chosen < BLUNDER_LOSS;
}

export function winProbability(score) {
  if (!score) return 0;
  if (score.kind === 'mate') return score.value > 0 ? 100 : 0;
  const expected = 1 / (1 + Math.exp(-0.00368208 * score.value));
  return Math.min(100, Math.max(0, Math.round(expected * 100)));
}

/** Position messiness 0..100 from material, mobility, balance and top-line closeness. */
export function positionComplexity(fen, legalCount, bestScore, candidates) {
  const pieces = countPieces(fen);
  const midgame = (Math.min(1, Math.max(0, (pieces - 6) / 24)) * 0.35);
  const mobility = (Math.min(1, Math.max(0, (legalCount - 8) / 32)) * 0.3);
  let balance;
  if (!bestScore) balance = 0.1;
  else if (bestScore.kind === 'mate') balance = 0.03;
  else balance = Math.min(1, Math.max(0, 1 - Math.abs(bestScore.value) / 500)) * 0.2;
  let closeness = 0.075;
  if (candidates && candidates.length >= 2) {
    const a = candidates[0]?.score;
    const b = candidates[1]?.score;
    if (a?.kind === 'cp' && b?.kind === 'cp') {
      const gap = Math.abs(a.value - b.value);
      closeness = Math.min(1, Math.max(0, 1 - gap / 120)) * 0.15;
    }
  }
  return Math.round(Math.min(1, Math.max(0, midgame + mobility + balance + closeness)) * 100);
}

/** Complexity-aware think time in seconds for the current settings snapshot. */
export function thinkSeconds(snapshot, complexity, pressure, randomA, randomB) {
  if (!snapshot.humanize) return 0;
  const min = Math.max(0, snapshot.human_delay_min ?? 0.8);
  const max = Math.max(min, snapshot.human_delay_max ?? 3);
  const hard = Math.min(100, Math.max(0, complexity)) / 100;
  const a = Math.min(1, Math.max(0, randomA));
  const base = min + (max - min) * Math.min(1, Math.max(0, (0.25 + 0.55 * hard) * 0.7 + 0.3 * a));
  const profile = TIME_CONTROL_PROFILES[snapshot.time_control] ?? TIME_CONTROL_PROFILES.blitz;
  let seconds = base * profile.thinkScale;
  if (Math.min(1, Math.max(0, randomB)) < Math.min(1, Math.max(0, snapshot.human_pause_chance ?? 0.2))) {
    seconds += (1 + a * 2.5) * profile.thinkScale;
  }
  seconds *= 1 - 0.55 * Math.min(1, Math.max(0, pressure));
  return Math.min(Math.max(0, seconds), Math.min(profile.thinkCap, MAX_HUMAN_DELAY));
}

export class HumanTracker {
  constructor(targetElo = 1500) {
    this.targetElo = targetElo;
    this.moves = 0;
    this.lossSum = 0;
    this.blunders = 0;
    this.strongStreak = 0;
    this.thinkSecondsTotal = 0;
    this.gamesFinished = 0;
  }

  reset(targetElo) {
    this.targetElo = targetElo;
    this.moves = 0;
    this.lossSum = 0;
    this.blunders = 0;
    this.strongStreak = 0;
    this.thinkSecondsTotal = 0;
    this.gamesFinished = 0;
  }

  averageLoss() {
    return this.moves === 0 ? 0 : this.lossSum / this.moves;
  }

  accuracy() {
    if (this.moves === 0) return 0;
    return Math.min(1, Math.max(0, 1 / (1 + this.averageLoss() / 100)));
  }

  estimatedIpr() {
    if (this.moves === 0) return this.targetElo;
    return Math.min(2800, Math.max(400, 2800 / (1 + (this.averageLoss() / 55) ** 1.15)));
  }

  pressure(timeControl) {
    const budget = (TIME_CONTROL_PROFILES[timeControl] ?? TIME_CONTROL_PROFILES.blitz).thinkBudget;
    return Math.min(1, Math.max(0, this.thinkSecondsTotal / budget));
  }

  effectiveElo(target, guard, streakGuard) {
    let elo = target;
    if (guard && this.moves >= 3) {
      const gap = this.estimatedIpr() - elo;
      elo -= Math.min(220, Math.max(-180, gap * 0.35));
    }
    if (streakGuard > 0 && this.strongStreak >= streakGuard) elo -= 120;
    return Math.min(2900, Math.max(300, elo));
  }

  recordMove(targetElo, bestValue, chosenValue, rank, complexity, snapshot) {
    const loss = Math.max(0, bestValue - chosenValue);
    this.targetElo = targetElo;
    this.moves += 1;
    this.lossSum += Math.min(1000, loss);
    if (isBlunder(bestValue, chosenValue)) this.blunders += 1;
    if (loss <= 25) this.strongStreak += 1;
    else this.strongStreak = 0;
    const pressure = this.pressure(snapshot.time_control);
    this.thinkSecondsTotal += thinkSeconds(snapshot, complexity, pressure, 0.5, 0.5);
  }

  noteGameFinished() {
    this.gamesFinished += 1;
  }

  snapshot(snapshot, rating) {
    return {
      moves: this.moves,
      accuracy: Math.round(this.accuracy() * 1000) / 10,
      blunders: this.blunders,
      ipr: Math.round(this.estimatedIpr()),
      streak: this.strongStreak,
      effective_elo: Math.round(
        this.effectiveElo(rating, snapshot.elo_guard, snapshot.streak_guard),
      ),
      think_seconds: Math.round(this.thinkSecondsTotal * 10) / 10,
    };
  }
}

/**
 * Pick a human move from sorted Maia odds, applying opening exploration, rated sampling,
 * blunder safety checks and optional opening soundness. `evaluateMove` returns
 * {afterFen, score} for the move from our side's perspective; `best` is the Stockfish
 * analysis for the position ({bestMove, updatedFen, score, ...}).
 */
export async function chooseHumanMove({
  fen,
  odds,
  best,
  rating,
  effectiveElo,
  complexity,
  clockPressure = 0,
  snapshot,
  random,
  evaluateMove,
}) {
  const bestValue = scoreValue(best.score);
  const pressure = Math.min(100, Math.max(0, Math.round(clockPressure)));
  const baseAnalysis = { ...best, complexity, clockPressure: pressure };
  if (!odds.length || !best.bestMove) return { analysis: baseAnalysis, report: 'No legal moves' };
  const maiaCandidates = odds.slice(0, 3).map(([mv, p]) => ({
    mv,
    score: null,
    probability: Math.min(100, Math.max(0, Math.round(p * 100))),
  }));
  const summary = `Maia ${ratingLabel(rating)}: ${odds
    .slice(0, 3)
    .map(([mv, p]) => `${mv} ${Math.round(p * 100)}%`)
    .join(', ')}`;
  const chosen = (mv, after, score) => ({
    bestMove: mv,
    updatedFen: after,
    score,
    depth: best.depth,
    stopped: false,
    candidates: maiaCandidates,
    complexity,
    clockPressure: pressure,
  });
  const afterMove = async (mv) => {
    if (mv === best.bestMove && best.updatedFen) {
      return { afterFen: best.updatedFen, score: best.score };
    }
    return evaluateMove(fen, mv, best);
  };

  if (inOpening(fen)) {
    const favourites = [];
    for (let i = 0; i < Math.min(odds.length, OPENING_CANDIDATES); i += 1) favourites.push(i);
    const bestIndex = odds.findIndex((m) => m[0] === best.bestMove);
    if (bestIndex >= 0) favourites.push(bestIndex);
    const seen = new Set();
    const exponent = effectiveElo < 1400 ? 0.35 : effectiveElo > 1900 ? 0.75 : 0.5;
    const pool = [];
    for (const i of favourites) {
      if (seen.has(i)) continue;
      seen.add(i);
      const mv = odds[i][0];
      const { afterFen, score } = await afterMove(mv);
      if (afterFen && bestValue - scoreValue(score) <= OPENING_LOSS) {
        pool.push({ i, after: afterFen, score, weight: odds[i][1] ** exponent });
      }
    }
    if (!pool.length) {
      return {
        analysis: baseAnalysis,
        record: { bestValue, chosenValue: bestValue, rank: 0, complexity },
        report: summary,
      };
    }
    const total = pool.reduce((sum, c) => sum + c.weight, 0);
    let target = random() * total;
    let pick = pool[0];
    for (const c of pool) {
      target -= c.weight;
      if (target < 0) {
        pick = c;
        break;
      }
    }
    const mv = odds[pick.i][0];
    return {
      analysis: chosen(mv, pick.after, pick.score),
      record: { bestValue, chosenValue: scoreValue(pick.score), rank: pick.i, complexity },
      report: `${summary} (opening)`,
    };
  }

  const first = sampleRated(odds, effectiveElo, complexity, random(), random());
  const order = [first, ...Array.from({ length: odds.length }, (_, i) => i).filter((i) => i !== first)].slice(0, CANDIDATES);
  for (const i of order) {
    const mv = odds[i][0];
    if (mv === best.bestMove) {
      return {
        analysis: baseAnalysis,
        record: { bestValue, chosenValue: bestValue, rank: i, complexity },
        report: summary,
      };
    }
    const reply = await evaluateMove(fen, mv, best);
    if (isBlunder(bestValue, scoreValue(reply.score))) continue;
    return {
      analysis: chosen(mv, reply.afterFen, reply.score),
      record: { bestValue, chosenValue: scoreValue(reply.score), rank: i, complexity },
      report: summary,
    };
  }
  return {
    analysis: baseAnalysis,
    record: { bestValue, chosenValue: bestValue, rank: 0, complexity },
    report: `${summary}. Its likely moves lost material, so Stockfish's move was played.`,
  };
}

/** Choose between the sampled order fallback and plain best move when candidates are absent. */
export function pickFromOdds(odds, index) {
  return odds[Math.min(Math.max(0, index), odds.length - 1)]?.[0] ?? null;
}
