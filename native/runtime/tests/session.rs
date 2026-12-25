use hxegine_core::config::{DEFAULT_DEPTH, MAX_DEPTH, MIN_DEPTH};
use hxegine_runtime::ffi::{
    hxegine_alloc, hxegine_free_input, hxegine_free_response, hxegine_request, request,
};
use serde_json::{json, Value};
use std::{
    ffi::CStr,
    time::{Duration, Instant},
};

#[test]
fn settings_are_transactional_and_sessions_are_isolated() {
    let first = request(json!({"command":"open"})).unwrap();
    let a = first["session"].as_u64().unwrap();
    let b = request(json!({"command":"open"})).unwrap()["session"]
        .as_u64()
        .unwrap();
    assert_eq!(first["state"]["depth"], DEFAULT_DEPTH);
    assert!(request(
        json!({"command":"play","session":a,"return_target":{"window":0,"x":0,"y":0}})
    )
    .unwrap_err()
    .contains("return window"));
    for args in [
        json!({"fallback_engine_path":42}),
        json!({"engine_working_directory":"relative"}),
        json!({"engine_working_directory":false}),
    ] {
        let mut request_args = args;
        request_args["command"] = json!("initialize_engine");
        request_args["session"] = json!(a);
        assert!(request(request_args).is_err());
    }
    assert!(request(json!({"command":"play","session":a})).is_err());
    assert!(request(json!({"command":"set_auto","session":a,"enabled":true})).is_err());
    assert!(request(json!({"command":"set_auto","session":a,"enabled":"yes"})).is_err());
    assert!(request(json!({"command":"configure","session":a,"depth":18,"delay":2})).is_err());
    assert_eq!(
        request(json!({"command":"status","session":a})).unwrap()["state"]["depth"],
        DEFAULT_DEPTH
    );
    let configured=request(json!({"command":"configure","session":a,"depth":18,"delay":0.6,"mode":"click","color":"b","kingside":true})).unwrap();
    assert_eq!(configured["state"]["depth"], 18);
    assert_eq!(configured["state"]["color"], "b");
    assert_eq!(
        request(json!({"command":"status","session":b})).unwrap()["state"]["depth"],
        DEFAULT_DEPTH
    );
    request(json!({"command":"close","session":a})).unwrap();
    assert!(request(json!({"command":"status","session":a})).is_err());
    request(json!({"command":"close","session":b})).unwrap();
}

#[test]
fn depth_limits_match_the_platform_and_reject_invalid_changes() {
    let opened = request(json!({"command":"open"})).unwrap();
    let id = opened["session"].as_u64().unwrap();
    assert_eq!(
        opened["state"]["depth"],
        if cfg!(target_os = "android") { 10 } else { 15 }
    );
    assert_eq!(MIN_DEPTH, if cfg!(target_os = "android") { 8 } else { 10 });
    for depth in [MIN_DEPTH, MAX_DEPTH] {
        let configured =
            request(json!({"command":"configure","session":id,"depth":depth})).unwrap();
        assert_eq!(configured["state"]["depth"], depth);
    }
    for depth in [
        json!(MIN_DEPTH - 1),
        json!(MAX_DEPTH + 1),
        json!(8.5),
        json!("10"),
    ] {
        assert!(request(json!({"command":"configure","session":id,"depth":depth})).is_err());
        assert_eq!(
            request(json!({"command":"status","session":id})).unwrap()["state"]["depth"],
            MAX_DEPTH
        );
    }
    request(json!({"command":"close","session":id})).unwrap();
}

#[test]
fn calibration_arrow_and_human_settings_are_validated_transactionally() {
    let opened = request(json!({"command":"open"})).unwrap();
    let id = opened["session"].as_u64().unwrap();
    let state = &opened["state"];
    assert_eq!(state["manual_board"], Value::Null);
    assert_eq!(state["manual_color"], Value::Null);
    assert_eq!(state["manual_fen"], Value::Null);
    assert_eq!(state["arrow_color"], "#c94a40");
    assert_eq!(state["arrow_thickness"], 1.0);
    assert_eq!(state["arrow_opacity"], 0.8);
    assert_eq!(state["arrow_style"], "solid");
    assert_eq!(state["arrow_count"], 3);
    assert_eq!(state["humanize"], false);
    assert_eq!(state["human_delay_min"], 0.8);
    assert_eq!(state["human_delay_max"], 3.0);
    assert_eq!(state["human_pause_chance"], 0.2);
    assert_eq!(state["human_variation"], 0.5);

    let configured = request(json!({
        "command": "configure",
        "session": id,
        "manual_board": [0.1, 0.2, 0.5, 0.6],
        "manual_color": "w",
        "manual_fen": "8/8/8/8/8/8/8/K6k",
        "arrow_color": "#ABCDEF",
        "arrow_thickness": 1.4,
        "arrow_opacity": 0.6,
        "arrow_style": "dashed",
        "arrow_count": 2,
        "humanize": true,
        "human_delay_min": 1.0,
        "human_delay_max": 4.0,
        "human_pause_chance": 0.35,
        "human_variation": 0.75
    }))
    .unwrap();
    let state = &configured["state"];
    assert_eq!(state["manual_board"], json!([0.1, 0.2, 0.5, 0.6]));
    assert_eq!(state["manual_color"], "w");
    assert_eq!(state["manual_fen"], "8/8/8/8/8/8/8/K6k w - - 0 1");
    assert_eq!(state["arrow_color"], "#abcdef");
    assert_eq!(state["arrow_thickness"], 1.4);
    assert_eq!(state["arrow_opacity"], 0.6);
    assert_eq!(state["arrow_style"], "dashed");
    assert_eq!(state["arrow_count"], 2);
    assert_eq!(state["humanize"], true);
    assert_eq!(state["human_delay_min"], 1.0);
    assert_eq!(state["human_delay_max"], 4.0);
    assert_eq!(state["human_pause_chance"], 0.35);
    assert_eq!(state["human_variation"], 0.75);

    for invalid in [
        json!({"manual_board": [0.5, 0.2, 0.6, 0.6]}),
        json!({"manual_board": [0.1, 0.2, 0.0, 0.6]}),
        json!({"manual_board": [0.1, 0.2, 0.5]}),
        json!({"manual_board": [0.1, -0.2, 0.5, 0.6]}),
        json!({"manual_color": "x"}),
        json!({"manual_color": 1}),
        json!({"manual_fen": "8/8/8/8/8/8/8/8 w - - 0 1"}),
        json!({"manual_fen": 42}),
        json!({"arrow_color": "#12345"}),
        json!({"arrow_color": "red"}),
        json!({"arrow_thickness": 2.5}),
        json!({"arrow_opacity": 0.1}),
        json!({"arrow_style": "dotted"}),
        json!({"arrow_count": 4}),
        json!({"humanize": "yes"}),
        json!({"human_delay_min": 5.0}),
        json!({"human_delay_max": 20.0}),
        json!({"human_pause_chance": 1.5}),
        json!({"human_variation": -0.1}),
        // A single request is all-or-nothing: valid fields do not stick when another fails.
        json!({"arrow_count": 1, "human_variation": 2.0}),
    ] {
        let mut args = invalid;
        args["command"] = json!("configure");
        args["session"] = json!(id);
        assert!(request(args.clone()).is_err(), "{args}");
        let current = request(json!({"command":"status","session":id})).unwrap()["state"].clone();
        assert_eq!(current["arrow_count"], 2);
        assert_eq!(current["arrow_color"], "#abcdef");
        assert_eq!(current["human_variation"], 0.75);
        assert_eq!(current["manual_fen"], "8/8/8/8/8/8/8/K6k w - - 0 1");
    }

    let cleared = request(json!({
        "command": "configure",
        "session": id,
        "manual_board": null,
        "manual_color": "auto",
        "manual_fen": ""
    }))
    .unwrap();
    assert_eq!(cleared["state"]["manual_board"], Value::Null);
    assert_eq!(cleared["state"]["manual_color"], Value::Null);
    assert_eq!(cleared["state"]["manual_fen"], Value::Null);
    request(json!({"command":"close","session":id})).unwrap();
}

#[test]
#[cfg(windows)]
#[ignore = "Requires HXEGINE_MODEL, HXEGINE_ORT and HXEGINE_STOCKFISH; probes native capture without sending input"]
fn initialized_capture_gates_play_and_failed_reload_preserves_engine() {
    let engine = std::env::var("HXEGINE_STOCKFISH").unwrap();
    let model = std::env::var("HXEGINE_MODEL").unwrap();
    let runtime = std::env::var("HXEGINE_ORT").unwrap();
    let id = request(json!({"command":"open"})).unwrap()["session"]
        .as_u64()
        .unwrap();
    request(json!({"command":"initialize","session":id,"engine_path":engine,"model_path":model,"runtime_path":runtime})).unwrap();
    request(json!({"command":"configure","session":id,"color":"b"})).unwrap();
    let ready = wait_idle(id);
    assert!(ready["error"].is_null(), "{ready}");
    assert_eq!(ready["engine_ready"], true);
    assert_eq!(ready["capture_ready"], true);
    assert_eq!(ready["automation_ready"], true);
    assert!(ready["confirmed_fen"].is_null());
    request(json!({"command":"configure","session":id,"color":null})).unwrap();
    assert!(request(json!({"command":"play","session":id})).is_err());
    request(json!({"command":"initialize_capture","session":id,"model_path":"missing.onnx","runtime_path":runtime})).unwrap();
    let failed = wait_idle(id);
    assert!(failed["error"].is_string());
    assert_eq!(failed["capture_ready"], false);
    assert_eq!(failed["engine_ready"], true);
    assert!(request(json!({"command":"play","session":id})).is_err());
    request(json!({"command":"close","session":id})).unwrap();
}

#[test]
fn ffi_handles_bad_buffers_json_utf8_and_allocations() {
    for bytes in [b"{".as_slice(), &[255u8], b"{}"] {
        let input = hxegine_alloc(bytes.len());
        assert!(!input.is_null());
        unsafe {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), input, bytes.len());
            let response = hxegine_request(input, bytes.len());
            let envelope: Value =
                serde_json::from_slice(CStr::from_ptr(response).to_bytes()).unwrap();
            assert_eq!(envelope["ok"], false);
            hxegine_free_response(response);
            hxegine_free_input(input, bytes.len());
        }
    }
    assert!(hxegine_alloc(0).is_null());
    assert!(hxegine_alloc(1024 * 1024 + 1).is_null());
    unsafe {
        let response = hxegine_request(std::ptr::null(), 1);
        assert!(!response.is_null());
        hxegine_free_response(response);
    }
}

fn wait_idle(id: u64) -> Value {
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let state = request(json!({"command":"status","session":id})).unwrap()["state"].clone();
        if state["busy"] == false {
            return state;
        }
        assert!(
            Instant::now() < deadline,
            "Session operation did not finish"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
#[ignore = "Requires HXEGINE_STOCKFISH for real native session integration"]
fn asynchronous_engine_and_stop_invalidate_analysis() {
    let path = std::env::var("HXEGINE_STOCKFISH").unwrap();
    let id = request(json!({"command":"open"})).unwrap()["session"]
        .as_u64()
        .unwrap();
    let accepted =
        request(json!({"command":"initialize_engine","session":id,"engine_path":path})).unwrap();
    assert_eq!(accepted["state"]["busy"], true);
    request(json!({"command":"configure","session":id,"color":"b"})).unwrap();
    assert_eq!(wait_idle(id)["engine_ready"], true);
    request(json!({"command":"configure","session":id,"color":"w"})).unwrap();
    request(json!({"command":"configure","session":id,"depth":10})).unwrap();
    let fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    request(json!({"command":"analyze","session":id,"fen":fen})).unwrap();
    let analysis = wait_idle(id);
    assert!(analysis["analysis"]["best_move"].is_string());
    assert!(analysis["analysis"]["updated_fen"]
        .as_str()
        .unwrap()
        .contains(" b "));
    request(json!({"command":"configure","session":id,"depth":30})).unwrap();
    request(json!({"command":"analyze","session":id,"fen":fen})).unwrap();
    request(json!({"command":"configure","session":id,"color":"b"})).unwrap();
    request(json!({"command":"stop","session":id})).unwrap();
    let stopped = wait_idle(id);
    assert_eq!(stopped["color"], "b");
    assert_eq!(stopped["status"], "Stopped");
    assert!(stopped["analysis"].is_null());
    request(json!({"command":"close","session":id})).unwrap();
}

#[test]
#[ignore = "Requires HXEGINE_STOCKFISH for native optimized-engine fallback"]
fn failed_optimized_engine_falls_back_without_replacing_config() {
    let path = std::fs::canonicalize(std::env::var("HXEGINE_STOCKFISH").unwrap()).unwrap();
    let directory =
        std::env::temp_dir().join(format!("hxegine-engine-fallback-{}", std::process::id()));
    std::fs::create_dir(&directory).unwrap();
    let config = directory.join("engine_config.txt");
    let content = "# User config\nsetoption name Hash value 16\nsetoption name Threads value 1\n";
    std::fs::write(&config, content).unwrap();
    let id = request(json!({"command":"open"})).unwrap()["session"]
        .as_u64()
        .unwrap();
    request(json!({"command":"initialize_engine","session":id,"engine_path":directory.join("missing-optimized-engine"),"fallback_engine_path":path,"engine_working_directory":directory,"config_path":config})).unwrap();
    let ready = wait_idle(id);
    request(json!({"command":"close","session":id})).unwrap();
    assert_eq!(std::fs::read_to_string(&config).unwrap(), content);
    std::fs::remove_file(config).unwrap();
    std::fs::remove_dir(directory).unwrap();
    assert!(ready["error"].is_null(), "{ready}");
    assert_eq!(ready["engine_ready"], true);
}
