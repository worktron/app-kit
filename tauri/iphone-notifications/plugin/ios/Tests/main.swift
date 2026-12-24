import Foundation

// The keep list's removal rules (Sources/HandledNotifications.swift), its record (Sources/KeepRecord.swift) and what a
// press of a notification's button sends (Sources/NotificationButtons.swift), run on the Mac by scripts/gates.sh with
// bare swiftc, since the plugin's own package builds only for iOS against Tauri.
import UserNotifications

var failures = 0
func check(_ name: String, _ got: KeepDecision, _ want: KeepDecision) {
    if got == want {
        print("ok: \(name)")
    } else {
        failures += 1
        print("FAIL: \(name): got \(got), want \(want)")
    }
}

let list: Set<String> = ["thread-c", "thread-d"]
let before = 1_000.0
func push(_ id: String, sent: Double? = 500, covers: [String]? = nil) -> DeliveredNotification {
    DeliveredNotification(id: id, fromPush: true, sent: sent, covers: covers)
}

check("an alert whose tag is not on the list goes", keepDecision(for: push("thread-a"), kept: list, before: before), .remove)
check("an alert whose tag is on the list stays", keepDecision(for: push("thread-d"), kept: list, before: before), .keepOnList("thread-d"))
check("a summary stays while any tag it covers is on the list",
      keepDecision(for: push("summary", covers: ["thread-b", "thread-c"]), kept: list, before: before), .keepOnList("thread-c"))
check("a summary goes once none of its tags is on the list",
      keepDecision(for: push("summary", covers: ["thread-a", "thread-b"]), kept: list, before: before), .remove)
check("a summary goes by what it covers, not by its own tag",
      keepDecision(for: push("thread-c", covers: ["thread-a"]), kept: list, before: before), .remove)
check("an alert sent after the list stays", keepDecision(for: push("thread-a", sent: 1_500), kept: list, before: before), .keepSentAfter)
check("an alert sent at the list's own time stays", keepDecision(for: push("thread-a", sent: 1_000), kept: list, before: before), .keepSentAfter)
check("an alert with no send time counts as older", keepDecision(for: push("thread-a", sent: nil), kept: list, before: before), .remove)
check("an untagged alert, its identifier made by iOS, goes",
      keepDecision(for: push("D8341678-62B3-48B2-A0CB-72E7094907EE"), kept: list, before: before), .remove)
check("a notification the app made on the phone stays",
      keepDecision(for: DeliveredNotification(id: "7", fromPush: false, sent: nil, covers: nil), kept: [], before: before), .keepNotFromPush)

let long = String(repeating: "é", count: 40)
check("a tag longer than 64 bytes matches the identifier iOS cut from it",
      keepDecision(for: push(identifierOf(long)), kept: [identifierOf(long)], before: before), .keepOnList(identifierOf(long)))
if identifierOf(long).utf8.count != 64 {
    failures += 1
    print("FAIL: a tag is cut to 64 bytes: got \(identifierOf(long).utf8.count)")
}

// The record of each keep list.
func expect(_ name: String, _ ok: Bool) {
    if ok {
        print("ok: \(name)")
    } else {
        failures += 1
        print("FAIL: \(name)")
    }
}

var outcome = KeepOutcome(delivered: 5)
outcome.count(.remove, id: "thread-a")
outcome.count(.keepOnList("thread-c"), id: "thread-c")
outcome.count(.keepOnList("thread-d"), id: "summary")
outcome.count(.keepSentAfter, id: "thread-e")
outcome.count(.keepNotFromPush, id: "7")
expect("an outcome names what it removed and counts what it kept by reason",
       outcome.removed == ["thread-a"] && outcome.kept == KeptCounts(onList: 2, sentAfter: 1, notFromPush: 1) && outcome.delivered == 5)

func record(at: Double) -> KeepRecord {
    KeepRecord(at: at, source: "keep list", state: "in the background", sent: at - 3, keep: 2, outcome: outcome)
}

let one = record(at: 1_700_000_000_000)
let json = String(decoding: encodeKeepRecords([one]), as: UTF8.self)
expect("a record reads as the page's KeepRecord: \(json)",
       json == #"[{"at":1700000000000,"delivered":5,"keep":2,"kept":{"notFromPush":1,"onList":2,"sentAfter":1},"left":0,"removed":["thread-a"],"sent":1699999999997,"source":"keep list","state":"in the background"}]"#)
expect("a record goes in and comes out the same", decodeKeepRecords(encodeKeepRecords([one])) == [one])

let skipped = KeepRecord(at: 5, source: "keep list", state: "in front", sent: nil, keep: nil, skipped: "no keep list")
let skippedJson = String(decoding: encodeKeepRecords([skipped]), as: UTF8.self)
expect("a push with no list is recorded with why, and no send time or count: \(skippedJson)",
       skippedJson == #"[{"at":5,"delivered":0,"kept":{"notFromPush":0,"onList":0,"sentAfter":0},"left":0,"removed":[],"skipped":"no keep list","source":"keep list","state":"in front"}]"#)

expect("no saved records read as none", decodeKeepRecords(nil).isEmpty)
expect("saved data that does not parse reads as none, so new records still go in", decodeKeepRecords(Data("{".utf8)).isEmpty)

var many: [KeepRecord] = []
for at in 1...60 { many = appendingKeepRecord(many, record(at: 0), now: Double(at)) }
expect("the phone keeps the newest 50, newest last", many.count == 50 && many.first?.at == 11 && many.last?.at == 60)

let read = appendingKeepRecord([], record(at: 0), now: 1_500)
let late = appendingKeepRecord(read, record(at: 0), now: 1_000)
expect("a record saved after another, its removal begun earlier, is stamped after it, so clearing what was read leaves it",
       late.map(\.at) == [1_500, 1_501] && clearingKeepRecords(late, through: read.last!.at).map(\.at) == [1_501])
expect("clearing through a time removes those at or before it", clearingKeepRecords(many, through: 30).map(\.at) == (31...60).map(Double.init))
expect("clearing through 0 removes none", clearingKeepRecords(many, through: 0).count == 50)
expect("clearing through the newest removes all", clearingKeepRecords(many, through: 60).isEmpty)

let full = encodeKeepRecords(many)
expect("records that fit come back whole, with a closing zero byte",
       copyKeepRecords(full, capacity: full.count + 1) == .fits([UInt8](full) + [0]))
expect("records one byte too big say the size they need", copyKeepRecords(full, capacity: full.count) == .needs(full.count + 1))
var wide = KeepOutcome(delivered: 64)
for i in 0..<64 { wide.count(.remove, id: String(repeating: "x", count: 60) + String(format: "%04d", i)) }
var largest: [KeepRecord] = []
for at in 1...50 { largest = appendingKeepRecord(largest, KeepRecord(source: "page", state: "in front", sent: 1, keep: 0, outcome: wide), now: Double(at)) }
let largestSize = encodeKeepRecords(largest).count
expect("fifty records of 64 long removed ids each fit in a megabyte (\(largestSize) bytes)", largestSize < 1_048_576)

// The notification's buttons and what a press sends.
func buttonsJson(site: String = "https://app.example.com", debug: Bool = false, categories: String? = nil) -> String {
    let routine = #"[{"id":"routine","buttons":[{"id":"done","title":"Done","destructive":false},{"id":"not-done","title":"Not done","destructive":true}]}]"#
    return #"{"site":"\#(site)","debug":\#(debug),"categories":\#(categories ?? routine)}"#
}
func buttons(_ json: String) -> NotificationButtons? {
    if case .success(let buttons) = readNotificationButtons(json) { return buttons }
    return nil
}
func refusal(_ json: String) -> String? {
    if case .failure(let refused) = readNotificationButtons(json) { return refused.reason }
    return nil
}

let shell = buttons(buttonsJson())
expect("the shell's buttons read as it sent them",
       shell?.categories == [NotificationCategory(id: "routine", buttons: [
           NotificationButton(id: "done", title: "Done", destructive: false),
           NotificationButton(id: "not-done", title: "Not done", destructive: true),
       ])])
expect("a site over http is refused in a release build", refusal(buttonsJson(site: "http://app.example.com")) == "the site http://app.example.com is not https")
expect("a debug build answers a dev server over http", buttons(buttonsJson(site: "http://localhost:5173", debug: true)) != nil)
expect("a site that is no address is refused", refusal(buttonsJson(site: "checkpoint")) != nil)
expect("another scheme is refused even in a debug build", refusal(buttonsJson(site: "file:///tmp", debug: true)) != nil)
expect("a category with no buttons is refused", refusal(buttonsJson(categories: #"[{"id":"routine","buttons":[]}]"#)) == "a category needs an id and at least one button")
expect("a button with no title is refused",
       refusal(buttonsJson(categories: #"[{"id":"routine","buttons":[{"id":"done","title":"","destructive":false}]}]"#)) == "a button of routine needs an id and a title")
expect("buttons that do not parse are refused", refusal("{") == "the buttons did not parse")

let answerPayload: [AnyHashable: Any] = [
    "aps": ["alert": ["title": "Meditate is due", "body": "b"], "category": "routine"],
    "url": "/routines/7",
    "sent": 1_700_000_000_000,
    "answer": ["path": "/api/notification-answers", "body": ["routine": 7, "occurrence": "2026-11-29T07:00", "code": "c0de", "button": "spoofed"]],
]

if case .answer(let button, let request) = pressDecision(action: "done", userInfo: answerPayload, buttons: shell) {
    let sentBody = request.httpBody.flatMap { String(data: $0, encoding: .utf8) } ?? ""
    expect("a press of Done answers done", button == "done")
    expect("a press POSTs JSON to the site plus the answer's path, given 20 seconds",
           request.httpMethod == "POST" && request.url?.absoluteString == "https://app.example.com/api/notification-answers"
           && request.value(forHTTPHeaderField: "Content-Type") == "application/json" && request.timeoutInterval == 20)
    expect("a press sends the answer's body with the button pressed, which wins over the body's own: \(sentBody)",
           sentBody == #"{"button":"done","code":"c0de","occurrence":"2026-11-29T07:00","routine":7}"#)
} else {
    failures += 1
    print("FAIL: a press of Done sends an answer: got \(pressDecision(action: "done", userInfo: answerPayload, buttons: shell))")
}
if case .answer(let button, _) = pressDecision(action: "not-done", userInfo: answerPayload, buttons: shell) {
    expect("a press of Not done answers not-done", button == "not-done")
} else {
    failures += 1
    print("FAIL: a press of Not done sends an answer")
}

expect("a tap on the notification itself opens its page, as before, buttons or not",
       pressDecision(action: UNNotificationDefaultActionIdentifier, userInfo: answerPayload, buttons: shell) == .tap
       && pressDecision(action: UNNotificationDefaultActionIdentifier, userInfo: ["url": "/alerts/3"], buttons: nil) == .tap)
expect("a notification cleared away sends nothing", pressDecision(action: UNNotificationDismissActionIdentifier, userInfo: answerPayload, buttons: shell) == .dismissed)
expect("a press on a notification with no answer sends nothing, and says why",
       pressDecision(action: "done", userInfo: ["aps": ["category": "routine"], "url": "/routines/7"], buttons: shell)
       == .skip(button: "done", reason: "the notification has no answer"))
expect("a press when the shell named no buttons sends nothing",
       pressDecision(action: "done", userInfo: answerPayload, buttons: nil) == .skip(button: "done", reason: "the app names no buttons"))
expect("a press of a button the app never registered sends nothing",
       pressDecision(action: "snooze", userInfo: answerPayload, buttons: shell) == .skip(button: "snooze", reason: "not one of the app's buttons"))

func withPath(_ path: Any) -> [AnyHashable: Any] { ["answer": ["path": path, "body": [:] as [String: Any]]] }
let offSite = PressDecision.skip(button: "done", reason: "the answer's path is not a path on https://app.example.com")
expect("an answer to another site is refused", pressDecision(action: "done", userInfo: withPath("https://elsewhere.example.com/a"), buttons: shell) == offSite)
expect("an answer to //host, another site's address, is refused", pressDecision(action: "done", userInfo: withPath("//elsewhere.example.com/a"), buttons: shell) == offSite)
expect("an answer whose path is not a path is refused", pressDecision(action: "done", userInfo: withPath("api/answers"), buttons: shell) == offSite)
expect("an answer with no path is refused", pressDecision(action: "done", userInfo: ["answer": ["body": [:] as [String: Any]]], buttons: shell) == offSite)
expect("an answer whose body is not an object is refused",
       pressDecision(action: "done", userInfo: ["answer": ["path": "/a", "body": [1, 2]]], buttons: shell)
       == .skip(button: "done", reason: "the answer's body is not an object"))
if case .answer(_, let request) = pressDecision(action: "done", userInfo: ["answer": ["path": "/a?from=watch"]], buttons: buttons(buttonsJson(site: "http://localhost:5173", debug: true))) {
    expect("an answer with no body sends the button alone, to a dev server's port and query in a debug build",
           request.url?.absoluteString == "http://localhost:5173/a?from=watch" && request.httpBody == Data(#"{"button":"done"}"#.utf8))
} else {
    failures += 1
    print("FAIL: an answer with no body still sends the button")
}

let press = KeepRecord(at: 9, source: buttonSource, state: "in the background", sent: 8, keep: nil, button: "done", status: 200)
let pressJson = String(decoding: encodeKeepRecords([press]), as: UTF8.self)
expect("a press is recorded with its button and the site's status: \(pressJson)",
       pressJson == #"[{"at":9,"button":"done","delivered":0,"kept":{"notFromPush":0,"onList":0,"sentAfter":0},"left":0,"removed":[],"sent":8,"source":"button","state":"in the background","status":200}]"#)
let failed = KeepRecord(at: 10, source: buttonSource, state: "in the background", sent: 8, keep: nil, button: "not-done", error: "no answer in 20 seconds")
expect("a press that never reached the site is recorded with why", decodeKeepRecords(encodeKeepRecords([failed])) == [failed]
       && String(decoding: encodeKeepRecords([failed]), as: UTF8.self).contains(#""error":"no answer in 20 seconds""#))

// A phone that is only locked, as most are when a notification's button is pressed or a keep list arrives, once kept no
// record of either, as if it had never been unlocked. The marker's file stands in a folder of this run's own; the file
// iOS makes unreadable until the first unlock is one that cannot be opened here.
let markerFolder = FileManager.default.temporaryDirectory.appendingPathComponent("app-kit-unlock-marker-\(ProcessInfo.processInfo.processIdentifier)")
let marker = UnlockMarker(file: markerFolder.appendingPathComponent("made/unlocked"))
expect("a phone locked since before its first unlock writes no record over the ones it cannot read", !savedRecordsRead(protectedDataAvailable: false, marker: marker))
expect("an unlocked phone keeps the record", savedRecordsRead(protectedDataAvailable: true, marker: marker))
expect("a phone locked after its first unlock keeps the record", savedRecordsRead(protectedDataAvailable: false, marker: marker))
try? FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: marker.file.path)
expect("a phone restarted and not yet unlocked, whose marker is there and does not open, keeps none", !savedRecordsRead(protectedDataAvailable: false, marker: marker))
try? FileManager.default.removeItem(at: markerFolder)

exit(failures == 0 ? 0 : 1)
