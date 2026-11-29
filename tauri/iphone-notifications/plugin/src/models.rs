use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct PermissionResponse {
    pub granted: bool,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct TokenResponse {
    pub token: String,
    /// Which of Apple's push services the token belongs to: "development" for a debug build, which is installed
    /// from Xcode and signed for development, "production" for a release build, which goes out through TestFlight
    /// or the App Store.
    pub environment: String,
}

/// A button on a notification, in a category `Builder::notification_buttons` registers. iOS shows it on the lock screen,
/// in Notification Center and on the copy an Apple Watch gets, and a press runs on the iPhone in the background.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotificationButton {
    /// What the press sends as `button`, and the action's identifier on iOS.
    pub id: String,
    /// What the button says.
    pub title: String,
    /// Shown red. An Apple Watch's double tap presses the first button that is not destructive.
    pub destructive: bool,
}

impl NotificationButton {
    pub fn new(id: impl Into<String>, title: impl Into<String>) -> Self {
        Self { id: id.into(), title: title.into(), destructive: false }
    }

    /// Shown red, for a button that says no or removes something.
    pub fn destructive(mut self) -> Self {
        self.destructive = true;
        self
    }
}

/// A set of buttons a notification carries by naming its id, as the server's `buttons`. iOS shows at most four on the
/// lock screen and an Apple Watch shows them in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotificationCategory {
    pub id: String,
    pub buttons: Vec<NotificationButton>,
}

impl NotificationCategory {
    pub fn new(id: impl Into<String>, buttons: Vec<NotificationButton>) -> Self {
        Self { id: id.into(), buttons }
    }
}

/// What the Swift side reads at start: where answers go and the buttons. Swift checks it, since one rule there serves
/// both, and refuses a site that is not https, or http in a debug build, whose page can be a dev server on the Mac.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct ButtonsSetting {
    pub site: String,
    pub debug: bool,
    pub categories: Vec<NotificationCategory>,
}
