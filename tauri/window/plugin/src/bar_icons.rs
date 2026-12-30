//! The dark or light icons of Android's bars before Android 11, which has a call of its own for them (android.rs). A
//! window then says it in its view's flags: for the status bar from Android 6, and for the navigation bar from Android 8.
//! Until then the navigation bar's icons are always light, over the dark veil Android's edge to edge puts there.

// Off Android this is built only for its tests.
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

/// Android 8, from which a window says whether its navigation bar's icons are dark.
const ANDROID_8: i32 = 26;
/// View's SYSTEM_UI_FLAG_LIGHT_STATUS_BAR and SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR: dark icons.
const LIGHT_STATUS_BAR: i32 = 0x2000;
const LIGHT_NAVIGATION_BAR: i32 = 0x10;

/// The view's flags with the bars' icons dark on a light background and light on a dark one, its other flags kept.
pub(crate) fn view_flags(flags: i32, light: bool, sdk: i32) -> i32 {
    let icons = if sdk >= ANDROID_8 { LIGHT_STATUS_BAR | LIGHT_NAVIGATION_BAR } else { LIGHT_STATUS_BAR };
    if light {
        flags | icons
    } else {
        flags & !icons
    }
}

/// Whether the navigation bar is made clear, so its icons sit on the strip's own colour: from Android 8 to 10 edge to
/// edge veils it light or dark by the phone's mode, which the icons, chosen for the strip, need not read on.
pub(crate) fn clears_navigation_bar(sdk: i32) -> bool {
    sdk >= ANDROID_8
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A flag of the window's own, SYSTEM_UI_FLAG_LAYOUT_STABLE, which edge to edge sets.
    const LAYOUT_STABLE: i32 = 0x100;

    #[test]
    fn a_light_background_takes_dark_icons_on_every_android_before_11() {
        for sdk in [24, 25] {
            assert_eq!(view_flags(LAYOUT_STABLE, true, sdk), LAYOUT_STABLE | LIGHT_STATUS_BAR, "Android API {sdk}");
        }
        for sdk in 26..=29 {
            assert_eq!(
                view_flags(LAYOUT_STABLE, true, sdk),
                LAYOUT_STABLE | LIGHT_STATUS_BAR | LIGHT_NAVIGATION_BAR,
                "Android API {sdk}"
            );
        }
    }

    #[test]
    fn a_dark_background_takes_light_icons_on_a_phone_in_light_mode() {
        for sdk in 26..=29 {
            assert_eq!(
                view_flags(LAYOUT_STABLE | LIGHT_STATUS_BAR | LIGHT_NAVIGATION_BAR, false, sdk),
                LAYOUT_STABLE,
                "Android API {sdk}"
            );
        }
        assert_eq!(view_flags(LAYOUT_STABLE | LIGHT_STATUS_BAR, false, 24), LAYOUT_STABLE);
    }

    #[test]
    fn the_navigation_bar_keeps_its_dark_veil_only_where_its_icons_are_always_light() {
        assert!(!clears_navigation_bar(24));
        assert!(!clears_navigation_bar(25));
        assert!((26..=29).all(clears_navigation_bar));
    }
}
