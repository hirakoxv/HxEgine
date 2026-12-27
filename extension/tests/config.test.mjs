import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARROW_PRESETS,
  ARROW_STYLES,
  DEFAULT_SETTINGS,
  ENGINES,
  MAX_DEPTH,
  MAX_RATING,
  MIN_DEPTH,
  MIN_RATING,
  MODEL_FILE,
  MODEL_SHA256,
  MODEL_SIZE,
  MODEL_URL,
  MOVE_MODES,
  TIME_CONTROLS,
  applyConfigure,
  normalizeManualFen,
  parseVocabulary,
  snapshotSettings,
} from '../src/shared/config.js';

test('default settings mirror the native session defaults', () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, {
    color: null,
    autoColor: false,
    engine: 'stockfish',
    rating: 1500,
    depth: 15,
    delay: 0.4,
    mode: 'drag',
    kingside: false,
    queenside: false,
    manualBoard: null,
    manualColor: null,
    manualFen: null,
    arrowColor: '#c94a40',
    arrowThickness: 1,
    arrowOpacity: 0.8,
    arrowStyle: 'solid',
    arrowCount: 3,
    humanize: false,
    humanDelayMin: 0.8,
    humanDelayMax: 3,
    humanPauseChance: 0.2,
    humanVariation: 0.5,
    eloGuard: true,
    timeControl: 'blitz',
    streakGuard: 6,
    restAfterGames: 0,
    restSeconds: 30,
    showArrows: true,
  });
  assert.deepEqual(ENGINES, ['stockfish', 'maia']);
  assert.deepEqual(MOVE_MODES, ['drag', 'click']);
  assert.deepEqual(ARROW_STYLES, ['solid', 'dashed', 'outline']);
  assert.deepEqual(TIME_CONTROLS, ['bullet', 'blitz', 'rapid', 'classical']);
  assert.ok(ARROW_PRESETS.some(([hex]) => hex === DEFAULT_SETTINGS.arrowColor));
});

test('applyConfigure accepts valid patches and converts command field names', () => {
  const base = { ...DEFAULT_SETTINGS };
  const next = applyConfigure(base, {
    engine: 'maia',
    rating: 2350,
    depth: 22,
    delay: 1,
    mode: 'click',
    kingside: true,
    queenside: true,
    manual_board: [0.1, 0.2, 0.5, 0.6],
    manual_color: 'b',
    manual_fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
    arrow_color: ' #ABCDEF ',
    arrow_thickness: 1.8,
    arrow_opacity: 0.35,
    arrow_style: 'dashed',
    arrow_count: 2,
    humanize: true,
    human_delay_min: 0.2,
    human_delay_max: 4.5,
    human_pause_chance: 0.75,
    human_variation: 0.9,
    elo_guard: false,
    time_control: 'classical',
    streak_guard: 0,
    rest_after_games: 12,
    rest_seconds: 120,
    color: 'auto',
  });
  assert.equal(base.rating, 1500);
  assert.equal(next.engine, 'maia');
  assert.equal(next.rating, 2350);
  assert.equal(next.depth, 22);
  assert.equal(next.delay, 1);
  assert.equal(next.mode, 'click');
  assert.equal(next.kingside, true);
  assert.equal(next.queenside, true);
  assert.deepEqual(next.manualBoard, [0.1, 0.2, 0.5, 0.6]);
  assert.equal(next.manualColor, 'b');
  assert.equal(next.manualFen, '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.equal(next.arrowColor, '#abcdef');
  assert.equal(next.arrowThickness, 1.8);
  assert.equal(next.arrowOpacity, 0.35);
  assert.equal(next.arrowStyle, 'dashed');
  assert.equal(next.arrowCount, 2);
  assert.equal(next.humanize, true);
  assert.equal(next.humanDelayMin, 0.2);
  assert.equal(next.humanDelayMax, 4.5);
  assert.equal(next.humanPauseChance, 0.75);
  assert.equal(next.humanVariation, 0.9);
  assert.equal(next.eloGuard, false);
  assert.equal(next.timeControl, 'classical');
  assert.equal(next.streakGuard, 0);
  assert.equal(next.restAfterGames, 12);
  assert.equal(next.restSeconds, 120);
  assert.equal(next.color, null);
  assert.equal(next.autoColor, true);
});

test('applyConfigure clears manual values and colors with null or auto', () => {
  const configured = applyConfigure(DEFAULT_SETTINGS, {
    manual_board: [0.25, 0.25, 0.5, 0.5],
    manual_color: 'w',
    manual_fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
    color: 'b',
  });
  const cleared = applyConfigure(configured, {
    manual_board: null,
    manual_color: 'auto',
    manual_fen: '   ',
    color: null,
  });
  assert.equal(cleared.manualBoard, null);
  assert.equal(cleared.manualColor, null);
  assert.equal(cleared.manualFen, null);
  assert.equal(cleared.color, null);
  assert.equal(cleared.autoColor, false);

  const auto = applyConfigure(cleared, { color: 'auto' });
  assert.equal(auto.autoColor, true);
  const white = applyConfigure(auto, { color: 'w' });
  assert.equal(white.color, 'w');
  assert.equal(white.autoColor, false);
});

test('applyConfigure rejects invalid values with exact native messages', () => {
  const cases = [
    [null, 'Expected a settings object'],
    [[], 'Expected a settings object'],
    [{ engine: 'lc0' }, 'Expected stockfish or maia engine'],
    [{ rating: MIN_RATING - 1 }, `Rating must be a whole number from ${MIN_RATING} to ${MAX_RATING}`],
    [{ rating: MAX_RATING + 1 }, `Rating must be a whole number from ${MIN_RATING} to ${MAX_RATING}`],
    [{ rating: 1500.5 }, `Rating must be a whole number from ${MIN_RATING} to ${MAX_RATING}`],
    [{ depth: MIN_DEPTH - 1 }, `Depth must be between ${MIN_DEPTH} and ${MAX_DEPTH}`],
    [{ depth: MAX_DEPTH + 1 }, `Depth must be between ${MIN_DEPTH} and ${MAX_DEPTH}`],
    [{ depth: 15.5 }, `Depth must be between ${MIN_DEPTH} and ${MAX_DEPTH}`],
    [{ delay: -0.1 }, 'Delay must be between 0 and 1'],
    [{ delay: 1.1 }, 'Delay must be between 0 and 1'],
    [{ delay: Number.NaN }, 'Delay must be between 0 and 1'],
    [{ mode: 'hover' }, 'Expected drag or click mode'],
    [{ kingside: 1 }, 'Expected kingside boolean'],
    [{ queenside: 'yes' }, 'Expected queenside boolean'],
    [{ manual_board: [0.1, 0.1, 0.5] }, 'Manual board must be [x, y, width, height]'],
    [{ manual_board: [-0.1, 0, 0.5, 0.5] }, 'Manual board must be a positive rectangle inside the captured frame'],
    [{ manual_board: [0.6, 0, 0.5, 0.5] }, 'Manual board must be a positive rectangle inside the captured frame'],
    [{ manual_board: [0, 0, 0, 0.5] }, 'Manual board must be a positive rectangle inside the captured frame'],
    [{ manual_color: 'red' }, 'Expected color w or b'],
    [{ manual_color: 1 }, 'Expected manual color w, b, auto or null'],
    [{ manual_fen: 12 }, 'Expected manual FEN string'],
    [{ arrow_color: 'red' }, 'Arrow color must be a six-digit hex color'],
    [{ arrow_color: 123 }, 'Expected arrow color hex'],
    [{ arrow_thickness: 0.5 }, 'Arrow thickness must be between 0.6 and 2'],
    [{ arrow_opacity: 1.2 }, 'Arrow opacity must be between 0.2 and 1'],
    [{ arrow_style: 'dotted' }, 'Expected solid, dashed or outline arrow style'],
    [{ arrow_count: 0 }, 'Arrow count must be between 1 and 3'],
    [{ arrow_count: 4 }, 'Arrow count must be between 1 and 3'],
    [{ humanize: 'yes' }, 'Expected humanize boolean'],
    [{ human_delay_min: 16 }, 'Human delay must be between 0 and 15 seconds'],
    [{ human_pause_chance: 1.5 }, 'Human pause chance must be between 0 and 1'],
    [{ human_variation: -1 }, 'Human variation must be between 0 and 1'],
    [{ elo_guard: null }, 'Expected elo_guard boolean'],
    [{ time_control: 'hyper' }, 'Expected bullet, blitz, rapid or classical time control'],
    [{ streak_guard: 21 }, 'Streak guard must be between 0 and 20 moves'],
    [{ rest_after_games: 51 }, 'Rest after games must be between 0 and 50'],
    [{ rest_seconds: 121 }, 'Rest seconds must be between 0 and 120'],
    [{ color: 'green' }, 'Expected color w or b'],
    [{ color: 2 }, 'Expected color w, b or auto'],
  ];
  for (const [patch, message] of cases) {
    assert.throws(() => applyConfigure(DEFAULT_SETTINGS, patch), { message }, JSON.stringify(patch));
  }
});

test('applyConfigure rejects an inverted human delay range', () => {
  const configured = applyConfigure(DEFAULT_SETTINGS, { human_delay_min: 0, human_delay_max: 0.5 });
  assert.throws(
    () => applyConfigure(configured, { human_delay_min: 1.5 }),
    { message: 'Minimum human delay cannot exceed maximum human delay' },
  );
  assert.throws(
    () => applyConfigure(DEFAULT_SETTINGS, { human_delay_min: 4, human_delay_max: 1 }),
    { message: 'Minimum human delay cannot exceed maximum human delay' },
  );
  const raised = applyConfigure(configured, { human_delay_min: 0.5, human_delay_max: 2 });
  assert.equal(raised.humanDelayMin, 0.5);
  assert.equal(raised.humanDelayMax, 2);
});

test('normalizeManualFen fills defaults and canonicalizes field order', () => {
  assert.equal(
    normalizeManualFen('  rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR   '),
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1',
  );
  assert.equal(
    normalizeManualFen('4k3/8/8/8/8/8/8/4K3 b qKQk e3 12 34'),
    '4k3/8/8/8/8/8/8/4K3 b KQkq e3 12 34',
  );
  assert.equal(
    normalizeManualFen('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 5'),
    '4k3/8/8/8/8/8/8/4K3 w KQkq - 0 5',
  );
});

test('normalizeManualFen rejects malformed boards', () => {
  assert.throws(() => normalizeManualFen(4), { message: 'Manual FEN must be text' });
  assert.throws(() => normalizeManualFen('   '), { message: 'Manual FEN is empty' });
  assert.throws(
    () => normalizeManualFen('8/8/8/8/8/8/8/8 w - - 0 1 extra tail'),
    { message: 'Manual FEN can have at most six fields' },
  );
  assert.throws(() => normalizeManualFen('8/8/8/8/8/8/8 w - - 0 1'), { message: 'FEN must contain eight rows' });
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K2 w - - 0 1'),
    { message: 'FEN row must contain eight squares' },
  );
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K2p1 w - - 0 1'),
    { message: 'FEN row must contain eight squares' },
  );
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K2x w - - 0 1'),
    { message: 'Invalid FEN piece or empty-square count' },
  );
  assert.throws(
    () => normalizeManualFen('8/8/8/8/8/8/8/8 w - - 0 1'),
    { message: 'Manual FEN needs exactly one white king and one black king' },
  );
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K3 x - - 0 1'),
    { message: 'Manual FEN active color must be w or b' },
  );
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K3 w KK - 0 1'),
    { message: 'Manual FEN castling field must contain K, Q, k, q or -' },
  );
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K3 w - e9 0 1'),
    { message: 'Manual FEN en passant field must be a square or -' },
  );
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K3 w - - x 1'),
    { message: 'Manual FEN halfmove clock must be a non-negative number' },
  );
  assert.throws(
    () => normalizeManualFen('4k3/8/8/8/8/8/8/4K3 w - - 0 0'),
    { message: 'Manual FEN fullmove number must be a positive number' },
  );
});

test('snapshotSettings exposes the mixed runtime schema', () => {
  const configured = applyConfigure(DEFAULT_SETTINGS, {
    color: 'auto',
    engine: 'maia',
    rating: 2100,
    manual_board: [0.1, 0.2, 0.3, 0.4],
    manual_color: 'w',
    arrow_color: '#112233',
    humanize: true,
  });
  configured.showArrows = false;
  const snapshot = snapshotSettings(configured);
  assert.equal(snapshot.color, null);
  assert.equal(snapshot.auto_color, true);
  assert.equal(snapshot.show_arrows, false);
  assert.equal(snapshot.engine, 'maia');
  assert.equal(snapshot.rating, 2100);
  assert.deepEqual(snapshot.manual_board, [0.1, 0.2, 0.3, 0.4]);
  assert.equal(snapshot.manual_color, 'w');
  assert.equal(snapshot.manual_fen, null);
  assert.equal(snapshot.arrow_color, '#112233');
  assert.equal(snapshot.humanize, true);
  assert.equal(snapshot.elo_guard, true);
  assert.equal(snapshot.time_control, 'blitz');
  assert.equal('autoColor' in snapshot, false);
  assert.equal('arrowColor' in snapshot, false);
});

test('parseVocabulary maps move strings to line indexes', () => {
  const vocabulary = parseVocabulary('e2e4\nd2d4\n\n g1f3 \r\ne7e5');
  assert.deepEqual(vocabulary.moves, ['e2e4', 'd2d4', ' g1f3 ', 'e7e5']);
  assert.equal(vocabulary.index.get('e2e4'), 0);
  assert.equal(vocabulary.index.get('d2d4'), 1);
  assert.equal(vocabulary.index.get('g1f3'), undefined);
  assert.equal(vocabulary.moves.length, 4);
});

test('runtime Maia model constants match the pinned third-party manifest', () => {
  assert.equal(MODEL_FILE, 'maia2-rapid.onnx');
  assert.equal(MODEL_SIZE, 42524681);
  assert.equal(MODEL_SHA256.length, 64);
  assert.match(MODEL_URL, /^https:\/\/github\.com\/OTAKUWeBer\/ChessPilot\/releases\/download\/maia2-model-v1\/maia2-rapid\.onnx$/);
});
