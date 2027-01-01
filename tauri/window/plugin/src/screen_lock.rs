//! Whether the Mac's screen is locked, which updates.rs reads to know that nobody can be using the app's window.

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_foundation::{NSDictionary, NSNumber, NSString};

/// The key of the login session's dictionary that says its screen is locked, there only while it is.
const LOCKED: &str = "CGSSessionScreenIsLocked";

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    /// The login session's dictionary, which the caller owns, or null outside a session with a screen.
    fn CGSessionCopyCurrentDictionary() -> *mut NSDictionary<NSString, AnyObject>;
}

/// Whether the screen is locked now. A session that does not say counts as unlocked, so the app waits for its window to
/// be closed, as it did before it read this.
pub(crate) fn locked() -> bool {
    // SAFETY: the function takes nothing and hands over a dictionary the caller owns, or null.
    let session = unsafe { Retained::from_raw(CGSessionCopyCurrentDictionary()) };
    says_locked(session.as_deref())
}

fn says_locked(session: Option<&NSDictionary<NSString, AnyObject>>) -> bool {
    session
        .and_then(|session| session.objectForKey(&NSString::from_str(LOCKED)))
        .and_then(|locked| locked.downcast::<NSNumber>().ok())
        .is_some_and(|locked| locked.boolValue())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(key: &str, value: Retained<AnyObject>) -> Retained<NSDictionary<NSString, AnyObject>> {
        NSDictionary::from_retained_objects(&[&*NSString::from_str(key)], &[value])
    }

    #[test]
    fn only_a_session_that_says_so_is_locked() {
        let number = |value: bool| -> Retained<AnyObject> { NSNumber::new_bool(value).into() };
        assert!(says_locked(Some(&session(LOCKED, number(true)))));
        assert!(!says_locked(Some(&session(LOCKED, number(false)))));
        assert!(!says_locked(Some(&session("kCGSSessionOnConsoleKey", number(true)))));
        assert!(!says_locked(Some(&session(LOCKED, NSString::from_str("yes").into()))));
        assert!(!says_locked(None));
    }

    // Whatever this machine's screen is doing, asking answers rather than failing.
    #[test]
    fn the_real_session_answers() {
        let _ = locked();
    }
}
