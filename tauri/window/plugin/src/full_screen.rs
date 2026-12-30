//! Closing the Mac's window while it is in full screen: it leaves full screen first and hides once it is out.
//!
//! A window in full screen is on a space of its own, and hiding it there leaves that space up, empty and black, until
//! the person switches away. Leaving is animated, so the hide waits for macOS to say the window is out. It reads that
//! from macOS's own notifications, since Tauri says the window is out as soon as it asks for it, at the start of the
//! animation. A window brought back meanwhile, from the Dock or the app's link, stays.

use crate::{MacWindow, MAIN};
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass};
use objc2_app_kit::{
    NSWindowDidEnterFullScreenNotification, NSWindowDidExitFullScreenNotification, NSWindowWillEnterFullScreenNotification, NSWindowWillExitFullScreenNotification,
};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSObject};
use tauri::{AppHandle, Manager, Runtime};

/// Where the window is, as macOS last said.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) enum Place {
    #[default]
    Out,
    Entering,
    In,
    Leaving,
}

/// What closing the window does now.
#[derive(Debug, PartialEq)]
pub(crate) enum Close {
    Hide,
    /// Leave full screen; it hides once it is out.
    Leave,
    /// It is leaving to be hidden already.
    Wait,
}

/// Where the window is, and whether it was closed there, to be hidden once it is out of full screen.
#[derive(Debug, Default)]
pub(crate) struct Closing {
    place: Place,
    hides_once_out: bool,
}

impl Closing {
    /// The window was closed. `full_screen` is what Tauri says it is in, which alone knows that going in failed, since
    /// macOS sends no notification for that.
    pub(crate) fn close(&mut self, full_screen: bool) -> Close {
        let full_screen = match self.place {
            Place::Out | Place::Entering => full_screen,
            Place::In | Place::Leaving => true,
        };
        if std::mem::replace(&mut self.hides_once_out, full_screen) && full_screen {
            Close::Wait
        } else if full_screen {
            Close::Leave
        } else {
            Close::Hide
        }
    }

    /// The person brought the window back: whether that keeps one that was closed.
    pub(crate) fn brought_back(&mut self) -> bool {
        std::mem::take(&mut self.hides_once_out)
    }

    /// macOS says where the window is now. Going into full screen anew forgets a close that never came to its end.
    fn moved(&mut self, place: Place) {
        self.place = place;
        if place == Place::Entering {
            self.hides_once_out = false;
        }
    }

    /// Whether the window is out of full screen and was closed there, so it hides now.
    fn hides_now(&mut self) -> bool {
        self.place == Place::Out && std::mem::take(&mut self.hides_once_out)
    }
}

define_class!(
    // SAFETY: NSObject asks nothing of a subclass, and the type has no Drop.
    #[unsafe(super(NSObject))]
    #[name = "AppKitFullScreenObserver"]
    #[ivars = Box<dyn Fn(&NSNotification)>]
    struct Observer;

    impl Observer {
        #[unsafe(method(windowMoved:))]
        fn window_moved(&self, notification: &NSNotification) {
            (self.ivars())(notification);
        }
    }
);

/// Follows the main window into and out of full screen for as long as the app runs.
pub(crate) fn follow<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    // SAFETY: macOS's own names, there since 10.7.
    let places = unsafe {
        [
            (NSWindowWillEnterFullScreenNotification, Place::Entering),
            (NSWindowDidEnterFullScreenNotification, Place::In),
            (NSWindowWillExitFullScreenNotification, Place::Leaving),
            (NSWindowDidExitFullScreenNotification, Place::Out),
        ]
    };
    let moved: Box<dyn Fn(&NSNotification)> = Box::new(move |notification| {
        let Some(window) = app.get_webview_window(MAIN) else { return };
        let main = window.ns_window().map_or(std::ptr::null(), |window| window as *const AnyObject);
        if !notification.object().is_some_and(|object| std::ptr::eq(Retained::as_ptr(&object), main)) {
            return;
        }
        if let Some((_, place)) = places.iter().find(|(name, _)| **name == *notification.name()) {
            window_moved(&app, *place);
        }
    });
    let observer = Observer::alloc().set_ivars(moved);
    // SAFETY: NSObject's init, and a method of the observer's own that takes the notification.
    unsafe {
        let observer: Retained<Observer> = msg_send![super(observer), init];
        for (name, _) in places {
            NSNotificationCenter::defaultCenter().addObserver_selector_name_object(&observer, sel!(windowMoved:), Some(name), None);
        }
        // The notification center does not keep it.
        std::mem::forget(observer);
    }
}

fn window_moved<R: Runtime>(app: &AppHandle<R>, place: Place) {
    app.state::<MacWindow>().closing.lock().unwrap().moved(place);
    if place != Place::Out {
        return;
    }
    // After Tauri's own steps for the same notification, which put the window's style back.
    let app = app.clone();
    dispatch2::DispatchQueue::main().exec_async(move || {
        if !app.state::<MacWindow>().closing.lock().unwrap().hides_now() {
            return;
        }
        if let Some(window) = app.get_webview_window(MAIN) {
            let _ = window.hide();
        }
        log::info!("the window is out of full screen, so it is hidden and the app runs on; Quit ends it");
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(place: Place) -> Closing {
        Closing { place, hides_once_out: false }
    }

    #[test]
    fn closed_in_an_ordinary_window_it_hides_at_once() {
        assert_eq!(at(Place::Out).close(false), Close::Hide);
    }

    #[test]
    fn closed_in_full_screen_it_hides_once_only_when_it_is_out() {
        let mut closing = at(Place::In);
        assert_eq!(closing.close(true), Close::Leave);
        assert!(!closing.hides_now());
        closing.moved(Place::Leaving);
        // Tauri says it is out from here on. Closed again meanwhile, it still waits.
        assert_eq!(closing.close(false), Close::Wait);
        assert!(!closing.hides_now());
        closing.moved(Place::Out);
        assert!(closing.hides_now());
        assert!(!closing.hides_now());
    }

    #[test]
    fn brought_back_before_it_is_out_it_stays() {
        let mut closing = at(Place::In);
        assert_eq!(closing.close(true), Close::Leave);
        closing.moved(Place::Leaving);
        assert!(closing.brought_back());
        closing.moved(Place::Out);
        assert!(!closing.hides_now());
        assert!(!closing.brought_back());
    }

    #[test]
    fn closed_on_its_way_into_or_out_of_full_screen_it_hides_once_it_is_out() {
        for place in [Place::Entering, Place::Leaving] {
            let mut closing = at(place);
            assert_eq!(closing.close(true), Close::Leave, "{place:?}");
            closing.moved(Place::Out);
            assert!(closing.hides_now(), "{place:?}");
        }
    }

    // macOS can refuse to go into full screen, with no notification: the window is an ordinary one again.
    #[test]
    fn closed_after_going_into_full_screen_failed_it_hides_at_once() {
        let mut closing = at(Place::Entering);
        assert_eq!(closing.close(true), Close::Leave);
        assert_eq!(closing.close(false), Close::Hide);
        // Nothing of that close is left for the next time it leaves full screen.
        closing.moved(Place::Out);
        assert!(!closing.hides_now());
        let mut closing = at(Place::Entering);
        assert_eq!(closing.close(true), Close::Leave);
        closing.moved(Place::Entering);
        closing.moved(Place::Out);
        assert!(!closing.hides_now());
    }
}
