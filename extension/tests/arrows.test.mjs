import assert from 'node:assert/strict';
import test from 'node:test';
import '../src/shared/arrows.js';

const {
  ARROW_CANDIDATE_PALETTE,
  arrowCandidateColors,
  arrowFontSize,
  arrowGeometry,
  arrowLabelGeometry,
  arrowLayerAlpha,
  arrowStroke,
  blendedArrowAlpha,
  planArrows,
  renderArrows,
} = globalThis.HxArrows;

test('candidate arrow colors keep the chosen base and add distinct companions', () => {
  const colors = arrowCandidateColors(' #C94A40 ');
  assert.equal(colors.length, 3);
  assert.equal(colors[0], '#c94a40');
  assert.equal(new Set(colors).size, 3);
  const missing = arrowCandidateColors('not-a-color');
  assert.equal(missing[0], '#c94a40');
  assert.equal(new Set([...colors, ...missing]).size, 3);
  assert.ok(ARROW_CANDIDATE_PALETTE.every((hex) => /^#[0-9a-f]{6}$/i.test(hex)));
  assert.deepEqual(arrowCandidateColors('#c94a40'), colors);
});

test('alpha, stroke and font formulas clamp at their bounds', () => {
  assert.equal(arrowLayerAlpha(0.8), 204);
  assert.equal(arrowLayerAlpha(0), 51);
  assert.equal(arrowLayerAlpha(2), 250);
  assert.equal(arrowLayerAlpha(Number.NaN), 204);
  assert.equal(arrowLayerAlpha(-1), 51);

  assert.equal(blendedArrowAlpha(0, 200), 0);
  assert.equal(blendedArrowAlpha(200, 0), 0);
  assert.equal(blendedArrowAlpha(255, 255), 250);
  assert.equal(blendedArrowAlpha(255, 204), 204);
  assert.equal(blendedArrowAlpha(100, 255), 99);
  assert.equal(blendedArrowAlpha(128, 128), 65);

  assert.ok(Math.abs(arrowStroke(800, 800, 1, 1) - 13.6) < 1e-9);
  assert.ok(Math.abs(arrowStroke(400, 400, 1, 1) - 6.8) < 1e-9);
  assert.equal(arrowStroke(200, 200, 1, 1), 4);
  assert.ok(Math.abs(arrowStroke(800, 800, 2, 0.5) - 6.8) < 1e-9);

  assert.equal(arrowFontSize(800, 800, 1), 20);
  assert.equal(arrowFontSize(200, 200, 1), 11);
  assert.equal(arrowFontSize(200, 200, 2), 22);
  assert.ok(Math.abs(arrowFontSize(800, 400, 1) - 13.2) < 1e-9);
});

test('planArrows normalises UCI candidates for both orientations', () => {
  const candidates = [
    { mv: 'e2e4', probability: 54.6 },
    { move: 'g1f3', probability: -2 },
    { mv: 'invalid' },
    { mv: 'e7e8q', probability: 140 },
    { mv: 'd2d4', probability: 20 },
  ];
  const white = planArrows(candidates, 'w', 3, '#c94a40');
  assert.equal(white.length, 3);
  assert.deepEqual(white[0], {
    uci: 'e2e4',
    from: { x: 4.5 / 8, y: 6.5 / 8 },
    to: { x: 4.5 / 8, y: 4.5 / 8 },
    probability: 55,
    color: arrowCandidateColors('#c94a40')[0],
  });
  assert.equal(white[1].uci, 'g1f3');
  assert.equal(white[1].probability, 0);
  assert.equal(white[2].uci, 'e7e8q');
  assert.equal(white[2].probability, 100);
  assert.equal(new Set(white.map((a) => a.color)).size, 3);

  const black = planArrows([{ mv: 'e2e4', probability: 50 }], 'b', 1, '#94c7a4');
  assert.deepEqual(black[0].from, { x: 3.5 / 8, y: 1.5 / 8 });
  assert.deepEqual(black[0].to, { x: 3.5 / 8, y: 3.5 / 8 });
  assert.equal(black[0].color, '#94c7a4');
  assert.equal(planArrows(null, 'w').length, 0);
  assert.equal(planArrows(candidates, 'w', 2).length, 2);
  assert.equal(planArrows(candidates, 'w', 0).length, 3);
  assert.equal(planArrows(candidates, 'w', 9).length, 3);
});

test('arrowGeometry matches the Flutter/Android arrow formulas', () => {
  const arrow = {
    uci: 'e2e4',
    from: { x: 4.5 / 8, y: 6.5 / 8 },
    to: { x: 4.5 / 8, y: 4.5 / 8 },
    probability: 50,
    color: '#c94a40',
  };
  const geometry = arrowGeometry(arrow, 800, 800, 1, 1, 'solid', 0);
  assert.equal(geometry.x1, 450);
  assert.equal(geometry.y1, 650);
  assert.equal(geometry.x2, 450);
  assert.equal(geometry.y2, 450);
  assert.equal(geometry.length, 200);
  assert.ok(Math.abs(geometry.stroke - 13.6) < 1e-9);
  assert.ok(Math.abs(geometry.headLength - 13.6 * 3.1) < 1e-9);
  assert.ok(Math.abs(geometry.headHalf - 13.6 * 2.15) < 1e-9);
  assert.ok(Math.abs(geometry.ax - 450) < 1e-9);
  assert.ok(Math.abs(geometry.ay - (650 - 13.6 * 2.2)) < 1e-9);
  assert.ok(Math.abs(geometry.by - (650 - (200 - 13.6 * 3.1 * 0.82))) < 1e-9);
  assert.ok(Math.abs(geometry.tip[0] - 450) < 1e-9);
  assert.ok(Math.abs(geometry.tip[1] - (650 - (200 - 13.6 * 0.35))) < 1e-9);
  assert.deepEqual(geometry.perp, [1, 0]);
  assert.ok(Math.abs(geometry.lineWidth - 13.6 * 1.15) < 1e-9);
  assert.ok(Math.abs(geometry.headStroke - Math.max(1.5, 13.6 * 0.55)) < 1e-9);
  assert.equal(geometry.fontSize, 20);
  assert.equal(geometry.style, 'solid');
  assert.equal(geometry.color, '#c94a40');

  const second = arrowGeometry(arrow, 800, 800, 1, 1, 'outline', 1);
  assert.ok(Math.abs(second.lineWidth - 13.6) < 1e-9);
  assert.equal(second.style, 'outline');
  assert.ok(Math.abs(second.head[1][0] - (450 + 13.6 * 2.15)) < 1e-9);

  const clamped = arrowGeometry(arrow, 800, 800, 100, 99, 'dashed', 0);
  assert.equal(clamped.density, 8);
  assert.ok(Math.abs(clamped.stroke - Math.max(4 * 8, 13.6) * 2) < 1e-9);
  assert.equal(clamped.fontSize, 11 * 8);
  assert.equal(arrowGeometry({ ...arrow, to: arrow.from }, 800, 800, 1, 1), null);
});

test('arrowLabelGeometry clamps labels inside the board rectangle', () => {
  const arrow = {
    uci: 'e2e4',
    from: { x: 4.5 / 8, y: 6.5 / 8 },
    to: { x: 4.5 / 8, y: 4.5 / 8 },
    probability: 50,
    color: '#c94a40',
  };
  const geometry = arrowGeometry(arrow, 800, 800, 1, 1, 'solid', 0);
  const label = arrowLabelGeometry(arrow, geometry, 800, 800, 1, 0);
  assert.equal(label.text, '50%');
  assert.equal(label.fontSize, 20);
  assert.ok(Math.abs(label.boxW - (3 * 20 * 0.62 + 20 * 0.42 * 2)) < 1e-9);
  assert.ok(Math.abs(label.boxH - (20 + 20 * 0.22 * 2)) < 1e-9);
  const shift = 13.6 * 2.1 + label.boxH * 0.45;
  assert.ok(Math.abs(label.left - (450 + shift - label.boxW / 2)) < 1e-9);
  assert.ok(Math.abs(label.top - (550 - label.boxH / 2)) < 1e-9);
  assert.equal(label.corner, 9);
  assert.equal(label.edgeWidth, 1.5);

  const flipped = arrowLabelGeometry(arrow, geometry, 800, 800, 1, 1);
  assert.ok(Math.abs(flipped.left - (450 - shift - label.boxW / 2)) < 1e-9);
  const edgeArrow = { ...arrow, from: { x: 0, y: 0 }, to: { x: 0, y: 0.01 }, probability: 100 };
  const edgeGeometry = arrowGeometry(edgeArrow, 800, 800, 1, 1, 'solid', 0);
  const edgeLabel = arrowLabelGeometry(edgeArrow, edgeGeometry, 800, 800, 1, 0);
  assert.ok(edgeLabel.left >= 2 && edgeLabel.left <= 800 - edgeLabel.boxW - 2);
  assert.ok(edgeLabel.top >= 2 && edgeLabel.top <= 800 - edgeLabel.boxH - 2);
  assert.equal(edgeLabel.text, '100%');
});

test('renderArrows builds grouped SVG nodes for solid, dashed and outline styles', () => {
  const created = [];
  const makeNode = (name) => {
    const node = {
      name,
      attrs: {},
      children: [],
      textContent: '',
      get firstChild() {
        return this.children[0] ?? null;
      },
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const index = this.children.indexOf(child);
        if (index >= 0) this.children.splice(index, 1);
        return child;
      },
    };
    created.push(node);
    return node;
  };
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElementNS(namespace, name) {
      assert.equal(namespace, 'http://www.w3.org/2000/svg');
      return makeNode(name);
    },
  };
  try {
    const svg = makeNode('svg');
    const arrows = planArrows(
      [
        { mv: 'e2e4', probability: 54 },
        { mv: 'd2d4', probability: 21 },
        { mv: 'g1f3', probability: 12 },
      ],
      'w',
      3,
      '#c94a40',
    );
    const look = {
      color: '#c94a40',
      thickness: 1.2,
      opacity: 0.8,
      style: 'dashed',
      count: 3,
    };
    const group = renderArrows(svg, arrows, look, 800, 800, 40, 60, 1);
    assert.equal(svg.children.length, 1);
    assert.equal(group.name, 'g');
    assert.equal(group.attrs.opacity, (204 / 255).toFixed(4));
    assert.equal(svg.children[0], group);
    // Three arrows each contribute line segments, a head and a label box/text.
    const lines = group.children.filter((child) => child.name === 'line');
    const paths = group.children.filter((child) => child.name === 'path');
    const rects = group.children.filter((child) => child.name === 'rect');
    const texts = group.children.filter((child) => child.name === 'text');
    assert.ok(lines.length > 3, `expected dashed line segments, got ${lines.length}`);
    assert.equal(paths.length, 3);
    assert.equal(rects.length, 3);
    assert.equal(texts.length, 3);
    assert.ok(lines.every((line) => line.attrs.stroke === '#c94a40' || line.attrs.stroke.startsWith('#')));
    assert.ok(paths.every((path) => /^#[0-9a-f]{6}$/.test(path.attrs.fill)));
    assert.deepEqual(paths.map((path) => path.attrs.fill), [
      arrowCandidateColors('#c94a40')[2],
      arrowCandidateColors('#c94a40')[1],
      '#c94a40',
    ]);
    assert.ok(paths.every((path) => path.attrs.stroke === 'none'));
    assert.ok(rects.every((rect) => rect.attrs.fill === '#211617'));
    assert.ok(texts.every((text) => text.attrs.fill === '#F6EAE7'));
    assert.deepEqual(texts.map((t) => t.textContent).sort(), ['12%', '21%', '54%'].sort());

    const solidSvg = makeNode('svg');
    const solid = renderArrows(solidSvg, arrows, { ...look, style: 'solid', count: 1 }, 800, 800, 0, 0, 1);
    assert.equal(solid.children.filter((child) => child.name === 'line').length, 1);
    assert.equal(solid.children.filter((child) => child.name === 'text').length, 1);
    assert.equal(solid.children.filter((child) => child.name === 'text')[0].textContent, '54%');

    const outlineSvg = makeNode('svg');
    renderArrows(outlineSvg, arrows, { ...look, style: 'outline' }, 800, 800, 0, 0, 1);
    const outlinePaths = outlineSvg.children[0].children.filter((child) => child.name === 'path');
    const outlinePath = outlinePaths[outlinePaths.length - 1];
    assert.equal(outlinePath.attrs.fill, 'none');
    assert.equal(outlinePath.attrs.stroke, '#c94a40');
    assert.equal(outlinePath.attrs['stroke-width'], String(Math.max(1.5, 13.6 * 1.2 * 0.55)));

    // Unknown style falls back to solid; invalid look values use defaults.
    const fallbackSvg = makeNode('svg');
    renderArrows(fallbackSvg, arrows, { style: 'zigzag', thickness: 9, opacity: 9, count: 0, color: 'bad' }, 800, 800, 0, 0, 1);
    const fallbackGroup = fallbackSvg.children[0];
    const fallbackPaths = fallbackGroup.children.filter((child) => child.name === 'path');
    assert.equal(fallbackPaths[fallbackPaths.length - 1].attrs.fill, '#c94a40');
    assert.equal(fallbackPaths.length, 3);
    assert.deepEqual(
      fallbackGroup.children.filter((child) => child.name === 'text').map((t) => t.textContent).sort(),
      ['12%', '21%', '54%'],
    );
  } finally {
    globalThis.document = previousDocument;
  }
});

test('renderArrows draws nothing for an empty list but still returns a group', () => {
  const previousDocument = globalThis.document;
  const makeNode = (name) => ({
    name,
    attrs: {},
    children: [],
    get firstChild() {
      return this.children[0] ?? null;
    },
    setAttribute(key, value) {
      this.attrs[key] = value;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter((item) => item !== child);
      return child;
    },
  });
  globalThis.document = { createElementNS: (_ns, name) => makeNode(name) };
  try {
    const svg = makeNode('svg');
    const stale = makeNode('g');
    svg.appendChild(stale);
    const group = renderArrows(svg, [], {}, 800, 800, 0, 0, 1);
    assert.equal(svg.children.length, 1);
    assert.equal(group.children.length, 0);
    assert.equal(group.attrs.opacity, (204 / 255).toFixed(4));
  } finally {
    globalThis.document = previousDocument;
  }
});
