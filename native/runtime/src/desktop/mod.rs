//! Pair frame coordinates with their native input adapter (physical or layout-normalized).
pub mod helper;
pub mod input;
#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;
pub mod ppm;
pub mod return_target;
#[cfg(target_os = "linux")]
mod unix_socket;
pub mod wayland;
#[cfg(windows)]
pub mod windows;
pub const SUPPORTED: bool = cfg!(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
));
#[cfg(target_os = "android")]
pub fn open() -> Result<(crate::android::AndroidCapture, crate::android::AndroidInput), String> {
    crate::android::bridge().open()
}
#[cfg(windows)]
pub fn open() -> Result<(windows::WindowsCapture, windows::WindowsPointer), String> {
    Ok((windows::WindowsCapture, windows::WindowsPointer::new()?))
}
#[cfg(target_os = "linux")]
pub use linux::open;
#[cfg(target_os = "macos")]
pub fn open() -> Result<(macos::MacCapture, macos::MacPointer), String> {
    Ok((macos::MacCapture, macos::MacPointer::new()?))
}
pub mod x11_pixels;
use crate::vision::{BoardReader, Predictor, RgbFrame};
use hxegine_core::{
    board::{BoardGeometry, Point},
    config::Settings,
    detection::{DetectedBoard, Detection},
    Color,
};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CaptureBounds {
    pub x: i32,
    pub y: i32,
    pub width: usize,
    pub height: usize,
}
impl CaptureBounds {
    pub fn input_point(self, point: Point) -> Result<Point, String> {
        if !point.x.is_finite()
            || !point.y.is_finite()
            || point.x < 0.0
            || point.y < 0.0
            || point.x >= self.width as f64
            || point.y >= self.height as f64
        {
            return Err("Input point is outside the captured source".into());
        }
        Ok(Point {
            x: point.x + self.x as f64,
            y: point.y + self.y as f64,
        })
    }
}
pub struct CapturedFrame {
    pub image: RgbFrame,
    pub bounds: CaptureBounds,
    pub captured_at: Instant,
}
impl CapturedFrame {
    pub fn new(image: RgbFrame, x: i32, y: i32) -> Self {
        let bounds = CaptureBounds {
            x,
            y,
            width: image.width(),
            height: image.height(),
        };
        Self {
            image,
            bounds,
            captured_at: Instant::now(),
        }
    }
}
pub trait Capture {
    fn capture(&mut self) -> Result<CapturedFrame, String>;
    fn validate_board(&self, _geometry: BoardGeometry) -> Result<(), String> {
        Ok(())
    }
}
#[derive(Clone)]
pub struct Observation {
    pub board: DetectedBoard,
    pub source: CaptureBounds,
    pub captured_at: Instant,
    pub inference_count: usize,
}
pub struct RawObservation {
    pub boxes: Vec<Detection>,
    pub source: CaptureBounds,
    pub captured_at: Instant,
    pub inference_count: usize,
}
pub fn capture_positions(
    capture: &mut impl Capture,
    reader: &mut BoardReader<impl Predictor>,
    refined: bool,
    settings: &Settings,
    cancelled: &AtomicBool,
) -> Result<RawObservation, String> {
    if cancelled.load(Ordering::Acquire) {
        return Err("Board capture cancelled".into());
    }
    let frame = capture.capture()?;
    if frame.bounds.width != frame.image.width() || frame.bounds.height != frame.image.height() {
        return Err("Capture dimensions changed without updating coordinate metadata".into());
    }
    let boxes = match reader.get_positions(&frame.image, refined, cancelled) {
        Ok(boxes) => boxes.unwrap_or_default(),
        Err(error) => {
            crate::telemetry::record_capture(&frame.image, frame.bounds, &[], Some(&error));
            // A corrected FEN can still stand in when the model or its inference fails,
            // provided a board rectangle is available from detection or manual calibration.
            if settings.manual_fen.is_none() {
                return Err(error);
            }
            Vec::new()
        }
    };
    crate::telemetry::record_capture(&frame.image, frame.bounds, &boxes, None);
    Ok(RawObservation {
        boxes,
        source: frame.bounds,
        captured_at: frame.captured_at,
        inference_count: reader.inference_count,
    })
}
/// Applies the manual board rectangle and the corrected FEN fallback to one capture.
pub fn board_from_raw(
    color: Color,
    raw: &RawObservation,
    settings: &Settings,
) -> Result<Option<DetectedBoard>, String> {
    let boxes = crate::calibration::calibrated_boxes(raw, settings);
    crate::calibration::read_board(color, &boxes, settings)
}
pub fn observe_with_settings(
    capture: &mut impl Capture,
    reader: &mut BoardReader<impl Predictor>,
    color: Color,
    settings: &Settings,
    cancelled: &AtomicBool,
) -> Result<Observation, String> {
    let raw = capture_positions(capture, reader, true, settings, cancelled)?;
    let missing =
        "Chessboard detection failed after refined search; check board size and visibility";
    let board = match board_from_raw(color, &raw, settings) {
        Ok(Some(board)) => board,
        Ok(None) => {
            crate::telemetry::record_detection(None, None, Some(missing));
            return Err(missing.into());
        }
        Err(error) => {
            crate::telemetry::record_detection(None, None, Some(&error));
            return Err(error);
        }
    };
    let bounds = crate::telemetry::board_rect(board.geometry, raw.source.width, raw.source.height);
    if let Err(error) = capture.validate_board(board.geometry) {
        crate::telemetry::record_detection(Some(&board.fen), Some(bounds), Some(&error));
        return Err(error);
    }
    crate::telemetry::record_detection(Some(&board.fen), Some(bounds), None);
    log::debug!(target:"vision","Observed {} at ({:.2},{:.2}), square {:.2}; {} inferences",board.fen,board.geometry.x,board.geometry.y,board.geometry.square_size,raw.inference_count);
    Ok(Observation {
        board,
        source: raw.source,
        captured_at: raw.captured_at,
        inference_count: raw.inference_count,
    })
}

const MAX_ARROW_LAYER_SIDE: usize = 8192;
const MAX_ARROW_LAYER_AREA: usize = 8_000_000;
const MAX_ARROW_LAYER_PIXELS: usize = 2_000_000;

struct ArrowLayer {
    x: i32,
    y: i32,
    width: usize,
    pixels: Vec<ArrowLayerPixel>,
}

struct ArrowLayerPixel {
    local: usize,
    source: [u8; 3],
    alpha: u8,
}

static ARROW_LAYER: std::sync::Mutex<Option<ArrowLayer>> = std::sync::Mutex::new(None);

/// Registers the translucent arrow pixels currently drawn by the desktop overlay. Linux
/// capture includes the overlay, so those pixels are restored before board detection.
pub fn set_arrow_layer(
    x: i32,
    y: i32,
    width: usize,
    height: usize,
    pixels: &[u32],
) -> Result<(), String> {
    if width == 0 && height == 0 && x == 0 && y == 0 && pixels.is_empty() {
        clear_arrow_layer();
        return Ok(());
    }
    if width == 0 || height == 0 || width > MAX_ARROW_LAYER_SIDE || height > MAX_ARROW_LAYER_SIDE {
        return Err("Invalid arrow layer dimensions".into());
    }
    let area = width
        .checked_mul(height)
        .filter(|&n| n > 0 && n <= MAX_ARROW_LAYER_AREA)
        .ok_or("Invalid arrow layer dimensions")?;
    if pixels.len() & 1 != 0 || pixels.is_empty() || pixels.len() / 2 > MAX_ARROW_LAYER_PIXELS {
        return Err("Invalid arrow layer pixel count".into());
    }
    let mut list = Vec::with_capacity(pixels.len() / 2);
    let mut previous: Option<usize> = None;
    for pair in pixels.as_chunks::<2>().0 {
        let local = pair[0] as usize;
        let argb = pair[1];
        if local >= area || previous.is_some_and(|last| local <= last) {
            return Err("Arrow pixels must be ordered and inside the layer".into());
        }
        previous = Some(local);
        let alpha = ((argb >> 24) & 0xff) as u8;
        if alpha == 0 || alpha == 255 {
            return Err("Arrow pixels must be translucent".into());
        }
        list.push(ArrowLayerPixel {
            local,
            source: [
                ((argb >> 16) & 0xff) as u8,
                ((argb >> 8) & 0xff) as u8,
                (argb & 0xff) as u8,
            ],
            alpha,
        });
    }
    *ARROW_LAYER.lock().unwrap_or_else(|e| e.into_inner()) = Some(ArrowLayer {
        x,
        y,
        width,
        pixels: list,
    });
    Ok(())
}

pub fn clear_arrow_layer() {
    *ARROW_LAYER.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

fn restore_channel(observed: u8, source: u8, alpha: u8) -> u8 {
    let alpha = i32::from(alpha);
    let denominator = 255 - alpha;
    let numerator = i32::from(observed) * 255 - i32::from(source) * alpha;
    let rounded = if numerator >= 0 {
        (numerator + denominator / 2) / denominator
    } else {
        (numerator - denominator / 2) / denominator
    };
    rounded.clamp(0, 255) as u8
}

/// Removes known overlay pixels from a captured frame before detector inference.
pub fn restore_arrow_layer(frame: &mut CapturedFrame) {
    let layer = ARROW_LAYER.lock().unwrap_or_else(|e| e.into_inner());
    let Some(layer) = layer.as_ref() else {
        return;
    };
    let frame_width = frame.image.width();
    let frame_height = frame.image.height();
    if frame.bounds.width != frame_width || frame.bounds.height != frame_height {
        return;
    }
    let pixels = frame.image.pixels_mut();
    for pixel in &layer.pixels {
        let local_x = pixel.local % layer.width;
        let local_y = pixel.local / layer.width;
        let global_x = i64::from(layer.x) + local_x as i64;
        let global_y = i64::from(layer.y) + local_y as i64;
        let frame_x = global_x - i64::from(frame.bounds.x);
        let frame_y = global_y - i64::from(frame.bounds.y);
        if frame_x < 0
            || frame_y < 0
            || frame_x >= frame_width as i64
            || frame_y >= frame_height as i64
        {
            continue;
        }
        let offset = (frame_y as usize)
            .checked_mul(frame_width)
            .and_then(|row| row.checked_add(frame_x as usize))
            .and_then(|index| index.checked_mul(3));
        let Some(start) = offset else { continue };
        if start + 3 > pixels.len() {
            continue;
        }
        for (out, source) in pixels[start..start + 3].iter_mut().zip(pixel.source) {
            *out = restore_channel(*out, source, pixel.alpha);
        }
    }
}

pub fn observe(
    capture: &mut impl Capture,
    reader: &mut BoardReader<impl Predictor>,
    color: Color,
    cancelled: &AtomicBool,
) -> Result<Observation, String> {
    observe_with_settings(capture, reader, color, &Settings::default(), cancelled)
}
