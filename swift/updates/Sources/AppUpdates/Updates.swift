import AppKit
import Observation

/// What asks the feed: Sparkle in an app (SparkleEngine.swift), a stand-in in the tests.
@MainActor
protocol UpdateEngine: AnyObject {
    /// A check nobody asked for: a newer build is downloaded without a word and then offered.
    func checkQuietly()
    /// Check for Updates… chosen: the answer is shown in place.
    func checkNow()
}

/// The app's updates, as practices' desktop app rule asks: a quiet check at launch and each time the app comes forward,
/// at most hourly and never while one runs or an update installs; a newer build found is downloaded and offered as
/// "Update to <version>", which installs it and restarts the app into it, and Sparkle also puts it in place when the app
/// next quits; and Check for Updates… shows its result in the menu item itself, in the Tauri apps' words (UpdateItem).
///
/// Only a build `app-kit mac release` made asks the feed: the release marks its builds with `AppKitMacRelease` in
/// Info.plist, so a build from a checkout never replaces itself with a release. Every decision goes to `log`, the app's
/// own log (`{ log.note("updates", $0) }` with MacApp's AppLog).
///
/// Keep one for as long as the app runs. Put `menuItem` in an AppKit menu, or show `item.title` with `choose()` as the
/// action in a menu bar panel's footer, and call `cameForward()` when the panel opens, since a menu bar app is not
/// always made active when it is.
@MainActor
@Observable
public final class Updates {
    /// The Info.plist key `app-kit mac release` sets on every build it makes.
    public static let releaseKey = "AppKitMacRelease"
    /// How long, at least, between quiet checks.
    public static let checkEvery: TimeInterval = 60 * 60

    /// Where the update stands, which the menu item says.
    public private(set) var item: UpdateItem

    /// The menu item, kept saying where the update stands; choosing it is `choose()`.
    @ObservationIgnored public let menuItem: NSMenuItem

    @ObservationIgnored private let name: String
    @ObservationIgnored private let version: String
    @ObservationIgnored private let log: (String) -> Void
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private var engine: UpdateEngine?
    /// Makes the engine at the first check; the public init sets Sparkle's once `self` exists.
    @ObservationIgnored private var makeEngine: () -> UpdateEngine?
    @ObservationIgnored private var lastQuietCheck: Date?
    /// Installs the update offered and restarts into it; nil while it is still downloading.
    @ObservationIgnored private var install: (() -> Void)?
    /// The update offered is ready and the app was asked to quit for it, so choosing it only asks again.
    @ObservationIgnored private var askedToQuit = false
    /// Whether the person chose Check for Updates… and is owed its answer in place.
    @ObservationIgnored private var asked = false
    @ObservationIgnored private let target = MenuTarget()
    @ObservationIgnored private var cameForwardObserver: NSObjectProtocol?

    /// The app's updates from the feed its Info.plist names (`SUFeedURL`, checked against `SUPublicEDKey`), for a build the
    /// release made; a quiet check starts on the next turn of the run loop.
    public convenience init(bundle: Bundle = .main, log: @escaping (String) -> Void) {
        let info = bundle.infoDictionary ?? [:]
        let released = Updates.isRelease(info)
        self.init(
            name: Updates.name(info),
            version: info["CFBundleShortVersionString"] as? String ?? "unknown",
            released: released,
            log: log,
            now: Date.init,
            makeEngine: { nil }
        )
        if released {
            makeEngine = { [weak self] in
                guard let self else { return nil }
                return SparkleEngine.started(bundle: bundle, updates: self)
            }
            cameForwardObserver = NotificationCenter.default.addObserver(
                forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
            ) { [weak self] _ in
                MainActor.assumeIsolated { self?.cameForward() }
            }
            Task { @MainActor [weak self] in self?.cameForward() }
        }
    }

    /// For the tests: the app's name and version, whether the release made this build, and the engine they stand in.
    init(name: String, version: String, released: Bool, log: @escaping (String) -> Void, now: @escaping () -> Date, makeEngine: @escaping () -> UpdateEngine?) {
        self.name = name
        self.version = version
        self.log = log
        self.now = now
        self.makeEngine = makeEngine
        item = released ? .check : .outsideApp
        menuItem = NSMenuItem(title: "", action: #selector(MenuTarget.chosen), keyEquivalent: "")
        menuItem.target = target
        target.onChoose = { [weak self] in self?.choose() }
        target.canChoose = { [weak self] in self?.item.isEnabled ?? false }
        show()
        if !released { log("this build was not made by app-kit mac release, so it never asks the feed") }
    }

    /// Whether `app-kit mac release` made the build whose Info.plist this is.
    public static func isRelease(_ info: [String: Any]) -> Bool {
        info[releaseKey] as? Bool == true
    }

    /// The name the item says, as Finder shows the app.
    static func name(_ info: [String: Any]) -> String {
        (info["CFBundleDisplayName"] as? String) ?? (info["CFBundleName"] as? String) ?? "This app"
    }

    /// The app came forward: a quiet check, unless one ran in the last hour, one is running, or an update is installing.
    public func cameForward() {
        switch item {
        case .outsideApp, .checking, .installing: return
        default: break
        }
        if let last = lastQuietCheck, now().timeIntervalSince(last) < Updates.checkEvery { return }
        guard let engine = currentEngine() else { return }
        lastQuietCheck = now()
        log("checking quietly")
        engine.checkQuietly()
    }

    /// The menu item chosen: installs the update offered, once it is downloaded if it is not yet, or checks and shows the
    /// answer in place.
    public func choose() {
        switch item {
        case let .ready(version):
            guard let install else {
                set(.installing(version: version))
                log("installing \(version) and restarting once it is downloaded, as chosen")
                return
            }
            if askedToQuit {
                log("asking the app to quit again to install \(version), as chosen")
                install()
                return
            }
            self.install = nil
            set(.installing(version: version))
            log("installing \(version) and restarting, as chosen")
            install()
        case .check, .upToDate, .checkFailed, .failed:
            guard let engine = currentEngine() else {
                set(.checkFailed)
                return
            }
            asked = true
            set(.checking)
            log("checking, as chosen")
            engine.checkNow()
        case .checking, .installing, .outsideApp:
            return
        }
    }

    private func currentEngine() -> UpdateEngine? {
        if engine == nil { engine = makeEngine() }
        return engine
    }

    // What the engine reports.

    /// Sparkle began a check the person asked for.
    func checkStarted() {
        if case .installing = item { return }
        set(.checking)
    }

    /// A newer build and how to install it, or no `install` when the person's check found it and a quiet check will
    /// download it: it is on offer meanwhile, and one chosen before its download is done installs as soon as it is.
    func found(version: String, install: (() -> Void)?) {
        asked = false
        askedToQuit = false
        if case .installing = item, let install {
            set(.installing(version: version))
            log("downloaded \(version), installing it and restarting, as chosen")
            install()
            return
        }
        self.install = install
        set(.ready(version: version))
        log(install == nil ? "found \(version), offering it while it downloads" : "found \(version), offering it")
    }

    /// The update chosen is ready to go in and the app is being asked to quit for it. Nothing says whether an app refuses,
    /// as one does whose person cancels to keep unsaved work, so the update goes back on offer now, and choosing it calls
    /// `again`; an app that does quit is gone before anyone can.
    func askingToQuit(again: @escaping () -> Void) {
        guard case let .installing(version) = item else { return }
        install = again
        askedToQuit = true
        set(.ready(version: version))
        log("asked the app to quit to install \(version), which stays on offer until it does")
    }

    /// The check found nothing newer. Sparkle says so twice for a check the person asked for (to the driver and the
    /// delegate), so only the first answer counts.
    func notFound() {
        let wasAsked = asked
        asked = false
        switch item {
        case .ready, .installing:
            // The check that was to download the version offered.
            failed("the feed has nothing newer than \(version) now")
            return
        default:
            break
        }
        if wasAsked {
            set(.upToDate(name: name, version: self.version))
            log("up to date at \(version)")
        } else if item == .checking {
            set(.check)
        } else if item == .check {
            log("a quiet check found nothing newer than \(version)")
        }
    }

    /// A check or an install failed, with Sparkle's reason.
    func failed(_ reason: String) {
        let wasAsked = asked
        asked = false
        switch item {
        case let .installing(version):
            set(.failed(version: version))
            log("could not update to \(version): \(reason)")
        case .checking where wasAsked:
            set(.checkFailed)
            log("could not check: \(reason)")
        case .checking:
            set(.check)
            log("a quiet check failed: \(reason)")
        case let .ready(version):
            // The session that held the offer is over, so what it handed over to install with does nothing now.
            install = nil
            set(.check)
            log("\(version) is no longer on offer, since it can no longer install: \(reason)")
        default:
            log("a quiet check failed: \(reason)")
        }
    }

    /// Sparkle ended its session with nothing more to show: a check with no answer, an offer that can no longer install,
    /// or an update chosen that will not, as when the person cancels the Mac's password prompt, which Sparkle reports in no other way.
    func ended() {
        asked = false
        switch item {
        case .checking:
            set(.check)
        case let .installing(version):
            set(.failed(version: version))
            log("did not update to \(version): it ended before it installed, as when the password prompt is canceled")
        case .ready:
            failed("its check ended")
        default:
            break
        }
    }

    private func set(_ next: UpdateItem) {
        item = next
        show()
    }

    private func show() {
        menuItem.title = item.title
        menuItem.isEnabled = item.isEnabled
    }
}

/// The menu item's target, since an NSMenuItem's action needs an Objective-C object.
@MainActor
private final class MenuTarget: NSObject, NSMenuItemValidation {
    var onChoose: () -> Void = {}
    var canChoose: () -> Bool = { true }

    @objc func chosen(_ sender: Any?) {
        onChoose()
    }

    /// Asked each time the menu opens, unless the app turned `autoenablesItems` off: a menu enables an item whose target
    /// answers its action, whatever `isEnabled` was set to, unless this says no.
    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        canChoose()
    }
}
