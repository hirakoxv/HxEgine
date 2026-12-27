# HxEgine web extension third-party notices

The extension packages the following third-party components locally so the MV3 build never loads remote code.

## Stockfish 19 lite single (WASM)

- Files: `src/vendor/stockfish/stockfish-19-lite-single.js`, `src/vendor/stockfish/stockfish-19-lite-single.wasm`
- Version: 19.0.0 (unpkg `stockfish@19.0.0`)
- License: GNU General Public License v3.0 or later (GPL-3.0-or-later)
- Copyright: The Stockfish developers; Chess.com, LLC
- Source: <https://github.com/official-stockfish/Stockfish/tree/sf_19>
- Package: <https://unpkg.com/stockfish@19.0.0/bin/>

Stockfish is distributed without warranty. The corresponding source is available from the upstream repository above and the npm package pinned in `third_party.json`. The full GPL-3.0 text is at <https://www.gnu.org/licenses/gpl-3.0.html>.

## ONNX Runtime Web

- Files: `src/vendor/ort/ort.wasm.bundle.min.mjs`, `src/vendor/ort/ort-wasm-simd-threaded.mjs`, `src/vendor/ort/ort-wasm-simd-threaded.wasm`
- Version: 1.31.1 (unpkg `onnxruntime-web@1.31.1`)
- License: MIT
- Copyright: Microsoft Corporation
- Source: <https://github.com/microsoft/onnxruntime>
- Package: <https://unpkg.com/onnxruntime-web@1.31.1/dist/>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Maia-2

- Bundled files: `src/assets/maia2_moves.txt` (move vocabulary)
- Runtime download: `maia2-rapid.onnx`, retrieved on first use into Cache Storage and verified by SHA-256 (`third_party.json`, `runtime_model`). The model is not part of the extension archive.
- License: MIT
- Copyright: CSSLab, University of Toronto
- Source: <https://github.com/OTAKUWeBer/ChessPilot>

## Chess board detection model

- File: `src/assets/chess_detection.onnx`
- Source: bundled with HxEgine from `assets/models/chess_detection.onnx` in this repository.
