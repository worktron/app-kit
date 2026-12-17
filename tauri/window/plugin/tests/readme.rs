// README.md's shell (A window onto the hosted site), compiled as an app compiles it, so the README never shows a
// shell that does not build. test/tauri-window.test.ts holds the README's block to the lines below, up to the test.

use tauri::window::Color;
use tauri::{Manager, Runtime};
use tauri_plugin_app_kit_window::{log_to_file, show_once_placed, Site, StartPage};
#[cfg(target_os = "macos")]
use tauri_plugin_app_kit_window::AppMenu;

/// The site this build loads: a dev server's address when the build is given one, else the site.
const PAGE: &str = match option_env!("TAURI_PAGE_ADDRESS") {
    Some(address) => address,
    None => "https://app.example.com",
};

/// The commit About names, which the release command passes in (`APP_COMMIT=$(git rev-parse --short HEAD)`).
#[cfg(target_os = "macos")]
const COMMIT: &str = match option_env!("APP_COMMIT") {
    Some(commit) => commit,
    None => "development",
};

fn shell<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    let site = Site::new(PAGE.parse().expect("PAGE is an address")).scheme("com.example.app");
    #[cfg(target_os = "windows")]
    let builder = tauri_plugin_app_kit_window::single_instance(builder);
    let builder = builder
        .plugin(log_to_file("example_app"))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::new()
            .with_state_flags(tauri_plugin_window_state::StateFlags::all() - tauri_plugin_window_state::StateFlags::VISIBLE)
            .with_filter(tauri_plugin_app_kit_window::keeps_window_state)
            .build(),
    );
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| AppMenu::new().settings_window().sign_out().commit(COMMIT).build(app));
    let builder = builder.plugin(site.plugin());
    builder.setup(move |app| {
        app.add_capability(site.capability())?;
        let window = site
            .start_page_window(app, StartPage::new(Color(5, 5, 5, 255), Color(230, 230, 230, 255)))
            .title("Example")
            .inner_size(1280.0, 860.0)
            .build()?;
        show_once_placed(&window);
        Ok(())
    })
}

#[test]
fn the_readme_shell_compiles_for_an_app() {
    let _ = shell::<tauri::test::MockRuntime>;
}
