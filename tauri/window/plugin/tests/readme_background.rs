// README.md's menu for an app that works in the background (Working in the background on Windows), compiled as an app
// compiles it, on Windows alone, which has it: GitHub's Windows machine builds it
// (.github/workflows/windows-window-test.yml). test/tauri-window.test.ts holds the README's block to the lines below.
#![cfg(target_os = "windows")]

use tauri::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Runtime};
use tauri_plugin_app_kit_window::background::{self, Update};
use tauri_plugin_app_kit_window::Site;

/// The menu of the icon by the clock, built again by the kit each time something it reads here changes.
fn clock_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let (update, can_choose) = match background::update(app) {
        Update::Nothing => ("Check for updates".to_string(), true),
        Update::Checking => ("Checking for updates…".to_string(), false),
        Update::Found(version) => (format!("Update to {version}"), true),
        Update::Installing(version) => (format!("Updating to {version}…"), false),
        Update::Failed(version) => (format!("Could not update to {version}, try again"), true),
    };
    let version = format!("Version {}", app.package_info().version);
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "open", "Open", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "update", update, can_choose, None::<&str>)?,
            &CheckMenuItem::with_id(app, "updates", "Updates by themselves", true, background::updates_by_themselves(app), None::<&str>)?,
            &CheckMenuItem::with_id(app, "sign-in", "Open at sign-in", true, background::opens_at_sign_in(app), None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "version", version, false, None::<&str>)?,
            &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
        ],
    )
}

fn clock_menu_chosen<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        "open" => background::open(app),
        "update" => match background::update(app) {
            Update::Found(_) | Update::Failed(_) => background::install_update(app),
            _ => background::check_for_updates(app),
        },
        "updates" => background::set_updates_by_themselves(app, !background::updates_by_themselves(app)),
        "sign-in" => background::set_opens_at_sign_in(app, !background::opens_at_sign_in(app)),
        "quit" => background::quit(app),
        _ => {}
    }
}

/// Goes over the shell's site and builder before `site.plugin()` is taken.
fn in_background<R: Runtime>(site: Site, builder: tauri::Builder<R>) -> (Site, tauri::Builder<R>) {
    (site.in_background(clock_menu::<R>), builder.on_menu_event(clock_menu_chosen))
}

#[test]
fn the_readme_menu_compiles_for_an_app() {
    let _ = in_background::<tauri::test::MockRuntime>;
}
