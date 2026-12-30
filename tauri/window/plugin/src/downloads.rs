//! Downloads on the Mac. A link the page marks `download`, or a file WebKit cannot show, is saved to the Downloads
//! folder under the name the site suggests, numbered "name (1).ext" when that name is taken, and once it has arrived
//! the window asks Finder to select it. It never opens it: a file from the site can come from anyone.
//!
//! wry cancels every download in a window with no download handler, so without this a Download link did nothing. wry
//! picks the destination, which `Requested` keeps, and passes no path to `Finished`, even on success, so the
//! destination is remembered at `Requested` by the download's address and taken at `Finished`. Of two copies of one
//! address under way at once, wry does not say which ended, so the one that arrived is told by the mark macOS keeps on
//! its file. Each step is logged by host only, never a path, query or file name.

use crate::links::loggable;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Url;

/// The downloads of one address: how many are under way, and where each not yet selected was saved, oldest first. One
/// that failed stays among them until the rest have ended, since nothing says which it was.
#[derive(Default)]
struct Waiting {
    under_way: usize,
    destinations: Vec<PathBuf>,
}

impl Waiting {
    /// Takes the destination of the copy that has arrived: the only one there is, or the oldest that is whole. None when
    /// neither says which it is.
    fn arrived(&mut self) -> Option<PathBuf> {
        let arrived = if self.destinations.len() == 1 { 0 } else { self.destinations.iter().position(|path| is_whole(path))? };
        Some(self.destinations.remove(arrived))
    }
}

/// The mark macOS puts on every file a web view downloads, and the flag in it that stands until the file is whole.
const QUARANTINE: &std::ffi::CStr = c"com.apple.quarantine";
const STILL_DOWNLOADING: u32 = 0x0004;

/// Whether the download saved at `path` came whole, from its mark, such as "0083;6b3582ff;com.apple.WebKit.Networking;":
/// one under way reads 0087, and so does one that failed.
fn is_whole(path: &Path) -> bool {
    use std::ffi::{c_char, c_int, c_void, CString};
    use std::os::unix::ffi::OsStrExt;
    extern "C" {
        fn getxattr(path: *const c_char, name: *const c_char, value: *mut c_void, size: usize, position: u32, options: c_int) -> isize;
    }
    let Ok(path) = CString::new(path.as_os_str().as_bytes()) else { return false };
    let mut mark = [0u8; 256];
    let length = unsafe { getxattr(path.as_ptr(), QUARANTINE.as_ptr(), mark.as_mut_ptr().cast(), mark.len(), 0, 0) };
    let flags = usize::try_from(length).ok().and_then(|length| std::str::from_utf8(&mark[..length]).ok()).and_then(|mark| mark.split(';').next());
    flags.and_then(|flags| u32::from_str_radix(flags, 16).ok()).is_some_and(|flags| flags & STILL_DOWNLOADING == 0)
}

/// The downloads under way in one window, and what is done with each once it has arrived.
pub(crate) struct Downloads {
    waiting: Mutex<HashMap<String, Waiting>>,
    reveal: Box<dyn Fn(&Path) + Send + Sync>,
}

impl Downloads {
    pub(crate) fn new(reveal: impl Fn(&Path) + Send + Sync + 'static) -> Self {
        Downloads { waiting: Mutex::default(), reveal: Box::new(reveal) }
    }

    /// A download has started: it goes where wry put it, which is remembered for when it finishes.
    pub(crate) fn requested(&self, url: &Url, destination: &Path) -> bool {
        log::info!("downloading a file from {} to the Downloads folder", loggable(url));
        let mut waiting = self.waiting.lock().unwrap();
        let same_address = waiting.entry(url.as_str().to_owned()).or_default();
        same_address.under_way += 1;
        same_address.destinations.push(destination.to_owned());
        true
    }

    /// A download has ended: one that arrived is selected in Finder, one that failed is forgotten.
    pub(crate) fn finished(&self, url: &Url, success: bool) {
        let destination = {
            let mut waiting = self.waiting.lock().unwrap();
            let destination = waiting.get_mut(url.as_str()).and_then(|same_address| {
                same_address.under_way -= 1;
                if success { same_address.arrived() } else { None }
            });
            if waiting.get(url.as_str()).is_some_and(|same_address| same_address.under_way == 0) {
                waiting.remove(url.as_str());
            }
            destination
        };
        match (success, destination) {
            (true, Some(destination)) => {
                log::info!("downloaded a file from {} to the Downloads folder, selecting it in Finder", loggable(url));
                (self.reveal)(&destination);
            }
            (true, None) => log::warn!("a download from {} finished, but not which file it was: it never started here, or no copy of it is marked whole, so Finder is not asked", loggable(url)),
            (false, _) => log::warn!("a download from {} failed, so nothing was saved", loggable(url)),
        }
    }
}

/// Selects `path` in a Finder window, bringing Finder forward, as Safari's downloads do. It never opens the file.
pub(crate) fn select_in_finder(path: &Path) {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSArray, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    NSWorkspace::sharedWorkspace().activateFileViewerSelectingURLs(&NSArray::from_retained_slice(&[url]));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Folder;
    use std::sync::Arc;

    fn recorded() -> (Downloads, Arc<Mutex<Vec<PathBuf>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = seen.clone();
        (Downloads::new(move |path| record.lock().unwrap().push(path.to_owned())), seen)
    }

    fn url(s: &str) -> Url {
        s.parse().unwrap()
    }

    #[test]
    fn a_finished_download_is_selected_where_it_was_saved() {
        let (downloads, seen) = recorded();
        let file = url("https://app.example.com/documents/7/file?token=abc");
        assert!(downloads.requested(&file, Path::new("/Downloads/Exhibit A.pdf")));
        assert!(seen.lock().unwrap().is_empty(), "nothing is selected before it has arrived");
        downloads.finished(&file, true);
        assert_eq!(*seen.lock().unwrap(), [PathBuf::from("/Downloads/Exhibit A.pdf")]);
        assert!(downloads.waiting.lock().unwrap().is_empty(), "nothing is kept once it has finished");
    }

    #[test]
    fn a_failed_download_is_forgotten_and_never_selected() {
        let (downloads, seen) = recorded();
        let file = url("https://app.example.com/documents/7/file");
        downloads.requested(&file, Path::new("/Downloads/Exhibit A.pdf"));
        downloads.finished(&file, false);
        assert!(seen.lock().unwrap().is_empty());
        assert!(downloads.waiting.lock().unwrap().is_empty());
    }

    /// Writes `content` to `path` with the mark WebKit leaves on a download: under way or failed, or whole.
    fn saved(path: &Path, content: &str, whole: bool) {
        use std::ffi::{c_char, c_int, c_void, CString};
        use std::os::unix::ffi::OsStrExt;
        extern "C" {
            fn setxattr(path: *const c_char, name: *const c_char, value: *const c_void, size: usize, position: u32, options: c_int) -> c_int;
        }
        std::fs::write(path, content).unwrap();
        let path = CString::new(path.as_os_str().as_bytes()).unwrap();
        // As read from real downloads on macOS 27.2.
        let mark = if whole { "0083;6b3582ff;com.apple.WebKit.Networking;" } else { "0087;6b3582ff;com.apple.WebKit.Networking;" };
        assert_eq!(unsafe { setxattr(path.as_ptr(), QUARANTINE.as_ptr(), mark.as_ptr().cast(), mark.len(), 0, 0) }, 0);
    }

    /// Two copies of one file under way in `folder`, which wry numbers "Exhibit A.pdf" and "Exhibit A (1).pdf".
    fn two_copies(downloads: &Downloads, file: &Url, folder: &Folder) -> (PathBuf, PathBuf) {
        let (first, second) = (folder.0.join("Exhibit A.pdf"), folder.0.join("Exhibit A (1).pdf"));
        for copy in [&first, &second] {
            downloads.requested(file, copy);
            saved(copy, "half of it", false);
        }
        (first, second)
    }

    #[test]
    fn the_same_file_downloaded_twice_selects_each_copy_in_turn() {
        let folder = Folder::new("downloads-in-turn");
        let (downloads, seen) = recorded();
        let file = url("https://app.example.com/documents/7/file");
        let other = url("https://app.example.com/documents/8/file");
        let (first, second) = two_copies(&downloads, &file, &folder);
        downloads.requested(&other, Path::new("/Downloads/Exhibit B.pdf"));
        saved(&first, "half of it, and the rest", true);
        downloads.finished(&file, true);
        downloads.finished(&other, true);
        saved(&second, "half of it, and the rest", true);
        downloads.finished(&file, true);
        assert_eq!(*seen.lock().unwrap(), [first, PathBuf::from("/Downloads/Exhibit B.pdf"), second]);
        assert!(downloads.waiting.lock().unwrap().is_empty(), "nothing is kept once all have finished");
    }

    // A server can make the file anew for each request, so the copy that arrives can be the shorter one.
    #[test]
    fn of_two_copies_that_end_out_of_order_each_is_selected_as_it_arrives() {
        let folder = Folder::new("downloads-out-of-order");
        let (downloads, seen) = recorded();
        let file = url("https://app.example.com/documents/7/file");
        let (first, second) = two_copies(&downloads, &file, &folder);
        saved(&second, "short", true);
        downloads.finished(&file, true);
        assert_eq!(seen.lock().unwrap().last(), Some(&second));
        saved(&first, "half of it, and the rest", true);
        downloads.finished(&file, true);
        assert_eq!(*seen.lock().unwrap(), [second, first]);
    }

    #[test]
    fn a_copy_that_failed_is_never_selected_in_place_of_the_one_that_arrived() {
        for left_behind in [true, false] {
            let folder = Folder::new("downloads-one-failed");
            let (downloads, seen) = recorded();
            let file = url("https://app.example.com/documents/7/file");
            let (first, second) = two_copies(&downloads, &file, &folder);
            if !left_behind {
                std::fs::remove_file(&first).unwrap();
            }
            downloads.finished(&file, false);
            saved(&second, "short", true);
            downloads.finished(&file, true);
            assert_eq!(*seen.lock().unwrap(), [second]);
            assert!(downloads.waiting.lock().unwrap().is_empty(), "nothing is kept once both have ended");
        }
    }

    #[test]
    fn of_two_copies_with_no_mark_to_tell_them_apart_none_is_selected() {
        let (downloads, seen) = recorded();
        let file = url("https://app.example.com/documents/7/file");
        downloads.requested(&file, Path::new("/Downloads/Exhibit A.pdf"));
        downloads.requested(&file, Path::new("/Downloads/Exhibit A (1).pdf"));
        downloads.finished(&file, true);
        assert_eq!(*seen.lock().unwrap(), Vec::<PathBuf>::new());
    }

    #[test]
    fn a_finish_with_no_start_selects_nothing() {
        let (downloads, seen) = recorded();
        downloads.finished(&url("https://app.example.com/documents/7/file"), true);
        assert!(seen.lock().unwrap().is_empty());
    }
}
