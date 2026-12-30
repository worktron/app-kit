import AppKit
import Sparkle
import Testing
@testable import AppUpdates

/// A stand-in for Sparkle's updater, which records what it was asked and has no feed, no installer and no app.
@MainActor
final class StandInSparkle: SparkleChecks {
    var canCheckForUpdates = true
    var asked = 0
    var quiet = 0
    func checkForUpdates() { asked += 1 }
    func checkForUpdatesInBackground() { quiet += 1 }
}

/// The engine between `Updates` and that stand-in, and Sparkle's calls to it, in the order Sparkle 2.10.1's drivers make
/// them (SPUUserInitiatedUpdateDriver, SPUUIBasedUpdateDriver, SPUAutomaticUpdateDriver and SPUUpdater in its source).
@MainActor
final class SparkleRun {
    let sparkle = StandInSparkle()
    let updates: Updates
    let engine: SparkleEngine
    var lines: [String] { log.lines }
    /// What the engine answered each time Sparkle offered it a version or said one was ready.
    var answers: [SPUUserUpdateChoice] = []

    /// How often the block Sparkle hands over with a downloaded version was called.
    var installs = 0

    private final class Log { var lines: [String] = [] }
    private let log: Log
    /// Sparkle's delegate calls name their updater; this one is never started, so it does nothing.
    private let named: SPUUpdater

    init() {
        let log = Log()
        self.log = log
        var made: SparkleEngine?
        updates = Updates(name: "Example", version: "1.2.0", released: true, log: { log.lines.append($0) }, now: Date.init, makeEngine: { made })
        engine = SparkleEngine(updates: updates, updater: sparkle)
        made = engine
        named = SPUUpdater(hostBundle: .main, applicationBundle: .main, userDriver: engine, delegate: nil)
    }

    /// Check for Updates… chosen, and Sparkle's word that its check began, which it does not give when it goes on with a
    /// version it downloaded earlier (`resumeUpdate:`).
    func personChecks(resuming: Bool = false) {
        updates.choose()
        if !resuming { engine.showUserInitiatedUpdateCheck(cancellation: {}) }
    }

    // Sparkle makes a feed's item and a found update's state itself and offers no way to; these fill them in as it does.
    private func item(_ version: String) -> SUAppcastItem {
        let item = SUAppcastItem.empty()
        item.setValue(version, forKey: "displayVersionString")
        return item
    }

    /// Sparkle found a version and waits for the engine's answer.
    func shows(_ version: String, _ stage: SPUUserUpdateStage, byPerson: Bool) {
        let state = (SPUUserUpdateState.self as NSObject.Type).init() as! SPUUserUpdateState
        state.setValue(stage.rawValue, forKey: "stage")
        state.setValue(byPerson, forKey: "userInitiated")
        engine.showUpdateFound(with: item(version), state: state) { self.answers.append($0) }
    }

    /// A quiet check has a version downloaded and ready, and Sparkle hands over the block that installs it.
    func downloads(_ version: String) {
        #expect(engine.updater(named, willInstallUpdateOnQuit: item(version)) { self.installs += 1 })
    }

    /// A quiet check found nothing newer, which Sparkle tells its delegate before it ends.
    func findsNothing() {
        (engine as SPUUpdaterDelegate).updaterDidNotFindUpdate?(named)
    }

    /// What the engine put off to the next turn of the run loop has run.
    func nextTurn() async {
        await withCheckedContinuation { done in DispatchQueue.main.async { done.resume() } }
    }

    /// Sparkle's word that it is about to ask the app to quit, which it gives once a session.
    func asksTheAppToQuit() {
        (engine as SPUUpdaterDelegate).updaterWillRelaunchApplication?(named)
    }

    /// The end of a session, as Sparkle tells its delegate.
    func ends(_ check: SPUUpdateCheck, _ error: SUError? = nil) {
        engine.updater(named, didFinishUpdateCycleFor: check, error: error.map { NSError(domain: SUSparkleErrorDomain, code: Int($0.rawValue)) })
    }
}

@MainActor
@Suite struct SparkleEngineTests {
    /// The Mac's password prompt canceled: Sparkle takes everything down without calling `showUpdaterError`
    /// (`_abortUpdateWithError:showErrorToUser:`, SUInstallationCanceledError).
    @Test func aCanceledPasswordPromptCanBeTriedAgain() {
        let run = SparkleRun()
        run.personChecks(resuming: true)
        run.shows("1.3.0", .downloaded, byPerson: true)
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        run.updates.choose()
        #expect(run.answers == [.install])
        #expect(run.updates.menuItem.title == "Updating to 1.3.0…")
        run.engine.dismissUpdateInstallation()
        run.ends(.updates, .installationCanceledError)
        #expect(run.updates.menuItem.title == "Could Not Update to 1.3.0, Try Again")
        run.updates.choose()
        #expect(run.sparkle.asked == 2)
    }

    /// A version the person's own check found, and never chosen: Sparkle has downloaded nothing when it shows one, and
    /// opens no other check until it is answered. The quiet check that follows downloads it and says it goes in at quit.
    @Test func anUpdateFoundByHandIsDownloadedToGoInAtQuit() async {
        let run = SparkleRun()
        run.personChecks()
        run.shows("1.3.0", .notDownloaded, byPerson: true)
        #expect(run.answers == [.dismiss])
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        run.engine.dismissUpdateInstallation()
        #expect(run.sparkle.quiet == 0)
        run.ends(.updates)
        await run.nextTurn()
        #expect(run.sparkle.quiet == 1)
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        run.downloads("1.3.0")
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        #expect(run.installs == 0)
        run.updates.choose()
        #expect(run.installs == 1)
        #expect(run.updates.menuItem.title == "Updating to 1.3.0…")
    }

    /// Chosen before its download is done, it goes in as soon as it is.
    @Test func anUpdateFoundByHandAndChosenGoesInOnceDownloaded() async {
        let run = SparkleRun()
        run.personChecks()
        run.shows("1.3.0", .notDownloaded, byPerson: true)
        run.updates.choose()
        run.engine.dismissUpdateInstallation()
        run.ends(.updates)
        await run.nextTurn()
        #expect(run.sparkle.quiet == 1)
        #expect(run.updates.menuItem.title == "Updating to 1.3.0…")
        #expect(run.installs == 0)
        run.downloads("1.3.0")
        #expect(run.installs == 1)
        #expect(run.updates.menuItem.title == "Updating to 1.3.0…")
    }

    /// Where installing needs a password, Sparkle's quiet check downloads the version and then shows it, since only
    /// choosing it may bring up the prompt.
    @Test func anUpdateFoundByHandThatNeedsAPasswordWaitsToBeChosen() async {
        for chosenEarly in [false, true] {
            let run = SparkleRun()
            run.personChecks()
            run.shows("1.3.0", .notDownloaded, byPerson: true)
            run.engine.dismissUpdateInstallation()
            run.ends(.updates)
            await run.nextTurn()
            if chosenEarly { run.updates.choose() }
            run.shows("1.3.0", .downloaded, byPerson: false)
            #expect(run.answers == (chosenEarly ? [.dismiss, .install] : [.dismiss]))
            if !chosenEarly { run.updates.choose() }
            #expect(run.answers == [.dismiss, .install])
            run.engine.dismissUpdateInstallation()
            run.ends(.updatesInBackground, .installationCanceledError)
            #expect(run.updates.menuItem.title == "Could Not Update to 1.3.0, Try Again")
        }
    }

    /// The download failing, the version gone from the feed, or the quiet check ending with no word: what was offered
    /// goes, or, once chosen, says it did not go in. Nothing is left waiting.
    @Test func anUpdateFoundByHandThatCannotBeDownloadedIsNotLeftWaiting() async {
        let ends: [(String, (SparkleRun) -> Void)] = [
            ("the download failed", { $0.ends(.updatesInBackground, .downloadError) }),
            ("the feed no longer has it", { $0.findsNothing(); $0.ends(.updatesInBackground, .noUpdateError) }),
            ("the check ended", { $0.ends(.updatesInBackground) }),
        ]
        for (why, end) in ends {
            for chosen in [false, true] {
                let run = SparkleRun()
                run.personChecks()
                run.shows("1.3.0", .notDownloaded, byPerson: true)
                run.engine.dismissUpdateInstallation()
                run.ends(.updates)
                await run.nextTurn()
                if chosen { run.updates.choose() }
                end(run)
                #expect(run.updates.menuItem.title == (chosen ? "Could Not Update to 1.3.0, Try Again" : "Check for Updates…"), "\(why), chosen: \(chosen)")
                run.updates.choose()
                #expect(run.sparkle.asked == 2, "\(why), chosen: \(chosen)")
            }
        }
    }

    /// A quiet check's update chosen, and the quit it asks for refused, as by a person keeping unsaved work. Sparkle says
    /// only that it is about to ask, the first time; the block it handed over asks again each time it is called.
    @Test func anUpdateIsOfferedAgainWhenTheAppDoesNotQuit() {
        let run = SparkleRun()
        run.updates.cameForward()
        run.downloads("1.3.0")
        run.updates.choose()
        #expect(run.installs == 1)
        #expect(run.updates.menuItem.title == "Updating to 1.3.0…")
        run.asksTheAppToQuit()
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        run.updates.choose()
        #expect(run.installs == 2)
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        run.updates.choose()
        #expect(run.installs == 3)
        run.ends(.updatesInBackground, .installationError)
        #expect(run.updates.menuItem.title == "Check for Updates…")
    }

    /// The same for an update Sparkle shows the person, whose session hands over a block of its own for asking again.
    @Test func anUpdateSparkleShowedIsOfferedAgainWhenTheAppDoesNotQuit() {
        let run = SparkleRun()
        run.personChecks(resuming: true)
        run.shows("1.3.0", .downloaded, byPerson: true)
        run.updates.choose()
        run.engine.showReady(toInstallAndRelaunch: { run.answers.append($0) })
        #expect(run.answers == [.install, .install])
        run.asksTheAppToQuit()
        #expect(run.updates.menuItem.title == "Updating to 1.3.0…")
        var askedAgain = 0
        run.engine.showInstallingUpdate(withApplicationTerminated: false) { askedAgain += 1 }
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        run.updates.choose()
        run.updates.choose()
        #expect(askedAgain == 2)
        #expect(run.answers == [.install, .install])
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
    }

    /// The installer helper gone while its update waits: Sparkle ends the quiet check with the error, and the block it
    /// handed over does nothing from then on.
    @Test func anOfferThatCanNoLongerInstallBecomesAFreshCheck() {
        let run = SparkleRun()
        run.updates.cameForward()
        run.downloads("1.3.0")
        #expect(run.updates.menuItem.title == "Update to 1.3.0")
        run.ends(.updatesInBackground, .installationError)
        #expect(run.updates.menuItem.title == "Check for Updates…")
        run.updates.choose()
        #expect(run.installs == 0)
        #expect(run.sparkle.asked == 1)
        #expect(run.updates.menuItem.title == "Checking for Updates…")
    }
}
