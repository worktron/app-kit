const COMMANDS: &[&str] = &["ringing_device", "take_address", "ask_for_notifications", "ring_simulator"];

fn main() {
    println!("cargo:rerun-if-changed=ios/Sources/CallsPlugin.swift");
    println!("cargo:rerun-if-changed=ios/Sources/RingRules.swift");
    println!("cargo:rerun-if-changed=ios/Package.swift");

    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
