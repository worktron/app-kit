//! The Swift side's C functions (CallsPlugin.swift), called directly rather than through Tauri's plugin class, as the
//! kit's other iPhone plugins do.

use std::ffi::{c_char, CStr, CString};

use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, Runtime};

tauri::ios_plugin_binding!(init_plugin_calls);

extern "C" {
    /// Listen for calls, asking about them at `site`, which may be http in a debug build.
    fn calls_start(site: *const c_char, debug: bool);
    /// The phone's token as JSON text, or null. Blocks up to ten seconds. Freed with `calls_free`, as the next is.
    fn calls_token() -> *mut c_char;
    /// The address kept for the page as JSON text, once, or null.
    fn calls_take_address() -> *mut c_char;
    /// Whether the person allows notifications, asking them the first time. Blocks until they answer.
    fn calls_ask_for_notifications() -> bool;
    /// Ring the Simulator for a push given as JSON. False in an app built for a phone.
    fn calls_ring_simulator(push: *const c_char) -> bool;
    fn calls_free(text: *mut c_char);
}

/// Starts the Swift side from the shell's setup, before launch finishes, since a push that starts the app waits for it.
pub fn start<R: Runtime, C: DeserializeOwned>(api: PluginApi<R, C>, site: &str) -> std::result::Result<(), Box<dyn std::error::Error>> {
    api.register_ios_plugin(init_plugin_calls)?;
    let site = CString::new(site)?;
    unsafe { calls_start(site.as_ptr(), cfg!(debug_assertions)) };
    log::info!("[calls] listening for calls");
    Ok(())
}

/// Run `call` on a thread of its own and wait for it, so neither Tauri's runtime nor the main thread waits on iOS.
fn blocking<T: Send + 'static>(call: impl FnOnce() -> T + Send + 'static) -> std::io::Result<T> {
    std::thread::spawn(call).join().map_err(|_| std::io::Error::other("the calls thread stopped"))
}

fn text(pointer: *mut c_char) -> std::io::Result<Option<String>> {
    if pointer.is_null() {
        return Ok(None);
    }
    let json = unsafe {
        let json = CStr::from_ptr(pointer).to_string_lossy().into_owned();
        calls_free(pointer);
        json
    };
    serde_json::from_str(&json).map_err(std::io::Error::other)
}

pub fn token() -> std::io::Result<Option<String>> {
    blocking(|| text(unsafe { calls_token() }))?
}

pub fn take_address() -> std::io::Result<Option<String>> {
    text(unsafe { calls_take_address() })
}

pub fn ask_for_notifications() -> std::io::Result<bool> {
    blocking(|| unsafe { calls_ask_for_notifications() })
}

pub fn ring_simulator(push: &serde_json::Value) -> std::io::Result<bool> {
    let push = CString::new(push.to_string())?;
    Ok(unsafe { calls_ring_simulator(push.as_ptr()) })
}
