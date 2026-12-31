//! What the tests that run real Mac windows off screen share: a window put in front, and a popup's window hidden before
//! it shows. A folder of its own, so Cargo never takes it for a test.

use objc2::ffi::class_replaceMethod;
use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{msg_send, sel};
use objc2_app_kit::{NSWindow, NSWindowStyleMask};
use objc2_foundation::NSPoint;
use std::sync::atomic::{AtomicPtr, Ordering};
use tauri::{WebviewWindow, Wry};

/// The NSWindow the test says is in front, or null for none.
static FRONT: AtomicPtr<AnyObject> = AtomicPtr::new(std::ptr::null_mut());

extern "C-unwind" fn is_key_window(window: &AnyObject, _asked: Sel) -> Bool {
    Bool::new(std::ptr::eq(window, FRONT.load(Ordering::SeqCst)))
}

/// Puts `window` in front of the app's others as macOS tells it, or none of them. A window in a process barred from the
/// Dock can never be the key window, so the test answers for macOS: the class of Tauri's windows is given an
/// `isKeyWindow` of the test's, which the plugin then asks as it asks macOS's own.
pub fn put_in_front(window: Option<&WebviewWindow<Wry>>) {
    let Some(window) = window else {
        FRONT.store(std::ptr::null_mut(), Ordering::SeqCst);
        return;
    };
    let ns_window = window.ns_window().expect("the window's NSWindow") as *mut AnyObject;
    // SAFETY: the NSWindow is Tauri's, alive while its window is, and the method has isKeyWindow's own shape.
    unsafe {
        let class: *const AnyClass = msg_send![ns_window, class];
        let answer: Imp = std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel) -> Bool, Imp>(is_key_window);
        class_replaceMethod(class.cast_mut(), sel!(isKeyWindow), answer, c"B@:".as_ptr());
    }
    FRONT.store(ns_window, Ordering::SeqCst);
}

/// For `Site::on_window_opened`, which calls this with a popup's window while it is still hidden, on the main thread:
/// borderless, which macOS never pulls back onto a screen, far off every screen, transparent and deaf to the mouse, so it
/// is never seen once the plugin shows it.
pub fn hide_from_every_screen(ns_window: *mut std::ffi::c_void) {
    // SAFETY: the plugin hands over the NSWindow Tauri built, alive for this call, on the main thread.
    let window = unsafe { &*(ns_window as *const NSWindow) };
    window.setStyleMask(NSWindowStyleMask::Borderless);
    window.setFrameOrigin(NSPoint::new(-40000.0, -40000.0));
    window.setAlphaValue(0.0);
    window.setIgnoresMouseEvents(true);
}
