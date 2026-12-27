// Arrow planning and SVG rendering shared by the dashboard preview and content-script overlays.
// Loaded as a classic script (content scripts cannot use ES modules) and exposes globalThis.HxArrows.
// Geometry matches app/lib/arrow_overlay.dart and Android ArrowOverlay.kt.
(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ARROW_CANDIDATE_PALETTE = ['#E0A13C', '#4A9FD8', '#5FB878', '#B58AD8', '#E87A8E'];
  const MIN_DISTANCE_SQ = 70 * 70;

  function parseRgb(hex) {
    const text = String(hex || '').replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(text)) return [0xc9, 0x4a, 0x40];
    const value = parseInt(text, 16);
    return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
  }

  function distanceSq(a, b) {
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  }

  /** Returns three candidate colors: chosen primary plus distinct fixed companions. */
  function arrowCandidateColors(baseColor) {
    const colors = [parseRgb(baseColor)];
    const palette = ARROW_CANDIDATE_PALETTE.map(parseRgb);
    for (const candidate of palette) {
      if (colors.length === 3) break;
      if (colors.every((c) => distanceSq(candidate, c) >= MIN_DISTANCE_SQ)) colors.push(candidate);
    }
    while (colors.length < 3) {
      let best = null;
      let bestScore = -1;
      for (const candidate of palette) {
        if (colors.some((c) => c[0] === candidate[0] && c[1] === candidate[1] && c[2] === candidate[2])) continue;
        const closest = Math.min(...colors.map((c) => distanceSq(candidate, c)));
        if (closest > bestScore) {
          bestScore = closest;
          best = candidate;
        }
      }
      if (!best) break;
      colors.push(best);
    }
    return colors.map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join(''));
  }

  function arrowLayerAlpha(opacity) {
    const value = Number(opacity);
    const clamped = Number.isFinite(value) ? Math.min(1, Math.max(0.2, value)) : 0.8;
    return Math.min(250, Math.max(16, Math.round(clamped * 255)));
  }

  function blendedArrowAlpha(pixelAlpha, layerAlpha) {
    if (pixelAlpha <= 0 || layerAlpha <= 0) return 0;
    const layer = Math.min(250, Math.max(1, layerAlpha));
    return Math.min(layer, Math.max(1, Math.round((Math.min(255, Math.max(0, pixelAlpha)) * layer + 127) / 255)));
  }

  function arrowStroke(boardWidth, boardHeight, density, thickness) {
    return Math.max(4 * density, Math.min(boardWidth, boardHeight) * 0.017) * thickness;
  }

  function arrowFontSize(boardWidth, boardHeight, density) {
    return Math.max(11 * density, Math.min(Math.min(boardWidth, boardHeight) * 0.033, 20 * density));
  }

  function parseMove(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text)) return null;
    const fromFile = text.charCodeAt(0) - 97;
    const fromRank = text.charCodeAt(1) - 49;
    const toFile = text.charCodeAt(2) - 97;
    const toRank = text.charCodeAt(3) - 49;
    return {
      value: text,
      from: {file: fromFile, row: 7 - fromRank},
      to: {file: toFile, row: 7 - toRank},
    };
  }

  function squareToScreen(square, orientation) {
    if (orientation === 'b') return {col: 7 - square.file, row: 7 - square.row};
    return {col: square.file, row: square.row};
  }

  /**
   * Convert ranked UCI candidates into board-normalized arrows. Coordinates run from 0 to 1
   * over the board rectangle, with the given orientation at the bottom of the screen.
   */
  function planArrows(candidates, orientation, count = 3, baseColor = '#c94a40') {
    const colors = arrowCandidateColors(baseColor);
    const limit = Math.min(3, Math.max(1, Math.trunc(Number(count) || 3)));
    const arrows = [];
    for (const candidate of candidates ?? []) {
      if (arrows.length >= limit) break;
      const mv = parseMove(candidate?.mv ?? candidate?.move ?? '');
      if (!mv) continue;
      const from = squareToScreen(mv.from, orientation);
      const to = squareToScreen(mv.to, orientation);
      const probability = Math.min(100, Math.max(0, Math.round(Number(candidate.probability) || 0)));
      arrows.push({
        uci: mv.value,
        from: {x: (from.col + 0.5) / 8, y: (from.row + 0.5) / 8},
        to: {x: (to.col + 0.5) / 8, y: (to.row + 0.5) / 8},
        probability,
        color: colors[arrows.length % colors.length],
      });
    }
    return arrows;
  }

  /**
   * Line and arrowhead segments in board-local pixels. Coordinates exclude the board origin so
   * callers can place the result in either an SVG viewport or a fixed page overlay.
   */
  function arrowGeometry(arrow, boardWidth, boardHeight, density = 1, thickness = 1, style = 'solid', index = 0) {
    const safeDensity = Number.isFinite(density) && density > 0 ? Math.min(8, Math.max(0.5, density)) : 1;
    const safeThickness = Number.isFinite(thickness) ? Math.min(2, Math.max(0.6, thickness)) : 1;
    const x1 = arrow.from.x * boardWidth;
    const y1 = arrow.from.y * boardHeight;
    const x2 = arrow.to.x * boardWidth;
    const y2 = arrow.to.y * boardHeight;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    if (length < 1) return null;
    const ux = dx / length;
    const uy = dy / length;
    const stroke = arrowStroke(boardWidth, boardHeight, safeDensity, safeThickness);
    const headLength = stroke * 3.1;
    const headHalf = stroke * 2.15;
    const start = Math.min(length * 0.16, stroke * 2.2);
    const end = Math.max(start + 1, length - headLength * 0.82);
    const ax = x1 + ux * start;
    const ay = y1 + uy * start;
    const bx = x1 + ux * end;
    const by = y1 + uy * end;
    const tipDistance = Math.max(0, length - stroke * 0.35);
    const tipX = x1 + ux * tipDistance;
    const tipY = y1 + uy * tipDistance;
    const baseX = tipX - ux * headLength;
    const baseY = tipY - uy * headLength;
    const perpX = -uy;
    const perpY = ux;
    return {
      x1, y1, x2, y2, ax, ay, bx, by,
      length,
      stroke,
      lineWidth: stroke * (index === 0 ? 1.15 : 1.0),
      headStroke: Math.max(1.5 * safeDensity, stroke * 0.55),
      headLength,
      headHalf,
      tip: [tipX, tipY],
      base: [baseX, baseY],
      perp: [perpX, perpY],
      head: [
        [tipX, tipY],
        [baseX + perpX * headHalf, baseY + perpY * headHalf],
        [baseX - perpX * headHalf, baseY - perpY * headHalf],
      ],
      fontSize: arrowFontSize(boardWidth, boardHeight, safeDensity),
      density: safeDensity,
      style,
      color: arrow.color,
      probability: arrow.probability,
    };
  }

  /** Label box placement replicating Flutter's clamp against the board rectangle. */
  function arrowLabelGeometry(arrow, geometry, boardWidth, boardHeight, density, index) {
    const text = `${Math.min(100, Math.max(0, Math.round(Number(arrow.probability) || 0)))}%`;
    const fontSize = geometry.fontSize;
    const padH = fontSize * 0.42;
    const padV = fontSize * 0.22;
    const boxW = text.length * fontSize * 0.62 + padH * 2;
    const boxH = fontSize + padV * 2;
    const midX = (arrow.from.x + arrow.to.x) * 0.5 * boardWidth;
    const midY = (arrow.from.y + arrow.to.y) * 0.5 * boardHeight;
    const side = index % 2 === 0 ? 1 : -1;
    const shift = geometry.stroke * 2.1 + boxH * 0.45;
    const edge = 2 * density;
    const perpX = geometry.perp[0];
    const perpY = geometry.perp[1];
    const left = Math.min(
      Math.max(boardWidth - boxW - edge, edge),
      Math.max(edge, midX + perpX * shift * side - boxW / 2),
    );
    const top = Math.min(
      Math.max(boardHeight - boxH - edge, edge),
      Math.max(edge, midY + perpY * shift * side - boxH / 2),
    );
    return {
      text,
      left,
      top,
      boxW,
      boxH,
      corner: Math.min(boxH * 0.32, 9 * density),
      fontSize,
      edgeWidth: Math.max(1.5 * density, density),
    };
  }

  function svgElement(name, attrs) {
    const el = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    return el;
  }

  /**
   * Draw up to `look.count` arrows into an SVG element. Arrows are positioned relative to the
   * board rectangle at (originX, originY); bounds clamping uses the board rectangle itself.
   */
  function renderArrows(svg, arrows, look, boardWidth, boardHeight, originX, originY, density) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const safeDensity = Number.isFinite(density) && density > 0 ? Math.min(8, Math.max(0.5, density)) : 1;
    const colorText = String(look?.color ?? '#c94a40');
    const colors = arrowCandidateColors(colorText);
    const thickness = Number(look?.thickness);
    const safeThickness = Number.isFinite(thickness) ? Math.min(2, Math.max(0.6, thickness)) : 1;
    const opacityValue = Number(look?.opacity);
    const opacity = Number.isFinite(opacityValue) ? Math.min(1, Math.max(0.2, opacityValue)) : 0.8;
    const style = ['solid', 'dashed', 'outline'].includes(look?.style) ? look.style : 'solid';
    const count = Math.min(3, Math.max(1, Math.trunc(Number(look?.count) || 3)));
    const group = svgElement('g', {opacity: (arrowLayerAlpha(opacity) / 255).toFixed(4)});
    svg.appendChild(group);
    const selected = (arrows ?? []).slice(0, count);
    for (let index = selected.length - 1; index >= 0; index -= 1) {
      const arrow = selected[index];
      const geometry = arrowGeometry(arrow, boardWidth, boardHeight, safeDensity, safeThickness, style, index);
      if (!geometry) continue;
      const color = colors[index % colors.length];
      const ox = originX;
      const oy = originY;
      if (style === 'dashed') {
        const dash = geometry.stroke * 2.4;
        const gap = geometry.stroke * 1.6;
        const segment = geometry.length;
        const fromDistance = Math.min(segment * 0.16, geometry.stroke * 2.2);
        const toDistance = Math.max(fromDistance + 1, segment - geometry.headLength * 0.82);
        const span = toDistance - fromDistance;
        let position = 0;
        const ux = (geometry.x2 - geometry.x1) / geometry.length;
        const uy = (geometry.y2 - geometry.y1) / geometry.length;
        while (position < span) {
          const segmentEnd = Math.min(position + dash, span);
          const ax = geometry.x1 + ux * (fromDistance + position);
          const ay = geometry.y1 + uy * (fromDistance + position);
          const bx = geometry.x1 + ux * (fromDistance + segmentEnd);
          const by = geometry.y1 + uy * (fromDistance + segmentEnd);
          group.appendChild(svgElement('line', {
            x1: ox + ax, y1: oy + ay, x2: ox + bx, y2: oy + by,
            stroke: color, 'stroke-width': geometry.lineWidth, 'stroke-linecap': 'round',
          }));
          position = segmentEnd + gap;
        }
      } else {
        group.appendChild(svgElement('line', {
          x1: ox + geometry.ax, y1: oy + geometry.ay,
          x2: ox + geometry.bx, y2: oy + geometry.by,
          stroke: color, 'stroke-width': geometry.lineWidth, 'stroke-linecap': 'round',
        }));
      }
      const head = svgElement('path', {
        d: `M ${ox + geometry.head[0][0]} ${oy + geometry.head[0][1]} L ${ox + geometry.head[1][0]} ${oy + geometry.head[1][1]} L ${ox + geometry.head[2][0]} ${oy + geometry.head[2][1]} Z`,
        fill: style === 'outline' ? 'none' : color,
        stroke: style === 'outline' ? color : 'none',
        'stroke-width': style === 'outline' ? geometry.headStroke : 0,
        'stroke-linejoin': 'round',
      });
      group.appendChild(head);
      const label = arrowLabelGeometry(arrow, geometry, boardWidth, boardHeight, safeDensity, index);
      group.appendChild(svgElement('rect', {
        x: ox + label.left,
        y: oy + label.top,
        width: label.boxW,
        height: label.boxH,
        rx: label.corner,
        fill: '#211617',
        stroke: color,
        'stroke-width': label.edgeWidth,
      }));
      const text = svgElement('text', {
        x: ox + label.left + label.boxW / 2,
        y: oy + label.top + label.boxH / 2 + label.fontSize * 0.35,
        'text-anchor': 'middle',
        fill: '#F6EAE7',
        'font-family': 'system-ui, -apple-system, Segoe UI, sans-serif',
        'font-size': label.fontSize,
        'font-weight': '700',
      });
      text.textContent = label.text;
      group.appendChild(text);
    }
    return group;
  }

  globalThis.HxArrows = {
    ARROW_CANDIDATE_PALETTE,
    arrowCandidateColors,
    arrowLayerAlpha,
    blendedArrowAlpha,
    arrowStroke,
    arrowFontSize,
    planArrows,
    arrowGeometry,
    arrowLabelGeometry,
    renderArrows,
  };
})();
