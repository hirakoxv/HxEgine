import assert from 'node:assert/strict';
import test from 'node:test';

const storage = {
  store: {},
  getCalls: [],
  setCalls: [],
  failGet: false,
  failSet: false,
};

globalThis.chrome = {
  storage: {
    local: {
      async get(key) {
        storage.getCalls.push(key);
        if (storage.failGet) throw new Error('storage unavailable');
        return { [key]: storage.store[key] };
      },
      async set(value) {
        storage.setCalls.push(JSON.parse(JSON.stringify(value)));
        if (storage.failSet) throw new Error('disk full');
        Object.assign(storage.store, value);
      },
    },
  },
  tabs: {
    async query() {
      return [];
    },
    async sendMessage() {
      return { ok: true };
    },
  },
};

const { ExtensionRuntime, fail, isMate } = await import('../src/runtime.js');

function resetStorage() {
  storage.store = {};
  storage.getCalls.length = 0;
  storage.setCalls.length = 0;
  storage.failGet = false;
  storage.failSet = false;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('fail attaches a kind and isMate checks mate scores', () => {
  const error = fail('boom', 'input');
  assert.equal(error.message, 'boom');
  assert.equal(error.kind, 'input');
  assert.equal(fail('x').kind, 'error');
  assert.equal(isMate({ kind: 'mate', value: 2 }, 2), true);
  assert.equal(isMate({ kind: 'mate', value: 2 }, -2), false);
  assert.equal(isMate({ kind: 'cp', value: 2 }, 2), false);
  assert.equal(isMate(null, 2), false);
});

test('configure applies valid settings and status, rejecting invalid patches atomically', (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());

  assert.deepEqual(runtime.getSnapshot().status, 'Choose your color');
  assert.equal(runtime.configure({ color: 'w' }), true);
  assert.equal(runtime.color, 'w');
  assert.equal(runtime.status, 'Playing as White');
  assert.equal(runtime.settings.color, 'w');
  assert.equal(runtime.configure({ color: 'b' }), true);
  assert.equal(runtime.status, 'Playing as Black');
  assert.equal(runtime.configure({ color: null }), true);
  assert.equal(runtime.status, 'Choose your color');
  assert.equal(runtime.configure({ color: 'auto' }), true);
  assert.equal(runtime.settings.autoColor, true);
  assert.equal(runtime.color, null);
  assert.equal(runtime.status, 'Your color is found from the board when you press Play');

  assert.equal(runtime.configure({ depth: 3 }), false);
  assert.match(runtime.error, /Depth must be between 10 and 30/);
  assert.equal(runtime.settings.depth, 15);

  assert.equal(runtime.configure([]), false);
  assert.equal(runtime.error, 'Expected a settings object');
  assert.equal(runtime.configure(null), false);
  assert.equal(runtime.error, 'Expected a settings object');
  assert.equal(runtime.configure({ engine: 'magic' }), false);
  assert.equal(runtime.error, 'Expected stockfish or maia engine');
  assert.equal(runtime.settings.engine, 'stockfish');

  assert.equal(runtime.configure({ rating: 2000 }), true);
  assert.equal(runtime.tracker.targetElo, 2000);
  assert.equal(runtime.error, null);
});

test('configure resets game state on color restart and aborts running work', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  runtime.color = 'b';
  runtime.lastFen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  runtime.gameResult = '1-0';
  runtime.geometry = { board: { x: 0, y: 0, width: 10, height: 10 } };
  runtime.historyValid = true;
  runtime.liveReset = 3;
  runtime.live = { candidates: [{ mv: 'e2e4', probability: 50 }], orientation: 'w' };
  runtime.analysis = { bestMove: 'e2e4' };
  const started = deferred();
  const running = runtime._launch('play', async (id) => {
    started.resolve(id);
    await runtime._wait(5000, id);
  });
  const id = await started.promise;
  assert.equal(runtime.busy, true);
  assert.equal(runtime.generation, id);

  assert.equal(runtime.configure({ color: 'w' }), true);
  assert.ok(runtime.generation > id, 'generation bumps for restarts during play');
  await running;
  assert.equal(runtime.busy, false);
  assert.equal(runtime.status, 'Stopped');
  assert.equal(runtime.color, 'w');
  assert.equal(runtime.lastFen, '');
  assert.equal(runtime.gameResult, null);
  assert.equal(runtime.geometry, null);
  assert.equal(runtime.historyValid, false);
  assert.equal(runtime.liveReset, 4);
  assert.equal(runtime.live, null);
  assert.equal(runtime.analysis, null);
});

test('configure does not interrupt initialization or a busy initialization', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  const started = deferred();
  const release = deferred();
  const running = runtime._launch('initialize_engine', async (id) => {
    started.resolve(id);
    await release.promise;
    assert.equal(runtime.generation, id);
  });
  const id = await started.promise;
  assert.equal(runtime.configure({ depth: 20 }), true);
  assert.equal(runtime.generation, id, 'initialization keeps its generation');
  assert.equal(runtime.busy, true);
  release.resolve();
  await running;
  assert.equal(runtime.settings.depth, 20);
});

test('switching to Maia starts human setup and switching back cancels it', (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  let humanCalls = 0;
  runtime.initializeHuman = async () => {
    humanCalls += 1;
  };
  runtime._cancelHumanDownload = () => {
    runtime.cancelledDownload = true;
  };
  runtime.humanError = 'old error';

  assert.equal(runtime.configure({ engine: 'maia' }), true);
  assert.equal(runtime.settings.engine, 'maia');
  assert.equal(runtime.humanError, null);
  assert.equal(humanCalls, 1);

  runtime.humanError = 'maia failed';
  assert.equal(runtime.configure({ engine: 'stockfish' }), true);
  assert.equal(runtime.settings.engine, 'stockfish');
  assert.equal(runtime.cancelledDownload, true);
  assert.equal(runtime.humanError, null);
});

test('setArrows toggles arrow display, clears live state and persists', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  const seen = [];
  runtime.subscribe((snapshot) => seen.push(snapshot.show_arrows));
  runtime.live = { candidates: [{ mv: 'e2e4', probability: 50 }], orientation: 'w' };
  runtime.setArrows(false);
  assert.equal(runtime.settings.showArrows, false);
  assert.equal(runtime.live, null);
  assert.deepEqual(seen, [false]);
  assert.equal(runtime.getSnapshot().show_arrows, false);

  runtime.setArrows(true);
  assert.equal(runtime.settings.showArrows, true);
  assert.deepEqual(seen, [false, true]);

  await sleep(90);
  const saved = storage.setCalls.at(-1)['hxegine.settings.v1'];
  assert.equal(saved.showArrows, true);
  assert.equal(saved.patch.depth, 15);
});

test('stop bumps the generation, aborts work and sets Stopped status', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  const started = deferred();
  const running = runtime._launch('play', async (id) => {
    started.resolve(id);
    await runtime._wait(5000, id);
  });
  const id = await started.promise;
  runtime.autoMode = true;
  runtime.live = { candidates: [{ mv: 'e2e4', probability: 50 }], orientation: 'w' };
  runtime.stop();
  assert.equal(runtime.busy, true);
  assert.equal(runtime.status, 'Stopping...');
  assert.equal(runtime.autoMode, false);
  assert.equal(runtime.live, null);
  assert.equal(runtime.generation, id + 1);
  await running;
  assert.equal(runtime.busy, false);
  assert.equal(runtime.status, 'Stopped');
  assert.equal(runtime.operation, null);
  assert.ok(runtime.logs.some((line) => line.includes('Starting play generation')));

  runtime.stop();
  assert.equal(runtime.status, 'Stopped');
});

test('_launch rejects when closed or busy and surfaces task failures', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  const gate = deferred();
  const running = runtime._launch('play', async () => {
    await gate.promise;
  });
  await assert.rejects(runtime._launch('play', async () => {}), {
    message: 'A native operation is already running',
  });
  gate.resolve();
  await running;

  runtime.settings.engine = 'maia';
  const failing = await runtime._launch('initialize_human', async () => {
    throw new Error('model missing');
  });
  assert.equal(failing, undefined);
  assert.equal(runtime.busy, false);
  assert.equal(runtime.status, 'model missing');
  assert.equal(runtime.error, 'model missing');
  assert.equal(runtime.humanError, 'Maia could not start: model missing');
  assert.ok(runtime.logs.some((line) => line.includes('initialize_human generation') && line.includes('failed: model missing')));

  runtime.humanError = null;
  await runtime._launch('initialize_human', async (id) => {
    runtime.generation += 1;
    throw fail('Stopped', 'stopped');
  });
  assert.equal(runtime.status, 'Stopped');
  assert.equal(runtime.humanError, 'Maia setup was stopped.');

  runtime.settings.engine = 'stockfish';
  runtime.humanError = null;
  await runtime._launch('play', async (id) => {
    runtime.generation += 1;
    throw new Error('late failure');
  });
  assert.equal(runtime.status, 'Stopped');
  assert.equal(runtime.error, null);

  runtime.closed = true;
  await assert.rejects(runtime._launch('play', async () => {}), {
    message: 'Session is closed',
  });
});

test('cloneFailure preserves typed errors and maps aborts to stopped', () => {
  const runtime = new ExtensionRuntime();
  const abort = new Error('cancelled');
  abort.name = 'AbortError';
  const stopped = runtime.cloneFailure(abort);
  assert.equal(stopped.kind, 'stopped');
  assert.equal(stopped.message, 'Stopped');

  const typed = fail('bad geometry', 'geometry');
  assert.equal(runtime.cloneFailure(typed), typed);

  const plain = runtime.cloneFailure(new Error('boom'), 'input', 'Move failed: ');
  assert.equal(plain.kind, 'input');
  assert.equal(plain.message, 'Move failed: boom');
});

test('_findColor detects and applies color changes, detections and fallbacks', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  let boxes = [];
  runtime._rawObserve = async () => ({ boxes });

  await assert.rejects(runtime._findColor(runtime.generation, null), {
    message: "Couldn't tell your color from the board. Choose White or Black instead",
  });
  assert.equal(await runtime._findColor(runtime.generation, 'b'), 'b');

  runtime.settings.manualColor = 'w';
  runtime.color = 'b';
  runtime.lastFen = '4k3/8/8/8/8/8/8/4K3 b - - 0 1';
  runtime.gameResult = '0-1';
  runtime.geometry = { board: {} };
  runtime.historyValid = true;
  runtime.analysis = { bestMove: 'e7e5' };
  const emitted = [];
  runtime.subscribe((snapshot) => emitted.push(snapshot.color));
  const color = await runtime._findColor(runtime.generation, 'b');
  assert.equal(color, 'w');
  assert.equal(runtime.color, 'w');
  assert.equal(runtime.status, 'Playing as White (found from the board)');
  assert.equal(runtime.lastFen, '');
  assert.equal(runtime.gameResult, null);
  assert.equal(runtime.geometry, null);
  assert.equal(runtime.historyValid, false);
  assert.equal(runtime.analysis, null);
  assert.ok(runtime.logs.some((line) => line.includes('The board now shows the other side; starting a new game')));
  assert.ok(runtime.logs.some((line) => line.includes('Detected color w from the board')));
  assert.ok(emitted.length >= 1);

  runtime.settings.manualColor = 'w';
  runtime.color = null;
  const staleId = runtime.generation;
  runtime._rawObserve = async () => {
    runtime.generation += 1;
    return { boxes: [] };
  };
  assert.equal(await runtime._findColor(staleId, null), null);
  assert.equal(runtime.color, null);

  runtime._rawObserve = async () => ({ boxes: [] });
  runtime.settings.manualColor = 'b';
  runtime.color = 'w';
  assert.equal(await runtime._findColor(runtime.generation - 1, 'w'), null);
  assert.equal(runtime.color, 'w');
});

test('start loads saved settings, tolerates bad entries and logs storage failures', async (t) => {
  resetStorage();
  storage.store['hxegine.settings.v1'] = {
    patch: {
      depth: 22,
      arrow_style: 'dashed',
      mode: 'click',
      arrow_style_invalid: 1,
    },
    showArrows: false,
  };
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  runtime.engineReady = true;
  await runtime.start();
  assert.equal(runtime.settings.depth, 22);
  assert.equal(runtime.settings.arrowStyle, 'dashed');
  assert.equal(runtime.settings.mode, 'click');
  assert.equal(runtime.settings.showArrows, false);
  assert.equal(runtime.settings.rating, 1500);
  assert.equal(runtime._started, true);

  resetStorage();
  storage.store['hxegine.settings.v1'] = { patch: { depth: 0, rating: 2100 }, showArrows: 'yes' };
  const second = new ExtensionRuntime();
  t.after(() => second.close());
  second.engineReady = true;
  await second.start();
  assert.equal(second.settings.depth, 15);
  assert.equal(second.settings.rating, 2100);
  assert.equal(second.settings.showArrows, true);
  assert.ok(second.logs.some((line) => line.includes('Ignored saved setting depth')));

  storage.failGet = true;
  const third = new ExtensionRuntime();
  t.after(() => third.close());
  third.engineReady = true;
  await third.start();
  assert.equal(third.settings.rating, 1500);
  assert.ok(third.logs.some((line) => line.includes('Could not read saved settings: storage unavailable')));
});

test('diagnostics mirrors the native structure with calibration and manual fields', (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  runtime.engineReady = true;
  runtime.stats.verified_moves = 2;
  runtime.stats.think_total_ms = 900;
  runtime.stats.think_moves = 3;
  runtime.stats.detection_retries = 1;
  runtime.stats.detection_failures = 4;
  runtime.stats.capture_losses = 5;
  runtime.lastFen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  runtime.lastReadFen = '4k3/8/8/8/8/8/8/4K3 b - - 0 1';
  runtime.lastDetectionError = 'board not found';
  runtime.settings.manualBoard = [0.1, 0.2, 0.3, 0.4];
  runtime.settings.manualColor = 'w';
  runtime.settings.manualFen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  runtime.lastCalibration = {
    width: 1920,
    height: 1080,
    board: { x: 10, y: 20, width: 800, height: 800, class_id: 12, confidence: 0.9 },
    boxes: [
      { x: 10, y: 20, width: 800, height: 800, class_id: 12, confidence: 0.9, extra: 'drop' },
      { x: 11, y: 22, width: 50, height: 50, class_id: 1, confidence: 0.7 },
    ],
    capturedAt: Date.now() - 250,
  };

  const report = runtime.diagnostics();
  assert.equal(report.engine.ready, true);
  assert.equal(report.engine.kind, 'stockfish');
  assert.equal(report.engine.depth, 15);
  assert.equal(report.stats.verified_moves, 2);
  assert.equal(report.stats.average_think_ms, 300);
  assert.equal(report.stats.detection_retries, 1);
  assert.equal(report.stats.detection_failures, 4);
  assert.equal(report.stats.capture_losses, 5);
  assert.equal(report.capture.ready, false);
  assert.equal(report.capture.width, 1920);
  assert.equal(report.capture.height, 1080);
  assert.ok(report.capture.age_ms >= 250);
  assert.equal(report.calibration.width, 1920);
  assert.equal(report.calibration.height, 1080);
  assert.ok(report.calibration.captured_age_ms >= 250);
  assert.equal(report.calibration.fen, runtime.lastReadFen);
  assert.equal(report.calibration.error, 'board not found');
  assert.deepEqual(report.calibration.board, { x: 10, y: 20, width: 800, height: 800 });
  assert.deepEqual(report.calibration.boxes, [
    { x: 10, y: 20, width: 800, height: 800, class_id: 12, confidence: 0.9 },
    { x: 11, y: 22, width: 50, height: 50, class_id: 1, confidence: 0.7 },
  ]);
  assert.equal(report.human.ready, false);
  assert.equal(report.human.missing, false);
  assert.equal(report.human.bytes, 42524681);
  assert.equal(report.manual.manual_board[0], 0.1);
  assert.equal(report.manual.manual_color, 'w');
  assert.equal(report.manual.manual_fen, runtime.settings.manualFen);
  assert.ok(Array.isArray(report.logs));
  assert.ok(report.system.cpu_cores >= 0);

  runtime.stats.think_moves = 0;
  runtime.lastCalibration = null;
  const empty = runtime.diagnostics();
  assert.equal(empty.stats.average_think_ms, null);
  assert.equal(empty.capture.width, 0);
  assert.equal(empty.capture.age_ms, null);
  assert.equal(empty.calibration.fen, runtime.lastReadFen);
  assert.equal(empty.calibration.board, undefined);
});

test('close stops the session once, disposes resources and rejects pending ML requests', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  let disposed = 0;
  runtime._engine = { dispose: () => (disposed += 1), stop: () => {} };
  let terminated = 0;
  runtime._mlWorker = { terminate: () => (terminated += 1), onmessage: null, onerror: null, postMessage: () => {} };
  const pending = runtime._mlRequest('ping');
  const rejected = assert.rejects(pending, { message: 'Session is closed' });
  runtime._started = true;
  let notified = 0;
  runtime.subscribe(() => (notified += 1));

  runtime.close();
  assert.equal(runtime.closed, true);
  assert.equal(disposed, 1);
  assert.equal(terminated, 1);
  assert.equal(runtime._mlWorker, null);
  assert.equal(runtime._mlPending.size, 0);
  assert.equal(notified, 1, 'stop emits before the session closes');
  await rejected;
  runtime.close();
  assert.equal(disposed, 1);

  assert.equal(runtime.configure({ color: 'w' }), false);
  assert.equal(runtime.error, 'Session is closed');
  runtime.stop();
  assert.equal(runtime.status, 'Stopped');
});

test('getSnapshot exposes settings, status and nested schema fields', (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  t.after(() => runtime.close());
  runtime.configure({ depth: 18, rating: 1700, humanize: true, color: 'w' });
  const snapshot = runtime.getSnapshot();
  assert.equal(snapshot.depth, 18);
  assert.equal(snapshot.rating, 1700);
  assert.equal(snapshot.color, 'w');
  assert.equal(snapshot.humanize, true);
  assert.equal(snapshot.engine, 'stockfish');
  assert.equal(snapshot.auto_color, false);
  assert.equal(snapshot.show_arrows, true);
  assert.equal(snapshot.busy, false);
  assert.equal(snapshot.operation, null);
  assert.equal(snapshot.status, 'Playing as White');
  assert.equal(snapshot.game_result, null);
  assert.equal(snapshot.engine_ready, false);
  assert.equal(snapshot.capture_ready, false);
  assert.equal(snapshot.automation_ready, false);
  assert.equal(snapshot.confirmed_fen, null);
  assert.equal(snapshot.auto_mode, false);
  assert.equal(snapshot.auto_available, false);
  assert.equal(snapshot.error, null);
  assert.equal(snapshot.download, null);
  assert.equal(snapshot.human.ready, false);
  assert.equal(snapshot.human.sha256, '07f9eb965fa4c07aa5311d55f4173efa30dca13daed721ac25d1e5f3c3c3d352');
  assert.equal(snapshot.performance.moves, 0);
  assert.equal(snapshot.live, null);
  assert.equal(snapshot.analysis, null);
});

test('initializeCapture falls back to DOM board observation when getDisplayMedia is unavailable', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalQuery = globalThis.chrome.tabs.query;
  const originalSend = globalThis.chrome.tabs.sendMessage;
  const calls = [];
  const boardRect = { left: 100, top: 50, width: 800, height: 800 };
  const pieces = [
    { piece: 'k', col: 4, row: 0 },
    { piece: 'p', col: 6, row: 1 },
    { piece: 'p', col: 7, row: 1 },
    { piece: 'P', col: 0, row: 6 },
    { piece: 'P', col: 1, row: 6 },
    { piece: 'K', col: 4, row: 7 },
  ];
  t.after(() => {
    runtime.close();
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    globalThis.chrome.tabs.query = originalQuery;
    globalThis.chrome.tabs.sendMessage = originalSend;
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: undefined,
      userAgent: 'Mobile Chromium',
      platform: 'Android',
      hardwareConcurrency: 4,
    },
    configurable: true,
  });
  globalThis.chrome.tabs.query = async () => [
    { id: 7, active: true, url: 'https://www.chess.com/game/live/1' },
  ];
  globalThis.chrome.tabs.sendMessage = async (tabId, message) => {
    calls.push({ tabId, message: JSON.parse(JSON.stringify(message)) });
    if (message.type === 'observeBoard') {
      return {
        ok: true,
        site: 'chess.com',
        href: 'https://www.chess.com/game/live/1',
        board: {
          rect: boardRect,
          boardTag: 'wc-chess-board',
          boardClass: 'board',
          boardId: 'board-single',
          flipped: false,
          site: 'chess.com',
        },
        pieces,
        orientation: 'w',
        viewport: { width: 1200, height: 900 },
      };
    }
    return { ok: true };
  };

  runtime.settings.manualBoard = [0.1, 0.2, 0.5, 0.5];
  await runtime.initializeCapture();
  assert.equal(runtime.captureReady, true);
  assert.equal(runtime.captureMode, 'dom');
  assert.equal(runtime.status, 'Ready to play');
  assert.equal(runtime.error, null);
  assert.equal(runtime._mlWorker, null, 'DOM mode does not load the screen detector');
  assert.ok(calls.some((call) => call.tabId === 7 && call.message.type === 'observeBoard'));
  assert.equal(runtime.lastCalibration.width, 1200);
  assert.equal(runtime.lastCalibration.height, 900);
  assert.deepEqual(runtime.lastCalibration.board, {
    x: 100,
    y: 50,
    width: 800,
    height: 800,
    confidence: 1,
    class_id: 12,
  });

  const snapshot = runtime.getSnapshot();
  assert.equal(snapshot.capture_ready, true);
  assert.equal(snapshot.automation_ready, true);
  assert.equal(snapshot.capture_mode, 'dom');

  const observed = await runtime._observeOnce('w', runtime.generation, true);
  assert.equal(observed.fen, '4k3/6pp/8/8/8/8/PP6/4K3 w - - 0 1');
  assert.deepEqual(observed.geometry, { x: 100, y: 50, squareSize: 100 });
  assert.deepEqual(observed.source, { x: 0, y: 0, width: 1200, height: 900 });
  assert.equal(runtime.lastReadFen, observed.fen);

  const color = await runtime._findColor(runtime.generation, null);
  assert.equal(color, 'w');
  assert.equal(runtime.color, 'w');
  assert.equal(runtime.status, 'Playing as White (found from the board)');

  const report = runtime.diagnostics();
  assert.equal(report.capture.ready, true);
  assert.equal(report.capture.mode, 'dom');
  assert.deepEqual(report.calibration.board, { x: 100, y: 50, width: 800, height: 800 });
  assert.equal(report.calibration.fen, observed.fen);
  await assert.rejects(runtime.previewFrame(), {
    message: 'Board is read from the page DOM; no screen capture frame is available',
  });
});

test('DOM board observation reports a clear error when no supported tab is open', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  const originalQuery = globalThis.chrome.tabs.query;
  t.after(() => {
    runtime.close();
    globalThis.chrome.tabs.query = originalQuery;
  });
  globalThis.chrome.tabs.query = async () => [];
  runtime._captureMode = 'dom';
  runtime.captureReady = true;
  await assert.rejects(runtime._observeOnce('w', runtime.generation, true), {
    message: /No supported chess tab is open/,
    kind: 'detection',
  });
});

test('DOM orientation normalizes flipped boards to FEN and resolves sparse color', async (t) => {
  resetStorage();
  const runtime = new ExtensionRuntime();
  const originalQuery = globalThis.chrome.tabs.query;
  const originalSend = globalThis.chrome.tabs.sendMessage;
  t.after(() => {
    runtime.close();
    globalThis.chrome.tabs.query = originalQuery;
    globalThis.chrome.tabs.sendMessage = originalSend;
  });
  globalThis.chrome.tabs.query = async () => [
    { id: 9, active: true, url: 'https://lichess.org/abcdefgh' },
  ];
  globalThis.chrome.tabs.sendMessage = async (_tabId, message) => {
    if (message.type === 'observeBoard') {
      return {
        ok: true,
        site: 'lichess.org',
        board: {
          rect: { left: 20, top: 30, width: 800, height: 800 },
          boardTag: 'cg-board',
          boardClass: 'cg-board',
          boardId: 'cg-board',
          flipped: true,
          site: 'lichess.org',
        },
        pieces: [
          { piece: 'K', col: 3, row: 0 },
          { piece: 'P', col: 3, row: 1 },
          { piece: 'p', col: 3, row: 6 },
          { piece: 'k', col: 3, row: 7 },
        ],
        orientation: 'b',
        viewport: { width: 1024, height: 768 },
      };
    }
    return { ok: true };
  };
  runtime._captureMode = 'dom';

  const black = await runtime._observeOnce('b', runtime.generation, true);
  assert.equal(black.fen, '4k3/4p3/8/8/8/8/4P3/4K3 b - - 0 1');

  // A white-side FEN request keeps the placement correct and only sets the requested side.
  const white = await runtime._observeOnce('w', runtime.generation, true);
  assert.equal(white.fen, '4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1');

  // Orientation is enough to detect the bottom side even with too few pieces for bottomColor.
  const color = await runtime._findColor(runtime.generation, null);
  assert.equal(color, 'b');
  assert.equal(runtime.color, 'b');

  // DOM geometry checks tolerate mobile viewport shifts because content reads the live DOM rect.
  runtime._assertGeometry(
    { source: { x: 0, y: 0, width: 1024, height: 768 }, geometry: { x: 20, y: 30, squareSize: 100 } },
    { source: { x: 0, y: 0, width: 1024, height: 700 }, geometry: { x: 20, y: 0, squareSize: 100 } },
  );
});
