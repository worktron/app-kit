// The page's four commands (tauri/calls/names.ts).

use serde::Serialize;
use tauri::command;

use crate::{Error, Result};

/// What the server needs to ring this phone.
#[derive(Serialize)]
pub(crate) struct Device {
    token: String,
    environment: &'static str,
}

/// Which of Apple's push services the token belongs to: a debug build is signed for development.
#[cfg(target_os = "ios")]
const ENVIRONMENT: &str = if cfg!(debug_assertions) { "development" } else { "production" };

/// This phone's token, or null while Apple has given it none.
#[command]
pub(crate) async fn ringing_device() -> Result<Option<Device>> {
    #[cfg(target_os = "ios")]
    {
        Ok(crate::native::token()?.map(|token| Device { token, environment: ENVIRONMENT }))
    }
    #[cfg(not(target_os = "ios"))]
    Err(Error::UnsupportedPlatform)
}

/// The page of a call answered, or of a missed call's notification tapped, once.
#[command]
pub(crate) async fn take_address() -> Result<Option<String>> {
    #[cfg(target_os = "ios")]
    {
        Ok(crate::native::take_address()?)
    }
    #[cfg(not(target_os = "ios"))]
    Err(Error::UnsupportedPlatform)
}

#[derive(Serialize)]
pub(crate) struct Notifications {
    granted: bool,
}

/// Ask the person to allow the notification a missed call leaves; iOS asks them once.
#[command]
pub(crate) async fn ask_for_notifications() -> Result<Notifications> {
    #[cfg(target_os = "ios")]
    {
        Ok(Notifications { granted: crate::native::ask_for_notifications()? })
    }
    #[cfg(not(target_os = "ios"))]
    Err(Error::UnsupportedPlatform)
}

/// Ring the Simulator, which Apple sends no calls to, for the push the server would send.
#[command]
pub(crate) async fn ring_simulator(push: serde_json::Value) -> Result<()> {
    #[cfg(target_os = "ios")]
    {
        if crate::native::ring_simulator(&push)? { Ok(()) } else { Err(Error::NotASimulator) }
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = push;
        Err(Error::UnsupportedPlatform)
    }
}
