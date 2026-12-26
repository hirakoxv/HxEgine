use hxegine_runtime::{
    desktop::{clear_arrow_layer, restore_arrow_layer, set_arrow_layer, CapturedFrame},
    ffi,
    vision::RgbFrame,
};
use serde_json::json;

fn argb(alpha: u8, source: [u8; 3]) -> u32 {
    (u32::from(alpha) << 24)
        | (u32::from(source[0]) << 16)
        | (u32::from(source[1]) << 8)
        | u32::from(source[2])
}

fn frame(width: usize, height: usize, x: i32, y: i32, pixels: Vec<u8>) -> CapturedFrame {
    CapturedFrame::new(RgbFrame::new(width, height, pixels).unwrap(), x, y)
}

#[test]
fn desktop_arrow_layer_round_trips_validation_restore_and_clear() {
    clear_arrow_layer();
    let source = [255u8, 128, 64];
    let under = [100u8, 150, 200];
    let alpha = 204u8;
    // A 10x10 arrow crop at screen (20, 30); local (2, 3) is screen (22, 33).
    // The frame starts at screen (10, 20), so the pixel sits at frame (12, 13).
    let local = 3 * 10 + 2;
    let (frame_x, frame_y) = (12usize, 13usize);
    let offset = (frame_y * 100 + frame_x) * 3;
    let mut pixels = vec![0u8; 100 * 100 * 3];
    for (channel, (src, dst)) in source.iter().zip(under).enumerate() {
        pixels[offset + channel] =
            ((u32::from(*src) * u32::from(alpha) + u32::from(dst) * (255 - u32::from(alpha)) + 127)
                / 255) as u8;
    }
    let observed = pixels[offset..offset + 3].to_vec();
    let pixel_argb = argb(alpha, source);

    // FFI opens a session and stores the little-endian sparse pixel pairs.
    let opened = ffi::request(json!({"command": "open"})).unwrap();
    let session = opened["session"].as_u64().unwrap();
    let mut data = Vec::with_capacity(8);
    data.extend_from_slice(&(local as u32).to_le_bytes());
    data.extend_from_slice(&pixel_argb.to_le_bytes());
    assert_eq!(
        unsafe { ffi::hxegine_arrow_layer(session, 20, 30, 10, 10, data.as_ptr(), data.len()) },
        0
    );

    let mut captured = frame(100, 100, 10, 20, pixels.clone());
    restore_arrow_layer(&mut captured);
    for (actual, expected) in captured.image.pixels()[offset..offset + 3]
        .iter()
        .zip(under)
    {
        assert!(
            (i32::from(*actual) - i32::from(expected)).abs() <= 2,
            "{actual} vs {expected}"
        );
    }
    assert_ne!(&captured.image.pixels()[offset..offset + 3], &observed[..]);

    // Closing the session clears the layer, so the overlay pixels are untouched.
    ffi::request(json!({"command": "close", "session": session})).unwrap();
    let mut closed = frame(100, 100, 10, 20, pixels);
    restore_arrow_layer(&mut closed);
    assert_eq!(&closed.image.pixels()[offset..offset + 3], &observed[..]);

    // Direct layer validation mirrors the Android bridge checks.
    assert!(set_arrow_layer(20, 30, 10, 10, &[local as u32, pixel_argb]).is_ok());
    assert!(set_arrow_layer(0, 0, 10, 10, &[local as u32]).is_err());
    assert!(set_arrow_layer(0, 0, 10, 10, &[10, pixel_argb, 5, pixel_argb]).is_err());
    assert!(set_arrow_layer(0, 0, 10, 10, &[100, pixel_argb]).is_err());
    assert!(set_arrow_layer(0, 0, 10, 10, &[0, argb(255, source)]).is_err());
    assert!(set_arrow_layer(0, 0, 10, 10, &[0, argb(0, source)]).is_err());
    assert!(set_arrow_layer(0, 0, 0, 10, &[0, pixel_argb]).is_err());
    assert!(set_arrow_layer(0, 0, 8193, 1, &[0, pixel_argb]).is_err());
    assert!(set_arrow_layer(0, 0, 0, 0, &[]).is_ok());
    let mut cleared = frame(100, 100, 10, 20, vec![7u8; 100 * 100 * 3]);
    restore_arrow_layer(&mut cleared);
    assert!(cleared.image.pixels().iter().all(|channel| *channel == 7));

    // FFI rejects malformed buffers and unknown sessions before touching the layer.
    let bad = [0u8; 4];
    assert_eq!(
        unsafe { ffi::hxegine_arrow_layer(session, 0, 0, 1, 1, bad.as_ptr(), bad.len()) },
        -1
    );
    assert_eq!(
        unsafe { ffi::hxegine_arrow_layer(session, 0, 0, 1, 1, std::ptr::null(), 8) },
        -1
    );
    assert_eq!(
        unsafe { ffi::hxegine_arrow_layer(u64::MAX, 0, 0, 1, 1, data.as_ptr(), data.len()) },
        -2
    );
}
