import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BoardReader,
  INPUT_SIZE,
  cropFrame,
  decodeBoxes,
  lanczosCoefficients,
  makeFrame,
  preprocessImage,
  resizeRgb,
  rgbaToRgb,
} from '../src/shared/vision.js';

test('rgbaToRgb strips alpha bytes', () => {
  const rgba = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const rgb = rgbaToRgb(rgba);
  assert.deepEqual([...rgb], [1, 2, 3, 5, 6, 7, 9, 10, 11]);
  assert.equal(rgbaToRgb(new Uint8Array([1, 2, 3, 4, 5])).length, 3);
});

test('makeFrame validates dimensions and pixel length', () => {
  const frame = makeFrame(2, 1, new Uint8Array([1, 2, 3, 4, 5, 6]));
  assert.equal(frame.width, 2);
  assert.equal(frame.height, 1);
  assert.throws(() => makeFrame(0, 1, new Uint8Array()), { message: 'Invalid frame dimensions' });
  assert.throws(() => makeFrame(1.5, 1, new Uint8Array(3)), { message: 'Invalid frame dimensions' });
  assert.throws(() => makeFrame(2, 1, new Uint8Array(5)), {
    message: 'RGB frame length does not match dimensions',
  });
});

test('cropFrame extracts exact pixel rectangles', () => {
  const pixels = new Uint8Array(4 * 3 * 3);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = i % 251;
  const frame = makeFrame(4, 3, pixels);
  const crop = cropFrame(frame, [1, 1, 3, 3]);
  assert.equal(crop.width, 2);
  assert.equal(crop.height, 2);
  const expected = new Uint8Array(2 * 2 * 3);
  for (let y = 0; y < 2; y += 1) {
    const row = ((1 + y) * 4 + 1) * 3;
    expected.set(pixels.subarray(row, row + 6), y * 6);
  }
  assert.deepEqual([...crop.pixels], [...expected]);
  assert.throws(() => cropFrame(frame, [3, 0, 2, 1]), { message: 'Crop is outside the frame' });
  assert.throws(() => cropFrame(frame, [0, 0, 0, 1]), { message: 'Crop is outside the frame' });
  assert.throws(() => cropFrame(frame, [0, 0, 5, 1]), { message: 'Crop is outside the frame' });
});

test('Lanczos coefficients normalise and reduce to identity at 1:1', () => {
  const coeffs = lanczosCoefficients(8, 8);
  assert.equal(coeffs.length, 8);
  const row = coeffs[5];
  assert.equal(row.start, 3);
  assert.equal(row.weights.length, 5);
  assert.equal(row.weights[2], 1 << 22);
  for (const index of [0, 1, 3, 4]) assert.equal(Math.abs(row.weights[index]), 0);
  const down = lanczosCoefficients(640, 320);
  assert.equal(down.length, 320);
  for (const entry of down) {
    assert.ok(entry.weights.length > 0);
    const sum = entry.weights.reduce((total, weight) => total + weight, 0);
    assert.ok(Math.abs(sum - (1 << 22)) <= entry.weights.length);
  }
});

test('resizeRgb preserves size, uniform colours and averages a 2-to-1 downscale', () => {
  const pixels = new Uint8Array([0, 0, 0, 255, 255, 255]);
  const frame = makeFrame(2, 1, pixels);
  const same = resizeRgb(frame, 2, 1);
  assert.deepEqual([...same.pixels], [...pixels]);
  const uniform = makeFrame(4, 4, new Uint8Array(4 * 4 * 3).fill(90));
  const resized = resizeRgb(uniform, 2, 2);
  assert.equal(resized.width, 2);
  assert.equal(resized.height, 2);
  assert.ok([...resized.pixels].every((value) => value === 90));
  const halved = resizeRgb(frame, 1, 1);
  assert.equal(halved.width, 1);
  assert.equal(halved.height, 1);
  assert.ok(halved.pixels[0] >= 125 && halved.pixels[0] <= 130, String(halved.pixels[0]));
  assert.throws(() => resizeRgb(frame, 0, 1), { message: 'Invalid resize dimensions' });
});

test('preprocessImage letterboxes and packs CHW planes', () => {
  const pixels = new Uint8Array(640 * 320 * 3);
  for (let i = 0; i < 640 * 320; i += 1) {
    pixels[i * 3] = 255;
    pixels[i * 3 + 1] = 0;
    pixels[i * 3 + 2] = 128;
  }
  const frame = makeFrame(640, 320, pixels);
  const { tensor, transform } = preprocessImage(frame);
  assert.deepEqual(transform, { xOffset: 0, yOffset: 160, scale: 1 });
  assert.equal(tensor.length, 3 * INPUT_SIZE * INPUT_SIZE);
  const plane = INPUT_SIZE * INPUT_SIZE;
  assert.equal(tensor[0], 0);
  assert.equal(tensor[plane], 0);
  assert.equal(tensor[2 * plane], 0);
  const row = 160 * INPUT_SIZE + 10;
  assert.equal(tensor[row], 1);
  assert.equal(tensor[plane + row], 0);
  assert.ok(Math.abs(tensor[2 * plane + row] - 128 / 255) < 1e-6);
  assert.equal(tensor[159 * INPUT_SIZE + 10], 0);
  assert.equal(tensor[480 * INPUT_SIZE + 10], 0);
});

test('preprocessImage scales non-square frames into the letterbox', () => {
  const pixels = new Uint8Array(160 * 160 * 3).fill(200);
  const frame = makeFrame(160, 160, pixels);
  const { tensor, transform } = preprocessImage(frame);
  assert.equal(transform.scale, 4);
  assert.equal(transform.xOffset, 0);
  assert.equal(transform.yOffset, 0);
  const center = 320 * INPUT_SIZE + 320;
  assert.ok(Math.abs(tensor[center] - 200 / 255) < 0.01);
  assert.ok(Math.abs(tensor[INPUT_SIZE * INPUT_SIZE + center] - 200 / 255) < 0.01);
  const widthOnly = makeFrame(320, 640, new Uint8Array(320 * 640 * 3));
  const result = preprocessImage(widthOnly);
  assert.deepEqual(result.transform, { xOffset: 160, yOffset: 0, scale: 1 });
});

test('decodeBoxes converts model output rows into pixel-space boxes', () => {
  const rows = new Float32Array(1800);
  rows.set([100, 80, 300, 280, 0.9, 12], 0);
  rows.set([10, 10, 20, 20, 0.5, 11], 6);
  rows.set([0, 0, 10, 10, 0.51, 5], 12);
  rows.set([50, 60, 130, 160, 0.75, 0], 18);
  const boxes = decodeBoxes(rows, { xOffset: 0, yOffset: 0, scale: 1 });
  assert.equal(boxes.length, 3);
  assert.deepEqual(boxes[0], {
    x: 100,
    y: 80,
    width: 200,
    height: 200,
    confidence: Math.fround(0.9),
    class_id: 12,
  });
  assert.deepEqual(boxes[1], {
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    confidence: Math.fround(0.51),
    class_id: 5,
  });
  const scaled = decodeBoxes(rows, { xOffset: 10, yOffset: 20, scale: 2 });
  assert.deepEqual(scaled[2], {
    x: 20,
    y: 20,
    width: 40,
    height: 50,
    confidence: Math.fround(0.75),
    class_id: 0,
  });
});

test('decodeBoxes rejects malformed model output', () => {
  assert.throws(() => decodeBoxes(new Float32Array(1799), { xOffset: 0, yOffset: 0, scale: 1 }), {
    message: 'Expected model output [1,300,6]',
  });
  assert.throws(() => decodeBoxes(null, { xOffset: 0, yOffset: 0, scale: 1 }), {
    message: 'Expected model output [1,300,6]',
  });
  const nan = new Float32Array(1800);
  nan.set([NaN, 0, 10, 10, 0.9, 1], 0);
  assert.throws(() => decodeBoxes(nan, { xOffset: 0, yOffset: 0, scale: 1 }), {
    message: 'Model emitted non-finite values',
  });
  const badClass = new Float32Array(1800);
  badClass.set([0, 0, 10, 10, 0.9, 13], 0);
  assert.throws(() => decodeBoxes(badClass, { xOffset: 0, yOffset: 0, scale: 1 }), {
    message: 'Model emitted an invalid box/class',
  });
  const fractional = new Float32Array(1800);
  fractional.set([0, 0, 10, 10, 0.9, 1.5], 0);
  assert.throws(() => decodeBoxes(fractional, { xOffset: 0, yOffset: 0, scale: 1 }), {
    message: 'Model emitted an invalid box/class',
  });
  const inverted = new Float32Array(1800);
  inverted.set([10, 0, 5, 10, 0.9, 1], 0);
  assert.throws(() => decodeBoxes(inverted, { xOffset: 0, yOffset: 0, scale: 1 }), {
    message: 'Model emitted an invalid box/class',
  });
});

function validBoxesAt(width) {
  const square = width / 8;
  const center = (col, row) => ({
    x: col * square + square * 0.4,
    y: row * square + square * 0.4,
    width: square * 0.2,
    height: square * 0.2,
    confidence: 0.9,
  });
  return [
    { x: 0, y: 0, width, height: width, confidence: 0.9, class_id: 12 },
    { ...center(4, 7), class_id: 11 },
    { ...center(4, 0), class_id: 5 },
  ];
}

test('BoardReader returns valid initial positions without refinement', async () => {
  let calls = 0;
  const boxes = validBoxesAt(10);
  const reader = new BoardReader(async () => {
    calls += 1;
    return boxes.map((box) => ({ ...box }));
  });
  const frame = makeFrame(10, 10, new Uint8Array(300));
  const found = await reader.getPositions(frame, true);
  assert.deepEqual(found, boxes);
  assert.equal(calls, 1);
  assert.equal(reader.inferenceCount, 1);
  const unrefined = await reader.getPositions(frame, false);
  assert.deepEqual(unrefined, boxes);
  assert.equal(calls, 2);
});

test('BoardReader refines a detected board region and offsets boxes', async () => {
  const calls = [];
  const reader = new BoardReader(async (frame) => {
    calls.push([frame.width, frame.height]);
    if (frame.width === 100) {
      return [{ x: 10, y: 10, width: 80, height: 80, confidence: 0.9, class_id: 12 }];
    }
    if (frame.width === 88) {
      const square = 11;
      return [
        { x: 0, y: 0, width: 88, height: 88, confidence: 0.9, class_id: 12 },
        {
          x: 4.5 * square - 1,
          y: 7.5 * square - 1,
          width: 2,
          height: 2,
          confidence: 0.9,
          class_id: 11,
        },
        {
          x: 4.5 * square - 1,
          y: 0.5 * square - 1,
          width: 2,
          height: 2,
          confidence: 0.9,
          class_id: 5,
        },
      ];
    }
    return [];
  });
  const frame = makeFrame(100, 100, new Uint8Array(30000));
  const found = await reader.getPositions(frame, true);
  assert.deepEqual(calls, [[100, 100], [88, 88]]);
  assert.equal(found[0].x, 6);
  assert.equal(found[0].y, 6);
  assert.equal(found[0].width, 88);
  assert.equal(found[1].x, 4.5 * 11 - 1 + 6);
  assert.equal(found[2].y, 0.5 * 11 - 1 + 6);
  assert.equal(reader.inferenceCount, 2);
});

test('BoardReader scans grid regions and eventually returns null', async () => {
  const reader = new BoardReader(async () => []);
  const frame = makeFrame(640, 640, new Uint8Array(640 * 640 * 3));
  const found = await reader.getPositions(frame, true);
  assert.equal(found, null);
  assert.equal(reader.inferenceCount, 10);
});

test('BoardReader enforces the 64-inference search bound', async () => {
  const reader = new BoardReader(async () => []);
  for (let i = 0; i < 64; i += 1) await reader.runPredict(null);
  await assert.rejects(() => reader.runPredict(null), {
    message: 'Refined search exceeded the inference limit',
  });
});
