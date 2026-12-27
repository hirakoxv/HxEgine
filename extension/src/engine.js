// Persistent Stockfish WASM UCI client used by the dashboard runtime.
import { MULTIPV, LIVE_DEPTH_CAP } from './shared/config.js';
import { winProbability, positionComplexity } from './shared/human.js';
import {
  didCastlingMove,
  didMyPieceMove,
  isTwoSquareKingMove,
  parseUci,
  placement,
  rookMoveFor,
  validateFen,
} from './shared/chess.js';

function abortError() {
  const error = new Error('Analysis cancelled');
  error.name = 'AbortError';
  return error;
}

function parseScore(parts) {
  for (let i = 0; i + 2 < parts.length; i += 1) {
    if (parts[i] !== 'score') continue;
    const kind = parts[i + 1];
    const value = Number(parts[i + 2]);
    if (kind !== 'cp' && kind !== 'mate') return null;
    if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) return null;
    return { kind, value };
  }
  return null;
}

function scoreAfterOpponent(score) {
  if (!score) return null;
  if (score.kind === 'cp') return { kind: 'cp', value: -score.value };
  if (score.value <= 0) return { kind: 'mate', value: 1 - score.value };
  return { kind: 'mate', value: -score.value };
}

export class StockfishClient {
  constructor(workerUrl, { onLog } = {}) {
    this.workerUrl = workerUrl;
    this.onLog = onLog ?? (() => {});
    this.queue = Promise.resolve();
    this.handler = null;
    this.ready = false;
    this._spawn();
  }

  _spawn() {
    this.worker = new Worker(this.workerUrl);
    this.ready = false;
    this.worker.onmessage = (event) => {
      const line = String(event.data ?? '').trim();
      if (!line) return;
      this.onLog(line);
      if (this.handler) this.handler(line);
    };
    this.worker.onerror = (event) => {
      this.onLog(`Stockfish worker error: ${event.message ?? event}`);
      if (this.handler) this.handler(`__ERROR__:${event.message ?? 'Stockfish worker error'}`);
    };
  }

  _exclusive(task) {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  _send(command) {
    this.worker.postMessage(command);
  }

  _makeWaiter() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  async init() {
    return this._exclusive(async () => {
      const handshake = this._makeWaiter();
      let timer = setTimeout(() => {
        this.handler = null;
        handshake.reject(new Error('Stockfish did not answer UCI handshake'));
      }, 15000);
      this.handler = (line) => {
        if (line.startsWith('__ERROR__:')) {
          clearTimeout(timer);
          this.handler = null;
          handshake.reject(new Error(line.slice(10)));
        } else if (line === 'uciok') {
          clearTimeout(timer);
          this.handler = null;
          handshake.resolve();
        }
      };
      this._send('uci');
      await handshake.promise;
      const ready = this._makeWaiter();
      timer = setTimeout(() => {
        this.handler = null;
        ready.reject(new Error('Stockfish did not become ready'));
      }, 15000);
      this.handler = (line) => {
        if (line.startsWith('__ERROR__:')) {
          clearTimeout(timer);
          this.handler = null;
          ready.reject(new Error(line.slice(10)));
        } else if (line === 'readyok') {
          clearTimeout(timer);
          this.handler = null;
          ready.resolve();
        }
      };
      this._send(`setoption name MultiPV value ${MULTIPV}`);
      this._send('setoption name Threads value 1');
      this._send('setoption name Hash value 128');
      this._send('isready');
      await ready.promise;
      this.ready = true;
      this.onLog('Stockfish UCI handshake ready');
      return true;
    });
  }

  /** Run a UCI search; returns an analysis matching the native session schema. */
  analyze(fen, depth, { onProgress, signal, timeoutMs = 15000 } = {}) {
    try {
      validateFen(fen);
      if (!Number.isInteger(depth) || depth < 1 || depth > 128) {
        throw new Error('Analysis depth must be between 1 and 128');
      }
    } catch (error) {
      return Promise.reject(error);
    }
    return this._exclusive(
      () =>
        new Promise((resolve, reject) => {
          if (signal?.aborted) {
            reject(abortError());
            return;
          }
          if (!this.ready) {
            reject(new Error('Stockfish is not initialized'));
            return;
          }
          const rootMoves = new Map();
          const analysis = {
            bestMove: null,
            updatedFen: null,
            score: null,
            depth: 0,
            stopped: false,
            candidates: [],
            complexity: 50,
            clockPressure: 0,
          };
          let searchTimer = null;
          let stopTimer = null;
          let postTimer = null;
          let phase = 'search';
          let aborted = false;
          let finished = false;
          const clearTimers = () => {
            clearTimeout(searchTimer);
            clearTimeout(stopTimer);
            clearTimeout(postTimer);
          };
          const finish = (error, value) => {
            if (finished) return;
            finished = true;
            clearTimers();
            signal?.removeEventListener('abort', onAbort);
            this.handler = null;
            if (error) reject(error);
            else resolve(value);
          };
          const requestStop = () => {
            if (analysis.stopped) return;
            analysis.stopped = true;
            this._send('stop');
            stopTimer = setTimeout(() => finish(new Error('Stockfish response timed out')), 2000);
          };
          const onAbort = () => {
            aborted = true;
            if (finished) return;
            if (phase === 'search') {
              clearTimeout(searchTimer);
              requestStop();
            } else {
              this._send('stop');
              finish(abortError());
            }
          };
          const streamCandidates = () => {
            const list = [];
            for (const [index, entry] of [...rootMoves.entries()].sort((a, b) => a[0] - b[0])) {
              if (!entry.move) continue;
              if (list.some((c) => c.mv === entry.move)) continue;
              const score = index === 1 ? analysis.score ?? entry.score : entry.score;
              list.push({ mv: entry.move, score: score ?? null, probability: winProbability(score) });
              if (list.length === MULTIPV) break;
            }
            return list;
          };
          const finishSearch = () => {
            clearTimeout(searchTimer);
            clearTimeout(stopTimer);
            if (aborted) {
              finish(abortError());
              return;
            }
            if (analysis.bestMove) {
              const first = rootMoves.get(1) ?? { move: null, score: null };
              first.move = analysis.bestMove;
              first.score = analysis.score ?? first.score;
              rootMoves.set(1, first);
            }
            for (const [index, entry] of [...rootMoves.entries()].sort((a, b) => a[0] - b[0])) {
              if (!entry.move) continue;
              if (analysis.candidates.some((c) => c.mv === entry.move)) continue;
              const score = index === 1 ? analysis.score ?? entry.score : entry.score;
              analysis.candidates.push({
                mv: entry.move,
                score: score ?? null,
                probability: winProbability(score),
              });
            }
            if (!analysis.bestMove) analysis.candidates = [];
            analysis.candidates = analysis.candidates.slice(0, MULTIPV);
            analysis.complexity = positionComplexity(
              fen,
              20,
              analysis.score,
              analysis.candidates,
            );
            postTimer = setTimeout(
              () => finish(new Error('Stockfish response timed out')),
              10000,
            );
            if (analysis.bestMove) {
              phase = 'fen';
              this._send(`position fen ${fen} moves ${analysis.bestMove}`);
              this._send('d');
            } else {
              phase = 'ready';
              this._send('isready');
            }
          };
          this.handler = (line) => {
            if (line.startsWith('__ERROR__:')) {
              finish(new Error(line.slice(10)));
              return;
            }
            if (phase === 'search') {
              const parts = line.split(/\s+/);
              if (parts[0] === 'info') {
                const mpIndex = parts.indexOf('multipv');
                const multipv = mpIndex >= 0 ? Number(parts[mpIndex + 1]) : 1;
                if (!Number.isInteger(multipv) || multipv < 1 || multipv > 64) return;
                if (multipv === 1) {
                  const dIndex = parts.indexOf('depth');
                  const d = dIndex >= 0 ? Number(parts[dIndex + 1]) : NaN;
                  if (Number.isInteger(d)) analysis.depth = d;
                  const score = parseScore(parts);
                  if (score) analysis.score = score;
                }
                const entry = rootMoves.get(multipv) ?? { move: null, score: null };
                const score = parseScore(parts);
                if (score) entry.score = score;
                const pvIndex = parts.indexOf('pv');
                const mv = pvIndex >= 0 ? parts[pvIndex + 1] : null;
                if (mv) {
                  try {
                    parseUci(mv);
                    entry.move = mv;
                  } catch {
                    // Ignore malformed PV tokens.
                  }
                }
                rootMoves.set(multipv, entry);
                const candidates = streamCandidates();
                if ((multipv === 1 || candidates.length > 0) && onProgress) {
                  onProgress(analysis.depth, analysis.score, candidates);
                }
              } else if (parts[0] === 'bestmove') {
                if (!parts[1]) {
                  finish(new Error('Missing bestmove value'));
                  return;
                }
                if (parts[1] !== '(none)' && parts[1] !== '0000') {
                  try {
                    parseUci(parts[1]);
                  } catch (error) {
                    finish(error);
                    return;
                  }
                  analysis.bestMove = parts[1];
                }
                finishSearch();
              }
              return;
            }
            if (phase === 'fen') {
              if (line.startsWith('Fen:')) {
                const value = line.slice(4).trim();
                try {
                  validateFen(value);
                } catch (error) {
                  finish(error);
                  return;
                }
                analysis.updatedFen = value;
              }
              if (line.startsWith('Checkers:')) {
                if (!analysis.updatedFen) {
                  finish(new Error('Engine omitted updated FEN'));
                  return;
                }
                phase = 'ready';
                this._send('isready');
              }
              return;
            }
            if (phase === 'ready' && line === 'readyok') {
              finish(null, analysis);
            }
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          searchTimer = setTimeout(() => requestStop(), timeoutMs);
          this._send(`position fen ${fen}`);
          this._send(`go depth ${depth}`);
        }),
    );
  }

  _legalMoves(fen) {
    try {
      validateFen(fen);
    } catch (error) {
      return Promise.reject(error);
    }
    return new Promise((resolve, reject) => {
      const moves = [];
      let phase = 'moves';
      let timer = null;
      const finish = (error, value) => {
        clearTimeout(timer);
        this.handler = null;
        if (error) reject(error);
        else resolve(value);
      };
      timer = setTimeout(() => finish(new Error('Stockfish perft timed out')), 10000);
      this.handler = (line) => {
        if (line.startsWith('__ERROR__:')) {
          finish(new Error(line.slice(10)));
          return;
        }
        if (phase === 'ready') {
          if (line === 'readyok') finish(null, moves);
          return;
        }
        if (line.startsWith('Nodes searched:')) {
          const count = Number(line.slice('Nodes searched:'.length).trim());
          if (!Number.isInteger(count) || count !== moves.length) {
            finish(new Error('Legal move count disagrees with perft output'));
            return;
          }
          phase = 'ready';
          this._send('isready');
          return;
        }
        if (!line || line.startsWith('info ')) return;
        const colon = line.indexOf(':');
        if (colon < 0) {
          finish(new Error('Expected Stockfish legal move output'));
          return;
        }
        const value = line.slice(0, colon);
        const count = line.slice(colon + 1).trim();
        try {
          parseUci(value);
        } catch (error) {
          finish(error);
          return;
        }
        if (count !== '1' || moves.length >= 256 || moves.includes(value)) {
          finish(new Error('Invalid or duplicated legal move output'));
          return;
        }
        moves.push(value);
      };
      this._send(`position fen ${fen}`);
      this._send('go perft 1');
    });
  }

  legalMoves(fen) {
    return this._exclusive(() => this._legalMoves(fen));
  }

  positionAfter(fen, uci) {
    try {
      validateFen(fen);
      parseUci(uci);
    } catch (error) {
      return Promise.reject(error);
    }
    return this._exclusive(
      () =>
        new Promise((resolve, reject) => {
          let updated = null;
          let phase = 'fen';
          let timer = null;
          const finish = (error, value) => {
            clearTimeout(timer);
            this.handler = null;
            if (error) reject(error);
            else resolve(value);
          };
          timer = setTimeout(() => finish(new Error('Stockfish position update timed out')), 10000);
          this.handler = (line) => {
            if (line.startsWith('__ERROR__:')) {
              finish(new Error(line.slice(10)));
              return;
            }
            if (phase === 'ready') {
              if (line === 'readyok') finish(null, updated);
              return;
            }
            if (line.startsWith('Fen:')) {
              const value = line.slice(4).trim();
              try {
                validateFen(value);
              } catch (error) {
                finish(error);
                return;
              }
              updated = value;
            }
            if (line.startsWith('Checkers:')) {
              if (!updated) {
                finish(new Error('Engine omitted updated FEN'));
                return;
              }
              phase = 'ready';
              this._send('isready');
            }
          };
          this._send(`position fen ${fen} moves ${uci}`);
          this._send('d');
        }),
    );
  }

  async hasLegalMoves(fen) {
    return (await this.legalMoves(fen)).length > 0;
  }

  async bestReply(depth, fen, signal) {
    return this.analyze(fen, depth, { signal, timeoutMs: 15000 });
  }

  async reconcileReply(before, observed, color) {
    validateFen(before);
    validateFen(observed);
    if (placement(before) === placement(observed)) return null;
    const mover = color ?? (String(before).trim().split(/\s+/)[1] === 'b' ? 'b' : 'w');
    const moves = await this.legalMoves(before);
    let matched = null;
    for (const value of moves) {
      const side = isTwoSquareKingMove(value, before, mover);
      let fits;
      if (side) {
        fits = didCastlingMove(mover, before, observed, value, rookMoveFor(mover, side === 'kingside'));
      } else {
        fits = didMyPieceMove(mover, before, observed, value);
      }
      if (!fits) continue;
      let after;
      try {
        after = await this.positionAfter(before, value);
      } catch {
        continue;
      }
      if (placement(after) === placement(observed)) {
        if (matched !== null) return null;
        matched = after;
      }
    }
    return matched;
  }

  /** Full engine analysis with updated FEN and complexity, matching native get_best_move_with_candidates. */
  analyzePosition(fen, depth, options = {}) {
    return this.analyze(fen, depth, options);
  }

  /** Evaluate a candidate move as a human safety check: position after + our score. */
  async evaluateCandidate(fen, mv, best, checkDepth, signal, cache = new Map()) {
    if (best.bestMove === mv && best.updatedFen) {
      return { afterFen: best.updatedFen, score: best.score };
    }
    let afterFen = cache.get(mv);
    if (!afterFen) {
      afterFen = await this.positionAfter(fen, mv);
      cache.set(mv, afterFen);
    }
    const reply = await this.analyze(afterFen, Math.max(1, checkDepth - 1), {
      signal,
      timeoutMs: 15000,
    });
    return { afterFen, score: scoreAfterOpponent(reply.score) };
  }

  stop() {
    try {
      this._send('stop');
    } catch {
      // Worker already closed.
    }
  }

  dispose() {
    try {
      this._send('quit');
      this.worker.terminate();
    } catch {
      // Already disposed.
    }
    this.ready = false;
  }
}
