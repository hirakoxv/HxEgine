//! Native services ported from src/services and src/utils.
// The session snapshot is one large json! literal; give macro expansion headroom.
#![recursion_limit = "256"]
pub mod android;
pub mod calibration;
pub mod controller;
pub mod cpu;
pub mod desktop;
pub mod diagnostics;
pub mod engine;
pub mod ffi;
pub mod hotkeys;
pub mod human;
pub mod installer;
pub mod maia;
pub mod resources;
pub mod session;
pub mod telemetry;
pub mod updater;
pub mod vision;
