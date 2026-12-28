import Foundation

// The ringing rules (Sources/RingRules.swift), run on the Mac by scripts/gates.sh with bare swiftc, since the plugin's own
// package builds only for iOS against Tauri. A call here is a list of what happened and what the phone does about each.

var failures = 0
func check<T: Equatable>(_ name: String, _ got: T, _ want: T) {
  if got == want {
    print("ok: \(name)")
  } else {
    failures += 1
    print("FAIL: \(name): got \(got), want \(want)")
  }
}

let site = URL(string: "https://app.example.com")!
let words = ["title": "Sam", "body": "You missed a call at 6:20 PM."]
func push(_ changes: [String: Any?] = [:]) -> [AnyHashable: Any] {
  var push: [String: Any] = [
    "aps": [String: Any](), "call": "c1", "name": "Sam", "address": "/call/c1", "ring": "/api/ring/c1", "secret": "s1", "missed": words,
  ]
  for (key, value) in changes { push[key] = value }
  return push
}
let ring = readRing(push(), site: site)!
let other = readRing(push(["call": "c2", "name": "Lee"]), site: site)!
let a = UUID()
let b = UUID()

/// The rules after these events, and what the last one had the phone do.
func after(_ events: [RingEvent], inFront: Bool = false) -> [RingAct] {
  var rules = RingRules()
  var acts: [RingAct] = []
  for event in events { acts = rules.take(event, inFront: inFront) }
  return acts
}
/// Everything these events had the phone do, in order.
func all(_ events: [RingEvent], inFront: Bool = false) -> [RingAct] {
  var rules = RingRules()
  return events.flatMap { rules.take($0, inFront: inFront) }
}
let ringing: [RingEvent] = [.pushed(ring, a), .shown(a)]
let answered = ringing + [.answered(a)]

// The push.
check("a push is its ring", ring, Ring(
  call: "c1", name: "Sam", address: "/call/c1", asks: URL(string: "https://app.example.com/api/ring/c1")!, secret: "s1",
  missed: MissedWords(title: "Sam", body: "You missed a call at 6:20 PM.")))
for key in ["call", "address", "ring", "secret"] {
  check("a push with no \(key) cannot ring", readRing(push([key: Any?.none]), site: site), nil)
  check("a push with an empty \(key) cannot ring", readRing(push([key: ""]), site: site), nil)
}
for elsewhere in ["https://other.example.com/x", "//other.example.com/x", "call/c1"] {
  check("a push whose page is \(elsewhere) cannot ring", readRing(push(["address": elsewhere]), site: site), nil)
  check("a push that asks at \(elsewhere) cannot ring", readRing(push(["ring": elsewhere]), site: site), nil)
}
check("a push that names no caller still rings", readRing(push(["name": Any?.none]), site: site)?.name, "")
check("nor one with an empty name", readRing(push(["name": ""]), site: site)?.name, "")
check("a push rings without a missed call's words", readRing(push(["missed": Any?.none]), site: site)?.missed, nil)
check("an app with no site cannot ring", readRing(push(), site: nil), nil)
check("the site is https", readSite("https://app.example.com/start", debug: false)?.host, "app.example.com")
check("a release build refuses http", readSite("http://localhost:4000", debug: false), nil)
check("a debug build takes a dev server", readSite("http://localhost:4000", debug: true)?.port, 4000)
check("a site that is no address is refused", readSite("app", debug: true), nil)

// Every push is reported at once, whatever it holds, or iOS ends the app and stops delivering.
check("a push rings", after([.pushed(ring, a)]), [.report(a, name: "Sam"), .startTimer(a, .ring)])
check("a push that cannot ring is reported", after([.pushed(nil, a)]), [.report(a, name: "")])
check("and ended, with nothing left behind", after([.pushed(nil, a), .shown(a)]), [.end(a, .failed)])
check("a second push for a ringing call is reported", after(ringing + [.pushed(ring, b)]), [.report(b, name: "Sam")])
check("and ended, with nothing left behind, since the call still rings", after(ringing + [.pushed(ring, b), .shown(b)]), [.end(b, .failed)])
check("another call while one rings is reported", after(ringing + [.pushed(other, b)]), [.report(b, name: "Lee")])
check("and ended as missed", after(ringing + [.pushed(other, b), .shown(b)]), [.end(b, .failed), .leaveMissed(other)])
check("another call iOS refuses while one rings is missed too", after(ringing + [.pushed(other, b), .refused(b, .other)]), [.leaveMissed(other)])
check("the first call still rings after either",
  after(ringing + [.pushed(other, b), .shown(b), .heard(a, .no(missed: true))]), [.stopAsking, .end(a, .remoteEnded), .leaveMissed(ring)])
check("a phone rings again after a call", after(ringing + [.hungUp(a), .pushed(other, b)]), [.report(b, name: "Lee"), .startTimer(b, .ring)])

// While it rings.
check("the phone asks once iOS shows the call", after(ringing), [.startAsking(a, ring)])
check("a call that still rings changes nothing", after(ringing + [.heard(a, .yes)]), [])
check("a caller who stopped ends the ring as missed", after(ringing + [.heard(a, .no(missed: true))]), [.stopAsking, .end(a, .remoteEnded), .leaveMissed(ring)])
check("a call answered elsewhere ends the ring and leaves nothing", after(ringing + [.heard(a, .no(missed: false))]), [.stopAsking, .end(a, .remoteEnded)])
check("nobody answering ends the ring as missed", after(ringing + [.timeUp(a, .ring)]), [.stopAsking, .end(a, .unanswered), .leaveMissed(ring)])
check("declining tells the caller and leaves nothing", after(ringing + [.hungUp(a)]), [.stopAsking, .tell(a, ring, .declined)])
check("an old call's limit does not end the next one", after(ringing + [.hungUp(a), .pushed(other, b), .timeUp(a, .ring)]), [])
check("iOS dropping every call leaves the ringing one missed", after(ringing + [.reset]), [.stopAsking, .leaveMissed(ring)])

// iOS refusing to show it.
check("a Focus tells the caller, and is missed", after([.pushed(ring, a), .refused(a, .focus)]), [.tell(a, ring, .silenced), .leaveMissed(ring)])
check("a blocked caller leaves nothing", after([.pushed(ring, a), .refused(a, .blocked)]), [])
check("any other refusal is missed", after([.pushed(ring, a), .refused(a, .other)]), [.leaveMissed(ring)])
check("CallKit's error 3 is a Focus", readRefusal(domain: "com.apple.CallKit.error.incomingcall", code: 3), .focus)
check("CallKit's error 4 is a blocked caller", readRefusal(domain: "com.apple.CallKit.error.incomingcall", code: 4), .blocked)
check("CallKit's error 1 is neither", readRefusal(domain: "com.apple.CallKit.error.incomingcall", code: 1), .other)
check("another error 3 is not a Focus", readRefusal(domain: "NSCocoaErrorDomain", code: 3), .other)

// After an answer: the sound on, the app in front, the system call ended, its sound off, and only then the page.
let answering: [RingAct] = [.stopAsking, .tell(a, ring, .answered), .startTimer(a, .soundOn), .startTimer(a, .open), .startTimer(a, .accept)]
let taken = answered + [.heardOfAnswer(a, .yes)]
let ending: [RingAct] = [.end(a, .remoteEnded), .startTimer(a, .soundOff)]
check("an answer stops the asking and tells the server", after(answered), answering)
check("an answer with the app in front waits for the sound", after(answered, inFront: true), answering)
check("the sound alone waits for the app", after(answered + [.soundOn]), [])
check("the app alone waits for the sound", after(answered + [.inFront]), [])
check("both end the system call", after(answered + [.soundOn, .inFront]), ending)
check("in either order", after(answered + [.soundOn], inFront: true), ending)
check("the system call ends once", after(answered + [.soundOn, .inFront, .inFront]), [])
check("the page gets the call once the sound is off", after(taken + [.soundOn, .inFront, .soundOff]), [.open("/call/c1")])
check("and never before", all(taken + [.soundOn, .inFront]).contains(.open("/call/c1")), false)
check("a sound that went off before the end is not the hand-over", after(answered + [.soundOn, .soundOff]), [])
check("the page gets the call once", after(taken + [.soundOn, .inFront, .soundOff, .timeUp(a, .soundOff)]), [])
check("a sound that never comes on is not waited for past its limit", after(answered + [.timeUp(a, .soundOn)], inFront: true), ending)
check("nor one that never goes off", after(taken + [.soundOn, .inFront, .timeUp(a, .soundOff)]), [.open("/call/c1")])
check("a phone never unlocked ends the call and tells the caller", after(answered + [.soundOn, .timeUp(a, .open)]), [.end(a, .failed), .tell(a, ring, .declined)])
check("the unlock's limit does not touch a call the page is getting", after(answered + [.soundOn, .inFront, .timeUp(a, .open)]), [])
check("the ring's limit does not touch an answered call", after(answered + [.timeUp(a, .ring)]), [])
check("hanging up on the call screen after an answer tells the caller", after(answered + [.hungUp(a)]), [.stopAsking, .tell(a, ring, .declined)])
check("an answered call iOS drops is not missed, and the caller is told", after(answered + [.reset]), [.stopAsking, .tell(a, ring, .declined)])
check("iOS dropping every call after the system call's end still gives the page its call", after(taken + [.soundOn, .inFront, .reset]), [.open("/call/c1")])
check("a second answer does nothing", after(answered + [.answered(a)]), [])
check("a sound switched on for no call is let go of", after(ringing + [.hungUp(a), .soundOn]), [.letGoOfSound])
check("and one switched on after the system call's end", after(answered + [.timeUp(a, .soundOn), .soundOn], inFront: true), [.letGoOfSound])

// The server's answer to that answer.
check("the server taking the answer opens nothing by itself", after(taken), [])
check("the page waits for the server to take the answer", after(answered + [.soundOn, .inFront, .soundOff]), [])
check("and gets the call when it does", after(answered + [.soundOn, .inFront, .soundOff, .heardOfAnswer(a, .yes)]), [.open("/call/c1")])
check("but not when another phone answered first", after(answered + [.soundOn, .inFront, .soundOff, .heardOfAnswer(a, .no(missed: false))]), [])
check("a server that says nothing is not waited for past its limit", after(answered + [.soundOn, .inFront, .soundOff, .timeUp(a, .accept)]), [.open("/call/c1")])
check("that limit alone opens nothing", after(answered + [.timeUp(a, .accept)]), [])
check("nor does the server's word before the sound is off", after(answered + [.soundOn, .inFront, .heardOfAnswer(a, .yes)]), [])
check("a caller who had hung up ends the call with no page", after(answered + [.heardOfAnswer(a, .no(missed: false))]), [.end(a, .remoteEnded)])
check("and nothing opens afterwards", after(answered + [.heardOfAnswer(a, .no(missed: false)), .soundOn, .inFront, .soundOff]), [])
check("it does not end the system call twice", after(answered + [.soundOn, .inFront, .heardOfAnswer(a, .no(missed: false))]), [])
check("a question asked before the answer no longer counts", after(answered + [.heard(a, .no(missed: true))]), [])

// The server's words.
func json(_ text: String) -> Data { Data(text.utf8) }
check("ringing", readAnswer(status: 200, body: json(#"{"ringing":true,"missed":false}"#)), .yes)
check("over, missed", readAnswer(status: 200, body: json(#"{"ringing":false,"missed":true}"#)), .no(missed: true))
check("over, dealt with elsewhere", readAnswer(status: 200, body: json(#"{"ringing":false,"missed":false}"#)), .no(missed: false))
check("over, with no word on missed, is missed", readAnswer(status: 200, body: json(#"{"ringing":false}"#)), .no(missed: true))
check("a 404 is over, and missed", readAnswer(status: 404, body: nil), .no(missed: true))
check("no answer keeps ringing", readAnswer(status: nil, body: nil), .yes)
for status in [302, 401, 429, 500, 503] {
  check("a \(status) keeps ringing", readAnswer(status: status, body: json(#"{"ringing":false}"#)), .yes)
}
check("an answer that is not JSON keeps ringing", readAnswer(status: 200, body: json("<html>")), .yes)
check("an answer with no word on ringing keeps ringing", readAnswer(status: 200, body: json("{}")), .yes)

func sent(_ request: URLRequest) -> String { String(data: request.httpBody ?? Data(), encoding: .utf8) ?? "" }
let phone = UUID(uuidString: "AB000000-0000-4000-8000-0000000000CD")!
let asks = ringRequest(ring, phone: phone)
check("a question goes to the ring's address", asks.url?.absoluteString, "https://app.example.com/api/ring/c1")
check("as a POST", asks.httpMethod, "POST")
check("of JSON", asks.value(forHTTPHeaderField: "Content-Type"), "application/json")
check("with the secret and the phone", sent(asks), #"{"phone":"ab000000-0000-4000-8000-0000000000cd","secret":"s1"}"#)
check("and what the person did", sent(ringRequest(ring, phone: phone, told: .declined)), #"{"phone":"ab000000-0000-4000-8000-0000000000cd","secret":"s1","what":"declined"}"#)
check("a word the server took is told once", tellAgain(after: 1, status: 200), nil)
check("a word it refused is not repeated", tellAgain(after: 1, status: 404), nil)
check("a word it did not hear is told again", tellAgain(after: 1, status: nil), 1)
check("and again, later each time", tellAgain(after: 4, status: 503), 8)
check("and then no more", tellAgain(after: 5, status: nil), nil)

check("a server's own failure is not a word heard", [nil, 500, 503].map { heard($0) }, [false, false, false])
check("any other answer is", [200, 404, 401].map { heard($0) }, [true, true, true])
var said = LastWords()
said.say(.answered, about: a)
check("a word stands until another", said.stands(.answered, about: a), true)
said.say(.declined, about: a)
check("answered is not told again after declined", said.stands(.answered, about: a), false)
said.settle(.answered, about: a)
check("and its end leaves declined standing", said.stands(.declined, about: a), true)
said.settle(.declined, about: a)
check("nor once declined was heard", said.stands(.answered, about: a), false)
said.say(.silenced, about: b)
check("one call's word is not another's", said.stands(.silenced, about: a), false)

if failures > 0 {
  print("\(failures) failed")
  exit(1)
}
print("all passed")
