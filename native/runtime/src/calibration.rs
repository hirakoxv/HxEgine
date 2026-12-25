//! Manual calibration fallbacks applied on top of automatic board detection.
use crate::desktop::RawObservation;
use hxegine_core::{
    board::BoardGeometry,
    config::Settings,
    detection::{get_fen_from_position, DetectedBoard, Detection, CHESSBOARD_CLASS_ID},
    Color,
};

/// Force the manual board rectangle in captured-frame pixels and keep piece detections.
pub fn calibrated_boxes(raw: &RawObservation, settings: &Settings) -> Vec<Detection> {
    let mut boxes = raw.boxes.clone();
    if let Some(rect) = settings.manual_board {
        boxes.retain(|b| b.class_id != CHESSBOARD_CLASS_ID);
        let width = raw.source.width as f64;
        let height = raw.source.height as f64;
        boxes.push(Detection {
            x: rect[0] * width,
            y: rect[1] * height,
            width: rect[2] * width,
            height: rect[3] * height,
            confidence: 1.0,
            class_id: CHESSBOARD_CLASS_ID,
        });
    }
    boxes
}

/// Use the user's corrected FEN only when automatic piece reading fails.
pub fn read_board(
    color: Color,
    boxes: &[Detection],
    settings: &Settings,
) -> Result<Option<DetectedBoard>, String> {
    match get_fen_from_position(color, boxes) {
        Ok(Some(board)) => Ok(Some(board)),
        Ok(None) => manual_fen_board(color, boxes, settings),
        Err(error) => match manual_fen_board(color, boxes, settings)? {
            Some(board) => Ok(Some(board)),
            None => Err(error),
        },
    }
}

fn manual_fen_board(
    color: Color,
    boxes: &[Detection],
    settings: &Settings,
) -> Result<Option<DetectedBoard>, String> {
    let Some(fen) = settings.manual_fen.as_deref() else {
        return Ok(None);
    };
    let Some(board) = boxes.iter().find(|b| b.class_id == CHESSBOARD_CLASS_ID) else {
        return Ok(None);
    };
    if !board.x.is_finite()
        || !board.y.is_finite()
        || !board.width.is_finite()
        || board.width <= 0.0
    {
        return Ok(None);
    }
    let geometry = BoardGeometry::new(board.x, board.y, board.width / 8.0)?;
    let mut fields: Vec<&str> = fen.split_whitespace().collect();
    if fields.len() != 6 {
        return Ok(None);
    }
    // The player's turn is what Play/Auto is about to analyze; keep the rest of the FEN.
    fields[1] = color.fen();
    Ok(Some(DetectedBoard {
        fen: fields.join(" "),
        geometry,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desktop::{board_from_raw, CaptureBounds};
    use hxegine_core::detection::CLASS_TO_FEN;
    use std::time::Instant;

    fn raw(boxes: Vec<Detection>) -> RawObservation {
        RawObservation {
            boxes,
            source: CaptureBounds {
                x: -100,
                y: 50,
                width: 800,
                height: 600,
            },
            captured_at: Instant::now(),
            inference_count: 1,
        }
    }
    fn piece(col: f64, row: f64, class: char) -> Detection {
        Detection {
            x: col * 10.0,
            y: row * 10.0,
            width: 10.0,
            height: 10.0,
            confidence: 0.9,
            class_id: CLASS_TO_FEN.iter().position(|&c| c == class).unwrap() as u8,
        }
    }

    #[test]
    fn manual_board_replaces_only_the_board_box_and_scales_to_the_frame() {
        let original = raw(vec![
            Detection {
                x: 0.,
                y: 0.,
                width: 80.,
                height: 80.,
                confidence: 0.8,
                class_id: CHESSBOARD_CLASS_ID,
            },
            piece(1., 1., 'K'),
        ]);
        let settings = Settings {
            manual_board: Some([0.25, 0.25, 0.5, 0.5]),
            ..Settings::default()
        };
        let boxes = calibrated_boxes(&original, &settings);
        assert_eq!(boxes.len(), 2);
        let board = boxes
            .iter()
            .find(|b| b.class_id == CHESSBOARD_CLASS_ID)
            .unwrap();
        assert_eq!(
            (board.x, board.y, board.width, board.height),
            (200., 150., 400., 300.)
        );
        assert!(boxes
            .iter()
            .any(|b| b.class_id != CHESSBOARD_CLASS_ID && b.x == 10.));
        assert_eq!(
            calibrated_boxes(&original, &Settings::default())[0].x,
            original.boxes[0].x
        );
    }

    #[test]
    fn corrected_fen_is_used_only_when_automatic_reading_fails() {
        let manual = "8/8/8/8/8/8/8/K6k w - - 0 1";
        let settings = Settings {
            manual_board: Some([0.25, 0.25, 0.5, 0.5]),
            manual_fen: Some(manual.into()),
            ..Settings::default()
        };
        let empty = raw(Vec::new());
        assert_eq!(
            board_from_raw(Color::White, &empty, &Settings::default()).unwrap(),
            None
        );
        let board = board_from_raw(Color::Black, &empty, &settings)
            .unwrap()
            .unwrap();
        assert_eq!(board.fen, "8/8/8/8/8/8/8/K6k b - - 0 1");
        assert_eq!(board.geometry.x, 200.);
        assert_eq!(board.geometry.y, 150.);
        assert_eq!(board.geometry.square_size, 50.);

        // Automatic reading wins when its piece boxes form a valid board.
        let detected = raw(vec![
            Detection {
                x: 0.,
                y: 0.,
                width: 80.,
                height: 80.,
                confidence: 0.9,
                class_id: CHESSBOARD_CLASS_ID,
            },
            piece(0., 0., 'K'),
            piece(7., 7., 'k'),
        ]);
        let board = board_from_raw(Color::White, &detected, &Settings::default())
            .unwrap()
            .unwrap();
        assert_eq!(board.fen, "K7/8/8/8/8/8/8/7k w - - 0 1");

        // An invalid detection still falls back instead of surfacing a detection error.
        let invalid = raw(vec![Detection {
            x: f64::NAN,
            y: 0.,
            width: 80.,
            height: 80.,
            confidence: 0.9,
            class_id: CHESSBOARD_CLASS_ID,
        }]);
        assert!(read_board(Color::White, &invalid.boxes, &Settings::default()).is_err());
        let with_manual = raw(vec![
            Detection {
                x: 0.,
                y: 0.,
                width: 80.,
                height: 80.,
                confidence: 0.9,
                class_id: CHESSBOARD_CLASS_ID,
            },
            Detection {
                x: f64::NAN,
                y: 0.,
                width: 10.,
                height: 10.,
                confidence: 0.9,
                class_id: 11,
            },
        ]);
        assert!(board_from_raw(Color::White, &with_manual, &settings).is_ok());
    }
}
