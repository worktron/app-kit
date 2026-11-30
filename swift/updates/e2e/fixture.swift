// The app install.ts releases and updates: a background-only app (LSBackgroundOnly, no window, no Dock icon, never
// frontmost) on the kit's updates piece. Each launch writes `launched-<version>` beside its bundle. The first copy takes
// the update its quiet check finds as soon as it is offered, which Sparkle installs and restarts into. The copy that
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

    func applicationDidFinishLaunching(_ notification: Notification) {
        let markers = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        afterUpdate = markers.contains { $0.hasPrefix("launched-") && $0 != "launched-\(version)" }
        write("launched-\(version)", "\(ProcessInfo.processInfo.processIdentifier)")
        updates = Updates { [weak self] line in self?.logged(line) }
        watch()
        DispatchQueue.main.asyncAfter(deadline: .now() + 300) { [weak self] in self?.stop("no answer in five minutes") }
    }

    private func logged(_ line: String) {
        append("\(version): \(line)\n")
        if line.hasPrefix("a quiet check found nothing newer") {
            // As a person would, on a later turn than the line.
            if afterUpdate { DispatchQueue.main.async { self.updates?.choose() } } else { stop(line) }
        } else if line.hasPrefix("a quiet check failed") || line.hasPrefix("could not") || line.hasPrefix("this build was not made") {
            stop(line)
        }
    }

    private func watch() {
        guard let updates else { return }
        switch updates.item {
        case .ready: if !afterUpdate { updates.choose() }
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
