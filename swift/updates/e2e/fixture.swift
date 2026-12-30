// The app install.ts releases and updates: a background-only app (LSBackgroundOnly, no window, no Dock icon, never
// frontmost) on the kit's updates piece. Each launch writes `launched-<version>` beside its bundle. The first copy takes
// the update its quiet check finds as soon as it is offered and refuses the quit Sparkle asks for, once, as an app with
// unsaved work may: it writes the item's words then as `refused` and chooses the item again, which Sparkle installs and
// restarts into. A first copy with a file named `by-hand` beside it chooses Check for Updates… at once instead, never
// chooses the update that finds, and quits once it is downloaded, writing the item's words as `downloaded`. The copy that
// starts after an update (another version's marker is there) then chooses Check for Updates… and writes the item's
// words when the answer comes, as `checked`. Anything else that ends a check writes `stopped` with the reason, and the
// app quits; every line Updates logs goes to `fixture.log`. It quits by itself after five minutes, so a broken run
// leaves nothing running.
import AppKit
import AppUpdates

@main
@MainActor
enum Fixture {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let run = Run()
        app.delegate = run
        app.run()
    }
}

@MainActor
final class Run: NSObject, NSApplicationDelegate {
    let folder = Bundle.main.bundleURL.deletingLastPathComponent()
    let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "unknown"
    var updates: Updates?
    var afterUpdate = false
    var byHand = false
    var chose = false
    var refused = false
    var stopped = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let markers = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        afterUpdate = markers.contains { $0.hasPrefix("launched-") && $0 != "launched-\(version)" }
        byHand = !afterUpdate && markers.contains("by-hand")
        write("launched-\(version)", "\(ProcessInfo.processInfo.processIdentifier)")
        updates = Updates { [weak self] line in self?.logged(line) }
        // Before the quiet check, which starts on the next turn.
        if byHand { updates?.choose() }
        watch()
        DispatchQueue.main.asyncAfter(deadline: .now() + 300) { [weak self] in self?.stop("no answer in five minutes") }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard chose, !refused, !stopped else { return .terminateNow }
        refused = true
        write("refused", updates?.item.title ?? "")
        DispatchQueue.main.async { self.updates?.choose() }
        return .terminateCancel
    }

    private func logged(_ line: String) {
        append("\(version): \(line)\n")
        if byHand && line.hasPrefix("found ") && line.hasSuffix(", offering it") {
            DispatchQueue.main.async {
                self.write("downloaded", self.updates?.item.title ?? "")
                NSApp.terminate(nil)
            }
        } else if line.hasPrefix("a quiet check found nothing newer") {
            // As a person would, on a later turn than the line.
            if afterUpdate { DispatchQueue.main.async { self.updates?.choose() } } else { stop(line) }
        } else if line.hasPrefix("a quiet check failed") || line.hasPrefix("could not") || line.hasPrefix("did not update") || line.contains("is no longer on offer") || line.hasPrefix("this build was not made") {
            stop(line)
        }
    }

    private func watch() {
        guard let updates else { return }
        switch updates.item {
        case .ready:
            if !afterUpdate && !byHand && !chose {
                chose = true
                updates.choose()
            }
        case .upToDate:
            write("checked", updates.item.title)
            NSApp.terminate(nil)
        default: break
        }
        withObservationTracking { _ = updates.item } onChange: {
            Task { @MainActor [weak self] in self?.watch() }
        }
    }

    private func stop(_ reason: String) {
        stopped = true
        write("stopped", "\(version): \(reason)")
        NSApp.terminate(nil)
    }

    /// Writes a marker under another name and renames it into place, so the harness never reads half of one.
    private func write(_ name: String, _ text: String) {
        let partial = folder.appendingPathComponent(".\(name).partial")
        try? text.write(to: partial, atomically: false, encoding: .utf8)
        _ = try? FileManager.default.replaceItemAt(folder.appendingPathComponent(name), withItemAt: partial)
    }

    private func append(_ text: String) {
        let url = folder.appendingPathComponent("fixture.log")
        if let handle = try? FileHandle(forWritingTo: url) {
            handle.seekToEndOfFile()
            handle.write(Data(text.utf8))
            try? handle.close()
        } else {
            try? text.write(to: url, atomically: false, encoding: .utf8)
        }
    }
}
