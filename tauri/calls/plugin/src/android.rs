//! The Kotlin side's commands (android/src/main/java/CallsPlugin.kt), called through Tauri's plugin class. The ringing
//! itself needs none of this: Firebase's message starts the Kotlin with no window and no Rust.

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Manager, Runtime,
};

use crate::{commands::RingingPermissions, Result};

/// The Kotlin half's package, which its build.gradle.kts names as its namespace.
const IDENTIFIER: &str = "app.kit.calls";

struct Phone<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
struct Start<'a> {
    site: &'a str,
}

/// Starts the Kotlin side from the shell's setup, which keeps `site` for a message that comes while the app is closed.
pub fn start<R: Runtime, C: DeserializeOwned>(app: &AppHandle<R>, api: PluginApi<R, C>, site: &str) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let handle = api.register_android_plugin(IDENTIFIER, "CallsPlugin")?;
    handle.run_mobile_plugin::<()>("start", Start { site })?;
    app.manage(Phone(handle));
    Ok(())
}

async fn ask<R: Runtime, T: DeserializeOwned>(app: &AppHandle<R>, command: &str, payload: impl Serialize) -> Result<T> {
    Ok(app.state::<Phone<R>>().0.run_mobile_plugin_async(command, payload).await?)
}

#[derive(Deserialize)]
struct Device {
    token: Option<String>,
}

pub async fn token<R: Runtime>(app: &AppHandle<R>) -> Result<Option<String>> {
    Ok(ask::<R, Device>(app, "ringingDevice", ()).await?.token)
}

#[derive(Deserialize)]
struct Kept {
    address: Option<String>,
}

pub async fn take_address<R: Runtime>(app: &AppHandle<R>) -> Result<Option<String>> {
    Ok(ask::<R, Kept>(app, "takeAddress", ()).await?.address)
}

#[derive(Deserialize)]
struct Asked {
    granted: bool,
}

pub async fn ask_for_notifications<R: Runtime>(app: &AppHandle<R>) -> Result<bool> {
    Ok(ask::<R, Asked>(app, "askForNotifications", ()).await?.granted)
}

pub async fn ringing_permissions<R: Runtime>(app: &AppHandle<R>) -> Result<RingingPermissions> {
    ask(app, "ringingPermissions", ()).await
}

#[derive(Serialize)]
struct Setting {
    setting: String,
}

pub async fn open_ringing_setting<R: Runtime>(app: &AppHandle<R>, setting: String) -> Result<()> {
    ask(app, "openRingingSetting", Setting { setting }).await
}

pub async fn ring_simulator<R: Runtime>(app: &AppHandle<R>, push: serde_json::Value) -> Result<()> {
    ask(app, "ringSimulator", push).await
}
