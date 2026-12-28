//! Rings the phone for a call on the app's website, with the system's own call screen, and hands an answered call to the
//! page. The iPhone's half is Swift (ios/Sources), Android's Kotlin (android/src/main/java).

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "ios")]
mod native;

mod commands;
mod error;

pub use error::{Error, Result};

/// Initializes the plugin. `site` is the address the app's window opens, whose server a ringing phone asks about the
/// call and whose pages an answer opens: https, or http in a debug build, as a `TAURI_PAGE_ADDRESS` dev server is.
pub fn init<R: Runtime>(site: impl Into<String>) -> TauriPlugin<R> {
    let site = site.into();
    Builder::new("calls")
        .invoke_handler(tauri::generate_handler![
            commands::ringing_device,
            commands::take_address,
            commands::ask_for_notifications,
            commands::ringing_permissions,
            commands::open_ringing_setting,
            commands::ring_simulator
        ])
        .setup(move |_app, _api| {
            #[cfg(target_os = "ios")]
            native::start(_api, &site)?;
            #[cfg(target_os = "android")]
            android::start(_app, _api, &site)?;
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            let _ = &site;
            Ok(())
        })
        .build()
}
