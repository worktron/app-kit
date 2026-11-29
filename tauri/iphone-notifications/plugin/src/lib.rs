use tauri::{
    plugin::{Builder as TauriPluginBuilder, TauriPlugin},
    Manager, Runtime,
};

pub use models::*;

#[cfg(not(target_os = "ios"))]
mod desktop;
#[cfg(target_os = "ios")]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

// ---------------------------------------------------------------------------
// Foreground presentation configuration (iOS)
// ---------------------------------------------------------------------------

/// Controls what iOS does when a notification arrives while the app is in
/// the foreground. Maps directly to `UNNotificationPresentationOptions`.
///
/// Apps that mirror their notification content inside the UI (chat,
/// messaging) typically want `silent()` so the user isn't interrupted by a
/// banner while looking at the conversation. Apps where notifications are
/// independently meaningful (reminders, alerts) should keep the default.
///
/// iOS bypasses this entirely when the app is backgrounded or the phone is
/// locked — in those states the system shows the notification natively.
#[derive(Debug, Clone, Copy)]
pub struct ForegroundPresentationOptions {
    /// Show the transient banner dropdown.
    pub banner: bool,
    /// Record the notification in Notification Center / Lock Screen list.
    pub list: bool,
    /// Play the notification sound.
    pub sound: bool,
    /// Update the app icon badge number.
    pub badge: bool,
}

impl Default for ForegroundPresentationOptions {
    /// Pre-0.1.4 hardcoded behavior: banner + list + sound + badge.
    /// Preserved as the default so upgrading doesn't silently change UX.
    fn default() -> Self {
        Self {
            banner: true,
            list: true,
            sound: true,
            badge: true,
        }
    }
}

impl ForegroundPresentationOptions {
    /// No banner or sound, but still recorded in Notification Center and
    /// increments the badge. The recommended preset for chat-style apps
    /// where the notification content is already visible in-app.
    pub fn silent() -> Self {
        Self {
            banner: false,
            list: true,
            sound: false,
            badge: true,
        }
    }

    /// Fully invisible — no banner, no list entry, no sound, no badge.
    /// Use for data-only / silent push where the JS event handler does
    /// all the work.
    pub fn none() -> Self {
        Self {
            banner: false,
            list: false,
            sound: false,
            badge: false,
        }
    }

    /// Matches `UNNotificationPresentationOptions.rawValue` bits:
    ///   badge = 1 << 0, sound = 1 << 1, list = 1 << 3, banner = 1 << 4.
    fn to_bitmask(self) -> u32 {
        let mut bits = 0u32;
        if self.badge {
            bits |= 1 << 0;
        }
        if self.sound {
            bits |= 1 << 1;
        }
        if self.list {
            bits |= 1 << 3;
        }
        if self.banner {
            bits |= 1 << 4;
        }
        bits
    }
}

// ---------------------------------------------------------------------------
// Plugin builder
// ---------------------------------------------------------------------------

/// Fluent builder for the iphone-notifications plugin.
///
/// Usage:
///
/// ```ignore
/// // default: banner + list + sound + badge when foreground
/// tauri_plugin_iphone_notifications::init()
///
/// // silent (recommended for chat apps):
/// tauri_plugin_iphone_notifications::Builder::new()
///     .ios_foreground_presentation(
///         tauri_plugin_iphone_notifications::ForegroundPresentationOptions::silent(),
///     )
///     .build()
///
/// // buttons, whose press answers the site in the background:
/// use tauri_plugin_iphone_notifications::{Builder, NotificationButton, NotificationCategory};
/// Builder::new()
///     .notification_buttons(PAGE, vec![NotificationCategory::new("routine", vec![
///         NotificationButton::new("done", "Done"),
///         NotificationButton::new("not-done", "Not done").destructive(),
///     ])])
///     .build()
/// ```
pub struct Builder {
    ios_foreground_presentation: ForegroundPresentationOptions,
    buttons: Option<ButtonsSetting>,
}

impl Default for Builder {
    fn default() -> Self {
        Self::new()
    }
}

impl Builder {
    pub fn new() -> Self {
        Self {
            ios_foreground_presentation: ForegroundPresentationOptions::default(),
            buttons: None,
        }
    }

    /// The buttons a notification can carry, each category named by the server's `buttons`, and the site a press
    /// answers: the plugin POSTs `{ ...answer.body, button: <id> }` to `site` plus the payload's answer path. `site` is
    /// https; a debug build may use http, as a `TAURI_PAGE_ADDRESS` dev server is. iOS keeps one list of categories per
    /// app, so this replaces any another plugin sets, tauri-plugin-notification's `registerActionTypes` among them.
    pub fn notification_buttons(mut self, site: impl Into<String>, categories: Vec<NotificationCategory>) -> Self {
        self.buttons = Some(ButtonsSetting { site: site.into(), debug: cfg!(debug_assertions), categories });
        self
    }

    /// Configure how notifications are presented when the app is in the
    /// foreground on iOS. No effect on desktop.
    pub fn ios_foreground_presentation(
        mut self,
        options: ForegroundPresentationOptions,
    ) -> Self {
        self.ios_foreground_presentation = options;
        self
    }

    pub fn build<R: Runtime>(self) -> TauriPlugin<R> {
        let foreground_bits = self.ios_foreground_presentation.to_bitmask();
        let buttons = match self.buttons.as_ref().map(serde_json::to_string) {
            Some(Ok(json)) => std::ffi::CString::new(json).ok(),
            _ => None,
        };

        TauriPluginBuilder::<R, ()>::new("iphone-notifications")
            .invoke_handler(tauri::generate_handler![
                commands::request_permission,
                commands::get_token,
                commands::take_tapped_address,
                commands::keep_notifications,
                commands::keep_record
            ])
            .setup(move |app, api| {
                #[cfg(target_os = "ios")]
                let plugin = mobile::init(app, api)?;
                #[cfg(not(target_os = "ios"))]
                let plugin = desktop::init(app, api)?;
                app.manage(plugin);

                // Push the configured foreground options into the Swift
                // runtime now that `register_ios_plugin` has initialized it.
                #[cfg(target_os = "ios")]
                unsafe {
                    iphone_notifications_set_foreground_presentation(foreground_bits);
                }
                #[cfg(not(target_os = "ios"))]
                let _ = foreground_bits;

                // The buttons go to iOS here, before launch finishes, so a press that launches the app finds them.
                #[cfg(target_os = "ios")]
                if let Some(buttons) = &buttons {
                    let set = unsafe { iphone_notifications_set_buttons(buttons.as_ptr()) };
                    if set < 0 {
                        log::error!("[iphone-notifications] the buttons were refused: the phone's log says why");
                    } else {
                        log::info!("[iphone-notifications] {set} categories of buttons registered");
                    }
                }
                #[cfg(not(target_os = "ios"))]
                let _ = &buttons;

                Ok(())
            })
            .build()
    }
}

#[cfg(target_os = "ios")]
extern "C" {
    fn iphone_notifications_set_foreground_presentation(options: u32);

    /// Register the buttons, `json` a `ButtonsSetting`. Returns how many categories it set, -1 when refused.
    fn iphone_notifications_set_buttons(json: *const std::ffi::c_char) -> i32;
}

/// Initializes the plugin with default configuration
/// (banner + list + sound + badge when foreground).
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new().build()
}
