import Foundation

// The record of what each keep list and each press of a notification's button did, apart from iOS so `Tests/main.swift`
// runs it on the Mac with bare swiftc. The plugin saves it on the phone and the page reads it with `keep_record`, since
// the phone's own log is out of reach.

/// The UserDefaults key the records are saved under (`KEEP_RECORD_KEY` in tauri/iphone-notifications/names.ts).
let keepRecordKey = "app-kit.iphone-notifications.keep-record"

/// How many records the phone keeps. The oldest goes first.
let keepRecordLimit = 50

/// How many of the delivered notifications a list kept, by the reason it kept each.
struct KeptCounts: Codable, Equatable {
    var onList = 0
    var sentAfter = 0
    var notFromPush = 0
}

/// What one removal decided and did, as `removeHandled` reports it.
struct KeepOutcome: Equatable {
    /// How many notifications iOS listed as delivered.
    var delivered = 0
    /// The identifiers removed.
    var removed: [String] = []
    var kept = KeptCounts()
    /// How many of the removed iOS still listed after five seconds.
    var left = 0

    mutating func count(_ decision: KeepDecision, id: String) {
        switch decision {
        case .remove: removed.append(id)
        case .keepOnList: kept.onList += 1
        case .keepSentAfter: kept.sentAfter += 1
        case .keepNotFromPush: kept.notFromPush += 1
        }
    }
}

/// One keep list, page keep call or press of a notification's button, as the page reads it.
struct KeepRecord: Codable, Equatable {
    /// When the record was saved, in milliseconds since 1970 on the phone's clock, and always later than the record
    /// before it, so clearing through a record the page read never clears one saved after the read.
    var at: Double
    /// `keep list` for a silent push, `page` for the page's own keep call, `button` for a press of a notification's button.
    let source: String
    /// The app's state then: `in front`, `coming to the front` or `in the background`.
    let state: String
    /// When the server sent the list, in milliseconds since 1970 on the server's clock; none for a push without one.
    let sent: Double?
    /// How many tags the list kept; none for a push without a list.
    let keep: Int?
    /// Why nothing was removed without looking, for a push with no list or a list with no send time; or, for a press, why
    /// nothing was sent.
    let skipped: String?
    /// The id of the button pressed; none for a keep list.
    let button: String?
    /// The HTTP status the site answered a press with.
    let status: Int?
    /// Why a press sent never got the site's answer: the network's error, or no answer in time.
    let error: String?
    let delivered: Int
    let removed: [String]
    let kept: KeptCounts
    let left: Int

    init(at: Double = 0, source: String, state: String, sent: Double?, keep: Int?, skipped: String? = nil, outcome: KeepOutcome = KeepOutcome(),
         button: String? = nil, status: Int? = nil, error: String? = nil) {
        self.at = at
        self.source = source
        self.state = state
        self.sent = sent
        self.keep = keep
        self.skipped = skipped
        self.button = button
        self.status = status
        self.error = error
        delivered = outcome.delivered
        removed = outcome.removed
        kept = outcome.kept
        left = outcome.left
    }
}

/// The saved records, oldest first. Data that does not parse reads as none, so one bad write cannot stop new records.
func decodeKeepRecords(_ data: Data?) -> [KeepRecord] {
    guard let data = data else { return [] }
    return (try? JSONDecoder().decode([KeepRecord].self, from: data)) ?? []
}

func encodeKeepRecords(_ records: [KeepRecord]) -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    return (try? encoder.encode(records)) ?? Data("[]".utf8)
}

/// The records with `record` added last, stamped `now` or just after the last record when the clock reads earlier
/// (a removal that took seconds, or the phone's clock set back), the oldest dropped past the limit.
func appendingKeepRecord(_ records: [KeepRecord], _ record: KeepRecord, now: Double) -> [KeepRecord] {
    var stamped = record
    stamped.at = max(now, (records.last?.at ?? 0) + 1)
    return Array((records + [stamped]).suffix(keepRecordLimit))
}

/// The records left once those handled at or before `through` are cleared. 0 clears none.
func clearingKeepRecords(_ records: [KeepRecord], through: Double) -> [KeepRecord] {
    through > 0 ? records.filter { $0.at > through } : records
}

/// The answer to the page: the records as JSON with a closing zero byte when they fit in `capacity` bytes, else how many
/// bytes they need, so the caller asks again with room and nothing is lost or cut short.
enum KeepRecordCopy: Equatable {
    case fits([UInt8])
    case needs(Int)
}

func copyKeepRecords(_ json: Data, capacity: Int) -> KeepRecordCopy {
    let bytes = [UInt8](json) + [0]
    return bytes.count <= capacity ? .fits(bytes) : .needs(bytes.count)
}

/// Whether the saved records read, so writing one adds to them rather than replacing them: they do from the first unlock
/// after a restart until the next restart, locked or not. iOS's `isProtectedDataAvailable` is false whenever the phone is
/// locked, so it alone would call every locked phone "not unlocked since it started".
func savedRecordsRead(protectedDataAvailable: Bool, marker: UnlockMarker) -> Bool {
    if protectedDataAvailable { marker.mark() }
    return protectedDataAvailable || marker.reads
}

/// A file iOS keeps readable from the first unlock after a restart until the next restart, as it does UserDefaults, so
/// reading it tells a locked phone that was unlocked since it started from one that was not. The iPhone Health plugin
/// has its own (tauri/iphone-health/plugin/ios/Sources), since an app builds each plugin alone.
struct UnlockMarker {
    let file: URL

    /// Called with the phone unlocked: writes the file unless it is there.
    func mark() {
        guard !FileManager.default.fileExists(atPath: file.path) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? Data("unlocked".utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    var reads: Bool { FileManager.default.contents(atPath: file.path) != nil }
}
