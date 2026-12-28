// The page's commands (tauri/calls/names.ts).

use serde::{Deserialize, Serialize};
use tauri::{command, AppHandle, Runtime};

use crate::Result;

/// What the server needs to ring this phone.
#[derive(Serialize)]
pub(crate) struct Device {
    token: String,
    /// Which of Apple's push services an iPhone's token belongs to. Firebase has one, so an Android phone has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    environment: Option<&'static str>,
}

/// A debug build is signed for Apple's development service.
#[cfg(target_os = "ios")]
const ENVIRONMENT: &str = if cfg!(debug_assertions) { "development" } else { "production" };

/// This phone's token, or null while Apple or Firebase has given it none.
#[command]
pub(crate) async fn ringing_device<R: Runtime>(app: AppHandle<R>) -> Result<Option<Device>> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        Ok(crate::native::token()?.map(|token| Device { token, environment: Some(ENVIRONMENT) }))
    }
    #[cfg(target_os = "android")]
    {
        Ok(crate::android::token(&app).await?.map(|token| Device { token, environment: None }))
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = app;
        Err(crate::Error::UnsupportedPlatform)
    }
}

/// The page of a call answered, or of a missed call's notification tapped, once.
#[command]
pub(crate) async fn take_address<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        Ok(crate::native::take_address()?)
    }
    #[cfg(target_os = "android")]
    {
        crate::android::take_address(&app).await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = app;
        Err(crate::Error::UnsupportedPlatform)
    }
}

#[derive(Serialize)]
pub(crate) struct Notifications {
    granted: bool,
}

/// Ask the person to allow notifications: a missed call's on an iPhone, and the ringing too on Android.
#[command]
pub(crate) async fn ask_for_notifications<R: Runtime>(app: AppHandle<R>) -> Result<Notifications> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        Ok(Notifications { granted: crate::native::ask_for_notifications()? })
    }
    #[cfg(target_os = "android")]
    {
        Ok(Notifications { granted: crate::android::ask_for_notifications(&app).await? })
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = app;
        Err(crate::Error::UnsupportedPlatform)
    }
}

/// What Android lets this app do when a call comes.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RingingPermissions {
    notifications: bool,
    full_screen: bool,
}

/// Whether Android shows this app's calls, and over a locked screen. An iPhone needs neither to ring.
#[command]
pub(crate) async fn ringing_permissions<R: Runtime>(app: AppHandle<R>) -> Result<RingingPermissions> {
    #[cfg(target_os = "android")]
    {
        crate::android::ringing_permissions(&app).await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err(crate::Error::NotAndroid)
    }
}

/// Open Android's own setting for one of them.
#[command]
pub(crate) async fn open_ringing_setting<R: Runtime>(app: AppHandle<R>, setting: String) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        crate::android::open_ringing_setting(&app, setting).await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, setting);
        Err(crate::Error::NotAndroid)
    }
}

/// Ring the Simulator, which Apple sends no calls to, or a debug build on Android, for the push the server would send.
#[command]
pub(crate) async fn ring_simulator<R: Runtime>(app: AppHandle<R>, push: serde_json::Value) -> Result<()> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        if crate::native::ring_simulator(&push)? { Ok(()) } else { Err(crate::Error::NotASimulator) }
    }
    #[cfg(target_os = "android")]
    {
        crate::android::ring_simulator(&app, push).await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (app, push);
        Err(crate::Error::UnsupportedPlatform)
    }
}
