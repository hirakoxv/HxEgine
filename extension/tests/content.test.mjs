import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/content/content.js', import.meta.url), 'utf8');

function createSandbox({ hostname = 'www.chess.com', href = 'https://www.chess.com/game', boards = [], arrowCalls = [] } = {}) {
  const elements = new Map();
  const messageListeners = [];
  const windowListeners = new Map();
  const nodes = [];

  class Element {}

  function makeNode(tag) {
    const node = new Element();
    Object.assign(node, {
      tagName: String(tag).toUpperCase(),
      id: '',
      style: {},
      attrs: {},
      children: [],
      parentElement: null,
      isConnected: false,
      textContent: '',
      events: [],
      removed: false,
      setAttribute(key, value) {
        this.attrs[key] = String(value);
      },
      getAttribute(key) {
        return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null;
      },
      hasAttribute(key) {
        return Object.prototype.hasOwnProperty.call(this.attrs, key);
      },
      appendChild(child) {
        this.children.push(child);
        child.parentElement = this;
        child.isConnected = true;
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((item) => item !== child);
        return child;
      },
      remove() {
        this.removed = true;
        this.isConnected = false;
        if (this.id) elements.delete(this.id);
      },
      dispatchEvent(event) {
        this.events.push(event);
        return true;
      },
      closest() {
        return null;
      },
      classList: { contains: () => false },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
      },
    });
    Object.defineProperty(node, 'firstChild', {
      get() {
        return this.children[0] ?? null;
      },
    });
    Object.defineProperty(node, 'firstElementChild', {
      get() {
        return this.children[0] ?? null;
      },
    });
    nodes.push(node);
    return node;
  }

  const documentElement = makeNode('html');
  documentElement.appendChild = (child) => {
    documentElement.children.push(child);
    child.parentElement = documentElement;
    child.isConnected = true;
    if (child.id) elements.set(child.id, child);
    return child;
  };
  documentElement.removeChild = (child) => {
    documentElement.children = documentElement.children.filter((item) => item !== child);
    if (child.id) elements.delete(child.id);
    return child;
  };

  const document = {
    hidden: false,
    documentElement,
    body: makeNode('body'),
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    querySelectorAll() {
      return boards;
    },
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_namespace, tag) {
      return makeNode(tag);
    },
    elementFromPoint() {
      return null;
    },
  };

  class FakeEvent {
    constructor(type, init) {
      Object.assign(this, init);
      this.type = type;
    }
  }

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    Element,
    document,
    location: { hostname, href },
    window: { devicePixelRatio: 2, screenX: 10, screenY: 20 },
    innerWidth: 1440,
    innerHeight: 900,
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1' };
    },
    addEventListener(type, listener) {
      windowListeners.set(type, listener);
    },
    requestAnimationFrame() {
      return 1;
    },
    cancelAnimationFrame() {},
    PointerEvent: class FakePointerEvent extends FakeEvent {},
    MouseEvent: class FakeMouseEvent extends FakeEvent {},
    HxArrows: {
      renderArrows(...args) {
        arrowCalls.push(args);
        return null;
      },
      planArrows(candidates, orientation, count, color) {
        arrowCalls.push(['plan', candidates, orientation, count, color]);
        return candidates.map((candidate) => ({
          uci: candidate.move,
          probability: candidate.probability,
          from: { x: 0.5, y: 0.5 },
          to: { x: 0.6, y: 0.6 },
          color,
        }));
      },
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(listener) {
            messageListeners.push(listener);
          },
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'content.js' });
  const listener = messageListeners[0];
  assert.equal(typeof listener, 'function');
  return { sandbox, listener, makeNode, nodes };
}

const plain = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

function sendMessage(listener, message) {
  return new Promise((resolve) => {
    let ret;
    let responded = false;
    let response;
    const done = () => resolve({ response: plain(response), ret });
    ret = listener(message, {}, (value) => {
      responded = true;
      response = value;
      if (ret === true) done();
    });
    if (responded && ret !== true) done();
  });
}

function makeBoard(makeNode, rect, { id = 'board', className = 'board', attrs = {} } = {}) {
  const board = new makeNode('wc-chess-board');
  board.id = id;
  board.className = className;
  board.attrs = { ...attrs };
  board.isConnected = true;
  board.closest = () => null;
  board.getBoundingClientRect = () => ({
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
  });
  return board;
}

test('content helpers expose site detection, geometry and promotion classification', () => {
  const { sandbox, makeNode } = createSandbox();
  const helpers = sandbox.__hxegineContent;
  assert.equal(helpers.siteName(), 'chess.com');
  sandbox.location.hostname = 'lichess.org';
  assert.equal(helpers.siteName(), 'lichess.org');
  sandbox.location.hostname = 'www.chess24.com';
  assert.equal(helpers.siteName(), 'chess24.com');
  sandbox.location.hostname = 'www.chess.org';
  assert.equal(helpers.siteName(), 'chess.org');
  sandbox.location.hostname = 'example.org';
  assert.equal(helpers.siteName(), 'example.org');

  const rect = { left: 100, top: 50, width: 800, height: 800 };
  assert.deepEqual(plain(helpers.squareCenter(rect, 'e2', 'w')), { x: 550, y: 700 });
  assert.deepEqual(plain(helpers.squareCenter(rect, 'e2', 'b')), { x: 450, y: 200 });
  assert.deepEqual(plain(helpers.squareCenter(rect, 'e4', 'w')), { x: 550, y: 500 });
  assert.deepEqual(plain(helpers.squareCenter(rect, 'a8', 'w')), { x: 150, y: 100 });
  assert.deepEqual(plain(helpers.squareCenter(rect, 'h1', 'w')), { x: 850, y: 800 });

  const point = { x: 500, y: 500 };
  assert.deepEqual(plain(helpers.jitterPoint(point, rect, 1, () => 0)), { x: 484, y: 484 });
  assert.deepEqual(plain(helpers.jitterPoint(point, rect, 1, () => 1)), { x: 516, y: 516 });
  assert.deepEqual(plain(helpers.jitterPoint(point, rect, 0.5, () => 0)), { x: 492, y: 492 });
  assert.deepEqual(plain(helpers.jitterPoint(point, rect, 5, () => 0)), { x: 484, y: 484 });
  assert.deepEqual(plain(helpers.jitterPoint(point, rect, -1, () => 0)), { x: 500, y: 500 });

  const straight = plain(helpers.bezierPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, 4, 1, () => 0.5));
  assert.deepEqual(straight, [
    { x: 24.0625, y: 0 }, { x: 50, y: 0 }, { x: 75.9375, y: 0 }, { x: 100, y: 0 },
  ]);
  const curved = plain(helpers.bezierPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, 4, 1, () => 0));
  assert.ok(curved[0].y < 0);
  assert.ok(curved[1].y < curved[0].y);
  assert.ok(Math.abs(curved[3].x - 100) < 1e-9 && Math.abs(curved[3].y) < 1e-9);
  const flat = plain(helpers.bezierPoints({ x: 10, y: 10 }, { x: 10, y: 10 }, 3, 1, () => 0.2));
  assert.ok(flat.every((p) => Math.abs(p.x - 10) < 1e-9 && Math.abs(p.y - 10) < 1e-9));

  const piece = (attrs = {}, className = '', textContent = '') => {
    const el = makeNode('piece');
    el.attrs = { ...attrs };
    el.className = className;
    el.textContent = textContent;
    return el;
  };
  assert.deepEqual({ ...helpers.PIECE_NAMES }, { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' });
  assert.equal(helpers.classifyPromotionPiece(piece({ 'data-piece': 'queen' }), 'q'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({ 'data-piece-type': '7' }), 'r'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({ 'aria-label': 'Black knight' }), 'n'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({ title: 'Bishop' }), 'b'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({}, 'piece wq'), 'q'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({}, 'black-bishop'), 'b'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({}, 'piece', 'Queen'), 'q'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({}, 'piece', 'rook'), 'r'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({ 'data-piece': 'queen' }), 'r'), false);
  assert.equal(helpers.classifyPromotionPiece(piece({}, 'piece'), 'k'), false);
  assert.equal(helpers.classifyPromotionPiece(piece({ 'data-piece': '8' }), 'n'), true);
  assert.equal(helpers.classifyPromotionPiece(piece({ 'data-piece': '9' }), 'b'), true);
});

test('content responds to ping, queryBoard and clearArrows messages', async () => {
  const rect = { left: 10, top: 20, width: 640, height: 640 };
  const { sandbox, listener, makeNode } = createSandbox({ boards: [] });
  const board = makeBoard(makeNode, rect, {
    id: 'board-single',
    className: 'board',
    attrs: { orientation: 'black' },
  });
  sandbox.document.querySelectorAll = () => [board];

  assert.equal(listener({ channel: 'other', type: 'ping' }, {}, () => {}), false);
  assert.equal(listener(null, {}, () => {}), false);
  assert.equal(listener({ channel: 'hxegine', type: 'unknown' }, {}, () => {}), false);

  const ping = await sendMessage(listener, { channel: 'hxegine', type: 'ping' });
  assert.deepEqual(ping.response, {
    ok: true,
    site: 'chess.com',
    href: 'https://www.chess.com/game',
  });
  assert.equal(ping.ret, false);

  const query = await sendMessage(listener, { channel: 'hxegine', type: 'queryBoard' });
  assert.equal(query.ret, false);
  assert.deepEqual(query.response, {
    ok: true,
    site: 'chess.com',
    href: 'https://www.chess.com/game',
    board: {
      rect,
      boardTag: 'wc-chess-board',
      boardClass: 'board',
      boardId: 'board-single',
      flipped: true,
      site: 'chess.com',
    },
  });

  board.isConnected = false;
  sandbox.document.querySelectorAll = () => [];
  const missing = await sendMessage(listener, { channel: 'hxegine', type: 'queryBoard' });
  assert.equal(missing.response.board, null);

  const cleared = await sendMessage(listener, { channel: 'hxegine', type: 'clearArrows' });
  assert.deepEqual(cleared.response, { ok: true });
});

test('observeBoard extracts screen pieces from chess.com classes and board orientation', async () => {
  const rect = { left: 100, top: 50, width: 800, height: 800 };
  const { listener, makeNode, sandbox } = createSandbox({ boards: [] });
  const board = makeBoard(makeNode, rect, {
    id: 'board-single',
    className: 'board',
    attrs: { flipped: 'false' },
  });
  board.querySelectorAll = () => pieces;
  const pieces = [];
  const makePiece = (className, col, row) => {
    const node = makeNode('div');
    node.className = className;
    node.isConnected = true;
    node.getBoundingClientRect = () => ({
      left: rect.left + col * 100,
      top: rect.top + row * 100,
      width: 100,
      height: 100,
      right: rect.left + (col + 1) * 100,
      bottom: rect.top + (row + 1) * 100,
    });
    pieces.push(node);
    return node;
  };
  // chess.com square-<file><rank> is 1-based from White's side.
  makePiece('piece wk square-51', 4, 7);
  makePiece('piece bk square-58', 4, 0);
  makePiece('piece wp square-12', 0, 6);
  makePiece('piece wp square-22', 1, 6);
  makePiece('piece wp square-32', 2, 6);
  makePiece('piece bp square-87', 7, 1);
  makePiece('piece bp square-77', 6, 1);
  makePiece('piece bp square-67', 5, 1);
  // Ignore animation ghosts and promotion UI.
  makePiece('piece wp square-44 ghost', 3, 4);
  const hidden = makePiece('piece wp square-45', 3, 3);
  hidden.isConnected = false;
  board.querySelectorAll = () => pieces;
  sandbox.document.querySelectorAll = () => [board];

  const response = await sendMessage(listener, { channel: 'hxegine', type: 'observeBoard' });
  assert.equal(response.ret, false);
  assert.equal(response.response.ok, true);
  assert.equal(response.response.site, 'chess.com');
  assert.equal(response.response.board.flipped, false);
  assert.equal(response.response.orientation, 'w');
  assert.deepEqual(response.response.viewport, { width: 1440, height: 900 });
  assert.deepEqual(response.response.pieces, [
    { piece: 'k', col: 4, row: 0 },
    { piece: 'p', col: 5, row: 1 },
    { piece: 'p', col: 6, row: 1 },
    { piece: 'p', col: 7, row: 1 },
    { piece: 'P', col: 0, row: 6 },
    { piece: 'P', col: 1, row: 6 },
    { piece: 'P', col: 2, row: 6 },
    { piece: 'K', col: 4, row: 7 },
  ]);

  board.attrs = { flipped: 'true' };
  board.querySelectorAll = () => pieces;
  const flipped = await sendMessage(listener, { channel: 'hxegine', type: 'observeBoard' });
  assert.equal(flipped.response.board.flipped, true);
  assert.equal(flipped.response.orientation, 'b');
  assert.deepEqual(flipped.response.pieces, [
    { piece: 'K', col: 3, row: 0 },
    { piece: 'P', col: 5, row: 1 },
    { piece: 'P', col: 6, row: 1 },
    { piece: 'P', col: 7, row: 1 },
    { piece: 'p', col: 0, row: 6 },
    { piece: 'p', col: 1, row: 6 },
    { piece: 'p', col: 2, row: 6 },
    { piece: 'k', col: 3, row: 7 },
  ]);
});

test('observeBoard reads lichess cg-board pieces from transforms and wrap orientation', async () => {
  const rect = { left: 20, top: 30, width: 800, height: 800 };
  const { listener, makeNode, sandbox } = createSandbox({
    hostname: 'lichess.org',
    href: 'https://lichess.org/abcdefgh',
    boards: [],
  });
  const wrap = makeNode('div');
  wrap.className = 'cg-wrap orientation-black';
  wrap.classList = { contains: (name) => name === 'orientation-black' };
  const board = makeBoard(makeNode, rect, { id: 'cg-board', className: 'cg-board' });
  board.tagName = 'CG-BOARD';
  board.parentElement = wrap;
  const pieces = [];
  const addPiece = (className, col, row) => {
    const node = makeNode('piece');
    node.className = className;
    node.isConnected = true;
    node.style = { transform: `translate(${col * 100}px, ${row * 100}px)` };
    node.getBoundingClientRect = () => ({
      left: rect.left + col * 100,
      top: rect.top + row * 100,
      width: 100,
      height: 100,
      right: rect.left + (col + 1) * 100,
      bottom: rect.top + (row + 1) * 100,
    });
    pieces.push(node);
  };
  // Black orientation: screen (0,0) is h1, screen (7,7) is a8.
  addPiece('white king', 7, 7); // a1? screen row 7 col 7 => a1 in black orientation
  addPiece('black king', 7, 0); // a8
  addPiece('white pawn', 6, 6); // b1? actually b2? keep geometry mapping test
  addPiece('black pawn', 0, 1);
  board.querySelectorAll = () => pieces;
  sandbox.document.querySelectorAll = () => [board];

  const response = await sendMessage(listener, { channel: 'hxegine', type: 'observeBoard' });
  assert.equal(response.response.site, 'lichess.org');
  assert.equal(response.response.board.flipped, true);
  assert.equal(response.response.orientation, 'b');
  assert.deepEqual(response.response.pieces, [
    { piece: 'k', col: 7, row: 0 },
    { piece: 'p', col: 0, row: 1 },
    { piece: 'P', col: 6, row: 6 },
    { piece: 'K', col: 7, row: 7 },
  ]);
});

test('content draws and clears arrows through shared arrow rendering', async () => {
  const rect = { left: 40, top: 60, width: 800, height: 800 };
  const arrowCalls = [];
  const { listener, makeNode, sandbox } = createSandbox({ boards: [], arrowCalls });
  const board = makeBoard(makeNode, rect);
  sandbox.document.querySelectorAll = () => [board];
  const look = { color: '#c94a40', thickness: 1, opacity: 0.8, style: 'solid', count: 2 };

  const explicit = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'drawArrows',
    arrows: [{ uci: 'e2e4', probability: 50, from: { x: 0.5, y: 0.5 }, to: { x: 0.6, y: 0.6 } }],
    look,
  });
  assert.equal(explicit.response.ok, true);
  assert.equal(explicit.response.drawn, true);
  assert.equal(explicit.response.board.rect.width, 800);
  assert.equal(arrowCalls.length, 1);
  assert.deepEqual(plain(arrowCalls[0].slice(1)), [
    [{ uci: 'e2e4', probability: 50, from: { x: 0.5, y: 0.5 }, to: { x: 0.6, y: 0.6 } }],
    look,
    800,
    800,
    40,
    60,
    2,
  ]);

  const live = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'drawArrows',
    live: {
      candidates: [{ move: 'd2d4', probability: 60 }],
      orientation: 'w',
    },
    look,
  });
  assert.equal(live.response.ok, true);
  assert.equal(live.response.drawn, true);
  assert.equal(arrowCalls.length, 3);
  assert.deepEqual(plain(arrowCalls[1]), [
    'plan',
    [{ move: 'd2d4', probability: 60 }],
    'w',
    2,
    '#c94a40',
  ]);
  assert.deepEqual(plain(arrowCalls[2][1]), [
    { uci: 'd2d4', probability: 60, from: { x: 0.5, y: 0.5 }, to: { x: 0.6, y: 0.6 }, color: '#c94a40' },
  ]);

  const empty = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'drawArrows',
    arrows: [],
    look,
  });
  assert.equal(empty.response.drawn, false);
  assert.equal(arrowCalls.length, 3);
  const overlay = sandbox.document.getElementById('hxegine-arrow-overlay');
  assert.equal(overlay, null);

  board.isConnected = false;
  sandbox.document.querySelectorAll = () => [];
  const noBoard = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'drawArrows',
    arrows: [{ uci: 'e2e4' }],
    look,
  });
  assert.equal(noBoard.response.drawn, false);
  assert.equal(noBoard.response.board, null);

  const cleared = await sendMessage(listener, { channel: 'hxegine', type: 'clearArrows' });
  assert.deepEqual(cleared.response, { ok: true });
});

test('content rejects invalid playMove and returns false when no promotion exists', async () => {
  const { listener } = createSandbox({ boards: [] });
  const invalid = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'playMove',
    uci: 'bad',
  });
  assert.equal(invalid.ret, true);
  assert.deepEqual(invalid.response, { ok: false, error: 'Invalid move' });

  const missingBoard = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'playMove',
    uci: 'e2e4',
  });
  assert.deepEqual(missingBoard.response, {
    ok: false,
    error: 'Chessboard not found on this page',
  });

  const promotion = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'choosePromotion',
    piece: 'k',
  });
  assert.deepEqual(promotion.response, { ok: true, chosen: false });
});

test('content dispatches synthetic click-mode pointer and mouse events on the board', async () => {
  const rect = { left: 100, top: 50, width: 800, height: 800 };
  const { listener, makeNode, sandbox } = createSandbox({ boards: [] });
  const board = makeBoard(makeNode, rect);
  board.events = [];
  sandbox.document.querySelectorAll = () => [board];

  const result = await sendMessage(listener, {
    channel: 'hxegine',
    type: 'playMove',
    uci: 'e2e4',
    color: 'w',
    mode: 'click',
    variation: 0,
  });
  assert.deepEqual(result.response, {
    ok: true,
    dispatched: true,
    site: 'chess.com',
    mode: 'click',
    uci: 'e2e4',
  });
  assert.deepEqual(
    board.events.map((event) => event.type),
    [
      'pointermove', 'mousemove',
      'pointerdown', 'mousedown',
      'pointerup', 'mouseup', 'click',
      'pointermove', 'mousemove',
      'pointerdown', 'mousedown',
      'pointerup', 'mouseup', 'click',
    ],
  );
  const firstDown = board.events.find((event) => event.type === 'pointerdown');
  const lastClick = board.events.filter((event) => event.type === 'click')[1];
  assert.equal(firstDown.clientX, 550);
  assert.equal(firstDown.clientY, 700);
  assert.equal(firstDown.buttons, 1);
  assert.equal(firstDown.pointerType, 'mouse');
  assert.equal(firstDown.isPrimary, true);
  assert.equal(lastClick.clientX, 550);
  assert.equal(lastClick.clientY, 500);
  assert.equal(lastClick.button, 0);
  assert.ok(board.events.every((event) => event.bubbles === true && event.cancelable === true));
  assert.ok(board.events.filter((event) => event.type === 'pointermove').every((event) => event.buttons === 0));
});
