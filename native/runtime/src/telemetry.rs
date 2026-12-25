//! Bounded calibration previews and session health counters for Diagnostics.
use crate::{desktop::CaptureBounds, vision::RgbFrame};
use hxegine_core::{board::BoardGeometry, detection::Detection};
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
const PREVIEW_MAX: usize = 360;
#[derive(Default)]
struct Calibration {
    preview_width: usize,
    preview_height: usize,
    preview_rgb: Vec<u8>,
    frame_width: usize,
    frame_height: usize,
    source: Option<CaptureBounds>,
    captured_at: Option<Instant>,
    boxes: Vec<Detection>,
    board: Option<[i32; 4]>,
    fen: Option<String>,
    error: Option<String>,
    overlay: Option<[i32; 4]>,
}
static CALIBRATION: OnceLock<Mutex<Calibration>> = OnceLock::new();
fn calibration() -> &'static Mutex<Calibration> {
    CALIBRATION.get_or_init(|| Mutex::new(Calibration::default()))
}
static VERIFIED_MOVES: AtomicU64 = AtomicU64::new(0);
static THINK_SAMPLES: AtomicU64 = AtomicU64::new(0);
static THINK_MS: AtomicU64 = AtomicU64::new(0);
static DETECTION_RETRIES: AtomicU64 = AtomicU64::new(0);
static DETECTION_FAILURES: AtomicU64 = AtomicU64::new(0);
static CAPTURE_LOSSES: AtomicU64 = AtomicU64::new(0);

/// Bounds of the detected board inside a captured frame, rounded outward and clamped.
pub fn board_rect(geometry: BoardGeometry, width: usize, height: usize) -> [i32; 4] {
    let clamp = |value: f64, limit: usize| value.clamp(0., limit as f64) as i32;
    [
        clamp(geometry.x.floor(), width),
        clamp(geometry.y.floor(), height),
        clamp((geometry.x + geometry.square_size * 8.).ceil(), width),
        clamp((geometry.y + geometry.square_size * 8.).ceil(), height),
    ]
}
fn preview(frame: &RgbFrame) -> (usize, usize, Vec<u8>) {
    let (width, height) = (frame.width(), frame.height());
    let scale = (PREVIEW_MAX as f64 / width.max(height) as f64).min(1.0);
    let target_width = ((width as f64 * scale).round() as usize).clamp(1, width);
    let target_height = ((height as f64 * scale).round() as usize).clamp(1, height);
    let source = frame.pixels();
    let mut pixels = Vec::with_capacity(target_width * target_height * 3);
    for y in 0..target_height {
        let sy = (y * height / target_height).min(height - 1);
        for x in 0..target_width {
            let sx = (x * width / target_width).min(width - 1);
            let i = (sy * width + sx) * 3;
            pixels.extend_from_slice(&source[i..i + 3]);
        }
    }
    (target_width, target_height, pixels)
}
pub fn record_capture(
    frame: &RgbFrame,
    source: CaptureBounds,
    boxes: &[Detection],
    error: Option<&str>,
) {
    let (preview_width, preview_height, preview_rgb) = preview(frame);
    let mut state = calibration().lock().unwrap_or_else(|e| e.into_inner());
    state.preview_width = preview_width;
    state.preview_height = preview_height;
    state.preview_rgb = preview_rgb;
    state.frame_width = frame.width();
    state.frame_height = frame.height();
    state.source = Some(source);
    state.captured_at = Some(Instant::now());
    state.boxes = boxes.to_vec();
    state.board = None;
    state.fen = None;
    state.error = error.map(str::to_owned);
}
pub fn record_detection(fen: Option<&str>, board: Option<[i32; 4]>, error: Option<&str>) {
    let mut state = calibration().lock().unwrap_or_else(|e| e.into_inner());
    state.fen = fen.map(str::to_owned);
    state.board = board;
    state.error = error.map(str::to_owned);
}
pub fn record_overlay(rect: Option<[i32; 4]>) {
    let mut state = calibration().lock().unwrap_or_else(|e| e.into_inner());
    state.overlay = rect;
}
pub fn record_verified_move() {
    VERIFIED_MOVES.fetch_add(1, Ordering::Relaxed);
}
pub fn record_think_time(elapsed: Duration) {
    let millis = u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX);
    THINK_MS.fetch_add(millis, Ordering::Relaxed);
    THINK_SAMPLES.fetch_add(1, Ordering::Relaxed);
}
pub fn record_detection_retry() {
    DETECTION_RETRIES.fetch_add(1, Ordering::Relaxed);
}
pub fn record_detection_failure() {
    DETECTION_FAILURES.fetch_add(1, Ordering::Relaxed);
}
pub fn record_capture_loss() {
    CAPTURE_LOSSES.fetch_add(1, Ordering::Relaxed);
}
pub fn stats_json() -> Value {
    let samples = THINK_SAMPLES.load(Ordering::Relaxed);
    let average = (samples > 0).then(|| THINK_MS.load(Ordering::Relaxed) / samples);
    json!({
        "verified_moves": VERIFIED_MOVES.load(Ordering::Relaxed),
        "think_samples": samples,
        "average_think_ms": average,
        "detection_retries": DETECTION_RETRIES.load(Ordering::Relaxed),
        "detection_failures": DETECTION_FAILURES.load(Ordering::Relaxed),
        "capture_losses": CAPTURE_LOSSES.load(Ordering::Relaxed),
    })
}
pub fn calibration_json() -> Value {
    let state = calibration().lock().unwrap_or_else(|e| e.into_inner());
    let preview = (state.preview_width > 0 && state.preview_height > 0).then(|| {
        json!({
            "width": state.preview_width,
            "height": state.preview_height,
            "png_base64": base64(&png_rgb(
                state.preview_width,
                state.preview_height,
                &state.preview_rgb,
            )),
        })
    });
    let boxes: Vec<Value> = state
        .boxes
        .iter()
        .map(|b| {
            json!({
                "x": b.x,
                "y": b.y,
                "width": b.width,
                "height": b.height,
                "confidence": b.confidence,
                "class_id": b.class_id,
            })
        })
        .collect();
    json!({
        "available": state.captured_at.is_some(),
        "captured_age_ms": state.captured_at.map(|at| at.elapsed().as_millis() as u64),
        "width": state.frame_width,
        "height": state.frame_height,
        "source": state.source.map(|s| json!([s.x, s.y, s.width, s.height])),
        "preview": preview,
        "boxes": boxes,
        "board": state.board.map(|r| json!(r)),
        "fen": state.fen,
        "error": state.error,
        "overlay": state.overlay.map(|r| json!(r)),
    })
}
fn png_rgb(width: usize, height: usize, rgb: &[u8]) -> Vec<u8> {
    let mut raw = Vec::with_capacity(height * (1 + width * 3));
    for row in rgb.chunks_exact(width * 3) {
        raw.push(0);
        raw.extend_from_slice(row);
    }
    let mut zlib = Vec::with_capacity(raw.len() + raw.len() / 65535 * 5 + 6);
    zlib.extend_from_slice(&[0x78, 0x01]);
    let mut chunks = raw.chunks(65535).peekable();
    while let Some(chunk) = chunks.next() {
        zlib.push(u8::from(chunks.peek().is_none()));
        let length = chunk.len() as u16;
        zlib.extend_from_slice(&length.to_le_bytes());
        zlib.extend_from_slice(&(!length).to_le_bytes());
        zlib.extend_from_slice(chunk);
    }
    zlib.extend_from_slice(&adler32(&raw).to_be_bytes());
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut header = Vec::with_capacity(13);
    header.extend_from_slice(&(width as u32).to_be_bytes());
    header.extend_from_slice(&(height as u32).to_be_bytes());
    header.extend_from_slice(&[8, 2, 0, 0, 0]);
    png_chunk(&mut png, b"IHDR", &header);
    png_chunk(&mut png, b"IDAT", &zlib);
    png_chunk(&mut png, b"IEND", &[]);
    png
}
fn png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let mut crc = !0u32;
    for &byte in kind.iter().chain(data) {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    out.extend_from_slice(&(!crc).to_be_bytes());
}
fn adler32(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for &byte in data {
        a = (a + u32::from(byte)) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}
fn base64(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let value = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(char::from(TABLE[((value >> 18) & 63) as usize]));
        out.push(char::from(TABLE[((value >> 12) & 63) as usize]));
        out.push(if chunk.len() > 1 {
            char::from(TABLE[((value >> 6) & 63) as usize])
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            char::from(TABLE[(value & 63) as usize])
        } else {
            '='
        });
    }
    out
}
