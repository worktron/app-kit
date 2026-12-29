//! The proxy Windows itself uses for an address: what the page's own requests go through, for the updater's
//! (updates.rs) and for those an app makes outside the page (`proxy_for_address`).
//!
//! The person's or their company's settings hold up to three things, and the first that answers decides, as in Windows: a
//! script found on the network ("Automatically detect settings"), a script at an address ("Use setup script"), each of
//! which names a proxy for one address at a time, and one proxy for every address but those on a list. reqwest reads
//! only the last. Windows finds and runs the scripts (WinHTTP); the rest is read here, where the tests on the Mac hold
//! it. This computer's own addresses go straight out, as they do in Windows.
//!
//! The settings are read again for each request, so a laptop carried from the office to a home follows them.

// Off Windows this is built only for its tests.
#![cfg_attr(not(target_os = "windows"), allow(dead_code))]

use std::net::IpAddr;
use tauri::Url;

/// What Windows' settings say about proxies.
#[derive(Clone, Debug, Default, PartialEq)]
struct Settings {
    /// Whether Windows looks for a script on the network.
    detect: bool,
    /// The script's address.
    script: Option<String>,
    /// The proxy for every address, or one for each kind of address: `proxy:8080`, or `http=one:80;https=two:80`.
    proxy: Option<String>,
    /// The addresses that go straight out all the same, which a script does not heed.
    straight_out: Option<String>,
}

/// The proxy for `address`, or none when it goes straight out. `run_script` has Windows find or run the script: the
/// proxies it names, none for straight out, or an error when there is no script or it cannot be run, when the proxy set
/// by address counts, as in Windows.
fn choose<E>(address: &Url, settings: &Settings, run_script: impl FnOnce() -> Result<Option<String>, E>) -> Option<Url> {
    let straight_out = settings.straight_out.as_deref().unwrap_or_default();
    if !matches!(address.scheme(), "http" | "https") || (this_computer(address) && !entries(straight_out).any(|entry| entry == "<-loopback>")) {
        return None;
    }
    if settings.detect || settings.script.is_some() {
        if let Ok(proxies) = run_script() {
            return first_proxy(&proxies?, address);
        }
    }
    let proxy = first_proxy(settings.proxy.as_deref()?, address)?;
    (!entries(straight_out).any(|entry| covers(entry, address))).then_some(proxy)
}

fn entries(list: &str) -> impl Iterator<Item = &str> {
    list.split(|c: char| c == ';' || c.is_whitespace()).filter(|entry| !entry.is_empty())
}

fn this_computer(address: &Url) -> bool {
    let host = address.host_str().unwrap_or_default();
    host == "localhost" || host.ends_with(".localhost") || host.trim_matches(['[', ']']).parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// The first proxy in Windows' list that serves `address`. SOCKS proxies are passed over, since neither the updater nor
/// WinHTTP speaks to one.
fn first_proxy(list: &str, address: &Url) -> Option<Url> {
    for entry in entries(list) {
        let (kind, server) = entry.split_once('=').map_or((None, entry), |(kind, server)| (Some(kind), server));
        if kind.is_some_and(|kind| !kind.eq_ignore_ascii_case(address.scheme())) {
            continue;
        }
        if server.eq_ignore_ascii_case("direct") {
            return None;
        }
        let server = if server.contains("://") { server.to_string() } else { format!("http://{server}") };
        match Url::parse(&server) {
            Ok(proxy) if matches!(proxy.scheme(), "http" | "https") => return Some(proxy),
            _ => {}
        }
    }
    None
}

/// Whether one entry of the list of addresses that go straight out covers `address`: `<local>` is every name with no
/// dot, and any other is a host with `*` for any run of characters, a scheme before it or a port after it if it has one.
fn covers(entry: &str, address: &Url) -> bool {
    let host = address.host_str().unwrap_or_default();
    if entry == "<local>" {
        return !host.contains(['.', ':']);
    }
    let entry = entry.to_ascii_lowercase();
    let (scheme, entry) = entry.split_once("://").map_or((None, entry.as_str()), |(scheme, rest)| (Some(scheme), rest));
    let (pattern, port) = match entry.rsplit_once(':') {
        Some((pattern, port)) if !port.is_empty() && port.bytes().all(|byte| byte.is_ascii_digit()) => (pattern, port.parse::<u16>().ok()),
        _ => (entry, None),
    };
    scheme.map_or(true, |scheme| scheme == address.scheme()) && port.map_or(true, |port| Some(port) == address.port_or_known_default()) && fits(pattern, host)
}

fn fits(pattern: &str, host: &str) -> bool {
    let mut parts = pattern.split('*');
    let Some(mut rest) = parts.next().and_then(|start| host.strip_prefix(start)) else { return false };
    let Some(end) = parts.next_back() else { return rest.is_empty() };
    for part in parts {
        match rest.find(part) {
            Some(at) => rest = &rest[at + part.len()..],
            None => return false,
        }
    }
    rest.ends_with(end)
}

#[cfg(target_os = "windows")]
pub use this_pc::proxy_for_address;

#[cfg(target_os = "windows")]
mod this_pc {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{GetLastError, GlobalFree};
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpGetIEProxyConfigForCurrentUser, WinHttpGetProxyForUrl, WinHttpOpen, WINHTTP_ACCESS_TYPE_NAMED_PROXY,
        WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_AUTOPROXY_AUTO_DETECT, WINHTTP_AUTOPROXY_CONFIG_URL, WINHTTP_AUTOPROXY_OPTIONS, WINHTTP_AUTO_DETECT_TYPE_DHCP,
        WINHTTP_AUTO_DETECT_TYPE_DNS_A, WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WINHTTP_PROXY_INFO,
    };

    /// How long a script that could not be found or run is left alone. Looking for one can take seconds, one request asks
    /// more than once, and on most networks there is none to find. Shorter than the minute between an app's looks.
    const LEFT_ALONE_FOR: Duration = Duration::from_secs(30);

    /// The proxy Windows uses for `address`, as its settings say now, a script that names one included; none when it goes
    /// straight out. For the requests an app makes itself, outside the page, as to its own releases:
    /// `reqwest::Client::builder().proxy(reqwest::Proxy::custom(|address| proxy_for_address(address)))`, which asks for
    /// each address, a redirect's included. Finding a script can take seconds, so never call it on the main thread.
    pub fn proxy_for_address(address: &Url) -> Option<Url> {
        let settings = settings();
        let proxy = choose(address, &settings, || run_script(address, &settings));
        say(address, proxy.as_ref());
        proxy
    }

    /// Logs the way to each host once, and again when it changes.
    fn say(address: &Url, proxy: Option<&Url>) {
        static SAID: Mutex<Option<HashMap<String, Option<Url>>>> = Mutex::new(None);
        let host = address.host_str().unwrap_or_default();
        let mut said = SAID.lock().unwrap();
        let said = said.get_or_insert_with(HashMap::new);
        if said.get(host).is_some_and(|before| before.as_ref() == proxy) {
            return;
        }
        said.insert(host.to_string(), proxy.cloned());
        match proxy {
            Some(proxy) => log::info!("requests to {host} go through the proxy {}:{}, as Windows' settings say", proxy.host_str().unwrap_or_default(), proxy.port_or_known_default().unwrap_or_default()),
            None => log::info!("requests to {host} go straight out, as Windows' settings say"),
        }
    }

    /// Takes a string Windows made and gives its memory back.
    ///
    /// # Safety
    /// `text` is null, or a string ending in a zero that Windows allocated with GlobalAlloc and nothing else frees.
    unsafe fn taken(text: *mut u16) -> Option<String> {
        if text.is_null() {
            return None;
        }
        let length = (0..).take_while(|&at| *text.add(at) != 0).count();
        let taken = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
        GlobalFree(text.cast());
        Some(taken).filter(|taken| !taken.trim().is_empty())
    }

    fn settings() -> Settings {
        let mut held = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
        // SAFETY: Windows fills `held` during the call, and each string in it is ours to free, once.
        unsafe {
            // It fails when the person has no such settings at all, which is straight out.
            if WinHttpGetIEProxyConfigForCurrentUser(&mut held) == 0 {
                return Settings::default();
            }
            Settings {
                detect: held.fAutoDetect != 0,
                script: taken(held.lpszAutoConfigUrl),
                proxy: taken(held.lpszProxy),
                straight_out: taken(held.lpszProxyBypass),
            }
        }
    }

    /// A script that could not be found or run, by the settings that asked for it, and when.
    static FAILED: Mutex<Option<(Settings, Instant)>> = Mutex::new(None);

    fn run_script(address: &Url, settings: &Settings) -> Result<Option<String>, ()> {
        if FAILED.lock().unwrap().as_ref().is_some_and(|(failed, at)| failed == settings && at.elapsed() < LEFT_ALONE_FOR) {
            return Err(());
        }
        let answer = ask_windows(address, settings);
        let mut failed = FAILED.lock().unwrap();
        match answer {
            Ok(proxies) => {
                *failed = None;
                Ok(proxies)
            }
            Err(code) => {
                // Most networks have no script to find, which is no news.
                if settings.script.is_some() && !failed.as_ref().is_some_and(|(failed, _)| failed == settings) {
                    log::warn!("the script Windows' settings name for proxies could not be run (WinHTTP error {code}), so the proxy set by address is used, if there is one");
                }
                *failed = Some((settings.clone(), Instant::now()));
                Err(())
            }
        }
    }

    /// Has Windows find or run the script for `address`: the proxies it names, none for straight out, or WinHTTP's error.
    fn ask_windows(address: &Url, settings: &Settings) -> Result<Option<String>, u32> {
        /// One for as long as the app runs, since Windows keeps the script it fetched with it.
        static SESSION: OnceLock<usize> = OnceLock::new();
        // The script is told the address without the name and password it may hold and, over https, without its path.
        let mut asked = address.clone();
        let _ = asked.set_username("");
        let _ = asked.set_password(None);
        asked.set_fragment(None);
        if asked.scheme() == "https" {
            asked.set_path("");
            asked.set_query(None);
        }
        let asked: Vec<u16> = asked.as_str().encode_utf16().chain([0]).collect();
        let script: Option<Vec<u16>> = settings.script.as_ref().map(|script| script.encode_utf16().chain([0]).collect());
        // With both, Windows looks on the network first and then takes the script at the address.
        let mut options = WINHTTP_AUTOPROXY_OPTIONS::default();
        if settings.detect {
            options.dwFlags |= WINHTTP_AUTOPROXY_AUTO_DETECT;
            options.dwAutoDetectFlags = WINHTTP_AUTO_DETECT_TYPE_DHCP | WINHTTP_AUTO_DETECT_TYPE_DNS_A;
        }
        if let Some(script) = &script {
            options.dwFlags |= WINHTTP_AUTOPROXY_CONFIG_URL;
            options.lpszAutoConfigUrl = script.as_ptr();
        }
        // SAFETY: every string passed ends in a zero and outlives the calls, the session is never closed, and each string
        // in the answer is ours to free, once.
        unsafe {
            let session = *SESSION.get_or_init(|| WinHttpOpen(std::ptr::null(), WINHTTP_ACCESS_TYPE_NO_PROXY, std::ptr::null(), std::ptr::null(), 0) as usize);
            if session == 0 {
                return Err(GetLastError());
            }
            let mut answer = WINHTTP_PROXY_INFO::default();
            // A script whose server wants a sign-in is one that cannot be run: whoever runs the network can name that
            // server, and WinHTTP would sign in to it as the person (fAutoLogonIfChallenged, left off).
            if WinHttpGetProxyForUrl(session as _, asked.as_ptr(), &mut options, &mut answer) == 0 {
                return Err(GetLastError());
            }
            let proxies = taken(answer.lpszProxy);
            taken(answer.lpszProxyBypass);
            Ok(proxies.filter(|_| answer.dwAccessType == WINHTTP_ACCESS_TYPE_NAMED_PROXY))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(address: &str) -> Url {
        address.parse().unwrap()
    }

    fn by_address(proxy: &str, straight_out: &str) -> Settings {
        Settings { proxy: Some(proxy.into()), straight_out: Some(straight_out.into()), ..Settings::default() }
    }

    /// The proxy for `address` where no script is asked.
    fn without_script(address: &str, settings: &Settings) -> Option<String> {
        choose(&url(address), settings, || -> Result<_, ()> { panic!("no script is set, and one was run") }).map(String::from)
    }

    #[test]
    fn the_scripts_answer_counts_and_the_proxy_set_by_address_only_when_there_is_none() {
        let releases = url("https://releases.example.com/latest.json");
        for script in [Settings { detect: true, ..by_address("fixed:80", "") }, Settings { script: Some("http://wpad/proxy.pac".into()), ..by_address("fixed:80", "*.example.com") }] {
            let chosen = |answer: Result<Option<&str>, ()>| choose(&releases, &script, || answer.map(|list| list.map(String::from))).map(String::from);
            assert_eq!(chosen(Ok(Some("first:8080;second:8080"))).as_deref(), Some("http://first:8080/"));
            assert_eq!(chosen(Ok(None)), None);
        }
        let detect = Settings { detect: true, ..by_address("fixed:3128", "") };
        assert_eq!(choose(&releases, &detect, || Err(())).map(String::from).as_deref(), Some("http://fixed:3128/"));
        assert_eq!(choose(&releases, &Settings { detect: true, ..Settings::default() }, || Err(())), None);
        assert_eq!(without_script("https://releases.example.com/", &Settings::default()), None);
    }

    #[test]
    fn the_first_proxy_that_serves_the_address_is_taken_from_windows_list() {
        let each = by_address("http=plain:80;https=secure:8443;socks=old:1080", "");
        assert_eq!(without_script("http://example.com/", &each).as_deref(), Some("http://plain/"));
        assert_eq!(without_script("https://example.com/", &each).as_deref(), Some("http://secure:8443/"));
        assert_eq!(without_script("ftp://example.com/", &each), None);
        for (list, proxy) in [
            ("proxy.example.com", Some("http://proxy.example.com/")),
            ("http://proxy:8080 other:8080", Some("http://proxy:8080/")),
            ("https=https://proxy:8443", Some("https://proxy:8443/")),
            ("socks=old:1080", None),
            ("socks5://old:1080;proxy:8080", Some("http://proxy:8080/")),
            ("DIRECT;proxy:8080", None),
            ("http=plain:80", None),
            ("", None),
        ] {
            assert_eq!(without_script("https://example.com/", &by_address(list, "")).as_deref(), proxy, "{list}");
        }
    }

    #[test]
    fn the_addresses_on_the_list_go_straight_out() {
        for (list, address, straight_out) in [
            ("*.example.com;<local>", "https://releases.example.com/", true),
            ("*.example.com;<local>", "https://example.com/", false),
            ("*.example.com;<local>", "https://intranet/", true),
            ("*.example.com", "https://intranet/", false),
            ("*.EXAMPLE.com", "https://releases.example.com/", true),
            ("10.*", "http://10.1.2.3/", true),
            ("10.*", "http://110.1.2.3/", false),
            ("rel*.example.*", "https://releases.example.com/", true),
            ("example.com", "https://example.com.evil.example/", false),
            ("https://example.com", "http://example.com/", false),
            ("example.com:8443", "https://example.com:8443/", true),
            ("example.com:8443", "https://example.com/", false),
        ] {
            assert_eq!(without_script(address, &by_address("proxy:8080", list)).is_none(), straight_out, "{address} with {list}");
        }
    }

    #[test]
    fn this_computers_own_addresses_go_straight_out_unless_the_settings_say_otherwise() {
        for address in ["http://localhost:3000/", "http://app.localhost/", "http://127.0.0.1:8080/", "http://[::1]/"] {
            assert_eq!(without_script(address, &Settings { detect: true, ..by_address("proxy:8080", "") }), None, "{address}");
            assert!(without_script(address, &by_address("proxy:8080", "<-loopback>")).is_some(), "{address}");
        }
        assert!(without_script("http://127.example.com/", &by_address("proxy:8080", "")).is_some());
    }
}
