//! A Tauri window onto an app's hosted site, for the Mac, Windows, the iPhone and Android: what every such app's shell
//! wrote by hand.
//!
//! The window loads the app's own site, so sign-in, data and every deploy are the site's. This plugin adds:
//! - desktop sign-in's shell half: the browser's `<scheme>://sign-in` link handed to the page (app-kit/tauri/sign-in);
//! - `<scheme>://open`, which any web page can open to bring the window to the front, as a Dock click does;
//! - links: the site stays in the window, other sites go to the default browser, mail, phone and text links to their
//!   apps, and anything else does nothing (links.rs);
//! - on the Mac and Windows, a popup of the site's own origin (window.open with a size) opened as a window of the app's
//!   own, on the opener's web view setup so it shares its storage and window.opener, with the main window's grant and
//!   link rules, found again by its name and brought forward each time its page moves (`Site::opened_window`);
//! - the page's grant, named as local and remote, since a built app counts a page under frontendDist as local;
//! - the kit's start page (../start/index.html), which the window opens on and which goes on to the site once it
//!   answers, and otherwise says it cannot reach it (`Site::start_page_window`);
//! - on the iPhone, window.open handed to Safari, which the iPhone's web view drops, and the swipe from the left edge
//!   back through the site's pages and in-page moves, which iOS keeps off, and no "Undo Typing" alert on a shake
//!   (iphone.rs);
//! - on Android, the same window, links and sign-in, with a sign-in that came back before the window was made kept
//!   until it is, since Android often ends an app behind the browser;
//! - on the Mac: closing hides the window, out of full screen first (full_screen.rs), and a Dock click brings it back, the page keeps running hidden, Restart once
//!   a newer build is installed, View's zoom kept across launches, the page told about full screen, and a window shown
//!   only once it is back where it was and inside its screen (mac.rs, fit.rs), the menu bar every app shows, with Back and Forward on ⌘[ and ⌘] (menu.rs), with
//!   Edit's Find, which opens a find bar over the page that counts and marks the matches (find.rs), updates from the app's
//!   releases when its tauri.conf.json has plugins.updater (updates.rs), and the kit's Settings window, with its switch
//!   that opens the app at login (settings.rs, login_item.rs), for an app whose menu asks for it, on by itself once at
//!   the first launch of a release for an app that asks for that too, and a download saved to the Downloads folder and
//!   selected in Finder, never opened (downloads.rs);
//! - on Windows: one copy of the app, so desktop sign-in's link, which Windows hands a second copy, reaches the window,
//!   which comes forward (windows.rs), and the window shown only once it is back where it was and inside its screen. Closing it quits the app,
//!   as Windows apps do, unless the app asks to work in the background, which adds an icon by the clock, a start at
//!   sign-in and updates by themselves (background.rs). The Mac's menu bar and Settings window are not there.
//!
//! Each decision is logged by host only, never a path, query or fragment, where a sign-in ticket can be. README.md's
//! "A window onto the hosted site" shows an app's shell.

#[cfg(any(target_os = "macos", target_os = "windows", test))]
mod fit;
mod links;
mod sign_in;

#[cfg(target_os = "windows")]
pub mod background;
#[cfg(all(test, not(target_os = "windows")))]
mod background;

#[cfg(target_os = "android")]
mod android;
#[cfg(any(target_os = "android", test))]
mod bar_icons;
#[cfg(any(target_os = "ios", target_os = "android"))]
mod iphone;
#[cfg(target_os = "macos")]
mod downloads;
#[cfg(target_os = "macos")]
mod find;
#[cfg(target_os = "macos")]
mod front;
#[cfg(target_os = "macos")]
mod full_screen;
#[cfg(any(target_os = "macos", target_os = "windows"))]
mod kept;
#[cfg(any(target_os = "macos", target_os = "windows"))]
mod launch;
#[cfg(target_os = "macos")]
mod login_item;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
mod menu;
#[cfg(target_os = "macos")]
mod menu_check;
#[cfg(target_os = "macos")]
mod menu_walk;
#[cfg(target_os = "macos")]
mod quiet_start;
#[cfg(target_os = "macos")]
mod relaunch;
#[cfg(target_os = "macos")]
mod screen_lock;
#[cfg(target_os = "macos")]
mod settings;
#[cfg(any(target_os = "windows", test))]
mod sign_in_entry;
#[cfg(any(target_os = "macos", target_os = "windows"))]
mod updates;
#[cfg(any(target_os = "windows", test))]
mod windows;
#[cfg(any(target_os = "windows", test))]
mod windows_proxy;
#[cfg(all(test, target_os = "macos"))]
mod test_support;

#[cfg(target_os = "macos")]
pub use menu::{update_item, AppMenu, FILE_MENU, VIEW_MENU};
#[cfg(target_os = "macos")]
pub use settings::SETTINGS_WINDOW;
#[cfg(target_os = "windows")]
pub use windows::single_instance;
#[cfg(target_os = "windows")]
pub use windows_proxy::proxy_for_address;

use links::{link_decision, loggable, new_window_decision, opens_own_window, Link};
use tauri::ipc::CapabilityBuilder;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent};
use tauri::window::Color;
use tauri::{AppHandle, Manager, RunEvent, Runtime, Url, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use tauri::menu::{MenuItem, MenuItemBuilder};

/// The window's label. The plugin acts on this window only, so a second window an app opens closes, keeps its zoom
/// and follows its own links. The one exception is the Mac menu's Reload, Back and Forward, which act on whichever window
/// is in front, and Find, which acts on one a page opened too (front.rs).
pub const MAIN: &str = "main";

/// The start of the label of each window a page of the site opens as a popup (`Site::opened_window`): `opened-1`,
/// `opened-2` and on, never used twice in a run.
pub const OPENED_PREFIX: &str = "opened-";

/// Whether an app's window-state plugin keeps `label`'s size and place: every window but those a page's popup opened.
/// An app passes it to window-state's `with_filter` (README, "A window onto the hosted site"). An opened window keeps
/// the size its page asks for, and on Windows window-state restoring a size it saved for one, as the window is made,
/// freezes the app: the restore moves the window inside Tauri's call to the plugins that a window is ready, and
/// Windows answers the move at once, into Tauri, which waits on that same call.
pub fn keeps_window_state(label: &str) -> bool {
    !label.starts_with(OPENED_PREFIX)
}

/// The grant's name for every opened window, which Tauri matches against a window's label.
const OPENED_WINDOWS: &str = "opened-*";

/// The number of the last window opened, for the next one's label.
#[cfg(any(target_os = "macos", target_os = "windows"))]
static OPENED_COUNT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

const MISSING_OPENER: &str = "app-kit's window sends links out through the opener plugin: register \
    tauri_plugin_opener::init() before tauri_plugin_app_kit_window (README.md, A window onto the hosted site)";

/// Where the window hands the start page its settings, and the health route it asks by default (names.ts).
const START_PAGE_SETTINGS: &str = "__APP_KIT_START_PAGE__";
const START_PAGE_HEALTH: &str = "/api/health";
/// The start page, in the folder an app's frontendDist names, which holds it and the Settings page alone.
const START_PAGE: &str = "index.html";

/// What the kit's start page shows in an app's own colors: its background, which is also the window's first frame, and
/// its text. It asks the site's health route, `/api/health` unless `health` names another.
#[derive(Clone, Debug)]
pub struct StartPage {
    background: Color,
    text: Color,
    health: String,
}

impl StartPage {
    pub fn new(background: Color, text: Color) -> Self {
        StartPage { background, text, health: START_PAGE_HEALTH.into() }
    }

    /// The path on the site that answers once it is up, for a server not on app-kit/server/start.
    pub fn health(mut self, path: impl Into<String>) -> Self {
        self.health = path.into();
        self
    }
}

/// A color as CSS writes it, without its alpha: the page is opaque.
fn css(color: Color) -> String {
    format!("#{:02x}{:02x}{:02x}", color.0, color.1, color.2)
}

/// The app's hosted site, and what the window keeps of it.
#[derive(Clone, Debug)]
pub struct Site {
    address: Url,
    scheme: Option<String>,
    kept: Vec<String>,
    send_out_instead: Option<fn(&Url)>,
    #[cfg(target_os = "macos")]
    opened_test: Option<fn(*mut std::ffi::c_void)>,
    #[cfg(target_os = "macos")]
    select_download: fn(&std::path::Path),
    #[cfg(target_os = "macos")]
    update_test: Option<UpdateTest>,
    #[cfg(any(target_os = "windows", test))]
    background: background::Asked,
}

/// What a test of installing by itself puts in place of the real thing: the program the app counts as launched from,
/// inside a scratch app bundle the update replaces, the opener the restart opens it again with, which records what it
/// was asked, and shorter times than `updates::TIMING`'s. Never for an app.
#[cfg(target_os = "macos")]
#[doc(hidden)]
#[derive(Clone, Debug)]
pub struct UpdateTest {
    pub program: std::path::PathBuf,
    pub opener: std::path::PathBuf,
    pub look_every: std::time::Duration,
    pub away_for: std::time::Duration,
    pub ask_every: std::time::Duration,
    pub check_within: std::time::Duration,
    /// Whether the screen is locked, in place of what macOS says.
    pub locked: fn() -> bool,
}

impl Site {
    /// The site at `address`. A page under its host, or a subdomain of it, stays in the window.
    pub fn new(address: Url) -> Self {
        Site {
            address,
            scheme: None,
            kept: Vec::new(),
            send_out_instead: None,
            #[cfg(target_os = "macos")]
            opened_test: None,
            #[cfg(target_os = "macos")]
            select_download: downloads::select_in_finder,
            #[cfg(target_os = "macos")]
            update_test: None,
            #[cfg(any(target_os = "windows", test))]
            background: background::Asked::default(),
        }
    }

    /// Has the app work in the background on Windows (background.rs): closing its window hides it, an icon by the clock
    /// opens it again and shows the menu `menu` builds, it opens hidden when the person signs in, and it installs
    /// updates by itself while its window is closed. `menu` is called once the app's own setup is done, on the main
    /// thread, and again each time something it can read from `background` changes; the app answers its items' events
    /// itself, as any menu's. README.md, "Working in the background on Windows".
    #[cfg(any(target_os = "windows", test))]
    pub fn in_background<R: Runtime>(mut self, menu: fn(&AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>>) -> Self {
        self.background.menu = Some(std::sync::Arc::new(menu));
        self
    }

    /// Asks the app itself, after its page, whether an update may end it now, for work the page knows nothing of. By
    /// itself an update waits until it says yes; a pressed Update waits up to ten minutes, asking every second, then
    /// stands as failed. Called on a thread of its own, never the main one. `background::update` already says
    /// `Installing` as it is called, so an app that reads that before starting such work never starts it too late.
    #[cfg(any(target_os = "windows", test))]
    pub fn may_restart<R: Runtime>(mut self, may_restart: fn(&AppHandle<R>) -> bool) -> Self {
        self.background.may_restart = Some(std::sync::Arc::new(may_restart));
        self
    }

    /// What the window does with a download once it has arrived, in place of selecting it in Finder: for a test, which
    /// must never bring Finder forward.
    #[cfg(target_os = "macos")]
    #[doc(hidden)]
    pub fn on_downloaded(mut self, downloaded: fn(&std::path::Path)) -> Self {
        self.select_download = downloaded;
        self
    }

    /// What the window does with an address it sends out, in place of handing it to the default browser: for a test,
    /// which must never open the browser. The decision is logged as for the real thing.
    #[doc(hidden)]
    pub fn send_out_instead(mut self, instead: fn(&Url)) -> Self {
        self.send_out_instead = Some(instead);
        self
    }

    /// Called with an opened window's NSWindow while it is still hidden, before it is shown: for tests/opened_window.rs,
    /// which moves it off every screen so nothing it does is ever seen.
    #[cfg(target_os = "macos")]
    #[doc(hidden)]
    pub fn on_window_opened(mut self, opened: fn(*mut std::ffi::c_void)) -> Self {
        self.opened_test = Some(opened);
        self
    }

    /// Installs updates by itself into a scratch app bundle, restarting through a stand-in opener, on shorter times: for
    /// tests/updates_by_itself.rs, which must never replace a real app or open one.
    #[cfg(target_os = "macos")]
    #[doc(hidden)]
    pub fn update_test(mut self, test: UpdateTest) -> Self {
        self.update_test = Some(test);
        self
    }

    /// The program the app was launched from, the opener its restart uses, when it looks whether to install by itself,
    /// and what says whether the screen is locked: the real ones, unless a test put others in their place.
    #[cfg(target_os = "macos")]
    fn update_settings(&self) -> (Option<std::path::PathBuf>, std::path::PathBuf, updates::Timing, fn() -> bool) {
        match &self.update_test {
            Some(test) => (
                Some(test.program.clone()),
                test.opener.clone(),
                updates::Timing { look_every: test.look_every, away_for: test.away_for, ask_every: test.ask_every, check_within: test.check_within },
                test.locked,
            ),
            None => (std::env::current_exe().ok(), relaunch::OPENER.into(), updates::TIMING, screen_lock::locked),
        }
    }

    /// The app's own link scheme, as tauri.conf.json registers it: desktop sign-in's link from the browser arrives on
    /// it, and the page restarts the app through it. Without one, the window takes no sign-in and offers no Restart.
    /// Capitals make no difference: a link's scheme always arrives in lower case, so it is kept so here.
    pub fn scheme(mut self, scheme: impl Into<String>) -> Self {
        self.scheme = Some(scheme.into().to_ascii_lowercase());
        self
    }

    /// Keeps pages and frames from `host`, and its subdomains, in the window. WebKit asks about every frame, so a
    /// frame the page embeds from another site, such as a video, otherwise goes to the default browser.
    pub fn keep_in_window(mut self, host: impl Into<String>) -> Self {
        self.kept.push(host.into());
        self
    }

    pub fn address(&self) -> &Url {
        &self.address
    }

    fn on_site(&self, url: &Url) -> bool {
        url.origin() == self.address.origin()
    }

    /// Whether `url` is a web page at another address than the site's, which the window keeps, such as a subdomain's;
    /// neither the site nor the start page, which `tauri dev` serves at `dev_url`.
    #[cfg(target_os = "macos")]
    fn elsewhere(&self, url: &Url, dev_url: Option<&Url>) -> bool {
        matches!(url.scheme(), "http" | "https") && !self.on_site(url) && !dev_url.is_some_and(|dev| dev.origin() == url.origin())
    }

    /// The page's grant, which the app adds its own permissions to. Tauri sorts a page as local or remote by its
    /// address: in a built app a page under `frontendDist` counts as local, and in a debug build the dev server counts
    /// as remote, so the grant names both. A grant for remote pages alone left an installed app's page with no
    /// permissions at all, and a debug build hid it. The opener's permissions let its own script send a link with
    /// target=_blank out, and on the iPhone this plugin's script send window.open out. It names the windows a page opens
    /// as well as the main one, so a page in either has what the app grants. On the Mac an opened window's calls into
    /// the app arrive as the main window's anyway: wry builds it on the main window's web view setup, whose handler they
    /// reach. It grants the plugin's command that brings an opened window forward when a page's window.open finds it
    /// by its name (`OPEN_BY_NAME_SCRIPT`).
    pub fn capability(&self) -> CapabilityBuilder {
        let origin = self.address.origin().ascii_serialization();
        CapabilityBuilder::new("app-kit-window-page")
            .remote(format!("{origin}/*"))
            .local(true)
            .window(MAIN)
            .window(OPENED_WINDOWS)
            .permission("opener:allow-open-url")
            .permission("opener:allow-default-urls")
            .permission(BRING_FORWARD_PERMISSION)
    }

    /// The window, opening on `start`: the site itself, or a page the app bundles that goes on to it. The app adds
    /// its title, size and first-frame color, and builds it. On the Mac and Windows it opens centered and hidden: show
    /// it with `show_once_placed`, after the window-state plugin has put it back where it was. On the Mac, after a
    /// restart into an update, one opened on the site itself opens on the page the window was on.
    pub fn window<'a, R: Runtime, M: Manager<R>>(&self, manager: &'a M, start: WebviewUrl) -> WebviewWindowBuilder<'a, R, M> {
        let (app, site) = (manager.app_handle().clone(), self.clone());
        #[cfg(target_os = "macos")]
        let start = match start {
            WebviewUrl::External(url) if url == self.address => WebviewUrl::External(self.kept_address(manager).unwrap_or(url)),
            start => start,
        };
        let builder = WebviewWindowBuilder::new(manager, MAIN, start).on_new_window(move |url, features| new_window(&app, &site, url, features));
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        let builder = builder.center().visible(false);
        let builder = self.site_webview(builder);
        #[cfg(any(target_os = "ios", target_os = "android"))]
        let builder = builder.initialization_script(iphone::WINDOW_OPEN_SCRIPT);
        builder
    }

    /// What every window onto the site has on its web view, the main one and the ones its pages open.
    fn site_webview<'a, R: Runtime, M: Manager<R>>(&self, builder: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        let builder = builder.initialization_script(OPEN_BY_NAME_SCRIPT);
        // WebKit suspends a hidden page after about five minutes, which would stop a page's polls and alerts while the
        // window is closed, when they matter most.
        #[cfg(target_os = "macos")]
        let builder = builder.background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
        // wry cancels every download in a window with no download handler, so a Download link did nothing.
        #[cfg(target_os = "macos")]
        let builder = {
            let downloads = downloads::Downloads::new(self.select_download);
            builder.on_download(move |_webview, event| match event {
                tauri::webview::DownloadEvent::Requested { url, destination } => downloads.requested(&url, destination),
                tauri::webview::DownloadEvent::Finished { url, success, .. } => {
                    downloads.finished(&url, success);
                    true
                }
                _ => true,
            })
        };
        builder
    }

    /// A window of the app's own for a page's popup of the site (`opens_own_window`), answered to the web view as the
    /// window it asked for. `window_features` builds it on the opener's web view setup, WebKit's configuration on the
    /// Mac and WebView2's environment on Windows, so the two share storage, the popup has window.opener, and a later
    /// window.open with the same name finds it and loads the new address in it, which `navigation` and the page-load
    /// hook then treat as the main window's and bring forward. It opens at the size the page asked for, where the page
    /// asked or centered, made to fit inside its screen as the main window is (fit.rs), hidden until it is built, titled by its page, and closes like any window: on the Mac it is
    /// never hidden for the Dock to bring back, as the main window is. Its own popups open the same way.
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    fn opened_window<R: Runtime>(&self, app: &AppHandle<R>, url: &Url, features: NewWindowFeatures) -> tauri::Result<WebviewWindow<R>> {
        let label = format!("{OPENED_PREFIX}{}", OPENED_COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1);
        let (size, position) = (features.size(), features.position());
        let (opener_app, site) = (app.clone(), self.clone());
        // WebKit and WebView2 load the popup's address into the web view once it is handed back, so it starts blank.
        let blank = WebviewUrl::External("about:blank".parse().expect("about:blank is an address"));
        let builder = WebviewWindowBuilder::new(app, &label, blank)
            .title(&app.package_info().name)
            .visible(false)
            .window_features(features)
            .on_document_title_changed(|window, title| {
                let _ = window.set_title(&title);
            })
            .on_new_window(move |url, features| new_window(&opener_app, &site, url, features));
        let window = self.site_webview(builder).build()?;
        // An app's window-state plugin puts back, as the window is built, what it saved for this label in an earlier
        // run, since the labels count from 1 in every run, so the page's size and place go back over it.
        if window.is_fullscreen().unwrap_or(false) {
            let _ = window.set_fullscreen(false);
        }
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        }
        if let Some(size) = size {
            let _ = window.set_size(size);
        }
        let _ = match position {
            Some(position) => window.set_position(position),
            None => window.center(),
        };
        // A page can ask for a size larger than the screen, or a place on one no longer attached.
        #[cfg(target_os = "macos")]
        {
            let opened_test = self.opened_test;
            fit::fit_then(&window, move |window| {
                if let (Some(opened), Ok(ns_window)) = (opened_test, window.ns_window()) {
                    opened(ns_window);
                }
                let _ = window.show();
                let _ = window.set_focus();
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            fit::fit_to_screen(&window);
            let _ = window.show();
            let _ = window.set_focus();
        }
        log::info!("opened a window of the app's own, {label}, for a popup of {}", loggable(url));
        Ok(window)
    }

    /// The window, opening on the kit's start page, which goes on to the site as soon as it answers and otherwise says
    /// it cannot reach it, with Try again, so a window with no connection is never blank. The app's tauri.conf.json
    /// points `build.frontendDist` at the page's folder in the kit bun installed; the page uses no permission, so it
    /// needs nothing granted beyond `capability`. Its words name the app by its productName. The window's first frame
    /// is the page's background. The app adds its title and size, as for `window`, and builds it. On the Mac, after a
    /// restart into an update, it goes on to the page the window was on, where that is a page of the site's.
    pub fn start_page_window<'a, R: Runtime, M: Manager<R>>(&self, manager: &'a M, page: StartPage) -> WebviewWindowBuilder<'a, R, M> {
        #[cfg(target_os = "macos")]
        let opens_on = self.kept_address(manager);
        #[cfg(not(target_os = "macos"))]
        let opens_on = None;
        let script = self.start_page_script(&manager.package_info().name, &page, opens_on.as_ref());
        #[cfg(target_os = "macos")]
        settings::keep_colors(manager, &page);
        #[cfg(target_os = "android")]
        manager.manage(android::BarColor(page.background));
        let place = if opens_on.is_some() { ", on the page the window was on," } else { "" };
        log::info!("the window opens on the start page, which goes on to {}{place} once it answers", loggable(&self.address));
        self.window(manager, WebviewUrl::App(START_PAGE.into())).background_color(page.background).initialization_script(script)
    }

    /// The page the window was on before the restart this copy came from.
    #[cfg(target_os = "macos")]
    fn kept_address<R: Runtime, M: Manager<R>>(&self, manager: &M) -> Option<Url> {
        self.page_of_the_site(manager.try_state::<MacWindow>()?.after.as_ref()?.address.as_deref()?)
    }

    /// The page `address` names, when it is one of the site's: the window opens on no other, whatever a file says.
    #[cfg(target_os = "macos")]
    fn page_of_the_site(&self, address: &str) -> Option<Url> {
        Url::parse(address).ok().filter(|address| self.on_site(address))
    }

    /// The script that hands the start page its settings before its own script runs. The window runs it on every page
    /// it loads, so it sets them only off the site, which never sees them. Each value is JSON, so no name or address
    /// can end the string it is in.
    fn start_page_script(&self, name: &str, page: &StartPage, opens_on: Option<&Url>) -> String {
        let mut settings = serde_json::json!({
            "address": self.address.as_str(),
            "health": page.health,
            "name": name,
            "background": css(page.background),
            "text": css(page.text),
        });
        if let Some(opens_on) = opens_on {
            settings["opensOn"] = opens_on.as_str().into();
        }
        // An app that works in the background asks its page before an update by itself. This one holds nothing to lose,
        // and says so, or an app whose site is down could never take the update that mends it.
        #[cfg(any(target_os = "windows", test))]
        if self.background.menu.is_some() {
            settings["mayRestart"] = true.into();
        }
        let origin = serde_json::Value::from(self.address.origin().ascii_serialization());
        format!("if (location.origin !== {origin}) window.{START_PAGE_SETTINGS} = {settings};")
    }

    /// The plugin, registered after the opener plugin, on the Mac and Windows after the window-state plugin, and on
    /// Windows after `single_instance` and, for an app with a `scheme`, the deep-link plugin.
    pub fn plugin<R: Runtime>(&self) -> TauriPlugin<R> {
        let for_navigation = self.clone();
        let for_events = self.clone();
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        let for_setup = self.clone();
        let for_load = self.clone();
        let for_send_out = self.clone();
        let builder = Builder::new("app-kit-window").on_webview_ready(|webview| {
            #[cfg(target_os = "ios")]
            if on_main(webview.label()) {
                iphone::allow_swipe_back(&webview);
                iphone::turn_off_shake_to_undo();
            }
            #[cfg(target_os = "android")]
            if on_main(webview.label()) {
                android::colour_bars(&webview);
            }
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            let _ = webview;
        });
        // The Settings window's switch, which only that window is granted (settings.rs), and bringing an opened window
        // forward, which the site's windows are (`capability`).
        #[cfg(target_os = "macos")]
        let builder = builder.invoke_handler(tauri::generate_handler![
            settings::open_at_login_status,
            settings::open_at_login_set,
            settings::open_login_items,
            bring_forward
        ]);
        #[cfg(target_os = "windows")]
        let builder = builder.invoke_handler(tauri::generate_handler![bring_forward]);
        builder
            .setup(move |app, _api| {
                if app.try_state::<tauri_plugin_opener::Opener<R>>().is_none() {
                    return Err(MISSING_OPENER.into());
                }
                app.manage(KeptSignIn::default());
                if let Some(instead) = for_send_out.send_out_instead {
                    app.manage(SendOutInstead(instead));
                }
                #[cfg(target_os = "android")]
                _api.register_android_plugin(android::IDENTIFIER, "WindowPlugin")?;
                #[cfg(target_os = "macos")]
                {
                    let (program, opener, timing, locked) = for_setup.update_settings();
                    let mut after = launch::launched_after(std::env::args_os().skip(1).collect::<Vec<_>>().iter());
                    // Taken at every launch, so a page a restart left is never opened by a later one.
                    let page = app.path().app_data_dir().ok().and_then(|folder| relaunch::take_page(&folder));
                    if let Some(after) = &mut after {
                        after.address = page;
                        if after.quiet {
                            quiet_start::stay_behind();
                        }
                    }
                    log_launched_after(app, after.as_ref());
                    app.manage(MacWindow {
                        launched: mac::Launched::at(program.clone()),
                        opener,
                        not_fitted: AtomicBool::new(after.as_ref().is_some_and(|after| after.quiet && !after.window_open)),
                        after,
                        address: for_setup.address.clone(),
                        full_screen_told: Mutex::new(None),
                        closing: Mutex::new(full_screen::Closing::default()),
                        zoom: Mutex::new(None),
                    });
                    full_screen::follow(app);
                    app.manage(settings::SettingsState::default());
                    app.manage(menu::KeptChoice::default());
                    // After the log plugin's setup, so the first launch's line reaches the log.
                    login_item::ready(app);
                    updates::start(app, program, timing, locked);
                    menu_check::start_if_asked(app, &for_setup.address);
                }
                #[cfg(target_os = "windows")]
                {
                    windows::check_order(app, &for_setup)?;
                    windows::listen(app, &for_setup);
                    let program = std::env::current_exe().ok();
                    let args: Vec<_> = std::env::args_os().skip(1).collect();
                    let installed = program.as_deref().is_some_and(updates::installed);
                    let started = background::Started::new(&args, installed, app.path().app_data_dir().ok());
                    if for_setup.background.menu.is_some() {
                        log_launched_after(app, started.after.as_ref());
                    }
                    background::start(app, &for_setup.background, started, Box::new(background::ThisPc), updates::in_background::PACE)?;
                    updates::start(app, program, updates::TIMING);
                }
                Ok(())
            })
            .on_navigation(move |webview, url| navigation(webview, url, &for_navigation))
            .on_page_load(move |webview, payload| {
                if on_main(webview.label()) && payload.event() == PageLoadEvent::Finished {
                    log::info!("{}", loaded_line(payload.url()));
                    #[cfg(target_os = "macos")]
                    mac_page_loaded(webview);
                    #[cfg(target_os = "windows")]
                    for script in [background::updated_script(webview.app_handle()), updates::page_loaded_script(webview.app_handle())].into_iter().flatten() {
                        let _ = webview.eval(script);
                    }
                    // The site's page has loaded and listens for a sign-in, so one kept while the start page waited
                    // for the site is handed to it now.
                    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows"))]
                    if for_load.on_site(payload.url()) {
                        hand_over_kept(webview, &for_load);
                    }
                    #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows")))]
                    let _ = &for_load;
                }
                #[cfg(target_os = "macos")]
                if on_main(webview.label()) && payload.event() == PageLoadEvent::Started {
                    menu::page_began(webview, &for_load, payload.url());
                }
                // The label a page's window.open reads to bring this window forward (`OPEN_BY_NAME_SCRIPT`).
                #[cfg(any(target_os = "macos", target_os = "windows"))]
                if is_opened(webview.label()) && payload.event() == PageLoadEvent::Finished {
                    let _ = webview.eval(opened_label_script(webview.label()));
                    #[cfg(target_os = "macos")]
                    find::page_loaded(webview);
                }
            })
            .on_event(move |app, event| run_event(app, event, &for_events))
            .build()
    }
}

fn on_main(label: &str) -> bool {
    label == MAIN
}

/// Whether `label` names a window a page of the site opened (`Site::opened_window`).
fn is_opened(label: &str) -> bool {
    label.starts_with(OPENED_PREFIX)
}

/// Whether `label` names a window onto the site: the main one or one its pages opened, which keep to the same link
/// rules.
fn on_site_window(label: &str) -> bool {
    on_main(label) || is_opened(label)
}

/// A page's request for a new window, from the main window or an opened one: a popup of the site's own origin opens a
/// window of the app's own on the Mac and Windows; a web page goes to the browser, and mail, phone and text links to
/// their apps; anything else does nothing.
fn new_window<R: Runtime>(app: &AppHandle<R>, site: &Site, url: Url, features: NewWindowFeatures) -> NewWindowResponse<R> {
    if opens_own_window(&url, &site.address, features.size().is_some()) {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        return match site.opened_window(app, &url, features) {
            Ok(window) => NewWindowResponse::Create { window },
            Err(error) => {
                log::warn!("could not open a window of the app's own for a popup of {}: {error}", loggable(&url));
                NewWindowResponse::Deny
            }
        };
    }
    match new_window_decision(&url) {
        Link::SendOut => send_out(app, &url, "a new window", why_out(site, &url)),
        Link::Keep | Link::Refuse => {
            log::info!("opened no new window for {}: only web, mail, phone and text links go out", loggable(&url))
        }
    }
    NewWindowResponse::Deny
}

/// The permission for `bring_forward`, which Tauri names from the command in build.rs.
const BRING_FORWARD_PERMISSION: &str = "app-kit-window:allow-bring-forward";
#[cfg(any(target_os = "macos", target_os = "windows"))]
/// Where an opened window's pages hold its label, which `OPEN_BY_NAME_SCRIPT` reads from the window window.open
/// returns.
const OPENED_LABEL_NAME: &str = "__APP_KIT_OPENED_WINDOW__";

/// Every page in a window onto the site, on the Mac and Windows: a window.open that returns one of the app's opened
/// windows, found again by its name, asks the app to bring it forward, since WebKit ignores a page's focus() in an app
/// and WebView2 does not say it honors it. The returned window is still on its last page as window.open returns, which
/// holds its label. Only a page's own window.open does this, so a popup that reloads or moves on by itself stays behind.
#[cfg(any(target_os = "macos", target_os = "windows"))]
const OPEN_BY_NAME_SCRIPT: &str = r#"(() => {
  const open = window.open;
  window.open = function (...args) {
    const opened = open.apply(this, args);
    let label;
    try {
      label = opened && opened.__APP_KIT_OPENED_WINDOW__;
    } catch (_) {}
    const internals = window.__TAURI_INTERNALS__;
    if (typeof label === 'string' && internals) internals.invoke('plugin:app-kit-window|bring_forward', { label }).catch(() => {});
    return opened;
  };
})();"#;

/// The script that puts an opened window's label on its page, for `OPEN_BY_NAME_SCRIPT` in its opener. It runs as each
/// page finishes loading, not as a startup script: on the Mac wry gives a window built on the opener's web view setup
/// the opener's startup scripts and never its own.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn opened_label_script(label: &str) -> String {
    format!("window.{OPENED_LABEL_NAME} = {};", serde_json::Value::from(label))
}

/// Brings an opened window forward when a page's window.open found it by its name (`OPEN_BY_NAME_SCRIPT`), and
/// nothing else: the label is any window's but only an opened one's is acted on.
#[cfg(any(target_os = "macos", target_os = "windows"))]
#[tauri::command]
fn bring_forward<R: Runtime>(app: AppHandle<R>, label: String) {
    let Some(window) = app.get_webview_window(&label).filter(|_| is_opened(&label)) else {
        return;
    };
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    log::info!("brought {label} forward for a window.open of its name");
}

/// Shows the window once the window-state plugin has put it back where it was. That plugin maximizes a window by a
/// block queued on the main dispatch queue, and a showing window zooms there with an animation; a hidden one zooms at
/// once, so the window is shown by a block queued after that one, already maximized. The window-state plugin's own
/// showing is left out (`StateFlags::all() - StateFlags::VISIBLE`), or it shows the window before it zooms.
///
/// Just before it shows, a window larger than the work area of its screen, or partly off it, is made to fit inside it,
/// never below the app's minimum size, whether its size is the one the app asked for or the one the window-state plugin
/// put back (fit.rs). A window that fits is shown where it is.
/// After a quiet restart, into an update installed by itself, the window is as the person left it. One that was closed
/// stays closed until the Dock, the app's link or its shortcut brings it forward (`show`), made to fit then. One that was
/// open behind a locked screen shows again without bringing the app forward or taking the keyboard: it goes under the
/// window in front, so nobody who unlocks the Mac finds it over what they left there. On Windows the window of an app that
/// works in the background stays closed too, and also when it starts as the person signs in (background.rs).
pub fn show_once_placed<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    {
        let after = window.app_handle().try_state::<MacWindow>().and_then(|state| state.after.clone()).unwrap_or_default();
        if after.quiet && !after.window_open {
            // It is made to fit when it first shows (`show`), since the screens can change until then.
            log::info!("the window stays closed, as it was when the update installed by itself; the Dock opens it");
            return;
        }
        let window = window.clone();
        dispatch2::DispatchQueue::main().exec_async(move || {
            fit::fit_to_screen(&window);
            if after.quiet {
                show_behind(&window);
            } else {
                let _ = window.show();
            }
        });
    }
    #[cfg(target_os = "windows")]
    {
        if background::stays_closed(window.app_handle()) {
            log::info!("the window stays closed, as the app started; the icon by the clock opens it");
            return;
        }
        fit::fit_to_screen(window);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window.show();
}

/// Shows the window without making it the one that takes the keyboard, as Tauri's own `show` does. On the main thread.
#[cfg(target_os = "macos")]
fn show_behind<R: Runtime>(window: &WebviewWindow<R>) {
    let Ok(pointer) = window.ns_window() else { return };
    // Tauri hands over the window's NSWindow, and this runs on the main thread, where AppKit is used.
    let ns_window: &objc2_app_kit::NSWindow = unsafe { &*pointer.cast() };
    ns_window.orderFront(None);
    log::info!("the window shows again where it was, without taking the keyboard, since it was open when the update installed by itself");
}

/// Brings the app and its window to the front, as a Dock click does: for an app's own shortcut or menu item. A window
/// kept closed through a quiet restart is made to fit its screen the first time, as `show_once_placed` makes it at any
/// other launch, since the person may have unplugged a larger one.
#[cfg(target_os = "macos")]
pub fn show<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.show();
    if app.try_state::<MacWindow>().is_some_and(|state| state.closing.lock().unwrap().brought_back()) {
        log::info!("the window was brought back before it was out of full screen, so it stays");
    }
    let Some(window) = app.get_webview_window(MAIN) else { return };
    let forward = |window: &WebviewWindow<R>| {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    };
    if app.try_state::<MacWindow>().is_some_and(|state| state.not_fitted.load(Ordering::SeqCst)) {
        // Set only once the fit is applied, so a second call before then, as from a link beside a Dock click, waits for it
        // too.
        let app = app.clone();
        fit::fit_then(&window, move |window| {
            app.state::<MacWindow>().not_fitted.store(false, Ordering::SeqCst);
            forward(window);
        });
    } else {
        forward(&window);
    }
}

/// The log plugin as every app on the kit sets it up: warnings from anything, and every decision of the app's own
/// crate (`app_crate`, as its Cargo.toml names it with dashes as underscores) and of this plugin, written to
/// ~/Library/Logs/<identifier>/ on the Mac and %LOCALAPPDATA%\<identifier>\logs\ on Windows, one file of up to a
/// megabyte, as well as to the app's output, which on Android is its log (`adb logcat`).
pub fn log_to_file<R: Runtime>(app_crate: &'static str) -> TauriPlugin<R> {
    tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Warn)
        .level_for(app_crate, log::LevelFilter::Info)
        .level_for(env!("CARGO_CRATE_NAME"), log::LevelFilter::Info)
        .max_file_size(1_000_000)
        .build()
}

/// View's Actual Size (⌘0), Zoom In (⌘=) and Zoom Out (⌘-), for the app's View menu. The plugin carries them out.
#[cfg(target_os = "macos")]
pub fn zoom_items<R: Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<[MenuItem<R>; 3]> {
    Ok([
        MenuItemBuilder::with_id(mac::ACTUAL_SIZE, "Actual Size").accelerator("CmdOrCtrl+0").build(manager)?,
        MenuItemBuilder::with_id(mac::ZOOM_IN, "Zoom In").accelerator("CmdOrCtrl+=").build(manager)?,
        MenuItemBuilder::with_id(mac::ZOOM_OUT, "Zoom Out").accelerator("CmdOrCtrl+-").build(manager)?,
    ])
}

/// History's Back (⌘[) and Forward (⌘]), for an app that builds its own menu bar instead of `AppMenu`, which puts them
/// in a History menu between View and Window, where Safari and Chrome keep them. The plugin carries them out: the
/// window's page goes back or forward a page, as the browser's buttons do.
#[cfg(target_os = "macos")]
pub fn history_items<R: Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<[MenuItem<R>; 2]> {
    Ok([
        MenuItemBuilder::with_id(menu::BACK_ITEM, menu::Way::Back.title()).accelerator(format!("CmdOrCtrl+{}", menu::Way::Back.key())).build(manager)?,
        MenuItemBuilder::with_id(menu::FORWARD_ITEM, menu::Way::Forward.title()).accelerator(format!("CmdOrCtrl+{}", menu::Way::Forward.key())).build(manager)?,
    ])
}

/// Edit's Find… (⌘F), Find Next (⌘G) and Find Previous (⇧⌘G), for an app that builds its own menu bar instead of
/// `AppMenu`, which puts them in a Find submenu of Edit, as Safari and TextEdit have them. The plugin carries them out:
/// a find bar at the top right of the window in front finds words on the page with WebKit's own find, every match marked and
/// counted (find.rs).
#[cfg(target_os = "macos")]
pub fn find_items<R: Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<[MenuItem<R>; 3]> {
    let [next, previous] = find_step_items(manager)?;
    Ok([MenuItemBuilder::with_id(find::FIND_ITEM, "Find…").accelerator("CmdOrCtrl+F").build(manager)?, next, previous])
}

/// Find Next (⌘G) and Find Previous (⇧⌘G), which step through the find bar's matches in either Find menu.
#[cfg(target_os = "macos")]
pub(crate) fn find_step_items<R: Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<[MenuItem<R>; 2]> {
    Ok([
        MenuItemBuilder::with_id(find::FIND_NEXT_ITEM, "Find Next").accelerator("CmdOrCtrl+G").build(manager)?,
        MenuItemBuilder::with_id(find::FIND_PREVIOUS_ITEM, "Find Previous").accelerator("Shift+CmdOrCtrl+G").build(manager)?,
    ])
}

/// The identifiers of the find bar's views, by which a test of an app reads the bar.
#[cfg(target_os = "macos")]
pub use find::{FIND_BAR, FIND_COUNT, FIND_DONE, FIND_FIELD, FIND_STEPS};

/// The line the window logs each time its page finishes loading, the start page and the site alike, with the page's
/// scheme and host and never its path or fragment, which can hold a sign-in ticket. A check of an installed app reads
/// it to know the window reached the site.
fn loaded_line(url: &Url) -> String {
    format!("the window finished loading {}", loggable(url))
}

/// Hands `url` to the default browser, or to the app for a mail, phone or text link.
///
/// On Android the navigation that asks arrives on the app's main thread, and the opener's Kotlin half runs there too,
/// with its Rust half waiting for the answer: called in place it waits on itself, and Android calls the app not
/// responding after five seconds. So there it is handed over from a thread of its own.
#[cfg(target_os = "android")]
fn send_out<R: Runtime>(app: &AppHandle<R>, url: &Url, what: &'static str, why: &'static str) {
    let (app, url) = (app.clone(), url.clone());
    std::thread::spawn(move || open_outside(&app, &url, what, why));
}

#[cfg(not(target_os = "android"))]
fn send_out<R: Runtime>(app: &AppHandle<R>, url: &Url, what: &'static str, why: &'static str) {
    open_outside(app, url, what, why);
}

/// Why a link or a new window goes out of the window, for the log.
const NOT_THE_SITE: &str = "since it is not the site; a frame from another site lands here too, and Site::keep_in_window keeps it";

/// Why a page's request for a new window goes out: the site's own address goes out only as desktop sign-in's page, or
/// as what a browser opens as a tab, or on a phone, which opens no second window.
fn why_out(site: &Site, url: &Url) -> &'static str {
    if url.origin() != site.address.origin() {
        NOT_THE_SITE
    } else if url.path() == sign_in::SIGN_IN_PATH {
        "since desktop sign-in's page always opens in the browser"
    } else if cfg!(any(target_os = "macos", target_os = "windows")) {
        "since the site opens a window of the app's own only for a popup with a size, and a browser opens this as a tab"
    } else {
        "since the app opens no second window on a phone"
    }
}

/// The decision is logged before the browser is asked, since asking can wait on the browser starting, and the app can
/// be stopped before it answers.
fn open_outside<R: Runtime>(app: &AppHandle<R>, url: &Url, what: &str, why: &str) {
    log::info!("sending {what} for {} out of the window, {why}", loggable(url));
    if let Some(instead) = app.try_state::<SendOutInstead>() {
        (instead.0)(url);
        return;
    }
    // The opener's error can quote the whole address, so it is not logged.
    if app.opener().open_url(url.as_str(), None::<&str>).is_err() {
        log::warn!("could not send {what} for {} out of the window", loggable(url));
    }
}

fn navigation<R: Runtime>(webview: &Webview<R>, url: &Url, site: &Site) -> bool {
    #[cfg(target_os = "macos")]
    if webview.label() == settings::SETTINGS_WINDOW {
        return settings_navigation(webview.app_handle(), url);
    }
    if !on_site_window(webview.label()) {
        return true;
    }
    #[cfg(target_os = "macos")]
    if mac::is_restart_link(url, site.scheme.as_deref()) {
        restart(webview.app_handle());
        return false;
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    if updates::is_update_link(url, site.scheme.as_deref()) {
        updates::install_update(webview.app_handle().clone());
        return false;
    }
    match link_decision(url, &site.address, &site.kept) {
        Link::Keep => true,
        Link::SendOut => {
            send_out(webview.app_handle(), url, "a link", NOT_THE_SITE);
            false
        }
        Link::Refuse => {
            log::info!("did nothing with a link to {}: only web, mail, phone and text links go out", loggable(url));
            false
        }
    }
}

/// The Settings window stays on its bundled page, since its grant is for that page alone: a web, mail, phone or text
/// link goes out as from the main window, and anything else does nothing.
#[cfg(target_os = "macos")]
fn settings_navigation<R: Runtime>(app: &AppHandle<R>, url: &Url) -> bool {
    if links::bundled(url) {
        return true;
    }
    match new_window_decision(url) {
        Link::SendOut => send_out(app, url, "a link from Settings", NOT_THE_SITE),
        Link::Keep | Link::Refuse => log::info!("Settings stays on its page: did nothing with a link to {}", loggable(url)),
    }
    false
}

/// The plugin's event handler. Tauri calls it, as it calls `navigation` and the page-load hook, while it holds its lock
/// on the plugins, which building a window or webview, registering a plugin or running a plugin's command takes again:
/// none of those is done here, only sent to the event loop to run after (`settings::open_after_event`), or the app
/// freezes for good. Exit and restart are sent there by Tauri itself. menu.rs's tests choose each item through it.
fn run_event<R: Runtime>(app: &AppHandle<R>, event: &RunEvent, site: &Site) {
    match event {
        #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
        RunEvent::Opened { urls } => opened(app, site, urls),
        // Tauri sends this once the app has launched, when it would have come forward, and its setup has run.
        #[cfg(target_os = "macos")]
        RunEvent::Ready => quiet_start::started(),
        #[cfg(target_os = "windows")]
        RunEvent::Ready => {
            background::ready(app);
            windows::launched_with_link(app, site);
        }
        // Each time the window comes forward it asks the releases for a newer version, at most once an hour.
        #[cfg(target_os = "windows")]
        RunEvent::WindowEvent { label, event: tauri::WindowEvent::Focused(true), .. } if on_main(label) => updates::came_forward(app),
        // Closing the main window hides it in an app that works in the background. Otherwise it quits the app on Windows, so the windows its pages opened close with it, or the app
        // would run on with no window that desktop sign-in or the open link can reach.
        #[cfg(target_os = "windows")]
        RunEvent::WindowEvent { label, event: tauri::WindowEvent::CloseRequested { api, .. }, .. } if on_main(label) => {
            if background::hide_instead(app) {
                api.prevent_close();
            } else {
                windows::close_opened(app);
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::WindowEvent { label, event, .. } if on_main(label) => mac_window_event(app, event),
        #[cfg(target_os = "macos")]
        RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } if is_opened(label) => find::window_closed(label),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        #[cfg(target_os = "macos")]
        RunEvent::Exit => {
            if let Some(state) = app.try_state::<MacWindow>() {
                relaunch::exited(app, state.launched.path.as_deref(), &state.opener);
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::MenuEvent(event) => {
            change_zoom(app, event.id().as_ref());
            if let Some(ask) = find::Ask::of(event.id().as_ref()) {
                find::chosen(app, ask);
            }
            menu::menu_event(app, event.id().as_ref(), site);
            updates::menu_event(app, event.id().as_ref());
        }
        _ => {}
    }
}

/// The host of the app's own link that brings its window to the front and does nothing else, `<scheme>://open`, which
/// any web page can open (names.ts: OPEN_HOST, openAppLink).
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows", test))]
const OPEN_HOST: &str = "open";

/// Whether `url` is the app's own `<scheme>://open`, with no path after the host: the scheme answers only the paths it
/// handles. A query or fragment is ignored and never read, so the link carries nothing in.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows", test))]
fn is_open_link(url: &Url, scheme: &str) -> bool {
    url.scheme() == scheme && url.host_str() == Some(OPEN_HOST) && matches!(url.path(), "" | "/")
}

/// Brings the window to the front for the app's own `<scheme>://open`, as a Dock click does: shown again if it was
/// closed, unminimized and focused. On the iPhone and Android the system has already brought the app forward by opening
/// the link, and on Windows the single-instance plugin has brought the running window forward, so this only logs there.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows", test))]
fn bring_forward_for_link<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if app.get_webview_window(MAIN).is_some() {
        log::info!("brought the window forward for a link to {}", loggable(url));
    } else {
        log::info!("a link to {} came before the window was made; it opens as at launch", loggable(url));
    }
    #[cfg(target_os = "macos")]
    show(app);
    #[cfg(target_os = "windows")]
    windows::bring_forward(app);
}

/// Takes the app's own links among `urls`, from the Mac's, the iPhone's or Android's open event or the link Windows
/// hands a second copy of the app: desktop sign-in's, and `<scheme>://open`, which brings the window forward.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows", test))]
fn opened<R: Runtime>(app: &AppHandle<R>, site: &Site, urls: &[Url]) {
    let Some(scheme) = site.scheme.as_deref() else { return };
    for url in urls.iter().filter(|url| url.scheme() == scheme) {
        if is_open_link(url, scheme) {
            bring_forward_for_link(app, url);
            continue;
        }
        match sign_in::sign_in_link(url, scheme) {
            Some(sign_in) => hand_over(app, site, sign_in),
            None => log::info!("ignored a link to {}: neither the app's open link nor a sign-in with a ticket and nonce it could take", loggable(url)),
        }
    }
}

/// What the window does in place of the default browser, for a test (`Site::send_out_instead`).
struct SendOutInstead(fn(&Url));

/// A sign-in that came back from the browser before the site's page loaded, kept until it has. Android often ends an
/// app that sits behind the browser, so the link can be what starts it again, before the window or the site is up.
#[derive(Default)]
struct KeptSignIn(std::sync::Mutex<Option<sign_in::SignIn>>);

/// Moves a sign-in from the browser's link into the page. The page on the site takes it where it is; with no window
/// yet, or a window still on the start page, as at launch, it is kept until the site's page has loaded
/// (`hand_over_kept`). Loading the site from here instead raced the start page: on Android the start page, still
/// loading, went on to the site after it and loaded it again without the sign-in. The ticket itself is never logged.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows", test))]
fn hand_over<R: Runtime>(app: &AppHandle<R>, site: &Site, sign_in: sign_in::SignIn) {
    let keep = |sign_in| {
        if let Some(kept) = app.try_state::<KeptSignIn>() {
            *kept.0.lock().unwrap() = Some(sign_in);
        }
    };
    let Some(window) = app.get_webview_window(MAIN) else {
        log::info!("a sign-in came back from the browser before the window was made, keeping it for the site's page");
        keep(sign_in);
        return;
    };
    if window.url().is_ok_and(|url| site.on_site(&url)) {
        log::info!("a sign-in came back from the browser, handing it to the page");
        let _ = window.eval(sign_in::sign_in_script(&site.address, &sign_in));
    } else {
        log::info!("a sign-in came back from the browser before the site loaded, keeping it for the site's page");
        keep(sign_in);
    }
    #[cfg(target_os = "macos")]
    show(app);
    #[cfg(target_os = "windows")]
    windows::bring_forward(app);
}

/// Hands the site's page, as it finishes loading, the sign-in that came back before the window was made or before the
/// site's page loaded. It reads the page's address from the load, never from the window: on Android this runs on the
/// main thread, where asking the window for its address waits on that same thread.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android", target_os = "windows"))]
fn hand_over_kept<R: Runtime>(webview: &Webview<R>, site: &Site) {
    let Some(sign_in) = webview.app_handle().try_state::<KeptSignIn>().and_then(|kept| kept.0.lock().unwrap().take()) else { return };
    log::info!("the site's page has loaded, handing it the sign-in that came back before it did");
    let _ = webview.eval(sign_in::sign_in_script(&site.address, &sign_in));
    #[cfg(target_os = "macos")]
    show(webview.app_handle());
    #[cfg(target_os = "windows")]
    windows::bring_forward(webview.app_handle());
}

/// The program the app was launched from, as the window read it at launch.
#[cfg(target_os = "macos")]
fn launched_program<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    app.try_state::<MacWindow>()?.launched.path.clone()
}

/// What the Mac window keeps: the program it was launched from, the opener its restart uses, the restart it was
/// started by if any, whether the window has yet to show and be made to fit after a quiet one, what the page was last
/// told about full screen, whether it was closed there, and the zoom, read from its file the first time it is needed.
#[cfg(target_os = "macos")]
struct MacWindow {
    launched: mac::Launched,
    opener: std::path::PathBuf,
    after: Option<launch::Relaunch>,
    /// The site's own address.
    address: Url,
    not_fitted: AtomicBool,
    full_screen_told: Mutex<Option<bool>>,
    closing: Mutex<full_screen::Closing>,
    zoom: Mutex<Option<f64>>,
}

#[cfg(target_os = "macos")]
fn zoom_folder<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok()
}

#[cfg(target_os = "macos")]
impl MacWindow {
    fn zoom<R: Runtime>(&self, app: &AppHandle<R>) -> f64 {
        *self.zoom.lock().unwrap().get_or_insert_with(|| zoom_folder(app).map_or(1.0, |folder| mac::saved_zoom(&folder)))
    }
}

#[cfg(target_os = "macos")]
fn mac_window_event<R: Runtime>(app: &AppHandle<R>, event: &tauri::WindowEvent) {
    use tauri::WindowEvent;
    match event {
        // Closing hides, as a Mac app with one window does, and the page keeps running. Quit ends the app. In full screen
        // it leaves that first (full_screen.rs).
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let Some(window) = app.get_webview_window(MAIN) else { return };
            let full_screen = window.is_fullscreen().unwrap_or(false);
            let close = app.state::<MacWindow>().closing.lock().unwrap().close(full_screen);
            match close {
                full_screen::Close::Hide => {
                    let _ = window.hide();
                    log::info!("the window was closed, so it is hidden and the app runs on; Quit ends it");
                }
                full_screen::Close::Leave => {
                    let _ = window.set_fullscreen(false);
                    log::info!("the window was closed in full screen, so it leaves full screen first and is hidden once it is out");
                }
                full_screen::Close::Wait => {}
            }
        }
        WindowEvent::Focused(true) => window_came_forward(app),
        // Going into or out of full screen ends with a resize, by which the window knows which it is in.
        WindowEvent::Resized(_) => tell_full_screen(app, false),
        _ => {}
    }
}

/// Each time the window comes forward it asks the releases for a newer version, and looks whether a newer build has
/// been installed, and if so tells the page, which offers Restart. Public, hidden, for tests/updates_by_itself.rs: its
/// process never activates, so macOS never tells its window it came forward.
#[cfg(target_os = "macos")]
#[doc(hidden)]
pub fn window_came_forward<R: Runtime>(app: &AppHandle<R>) {
    updates::came_forward(app);
    let state = app.state::<MacWindow>();
    if state.launched.newer_build_installed() {
        log::info!("a newer build is installed than the one running, telling the page");
        if let Some(window) = app.get_webview_window(MAIN) {
            let _ = window.eval(mac::newer_build_script());
        }
    }
}

/// Tells the page whether the window is in full screen, when that differs from what it was last told, or always when
/// a page has just loaded, since a new page knows nothing.
#[cfg(target_os = "macos")]
fn tell_full_screen<R: Runtime>(app: &AppHandle<R>, page_loaded: bool) {
    let Some(window) = app.get_webview_window(MAIN) else { return };
    let full_screen = window.is_fullscreen().unwrap_or(false);
    let state = app.state::<MacWindow>();
    let mut told = state.full_screen_told.lock().unwrap();
    if page_loaded || *told != Some(full_screen) {
        *told = Some(full_screen);
        let _ = window.eval(mac::full_screen_script(full_screen));
    }
}

/// A page that has just loaded, as after Reload or a sign-in, is told again what an earlier one was: full screen, a
/// newer build, where an update stands, and the zoom, set again whatever WebKit did with it.
#[cfg(target_os = "macos")]
fn mac_page_loaded<R: Runtime>(webview: &Webview<R>) {
    let app = webview.app_handle();
    let state = app.state::<MacWindow>();
    tell_full_screen(app, true);
    if state.launched.newer_build_installed() {
        let _ = webview.eval(mac::newer_build_script());
    }
    if let Some(version) = updated_to(app) {
        let _ = webview.eval(updates::updated_script(&version));
    }
    if let Some(script) = updates::page_loaded_script(app) {
        let _ = webview.eval(script);
    }
    let _ = webview.set_zoom(state.zoom(app));
    find::page_loaded(webview);
}

/// A restart from the version running now, `quiet` or in front, with what the new copy needs to put the window back:
/// whether it is open, for a quiet one, and the page it is on, when that is a page of the site's other than its first.
#[cfg(target_os = "macos")]
fn relaunch_from_here<R: Runtime>(app: &AppHandle<R>, quiet: bool) -> launch::Relaunch {
    let site = app.state::<MacWindow>().address.clone();
    let window = app.get_webview_window(MAIN);
    launch::Relaunch {
        quiet,
        window_open: quiet && window.as_ref().is_some_and(updates::shows),
        from: app.package_info().version.to_string(),
        address: window.and_then(|window| window.url().ok()).and_then(|url| address_to_keep(&site, &url)),
    }
}

/// The address a restart carries for a window on `url`: none off the site, as on the start page, nor on the site's own
/// address, where the window opens anyway.
#[cfg(target_os = "macos")]
fn address_to_keep(site: &Url, url: &Url) -> Option<String> {
    (url.origin() == site.origin() && url != site).then(|| url.to_string())
}

/// The version this copy updated to, when a restart brought it from another one: the page says so in the update line.
#[cfg(target_os = "macos")]
fn updated_to<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.try_state::<MacWindow>()?.after.as_ref()?.updated_to(app.package_info().version.to_string())
}

/// Logs the restart this copy was started by, if any.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn log_launched_after<R: Runtime>(app: &AppHandle<R>, after: Option<&launch::Relaunch>) {
    let Some(after) = after else { return };
    let running = app.package_info().version.to_string();
    let how = match (after.quiet, after.window_open) {
        (true, true) => ", by itself while the screen was locked, so the window shows again where it was",
        (true, false) => ", by itself while the window was closed, so the window stays closed",
        _ => "",
    };
    if after.from == running {
        log::info!("restarted into a newer build of version {running}{how}");
    } else {
        log::info!("updated from version {} to {running}{how}; the update line says so", after.from);
    }
}

/// Restarts the app into the newer build installed, opening it again through macOS once this copy has quit, so it comes
/// back in front as itself and in the Dock icon the person pinned (relaunch.rs). With no newer build installed it does
/// nothing, so no page or frame can restart the app at will.
#[cfg(target_os = "macos")]
fn restart<R: Runtime>(app: &AppHandle<R>) {
    if app.state::<MacWindow>().launched.newer_build_installed() {
        log::info!("Restart asked for with a newer build installed, restarting into it");
        relaunch::request(app, launched_program(app).as_deref(), relaunch_from_here(app, false));
    } else {
        log::info!("Restart asked for with no newer build installed, so there is nothing to restart into; ignored");
    }
}

#[cfg(target_os = "macos")]
fn change_zoom<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let state = app.state::<MacWindow>();
    let Some(next) = mac::zoomed(id, state.zoom(app)) else { return };
    *state.zoom.lock().unwrap() = Some(next);
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.set_zoom(next);
    }
    match zoom_folder(app).map(|folder| mac::save_zoom(&folder, next)) {
        Some(Ok(())) => log::info!("zoomed to {next}, saved for the next launch"),
        Some(Err(error)) => log::warn!("zoomed to {next}, but could not save it for the next launch: {error}"),
        None => log::warn!("zoomed to {next}, but the app has no data folder to save it in"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::utils::acl::capability::CapabilityFile;

    fn site() -> Site {
        Site::new("https://app.example.com".parse().unwrap()).scheme("com.example.app")
    }

    // The built app's page is the site, which Tauri counts as local when it is frontendDist; a grant for remote pages
    // alone left an installed app's page with no permissions at all.
    #[test]
    fn the_page_is_granted_whether_tauri_counts_it_local_or_remote_and_may_send_links_out() {
        use tauri::ipc::RuntimeCapability;
        let site = Site::new("http://localhost:5058/start".parse().unwrap());
        let CapabilityFile::Capability(capability) = site.capability().build() else { panic!("one capability") };
        assert!(capability.local);
        assert_eq!(capability.remote.unwrap().urls, vec!["http://localhost:5058/*".to_string()]);
        assert_eq!(capability.windows, vec![MAIN.to_string(), "opened-*".to_string()]);
        let permissions: Vec<&str> = capability.permissions.iter().map(|entry| entry.identifier().get()).collect();
        assert_eq!(permissions, ["opener:allow-open-url", "opener:allow-default-urls", BRING_FORWARD_PERMISSION]);
    }

    fn start_page() -> StartPage {
        StartPage::new(Color(10, 14, 31, 255), Color(224, 226, 235, 255))
    }

    // The start page reads its settings off the window before its own script runs, and the hosted site never sees them.
    #[test]
    fn the_start_page_is_handed_the_site_the_name_and_the_colors_off_the_site_only() {
        let site = Site::new("https://app.example.com/start".parse().unwrap());
        assert_eq!(
            site.start_page_script("Example", &start_page(), None),
            r##"if (location.origin !== "https://app.example.com") window.__APP_KIT_START_PAGE__ = {"address":"https://app.example.com/start","background":"#0a0e1f","health":"/api/health","name":"Example","text":"#e0e2eb"};"##
        );
        let script = site.start_page_script("Example \"App\"\n", &start_page().health("/health"), None);
        assert!(script.contains(r#""name":"Example \"App\"\n""#), "{script}");
        assert!(script.contains(r#""health":"/health""#), "{script}");
    }

    // After a restart into an update the start page goes on to the page the window was on, and only to one of the site's.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_window_opens_on_the_page_a_restart_kept_only_when_it_is_the_sites() {
        let site = site();
        let after = |address: &str| site.page_of_the_site(address);
        let on = |path: &str| site.address.join(path).unwrap();
        let kept = after(on("/reports/7?sort=new#notes").as_str()).expect("a page of the site's is kept");
        assert_eq!(kept, on("/reports/7?sort=new#notes"));
        for elsewhere in ["https://elsewhere.example.com/reports/7", "file:///etc/hosts", "javascript:alert(1)", "reports/7", ""] {
            assert_eq!(after(elsewhere), None, "{elsewhere}");
        }
        assert!(site.start_page_script("Example", &start_page(), Some(&kept)).contains(&format!(r#""opensOn":"{kept}""#)));
        assert!(!site.start_page_script("Example", &start_page(), None).contains("opensOn"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_restart_carries_the_page_the_window_is_on_but_not_the_sites_own_address_or_a_page_elsewhere() {
        let site: Url = "https://app.example.com".parse().unwrap();
        let kept = |url: &str| address_to_keep(&site, &url.parse().unwrap());
        assert_eq!(kept("https://app.example.com/reports/7?sort=new#notes").as_deref(), Some("https://app.example.com/reports/7?sort=new#notes"));
        assert_eq!(kept("https://app.example.com/"), None);
        assert_eq!(kept("tauri://localhost/index.html"), None);
        assert_eq!(kept("https://elsewhere.example.com/reports/7"), None);
    }

    #[test]
    fn the_start_page_reads_its_settings_where_the_window_puts_them() {
        let page = include_str!("../../start/index.html");
        assert!(page.contains(&format!("window.{START_PAGE_SETTINGS};")), "the page reads window.{START_PAGE_SETTINGS}");
    }

    // A check of an installed app reads this line to know the window reached the site; a sign-in ticket in the
    // address's fragment never reaches the log.
    #[test]
    fn a_finished_page_logs_its_scheme_and_host_alone() {
        let site = "https://app.example.com/#desktop_sign_in_ticket=abc.def_1&desktop_sign_in_nonce=0f1e".parse().unwrap();
        assert_eq!(loaded_line(&site), "the window finished loading https://app.example.com");
        assert_eq!(loaded_line(&"http://tauri.localhost/index.html".parse().unwrap()), "the window finished loading http://tauri.localhost");
    }

    #[test]
    fn a_start_page_window_opens_on_a_bundled_page_not_the_site() {
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_opener::init())
            .plugin(site().plugin())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = site().start_page_window(&app, start_page()).build().unwrap();
        // Tauri's test runtime reports a bundled page by the app's own origin alone, never its path: the window is on
        // the bundled page, not the site.
        assert_eq!(window.url().unwrap().as_str(), "tauri://localhost");
    }

    // Any page or app can open the app's scheme, so the open link is taken only as the app's own scheme and host with
    // no path, and nothing after it is read; a sign-in link is still a sign-in.
    #[test]
    fn only_the_apps_own_open_link_brings_the_window_forward() {
        let url = |s: &str| -> Url { s.parse().unwrap() };
        for taken in ["com.example.app://open", "com.example.app://open/", "com.example.app://open?from=x#y"] {
            assert!(is_open_link(&url(taken), "com.example.app"), "{taken}");
        }
        for other in [
            "com.example.app://open/elsewhere",
            "com.example.app://opened",
            "com.example.app://restart",
            "com.example.app://sign-in?ticket=abc&nonce=0b6e2f5c-8d1a-4c3e-9f70-2a4b6c8d0e1f",
            "other.app://open",
            "https://open/",
        ] {
            assert!(!is_open_link(&url(other), "com.example.app"), "{other}");
        }
        let sign_in = url("com.example.app://sign-in?ticket=abc&nonce=0b6e2f5c-8d1a-4c3e-9f70-2a4b6c8d0e1f");
        assert!(sign_in::sign_in_link(&sign_in, "com.example.app").is_some());
    }

    // A link's scheme always arrives in lower case, however the app wrote its own in its shell.
    #[cfg(target_os = "macos")]
    #[test]
    fn capitals_in_the_apps_scheme_make_no_difference_to_any_of_its_links() {
        let site = Site::new("https://app.example.com".parse().unwrap()).scheme("Com.Example.App");
        let scheme = site.scheme.as_deref().unwrap();
        for written in ["com.example.app", "Com.Example.App"] {
            let url = |rest: &str| -> Url { format!("{written}://{rest}").parse().unwrap() };
            assert!(is_open_link(&url("open"), scheme), "{written}");
            assert!(sign_in::sign_in_link(&url("sign-in?ticket=abc&nonce=0b6e2f5c-8d1a-4c3e-9f70-2a4b6c8d0e1f"), scheme).is_some(), "{written}");
            assert!(updates::is_update_link(&url("update"), Some(scheme)), "{written}");
            assert!(mac::is_restart_link(&url("restart"), Some(scheme)), "{written}");
        }
    }

    #[test]
    fn only_the_main_window_is_the_sites() {
        assert!(on_main("main"));
        assert!(!on_main("settings"));
        assert!(!on_main("opened-1"));
    }

    // The windows a page opens keep to the main window's link rules and its grant; the Settings window does neither.
    #[test]
    fn the_main_window_and_the_windows_its_pages_open_are_onto_the_site() {
        for label in ["main", "opened-1", "opened-12"] {
            assert!(on_site_window(label), "{label}");
        }
        for label in ["settings", "opened", "main-2"] {
            assert!(!on_site_window(label), "{label}");
        }
        assert!(format!("{OPENED_PREFIX}1").starts_with(OPENED_WINDOWS.trim_end_matches('*')));
    }

    // On Windows window-state restoring a size it saved for a popup's window freezes the app as the window opens.
    #[test]
    fn window_state_keeps_every_window_but_those_a_popup_opened() {
        assert!(keeps_window_state(MAIN));
        assert!(keeps_window_state("settings"));
        assert!(!keeps_window_state(&format!("{OPENED_PREFIX}1")));
        assert!(!keeps_window_state(&format!("{OPENED_PREFIX}12")));
    }

    // A page's window.open finds an opened window's label on its page, and the site's grant lets it ask for that window
    // to come forward from the main window and an opened one, and from nowhere else.
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn a_page_may_bring_the_window_its_window_open_found_forward() {
        use tauri::ipc::{Origin, RuntimeCapability};
        assert!(OPEN_BY_NAME_SCRIPT.contains(&format!("opened.{OPENED_LABEL_NAME}")));
        assert!(OPEN_BY_NAME_SCRIPT.contains("'plugin:app-kit-window|bring_forward', { label }"));
        assert_eq!(opened_label_script("opened-3"), format!("window.{OPENED_LABEL_NAME} = \"opened-3\";"));
        // The site's grant names it (its whole list is held above); the check here has the plugin's permissions alone,
        // so it takes the grant's pages and windows with that one permission.
        let CapabilityFile::Capability(granted) = site().capability().build() else { panic!("one capability") };
        assert!(granted.permissions.iter().any(|entry| entry.identifier().get() == BRING_FORWARD_PERMISSION));
        let mut grant = CapabilityBuilder::new("bring-forward").remote("https://app.example.com/*".into()).local(true).permission(BRING_FORWARD_PERMISSION);
        for window in &granted.windows {
            grant = grant.window(window.clone());
        }
        let mut authority = crate::test_support::plugin_authority();
        authority.add_capability(grant).unwrap();
        let command = "plugin:app-kit-window|bring_forward";
        let page = Origin::Remote { url: "https://app.example.com/films".parse().unwrap() };
        for label in [MAIN, "opened-1"] {
            assert!(authority.resolve_access(command, label, label, &page).is_some(), "{label}");
        }
        assert!(authority.resolve_access(command, "other", "other", &page).is_none());
        let elsewhere = Origin::Remote { url: "https://elsewhere.example.com/".parse().unwrap() };
        assert!(authority.resolve_access(command, MAIN, MAIN, &elsewhere).is_none());
    }

    #[test]
    fn a_page_on_the_sites_origin_is_on_the_site_and_a_start_page_or_subdomain_is_not() {
        let site = site();
        assert!(site.on_site(&"https://app.example.com/settings?x=1".parse().unwrap()));
        assert!(!site.on_site(&"tauri://localhost/index.html".parse().unwrap()));
        assert!(!site.on_site(&"https://clerk.app.example.com/".parse().unwrap()));
        assert!(!site.on_site(&"http://app.example.com/".parse().unwrap()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_page_at_another_address_is_elsewhere_and_the_site_and_the_start_page_are_not() {
        let dev: Url = "http://127.0.0.1:1430/".parse().unwrap();
        let elsewhere = |url: &str| site().elsewhere(&url.parse().unwrap(), Some(&dev));
        assert!(elsewhere("https://admin.app.example.com/settings"));
        assert!(elsewhere("https://app.example.com:8443/settings"));
        assert!(!elsewhere("https://app.example.com/settings"));
        assert!(!elsewhere("tauri://localhost/index.html"));
        assert!(!elsewhere("http://127.0.0.1:1430/index.html"));
        assert!(site().elsewhere(&dev, None));
    }

    #[test]
    fn an_app_that_never_registered_the_opener_is_told_so_at_launch() {
        let Err(error) = tauri::test::mock_builder()
            .plugin(site().plugin())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
        else {
            panic!("the app started with no opener plugin");
        };
        assert!(error.to_string().contains("register tauri_plugin_opener::init() before tauri_plugin_app_kit_window"), "{error}");
        assert!(tauri::test::mock_builder()
            .plugin(tauri_plugin_opener::init())
            .plugin(site().plugin())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .is_ok());
    }
}
