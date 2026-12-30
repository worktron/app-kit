import Foundation
@preconcurrency import Sparkle

/// What the engine asks of Sparkle's updater: SPUUpdater in an app, a stand-in in the tests, which call the driver's and
/// the delegate's methods below in the order Sparkle 2.10.1 does.
@MainActor
protocol SparkleChecks: AnyObject {
    var canCheckForUpdates: Bool { get }
    func checkForUpdates()
    func checkForUpdatesInBackground()
}

extension SPUUpdater: SparkleChecks {}

/// Sparkle asking the feed for `Updates`, with no window of its own: it is the user driver too, and every one of a
/// driver's calls is turned into where the update stands, which the menu item says.
///
/// A quiet check runs through Sparkle's automatic driver, which downloads a newer build without a word and hands over
/// the block that installs it now (`updater(_:willInstallUpdateOnQuit:immediateInstallationBlock:)`); Sparkle also puts
/// it in place when the app quits. That driver is only used while `SUAllowsAutomaticUpdates` is on, so the release writes
/// it into Info.plist, with `SUEnableAutomaticChecks` off so Sparkle schedules nothing of its own and never asks
/// permission to check. Check for Updates… runs Sparkle's user-initiated check, whose answer comes to the driver's calls
/// below. A newer build that check finds is not downloaded yet, and Sparkle opens no other check until it is answered, so it
/// is dismissed at once and a quiet check downloads it, while "Update to <version>" is on offer; an update that needs a
/// password is downloaded the same way and then shown by Sparkle, whose reply block waits for the person to choose it,
/// since answering brings up the prompt. While a downloaded build is on offer Sparkle's session stays open and later quiet
/// checks find nothing to do: that build goes in at quit, and the app it opens looks for a newer one.
@MainActor
final class SparkleEngine: NSObject, UpdateEngine {
    private weak var updates: Updates?
    private var updater: (any SparkleChecks)?
    /// The person chose Check for Updates… while a quiet check ran.
    private var personWaiting = false
    /// The session running is a check the person asked for; Sparkle ends a quiet one the same way.
    private var personSession = false
    /// A quiet check starts when the person's check ends, to download the version it found.
    private var downloadsNext = false
    /// Installs the version the quiet check running has ready, each time it is called.
    private var quietInstall: (() -> Void)?

    init(updates: Updates, updater: (any SparkleChecks)? = nil) {
        self.updates = updates
        self.updater = updater
    }

    /// Sparkle started for the app in `bundle`, or nil with the reason logged.
    static func started(bundle: Bundle, updates: Updates) -> SparkleEngine? {
        let engine = SparkleEngine(updates: updates)
        let updater = SPUUpdater(hostBundle: bundle, applicationBundle: bundle, userDriver: engine, delegate: engine)
        do {
            try updater.start()
        } catch {
            updates.failed("Sparkle did not start: \(error.localizedDescription)")
            return nil
        }
        updater.automaticallyChecksForUpdates = false
        updater.automaticallyDownloadsUpdates = true
        engine.updater = updater
        return engine
    }

    func checkQuietly() {
        updater?.checkForUpdatesInBackground()
    }

    /// Sparkle takes no check from the person while its own quiet one runs, so the person's waits: the quiet check's
    /// answer is theirs if it comes, and if the quiet check ends without one, theirs runs then.
    func checkNow() {
        guard let updater else { return }
        if updater.canCheckForUpdates {
            updater.checkForUpdates()
        } else {
            personWaiting = true
        }
    }

    /// The quiet check gave an answer, which is the waiting person's too.
    private func answered() {
        personWaiting = false
    }
}

extension SparkleEngine: SPUUpdaterDelegate {
    func updater(_ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem, immediateInstallationBlock immediateInstallHandler: @escaping () -> Void) -> Bool {
        answered()
        quietInstall = immediateInstallHandler
        updates?.found(version: item.displayVersionString, install: immediateInstallHandler)
        return true
    }

    /// Sparkle is about to ask the app to quit, said once a session however often it asks. A quiet check's update has no
    /// other word of it; one Sparkle showed comes to `showInstallingUpdate` below, with its own block for asking again.
    func updaterWillRelaunchApplication(_ updater: SPUUpdater) {
        guard let quietInstall else { return }
        updates?.askingToQuit(again: quietInstall)
    }

    func updaterDidNotFindUpdate(_ updater: SPUUpdater) {
        answered()
        updates?.notFound()
    }

    /// The end of a quiet check, with its error if it failed; a check the person asked for answers through the driver's
    /// calls instead. Two things learned running the fixture (e2e/install.ts), which neither Sparkle's documentation nor
    /// its log makes plain: Sparkle installs a build whose code signature differs from the installed copy's, only logging
    /// it, since the update key's signature is what it trusts; and it finds the running copy through LaunchServices, so a
    /// copy started by running its program file is taken for one that has quit, and Sparkle installs over it at once,
    /// with no offer, ending the check with no error.
    func updater(_ updater: SPUUpdater, didFinishUpdateCycleFor updateCheck: SPUUpdateCheck, error: (any Error)?) {
        if updateCheck == .updates, downloadsNext {
            downloadsNext = false
            // On the next turn, as below. A quiet check that began by itself meanwhile downloads it just as well.
            DispatchQueue.main.async { [weak self] in self?.checkQuietly() }
        }
        guard updateCheck == .updatesInBackground else { return }
        quietInstall = nil
        if let error = error as NSError?, !(error.domain == SUSparkleErrorDomain && error.code == Int(SUError.noUpdateError.rawValue)) {
            answered()
            updates?.failed(error.localizedDescription)
        }
        guard personWaiting else {
            updates?.ended()
            return
        }
        personWaiting = false
        // Sparkle ends the session after telling the delegate, so the person's check starts on the next turn.
        DispatchQueue.main.async { [weak self] in
            guard let self, let updater = self.updater else { return }
            if updater.canCheckForUpdates {
                updater.checkForUpdates()
            } else {
                self.updates?.failed("Sparkle was still busy after its quiet check ended")
            }
        }
    }
}

extension SparkleEngine: SPUUserDriver {
    func show(_ request: SPUUpdatePermissionRequest, reply: @escaping (SUUpdatePermissionResponse) -> Void) {
        reply(SUUpdatePermissionResponse(automaticUpdateChecks: false, sendSystemProfile: false))
    }

    func showUserInitiatedUpdateCheck(cancellation: @escaping () -> Void) {
        personSession = true
        updates?.checkStarted()
    }

    func showUpdateFound(with appcastItem: SUAppcastItem, state: SPUUserUpdateState, reply: @escaping (SPUUserUpdateChoice) -> Void) {
        // Said here too, since Sparkle skips `showUserInitiatedUpdateCheck` when it goes on with a version downloaded earlier.
        personSession = state.userInitiated
        if state.userInitiated && state.stage == .notDownloaded {
            downloadsNext = true
            updates?.found(version: appcastItem.displayVersionString, install: nil)
            reply(.dismiss)
        } else {
            updates?.found(version: appcastItem.displayVersionString) { reply(.install) }
        }
    }

    func showUpdateReleaseNotes(with downloadData: SPUDownloadData) {}

    func showUpdateReleaseNotesFailedToDownloadWithError(_ error: any Error) {}

    func showUpdateNotFoundWithError(_ error: any Error, acknowledgement: @escaping () -> Void) {
        updates?.notFound()
        acknowledgement()
    }

    func showUpdaterError(_ error: any Error, acknowledgement: @escaping () -> Void) {
        updates?.failed(error.localizedDescription)
        acknowledgement()
    }

    func showDownloadInitiated(cancellation: @escaping () -> Void) {}

    func showDownloadDidReceiveExpectedContentLength(_ expectedContentLength: UInt64) {}

    func showDownloadDidReceiveData(ofLength length: UInt64) {}

    func showDownloadDidStartExtractingUpdate() {}

    func showExtractionReceivedProgress(_ progress: Double) {}

    func showReady(toInstallAndRelaunch reply: @escaping (SPUUserUpdateChoice) -> Void) {
        // Only reached once the person chose to install, so it goes in now.
        reply(.install)
    }

    func showInstallingUpdate(withApplicationTerminated applicationTerminated: Bool, retryTerminatingApplication: @escaping () -> Void) {
        guard !applicationTerminated else { return }
        updates?.askingToQuit(again: retryTerminatingApplication)
    }

    func showUpdateInstalledAndRelaunched(_ relaunched: Bool, acknowledgement: @escaping () -> Void) {
        acknowledgement()
    }

    func dismissUpdateInstallation() {
        // Only a check the person asked for goes back to Check for Updates… here: a quiet one ending says nothing, and
        // must not take back a check the person is waiting on.
        guard personSession else { return }
        personSession = false
        // The version found is still on offer, and the next check downloads it.
        guard !downloadsNext else { return }
        updates?.ended()
    }
}
