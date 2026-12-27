// Content script: board DOM discovery, click-through SVG arrow overlay and synthetic move input.
// Runs in the isolated world on supported chess sites. Site DOM changes can require selector updates.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const Arrows = globalThis.HxArrows;
  const ROOT_ID = 'hxegine-arrow-overlay';
  const OVERLAY_ATTR = 'data-hxegine-overlay';
  const state = {
    arrows: [],
    look: null,
    boardSelector: null,
    raf: null,
    boardEl: null,
    signature: '',
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function siteName() {
    const host = location.hostname.replace(/^www\./, '');
    if (host.endsWith('chess.com')) return 'chess.com';
    if (host.endsWith('lichess.org')) return 'lichess.org';
    if (host.endsWith('chess24.com')) return 'chess24.com';
    if (host.endsWith('chess.org')) return 'chess.org';
    return host;
  }

  function candidateSelectors() {
    const site = siteName();
    if (site === 'lichess.org') return ['cg-board', '.cg-wrap', 'lila-board'];
    if (site === 'chess.com') return ['wc-chess-board', 'chess-board', '#board-single', '#board', '.board'];
    if (site === 'chess24.com') return ['chess-board', '.board', '#board', '.board-container'];
    if (site === 'chess.org') return ['chess-board', '#board', '.chessboard', '.board'];
    return ['chess-board', 'wc-chess-board', 'cg-board', '#board', '.board'];
  }

  function visibleRect(el) {
    if (!el || !(el instanceof Element)) return null;
    if (el.closest(`[${OVERLAY_ATTR}]`)) return null;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) return null;
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return null;
    return rect;
  }

  function findBoard() {
    if (
      state.boardEl &&
      state.boardEl.isConnected &&
      !state.boardEl.closest(`[${OVERLAY_ATTR}]`)
    ) {
      const rect = visibleRect(state.boardEl);
      if (rect) {
        return {el: state.boardEl, rect, squareness: Math.abs(1 - rect.width / rect.height), selector: state.boardSelector};
      }
      state.boardEl = null;
    }
    const selectors = state.boardSelector ? [state.boardSelector, ...candidateSelectors()] : candidateSelectors();
    const seen = new Set();
    const candidates = [];
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const el of nodes) {
        if (seen.has(el)) continue;
        seen.add(el);
        const rect = visibleRect(el);
        if (!rect) continue;
        const ratio = rect.width / rect.height;
        const squareness = Math.abs(1 - ratio);
        candidates.push({el, rect, squareness, selector});
      }
    }
    candidates.sort((a, b) => {
      const aGood = a.squareness < 0.12 ? 0 : 1;
      const bGood = b.squareness < 0.12 ? 0 : 1;
      if (aGood !== bGood) return aGood - bGood;
      if (aGood === 0) return b.rect.width * b.rect.height - a.rect.width * a.rect.height;
      return a.squareness - b.squareness;
    });
    const found = candidates[0] ?? null;
    if (found) {
      state.boardSelector = found.selector;
      state.boardEl = found.el;
    }
    return found;
  }

  function classTokens(el) {
    const raw = el?.className?.baseVal ?? el?.className ?? '';
    return String(raw).split(/\s+/).filter(Boolean);
  }

  function boardOrientation(el) {
    const inspect = (node) => {
      if (!node) return null;
      for (const attr of ['flipped', 'data-flipped', 'orientation', 'data-orientation']) {
        if (!node.getAttribute) continue;
        const value = String(node.getAttribute(attr) ?? '').trim().toLowerCase();
        if (value === 'true' || value === '1' || value === 'black' || value === 'b') return 'b';
        if (value === 'false' || value === '0' || value === 'white' || value === 'w') return 'w';
        if (attr === 'flipped' && node.hasAttribute?.(attr) && (value === '' || value === 'flipped')) return 'b';
      }
      const classes = classTokens(node).map((token) => token.toLowerCase());
      if (
        classes.includes('flipped') ||
        classes.includes('orientation-black') ||
        classes.includes('black-bottom')
      ) {
        return 'b';
      }
      if (classes.includes('orientation-white') || classes.includes('white-bottom')) return 'w';
      return null;
    };
    let current = el;
    for (let depth = 0; current && depth < 6; depth += 1) {
      const found = inspect(current);
      if (found) return found;
      current = current.parentElement ?? null;
    }
    const wrap = el?.closest?.('.cg-wrap, .board, wc-chess-board, chess-board');
    return wrap ? inspect(wrap) : null;
  }

  function boardInfo() {
    const found = findBoard();
    if (!found) return null;
    const {el, rect} = found;
    const orientation = boardOrientation(el);
    const flipped = orientation === 'b' ? true : orientation === 'w' ? false : null;
    return {
      rect: {left: rect.left, top: rect.top, width: rect.width, height: rect.height},
      boardTag: el.tagName.toLowerCase(),
      boardClass: typeof el.className === 'string' ? el.className : '',
      boardId: el.id || '',
      flipped,
      site: siteName(),
    };
  }

  const PIECE_ROLE_WORDS = {
    pawn: 'p',
    knight: 'n',
    bishop: 'b',
    rook: 'r',
    queen: 'q',
    king: 'k',
  };
  const SKIPPED_PIECE_CLASSES = new Set([
    'ghost',
    'fading',
    'dragging',
    'drag',
    'anim',
    'animation',
    'promotion-piece',
  ]);

  function parsePieceDescriptor(text) {
    const normalized = String(text ?? '').trim().toLowerCase().replace(/[_\s]+/g, '-');
    if (!normalized) return {color: null, role: null};
    let color = null;
    let role = null;
    const compact = normalized.match(/(?:^|[^a-z])([wb])([pnbrqk])(?=$|[^a-z])/);
    if (compact) {
      color = compact[1];
      role = compact[2];
    }
    if (!role) {
      for (const [word, letter] of Object.entries(PIECE_ROLE_WORDS)) {
        if (new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(normalized)) {
          role = letter;
          break;
        }
      }
    }
    if (!color) {
      if (/(^|[^a-z])white([^a-z]|$)/.test(normalized) || /(^|[^a-z])w([^a-z]|$)/.test(normalized)) {
        color = 'w';
      } else if (/(^|[^a-z])black([^a-z]|$)/.test(normalized) || /(^|[^a-z])b([^a-z]|$)/.test(normalized)) {
        color = 'b';
      }
    }
    if (!role) {
      const single = normalized.match(/(?:^|[^a-z])([pnbrqk])(?=$|[^a-z])/);
      if (single) role = single[1];
    }
    return {color, role};
  }

  function pieceFromElement(el) {
    let color = null;
    let role = null;
    const merge = (value) => {
      const parsed = parsePieceDescriptor(value);
      if (!color && parsed.color) color = parsed.color;
      if (!role && parsed.role) role = parsed.role;
    };
    for (const token of classTokens(el)) merge(token);
    for (const attr of [
      'data-piece',
      'data-piece-type',
      'data-role',
      'aria-label',
      'title',
      'alt',
    ]) {
      merge(el.getAttribute?.(attr));
    }
    let image = null;
    try {
      image = typeof el.querySelector === 'function' ? el.querySelector('img[alt], img[title], image') : null;
    } catch {
      image = null;
    }
    if (image) {
      merge(image.getAttribute?.('alt'));
      merge(image.getAttribute?.('title'));
      merge(image.getAttribute?.('href'));
      merge(image.getAttribute?.('xlink:href'));
    }
    if (!color || !role) return null;
    return color === 'w' ? role.toUpperCase() : role;
  }

  function parseSquareName(value) {
    const match = String(value ?? '').trim().toLowerCase().match(/^([a-h])([1-8])$/);
    if (!match) return null;
    return {file: match[1].charCodeAt(0) - 97, rank: Number(match[2]) - 1};
  }

  function explicitSquare(el) {
    for (const attr of ['data-square', 'data-key', 'square']) {
      const square = parseSquareName(el.getAttribute?.(attr));
      if (square) return square;
    }
    for (const token of classTokens(el)) {
      const match = String(token).toLowerCase().match(/^square-([1-8])([1-8])$/);
      if (match) return {file: Number(match[1]) - 1, rank: Number(match[2]) - 1};
    }
    return null;
  }

  function screenSquareOf(el, boardRect) {
    const squareWidth = boardRect.width / 8;
    const squareHeight = boardRect.height / 8;
    if (!(squareWidth > 0) || !(squareHeight > 0)) return null;
    let rect = null;
    try {
      rect = el.getBoundingClientRect?.();
    } catch {
      rect = null;
    }
    if (rect && rect.width > 0 && rect.height > 0) {
      const col = Math.floor((rect.left + rect.width / 2 - boardRect.left) / squareWidth);
      const row = Math.floor((rect.top + rect.height / 2 - boardRect.top) / squareHeight);
      if (col >= 0 && col < 8 && row >= 0 && row < 8) return {col, row};
    }
    const styleText = String(el.style?.transform || el.getAttribute?.('style') || '');
    const transform = styleText.match(
      /translate(?:3d)?\(\s*(-?[\d.]+)px(?:\s*,\s*|\s+)(-?[\d.]+)px/,
    );
    if (transform) {
      const col = Math.round(Number(transform[1]) / squareWidth);
      const row = Math.round(Number(transform[2]) / squareHeight);
      if (col >= 0 && col < 8 && row >= 0 && row < 8) return {col, row};
    }
    return null;
  }

  function queryDeep(root, selector) {
    const results = [];
    const seen = new Set();
    const visit = (scope) => {
      if (!scope || typeof scope.querySelectorAll !== 'function') return;
      let matches;
      try {
        matches = scope.querySelectorAll(selector);
      } catch {
        matches = [];
      }
      for (const node of matches) {
        if (!seen.has(node)) {
          seen.add(node);
          results.push(node);
        }
      }
      let children;
      try {
        children = scope.querySelectorAll('*');
      } catch {
        children = [];
      }
      for (const node of children) {
        if (node.shadowRoot) visit(node.shadowRoot);
      }
    };
    visit(root);
    return results;
  }

  function inferOrientation(pieces) {
    let whiteBottom = 0;
    let blackBottom = 0;
    let whiteRowSum = 0;
    let whiteCount = 0;
    let blackRowSum = 0;
    let blackCount = 0;
    for (const item of pieces) {
      if (item.square && item.screen) {
        if (item.screen.col === item.square.file && item.screen.row === 7 - item.square.rank) {
          whiteBottom += 1;
        }
        if (item.screen.col === 7 - item.square.file && item.screen.row === item.square.rank) {
          blackBottom += 1;
        }
      }
      if (item.screen) {
        if (item.piece === item.piece.toUpperCase()) {
          whiteRowSum += item.screen.row;
          whiteCount += 1;
        } else {
          blackRowSum += item.screen.row;
          blackCount += 1;
        }
      }
    }
    if (whiteBottom !== blackBottom) return whiteBottom > blackBottom ? 'w' : 'b';
    if (whiteCount > 0 && blackCount > 0 && whiteRowSum / whiteCount !== blackRowSum / blackCount) {
      return whiteRowSum / whiteCount > blackRowSum / blackCount ? 'w' : 'b';
    }
    return null;
  }

  function extractBoardState(el, boardRect) {
    const orientationHint = boardOrientation(el);
    const selectors = [
      'piece',
      '.piece',
      '[data-piece]',
      '[data-piece-type]',
      '[class*="piece" i]',
      'img[alt]',
    ].join(', ');
    const descriptors = [];
    for (const node of queryDeep(el, selectors)) {
      if (node === el) continue;
      if (node.closest?.(`[${OVERLAY_ATTR}]`)) continue;
      if (node.closest?.('[class*="promotion" i], [id*="promotion" i], [data-promotion]')) continue;
      const classes = classTokens(node).map((token) => token.toLowerCase());
      if (classes.some((token) => SKIPPED_PIECE_CLASSES.has(token))) continue;
      if (!isVisible(node)) continue;
      const piece = pieceFromElement(node);
      if (!piece) continue;
      const square = explicitSquare(node);
      const screen = screenSquareOf(node, boardRect);
      if (!square && !screen) continue;
      descriptors.push({piece, square, screen});
    }
    const orientation = orientationHint ?? inferOrientation(descriptors) ?? 'w';
    const byScreen = new Map();
    for (const item of descriptors) {
      let col;
      let row;
      if (item.square) {
        col = orientation === 'w' ? item.square.file : 7 - item.square.file;
        row = orientation === 'w' ? 7 - item.square.rank : item.square.rank;
      } else if (item.screen) {
        col = item.screen.col;
        row = item.screen.row;
      } else {
        continue;
      }
      byScreen.set(row * 8 + col, item.piece);
    }
    const pieces = [...byScreen.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([key, piece]) => ({piece, col: key % 8, row: Math.floor(key / 8)}));
    return {pieces, orientation};
  }

  function observeBoard() {
    const found = findBoard();
    const viewport = {
      width: Math.max(0, Math.round(Number(globalThis.innerWidth) || 0)),
      height: Math.max(0, Math.round(Number(globalThis.innerHeight) || 0)),
    };
    if (!found) return {board: null, pieces: [], orientation: null, viewport};
    const board = boardInfo();
    const {pieces, orientation} = extractBoardState(found.el, found.rect);
    return {board, pieces, orientation, viewport};
  }

  function ensureOverlay() {
    let host = document.getElementById(ROOT_ID);
    if (host && !host.hasAttribute(OVERLAY_ATTR)) host.remove();
    if (!host) {
      host = document.createElement('div');
      host.id = ROOT_ID;
      host.setAttribute(OVERLAY_ATTR, 'true');
      host.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;margin:0;padding:0;border:0;background:transparent;overflow:hidden;';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;';
      host.appendChild(svg);
      (document.documentElement || document.body).appendChild(host);
    }
    return host.firstElementChild;
  }

  function removeOverlay() {
    document.getElementById(ROOT_ID)?.remove();
  }

  function stopLoop() {
    if (state.raf !== null) {
      cancelAnimationFrame(state.raf);
      state.raf = null;
    }
  }

  function drawArrows() {
    if (!state.arrows?.length) {
      state.signature = '';
      removeOverlay();
      stopLoop();
      return false;
    }
    const info = boardInfo();
    if (!info) {
      state.signature = '';
      removeOverlay();
      return false;
    }
    const rect = info.rect;
    const signature = JSON.stringify([
      Math.round(rect.left * 2),
      Math.round(rect.top * 2),
      Math.round(rect.width * 2),
      Math.round(rect.height * 2),
      window.devicePixelRatio || 1,
      state.look,
      state.arrows.map((a) => [a.uci, a.probability, a.from?.x, a.from?.y, a.to?.x, a.to?.y]),
    ]);
    if (signature === state.signature) return true;
    state.signature = signature;
    const svg = ensureOverlay();
    Arrows.renderArrows(
      svg,
      state.arrows,
      state.look ?? {},
      rect.width,
      rect.height,
      rect.left,
      rect.top,
      window.devicePixelRatio || 1,
    );
    return true;
  }

  let resizeObserver = null;
  function ensureLoop() {
    if (!state.arrows?.length) {
      stopLoop();
      return;
    }
    if (state.raf !== null) return;
    const tick = () => {
      if (!state.arrows?.length) {
        state.raf = null;
        return;
      }
      if (!document.hidden) drawArrows();
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
    if (typeof ResizeObserver !== 'undefined' && !resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        state.signature = '';
        if (state.arrows.length) drawArrows();
      });
      const target = state.boardEl ?? document.body;
      if (target) resizeObserver.observe(target);
    }
  }

  let redrawQueued = false;
  function queueRedraw() {
    if (redrawQueued || !state.arrows.length) return;
    redrawQueued = true;
    requestAnimationFrame(() => {
      redrawQueued = false;
      state.signature = '';
      drawArrows();
    });
  }
  addEventListener('scroll', queueRedraw, {passive: true, capture: true});
  addEventListener('resize', queueRedraw, {passive: true});
  addEventListener('pagehide', () => {
    removeOverlay();
    stopLoop();
  });

  // ---------------------------------------------------------------------------
  // Synthetic pointer input. Events are dispatched on the element under each point
  // with both pointer and mouse families so site-specific handlers receive them.

  function squareCenter(rect, square, color) {
    const file = square.charCodeAt(0) - 97;
    const rank = square.charCodeAt(1) - 49;
    let col = file;
    let row = 7 - rank;
    if (color === 'b') {
      col = 7 - col;
      row = 7 - row;
    }
    return {
      x: rect.left + (col + 0.5) * (rect.width / 8),
      y: rect.top + (row + 0.5) * (rect.height / 8),
    };
  }

  function jitterPoint(point, rect, variation, rng) {
    const amount = (rect.width / 8) * 0.16 * clamp(variation, 0, 1);
    return {
      x: point.x + (rng() * 2 - 1) * amount,
      y: point.y + (rng() * 2 - 1) * amount,
    };
  }

  function makeRng() {
    let seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    return () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };
  }

  function fire(target, type, x, y, extra = {}) {
    const pressed = 'buttons' in extra
      ? extra.buttons
      : (type === 'pointerdown' || type === 'mousedown' || type === 'pointermove' || type === 'mousemove' ? 1 : 0);
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: x + window.screenX,
      screenY: y + window.screenY,
      button: type === 'click' || type.endsWith('up') ? 0 : 0,
      buttons: pressed,
      detail: type === 'click' ? 1 : 0,
      ...extra,
    };
    let event;
    if (type.startsWith('pointer')) {
      event = new PointerEvent(type, {
        ...init,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        width: 1,
        height: 1,
        pressure: pressed ? 0.5 : 0,
      });
    } else {
      event = new MouseEvent(type, init);
    }
    target.dispatchEvent(event);
  }

  function targetAt(x, y, board) {
    const el = document.elementFromPoint(x, y);
    if (el && !el.closest(`[${OVERLAY_ATTR}]`)) return el;
    return board;
  }

  function dispatchAt(type, point, board, extra = {}) {
    const target = targetAt(point.x, point.y, board);
    fire(target, type, point.x, point.y, extra);
    return target;
  }

  function hover(point, board) {
    dispatchAt('pointermove', point, board, {buttons: 0});
    dispatchAt('mousemove', point, board, {buttons: 0});
  }

  function press(point, board) {
    dispatchAt('pointerdown', point, board, {buttons: 1});
    dispatchAt('mousedown', point, board, {buttons: 1});
  }

  function release(point, board, click = false) {
    dispatchAt('pointerup', point, board, {buttons: 0});
    dispatchAt('mouseup', point, board, {buttons: 0});
    if (click) dispatchAt('click', point, board, {buttons: 0});
  }

  function bezierPoints(from, to, steps, variation, rng) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const perp = {x: -dy / length, y: dx / length};
    const bend = (rng() * 2 - 1) * Math.min(length * 0.18, 48) * clamp(variation, 0, 1);
    const c1 = {
      x: from.x + dx * 0.3 + perp.x * bend,
      y: from.y + dy * 0.3 + perp.y * bend,
    };
    const c2 = {
      x: from.x + dx * 0.7 + perp.x * bend * 0.65,
      y: from.y + dy * 0.7 + perp.y * bend * 0.65,
    };
    const points = [];
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const u = 1 - t;
      points.push({
        x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
        y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y,
      });
    }
    return points;
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    return true;
  }

  const PIECE_NAMES = {q: 'queen', r: 'rook', b: 'bishop', n: 'knight'};
  const PIECE_IDS = {
    q: new Set(['q', 'queen', '10', '4', 'wq', 'bq']),
    r: new Set(['r', 'rook', '7', '1', 'wr', 'br']),
    b: new Set(['b', 'bishop', '9', '3', 'wb', 'bb']),
    n: new Set(['n', 'knight', '8', '2', 'wn', 'bn']),
  };

  function classifyPromotionPiece(el, piece) {
    const wanted = new Set(PIECE_IDS[piece]);
    const name = PIECE_NAMES[piece];
    const attrs = [
      el.getAttribute('data-piece'),
      el.getAttribute('data-piece-type'),
      el.getAttribute('data-role'),
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      el.getAttribute('alt'),
    ].filter(Boolean).join(' ').toLowerCase();
    const classes = String(el.className?.baseVal ?? el.className ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    for (const token of [attrs, ...classes]) {
      if (!token) continue;
      if (wanted.has(token)) return true;
      if (token.includes(name)) return true;
      if (/\b(w?q|b?q)\b/.test(token) && piece === 'q') return true;
      if (/\b(w?r|b?r)\b/.test(token) && piece === 'r') return true;
      if (/\b(w?b|b?b)\b/.test(token) && piece === 'b') return true;
      if (/\b(w?n|b?n)\b/.test(token) && piece === 'n') return true;
    }
    const text = String(el.textContent ?? '').trim().toLowerCase();
    return text === name || text === piece;
  }

  function promotionContainers() {
    const selectors = [
      '[class*="promotion" i]',
      '[id*="promotion" i]',
      '[data-testid*="promotion" i]',
      '[data-promotion]',
    ];
    const seen = new Set();
    const containers = [];
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        if (seen.has(node) || !isVisible(node)) continue;
        seen.add(node);
        containers.push(node);
      }
    }
    return containers;
  }

  function findPromotionTarget(piece) {
    if (!PIECE_NAMES[piece]) return null;
    const containers = promotionContainers();
    const candidateSelectors = [
      '[data-piece]',
      '[data-piece-type]',
      'piece',
      'button',
      '[role="button"]',
      '[role="menuitem"]',
      '[class*="piece" i]',
      '[class*="queen" i], [class*="rook" i], [class*="bishop" i], [class*="knight" i]',
    ];
    for (let i = containers.length - 1; i >= 0; i -= 1) {
      const container = containers[i];
      const seen = new Set();
      const matches = [];
      for (const selector of candidateSelectors) {
        let nodes;
        try {
          nodes = container.querySelectorAll(selector);
        } catch {
          continue;
        }
        for (const node of nodes) {
          if (seen.has(node) || node === container || !isVisible(node)) continue;
          seen.add(node);
          const rect = node.getBoundingClientRect();
          if (rect.width > 240 || rect.height > 240) continue;
          if (!classifyPromotionPiece(node, piece)) continue;
          matches.push(node);
        }
      }
      if (matches.length) {
        const rect = matches[0].getBoundingClientRect();
        return {el: matches[0], x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
      }
    }
    // Some layouts toggle a class on the board itself; look for direct piece children.
    for (const selector of ['cg-board piece', 'wc-chess-board .piece', 'chess-board .piece']) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      const matches = [];
      for (const node of nodes) {
        if (!isVisible(node)) continue;
        const rect = node.getBoundingClientRect();
        if (rect.width > 240 || rect.height > 240) continue;
        if (!classifyPromotionPiece(node, piece)) continue;
        const parent = node.parentElement;
        const parentPromotion = parent && /promotion/i.test(
          `${parent.className?.baseVal ?? parent.className ?? ''} ${parent.id ?? ''}`,
        );
        if (!parentPromotion) continue;
        matches.push(node);
      }
      if (matches.length) {
        const rect = matches[0].getBoundingClientRect();
        return {el: matches[0], x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
      }
    }
    return null;
  }

  async function choosePromotion(piece, rng = Math.random) {
    const target = findPromotionTarget(piece);
    if (!target) return false;
    const point = {x: target.x, y: target.y};
    await sleep(20 + rng() * 30);
    hover(point, target.el);
    press(point, target.el);
    await sleep(25 + rng() * 25);
    release(point, target.el, true);
    return true;
  }

  async function playMove(message) {
    const uci = String(message.uci || '');
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error('Invalid move');
    const found = findBoard();
    if (!found) throw new Error('Chessboard not found on this page');
    const info = boardInfo();
    const rect = info.rect;
    const color = message.color === 'b' ? 'b' : 'w';
    const mode = message.mode === 'click' ? 'click' : 'drag';
    const variation = clamp(Number(message.variation) || 0, 0, 1);
    const rng = makeRng();
    const from = jitterPoint(squareCenter(rect, uci.slice(0, 2), color), rect, variation, rng);
    const to = jitterPoint(squareCenter(rect, uci.slice(2, 4), color), rect, variation, rng);
    const board = found.el;
    const duration = (mode === 'drag' ? 180 : 90) + rng() * 150 * (0.5 + variation);

    if (mode === 'drag') {
      hover(from, board);
      await sleep(20 + rng() * 30);
      press(from, board);
      await sleep(55 + rng() * 55);
      const steps = Math.round(12 + variation * 12);
      const points = bezierPoints(from, to, steps, variation, rng);
      for (const point of points) {
        await sleep(Math.max(4, duration / steps));
        dispatchAt('pointermove', point, board, {buttons: 1});
        dispatchAt('mousemove', point, board, {buttons: 1});
      }
      await sleep(25 + rng() * 45);
      release(to, board, false);
    } else {
      hover(from, board);
      await sleep(45 + rng() * 45);
      press(from, board);
      await sleep(35 + rng() * 40);
      release(from, board, true);
      await sleep(75 + rng() * 65);
      hover(to, board);
      await sleep(35 + rng() * 30);
      press(to, board);
      await sleep(35 + rng() * 40);
      release(to, board, true);
    }
    return {ok: true, dispatched: true, site: siteName(), mode, uci};
  }

  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.channel !== 'hxegine') return false;
    const type = message.type;
    if (type === 'ping') {
      sendResponse({ok: true, site: siteName(), href: location.href});
      return false;
    }
    if (type === 'queryBoard') {
      sendResponse({ok: true, board: boardInfo(), site: siteName(), href: location.href});
      return false;
    }
    if (type === 'observeBoard') {
      sendResponse({ok: true, site: siteName(), href: location.href, ...observeBoard()});
      return false;
    }
    if (type === 'drawArrows') {
      const look = message.look ?? {};
      state.look = look;
      if (Array.isArray(message.arrows)) {
        state.arrows = message.arrows;
      } else if (message.live) {
        state.arrows = Arrows.planArrows(
          message.live.candidates,
          message.live.orientation,
          look.count,
          look.color,
        );
      } else {
        state.arrows = [];
      }
      state.signature = '';
      const drawn = drawArrows();
      ensureLoop();
      sendResponse({ok: true, drawn, board: boardInfo()});
      return false;
    }
    if (type === 'clearArrows') {
      state.arrows = [];
      state.look = null;
      state.signature = '';
      stopLoop();
      removeOverlay();
      sendResponse({ok: true});
      return false;
    }
    if (type === 'choosePromotion') {
      choosePromotion(String(message.piece || '').toLowerCase())
        .then((chosen) => sendResponse({ok: true, chosen}))
        .catch((error) => sendResponse({ok: false, error: error?.message ?? String(error)}));
      return true;
    }
    if (type === 'playMove') {
      playMove(message)
        .then((result) => sendResponse(result))
        .catch((error) => sendResponse({ok: false, error: error?.message ?? String(error)}));
      return true;
    }
    return false;
  });

  // Remove any stale overlay from an extension reload/navigation lifecycle.
  removeOverlay();

  globalThis.__hxegineContent = {
    siteName,
    squareCenter,
    jitterPoint,
    bezierPoints,
    classifyPromotionPiece,
    PIECE_NAMES,
    parsePieceDescriptor,
    boardOrientation,
    observeBoard,
  };
})();
