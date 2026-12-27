// Pillow-compatible Lanczos letterbox preprocessing, model output decoding and refined board search.
import { BOARD_DETECTION_CONFIDENCE } from './config.js';
import { CHESSBOARD_CLASS_ID, getFenFromPosition } from './chess.js';

export const INPUT_SIZE = 640;
const PRECISION = 1 << 22;
const MAX_INFERENCES = 64;

export function rgbaToRgb(rgba) {
  const count = Math.floor(rgba.length / 4);
  const rgb = new Uint8Array(count * 3);
  for (let i = 0, j = 0; i < count; i += 1, j += 1) {
    const a = i * 4;
    const b = j * 3;
    rgb[b] = rgba[a];
    rgb[b + 1] = rgba[a + 1];
    rgb[b + 2] = rgba[a + 2];
  }
  return rgb;
}

export function makeFrame(width, height, pixels) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid frame dimensions');
  }
  const count = width * height;
  if (count > 64 * 1024 * 1024 || pixels.length !== count * 3) {
    throw new Error('RGB frame length does not match dimensions');
  }
  return { width, height, pixels };
}

export function cropFrame(frame, [left, top, right, bottom]) {
  if (left >= right || top >= bottom || left < 0 || top < 0 || right > frame.width || bottom > frame.height) {
    throw new Error('Crop is outside the frame');
  }
  const width = right - left;
  const height = bottom - top;
  const out = new Uint8Array(width * height * 3);
  const rowBytes = width * 3;
  for (let y = 0; y < height; y += 1) {
    const from = ((top + y) * frame.width + left) * 3;
    out.set(frame.pixels.subarray(from, from + rowBytes), y * rowBytes);
  }
  return makeFrame(width, height, out);
}

function sinc(x) {
  if (x === 0) return 1;
  const px = x * Math.PI;
  return Math.sin(px) / px;
}

/** JPEG/Pillow-style Lanczos coefficients for one axis, quantized to 22-bit fixed point. */
export function lanczosCoefficients(input, output) {
  const scale = input / output;
  const filterScale = Math.max(scale, 1);
  const support = 3 * filterScale;
  const result = [];
  for (let x = 0; x < output; x += 1) {
    const center = (x + 0.5) * scale;
    const start = Math.max(0, Math.trunc(center - support + 0.5));
    const end = Math.min(input, Math.trunc(center + support + 0.5));
    const raw = [];
    let total = 0;
    for (let i = start; i < end; i += 1) {
      const distance = (i - center + 0.5) / filterScale;
      let w = 0;
      if (distance >= -3 && distance < 3) w = sinc(distance) * sinc(distance / 3);
      raw.push(w);
      total += w;
    }
    const weights = raw.map((w) => (total === 0 ? 0 : Math.sign((w / total) * PRECISION) * Math.round(Math.abs((w / total) * PRECISION))));
    result.push({ start, weights });
  }
  return result;
}

function clampByte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/** Resize packed RGB using separable Lanczos, matching native/runtime/src/vision/preprocess.rs. */
export function resizeRgb(frame, width, height) {
  if (width <= 0 || height <= 0 || width * height > 64 * 1024 * 1024) throw new Error('Invalid resize dimensions');
  const { width: w, height: h, pixels } = frame;
  let horizontal;
  if (width === w) {
    horizontal = pixels;
  } else {
    horizontal = new Uint8Array(width * h * 3);
    const coeffs = lanczosCoefficients(w, width);
    for (let x = 0; x < width; x += 1) {
      const { start, weights } = coeffs[x];
      for (let y = 0; y < h; y += 1) {
        const rowBase = y * w * 3;
        const outBase = (y * width + x) * 3;
        for (let channel = 0; channel < 3; channel += 1) {
          let sum = PRECISION / 2;
          for (let k = 0; k < weights.length; k += 1) {
            sum += pixels[rowBase + (start + k) * 3 + channel] * weights[k];
          }
          horizontal[outBase + channel] = clampByte(Math.floor(sum / PRECISION));
        }
      }
    }
  }
  if (height === h) return makeFrame(width, height, horizontal);
  const out = new Uint8Array(width * height * 3);
  const coeffs = lanczosCoefficients(h, height);
  for (let y = 0; y < height; y += 1) {
    const { start, weights } = coeffs[y];
    for (let x = 0; x < width; x += 1) {
      const outBase = (y * width + x) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        let sum = PRECISION / 2;
        for (let k = 0; k < weights.length; k += 1) {
          sum += horizontal[((start + k) * width + x) * 3 + channel] * weights[k];
        }
        out[outBase + channel] = clampByte(Math.floor(sum / PRECISION));
      }
    }
  }
  return makeFrame(width, height, out);
}

/** Letterbox the frame to 640×640 and build a CHW float32 tensor. */
export function preprocessImage(frame) {
  const scale = Math.min(INPUT_SIZE / frame.width, INPUT_SIZE / frame.height);
  const width = Math.floor(frame.width * scale);
  const height = Math.floor(frame.height * scale);
  const resized = resizeRgb(frame, width, height);
  const xOffset = Math.floor((INPUT_SIZE - width) / 2);
  const yOffset = Math.floor((INPUT_SIZE - height) / 2);
  const plane = INPUT_SIZE * INPUT_SIZE;
  const tensor = new Float32Array(3 * plane);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = (y * width + x) * 3;
      const target = (y + yOffset) * INPUT_SIZE + x + xOffset;
      tensor[target] = resized.pixels[source] / 255;
      tensor[plane + target] = resized.pixels[source + 1] / 255;
      tensor[2 * plane + target] = resized.pixels[source + 2] / 255;
    }
  }
  return { tensor, transform: { xOffset, yOffset, scale } };
}

/** Decode the model's [1,300,6] rows into pixel-space detection boxes. */
export function decodeBoxes(rows, transform) {
  if (!rows || rows.length !== 1800) throw new Error('Expected model output [1,300,6]');
  const boxes = [];
  const scale = Math.fround(transform.scale);
  const xOffset = Math.fround(transform.xOffset);
  const yOffset = Math.fround(transform.yOffset);
  for (let i = 0; i < 1800; i += 6) {
    const r = [
      Math.fround(rows[i]),
      Math.fround(rows[i + 1]),
      Math.fround(rows[i + 2]),
      Math.fround(rows[i + 3]),
      Math.fround(rows[i + 4]),
      Math.fround(rows[i + 5]),
    ];
    if (r.some((v) => !Number.isFinite(v))) throw new Error('Model emitted non-finite values');
    if (r[4] <= BOARD_DETECTION_CONFIDENCE) continue;
    if (r[5] < 0 || r[5] > 12 || !Number.isInteger(r[5]) || r[2] < r[0] || r[3] < r[1]) {
      throw new Error('Model emitted an invalid box/class');
    }
    boxes.push({
      x: Math.trunc(Math.fround(Math.fround(r[0] - xOffset) / scale)),
      y: Math.trunc(Math.fround(Math.fround(r[1] - yOffset) / scale)),
      width: Math.trunc(Math.fround(Math.fround(r[2] - r[0]) / scale)),
      height: Math.trunc(Math.fround(Math.fround(r[3] - r[1]) / scale)),
      confidence: r[4],
      class_id: r[5],
    });
  }
  return boxes;
}

function validBoxes(boxes) {
  return boxes.length > 0 && !!getFenFromPosition('w', boxes);
}

/** Mirrors BoardReader in native/runtime/src/vision/mod.rs; `predict(frame)` is async. */
export class BoardReader {
  constructor(predict) {
    this.predict = predict;
    this.inferenceCount = 0;
  }

  async runPredict(frame) {
    if (this.inferenceCount >= MAX_INFERENCES) throw new Error('Refined search exceeded the inference limit');
    this.inferenceCount += 1;
    return this.predict(frame);
  }

  async predictRegion(frame, rect) {
    const crop = cropFrame(frame, rect);
    const boxes = await this.runPredict(crop);
    for (const b of boxes) {
      b.x += rect[0];
      b.y += rect[1];
    }
    return boxes;
  }

  async refineBoard(frame, boxes) {
    for (const b of boxes.filter((box) => box.class_id === CHESSBOARD_CLASS_ID)) {
      const padding = Math.max(b.width, b.height) * 0.05;
      const rect = [
        Math.trunc(Math.max(0, b.x - padding)),
        Math.trunc(Math.max(0, b.y - padding)),
        Math.trunc(Math.min(frame.width, Math.max(0, b.x + b.width + padding))),
        Math.trunc(Math.min(frame.height, Math.max(0, b.y + b.height + padding))),
      ];
      if (rect[2] <= rect[0] || rect[3] <= rect[1]) continue;
      const refined = await this.predictRegion(frame, rect);
      if (validBoxes(refined)) return refined;
    }
    return null;
  }

  async getPositions(frame, refined) {
    this.inferenceCount = 0;
    const boxes = await this.runPredict(frame);
    if (!refined || validBoxes(boxes)) return boxes.length ? boxes : null;
    const refinedBoxes = await this.refineBoard(frame, boxes);
    if (refinedBoxes) return refinedBoxes;
    const size = Math.max(1, Math.min(frame.width, frame.height, Math.floor(Math.max(frame.width, frame.height) / 2)));
    const xs = [...new Set([0, Math.floor((frame.width - size) / 2), frame.width - size])].sort((a, b) => a - b);
    const ys = [...new Set([0, Math.floor((frame.height - size) / 2), frame.height - size])].sort((a, b) => a - b);
    for (const top of ys) {
      for (const left of xs) {
        const region = await this.predictRegion(frame, [left, top, left + size, top + size]);
        const found = await this.refineBoard(frame, region);
        if (found) return found;
        if (validBoxes(region)) return region;
      }
    }
    return null;
  }
}
