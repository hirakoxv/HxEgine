// Shared settings and validation. Mirrors native/core/src/config.rs and session.rs configure().

export const MIN_DEPTH = 10;
export const MAX_DEPTH = 30;
export const DEFAULT_DEPTH = 15;
export const DEFAULT_SCREENSHOT_DELAY = 0.4;
export const OPPONENT_MOVE_SETTLE_DELAY = 0.5;
export const AUTO_MODE_POLL_INTERVAL = 0.1;
export const MAX_FEN_EXTRACTION_RETRIES = 3;
export const FEN_RETRY_DELAY = 0.5;
export const MIN_MOVE_INTERVAL = 0.3;
export const MAX_CONSECUTIVE_FAILURES = 3;
export const BOARD_DETECTION_CONFIDENCE = 0.5;
export const DEFAULT_ARROW_COLOR = '#c94a40';
export const MIN_ARROW_THICKNESS = 0.6;
export const MAX_ARROW_THICKNESS = 2.0;
export const DEFAULT_ARROW_THICKNESS = 1.0;
export const MIN_ARROW_OPACITY = 0.2;
export const MAX_ARROW_OPACITY = 1.0;
export const DEFAULT_ARROW_OPACITY = 0.8;
export const MIN_ARROW_COUNT = 1;
export const MAX_ARROW_COUNT = 3;
export const DEFAULT_ARROW_COUNT = 3;
export const MAX_HUMAN_DELAY = 15.0;
export const DEFAULT_HUMAN_DELAY_MIN = 0.8;
export const DEFAULT_HUMAN_DELAY_MAX = 3.0;
export const DEFAULT_HUMAN_PAUSE_CHANCE = 0.2;
export const DEFAULT_HUMAN_VARIATION = 0.5;
export const DEFAULT_ELO_GUARD = true;
export const MIN_STREAK_GUARD = 0;
export const MAX_STREAK_GUARD = 20;
export const DEFAULT_STREAK_GUARD = 6;
export const MIN_REST_GAMES = 0;
export const MAX_REST_GAMES = 50;
export const DEFAULT_REST_GAMES = 0;
export const MAX_REST_SECONDS = 120.0;
export const DEFAULT_REST_SECONDS = 30.0;
export const MIN_RATING = 100;
export const MAX_RATING = 3500;
export const DEFAULT_RATING = 1500;
export const RATING_SLIDER_MIN = 400;
export const RATING_SLIDER_MAX = 2800;
export const MULTIPV = 3;
export const LIVE_INTERVAL_MS = 650;
export const LIVE_DEPTH_CAP = 12;
export const MAIA_CHECK_DEPTH = 12;
export const MODEL_FILE = 'maia2-rapid.onnx';
export const MODEL_URL =
  'https://github.com/OTAKUWeBer/ChessPilot/releases/download/maia2-model-v1/maia2-rapid.onnx';
export const MODEL_SHA256 =
  '07f9eb965fa4c07aa5311d55f4173efa30dca13daed721ac25d1e5f3c3c3d352';
export const MODEL_SIZE = 42524681;

export const ARROW_PRESETS = [
  ['#c94a40', 'Brick'],
  ['#f0a39a', 'Rose'],
  ['#e8b56c', 'Amber'],
  ['#94c7a4', 'Sage'],
  ['#7fb2e5', 'Sky'],
  ['#d6b8e8', 'Lilac'],
  ['#f6eae7', 'Chalk'],
];

export const TIME_CONTROLS = ['bullet', 'blitz', 'rapid', 'classical'];
export const ARROW_STYLES = ['solid', 'dashed', 'outline'];
export const MOVE_MODES = ['drag', 'click'];
export const ENGINES = ['stockfish', 'maia'];

export const TIME_CONTROL_PROFILES = {
  bullet: { thinkScale: 0.35, thinkCap: 2.5, thinkBudget: 45.0 },
  blitz: { thinkScale: 1.0, thinkCap: 8.0, thinkBudget: 135.0 },
  rapid: { thinkScale: 1.4, thinkCap: 12.0, thinkBudget: 450.0 },
  classical: { thinkScale: 2.0, thinkCap: MAX_HUMAN_DELAY, thinkBudget: 1350.0 },
};

export const DEFAULT_SETTINGS = Object.freeze({
  color: null, // null = picker, 'auto', 'w', 'b'
  autoColor: false,
  engine: 'stockfish',
  rating: DEFAULT_RATING,
  depth: DEFAULT_DEPTH,
  delay: DEFAULT_SCREENSHOT_DELAY,
  mode: 'drag',
  kingside: false,
  queenside: false,
  manualBoard: null,
  manualColor: null,
  manualFen: null,
  arrowColor: DEFAULT_ARROW_COLOR,
  arrowThickness: DEFAULT_ARROW_THICKNESS,
  arrowOpacity: DEFAULT_ARROW_OPACITY,
  arrowStyle: 'solid',
  arrowCount: DEFAULT_ARROW_COUNT,
  humanize: false,
  humanDelayMin: DEFAULT_HUMAN_DELAY_MIN,
  humanDelayMax: DEFAULT_HUMAN_DELAY_MAX,
  humanPauseChance: DEFAULT_HUMAN_PAUSE_CHANCE,
  humanVariation: DEFAULT_HUMAN_VARIATION,
  eloGuard: DEFAULT_ELO_GUARD,
  timeControl: 'blitz',
  streakGuard: DEFAULT_STREAK_GUARD,
  restAfterGames: DEFAULT_REST_GAMES,
  restSeconds: DEFAULT_REST_SECONDS,
  showArrows: true,
});

function fail(message) {
  throw new Error(message);
}

function numberIn(value, min, max, message) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    fail(message);
  }
  return value;
}

/** Apply a configure patch atomically, using the command schema shared with the apps. */
export function applyConfigure(current, patch) {
  const next = { ...current };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail('Expected a settings object');
  if ('engine' in patch) {
    if (!ENGINES.includes(patch.engine)) fail('Expected stockfish or maia engine');
    next.engine = patch.engine;
  }
  if ('rating' in patch) {
    if (!Number.isInteger(patch.rating) || patch.rating < MIN_RATING || patch.rating > MAX_RATING) {
      fail(`Rating must be a whole number from ${MIN_RATING} to ${MAX_RATING}`);
    }
    next.rating = patch.rating;
  }
  if ('depth' in patch) {
    if (!Number.isInteger(patch.depth) || patch.depth < MIN_DEPTH || patch.depth > MAX_DEPTH) {
      fail(`Depth must be between ${MIN_DEPTH} and ${MAX_DEPTH}`);
    }
    next.depth = patch.depth;
  }
  if ('delay' in patch) {
    next.delay = numberIn(patch.delay, 0, 1, 'Delay must be between 0 and 1');
  }
  if ('mode' in patch) {
    if (!MOVE_MODES.includes(patch.mode)) fail('Expected drag or click mode');
    next.mode = patch.mode;
  }
  if ('kingside' in patch) {
    if (typeof patch.kingside !== 'boolean') fail('Expected kingside boolean');
    next.kingside = patch.kingside;
  }
  if ('queenside' in patch) {
    if (typeof patch.queenside !== 'boolean') fail('Expected queenside boolean');
    next.queenside = patch.queenside;
  }
  if ('manual_board' in patch) {
    const value = patch.manual_board;
    if (value === null) {
      next.manualBoard = null;
    } else {
      if (!Array.isArray(value) || value.length !== 4 || value.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
        fail('Manual board must be [x, y, width, height]');
      }
      const [x, y, width, height] = value;
      if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.0001 || y + height > 1.0001) {
        fail('Manual board must be a positive rectangle inside the captured frame');
      }
      next.manualBoard = [x, y, width, height];
    }
  }
  if ('manual_color' in patch) {
    const value = patch.manual_color;
    if (value === null || value === 'auto') next.manualColor = null;
    else if (value === 'w' || value === 'b') next.manualColor = value;
    else if (typeof value === 'string') fail('Expected color w or b');
    else fail('Expected manual color w, b, auto or null');
  }
  if ('manual_fen' in patch) {
    const value = patch.manual_fen;
    if (value === null || (typeof value === 'string' && value.trim() === '')) next.manualFen = null;
    else if (typeof value === 'string') next.manualFen = normalizeManualFen(value);
    else fail('Expected manual FEN string');
  }
  if ('arrow_color' in patch) {
    if (typeof patch.arrow_color !== 'string') fail('Expected arrow color hex');
    const hex = patch.arrow_color.trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) fail('Arrow color must be a six-digit hex color');
    next.arrowColor = `#${hex.toLowerCase()}`;
  }
  if ('arrow_thickness' in patch) {
    next.arrowThickness = numberIn(patch.arrow_thickness, MIN_ARROW_THICKNESS, MAX_ARROW_THICKNESS, 'Arrow thickness must be between 0.6 and 2');
  }
  if ('arrow_opacity' in patch) {
    next.arrowOpacity = numberIn(patch.arrow_opacity, MIN_ARROW_OPACITY, MAX_ARROW_OPACITY, 'Arrow opacity must be between 0.2 and 1');
  }
  if ('arrow_style' in patch) {
    if (!ARROW_STYLES.includes(patch.arrow_style)) fail('Expected solid, dashed or outline arrow style');
    next.arrowStyle = patch.arrow_style;
  }
  if ('arrow_count' in patch) {
    if (!Number.isInteger(patch.arrow_count) || patch.arrow_count < MIN_ARROW_COUNT || patch.arrow_count > MAX_ARROW_COUNT) {
      fail('Arrow count must be between 1 and 3');
    }
    next.arrowCount = patch.arrow_count;
  }
  if ('humanize' in patch) {
    if (typeof patch.humanize !== 'boolean') fail('Expected humanize boolean');
    next.humanize = patch.humanize;
  }
  if ('human_delay_min' in patch) {
    next.humanDelayMin = numberIn(
      patch.human_delay_min, 0, MAX_HUMAN_DELAY,
      'Human delay must be between 0 and 15 seconds',
    );
  }
  if ('human_delay_max' in patch) {
    next.humanDelayMax = numberIn(
      patch.human_delay_max, 0, MAX_HUMAN_DELAY,
      'Human delay must be between 0 and 15 seconds',
    );
  }
  if (next.humanDelayMin > next.humanDelayMax) {
    fail('Minimum human delay cannot exceed maximum human delay');
  }
  if ('human_pause_chance' in patch) {
    next.humanPauseChance = numberIn(
      patch.human_pause_chance, 0, 1,
      'Human pause chance must be between 0 and 1',
    );
  }
  if ('human_variation' in patch) {
    next.humanVariation = numberIn(
      patch.human_variation, 0, 1,
      'Human variation must be between 0 and 1',
    );
  }
  if ('elo_guard' in patch) {
    if (typeof patch.elo_guard !== 'boolean') fail('Expected elo_guard boolean');
    next.eloGuard = patch.elo_guard;
  }
  if ('time_control' in patch) {
    if (!TIME_CONTROLS.includes(patch.time_control)) fail('Expected bullet, blitz, rapid or classical time control');
    next.timeControl = patch.time_control;
  }
  if ('streak_guard' in patch) {
    if (!Number.isInteger(patch.streak_guard) || patch.streak_guard < MIN_STREAK_GUARD || patch.streak_guard > MAX_STREAK_GUARD) {
      fail(`Streak guard must be between ${MIN_STREAK_GUARD} and ${MAX_STREAK_GUARD} moves`);
    }
    next.streakGuard = patch.streak_guard;
  }
  if ('rest_after_games' in patch) {
    if (!Number.isInteger(patch.rest_after_games) || patch.rest_after_games < MIN_REST_GAMES || patch.rest_after_games > MAX_REST_GAMES) {
      fail(`Rest after games must be between ${MIN_REST_GAMES} and ${MAX_REST_GAMES}`);
    }
    next.restAfterGames = patch.rest_after_games;
  }
  if ('rest_seconds' in patch) {
    next.restSeconds = numberIn(patch.rest_seconds, 0, MAX_REST_SECONDS, 'Rest seconds must be between 0 and 120');
  }
  if ('color' in patch) {
    const value = patch.color;
    if (value === null) {
      next.color = null;
      next.autoColor = false;
    } else if (value === 'auto') {
      next.color = null;
      next.autoColor = true;
    } else if (value === 'w' || value === 'b') {
      next.color = value;
      next.autoColor = false;
    } else if (typeof value === 'string') {
      fail('Expected color w or b');
    } else {
      fail('Expected color w, b or auto');
    }
  }
  return next;
}

export function parseVocabulary(text) {
  const moves = text.split(/\r?\n/).filter((line) => line.length > 0);
  const index = new Map(moves.map((move, i) => [move, i]));
  return { moves, index };
}

export function normalizeManualFen(value) {
  if (typeof value !== 'string') fail('Manual FEN must be text');
  const fields = value.trim().split(/\s+/).filter(Boolean);
  if (fields.length === 0) fail('Manual FEN is empty');
  if (fields.length > 6) fail('Manual FEN can have at most six fields');
  const rows = fields[0].split('/');
  if (rows.length !== 8) fail('FEN must contain eight rows');
  let whiteKings = 0;
  let blackKings = 0;
  for (const row of rows) {
    let cells = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') cells += Number(ch);
      else if ('pnbrqkPNBRQK'.includes(ch)) {
        cells += 1;
        if (ch === 'K') whiteKings += 1;
        if (ch === 'k') blackKings += 1;
      } else fail('Invalid FEN piece or empty-square count');
    }
    if (cells !== 8) fail('FEN row must contain eight squares');
  }
  if (whiteKings !== 1 || blackKings !== 1) fail('Manual FEN needs exactly one white king and one black king');
  const active = fields[1] ?? 'w';
  if (active !== 'w' && active !== 'b') fail('Manual FEN active color must be w or b');
  const castling = fields[2] ?? '-';
  let rights = '';
  if (castling !== '-') {
    let seen = 0;
    const bits = { K: 1, Q: 2, k: 4, q: 8 };
    for (const ch of castling) {
      const bit = bits[ch] ?? 0;
      if (!bit || (seen & bit)) fail('Manual FEN castling field must contain K, Q, k, q or -');
      seen |= bit;
    }
    for (const ch of 'KQkq') if (castling.includes(ch)) rights += ch;
  } else rights = '-';
  const enPassant = fields[3] ?? '-';
  if (enPassant !== '-' && !/^[a-h][1-8]$/.test(enPassant)) {
    fail('Manual FEN en passant field must be a square or -');
  }
  const halfmove = fields[4] ?? '0';
  const fullmove = fields[5] ?? '1';
  if (!/^\d+$/.test(halfmove)) fail('Manual FEN halfmove clock must be a non-negative number');
  if (!/^[1-9]\d*$/.test(fullmove)) fail('Manual FEN fullmove number must be a positive number');
  return [fields[0], active, rights, enPassant, halfmove, fullmove].join(' ');
}

/** Convert persisted camelCase settings to the mixed snapshot schema used by UI code. */
export function snapshotSettings(s) {
  return {
    depth: s.depth,
    delay: s.delay,
    mode: s.mode,
    kingside: s.kingside,
    queenside: s.queenside,
    color: s.color,
    auto_color: s.autoColor,
    engine: s.engine,
    rating: s.rating,
    show_arrows: s.showArrows,
    manual_board: s.manualBoard,
    manual_color: s.manualColor,
    manual_fen: s.manualFen,
    arrow_color: s.arrowColor,
    arrow_thickness: s.arrowThickness,
    arrow_opacity: s.arrowOpacity,
    arrow_style: s.arrowStyle,
    arrow_count: s.arrowCount,
    humanize: s.humanize,
    human_delay_min: s.humanDelayMin,
    human_delay_max: s.humanDelayMax,
    human_pause_chance: s.humanPauseChance,
    human_variation: s.humanVariation,
    elo_guard: s.eloGuard,
    time_control: s.timeControl,
    streak_guard: s.streakGuard,
    rest_after_games: s.restAfterGames,
    rest_seconds: s.restSeconds,
  };
}
