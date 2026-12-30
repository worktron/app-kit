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

    /// Check for Updates… chosen, and Sparkle's word that its check began.
    func personChecks() {
        updates.choose()
        engine.showUserInitiatedUpdateCheck(cancellation: {})
    }

    func shows(_ version: String, _ stage: SPUUserUpdateStage, byPerson: Bool) {
        // Sparkle makes both of these itself and offers no way to; they are filled in as it fills them.
        let item = SUAppcastItem.empty()
        item.setValue(version, forKey: "displayVersionString")
        let state = (SPUUserUpdateState.self as NSObject.Type).init() as! SPUUserUpdateState
        state.setValue(stage.rawValue, forKey: "stage")
        state.setValue(byPerson, forKey: "userInitiated")
        engine.showUpdateFound(with: item, state: state) { self.answers.append($0) }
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
        run.personChecks()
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
}
