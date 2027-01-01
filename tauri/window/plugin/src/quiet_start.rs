//! Keeps an app that restarted quietly behind the others as it starts.
//!
//! As an app finishes launching, tao, Tauri's window library, asks macOS to bring it forward over every other app
//! (`activateIgnoringOtherApps:`), whatever the opener's `-g` asked. An app can turn that off only on its own Tauri
//! builder, so the plugin stands in for the method on the app's own class until the app has started, and after that
//! hands each call on, so the Dock, a link or a shortcut brings the app forward as ever.

use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{ffi, sel, MainThreadMarker};
use objc2_app_kit::NSApplication;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

type ComeForward = unsafe extern "C-unwind" fn(&AnyObject, Sel, Bool);

/// Whether the app is still starting, when it is not to come forward.
static STARTING: AtomicBool = AtomicBool::new(false);
/// The class's own way of coming forward, which a call goes on to once the app has started.
static COMES_FORWARD: OnceLock<Imp> = OnceLock::new();

/// Keeps the app from coming forward until `started`. Called before Tauri runs the app, on the main thread.
pub(crate) fn stay_behind() {
    let kept = MainThreadMarker::new().is_some_and(|main| stand_in(NSApplication::sharedApplication(main).class()));
    if !kept {
        log::warn!("the app may come forward as it starts, though it restarted quietly: macOS's way to bring it forward was not found");
    }
}

/// The app has started, and comes forward when asked from here on.
pub(crate) fn started() {
    STARTING.store(false, Ordering::SeqCst);
}

/// Puts `come_forward` in place of the class's method, on that class alone and not the one it inherits from.
fn stand_in(class: &AnyClass) -> bool {
    let name = sel!(activateIgnoringOtherApps:);
    let Some(method) = class.instance_method(name) else { return false };
    if COMES_FORWARD.set(method.implementation()).is_err() {
        return false;
    }
    STARTING.store(true, Ordering::SeqCst);
    // SAFETY: the stand-in has the method's own signature, whose types are the ones the method itself gives.
    unsafe {
        let stand_in = std::mem::transmute::<ComeForward, Imp>(come_forward);
        ffi::class_replaceMethod(std::ptr::from_ref(class).cast_mut(), name, stand_in, ffi::method_getTypeEncoding(method));
    }
    true
}

unsafe extern "C-unwind" fn come_forward(app: &AnyObject, name: Sel, over_others: Bool) {
    if STARTING.load(Ordering::SeqCst) {
        log::info!("the app stays behind the others as it starts, since it restarted quietly");
        return;
    }
    if let Some(own) = COMES_FORWARD.get() {
        // SAFETY: this is the class's own implementation of this method, called as macOS would call it.
        unsafe { std::mem::transmute::<Imp, ComeForward>(*own)(app, name, over_others) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::rc::Retained;
    use objc2::runtime::{ClassBuilder, NSObject};
    use objc2::{msg_send, ClassType};
    use std::sync::atomic::AtomicUsize;

    static CAME_FORWARD: AtomicUsize = AtomicUsize::new(0);

    unsafe extern "C-unwind" fn counted(_: &AnyObject, _: Sel, over_others: Bool) {
        assert!(over_others.as_bool());
        CAME_FORWARD.fetch_add(1, Ordering::SeqCst);
    }

    // On a class of the test's own, shaped as tao's: it inherits the method, as tao's app does from NSApplication. The
    // real one would take the keyboard from whoever uses this Mac.
    #[test]
    fn the_app_comes_forward_only_once_it_has_started() {
        let mut system = ClassBuilder::new(c"AppKitTestSystemApp", NSObject::class()).unwrap();
        // SAFETY: the function has the signature the selector is called with.
        unsafe { system.add_method(sel!(activateIgnoringOtherApps:), counted as unsafe extern "C-unwind" fn(_, _, _)) };
        let system = system.register();
        let own = ClassBuilder::new(c"AppKitTestOwnApp", system).unwrap().register();
        // SAFETY: both are plain objects, and the method takes one BOOL and returns nothing.
        let (app, another): (Retained<AnyObject>, Retained<AnyObject>) = unsafe { (msg_send![own, new], msg_send![system, new]) };
        let ask = |app: &AnyObject| unsafe { msg_send![app, activateIgnoringOtherApps: true] };

        assert!(stand_in(own));
        let () = ask(&app);
        assert_eq!(CAME_FORWARD.load(Ordering::SeqCst), 0, "the app came forward as it started");
        let () = ask(&another);
        assert_eq!(CAME_FORWARD.load(Ordering::SeqCst), 1, "the class it inherits from was changed too");
        started();
        let () = ask(&app);
        assert_eq!(CAME_FORWARD.load(Ordering::SeqCst), 2, "the app never came forward again");
    }
}
