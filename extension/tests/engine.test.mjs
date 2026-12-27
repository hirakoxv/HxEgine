import assert from 'node:assert/strict';
import test from 'node:test';
import { StockfishClient } from '../src/engine.js';
import {
  applyUci,
  parseUci,
} from '../src/shared/chess.js';
import {
  positionComplexity,
  winProbability,
} from '../src/shared/human.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

class FakeWorker {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.commands = [];
    this.terminated = false;
    this.onmessage = null;
    this.onerror = null;
    FakeWorker.instances.push(this);
  }

  postMessage(command) {
    this.commands.push(command);
  }

  emit(data) {
    this.onmessage?.({ data });
  }

  terminate() {
    this.terminated = true;
  }
}

globalThis.Worker = FakeWorker;

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function createClient(logs) {
  const client = new StockfishClient('https://example.test/stockfish.js', {
    onLog: (line) => logs?.push(line),
  });
  return { client, worker: FakeWorker.instances[FakeWorker.instances.length - 1] };
}

async function readyClient(logs) {
  const { client, worker } = await createClient(logs);
  const initialized = client.init();
  await tick();
  assert.deepEqual(worker.commands, ['uci']);
  worker.emit('uciok');
  await tick();
  assert.deepEqual(worker.commands, [
    'uci',
    'setoption name MultiPV value 3',
    'setoption name Threads value 1',
    'setoption name Hash value 128',
    'isready',
  ]);
  worker.emit('readyok');
  assert.equal(await initialized, true);
  assert.equal(client.ready, true);
  return { client, worker };
}

test('init performs the UCI handshake and configures MultiPV, Threads and Hash', async () => {
  const logs = [];
  const { client, worker } = await createClient(logs);
  const initialized = client.init();
  await tick();
  worker.emit('info string ignored during handshake');
  assert.deepEqual(worker.commands, ['uci']);
  worker.emit('uciok');
  await tick();
  worker.emit('readyok');
  assert.equal(await initialized, true);
  assert.equal(client.ready, true);
  assert.ok(logs.includes('Stockfish UCI handshake ready'));
  client.dispose();
  assert.equal(worker.commands.at(-1), 'quit');
  assert.equal(worker.terminated, true);
  assert.equal(client.ready, false);
});

test('init surfaces worker errors as rejections', async () => {
  const logs = [];
  const { client, worker } = await createClient(logs);
  const initialized = client.init();
  await tick();
  worker.onerror({ message: 'wasm exploded' });
  await assert.rejects(initialized, { message: 'wasm exploded' });
  assert.equal(client.ready, false);
  assert.ok(logs.some((line) => line.includes('Stockfish worker error')));
});

test('analyze parses MultiPV info, bestmove and the updated FEN', async () => {
  const { client, worker } = await readyClient();
  const progress = [];
  const analysisPromise = client.analyze(START, 15, {
    onProgress: (depth, score, candidates) => progress.push({ depth, score, candidates }),
  });
  await tick();
  assert.deepEqual(worker.commands.slice(-2), [`position fen ${START}`, 'go depth 15']);

  worker.emit('info depth 9 multipv 1 score cp 34 nodes 100 pv e2e4 e7e5');
  worker.emit('info depth 10 multipv 2 score cp 12 pv d2d4 d7d5');
  worker.emit('info depth 11 multipv 1 score cp 40 pv e2e4 c7c5');
  assert.equal(progress.length, 3);
  assert.deepEqual(progress[0].score, { kind: 'cp', value: 34 });
  assert.equal(progress[0].depth, 9);
  assert.equal(progress[0].candidates.length, 1);
  assert.equal(progress[1].candidates.length, 2);
  assert.equal(progress[2].depth, 11);
  assert.deepEqual(progress[2].candidates.map((c) => c.mv), ['e2e4', 'd2d4']);

  worker.emit('bestmove e2e4 ponder e7e5');
  await tick();
  assert.ok(worker.commands.includes(`position fen ${START} moves e2e4`));
  assert.equal(worker.commands.at(-1), 'd');
  worker.emit(`Fen: ${AFTER_E4}`);
  worker.emit('Checkers: ');
  await tick();
  assert.equal(worker.commands.at(-1), 'isready');
  worker.emit('readyok');
  const analysis = await analysisPromise;

  assert.equal(analysis.bestMove, 'e2e4');
  assert.equal(analysis.updatedFen, AFTER_E4);
  assert.equal(analysis.depth, 11);
  assert.deepEqual(analysis.score, { kind: 'cp', value: 40 });
  assert.equal(analysis.stopped, false);
  assert.equal(analysis.complexity, positionComplexity(START, 20, { kind: 'cp', value: 40 }, [
    { mv: 'e2e4', score: { kind: 'cp', value: 40 } },
    { mv: 'd2d4', score: { kind: 'cp', value: 12 } },
  ]));
  assert.equal(analysis.clockPressure, 0);
  assert.deepEqual(analysis.candidates, [
    { mv: 'e2e4', score: { kind: 'cp', value: 40 }, probability: winProbability({ kind: 'cp', value: 40 }) },
    { mv: 'd2d4', score: { kind: 'cp', value: 12 }, probability: winProbability({ kind: 'cp', value: 12 }) },
  ]);
  client.dispose();
});

test('analyze rejects invalid requests before sending commands', async () => {
  const { client, worker } = await createClient();
  await assert.rejects(client.analyze('bad', 15), { message: 'Expected six FEN fields' });
  await assert.rejects(client.analyze(START, 0), {
    message: 'Analysis depth must be between 1 and 128',
  });
  await assert.rejects(client.analyze(START, 129), {
    message: 'Analysis depth must be between 1 and 128',
  });
  await assert.rejects(client.analyze(START, 15), { message: 'Stockfish is not initialized' });
  assert.deepEqual(worker.commands, []);
  client.dispose();
});

test('analyze handles a pre-aborted signal, mid-search abort and malformed bestmove', async () => {
  const pre = await readyClient();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(pre.client.analyze(START, 10, { signal: controller.signal }), (error) => {
    assert.equal(error.name, 'AbortError');
    assert.equal(error.message, 'Analysis cancelled');
    return true;
  });

  const mid = await readyClient();
  const midController = new AbortController();
  const aborted = mid.client.analyze(START, 10, { signal: midController.signal });
  await tick();
  midController.abort();
  assert.equal(mid.worker.commands.at(-1), 'stop');
  mid.worker.emit('bestmove e2e4');
  await assert.rejects(aborted, (error) => {
    assert.equal(error.name, 'AbortError');
    assert.equal(error.message, 'Analysis cancelled');
    return true;
  });

  const malformed = await readyClient();
  const bad = malformed.client.analyze(START, 10);
  await tick();
  malformed.worker.emit('bestmove e9e9');
  await assert.rejects(bad, { message: 'Expected a UCI move such as e2e4 or e7e8q' });
  pre.client.dispose();
  mid.client.dispose();
  malformed.client.dispose();
});

test('analyze treats (none) as no best move and waits for readyok', async () => {
  const { client, worker } = await readyClient();
  const analysisPromise = client.analyze(START, 8);
  await tick();
  worker.emit('info depth 8 multipv 1 score mate 0 pv e2e4');
  worker.emit('bestmove (none)');
  await tick();
  assert.equal(worker.commands.at(-1), 'isready');
  worker.emit('readyok');
  const analysis = await analysisPromise;
  assert.equal(analysis.bestMove, null);
  assert.equal(analysis.updatedFen, null);
  assert.deepEqual(analysis.score, { kind: 'mate', value: 0 });
  assert.deepEqual(analysis.candidates, []);
  assert.equal(analysis.depth, 8);
  client.dispose();
});

test('analyze rejects malformed FEN output and missing Fen before Checkers', async () => {
  const first = await readyClient();
  const badFen = first.client.analyze(START, 8);
  await tick();
  first.worker.emit('bestmove e2e4');
  await tick();
  first.worker.emit('Fen: not a fen');
  await assert.rejects(badFen);

  const second = await readyClient();
  const missing = second.client.analyze(START, 8);
  await tick();
  second.worker.emit('bestmove e2e4');
  await tick();
  second.worker.emit('Checkers: ');
  await assert.rejects(missing, { message: 'Engine omitted updated FEN' });
  first.client.dispose();
  second.client.dispose();
});

test('legalMoves runs perft 1 and returns moves after validating node counts', async () => {
  const { client, worker } = await readyClient();
  const before = worker.commands.length;
  const movesPromise = client.legalMoves(START);
  await tick();
  assert.deepEqual(worker.commands.slice(before), [`position fen ${START}`, 'go perft 1']);
  worker.emit('info string perft');
  worker.emit('e2e4: 1');
  worker.emit('d2d4: 1');
  worker.emit('Nodes searched: 2');
  assert.equal(worker.commands.at(-1), 'isready');
  worker.emit('readyok');
  assert.deepEqual(await movesPromise, ['e2e4', 'd2d4']);

  for (const [lines, message] of [
    [['e2e4: 1', 'Nodes searched: 2'], 'Legal move count disagrees with perft output'],
    [['e2e4: 1', 'e2e4: 1'], 'Invalid or duplicated legal move output'],
    [['e2e4: 2'], 'Invalid or duplicated legal move output'],
    [['garbage'], 'Expected Stockfish legal move output'],
    [['e9e4: 1'], 'Expected a UCI move such as e2e4 or e7e8q'],
  ]) {
    const rejection = client.legalMoves(START);
    await tick();
    for (const line of lines) worker.emit(line);
    await assert.rejects(rejection, { message });
  }
  client.dispose();
});

test('positionAfter asks the engine for the FEN after one move', async () => {
  const { client, worker } = await readyClient();
  const before = worker.commands.length;
  const resultPromise = client.positionAfter(START, 'e2e4');
  await tick();
  assert.deepEqual(worker.commands.slice(before), [
    `position fen ${START} moves e2e4`,
    'd',
  ]);
  worker.emit(`Fen: ${AFTER_E4}`);
  worker.emit('Checkers: ');
  await tick();
  assert.equal(worker.commands.at(-1), 'isready');
  worker.emit('readyok');
  assert.equal(await resultPromise, AFTER_E4);

  const missingFen = client.positionAfter(START, 'e2e4');
  await tick();
  worker.emit('Checkers: ');
  await assert.rejects(missingFen, { message: 'Engine omitted updated FEN' });

  const invalidFen = client.positionAfter(START, 'e2e4');
  await tick();
  worker.emit('Fen: bad');
  await assert.rejects(invalidFen);

  await assert.rejects(client.positionAfter(START, 'bad'), {
    message: 'Expected a UCI move such as e2e4 or e7e8q',
  });
  client.dispose();
});

test('hasLegalMoves, bestReply and helper wrappers delegate to the engine methods', async () => {
  const { client } = await createClient();
  client.legalMoves = async (fen) => (fen === START ? ['e2e4'] : []);
  assert.equal(await client.hasLegalMoves(START), true);
  assert.equal(await client.hasLegalMoves(AFTER_E4), false);
  const called = [];
  client.analyze = async (fen, depth, options) => {
    called.push({ fen, depth, options });
    return { bestMove: 'e2e4' };
  };
  const signal = new AbortController().signal;
  assert.deepEqual(await client.bestReply(12, START, signal), { bestMove: 'e2e4' });
  assert.deepEqual(await client.analyzePosition(START, 20, { signal }), { bestMove: 'e2e4' });
  assert.equal(called[0].fen, START);
  assert.equal(called[0].depth, 12);
  assert.equal(called[0].options.signal, signal);
  assert.equal(called[0].options.timeoutMs, 15000);
  assert.equal(called[1].depth, 20);
  client.dispose();
});

test('reconcileReply resolves the matching legal move and rejects ambiguity', async () => {
  const { client } = await createClient();
  let legalCalls = 0;
  client.legalMoves = async () => {
    legalCalls += 1;
    return ['e2e4', 'd2d4'];
  };
  client.positionAfter = async (fen, mv) => applyUci(fen, mv);

  const same = await client.reconcileReply(START, START.replace(' w ', ' b '), 'w');
  assert.equal(same, null);
  assert.equal(legalCalls, 0);

  const afterE4 = await client.reconcileReply(START, AFTER_E4, 'w');
  assert.equal(afterE4, AFTER_E4);
  assert.equal(legalCalls, 1);

  const unknown = await client.reconcileReply(START, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w KQkq - 0 1', 'w');
  assert.equal(unknown, null);

  const blackAfter = applyUci(AFTER_E4, 'e7e5');
  const blackClient = (await createClient()).client;
  blackClient.legalMoves = async () => ['e7e5', 'd7d5'];
  blackClient.positionAfter = async (fen, mv) => applyUci(fen, mv);
  assert.equal(await blackClient.reconcileReply(AFTER_E4, blackAfter), blackAfter);

  const ambiguous = (await createClient()).client;
  ambiguous.legalMoves = async () => ['e2e4', 'e2e4'];
  ambiguous.positionAfter = async (fen, mv) => applyUci(fen, mv);
  assert.equal(await ambiguous.reconcileReply(START, AFTER_E4, 'w'), null);

  assert.ok(parseUci('e2e4').value === 'e2e4');
  client.dispose();
  blackClient.dispose();
  ambiguous.dispose();
});

test('evaluateCandidate caches positions and flips the opponent reply score', async () => {
  const { client } = await createClient();
  const best = {
    bestMove: 'e2e4',
    updatedFen: AFTER_E4,
    score: { kind: 'cp', value: 25 },
  };
  let positionCalls = 0;
  client.positionAfter = async (_fen, mv) => {
    positionCalls += 1;
    return `after:${mv}`;
  };
  const replies = [
    { score: { kind: 'cp', value: 30 } },
    { score: { kind: 'mate', value: 2 } },
    { score: { kind: 'mate', value: -2 } },
  ];
  const analyzeCalls = [];
  client.analyze = async (fen, depth, options) => {
    analyzeCalls.push({ fen, depth, options });
    return replies.shift();
  };

  const direct = await client.evaluateCandidate(START, 'e2e4', best, 12);
  assert.deepEqual(direct, { afterFen: AFTER_E4, score: { kind: 'cp', value: 25 } });
  assert.equal(positionCalls, 0);

  const cache = new Map();
  const signal = new AbortController().signal;
  const first = await client.evaluateCandidate(START, 'd2d4', best, 12, signal, cache);
  assert.deepEqual(first, { afterFen: 'after:d2d4', score: { kind: 'cp', value: -30 } });
  assert.equal(positionCalls, 1);
  assert.equal(cache.get('d2d4'), 'after:d2d4');
  assert.equal(analyzeCalls[0].fen, 'after:d2d4');
  assert.equal(analyzeCalls[0].depth, 11);
  assert.equal(analyzeCalls[0].options.signal, signal);
  assert.equal(analyzeCalls[0].options.timeoutMs, 15000);

  const second = await client.evaluateCandidate(START, 'd2d4', best, 2, signal, cache);
  assert.deepEqual(second, { afterFen: 'after:d2d4', score: { kind: 'mate', value: -2 } });
  assert.equal(positionCalls, 1);
  assert.equal(analyzeCalls[1].depth, 1);

  const third = await client.evaluateCandidate(START, 'd2d4', best, 12, signal, cache);
  assert.deepEqual(third, { afterFen: 'after:d2d4', score: { kind: 'mate', value: 3 } });
  client.dispose();
});

test('stop and dispose tolerate a closed worker', async () => {
  const { client, worker } = await readyClient();
  client.stop();
  assert.equal(worker.commands.at(-1), 'stop');
  client.dispose();
  client.stop();
  client.dispose();
  assert.equal(client.ready, false);
});
