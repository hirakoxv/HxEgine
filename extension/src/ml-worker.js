// ONNX Runtime Web worker for board detection and Maia-2 inference.
import * as ort from './vendor/ort/ort.wasm.bundle.min.mjs';
import { parseVocabulary } from './shared/config.js';
import { encodeMaia, legalOdds, ratingCategory } from './shared/maia.js';
import {
  BoardReader,
  INPUT_SIZE,
  decodeBoxes,
  makeFrame,
  preprocessImage,
  rgbaToRgb,
} from './shared/vision.js';

ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.logLevel = 'error';

let detectionSession = null;
let detectionInput = 'images';
let detectionOutput = 'output0';
let maiaSession = null;
let maiaInputs = [];
let maiaOutputs = [];
let vocabulary = null;

function metadataList(session, which) {
  const metadata = which === 'input' ? session.inputMetadata : session.outputMetadata;
  return Array.isArray(metadata) ? metadata : null;
}

function metadataType(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const value = entry.type ?? entry.dataType ?? entry.elementType ?? entry.tensorType;
  return typeof value === 'string' ? value.toLowerCase() : null;
}

function metadataDims(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const value = entry.dims ?? entry.dimensions ?? entry.shape;
  return Array.isArray(value) ? value.map(Number) : null;
}

function sameDims(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((value, i) => actual[i] === value)
  );
}

function validateDetectionModel(session) {
  if (session.inputNames.length !== 1 || session.outputNames.length !== 1) {
    throw new Error('Expected one model input and output');
  }
  const inputs = metadataList(session, 'input');
  const outputs = metadataList(session, 'output');
  for (const [list, expected] of [
    [inputs, ['float32']],
    [outputs, ['float32']],
  ]) {
    if (!list || list.length !== 1) continue;
    const type = metadataType(list[0]);
    if (type !== null && type !== expected[0]) {
      throw new Error('Model must use f32 input [1,3,640,640] and output [1,300,6]');
    }
  }
  if (inputs && inputs.length === 1) {
    const dims = metadataDims(inputs[0]);
    if (dims && !sameDims(dims, [1, 3, 640, 640])) {
      throw new Error('Model must use f32 input [1,3,640,640] and output [1,300,6]');
    }
  }
  if (outputs && outputs.length === 1) {
    const dims = metadataDims(outputs[0]);
    if (dims && !sameDims(dims, [1, 300, 6])) {
      throw new Error('Model must use f32 input [1,3,640,640] and output [1,300,6]');
    }
  }
}

function validateMaiaModel(session) {
  if (session.inputNames.length !== 3 || session.outputNames.length !== 2) {
    throw new Error('This file is not the expected Maia-2 model');
  }
  const inputs = metadataList(session, 'input');
  const outputs = metadataList(session, 'output');
  if (inputs && inputs.length === 3) {
    const types = inputs.map(metadataType);
    if (
      types.every((type) => type !== null) &&
      (types[0] !== 'float32' || types[1] !== 'int64' || types[2] !== 'int64')
    ) {
      throw new Error('This file is not the expected Maia-2 model');
    }
  }
  if (outputs && outputs.length === 2) {
    const type = metadataType(outputs[0]);
    if (type !== null && type !== 'float32') {
      throw new Error('This file is not the expected Maia-2 model');
    }
  }
}

async function ensureText(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status})`);
  return response.text();
}

async function loadVocabulary() {
  if (!vocabulary) {
    vocabulary = parseVocabulary(await ensureText(new URL('./assets/maia2_moves.txt', import.meta.url).href));
  }
  return vocabulary;
}

async function initDetection() {
  if (detectionSession) return;
  const modelUrl = new URL('./assets/chess_detection.onnx', import.meta.url).href;
  const session = await ort.InferenceSession.create(modelUrl, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  validateDetectionModel(session);
  detectionSession = session;
  detectionInput = detectionSession.inputNames[0];
  detectionOutput = detectionSession.outputNames[0];
}

async function runDetection(message) {
  await initDetection();
  const rgba = new Uint8Array(message.rgba);
  const frame = makeFrame(message.width, message.height, rgbaToRgb(rgba));
  const reader = new BoardReader(async (image) => {
    const { tensor, transform } = preprocessImage(image);
    const input = new ort.Tensor('float32', tensor, [1, 3, INPUT_SIZE, INPUT_SIZE]);
    const output = await detectionSession.run({ [detectionInput]: input });
    const result = output[detectionOutput];
    if (!result) throw new Error('Detection model returned no output');
    if (result.type !== 'float32' || !sameDims(result.dims, [1, 300, 6])) {
      throw new Error('Expected model output [1,300,6]');
    }
    return decodeBoxes(Float32Array.from(result.data), transform);
  });
  const boxes = await reader.getPositions(frame, message.refined !== false);
  return { boxes: boxes ?? [], width: frame.width, height: frame.height };
}

async function loadMaia(model) {
  if (maiaSession) return;
  const bytes = model instanceof Uint8Array ? model : new Uint8Array(model);
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  validateMaiaModel(session);
  maiaSession = session;
  maiaInputs = session.inputNames;
  maiaOutputs = session.outputNames;
}

async function runMaia(message) {
  if (!maiaSession) throw new Error('Maia model is not loaded');
  const vocab = await loadVocabulary();
  const encoded = encodeMaia(message.fen, message.legal);
  const boards = new ort.Tensor('float32', encoded.planes, [1, 18, 8, 8]);
  const own = new ort.Tensor(
    'int64',
    BigInt64Array.from([BigInt(ratingCategory(message.rating))]),
    [1],
  );
  const other = new ort.Tensor(
    'int64',
    BigInt64Array.from([BigInt(ratingCategory(message.opponent ?? message.rating))]),
    [1],
  );
  const output = await maiaSession.run({
    [maiaInputs[0]]: boards,
    [maiaInputs[1]]: own,
    [maiaInputs[2]]: other,
  });
  const logits = output[maiaOutputs[0]];
  const value = output[maiaOutputs[1]];
  if (!logits || !value) throw new Error('Maia model returned no output');
  if (logits.type !== 'float32' || value.type !== 'float32') {
    throw new Error('This file is not the expected Maia-2 model');
  }
  const logitsData = Float32Array.from(logits.data);
  const valueData = Float32Array.from(value.data);
  if (logitsData.length !== vocab.moves.length || valueData.length === 0) {
    throw new Error('Unexpected Maia-2 output size');
  }
  const odds = legalOdds(logitsData, message.legal, vocab, encoded.mirrored);
  const mover = Math.min(1, Math.max(0, valueData[0] / 2 + 0.5));
  const whiteScore = encoded.mirrored ? 1 - mover : mover;
  return { odds: odds.map(([mv, p]) => [mv, p]), whiteScore, vocabularySize: vocab.moves.length };
}

self.onmessage = async (event) => {
  const { id, type } = event.data ?? {};
  try {
    let result;
    if (type === 'init') {
      await initDetection();
      result = { ready: true, inputs: detectionSession.inputNames, outputs: detectionSession.outputNames };
    } else if (type === 'detect') {
      result = await runDetection(event.data);
    } else if (type === 'loadMaia') {
      await loadMaia(event.data.model);
      result = { ready: true, inputs: maiaInputs, outputs: maiaOutputs };
    } else if (type === 'unloadMaia') {
      maiaSession = null;
      result = { ready: false };
    } else if (type === 'maia') {
      result = await runMaia(event.data);
    } else if (type === 'warmMaia') {
      await loadVocabulary();
      result = { vocabulary: vocabulary.moves.length };
    } else {
      throw new Error(`Unknown worker request ${type}`);
    }
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message ?? String(error) });
  }
};
