//! Find in page on the Mac: Edit > Find > Find… (⌘F), Find Next (⌘G) and Find Previous (⇧⌘G), and the find bar they
//! open at the top right of the window, over the page: the words, "3 of 12", back and next, and Done. For an app whose
//! page has its own search, Find… goes to the page and the bar opens on Find in Page… (⇧⌘F) instead (menu.rs).
//!
//! The window is the one in front, the main one or one its page opened (front.rs). There is one bar: opened in another
//! window it leaves the one it was in, whose search ends there, and it goes with a popup's window that closes.
//!
//! The search is WebKit's own, the one Safari uses, through the calls WebKit's own test browser (MiniBrowser) makes:
//! `_findString:options:maxCount:` marks every match and scrolls to the current one, and the find delegate it answers
//! gives the count. The public `findString:withConfiguration:` gives neither a count nor every match marked, so it is
//! not used. The bar is a native view laid over the web view, never part of the page: the site is granted nothing,
//! runs no script of the kit's, and never hears a key typed into the bar, so its own shortcuts ("/", ⌘K) cannot fire
//! there. WebKit's calls are private, so each is asked for before it is made: on a macOS whose WebKit lacks them the
//! bar says Find is not available and the log says why, and nothing is called that could end the app.
//!
//! Everything here runs on the main thread: the menu's choice reaches the web view through Tauri's `with_webview`, and
//! the bar, the field and WebKit call back on it. The bar lives in a thread local, since AppKit's views may not leave
//! the main thread.

use std::cell::RefCell;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObject, Sel};
use objc2::{define_class, msg_send, sel, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSAutoresizingMaskOptions, NSBox, NSBoxType, NSButton, NSColor, NSControl, NSEventModifierFlags, NSEventType, NSFont,
    NSImage, NSSearchField, NSSegmentSwitchTracking, NSSegmentedControl, NSShadow, NSTextAlignment, NSTextField, NSTitlePosition,
    NSView,
};
use objc2_foundation::{NSArray, NSNotification, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString};
use tauri::{AppHandle, Manager, Runtime};

/// The menu items' ids, which the plugin carries out.
pub(crate) const FIND_ITEM: &str = "app-kit-find";
pub(crate) const FIND_NEXT_ITEM: &str = "app-kit-find-next";
pub(crate) const FIND_PREVIOUS_ITEM: &str = "app-kit-find-previous";
/// The Find submenu of Edit, as Safari and TextEdit have it.
pub(crate) const FIND_MENU: &str = "app-kit-find-menu";

/// The views' identifiers, which a test reads the bar by.
pub const FIND_BAR: &str = "app-kit-find-bar";
pub const FIND_FIELD: &str = "app-kit-find-field";
pub const FIND_COUNT: &str = "app-kit-find-count";
pub const FIND_STEPS: &str = "app-kit-find-steps";
pub const FIND_DONE: &str = "app-kit-find-done";

/// The most matches WebKit counts and marks, as in MiniBrowser; past it the bar says "More than 1000".
const MAX_MATCHES: usize = 1000;

/// WebKit's `_WKFindOptions` (Source/WebKit/UIProcess/API/Cocoa/_WKFindOptions.h), unchanged since macOS 10.10.
const CASE_INSENSITIVE: usize = 1 << 0;
const BACKWARDS: usize = 1 << 3;
const WRAP_AROUND: usize = 1 << 4;
const SHOW_FIND_INDICATOR: usize = 1 << 6;
const SHOW_HIGHLIGHT: usize = 1 << 7;
const NO_INDEX_CHANGE: usize = 1 << 8;
const DETERMINE_MATCH_INDEX: usize = 1 << 9;

/// The bar's size and the gap it keeps from the window's top right, in points.
const BAR_WIDTH: f64 = 390.0;
const BAR_HEIGHT: f64 = 36.0;
const BAR_INSET: f64 = 10.0;
const BAR_RIGHT_INSET: f64 = 14.0;

/// What a menu item asks of the bar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Ask {
    Open,
    Next,
    Previous,
}

impl Ask {
    pub(crate) fn of(id: &str) -> Option<Ask> {
        match id {
            FIND_ITEM => Some(Ask::Open),
            FIND_NEXT_ITEM => Some(Ask::Next),
            FIND_PREVIOUS_ITEM => Some(Ask::Previous),
            _ => None,
        }
    }

    /// The line logged once it is chosen, which the release's menu check requires (names.ts).
    pub(crate) fn chosen_line(self) -> &'static str {
        match self {
            Ask::Open => "Find chosen, opening the find bar",
            Ask::Next => "Find Next chosen",
            Ask::Previous => "Find Previous chosen",
        }
    }
}

/// Which way a search goes from the current match: on to the next, back to the one before, or staying where it is,
/// which marks the matches again and counts them without moving.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Way {
    Next,
    Previous,
    Stay,
}

/// The options for WebKit's find: case ignored, wrapping at either end, every match marked with the page left as it
/// is, the current one shown and its place counted.
fn options(way: Way) -> usize {
    let options = CASE_INSENSITIVE | WRAP_AROUND | SHOW_FIND_INDICATOR | SHOW_HIGHLIGHT | DETERMINE_MATCH_INDEX;
    match way {
        Way::Next => options,
        Way::Previous => options | BACKWARDS,
        Way::Stay => options | NO_INDEX_CHANGE,
    }
}

/// What the count says for `matches` matches with the current one at `index` from 0, as WebKit reports them.
pub(crate) fn count_text(matches: usize, index: isize) -> String {
    match matches {
        0 => "Not found".into(),
        _ if matches > MAX_MATCHES => format!("More than {MAX_MATCHES}"),
        _ if index >= 0 => format!("{} of {matches}", index as usize % matches + 1),
        1 => "1 match".into(),
        _ => format!("{matches} matches"),
    }
}

/// What the count says on a macOS whose WebKit has no find with a count.
const NOT_AVAILABLE: &str = "Not available";

/// The private calls the bar makes, each asked for before any is made.
fn find_calls() -> [Sel; 3] {
    [sel!(_findString:options:maxCount:), sel!(_hideFindUI), sel!(_setFindDelegate:)]
}

fn has_find(web_view: &AnyObject) -> bool {
    find_calls().iter().all(|call| {
        let answers: bool = unsafe { msg_send![web_view, respondsToSelector: *call] };
        answers
    })
}

/// The bar, once Find… has built it, with the web view it finds in and the label of the window that is in.
struct Bar {
    label: String,
    web_view: Retained<AnyObject>,
    panel: Retained<NSBox>,
    field: Retained<NSSearchField>,
    count: Retained<NSTextField>,
    /// WebKit holds its find delegate weakly, so the bar keeps it.
    _delegate: Retained<FindDelegate>,
    available: bool,
}

thread_local! {
    static BAR: RefCell<Option<Bar>> = const { RefCell::new(None) };
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and FindDelegate does not implement Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "AppKitWindowFindDelegate"]
    struct FindDelegate;

    impl FindDelegate {
        /// The field's words changed: find them from the current match, as Safari does while typing.
        #[unsafe(method(controlTextDidChange:))]
        fn control_text_did_change(&self, _notification: &NSNotification) {
            search(Way::Next);
        }

        /// The field's clear button emptied it.
        #[unsafe(method(searchFieldDidEndSearching:))]
        fn search_field_did_end_searching(&self, _field: &NSSearchField) {
            search(Way::Next);
        }

        /// Enter steps to the next match and ⇧Enter to the one before; Escape closes the bar.
        #[unsafe(method(control:textView:doCommandBySelector:))]
        fn do_command(&self, _control: &NSControl, _text_view: &AnyObject, command: Sel) -> bool {
            if command == sel!(insertNewline:) {
                search(if shift_held() { Way::Previous } else { Way::Next });
                true
            } else if command == sel!(cancelOperation:) {
                close();
                true
            } else {
                false
            }
        }

        /// The back and next buttons.
        #[unsafe(method(step:))]
        fn step(&self, sender: &NSSegmentedControl) {
            search(if sender.selectedSegment() == 0 { Way::Previous } else { Way::Next });
        }

        #[unsafe(method(done:))]
        fn done(&self, _sender: &AnyObject) {
            close();
        }

        /// WebKit's answer to a search: how many matches, and which is current.
        #[unsafe(method(_webView:didFindMatches:forString:withMatchIndex:))]
        fn did_find_matches(&self, _web_view: &AnyObject, matches: usize, words: &NSString, index: isize) {
            show_count(words, &count_text(matches, index), false);
        }

        #[unsafe(method(_webView:didCountMatches:forString:))]
        fn did_count_matches(&self, _web_view: &AnyObject, matches: usize, words: &NSString) {
            show_count(words, &count_text(matches, -1), matches == 0);
        }

        #[unsafe(method(_webView:didFailToFindString:))]
        fn did_fail_to_find_string(&self, _web_view: &AnyObject, words: &NSString) {
            show_count(words, &count_text(0, -1), true);
        }
    }

    unsafe impl NSObjectProtocol for FindDelegate {}
);

impl FindDelegate {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(());
        unsafe { msg_send![super(this), init] }
    }
}

fn shift_held() -> bool {
    let Some(mtm) = MainThreadMarker::new() else { return false };
    // Only the key press itself says so. Any other event macOS last handed the app, a mouse move or one of the app's
    // own, carries the keyboard's modifiers as they were then, which may be Shift held for a key in another app.
    NSApplication::sharedApplication(mtm)
        .currentEvent()
        .is_some_and(|event| event.r#type() == NSEventType::KeyDown && event.modifierFlags().contains(NSEventModifierFlags::Shift))
}

/// Carries out Find…, Find Next or Find Previous, chosen from the menu, in the window in front. The main window comes
/// forward first, since Close Window only hides it; a popup's is acted on only while it is in front. Find Next and Find Previous open the bar as Find… does when it is closed or has no words,
/// so a step is never taken where nobody can see it.
pub(crate) fn chosen<R: Runtime>(app: &AppHandle<R>, ask: Ask) {
    let front = crate::front::label(app);
    let label = crate::front::searched(front.as_deref()).to_string();
    log::info!("{}{}", ask.chosen_line(), crate::front::named(&label));
    if label == crate::MAIN {
        crate::show(app);
    }
    let Some(window) = app.get_webview_window(&label) else { return };
    let reached = window.with_webview(move |platform| {
        // The WKWebView, held by wry while this closure runs, and retained by the bar past it.
        let web_view = platform.inner() as *mut AnyObject;
        if let Some(web_view) = unsafe { Retained::retain(web_view) } {
            act(web_view, label, ask);
        }
    });
    if reached.is_err() {
        log::warn!("could not reach the window's web view to find in it");
    }
}

fn act(web_view: Retained<AnyObject>, label: String, ask: Ask) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let was_open = BAR.with(|bar| {
        let mut bar = bar.borrow_mut();
        let same = bar.as_ref().is_some_and(|bar| Retained::as_ptr(&bar.web_view) == Retained::as_ptr(&web_view));
        if !same {
            if let Some(old) = bar.take() {
                old.leave();
            }
            *bar = build(web_view, label, mtm);
            if bar.is_none() {
                // A warning, which the release's menu check fails on, since Find would do nothing.
                log::warn!("find: the find bar could not be built over this window's page, so Find does nothing");
            }
        }
        let Some(bar) = bar.as_ref() else { return false };
        let was_open = bar.is_open();
        bar.panel.setHidden(false);
        if let Some(window) = bar.panel.window() {
            window.makeFirstResponder(Some(&bar.field));
        }
        was_open
    });
    let has_words = BAR.with(|bar| bar.borrow().as_ref().is_some_and(|bar| !bar.field.stringValue().to_string().is_empty()));
    match ask {
        Ask::Next if was_open && has_words => search(Way::Next),
        Ask::Previous if was_open && has_words => search(Way::Previous),
        // Opened again on words found before: they are selected, to type over, and marked again where they were.
        _ => {
            BAR.with(|bar| {
                if let Some(bar) = bar.borrow().as_ref() {
                    unsafe { bar.field.selectText(None) };
                }
            });
            if has_words && !was_open {
                search(Way::Stay);
            }
        }
    }
}

impl Bar {
    fn is_open(&self) -> bool {
        !self.panel.isHidden()
    }

    /// Ends the search on the page: the marks go, the current match stays selected as Safari leaves it, and an open bar
    /// is put away with the page taking the keys again.
    fn end(&self) {
        if self.available {
            let _: () = unsafe { msg_send![&*self.web_view, _hideFindUI] };
        }
        let was_open = self.is_open();
        self.panel.setHidden(true);
        if let Some(window) = self.panel.window().filter(|_| was_open) {
            let web_view: &NSView = unsafe { &*(Retained::as_ptr(&self.web_view) as *const NSView) };
            window.makeFirstResponder(Some(web_view));
        }
    }

    /// Takes the bar out of its window for good, as another window's takes its place.
    fn leave(self) {
        self.end();
        self.panel.removeFromSuperview();
    }
}

/// A popup's window has closed: a bar in it goes too, since the bar holds the page's web view, whose page would
/// otherwise run on with no window.
pub(crate) fn window_closed(label: &str) {
    BAR.with(|bar| {
        let mut bar = bar.borrow_mut();
        if !bar.as_ref().is_some_and(|bar| bar.label == label) {
            return;
        }
        if let Some(gone) = bar.take() {
            // Out of the window too, which macOS can keep a while after it closed.
            gone.panel.removeFromSuperview();
            log::info!("find: {label} closed, and the find bar in it went with it");
        }
    });
}

/// A page has loaded in a window, as after Reload or following a link: with the bar open there on words, they are found
/// again on the new page, from its first match.
pub(crate) fn page_loaded<R: Runtime>(webview: &tauri::Webview<R>) {
    let label = webview.label().to_string();
    let _ = webview.with_webview(move |_| {
        let open = BAR.with(|bar| bar.borrow().as_ref().is_some_and(|bar| bar.label == label && bar.is_open()));
        if open {
            search(Way::Next);
        }
    });
}

/// Finds the field's words in the page: WebKit marks them and answers the delegate with the count. Empty words take
/// the marks away and leave the count empty.
fn search(way: Way) {
    BAR.with(|bar| {
        let bar = bar.borrow();
        let Some(bar) = bar.as_ref() else { return };
        if !bar.available {
            bar.count.setStringValue(&NSString::from_str(NOT_AVAILABLE));
            return;
        }
        let words = bar.field.stringValue();
        if words.to_string().is_empty() {
            let _: () = unsafe { msg_send![&*bar.web_view, _hideFindUI] };
            bar.count.setStringValue(&NSString::from_str(""));
            return;
        }
        let _: () = unsafe { msg_send![&*bar.web_view, _findString: &*words, options: options(way), maxCount: MAX_MATCHES] };
    });
}

/// Closes the bar.
fn close() {
    BAR.with(|bar| {
        if let Some(bar) = bar.borrow().as_ref() {
            bar.end();
        }
    });
    log::info!("find: the find bar closed");
}

/// Find… handed to the page (`AppMenu::find_handed_to_page`): an open bar closes first, in whichever window it is, giving
/// the web view the keys back, since while the bar's field holds them the page's own search field cannot take them. A closed bar is left as
/// it is. Sent through the web view, ahead of the page's script, which reaches it after.
pub(crate) fn close_for_the_page<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let reached = window.with_webview(|_| {
        let open = BAR.with(|bar| bar.borrow().as_ref().is_some_and(Bar::is_open));
        if open {
            close();
        }
    });
    if reached.is_err() {
        log::warn!("could not reach the window's web view to close the find bar before the page's own find");
    }
}

/// Shows WebKit's answer for `words`, unless the field holds other words by now: each change to the field starts a
/// search, and an answer to an earlier one can arrive after it.
fn show_count(words: &NSString, text: &str, none: bool) {
    BAR.with(|bar| {
        let bar = bar.borrow();
        let Some(bar) = bar.as_ref() else { return };
        if !answers_the_field(&words.to_string(), &bar.field.stringValue().to_string()) {
            return;
        }
        bar.count.setStringValue(&NSString::from_str(text));
        let color = if none { NSColor::systemRedColor() } else { NSColor::secondaryLabelColor() };
        bar.count.setTextColor(Some(&color));
    });
}

/// Whether WebKit's answer, for the words it was asked, is about the words the field holds now.
fn answers_the_field(answered: &str, field: &str) -> bool {
    answered == field
}

fn identify(view: &NSView, identifier: &str) {
    let _: () = unsafe { msg_send![view, setIdentifier: &*NSString::from_str(identifier)] };
}

fn rect(x: f64, y: f64, width: f64, height: f64) -> NSRect {
    NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
}

/// Builds the bar over the web view, hidden: a panel in the window's colors with a hairline edge and a soft shadow,
/// holding the search field, the count, back and next, and Done. It sits at the top right of the window's content,
/// below the title bar, and stays there as the window is resized.
fn build(web_view: Retained<AnyObject>, label: String, mtm: MainThreadMarker) -> Option<Bar> {
    let view: &NSView = unsafe { &*(Retained::as_ptr(&web_view) as *const NSView) };
    // SAFETY: the view is the window's live web view, on the main thread.
    let parent = unsafe { view.superview() }?;
    let window = view.window()?;
    let available = has_find(&web_view);
    if available {
        log::info!("find: WebKit's find with a count");
    } else {
        log::info!("find: this macOS's WebKit has no find with a count, so the find bar says Find is not available");
    }

    let delegate = FindDelegate::new(mtm);
    if available {
        let _: () = unsafe { msg_send![&*web_view, _setFindDelegate: &*delegate] };
    }

    let panel = NSBox::new(mtm);
    panel.setBoxType(NSBoxType::Custom);
    panel.setTitlePosition(NSTitlePosition::NoTitle);
    panel.setContentViewMargins(NSSize::new(0.0, 0.0));
    panel.setCornerRadius(10.0);
    panel.setBorderColor(&NSColor::separatorColor());
    panel.setFillColor(&NSColor::windowBackgroundColor());
    panel.setWantsLayer(true);
    let shadow = NSShadow::new();
    shadow.setShadowBlurRadius(12.0);
    shadow.setShadowOffset(NSSize::new(0.0, -3.0));
    shadow.setShadowColor(Some(&NSColor::colorWithWhite_alpha(0.0, 0.18)));
    panel.setShadow(Some(&shadow));
    panel.setHidden(true);
    identify(&panel, FIND_BAR);

    let field = NSSearchField::new(mtm);
    field.setFrame(rect(8.0, 7.0, 182.0, 22.0));
    field.setPlaceholderString(Some(&NSString::from_str("Find")));
    let _: () = unsafe { msg_send![&*field, setDelegate: &*delegate] };
    identify(&field, FIND_FIELD);

    let count = NSTextField::labelWithString(&NSString::from_str(""), mtm);
    count.setFrame(rect(194.0, 10.0, 68.0, 16.0));
    count.setAlignment(NSTextAlignment::Right);
    count.setFont(Some(&NSFont::systemFontOfSize(11.0)));
    count.setTextColor(Some(&NSColor::secondaryLabelColor()));
    identify(&count, FIND_COUNT);

    let previous = NSImage::imageWithSystemSymbolName_accessibilityDescription(
        &NSString::from_str("chevron.left"),
        Some(&NSString::from_str("Find Previous")),
    )?;
    let next = NSImage::imageWithSystemSymbolName_accessibilityDescription(
        &NSString::from_str("chevron.right"),
        Some(&NSString::from_str("Find Next")),
    )?;
    let steps = unsafe {
        NSSegmentedControl::segmentedControlWithImages_trackingMode_target_action(
            &NSArray::from_retained_slice(&[previous, next]),
            NSSegmentSwitchTracking::Momentary,
            Some(&delegate),
            Some(sel!(step:)),
            mtm,
        )
    };
    steps.setFrame(rect(266.0, 7.0, 54.0, 22.0));
    identify(&steps, FIND_STEPS);

    let done = unsafe { NSButton::buttonWithTitle_target_action(&NSString::from_str("Done"), Some(&delegate), Some(sel!(done:)), mtm) };
    done.setFrame(rect(BAR_WIDTH - 8.0 - 58.0, 5.0, 58.0, 26.0));
    identify(&done, FIND_DONE);

    let content = panel.contentView()?;
    for control in [&*field as &NSView, &count, &steps, &done] {
        content.addSubview(control);
    }

    // The window's content below the title bar, in the parent's coordinates, whichever way up the parent draws.
    let below_title: NSRect = window.contentLayoutRect();
    let area = parent.convertRect_fromView(below_title, None);
    let flipped = parent.isFlipped();
    let x = (area.origin.x + area.size.width - BAR_RIGHT_INSET - BAR_WIDTH).max(area.origin.x + 8.0);
    let y = if flipped { area.origin.y + BAR_INSET } else { area.origin.y + area.size.height - BAR_INSET - BAR_HEIGHT };
    panel.setFrame(rect(x, y, BAR_WIDTH, BAR_HEIGHT));
    let keep_to_top = if flipped { NSAutoresizingMaskOptions::ViewMaxYMargin } else { NSAutoresizingMaskOptions::ViewMinYMargin };
    panel.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinXMargin | keep_to_top);
    parent.addSubview(&panel);

    Some(Bar { label, web_view, panel, field, count, _delegate: delegate, available })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_to_earlier_words_never_shows_for_the_words_in_the_field() {
        assert!(answers_the_field("notice", "notice"));
        assert!(!answers_the_field("notic", "notice"), "an answer to a search typed over");
        assert!(!answers_the_field("notice", ""), "an answer that arrives after the field was cleared");
        assert!(!answers_the_field("Notice", "notice"), "the words exactly as the field held them when asked");
    }

    #[test]
    fn the_count_says_which_match_of_how_many() {
        assert_eq!(count_text(12, 0), "1 of 12");
        assert_eq!(count_text(12, 2), "3 of 12");
        assert_eq!(count_text(12, 11), "12 of 12");
        // WebKit's index past the end wraps, as MiniBrowser shows it.
        assert_eq!(count_text(12, 12), "1 of 12");
        assert_eq!(count_text(0, -1), "Not found");
        assert_eq!(count_text(1, -1), "1 match");
        assert_eq!(count_text(5, -1), "5 matches");
        assert_eq!(count_text(1001, 3), "More than 1000");
    }

    #[test]
    fn every_search_marks_every_match_ignores_case_and_wraps() {
        for way in [Way::Next, Way::Previous, Way::Stay] {
            let options = options(way);
            for needed in [CASE_INSENSITIVE, WRAP_AROUND, SHOW_HIGHLIGHT, SHOW_FIND_INDICATOR, DETERMINE_MATCH_INDEX] {
                assert_eq!(options & needed, needed, "{way:?}");
            }
            // Safari's dimmed page is never asked for: the page stays as it is.
            assert_eq!(options & (1 << 5), 0, "{way:?}");
        }
        assert_eq!(options(Way::Previous) & BACKWARDS, BACKWARDS);
        assert_eq!(options(Way::Next) & (BACKWARDS | NO_INDEX_CHANGE), 0);
        assert_eq!(options(Way::Stay) & NO_INDEX_CHANGE, NO_INDEX_CHANGE);
    }

    #[test]
    fn each_item_is_known_by_its_id_and_logs_its_line() {
        assert_eq!(Ask::of(FIND_ITEM), Some(Ask::Open));
        assert_eq!(Ask::of(FIND_NEXT_ITEM), Some(Ask::Next));
        assert_eq!(Ask::of(FIND_PREVIOUS_ITEM), Some(Ask::Previous));
        assert_eq!(Ask::of(crate::menu::RELOAD_ITEM), None);
        assert_eq!(Ask::Open.chosen_line(), "Find chosen, opening the find bar");
    }
}
