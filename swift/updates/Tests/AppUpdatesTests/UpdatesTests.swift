import AppKit
import Testing
@testable import AppUpdates

/// A stand-in for Sparkle that records what was asked.
@MainActor
final class StandInEngine: UpdateEngine {
    var quiet = 0
    var asked = 0
    func checkQuietly() { quiet += 1 }
    func checkNow() { asked += 1 }
}

@MainActor
final class Clock {
    var now = Date(timeIntervalSince1970: 1_800_000_000)
}

@MainActor
func made(released: Bool = true) -> (Updates, StandInEngine, Clock, () -> [String]) {
    let engine = StandInEngine()
    let clock = Clock()
    var lines: [String] = []
    let updates = Updates(name: "Example", version: "1.2.0", released: released, log: { lines.append($0) }, now: { clock.now }, makeEngine: { engine })
    return (updates, engine, clock, { lines })
}

@MainActor
@Suite struct UpdatesTests {
    @Test func aBuildTheReleaseDidNotMakeNeverAsks() {
        let (updates, engine, _, lines) = made(released: false)
        #expect(updates.item == .outsideApp)
        #expect(updates.menuItem.title == "Updates Only in the Installed App")
        #expect(!updates.menuItem.isEnabled)
        updates.cameForward()
        updates.choose()
        #expect(engine.quiet == 0 && engine.asked == 0)
        #expect(lines().contains { $0.contains("never asks the feed") })
    }

    /// A menu that enables its own items, as every AppKit menu does unless told not to, asks the item's target each time
    /// it opens, and `update()` asks as opening does.
    @Test func anOpenMenuGreysTheItemOutWhenItCannotBeChosen() {
        // Without an app object a menu disables every item. This one is background-only and never runs, so nothing shows.
        NSApplication.shared.setActivationPolicy(.prohibited)
        func opened(_ updates: Updates) -> Bool {
            let menu = NSMenu()
            menu.addItem(updates.menuItem)
            #expect(menu.autoenablesItems)
            menu.update()
            defer { menu.removeAllItems() }
            return updates.menuItem.isEnabled
        }
        #expect(!opened(made(released: false).0))
        let (updates, _, _, _) = made()
        #expect(opened(updates))
        updates.choose()
        #expect(updates.item == .checking)
        #expect(!opened(updates))
        updates.found(version: "1.3.0") {}
        #expect(opened(updates))
        updates.choose()
        #expect(updates.item == .installing(version: "1.3.0"))
        #expect(!opened(updates))
    }

    @Test func theReleaseMarkIsInfoPlistsBoolean() {
        #expect(Updates.isRelease([Updates.releaseKey: true]))
        #expect(!Updates.isRelease([Updates.releaseKey: false]))
        #expect(!Updates.isRelease([:]))
        #expect(!Updates.isRelease([Updates.releaseKey: "YES"]))
    }

    @Test func comingForwardChecksQuietlyAtMostHourly() {
        let (updates, engine, clock, _) = made()
        updates.cameForward()
        #expect(engine.quiet == 1)
        clock.now += 59 * 60
        updates.cameForward()
        #expect(engine.quiet == 1)
        clock.now += 60
        updates.cameForward()
        #expect(engine.quiet == 2)
        #expect(updates.item == .check)
    }

    @Test func noQuietCheckWhileCheckingOrInstalling() {
        let (updates, engine, clock, _) = made()
        updates.choose()
        #expect(updates.item == .checking)
        updates.cameForward()
        #expect(engine.quiet == 0)
        var installed = 0
        updates.found(version: "1.3.0") { installed += 1 }
        updates.choose()
        #expect(updates.item == .installing(version: "1.3.0"))
        clock.now += 2 * 60 * 60
        updates.cameForward()
        #expect(engine.quiet == 0)
        #expect(installed == 1)
    }

    @Test func checkForUpdatesShowsUpToDateInPlace() {
        let (updates, engine, _, _) = made()
        #expect(updates.menuItem.title == "Check for Updates…")
        updates.choose()
        #expect(engine.asked == 1)
        #expect(updates.menuItem.title == "Checking for Updates…")
        #expect(!updates.menuItem.isEnabled)
        updates.notFound()
        #expect(updates.menuItem.title == "Example 1.2.0 Is Up to Date")
        #expect(updates.menuItem.isEnabled)
        // Sparkle's second word on the same check changes nothing.
        updates.notFound()
        #expect(updates.menuItem.title == "Example 1.2.0 Is Up to Date")
        updates.choose()
        #expect(engine.asked == 2)
    }

    @Test func aQuietCheckThatFindsNothingSaysNothing() {
        let (updates, _, _, lines) = made()
        updates.cameForward()
        updates.notFound()
        #expect(updates.item == .check)
        #expect(lines().contains("a quiet check found nothing newer than 1.2.0"))
        updates.failed("offline")
        #expect(updates.item == .check)
    }

    /// An app may act on a line as it is logged; the state is settled first, so choosing then is not undone.
    @Test func choosingFromTheLogIsNotUndone() {
        let engine = StandInEngine()
        var updates: Updates!
        updates = Updates(name: "Example", version: "1.2.0", released: true, log: { line in
            if line.hasPrefix("a quiet check found nothing") { updates.choose() }
        }, now: Date.init, makeEngine: { engine })
        updates.cameForward()
        updates.notFound()
        #expect(updates.item == .checking)
        updates.notFound()
        #expect(updates.item == .upToDate(name: "Example", version: "1.2.0"))
    }

    @Test func aFailedCheckAsksToTryAgain() {
        let (updates, engine, _, lines) = made()
        updates.choose()
        updates.failed("the feed did not answer")
        #expect(updates.menuItem.title == "Could Not Check for Updates, Try Again")
        #expect(lines().contains("could not check: the feed did not answer"))
        updates.choose()
        #expect(engine.asked == 2)
    }

    @Test func anUpdateFoundIsOfferedAndInstalledOnlyWhenChosen() {
        let (updates, _, _, _) = made()
        var installed = 0
        updates.cameForward()
        updates.found(version: "1.3.0") { installed += 1 }
        #expect(updates.menuItem.title == "Update to 1.3.0")
        #expect(installed == 0)
        updates.choose()
        #expect(installed == 1)
        #expect(updates.menuItem.title == "Updating to 1.3.0…")
        #expect(!updates.menuItem.isEnabled)
        updates.choose()
        #expect(installed == 1)
    }

    @Test func aLaterReleaseTakesThePlaceOfTheOneFound() {
        let (updates, _, clock, _) = made()
        var installedWith: [String] = []
        updates.found(version: "1.3.0") { installedWith.append("1.3.0") }
        clock.now += 2 * 60 * 60
        updates.cameForward()
        updates.found(version: "1.4.0") { installedWith.append("1.4.0") }
        updates.choose()
        #expect(installedWith == ["1.4.0"])
    }

    @Test func aFailedInstallAsksToTryAgain() {
        let (updates, engine, _, _) = made()
        updates.found(version: "1.3.0") {}
        updates.choose()
        updates.failed("the archive did not unpack")
        #expect(updates.menuItem.title == "Could Not Update to 1.3.0, Try Again")
        updates.choose()
        #expect(engine.asked == 1)
        #expect(updates.item == .checking)
    }

    @Test func aSessionEndedWhileCheckingGoesBack() {
        let (updates, _, _, _) = made()
        updates.choose()
        updates.ended()
        #expect(updates.item == .check)
    }

    @Test func noEngineSaysTheCheckFailed() {
        let updates = Updates(name: "Example", version: "1.2.0", released: true, log: { _ in }, now: Date.init, makeEngine: { nil })
        updates.choose()
        #expect(updates.item == .checkFailed)
    }
}
