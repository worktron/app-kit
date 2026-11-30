/// Where the app's update stands, and the words its menu item says for each, which are the Tauri apps' words
/// (tauri/window/plugin/src/updates.rs, `update_item_text`), so every app on the kit says the same; test/swift-update-words.test.ts
/// holds the two equal.
public enum UpdateItem: Equatable, Sendable {
    /// Before anyone has asked, and after a quiet check that found nothing.
    case check
    case checking
    case upToDate(name: String, version: String)
    case checkFailed
    /// A newer build is downloaded, or found, and choosing the item installs it and restarts into it.
    case ready(version: String)
    case installing(version: String)
    case failed(version: String)
    /// A build the release did not make, such as one from a checkout, which never asks the feed.
    case outsideApp

    /// The menu item's words.
    public var title: String {
        switch self {
        case .check: "Check for Updates…"
        case .checking: "Checking for Updates…"
        case let .upToDate(name, version): "\(name) \(version) Is Up to Date"
        case .checkFailed: "Could Not Check for Updates, Try Again"
        case let .ready(version): "Update to \(version)"
        case let .installing(version): "Updating to \(version)…"
        case let .failed(version): "Could Not Update to \(version), Try Again"
        case .outsideApp: "Updates Only in the Installed App"
        }
    }

    /// Whether the item can be chosen: not while it is checking or installing, and never outside the installed app.
    public var isEnabled: Bool {
        switch self {
        case .checking, .installing, .outsideApp: false
        default: true
        }
    }
}
