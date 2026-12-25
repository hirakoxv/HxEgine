use hxegine_core::{board::BoardGeometry, detection::Detection};
use hxegine_runtime::{desktop::CaptureBounds, diagnostics, telemetry, vision::RgbFrame};
use serde_json::json;
use std::time::Duration;

fn decode_base64(text: &str) -> Vec<u8> {
    let value = |byte: u8| match byte {
        b'A'..=b'Z' => byte - b'A',
        b'a'..=b'z' => byte - b'a' + 26,
        b'0'..=b'9' => byte - b'0' + 52,
        b'+' => 62,
        b'/' => 63,
        _ => panic!("invalid base64 byte {byte}"),
    };
    let bytes: Vec<u8> = text
        .bytes()
        .filter(|&byte| byte != b'=')
        .map(value)
        .collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        let mut bits = 0u32;
        for &item in chunk {
            bits = (bits << 6) | u32::from(item);
        }
        bits <<= 6 * (4 - chunk.len());
        for shift in (0..=16)
            .rev()
            .step_by(8)
            .take(chunk.len().saturating_sub(1))
        {
            out.push((bits >> shift) as u8);
        }
    }
    out
}

fn png_stored_pixels(png: &[u8]) -> (u32, u32, Vec<u8>) {
    assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
    let mut offset = 8;
    let mut dimensions = None;
    let mut idat = Vec::new();
    while offset < png.len() {
        let length = u32::from_be_bytes(png[offset..offset + 4].try_into().unwrap()) as usize;
        let kind = &png[offset + 4..offset + 8];
        let data = &png[offset + 8..offset + 8 + length];
        let expected = u32::from_be_bytes(
            png[offset + 8 + length..offset + 12 + length]
                .try_into()
                .unwrap(),
        );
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
        assert_eq!(!crc, expected, "bad PNG chunk CRC");
        match kind {
            b"IHDR" => {
                assert_eq!(data.len(), 13);
                let width = u32::from_be_bytes(data[0..4].try_into().unwrap());
                let height = u32::from_be_bytes(data[4..8].try_into().unwrap());
                assert_eq!(&data[8..], &[8, 2, 0, 0, 0]);
                dimensions = Some((width, height));
            }
            b"IDAT" => idat.extend_from_slice(data),
            b"IEND" => break,
            _ => {}
        }
        offset += 12 + length;
    }
    let (width, height) = dimensions.unwrap();
    assert_eq!(&idat[..2], &[0x78, 0x01]);
    let mut cursor = 2;
    let mut raw = Vec::new();
    loop {
        let header = idat[cursor];
        assert_eq!((header >> 1) & 0b11, 0, "stored deflate blocks only");
        let length = u16::from_le_bytes(idat[cursor + 1..cursor + 3].try_into().unwrap());
        let complement = u16::from_le_bytes(idat[cursor + 3..cursor + 5].try_into().unwrap());
        assert_eq!(!length, complement);
        cursor += 5;
        raw.extend_from_slice(&idat[cursor..cursor + length as usize]);
        cursor += length as usize;
        if header & 1 != 0 {
            break;
        }
    }
    assert_eq!(idat.len(), cursor + 4);
    (width, height, raw)
}

#[test]
fn calibration_preview_detection_overlay_and_stats_are_bounded_and_consistent() {
    let (width, height) = (400usize, 200usize);
    let mut pixels = Vec::with_capacity(width * height * 3);
    for y in 0..height {
        for x in 0..width {
            pixels.extend_from_slice(&[x as u8, y as u8, (x + y) as u8]);
        }
    }
    let frame = RgbFrame::new(width, height, pixels).unwrap();
    let source = CaptureBounds {
        x: 10,
        y: 20,
        width,
        height,
    };
    let detection = Detection {
        x: 12.0,
        y: 14.0,
        width: 40.0,
        height: 40.0,
        confidence: 0.91,
        class_id: 12,
    };
    telemetry::record_capture(&frame, source, &[detection], None);
    let geometry = BoardGeometry::new(10.2, 14.7, 10.4).unwrap();
    let board = telemetry::board_rect(geometry, width, height);
    assert_eq!(board, [10, 14, 94, 98]);
    assert_eq!(
        telemetry::board_rect(BoardGeometry::new(-5., -3., 10.).unwrap(), width, height),
        [0, 0, 75, 77]
    );
    assert_eq!(
        telemetry::board_rect(BoardGeometry::new(380., 190., 10.).unwrap(), width, height),
        [380, 190, 400, 200]
    );
    telemetry::record_overlay(Some([40, 50, 60, 80]));
    let fen = "8/8/8/8/8/8/8/K6k w - - 0 1";
    telemetry::record_detection(Some(fen), Some(board), None);

    let calibration = telemetry::calibration_json();
    assert_eq!(calibration["available"], true);
    assert_eq!(calibration["width"], width);
    assert_eq!(calibration["height"], height);
    assert_eq!(calibration["source"], json!([10, 20, 400, 200]));
    assert_eq!(calibration["board"], json!([10, 14, 94, 98]));
    assert_eq!(calibration["overlay"], json!([40, 50, 60, 80]));
    assert_eq!(calibration["fen"], fen);
    assert_eq!(calibration["error"], serde_json::Value::Null);
    assert!(calibration["captured_age_ms"].is_u64());
    assert_eq!(calibration["boxes"][0]["confidence"], 0.91);
    assert_eq!(calibration["boxes"][0]["class_id"], 12);
    assert_eq!(calibration["boxes"][0]["x"], 12.0);
    let preview = &calibration["preview"];
    assert_eq!(preview["width"], 360);
    assert_eq!(preview["height"], 180);
    let encoded = preview["png_base64"].as_str().unwrap();
    assert!(encoded.starts_with("iVBORw0KGgo"));
    assert!(
        encoded.len() < 300_000,
        "preview must stay bounded: {}",
        encoded.len()
    );
    let png = decode_base64(encoded);
    let (png_width, png_height, raw) = png_stored_pixels(&png);
    assert_eq!((png_width, png_height), (360, 180));
    let stride = 1 + 360 * 3;
    assert_eq!(raw.len(), 180 * stride);
    for y in 0..180 {
        let sy = y * 200 / 180;
        assert_eq!(raw[y * stride], 0, "filter byte for row {y}");
        for x in [0usize, 1, 179, 359] {
            let sx = x * 400 / 360;
            let offset = y * stride + 1 + x * 3;
            assert_eq!(
                &raw[offset..offset + 3],
                &[sx as u8, sy as u8, (sx + sy) as u8],
                "preview pixel ({x},{y})"
            );
        }
    }

    telemetry::record_capture(&frame, source, &[], Some("detector offline"));
    let failed_capture = telemetry::calibration_json();
    assert_eq!(failed_capture["boxes"], json!([]));
    assert_eq!(failed_capture["error"], "detector offline");
    assert_eq!(failed_capture["board"], serde_json::Value::Null);
    assert_eq!(failed_capture["fen"], serde_json::Value::Null);
    telemetry::record_detection(None, Some(board), Some("board validation failed"));
    let failed_detection = telemetry::calibration_json();
    assert_eq!(failed_detection["board"], json!([10, 14, 94, 98]));
    assert_eq!(failed_detection["error"], "board validation failed");
    assert_eq!(failed_detection["overlay"], json!([40, 50, 60, 80]));

    telemetry::record_verified_move();
    telemetry::record_verified_move();
    telemetry::record_think_time(Duration::from_millis(120));
    telemetry::record_think_time(Duration::from_millis(80));
    telemetry::record_detection_retry();
    telemetry::record_detection_retry();
    telemetry::record_detection_failure();
    telemetry::record_capture_loss();
    let stats = telemetry::stats_json();
    assert_eq!(
        stats,
        json!({
            "verified_moves": 2,
            "think_samples": 2,
            "average_think_ms": 100,
            "detection_retries": 2,
            "detection_failures": 1,
            "capture_losses": 1,
        })
    );
    let snapshot = diagnostics::snapshot(false);
    for key in [
        "available",
        "width",
        "height",
        "source",
        "preview",
        "boxes",
        "board",
        "fen",
        "error",
        "overlay",
    ] {
        assert_eq!(
            snapshot["calibration"][key], failed_detection[key],
            "snapshot calibration field {key}"
        );
    }
    assert!(snapshot["calibration"]["captured_age_ms"].is_u64());
    assert_eq!(snapshot["stats"], stats);
}
