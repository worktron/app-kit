//! What the plugin keeps between launches: small files in the app's data folder, each one fact.

use std::path::Path;

/// Writes `contents` to `name` in `folder`, under another name first and renamed into place, so no launch reads half
/// of one.
pub(crate) fn write_whole(folder: &Path, name: &str, contents: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(folder)?;
    let writing = folder.join(format!("{name}.writing"));
    std::fs::write(&writing, contents)?;
    std::fs::rename(&writing, folder.join(name))
}
