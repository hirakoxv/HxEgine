// Dashboard session runtime: engine, capture, detection, moves, live arrows and diagnostics.
// The control flow mirrors native/runtime/src/{session,controller}.rs inside a visible page,
// where timers are not throttled and getDisplayMedia can be requested from a user gesture.
import {
  AUTO_MODE_POLL_INTERVAL,
  DEFAULT_SETTINGS,
  FEN_RETRY_DELAY,
  LIVE_DEPTH_CAP,
  LIVE_INTERVAL_MS,
  MAIA_CHECK_DEPTH,
  MAX_CONSECUTIVE_FAILURES,
  MAX_FEN_EXTRACTION_RETRIES,
  MIN_MOVE_INTERVAL,
  MODEL_FILE,
  MODEL_SHA256,
  MODEL_SIZE,
  MODEL_URL,
  MULTIPV,
  OPPONENT_MOVE_SETTLE_DELAY,
  applyConfigure,
  parseVocabulary,
  snapshotSettings,
} from './shared/config.js';
import {
  LiveTracker,
  bottomColor,
  calibrateBoxes,
  didCastlingMove,
  didMyPieceMove,
  fenSide,
  fenToList,
  isTwoSquareKingMove,
  parseUci,
  placement,
  readBoard,
  restrictAnalysisRights,
  rookMoveFor,
  sameCaptureSource,
  sameGeometry,
  updateFenCastlingRights,
} from './shared/chess.js';
import {
  HumanTracker,
  chooseHumanMove,
  positionComplexity,
  thinkSeconds,
  winProbability,
} from './shared/human.js';
import { StockfishClient } from './engine.js';

const api = globalThis.chrome ?? globalThis.browser;
const STORAGE_KEY = 'hxegine.settings.v1';
const MODEL_CACHE = 'hxegine-models-v1';
const LOG_LIMIT = 600;
const SITE_TABS = [
  'https://*.chess.com/*',
  'https://lichess.org/*',
  'https://*.chess24.com/*',
  'https://*.chess.org/*',
];
const CHESSBOARD_CLASS_ID = 12;
const PIECE_CLASS_IDS = {
  p: 0,
  r: 1,
  n: 2,
  b: 3,
  q: 4,
  k: 5,
  P: 6,
  R: 7,
  N: 8,
  B: 9,
  Q: 10,
  K: 11,
};

export function fail(message, kind = 'error') {
  const error = new Error(message);
  error.kind = kind;
  return error;
}

export function isMate(score, value) {
  return Boolean(score && score.kind === 'mate' && score.value === value);
}

function scoreValue(score) {
  if (!score) return 0;
  if (score.kind === 'cp') return score.value;
  return score.value > 0 ? 100000 - score.value : -100000 - score.value;
}

function settingsPatch(settings) {
  return {
    engine: settings.engine,
    rating: settings.rating,
    depth: settings.depth,
    delay: settings.delay,
    mode: settings.mode,
    kingside: settings.kingside,
    queenside: settings.queenside,
    manual_board: settings.manualBoard,
    manual_color: settings.manualColor,
    manual_fen: settings.manualFen,
    arrow_color: settings.arrowColor,
    arrow_thickness: settings.arrowThickness,
    arrow_opacity: settings.arrowOpacity,
    arrow_style: settings.arrowStyle,
    arrow_count: settings.arrowCount,
    humanize: settings.humanize,
    human_delay_min: settings.humanDelayMin,
    human_delay_max: settings.humanDelayMax,
    human_pause_chance: settings.humanPauseChance,
    human_variation: settings.humanVariation,
    elo_guard: settings.eloGuard,
    time_control: settings.timeControl,
    streak_guard: settings.streakGuard,
    rest_after_games: settings.restAfterGames,
    rest_seconds: settings.restSeconds,
    color: settings.autoColor ? 'auto' : settings.color,
  };
}

function candidateJson(candidate, index) {
  return {
    move: candidate.mv ?? candidate.move ?? '',
    score: candidate.score ?? null,
    probability: candidate.probability ?? 0,
    _index: index,
  };
}

function liveJson(live) {
  if (!live) return null;
  const candidates = live.candidates.slice(0, MULTIPV).map((c, i) => {
    const json = candidateJson(c, i);
    delete json._index;
    return json;
  });
  return {
    fen: live.fen,
    orientation: live.orientation,
    depth: live.depth,
    score: live.score ?? null,
    candidates,
    source: { ...live.source },
    board: {
      x: live.geometry.x,
      y: live.geometry.y,
      width: live.geometry.squareSize * 8,
      height: live.geometry.squareSize * 8,
    },
  };
}

function analyzeJson(analysis) {
  if (!analysis) return null;
  return {
    best_move: analysis.bestMove ?? null,
    updated_fen: analysis.updatedFen ?? null,
    depth: analysis.depth ?? 0,
    score: analysis.score ?? null,
    stopped: Boolean(analysis.stopped),
    candidates: (analysis.candidates ?? []).slice(0, MULTIPV).map((c) => ({
      move: c.mv ?? c.move ?? '',
      score: c.score ?? null,
      probability: c.probability ?? 0,
    })),
  };
}

function sha256Hex(buffer) {
  return crypto.subtle.digest('SHA-256', buffer).then((digest) =>
    [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitAbortable(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

function isPlayError(error, kind) {
  return Boolean(error && error.kind === kind);
}

function withFenSide(fen, color) {
  const fields = String(fen).trim().split(/\s+/);
  fields[1] = color;
  return fields.join(' ');
}

function convertDetectedBoard(value) {
  if (!value) return null;
  const board = value.board ?? value;
  return {
    fen: board.fen,
    geometry: board.geometry,
    boxes: value.boxes ?? [],
    width: value.width,
    height: value.height,
  };
}

export class ExtensionRuntime {
  constructor() {
    this.settings = { ...DEFAULT_SETTINGS };
    this.color = null;
    this.engineReady = false;
    this.captureReady = false;
    this._captureMode = null;
    this.busy = false;
    this.operation = null;
    this.status = 'Choose your color';
    this.gameResult = null;
    this.error = null;
    this.download = null;
    this.autoMode = false;
    this.live = null;
    this.analysis = null;
    this.humanReady = false;
    this.humanMissing = false;
    this.humanError = null;
    this.maiaDownload = null;
    this.lastReadFen = null;
    this.lastDetectionError = null;
    this.stats = {
      verified_moves: 0,
      detection_retries: 0,
      detection_failures: 0,
      capture_losses: 0,
      think_total_ms: 0,
      think_moves: 0,
    };
    this.generation = 0;
    this.liveReset = 0;
    this.closed = false;
    this.historyValid = false;
    this.inputInFlight = false;
    this.lastFen = '';
    this.geometry = null;
    this.confirmedSource = null;
    this.thinkStarted = null;
    this.gamesSinceBreak = 0;
    this.tracker = new HumanTracker(this.settings.rating);
    this.listeners = new Set();
    this.logs = [];
    this._logSeq = 0;
    this._mlWorker = null;
    this._mlId = 0;
    this._mlPending = new Map();
    this._engine = null;
    this._stream = null;
    this._video = null;
    this._captureCanvas = null;
    this._captureCleanup = false;
    this._opAbort = null;
    this._liveToken = null;
    this._liveTracker = new LiveTracker();
    this._humanDownloadAbort = null;
    this._storageTimer = null;
    this.lastCalibration = null;
    this._started = false;
    this._contentTabId = undefined;
    this._contentArrowKey = '';
    this._contentArrowQueue = Promise.resolve();
  }

  get engine() {
    return this._ensureEngine();
  }

  get captureMode() {
    return this._captureMode;
  }

  // ---------------------------------------------------------------------------
  // Public presentation surface

  getSnapshot() {
    const settings = this.settings;
    const s = snapshotSettings(settings);
    const performance = this.tracker.snapshot(s, settings.rating);
    const human = {
      ready: this.humanReady,
      missing: this.humanMissing,
      url: MODEL_URL,
      sha256: MODEL_SHA256,
      size: MODEL_SIZE,
      error: this.humanError,
      download: this.maiaDownload ? { ...this.maiaDownload } : null,
    };
    return {
      ...s,
      engine: settings.engine,
      rating: settings.rating,
      color: this.color,
      auto_color: settings.autoColor,
      show_arrows: settings.showArrows,
      busy: this.busy,
      operation: this.operation,
      status: this.status,
      game_result: this.gameResult,
      engine_ready: this.engineReady,
      capture_ready: this.captureReady,
      automation_ready: this.captureReady,
      capture_mode: this._captureMode,
      confirmed_fen: this.lastFen ? this.lastFen : null,
      auto_mode: this.autoMode,
      auto_available: this._autoAvailable(),
      generation: this.generation,
      error: this.error,
      download: this.download ? { ...this.download } : null,
      human,
      performance,
      live: liveJson(this.live),
      analysis: analyzeJson(this.analysis),
    };
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    const snapshot = this.getSnapshot();
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot);
      } catch (error) {
        console.error('HxEgine listener failed', error);
      }
    }
    if (this._started && !this.closed) this._syncContentArrows();
  }

  log(level, message) {
    const line = `${new Date().toISOString()} [${level}] ${message}`;
    this.logs.push(line);
    if (this.logs.length > LOG_LIMIT) this.logs.splice(0, this.logs.length - LOG_LIMIT);
    if (level === 'error' || level === 'warn') console[level === 'warn' ? 'warn' : 'error'](line);
  }

  recentLogs() {
    return [...this.logs];
  }

  // ---------------------------------------------------------------------------
  // Persistence and setup

  async start() {
    if (this._started) return;
    this._started = true;
    await this._loadSettings();
    this.tracker.reset(this.settings.rating);
    this.emit();
    this._ensureLiveLoop();
    if (!this.engineReady) void this.initializeEngine();
  }

  async _loadSettings() {
    let stored = null;
    try {
      const result = await api.storage.local.get(STORAGE_KEY);
      stored = result?.[STORAGE_KEY] ?? null;
    } catch (error) {
      this.log('warn', `Could not read saved settings: ${error?.message ?? error}`);
    }
    if (stored && typeof stored === 'object') {
      try {
        const patch = stored.patch && typeof stored.patch === 'object' ? stored.patch : null;
        if (patch) {
          let loaded = { ...DEFAULT_SETTINGS };
          for (const [key, value] of Object.entries(patch)) {
            try {
              loaded = applyConfigure(loaded, { [key]: value });
            } catch (error) {
              this.log('warn', `Ignored saved setting ${key}: ${error?.message ?? error}`);
            }
          }
          if (typeof stored.showArrows === 'boolean') loaded.showArrows = stored.showArrows;
          this.settings = loaded;
        }
      } catch (error) {
        this.log('warn', `Could not restore settings: ${error?.message ?? error}`);
      }
    }
    this.color = this.settings.color;
  }

  _persist() {
    if (this._storageTimer) clearTimeout(this._storageTimer);
    this._storageTimer = setTimeout(() => {
      this._storageTimer = null;
      const value = { patch: settingsPatch(this.settings), showArrows: this.settings.showArrows };
      api.storage.local.set({ [STORAGE_KEY]: value }).catch((error) => {
        this.log('warn', `Could not save settings: ${error?.message ?? error}`);
      });
    }, 60);
  }

  _ensureEngine() {
    if (this._engine) return this._engine;
    const workerUrl = new URL('./vendor/stockfish/stockfish-19-lite-single.js', import.meta.url).href;
    this._engine = new StockfishClient(workerUrl, {
      onLog: (line) => {
        if (!line.startsWith('info depth') && !line.startsWith('info string')) {
          this.log('engine', line);
        }
      },
    });
    return this._engine;
  }

  _ensureMlWorker() {
    if (this._mlWorker) return this._mlWorker;
    const worker = new Worker(new URL('./ml-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const { id, ok, result, error } = event.data ?? {};
      const pending = this._mlPending.get(id);
      if (!pending) return;
      this._mlPending.delete(id);
      if (ok) pending.resolve(result);
      else pending.reject(new Error(error ?? 'Machine-learning worker failed'));
    };
    worker.onerror = (event) => {
      const message = event.message || 'Machine-learning worker failed to start';
      this.log('error', message);
      for (const pending of this._mlPending.values()) pending.reject(new Error(message));
      this._mlPending.clear();
      this._mlWorker = null;
    };
    this._mlWorker = worker;
    return worker;
  }

  _mlRequest(type, payload = {}, transfer = []) {
    const worker = this._ensureMlWorker();
    const id = ++this._mlId;
    return new Promise((resolve, reject) => {
      this._mlPending.set(id, { resolve, reject });
      worker.postMessage({ id, type, ...payload }, transfer);
    });
  }

  async _initializeEngineTask(id) {
    this.status = 'Initializing Stockfish...';
    this.engineReady = false;
    this.emit();
    try {
      const engine = this._ensureEngine();
      this.status = 'Preparing Stockfish';
      this.emit();
      await engine.init();
    } catch (error) {
      if (this.generation !== id) return;
      throw fail(`Engine startup failed: ${error?.message ?? error}`);
    }
    if (this.generation !== id) return;
    this.engineReady = true;
    this.status = 'Stockfish ready';
    this.emit();
  }

  async initializeEngine() {
    try {
      await this._launch('initialize_engine', (id) => this._initializeEngineTask(id));
    } catch (error) {
      this._reportCommandError(error);
    }
  }

  _screenCaptureSupported() {
    return Boolean(globalThis.navigator?.mediaDevices?.getDisplayMedia);
  }

  async initializeCapture() {
    try {
      if (this._screenCaptureSupported()) {
        await this._launch('initialize_capture', (id) => this._initializeCaptureTask(id));
      } else {
        await this._launch('initialize_capture', (id) => this._initializeDomTask(id));
      }
    } catch (error) {
      this._reportCommandError(error);
    }
  }

  async initialize() {
    // getDisplayMedia needs the click's transient activation, so capture is requested first.
    if (!this.captureReady) {
      await this.initializeCapture();
      if (!this.captureReady) return;
    }
    if (!this.engineReady) await this.initializeEngine();
  }

  async _initializeCaptureTask(id) {
    this._captureMode = 'screen';
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw fail('Screen capture is unavailable in this browser');
    }
    // getDisplayMedia runs before any await so the click's transient activation is still valid.
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 10 } },
        audio: false,
      });
    } catch (error) {
      if (error?.name === 'NotAllowedError') throw fail('Screen sharing was cancelled');
      throw fail(`Could not start screen capture: ${error?.message ?? error}`);
    }
    if (this.generation !== id) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.captureReady = false;
    this.live = null;
    this.status = 'Initializing board detection...';
    this.emit();
    try {
      await this._mlRequest('init');
      this._cleanupCapture();
      this._stream = stream;
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.style.cssText =
        'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;opacity:0;pointer-events:none;';
      video.srcObject = stream;
      document.body.appendChild(video);
      this._video = video;
      const track = stream.getVideoTracks()[0];
      if (!track) throw fail('Screen capture returned no video track');
      track.onended = () => {
        if (this._stream === stream) this._captureLost('Screen sharing stopped');
      };
      video.srcObject = stream;
      await video.play().catch(() => {});
      const deadline = Date.now() + 5000;
      while (video.videoWidth <= 0 && Date.now() < deadline) {
        if (this.generation !== id) return;
        await sleep(40);
      }
      if (video.videoWidth <= 0) throw fail('Screen capture produced no frames');
      if (this.generation !== id) return;
      const first = await this._grabFrame();
      if (this.generation !== id) return;
      this.captureReady = true;
      this.status = 'Ready to play';
      this._previewInitialFrame(first);
      this.log('info', `Screen capture ready: ${first.width}x${first.height}`);
    } catch (error) {
      for (const t of stream.getTracks()) t.stop();
      this._cleanupCapture();
      throw error;
    }
  }

  async _initializeDomTask(id) {
    this._captureMode = 'dom';
    this.captureReady = false;
    this.live = null;
    this.status = 'Checking chess board...';
    this.emit();
    try {
      const raw = await this._rawObserve(id, false);
      if (this.generation !== id) return;
      const board = raw.boxes.find((box) => box.class_id === CHESSBOARD_CLASS_ID);
      if (!board) throw fail('Chessboard was not found on the active chess tab', 'detection');
      const readable = this._readBoard(raw, 'w', raw.boxes, {
        ...this.settings,
        manualBoard: null,
      });
      if (!readable) {
        throw fail('Chessboard pieces could not be read on the active chess tab', 'detection');
      }
      this.captureReady = true;
      this.status = 'Ready to play';
      this.lastDetectionError = null;
      this.log('info', `Board observation ready from ${raw.site ?? 'chess page'} DOM`);
    } catch (error) {
      this.captureReady = false;
      this.lastDetectionError = error?.message ?? String(error);
      throw error;
    }
  }

  _cleanupCapture() {
    this._captureCleanup = true;
    if (this._video) {
      try {
        this._video.pause();
        this._video.srcObject = null;
        this._video.remove();
      } catch {
        // Element already removed.
      }
      this._video = null;
    }
    if (this._stream) {
      for (const track of this._stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Track already ended.
        }
      }
      this._stream = null;
    }
    this._captureCanvas = null;
    this._captureCleanup = false;
  }

  _captureLost(reason) {
    if (this._captureCleanup) return;
    this.stats.capture_losses += 1;
    this.log('warn', `Capture lost: ${reason}`);
    this.stop();
    this.captureReady = false;
    this.historyValid = false;
    this.live = null;
    this.status = 'Capture stopped; reconnect to continue';
    this.error = String(reason).slice(0, 512);
    this._cleanupCapture();
    this.emit();
  }

  async _grabFrame() {
    const video = this._video;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) {
      throw fail('Screen capture is not ready');
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!this._captureCanvas) this._captureCanvas = document.createElement('canvas');
    const canvas = this._captureCanvas;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, 0, 0, width, height);
    const capturedAt = Date.now();
    const image = context.getImageData(0, 0, width, height);
    return { width, height, rgba: new Uint8Array(image.data.buffer), capturedAt };
  }

  _previewInitialFrame(frame) {
    if (!this.lastCalibration) {
      this.lastCalibration = {
        width: frame.width,
        height: frame.height,
        board: null,
        boxes: [],
        capturedAt: frame.capturedAt,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Maia model cache and download

  async _readModelCache() {
    if (!globalThis.caches) return null;
    let cache;
    try {
      cache = await caches.open(MODEL_CACHE);
      const response = await cache.match(MODEL_URL);
      if (!response) return null;
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== MODEL_SIZE) {
        this.log('warn', `Cached Maia model size mismatch (${buffer.byteLength})`);
        await cache.delete(MODEL_URL);
        return null;
      }
      const hash = await sha256Hex(buffer);
      if (hash !== MODEL_SHA256) {
        this.log('warn', 'Cached Maia model failed its checksum and was removed');
        await cache.delete(MODEL_URL);
        return null;
      }
      return buffer;
    } catch (error) {
      this.log('warn', `Could not read Maia cache: ${error?.message ?? error}`);
      return null;
    }
  }

  async _writeModelCache(buffer) {
    if (!globalThis.caches) throw fail('This browser cannot cache the Maia model');
    const cache = await caches.open(MODEL_CACHE);
    await cache.put(
      MODEL_URL,
      new Response(buffer, {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buffer.byteLength) },
      }),
    );
  }

  async _initializeHumanTask(id) {
    this.status = 'Checking Maia model...';
    this.humanMissing = false;
    this.emit();
    const buffer = await this._readModelCache();
    if (this.generation !== id) return;
    if (!buffer) {
      this.humanReady = false;
      this.humanMissing = true;
      this.status = 'Maia needs a one-time download';
      this.emit();
      return;
    }
    this.status = 'Checking Maia model...';
    this.emit();
    await this._mlRequest('loadMaia', { model: buffer }, [buffer]);
    if (this.generation !== id) return;
    this.humanReady = true;
    this.humanMissing = false;
    this.humanError = null;
    this.status = 'Maia ready';
    this.emit();
  }

  async initializeHuman() {
    try {
      await this._launch('initialize_human', (id) => this._initializeHumanTask(id));
      if (
        this.humanMissing &&
        this.settings.engine === 'maia' &&
        !this.maiaDownload &&
        !this.humanError
      ) {
        void this.downloadMaia();
      }
    } catch (error) {
      this._reportCommandError(error);
    }
  }

  async downloadMaia() {
    if (this.maiaDownload) return;
    const controller = new AbortController();
    this._humanDownloadAbort = controller;
    const started = Date.now();
    this.maiaDownload = {
      downloaded: 0,
      total: MODEL_SIZE,
      bytesPerSecond: 0,
      progress: 0,
      error: null,
    };
    this.emit();
    try {
      const response = await fetch(MODEL_URL, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (!response.body) throw new Error('download has no body');
      const reader = response.body.getReader();
      const chunks = [];
      let downloaded = 0;
      let lastEmit = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        chunks.push(value);
        downloaded += value.byteLength;
        if (downloaded > MODEL_SIZE + 1024 * 1024) throw new Error('download exceeded expected size');
        const now = Date.now();
        if (now - lastEmit > 120) {
          lastEmit = now;
          const seconds = Math.max(0.001, (now - started) / 1000);
          this.maiaDownload = {
            downloaded,
            total: MODEL_SIZE,
            bytesPerSecond: Math.round(downloaded / seconds),
            progress: Math.min(1, downloaded / MODEL_SIZE),
            error: null,
          };
          this.emit();
        }
      }
      if (downloaded !== MODEL_SIZE) throw new Error('download ended early');
      const bytes = new Uint8Array(downloaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const hash = await sha256Hex(bytes.buffer);
      if (hash !== MODEL_SHA256) throw new Error('download failed its checksum');
      await this._writeModelCache(bytes.buffer);
      this.log('info', `Maia model downloaded and verified (${downloaded} bytes)`);
      this.maiaDownload = null;
      this.humanError = null;
      this._humanDownloadAbort = null;
      this.emit();
      if (this.settings.engine === 'maia') await this.initializeHuman();
    } catch (error) {
      const aborted = error?.name === 'AbortError';
      this.log(aborted ? 'info' : 'warn', `Maia download failed: ${error?.message ?? error}`);
      if (aborted) {
        this.maiaDownload = null;
        this._humanDownloadAbort = null;
        this.emit();
        return;
      }
      const failedCheck = String(error?.message ?? '').includes('checksum');
      this.humanError = failedCheck
        ? 'The Maia download did not pass its check.'
        : 'Maia download failed. Check your connection.';
      this.maiaDownload = {
        downloaded: this.maiaDownload?.downloaded ?? 0,
        total: MODEL_SIZE,
        bytesPerSecond: 0,
        progress: this.maiaDownload?.progress ?? 0,
        error: this.humanError,
      };
      this._humanDownloadAbort = null;
      this.emit();
    }
  }

  retryHuman() {
    if (this.settings.engine !== 'maia') return;
    if (this.humanReady) return;
    this.humanError = null;
    if (this.maiaDownload?.error) {
      this.maiaDownload = null;
      void this.downloadMaia();
      return;
    }
    if (this.humanMissing) {
      this.maiaDownload = null;
      void this.downloadMaia();
      return;
    }
    void this.initializeHuman();
  }

  _cancelHumanDownload() {
    if (this._humanDownloadAbort) {
      this._humanDownloadAbort.abort();
      this._humanDownloadAbort = null;
    }
    this.maiaDownload = null;
    this.humanError = null;
  }

  async _unloadMaia() {
    if (!this._mlWorker) return;
    try {
      await this._mlRequest('unloadMaia');
    } catch (error) {
      this.log('warn', `Could not unload Maia: ${error?.message ?? error}`);
    }
    this.humanReady = false;
    this.humanMissing = false;
  }

  _unloadUnusedMaia() {
    if (this.settings.engine === 'maia') return;
    if (!this.humanReady && !this.humanMissing) return;
    this.humanReady = false;
    this.humanMissing = false;
    if (!this.busy) {
      if (this._mlWorker) {
        this._mlRequest('unloadMaia').catch(() => {});
      }
    }
  }

  async previewFrame() {
    if (this._captureMode === 'dom') {
      throw fail('Board is read from the page DOM; no screen capture frame is available');
    }
    if (!this.captureReady) throw fail('Screen capture is not ready');
    const frame = await this._grabFrame();
    let boxes = [];
    try {
      const raw = await this._capturePositions(false);
      boxes = raw.boxes;
    } catch (error) {
      this.log('warn', `Preview detection failed: ${error?.message ?? error}`);
    }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 960 / frame.width);
    canvas.width = Math.max(1, Math.round(frame.width * scale));
    canvas.height = Math.max(1, Math.round(frame.height * scale));
    const rgb = new Uint8ClampedArray(frame.width * frame.height * 4);
    for (let i = 0; i < frame.rgba.length; i += 4) {
      rgb[i] = frame.rgba[i];
      rgb[i + 1] = frame.rgba[i + 1];
      rgb[i + 2] = frame.rgba[i + 2];
      rgb[i + 3] = 255;
    }
    const temp = document.createElement('canvas');
    temp.width = frame.width;
    temp.height = frame.height;
    temp.getContext('2d').putImageData(new ImageData(rgb, frame.width, frame.height), 0, 0);
    canvas.getContext('2d').drawImage(temp, 0, 0, canvas.width, canvas.height);
    const calibrated = calibrateBoxes(boxes, this.settings, frame.width, frame.height);
    this.lastCalibration = {
      width: frame.width,
      height: frame.height,
      boxes: calibrated,
      board: calibrated.find((b) => b.class_id === 12) ?? null,
      capturedAt: frame.capturedAt,
    };
    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.82),
      width: frame.width,
      height: frame.height,
      boxes: calibrated,
      capturedAt: frame.capturedAt,
    };
  }

  diagnostics() {
    const calibration = this.lastCalibration;
    return {
      system: {
        os: navigator.userAgentData?.platform || navigator.platform || 'Browser',
        architecture: navigator.userAgent,
        cpu_brand: navigator.vendor || 'Unknown',
        cpu_cores: navigator.hardwareConcurrency || 0,
      },
      engine: { ready: this.engineReady, kind: this.settings.engine, depth: this.settings.depth },
      stats: {
        verified_moves: this.stats.verified_moves,
        average_think_ms:
          this.stats.think_moves > 0
            ? this.stats.think_total_ms / this.stats.think_moves
            : null,
        detection_retries: this.stats.detection_retries,
        detection_failures: this.stats.detection_failures,
        capture_losses: this.stats.capture_losses,
      },
      capture: {
        ready: this.captureReady,
        mode: this._captureMode,
        width: calibration?.width ?? 0,
        height: calibration?.height ?? 0,
        age_ms: calibration ? Date.now() - calibration.capturedAt : null,
      },
      calibration: calibration
        ? {
            width: calibration.width,
            height: calibration.height,
            captured_age_ms: Date.now() - calibration.capturedAt,
            fen: this.lastReadFen,
            error: this.lastDetectionError,
            board: calibration.board
              ? {
                  x: calibration.board.x,
                  y: calibration.board.y,
                  width: calibration.board.width,
                  height: calibration.board.height,
                }
              : null,
            boxes: (calibration.boxes ?? []).map((box) => ({
              x: box.x,
              y: box.y,
              width: box.width,
              height: box.height,
              class_id: box.class_id,
              confidence: box.confidence,
            })),
          }
        : { fen: this.lastReadFen, error: this.lastDetectionError },
      human: {
        ready: this.humanReady,
        missing: this.humanMissing,
        bytes: MODEL_FILE ? MODEL_SIZE : 0,
        sha256: MODEL_SHA256,
      },
      manual: {
        manual_board: this.settings.manualBoard,
        manual_color: this.settings.manualColor,
        manual_fen: this.settings.manualFen,
      },
      logs: this.recentLogs(),
    };
  }

  _reportCommandError(error) {
    const message = error?.message ?? String(error);
    this.error = message;
    if (!this.busy) this.log('warn', message);
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Commands and configuration

  async initializeEngineCommand() {
    return this.initializeEngine();
  }

  configure(args) {
    try {
      if (this.closed) throw fail('Session is closed');
      const before = { ...this.settings };
      const oldColor = this.color;
      const next = applyConfigure(before, args);
      const startsOver = Object.prototype.hasOwnProperty.call(args, 'color');
      const nextColor = startsOver ? next.color : oldColor;
      const colorChanged = nextColor !== oldColor;
      const engineChanged = next.engine !== before.engine;
      const ratingChanged = next.rating !== before.rating;
      const otherChanged =
        JSON.stringify({ ...next, color: null, autoColor: false }) !==
        JSON.stringify({ ...before, color: null, autoColor: false });
      const changed = startsOver || engineChanged || ratingChanged || otherChanged;
      const initializing = Boolean(this.operation && this.operation.startsWith('initialize'));

      if (changed) {
        this.autoMode = false;
        if (this.inputInFlight) this.historyValid = false;
        if (!initializing) {
          this.generation += 1;
          if (this._opAbort) this._opAbort.abort();
          this._engine?.stop();
          this._interruptLive();
        }
        this.analysis = null;
        this.live = null;
      }
      if (startsOver) {
        this.liveReset += 1;
        this.live = null;
      }
      if (colorChanged) {
        this.gameResult = null;
        this.lastFen = '';
        this.geometry = null;
        this.historyValid = false;
        this.confirmedSource = null;
      }
      this.settings = next;
      if (startsOver) {
        this.color = nextColor;
      }
      if (ratingChanged || colorChanged) this.tracker.reset(next.rating);
      if (engineChanged && next.engine === 'stockfish') {
        this._cancelHumanDownload();
        this.humanError = null;
      }
      if (engineChanged && next.engine === 'maia') this.humanError = null;
      this._unloadUnusedMaia();
      this.error = null;
      this._syncCastling();
      if (!this.busy) {
        if (this.color === 'w') this.status = 'Playing as White';
        else if (this.color === 'b') this.status = 'Playing as Black';
        else if (this.settings.autoColor) this.status = 'Your color is found from the board when you press Play';
        else this.status = 'Choose your color';
      }
      if (engineChanged && next.engine === 'maia' && !initializing) {
        // The setup runs only when idle; otherwise completion of the active operation retries.
        if (!this.busy) {
          this._persist();
          this.emit();
          void this.initializeHuman();
          return true;
        }
      }
      if (!this.busy && !initializing) this._ensureLiveLoop();
      this._persist();
      this.emit();
      return true;
    } catch (error) {
      this._reportCommandError(error);
      return false;
    }
  }

  _syncCastling() {
    if (!this.color || !this.lastFen) return;
    const rights = this.lastFen.trim().split(/\s+/)[2] ?? '-';
    const [king, queen] = this.color === 'w' ? ['K', 'Q'] : ['k', 'q'];
    if (!rights.includes(king)) this.settings.kingside = false;
    if (!rights.includes(queen)) this.settings.queenside = false;
  }

  setArrows(enabled) {
    this.settings.showArrows = Boolean(enabled);
    if (!this.settings.showArrows) {
      this.live = null;
      this._interruptLive();
    } else if (!this.busy) {
      this._ensureLiveLoop();
    }
    this._persist();
    this.emit();
  }

  stop() {
    if (this.closed) return;
    this.generation += 1;
    this.autoMode = false;
    this.live = null;
    if (this.inputInFlight) this.historyValid = false;
    this.status = this.busy ? 'Stopping...' : 'Stopped';
    if (this._opAbort) this._opAbort.abort();
    this._interruptLive();
    try {
      this._engine?.stop();
    } catch {
      // Engine not running.
    }
    if (!this.busy) this._ensureLiveLoop();
    this.emit();
  }

  _precheck() {
    if (!this.engineReady || !this.captureReady) {
      throw fail('Initialize the engine and board capture first');
    }
    if (this.gameResult !== null) {
      throw fail('This game is over. Choose New game to play again');
    }
    if (this.color === null && !this.settings.autoColor) throw fail('Choose your color first');
    if (this.settings.engine === 'maia' && !this.humanReady) {
      throw fail("Maia isn't set up yet. Switch to Maia again to finish setup");
    }
  }

  _autoAvailable() {
    return (
      this.gameResult === null &&
      this.engineReady &&
      this.captureReady &&
      (this.color !== null || this.settings.autoColor)
    );
  }

  _canStartAuto() {
    return this._autoAvailable() && !this.busy && !this.autoMode;
  }

  async play() {
    try {
      if (this.busy) throw fail('A native operation is already running');
      this._precheck();
      await this._launch('play', (id) => this._runMoves(false, id));
    } catch (error) {
      this._reportCommandError(error);
    }
  }

  async startAuto() {
    try {
      if (this.busy) throw fail('A native operation is already running');
      this._precheck();
      await this._launch('auto', (id) => this._runMoves(true, id));
    } catch (error) {
      this._reportCommandError(error);
    }
  }

  async setAuto(enabled) {
    if (enabled) {
      if (!this._canStartAuto()) return;
      await this.startAuto();
    } else if (this.autoMode || (this.busy && this.operation === 'auto')) {
      this.stop();
    }
  }

  close() {
    if (this.closed) return;
    this.stop();
    this.closed = true;
    this._syncContentArrows();
    this._interruptLive();
    this._cleanupCapture();
    this._cancelHumanDownload();
    try {
      this._engine?.dispose();
    } catch {
      // Engine already gone.
    }
    if (this._mlWorker) {
      this._mlWorker.terminate();
      this._mlWorker = null;
    }
    for (const pending of this._mlPending.values()) pending.reject(fail('Session is closed'));
    this._mlPending.clear();
    this.listeners.clear();
    if (this._storageTimer) clearTimeout(this._storageTimer);
  }

  async _launch(operation, task) {
    if (this.closed) throw fail('Session is closed');
    if (this.busy) throw fail('A native operation is already running');
    this.busy = true;
    this.autoMode = operation === 'auto';
    this.inputInFlight = false;
    this.operation = operation;
    this.error = null;
    this.download = null;
    this.live = null;
    this._interruptLive();
    const id = ++this.generation;
    this._opAbort = new AbortController();
    this.log('info', `Starting ${operation} generation ${id}`);
    this.emit();
    let failure = null;
    try {
      await task(id);
    } catch (error) {
      failure = error;
    }
    this._unloadUnusedMaia();
    if (this.generation === id) {
      if (failure) {
        if (failure.kind === 'stopped') {
          this.status = 'Stopped';
          if (
            operation === 'initialize_human' &&
            this.settings.engine === 'maia' &&
            !this.humanMissing
          ) {
            this.humanError = 'Maia setup was stopped.';
          }
        } else {
          const message = failure?.message ?? String(failure);
          this.status = message;
          this.error = message;
          if (operation === 'initialize_human' && this.settings.engine === 'maia') {
            this.humanError = `Maia could not start: ${message}`;
          }
          this.log('error', `${operation} generation ${id} failed: ${message}`);
        }
      }
    } else {
      this.status = 'Stopped';
      if (
        operation === 'initialize_human' &&
        this.settings.engine === 'maia' &&
        !this.humanReady &&
        !this.humanMissing
      ) {
        this.humanError = 'Maia setup was stopped.';
      }
    }
    this.live = null;
    this.busy = false;
    this.thinkStarted = null;
    this.autoMode = false;
    if (this.inputInFlight) {
      this.historyValid = false;
      this.inputInFlight = false;
    }
    this.operation = null;
    this._opAbort = null;
    this.log('info', `${operation} generation ${id} ended: ${this.status}`);
    const retryHuman =
      this.settings.engine === 'maia' &&
      !this.humanReady &&
      !this.humanMissing &&
      !this.humanError &&
      !this.maiaDownload &&
      !this.closed &&
      operation !== 'initialize_human';
    this.emit();
    this._ensureLiveLoop();
    if (retryHuman) {
      // Retry loading a model that was freed while an operation held the worker.
      void this.initializeHuman();
    }
  }

  cloneFailure(error, fallbackKind = 'error', prefix = '') {
    if (error?.name === 'AbortError') return fail('Stopped', 'stopped');
    if (error?.kind === 'stopped') return error;
    if (error?.kind && ['detection', 'geometry', 'position', 'stale', 'engine', 'input', 'verification', 'history', 'opponent'].includes(error.kind)) {
      return error;
    }
    const message = `${prefix}${error?.message ?? String(error)}`;
    return fail(message, fallbackKind);
  }

  _check(id) {
    if (this.closed || this.generation !== id) throw fail('Stopped', 'stopped');
  }

  async _wait(ms, id) {
    const deadline = Date.now() + Math.max(0, ms);
    for (;;) {
      this._check(id);
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      await sleep(Math.min(25, remaining));
    }
  }

  // ---------------------------------------------------------------------------
  // Detection and observation

  _domOrientation(raw) {
    if (this._captureMode !== 'dom') return null;
    return raw?.orientation === 'w' || raw?.orientation === 'b' ? raw.orientation : null;
  }

  _readBoard(raw, player, boxes, settings) {
    const display = this._domOrientation(raw);
    const board = readBoard(display ?? player, boxes, settings);
    if (!board || !display || display === player) return board;
    return { ...board, fen: withFenSide(board.fen, player) };
  }

  _sameSource(a, b) {
    return this._captureMode === 'dom' || sameCaptureSource(a, b);
  }

  _calibrateRaw(raw, settings = this.settings) {
    const effective =
      this._captureMode === 'dom' ? { ...settings, manualBoard: null } : settings;
    return calibrateBoxes(raw.boxes, effective, raw.source.width, raw.source.height);
  }

  async _domPositions() {
    let response;
    try {
      response = await this._contentMessage({ type: 'observeBoard' });
    } catch (error) {
      throw fail(error?.message ?? String(error), 'detection');
    }
    if (!response?.board) {
      throw fail('Chessboard was not found on the active chess tab', 'detection');
    }
    const rect = response.board.rect;
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) {
      throw fail('Chessboard has no visible area on the active chess tab', 'detection');
    }
    const viewport = response.viewport ?? {};
    const width =
      Number(viewport.width) > 0 ? Math.round(Number(viewport.width)) : Math.ceil(rect.left + rect.width);
    const height =
      Number(viewport.height) > 0 ? Math.round(Number(viewport.height)) : Math.ceil(rect.top + rect.height);
    const squareSize = rect.width / 8;
    const boxes = [
      {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        confidence: 1,
        class_id: CHESSBOARD_CLASS_ID,
      },
    ];
    const pieceSize = squareSize * 0.9;
    for (const item of response.pieces ?? []) {
      const classId = PIECE_CLASS_IDS[item?.piece];
      if (classId === undefined) continue;
      const col = Number(item.col);
      const row = Number(item.row);
      if (!Number.isInteger(col) || !Number.isInteger(row)) continue;
      if (col < 0 || col > 7 || row < 0 || row > 7) continue;
      const cx = rect.left + (col + 0.5) * squareSize;
      const cy = rect.top + (row + 0.5) * squareSize;
      boxes.push({
        x: cx - pieceSize / 2,
        y: cy - pieceSize / 2,
        width: pieceSize,
        height: pieceSize,
        confidence: 1,
        class_id: classId,
      });
    }
    return {
      boxes,
      source: { x: 0, y: 0, width, height },
      capturedAt: Date.now(),
      site: response.site ?? null,
      orientation: response.orientation ?? null,
    };
  }

  async _capturePositions(refined) {
    if (this._captureMode === 'dom') return this._domPositions();
    if (!this.captureReady) throw fail('Screen capture is not ready');
    const frame = await this._grabFrame();
    let result;
    try {
      result = await this._mlRequest(
        'detect',
        { width: frame.width, height: frame.height, rgba: frame.rgba.buffer, refined },
        [frame.rgba.buffer],
      );
    } catch (error) {
      throw fail(`Detection model failed: ${error?.message ?? error}`);
    }
    return {
      boxes: result.boxes ?? [],
      source: { x: 0, y: 0, width: frame.width, height: frame.height },
      capturedAt: frame.capturedAt,
    };
  }

  _recordCalibration(raw, calibrated) {
    this.lastCalibration = {
      width: raw.source.width,
      height: raw.source.height,
      boxes: calibrated,
      board: calibrated.find((b) => b.class_id === 12) ?? null,
      capturedAt: raw.capturedAt,
    };
  }

  async _observeOnce(color, id, refined = true) {
    let raw;
    try {
      raw = await this._capturePositions(refined);
    } catch (error) {
      if (error?.kind === 'stopped') throw error;
      if (this._captureMode === 'dom' || !this.settings.manualFen) throw error;
      const frame = await this._grabFrame();
      raw = {
        boxes: [],
        source: { x: 0, y: 0, width: frame.width, height: frame.height },
        capturedAt: frame.capturedAt,
      };
    }
    this._check(id);
    const calibrated = this._calibrateRaw(raw);
    this._recordCalibration(raw, calibrated);
    const board = this._readBoard(raw, color, calibrated, this.settings);
    if (!board) {
      throw fail('Chessboard detection failed after refined search; check board size and visibility');
    }
    this.lastReadFen = board.fen;
    this.lastDetectionError = null;
    return {
      fen: board.fen,
      geometry: board.geometry,
      source: raw.source,
      capturedAt: raw.capturedAt,
      boxes: calibrated,
    };
  }

  async _observe(color, id) {
    let last = 'No board observation';
    for (let attempt = 0; attempt < MAX_FEN_EXTRACTION_RETRIES; attempt += 1) {
      this._check(id);
      try {
        return await this._observeOnce(color, id, true);
      } catch (error) {
        if (error?.kind === 'stopped') throw error;
        last = error?.message ?? String(error);
      }
      if (attempt + 1 < MAX_FEN_EXTRACTION_RETRIES) {
        this.stats.detection_retries += 1;
        this.log('info', `Detection retry: ${last}`);
        await this._wait(FEN_RETRY_DELAY * 1000, id);
      }
    }
    this._check(id);
    this.stats.detection_failures += 1;
    this.lastDetectionError = last;
    this.log('warn', `Board detection failed: ${last}`);
    throw fail(`Board detection failed: ${last}`, 'detection');
  }

  async _rawObserve(id, refined = false) {
    let raw;
    try {
      raw = await this._capturePositions(refined);
    } catch (error) {
      if (error?.kind === 'stopped') throw error;
      throw fail(error?.message ?? String(error), 'detection');
    }
    this._check(id);
    const boxes = this._calibrateRaw(raw);
    this._recordCalibration(raw, boxes);
    return { ...raw, boxes };
  }

  // ---------------------------------------------------------------------------
  // Engine/human search helpers

  async _engineAnalyze(fen, depth, id, { onProgress, timeoutMs = 60000 } = {}) {
    try {
      return await this.engine.analyze(fen, depth, {
        signal: this._opAbort?.signal,
        timeoutMs,
        onProgress,
      });
    } catch (error) {
      throw this.cloneFailure(error, 'engine', 'Engine error: ');
    }
  }

  async _engineLegalMoves(fen, id) {
    this._check(id);
    try {
      return await this.engine.legalMoves(fen);
    } catch (error) {
      throw this.cloneFailure(error, 'engine', 'Engine error: ');
    }
  }

  async _enginePositionAfter(fen, uci, id) {
    this._check(id);
    try {
      return await this.engine.positionAfter(fen, uci);
    } catch (error) {
      throw this.cloneFailure(error, 'engine', 'Engine error: ');
    }
  }

  async _engineHasLegalMoves(fen, id) {
    return (await this._engineLegalMoves(fen, id)).length > 0;
  }

  async _engineReconcile(before, observed, id) {
    this._check(id);
    try {
      return await this.engine.reconcileReply(before, observed);
    } catch (error) {
      throw this.cloneFailure(error, 'engine', 'Engine error: ');
    }
  }

  async _analyzeStockfish(fen, settings, id, progress) {
    const signal = this._opAbort?.signal;
    return this._engineAnalyze(fen, settings.depth, id, {
      timeoutMs: 60000,
      onProgress: (depth, score, candidates) => {
        progress({ type: 'analysis', depth, score });
        if (candidates.length > 0) {
          progress({
            type: 'live',
            live: {
              fen,
              geometry: this._analysisGeometry,
              source: this._analysisSource,
              orientation: this.color,
              depth,
              score,
              candidates: candidates.map((c) => ({ ...c })),
            },
          });
        }
      },
    });
  }

  async _analyzeHuman(fen, settings, id, progress) {
    const legal = await this._engineLegalMoves(fen, id);
    let best = await this._engineAnalyze(fen, MAIA_CHECK_DEPTH, id, {
      timeoutMs: 30000,
      onProgress: (depth, score) => progress({ type: 'analysis', depth, score }),
    });
    this._check(id);
    const complexity = positionComplexity(fen, legal.length, best.score, best.candidates);
    const pressure = this.tracker.pressure(settings.timeControl);
    const clockPressure = Math.round(Math.min(1, Math.max(0, pressure)) * 100);
    best.complexity = complexity;
    best.clockPressure = clockPressure;
    if (legal.length === 0 || !best.bestMove) return best;
    if (!this.humanReady) throw fail("Maia isn't set up yet. Switch to Maia again to finish setup", 'engine');
    let prediction;
    try {
      prediction = await this._mlRequest('maia', {
        fen,
        legal,
        rating: settings.rating,
        opponent: settings.rating,
      });
    } catch (error) {
      throw fail(`Maia error: ${error?.message ?? error}`, 'engine');
    }
    this._check(id);
    const odds = prediction.odds.map(([mv, p]) => [mv, Math.fround(p)]);
    const effectiveElo = this.tracker.effectiveElo(
      settings.rating,
      settings.eloGuard,
      settings.streakGuard,
    );
    const snapshot = snapshotSettings(settings);
    const cache = new Map();
    const result = await chooseHumanMove({
      fen,
      odds,
      best,
      rating: settings.rating,
      effectiveElo,
      complexity,
      clockPressure,
      snapshot,
      random: Math.random,
      evaluateMove: async (position, mv) => {
        this._check(id);
        try {
          return await this.engine.evaluateCandidate(
            position,
            mv,
            best,
            MAIA_CHECK_DEPTH,
            this._opAbort?.signal,
            cache,
          );
        } catch (error) {
          throw this.cloneFailure(error, 'engine', 'Engine error: ');
        }
      },
    });
    this._check(id);
    if (result.record) {
      this.tracker.recordMove(
        settings.rating,
        result.record.bestValue,
        result.record.chosenValue,
        result.record.rank,
        result.record.complexity,
        snapshot,
      );
    }
    if (result.report) this.log('info', result.report);
    return result.analysis;
  }

  // ---------------------------------------------------------------------------
  // Session state helpers

  _knownPosition() {
    if (!this.historyValid || !this.lastFen || !this.geometry) return null;
    return { fen: this.lastFen, geometry: this.geometry, source: this.confirmedSource };
  }

  _confirm(position) {
    this.lastFen = position.fen;
    this.geometry = position.geometry;
    this.confirmedSource = position.source;
    this.historyValid = true;
    this.inputInFlight = false;
    this._syncCastling();
  }

  _finishGame(score) {
    if (this.gameResult === null) this.gamesSinceBreak += 1;
    if (this.gameResult === null) {
      if (isMate(score, 0) || isMate(score, 1)) this.gameResult = 'checkmate';
      else if (score?.kind === 'cp') this.gameResult = 'stalemate';
      else this.gameResult = 'game_over';
    }
    this.autoMode = false;
    this.status =
      this.gameResult === 'checkmate'
        ? 'Checkmate!'
        : this.gameResult === 'stalemate'
          ? 'Draw by stalemate'
          : 'Game over';
  }

  _played(outcome) {
    const position = outcome.confirmedFen
      ? { fen: outcome.confirmedFen, geometry: outcome.geometry, source: outcome.source }
      : null;
    if (position) {
      this._confirm(position);
      this.stats.verified_moves += 1;
      const value = outcome.analysis?.bestMove ?? '';
      this.status =
        this.settings.engine === 'maia'
          ? `Move Played: ${value}`
          : `Best Move: ${value}\nMove Played: ${value}`;
      if (isMate(outcome.analysis?.score, 1)) {
        if (this.gameResult === null) this.gamesSinceBreak += 1;
        this.gameResult = 'checkmate';
        this.status = `Checkmate!\nMove played: ${value}`;
      }
    } else {
      this.historyValid = false;
      this._finishGame(outcome.analysis?.score ?? this.analysis?.score ?? null);
    }
    this.analysis = outcome.analysis;
  }

  _moveFailed(error) {
    if (
      this.inputInFlight ||
      ['geometry', 'position', 'history'].includes(error?.kind)
    ) {
      this.historyValid = false;
    }
  }

  _progress(id, targetDepth, event) {
    if (this.generation !== id) return;
    switch (event.type) {
      case 'status':
        if (event.text === 'Analyzing board...') this.thinkStarted = Date.now();
        if (event.text.startsWith('Waiting') || event.text.startsWith("Checking for your opponent")) {
          this.live = null;
        }
        this.status = event.text;
        break;
      case 'dispatching':
        this.inputInFlight = true;
        this.status = 'Playing move...';
        break;
      case 'analysis':
        this.status =
          this.settings.engine === 'maia'
            ? 'Maia is choosing a move...'
            : `Processing... Depth ${event.depth}/${targetDepth}`;
        this.analysis = {
          bestMove: null,
          updatedFen: null,
          depth: event.depth,
          score: event.score ?? null,
          stopped: false,
          candidates: [],
          complexity: 0,
          clockPressure: 0,
        };
        break;
      case 'live':
        if (this.settings.showArrows) this.live = event.live;
        break;
      case 'candidate':
        if (this.thinkStarted != null) {
          this.stats.think_total_ms += Math.max(0, Date.now() - this.thinkStarted);
          this.stats.think_moves += 1;
        }
        this.thinkStarted = null;
        this.analysis = event.analysis;
        break;
      case 'observed':
        this._confirm(event.position);
        this.live = null;
        break;
      case 'played':
        this._played(event.outcome);
        this.live = null;
        break;
      case 'terminal':
        this.historyValid = false;
        this.live = null;
        this._finishGame(this.analysis?.score ?? null);
        break;
      default:
        break;
    }
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Move execution (controller.rs parity)

  _humanVariation(settings) {
    return settings.humanize ? Math.min(1, Math.max(0, settings.humanVariation)) : 1;
  }

  _assertGeometry(reference, current) {
    // DOM observations recompute the board rect and content clicks from the live DOM, so a
    // mobile browser bar shifting the viewport does not invalidate a move in flight.
    if (this._captureMode === 'dom') return;
    if (
      !sameCaptureSource(reference.source, current.source) ||
      !sameGeometry(reference.geometry, current.geometry)
    ) {
      throw fail('Board or capture geometry changed; rescan before playing', 'geometry');
    }
  }

  _assertFresh(capturedAt) {
    if (Date.now() - capturedAt > 3000) {
      throw fail('Board capture is too old to dispatch input; rescan', 'stale');
    }
  }

  _validateKnown(known, current) {
    this._assertGeometry(known, current);
    this._assertFresh(current.capturedAt);
  }

  async _humanDelay(settings, analysis, id) {
    const seconds = thinkSeconds(
      snapshotSettings(settings),
      analysis.complexity ?? 0,
      (analysis.clockPressure ?? 0) / 100,
      Math.random(),
      Math.random(),
    );
    if (seconds > 0) await this._wait(seconds * 1000, id);
  }

  async _siteTabs() {
    try {
      return (await api.tabs.query({ url: SITE_TABS })) ?? [];
    } catch (error) {
      throw fail(`Could not find a chess tab: ${error?.message ?? error}`, 'input');
    }
  }

  _selectSiteTab(tabs) {
    return (
      tabs.find((item) => item.active) ??
      tabs.find((item) => item.id === this._contentTabId) ??
      tabs[0]
    );
  }

  _syncContentArrows() {
    const live = this.settings.showArrows ? this.live : null;
    const look = {
      color: this.settings.arrowColor,
      thickness: this.settings.arrowThickness,
      opacity: this.settings.arrowOpacity,
      style: this.settings.arrowStyle,
      count: this.settings.arrowCount,
    };
    const hasArrows = Boolean(live && Array.isArray(live.candidates) && live.candidates.length > 0);
    const message = hasArrows
      ? {
          type: 'drawArrows',
          live: {
            candidates: live.candidates.map((c) => ({
              move: c.mv ?? c.move ?? '',
              probability: c.probability ?? 0,
            })),
            orientation: live.orientation,
          },
          look,
        }
      : { type: 'clearArrows' };
    const key = JSON.stringify(message);
    if (key === this._contentArrowKey) return;
    this._contentArrowKey = key;
    this._contentArrowQueue = this._contentArrowQueue
      .then(() => this._sendContentArrow(message))
      .catch((error) => this.log('warn', `Arrow sync failed: ${error?.message ?? error}`));
  }

  async _sendContentArrow(message) {
    if (!api?.tabs?.query || !api?.tabs?.sendMessage) return;
    let tabs;
    try {
      tabs = (await api.tabs.query({ url: SITE_TABS })) ?? [];
    } catch {
      return;
    }
    if (!tabs.length) return;
    if (message.type === 'clearArrows') {
      const id = this._contentTabId;
      if (id === undefined) return;
      const tab = tabs.find((item) => item.id === id);
      if (!tab) return;
      try {
        await api.tabs.sendMessage(tab.id, { channel: 'hxegine', ...message });
      } catch {
        // Tab navigated or content script is not loaded.
      }
      return;
    }
    const tab = this._selectSiteTab(tabs);
    if (!tab || tab.id === undefined) return;
    if (this._contentTabId !== undefined && this._contentTabId !== tab.id) {
      try {
        await api.tabs.sendMessage(this._contentTabId, { channel: 'hxegine', type: 'clearArrows' });
      } catch {
        // Previous tab is gone.
      }
    }
    this._contentTabId = tab.id;
    try {
      await api.tabs.sendMessage(tab.id, { channel: 'hxegine', ...message });
    } catch {
      // No content script on the selected tab.
    }
  }

  async _contentMessage(message) {
    const tabs = await this._siteTabs();
    if (!tabs || tabs.length === 0) {
      throw fail(
        'No supported chess tab is open. Open a game on chess.com, lichess.org, chess24.com or chess.org',
        'input',
      );
    }
    const tab = this._selectSiteTab(tabs);
    if (tab.id === undefined) throw fail('Chess tab has no id', 'input');
    let response;
    try {
      response = await api.tabs.sendMessage(tab.id, { channel: 'hxegine', ...message });
    } catch (error) {
      throw fail(
        `Chess page is not reachable. Reload the game tab and try again (${error?.message ?? error})`,
        'input',
      );
    }
    if (!response?.ok) throw fail(response?.error ?? 'Chess page did not accept the move', 'input');
    this._contentTabId = tab.id;
    return response;
  }

  async _dispatchMove(observation, color, mv, mode, variation, id) {
    this._check(id);
    this._assertFresh(observation.capturedAt);
    const limit = 16 * Math.min(1, Math.max(0, variation));
    const response = await this._contentMessage({
      type: 'playMove',
      uci: mv.value,
      color,
      mode,
      variation,
      humanize: limit,
      autoPromote: false,
    });
    this._check(id);
    return response;
  }

  async _settle(mode, id) {
    await this._wait(mode === 'click' ? 400 : 100, id);
  }

  async _choosePromotion(piece, id) {
    this._check(id);
    const response = await this._contentMessage({ type: 'choosePromotion', piece });
    return Boolean(response?.chosen);
  }

  async _verify(reference, request, id) {
    const { color, expected, promotion, checkmate } = request;
    const timeout = 2000;
    const interval = promotion ? 300 : 200;
    const deadline = Date.now() + timeout;
    const iterations = Math.ceil(timeout / interval);
    let mateFrame = null;
    for (let i = 0; i < iterations; i += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await this._wait(Math.min(interval, remaining), id);
      this._check(id);
      let current = null;
      try {
        current = await this._observeOnce(color, id, true);
      } catch (error) {
        if (error?.kind === 'stopped') throw error;
        current = null;
      }
      this._check(id);
      if (current) {
        if (!this._sameSource(reference.source, current.source)) {
          throw fail('Board or capture geometry changed; rescan before playing', 'geometry');
        }
        this._assertFresh(current.capturedAt);
        let geometryError = null;
        try {
          this._assertGeometry(reference, current);
        } catch (error) {
          geometryError = error;
        }
        if (!geometryError && placement(current.fen) === placement(expected)) {
          return expected;
        }
        if (checkmate) {
          let actual;
          let wantedCells;
          try {
            actual = fenToList(current.fen);
            wantedCells = fenToList(expected);
          } catch (error) {
            throw fail(error?.message ?? String(error), 'detection');
          }
          const matches = actual.every((seen, index) => {
            const wanted = wantedCells[index];
            return (
              seen === wanted ||
              (seen === ' ' &&
                /[A-Za-z]/.test(wanted) &&
                (wanted === wanted.toUpperCase()) !== (color === 'w') &&
                wanted.toLowerCase() !== 'k')
            );
          });
          if (matches) {
            const visible = placement(current.fen);
            if (mateFrame === visible) return expected;
            mateFrame = visible;
            continue;
          }
        }
        mateFrame = null;
        if (geometryError) throw geometryError;
        if (placement(current.fen) !== placement(reference.fen)) {
          const reconciled = await this._engineReconcile(expected, current.fen, id);
          if (reconciled) return reconciled;
        }
      } else {
        mateFrame = null;
      }
    }
    this._check(id);
    throw fail('Move could not be verified; check the board before retrying', 'verification');
  }

  async _castle(reference, color, king, side, expected, mode, variation, id) {
    const rookMove = rookMoveFor(color, side === 'kingside');
    const rook = parseUci(rookMove);
    const deadline = Date.now() + 2000;
    let kingOnlySeen = false;
    let fallback = null;
    await this._wait(250, id);
    for (let i = 0; i < 10; i += 1) {
      this._check(id);
      if (Date.now() >= deadline) break;
      let current = null;
      try {
        current = await this._observeOnce(color, id, true);
      } catch (error) {
        if (error?.kind === 'stopped') throw error;
        current = null;
      }
      if (current) {
        this._assertGeometry(reference, current);
        this._assertFresh(current.capturedAt);
        if (placement(current.fen) === placement(expected)) return true;
        let cells;
        try {
          cells = fenToList(current.fen);
        } catch (error) {
          throw fail(error?.message ?? String(error), 'detection');
        }
        const rookChar = color === 'w' ? 'R' : 'r';
        let kingMoved;
        try {
          kingMoved = didMyPieceMove(color, reference.fen, current.fen, king);
        } catch (error) {
          throw fail(error?.message ?? String(error), 'detection');
        }
        if (kingMoved && cells[rook.from] === rookChar && cells[rook.to] === ' ') {
          fallback = kingOnlySeen ? current : null;
          kingOnlySeen = true;
        } else {
          kingOnlySeen = false;
          fallback = null;
        }
      } else {
        kingOnlySeen = false;
        fallback = null;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await this._wait(Math.min(200, remaining), id);
    }
    this._check(id);
    if (fallback) {
      await this._dispatchMove(fallback, color, rook, mode, variation, id);
      await this._settle(mode, id);
      return false;
    }
    throw fail('Move could not be verified; check the board before retrying', 'verification');
  }

  async _promote(reference, color, mv, expected, settings, id) {
    const variation = this._humanVariation(settings);
    const deadline = Date.now() + 1500;
    for (let i = 0; i < 10; i += 1) {
      this._check(id);
      if (Date.now() >= deadline) break;
      let raw = null;
      try {
        raw = await this._rawObserve(id, false);
      } catch (error) {
        if (error?.kind === 'stopped') throw error;
        raw = null;
      }
      this._check(id);
      if (raw) {
        this._assertFresh(raw.capturedAt);
        if (!this._sameSource(reference.source, raw.source)) {
          throw fail('Board or capture geometry changed; rescan before playing', 'geometry');
        }
        const board = raw.boxes.find((b) => b.class_id === 12);
        if (!board) {
          await this._wait(150, id);
          continue;
        }
        const geometry = { x: board.x, y: board.y, squareSize: board.width / 8 };
        if (this._captureMode !== 'dom' && !sameGeometry(reference.geometry, geometry)) {
          throw fail('Board or capture geometry changed; rescan before playing', 'geometry');
        }
        let current = null;
        try {
          current = this._readBoard(raw, color, raw.boxes, settings);
        } catch (error) {
          throw fail(error?.message ?? String(error), 'detection');
        }
        if (current) {
          this.lastReadFen = current.fen;
          this.lastDetectionError = null;
        }
        if (current && placement(current.fen) === placement(expected)) return true;
        if (Date.now() >= deadline) break;
        // The content script locates the four-piece promotion menu and taps the chosen piece.
        const chosen = await this._choosePromotion(mv.promotion, id);
        if (chosen) {
          await this._wait(100, id);
          return false;
        }
      }
      await this._wait(150, id);
    }
    return false;
  }

  async _waitForReply(known, settings, color, id, progress, keepWaiting) {
    let failures = 0;
    for (;;) {
      this._check(id);
      let observation;
      try {
        const current = await this._observe(color, id);
        this._validateKnown(known, current);
        if (placement(current.fen) === placement(known.fen)) {
          observation = { kind: 'none' };
        } else {
          await this._wait((OPPONENT_MOVE_SETTLE_DELAY + settings.delay) * 1000, id);
          const stable = await this._observe(color, id);
          this._validateKnown(known, stable);
          if (placement(current.fen) !== placement(stable.fen)) {
            throw fail('Board changed during analysis; analyze the new position', 'position');
          }
          const fen = await this._engineReconcile(known.fen, stable.fen, id);
          if (!fen) {
            throw fail('Board does not match one legal reply; resynchronize before Auto', 'history');
          }
          if (fenSide(fen) !== color) {
            throw fail('Board does not match one legal reply; resynchronize before Auto', 'history');
          }
          observation = {
            kind: 'reply',
            position: { fen, geometry: stable.geometry, source: stable.source },
          };
        }
      } catch (error) {
        if (error?.kind === 'stopped') throw error;
        if (['detection', 'history', 'position', 'geometry'].includes(error?.kind)) {
          failures += 1;
          if (failures >= MAX_CONSECUTIVE_FAILURES) throw error;
          this.log('info', `Waiting for opponent retry: ${error.message}`);
          await this._wait(200, id);
          continue;
        }
        throw error;
      }
      if (observation.kind === 'reply') return observation.position;
      if (!keepWaiting) {
        throw fail("Your opponent hasn't moved yet. Press Play after they move", 'opponent');
      }
      failures = 0;
      await this._wait(AUTO_MODE_POLL_INTERVAL * 1000, id);
    }
  }

  async _playPosition(settings, color, knownPosition, id, progress) {
    let reconciled = null;
    if (knownPosition && fenSide(knownPosition.fen) !== color) {
      this._check(id);
      if (!(await this._engineHasLegalMoves(knownPosition.fen, id))) {
        return {
          analysis: {
            bestMove: null,
            updatedFen: null,
            score: null,
            depth: 0,
            stopped: false,
            candidates: [],
            complexity: 0,
            clockPressure: 0,
          },
          confirmedFen: null,
          geometry: knownPosition.geometry,
          source: knownPosition.source,
        };
      }
      progress({ type: 'status', text: "Checking for your opponent's move..." });
      reconciled = await this._waitForReply(knownPosition, settings, color, id, progress, false);
      this._check(id);
      progress({ type: 'observed', position: reconciled });
    }
    const known = reconciled ?? knownPosition;
    progress({ type: 'status', text: 'Analyzing board...' });
    let original = await this._observe(color, id);
    let canonicalFen;
    if (known) {
      let attempts = 1;
      for (;;) {
        try {
          this._validateKnown(known, original);
          if (placement(known.fen) !== placement(original.fen)) {
            throw fail('Board changed during analysis; analyze the new position', 'position');
          }
          break;
        } catch (error) {
          if (['position', 'geometry'].includes(error?.kind) && attempts < MAX_CONSECUTIVE_FAILURES) {
            attempts += 1;
            this.log('info', `Known position changed, retrying observation: ${error.message}`);
            await this._wait(200, id);
            original = await this._observe(color, id);
            continue;
          }
          throw error;
        }
      }
      const fields = known.fen.trim().split(/\s+/);
      if (fields.length !== 6 || fields[1] !== color) {
        throw fail('Board does not match one legal reply; resynchronize before Auto', 'history');
      }
      canonicalFen = known.fen;
    } else {
      try {
        canonicalFen = updateFenCastlingRights(color, true, true, original.fen);
      } catch (error) {
        throw fail(error?.message ?? String(error), 'detection');
      }
    }
    const fen = restrictAnalysisRights(
      canonicalFen,
      color,
      settings.kingside,
      settings.queenside,
    );
    this._check(id);
    this._analysisGeometry = original.geometry;
    this._analysisSource = original.source;
    const human = settings.engine === 'maia';
    const analysis =
      settings.engine === 'maia'
        ? await this._analyzeHuman(fen, settings, id, (event) => {
            this._progress(id, MAIA_CHECK_DEPTH, event);
          })
        : await this._analyzeStockfish(fen, settings, id, (event) => {
            this._progress(id, settings.depth, event);
          });
    this._check(id);
    progress({
      type: 'live',
      live: {
        fen,
        geometry: original.geometry,
        source: original.source,
        orientation: color,
        depth: analysis.depth,
        score: analysis.score,
        candidates: (analysis.candidates ?? []).map((c) => ({ ...c })),
      },
    });
    progress({ type: 'candidate', analysis });
    const value = analysis.bestMove;
    if (!value) {
      return {
        analysis,
        confirmedFen: null,
        geometry: original.geometry,
        source: original.source,
      };
    }
    const mv = parseUci(value);
    const predicted = analysis.updatedFen;
    if (!predicted) throw fail('Engine error: Missing updated position', 'engine');
    const canonicalExpected =
      canonicalFen !== fen
        ? await this._engineReconcile(canonicalFen, predicted, id)
        : predicted;
    if (!canonicalExpected) {
      throw fail(
        'Engine error: Best move could not be applied to the canonical position',
        'engine',
      );
    }
    this._check(id);
    const side = isTwoSquareKingMove(value, fen, color);
    let valid;
    if (side) {
      if (!(side === 'kingside' ? settings.kingside : settings.queenside)) {
        throw fail('Engine error: Engine requested disabled castling', 'engine');
      }
      valid = didCastlingMove(color, fen, canonicalExpected, value, rookMoveFor(color, side === 'kingside'));
    } else {
      valid = didMyPieceMove(color, fen, canonicalExpected, value);
    }
    if (!valid) {
      throw fail('Engine error: Best move and updated position disagree', 'engine');
    }
    const checkmate = isMate(analysis.score, 1) && !(await this._engineHasLegalMoves(canonicalExpected, id));
    if (settings.humanize) {
      progress({ type: 'status', text: 'Thinking like a human...' });
      await this._humanDelay(settings, analysis, id);
    }
    progress({ type: 'status', text: 'Checking board before input...' });
    const current = await this._observe(color, id);
    this._assertGeometry(original, current);
    if (placement(original.fen) !== placement(current.fen)) {
      throw fail('Board changed during analysis; analyze the new position', 'position');
    }
    progress({ type: 'dispatching' });
    const variation = this._humanVariation(settings);
    await this._dispatchMove(current, color, mv, settings.mode, variation, id);
    let confirmed = false;
    if (side) {
      try {
        confirmed = await this._castle(
          current,
          color,
          value,
          side,
          canonicalExpected,
          settings.mode,
          variation,
          id,
        );
      } catch (error) {
        if (error?.kind === 'verification') confirmed = false;
        else throw error;
      }
    } else {
      await this._settle(settings.mode, id);
    }
    if (mv.promotion) {
      progress({ type: 'status', text: 'Checking promotion...' });
      confirmed = await this._promote(current, color, mv, canonicalExpected, settings, id);
    }
    let confirmedFen;
    if (!confirmed) {
      progress({ type: 'status', text: 'Verifying move...' });
      confirmedFen = await this._verify(
        current,
        {
          color,
          expected: canonicalExpected,
          promotion: Boolean(mv.promotion),
          checkmate,
        },
        id,
      );
    } else {
      confirmedFen = canonicalExpected;
    }
    this._check(id);
    return {
      analysis,
      confirmedFen,
      geometry: current.geometry,
      source: current.source,
    };
  }

  async _autoPlay(settings, color, initialPosition, id, progress) {
    let position = initialPosition;
    for (;;) {
      this._check(id);
      if (position) {
        const active = fenSide(position.fen);
        if (active !== color) {
          if (!(await this._engineHasLegalMoves(position.fen, id))) {
            progress({ type: 'terminal' });
            return;
          }
          progress({ type: 'status', text: 'Waiting for opponent...' });
          const reply = await this._waitForReply(position, settings, color, id, progress, true);
          this._check(id);
          progress({ type: 'observed', position: reply });
          position = reply;
        }
      }
      const outcome = await this._playPosition(settings, color, position, id, progress);
      const next =
        outcome.confirmedFen && outcome.geometry
          ? { fen: outcome.confirmedFen, geometry: outcome.geometry, source: outcome.source }
          : null;
      progress({ type: 'played', outcome });
      if (!next) {
        progress({ type: 'terminal' });
        return;
      }
      position = next;
      await this._wait(MIN_MOVE_INTERVAL * 1000, id);
    }
  }

  async _findColor(id, current) {
    const raw = await this._rawObserve(id, false);
    let detected = null;
    if (this.settings.manualColor === null) {
      try {
        detected = this._domOrientation(raw) ?? bottomColor(raw.boxes);
      } catch (error) {
        throw fail(error?.message ?? String(error), 'detection');
      }
    }
    let color;
    const explicit = this.settings.manualColor ?? detected;
    if (explicit) color = explicit;
    else if (current) return current;
    else {
      throw fail("Couldn't tell your color from the board. Choose White or Black instead");
    }
    if (color === current) return color;
    // A run replaced while reading the board drops this color quietly (Rust find_color).
    if (this.generation !== id) return null;
    if (current !== null) {
      this.log('info', 'The board now shows the other side; starting a new game');
      this.gameResult = null;
      this.lastFen = '';
      this.geometry = null;
      this.historyValid = false;
      this.confirmedSource = null;
      this.analysis = null;
    }
    this.color = color;
    this._syncCastling();
    this.status = `Playing as ${color === 'w' ? 'White' : 'Black'} (found from the board)`;
    this.log('info', `Detected color ${color} from the board`);
    this.emit();
    return color;
  }

  async _runMoves(automatic, id) {
    const settings = { ...this.settings };
    const human = settings.engine === 'maia';
    let color = this.color;
    let position = this._knownPosition();
    const needsBreak =
      settings.restAfterGames > 0 &&
      this.gamesSinceBreak >= settings.restAfterGames &&
      settings.restSeconds > 0;
    if (needsBreak) {
      this._check(id);
      this.status = 'Taking a short break...';
      this.emit();
      await this._wait(settings.restSeconds * 1000, id).catch((error) => {
        if (error?.kind === 'stopped') return;
        throw error;
      });
      if (this.generation !== id) throw fail('Stopped', 'stopped');
      this.gamesSinceBreak = 0;
    }
    if (settings.autoColor) {
      const found = await this._findColor(id, color);
      if (found === null) return;
      if (found === color) {
        color = found;
      } else {
        color = found;
        position = null;
      }
    } else if (color === null) {
      throw fail('Choose your color first');
    }
    const targetDepth = human ? MAIA_CHECK_DEPTH : settings.depth;
    const progress = (event) => this._progress(id, targetDepth, event);
    try {
      if (automatic) {
        await this._autoPlay(settings, color, position, id, progress);
      } else {
        const outcome = await this._playPosition(settings, color, position, id, progress);
        this._check(id);
        this._played(outcome);
        this.emit();
      }
    } catch (error) {
      if (error?.kind === 'opponent' && !automatic) {
        this._check(id);
        this.status = error.message;
        this.emit();
        return;
      }
      this._moveFailed(error);
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Live arrows worker (session.rs live_loop/live_sample parity)

  _liveReady() {
    return (
      !this.busy &&
      this.engineReady &&
      this.captureReady &&
      this.gameResult === null &&
      (this.color !== null || this.settings.autoColor) &&
      (this.settings.engine !== 'maia' || this.humanReady)
    );
  }

  _liveKey() {
    return JSON.stringify({
      generation: this.generation,
      color: this.color,
      autoColor: this.settings.autoColor,
      human: this.settings.engine === 'maia',
      rating: this.settings.rating,
      depth: this.settings.depth,
      kingside: this.settings.kingside,
      queenside: this.settings.queenside,
      reset: this.liveReset,
    });
  }

  _interruptLive() {
    const token = this._liveToken;
    this._liveToken = null;
    if (token) {
      token.cancelled = true;
      token.abort.abort();
    }
  }

  _ensureLiveLoop() {
    if (this.closed || !this.settings.showArrows || this._liveToken) return;
    const token = { cancelled: false, abort: new AbortController(), key: null };
    this._liveToken = token;
    this._liveLoop(token).catch((error) => {
      this.log('warn', `Live loop stopped: ${error?.message ?? error}`);
    }).finally(() => {
      if (this._liveToken === token) this._liveToken = null;
    });
  }

  _sleepLive(ms, token) {
    return waitAbortable(ms, token.abort.signal);
  }

  async _liveLoop(token) {
    this._liveTracker = new LiveTracker();
    for (;;) {
      if (token.cancelled || this.closed) return;
      if (!this.settings.showArrows) return;
      if (!this._liveReady()) {
        await this._sleepLive(180, token);
        continue;
      }
      const key = this._liveKey();
      if (token.key !== key) {
        this._liveTracker.reset();
        token.key = key;
      }
      if (!this.live) this._liveTracker.analyzed = null;
      const known = this._knownPosition();
      let outcome;
      try {
        outcome = await this._liveSample(token, known);
      } catch (error) {
        if (token.cancelled || this.closed) return;
        this.log('info', `Live analysis skipped: ${error?.message ?? error}`);
        if (!token.cancelled && this.settings.showArrows && this._liveKey() === key) {
          this.live = null;
          this.emit();
        }
        await this._sleepLive(350, token);
        continue;
      }
      if (token.cancelled || this.closed) return;
      if (outcome.kind === 'skip') {
        await this._sleepLive(120, token);
        continue;
      }
      if (outcome.kind === 'hint') {
        if (this.settings.showArrows && this._liveReady() && this._liveKey() === key) {
          this.live = outcome.live;
          this.emit();
        }
      }
      await this._sleepLive(LIVE_INTERVAL_MS, token);
    }
  }

  async _liveSample(token, known) {
    if (!this.settings.showArrows || !this._liveReady()) return { kind: 'skip' };
    const settings = { ...this.settings };
    let raw;
    try {
      raw = await this._capturePositions(true);
    } catch (error) {
      throw error;
    }
    if (token.cancelled) return { kind: 'skip' };
    const boxes = this._calibrateRaw(raw, settings);
    const color = this.color;
    const displayOrientation = this._domOrientation(raw);
    let player;
    if (settings.autoColor) {
      player = settings.manualColor ?? displayOrientation ?? bottomColor(boxes);
      if (!player) return { kind: 'skip' };
    } else if (color !== null) {
      player = color;
    } else {
      return { kind: 'skip' };
    }
    const orientation = displayOrientation ?? player;
    const board = this._readBoard(raw, player, boxes, settings);
    if (!board) return { kind: 'skip' };
    this.lastReadFen = board.fen;
    this.lastDetectionError = null;
    this.lastCalibration = {
      width: raw.source.width,
      height: raw.source.height,
      boxes,
      board: boxes.find((b) => b.class_id === 12) ?? null,
      capturedAt: raw.capturedAt,
    };
    const turn = this._liveTracker.turnFor(board.fen, player, known);
    if (turn !== player) {
      this._liveTracker.analyzed = null;
      return {
        kind: 'hint',
        live: {
          fen: board.fen,
          geometry: board.geometry,
          source: raw.source,
          orientation,
          depth: 0,
          score: null,
          candidates: [],
        },
      };
    }
    let fen;
    try {
      fen = updateFenCastlingRights(
        player,
        settings.kingside,
        settings.queenside,
        board.fen,
      );
    } catch {
      return { kind: 'skip' };
    }
    if (this._liveTracker.alreadyAnalyzed(fen)) return { kind: 'unchanged' };
    if (this.busy) return { kind: 'skip' };
    let depth = 0;
    let score = null;
    let candidates = [];
    if (settings.engine === 'maia') {
      if (!this.engine) return { kind: 'skip' };
      let legal;
      try {
        legal = await this.engine.legalMoves(fen);
      } catch (error) {
        if (token.cancelled) return { kind: 'skip' };
        throw error;
      }
      if (token.cancelled) return { kind: 'skip' };
      if (legal.length === 0) {
        this._liveTracker.markAnalyzed(fen);
        return {
          kind: 'hint',
          live: {
            fen,
            geometry: board.geometry,
            source: raw.source,
            orientation,
            depth: 0,
            score: null,
            candidates: [],
          },
        };
      }
      if (!this.humanReady) throw new Error('Maia model is unavailable');
      let prediction;
      try {
        prediction = await this._mlRequest('maia', {
          fen,
          legal,
          rating: settings.rating,
          opponent: settings.rating,
        });
      } catch (error) {
        if (token.cancelled) return { kind: 'skip' };
        throw error;
      }
      if (token.cancelled) return { kind: 'skip' };
      candidates = prediction.odds.slice(0, MULTIPV).map(([mv, p]) => ({
        mv,
        score: null,
        probability: Math.min(100, Math.max(0, Math.round(p * 100))),
      }));
    } else {
      const liveDepth = Math.min(LIVE_DEPTH_CAP, Math.max(1, settings.depth));
      let analysis;
      try {
        analysis = await this.engine.analyze(fen, liveDepth, {
          signal: token.abort.signal,
          timeoutMs: 8000,
        });
      } catch (error) {
        if (token.cancelled || error?.name === 'AbortError') return { kind: 'skip' };
        throw error;
      }
      if (token.cancelled) return { kind: 'skip' };
      candidates = (analysis.candidates ?? []).map((c) => ({ ...c }));
      if (candidates.length === 0 && analysis.bestMove) {
        candidates.push({
          mv: analysis.bestMove,
          score: analysis.score,
          probability: winProbability(analysis.score),
        });
      }
      depth = analysis.depth;
      score = analysis.score;
    }
    if (token.cancelled) return { kind: 'skip' };
    if (
      this.closed ||
      !this.settings.showArrows ||
      !this._liveReady() ||
      (!settings.autoColor && this.color !== color)
    ) {
      return { kind: 'skip' };
    }
    this._liveTracker.markAnalyzed(fen);
    return {
      kind: 'hint',
      live: {
        fen,
        geometry: board.geometry,
        source: raw.source,
        orientation,
        depth,
        score,
        candidates,
      },
    };
  }
}

export default ExtensionRuntime;
