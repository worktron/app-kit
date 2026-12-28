import Foundation

// What a ringing phone does and when, apart from CallKit, PushKit and UIKit so Tests/main.swift runs it on the Mac with
// bare swiftc. `RingRules` is told what happened (a push came, the person answered, the server said the call is over)
// and answers with what to do, in order; CallsPlugin.swift does it. The names and seconds are tauri/calls/names.ts's.

/// How long the phone rings before it gives up (`RING_SECONDS`).
let ringSeconds: TimeInterval = 45
/// How long an answered call waits for the phone to be unlocked and the app to be in front (`OPEN_SECONDS`).
let openSeconds: TimeInterval = 30
/// How long after an answer iOS may take to switch the call's sound on before the call goes on without it.
let soundOnSeconds: TimeInterval = 2
/// How long after the tap on Answer the page waits for the server to take the answer, which another phone may have given
/// first. The unlock usually takes longer, so a server that answers costs no wait.
let acceptSeconds: TimeInterval = 3
/// How long after the system call's end iOS may take to switch its sound off before the page gets the call anyway.
let soundOffSeconds: TimeInterval = 1
/// How often a ringing phone asks whether the call still rings (`ASK_SECONDS`), and how long one question may take.
let askSeconds: TimeInterval = 1
let askLimitSeconds: TimeInterval = 5

/// The page a missed call's notification opens (`MISSED_ADDRESS`), and the key it is kept under (`MISSED_ADDRESS_KEY`).
let missedAddress = "/"
let missedAddressKey = "url"

struct MissedWords: Equatable {
  let title: String
  let body: String
}

/// One call's ring, as the push carries it (tauri/calls/ring.ts).
struct Ring: Equatable {
  let call: String
  /// The caller, or empty when the push names none, and the phone then shows the app's name.
  let name: String
  /// The page an answer opens, a path on the shell's site.
  let address: String
  /// Where the phone asks about the ring: `ring` on the shell's site.
  let asks: URL
  let secret: String
  /// The words of a missed call's notification, or none when the push has none.
  let missed: MissedWords?
}

/// The shell's site, when it is one calls can use: https, or http in a debug build, whose page can be a dev server.
func readSite(_ site: String, debug: Bool) -> URL? {
  guard let url = URL(string: site), let host = url.host, !host.isEmpty else { return nil }
  return url.scheme == "https" || (debug && url.scheme == "http") ? url : nil
}

/// `path` read on `site`, or none when it is not a path there: it starts with one `/`, since `//host` is another site's
/// address, and lands on the site's own scheme, host and port.
func addressOnSite(_ path: String, site: URL) -> URL? {
  guard path.hasPrefix("/"), !path.hasPrefix("//"), let address = URL(string: path, relativeTo: site)?.absoluteURL,
    address.scheme == site.scheme, address.host == site.host, address.port == site.port
  else { return nil }
  return address
}

/// The push's ring, or none when anything it rings with is missing or is not on the shell's site.
func readRing(_ push: [AnyHashable: Any], site: URL?) -> Ring? {
  func text(_ key: String) -> String? {
    guard let value = push[key] as? String, !value.isEmpty else { return nil }
    return value
  }
  guard let site = site, let call = text("call"), let secret = text("secret"),
    let address = text("address"), addressOnSite(address, site: site) != nil,
    let ring = text("ring"), let asks = addressOnSite(ring, site: site)
  else { return nil }
  var missed: MissedWords?
  if let words = push["missed"] as? [String: Any], let title = words["title"] as? String, let body = words["body"] as? String {
    missed = MissedWords(title: title, body: body)
  }
  return Ring(call: call, name: text("name") ?? "", address: address, asks: asks, secret: secret, missed: missed)
}

/// What the phone tells the server about a ring (`TOLD`).
enum Told: String {
  case answered
  case declined
  case silenced
}

/// The POST about a ring: `{ secret, phone }` to ask whether it still rings, with `what` to say what the person did.
/// `phone` is this phone's own id for this one ring: a person's phones share the push, and so its secret, and a word
/// repeated after a lost answer must not look like a second phone's.
func ringRequest(_ ring: Ring, phone: UUID, told: Told? = nil) -> URLRequest {
  var request = URLRequest(url: ring.asks, timeoutInterval: askLimitSeconds)
  request.httpMethod = "POST"
  request.setValue("application/json", forHTTPHeaderField: "Content-Type")
  var body = ["secret": ring.secret, "phone": phone.uuidString.lowercased()]
  if let told = told { body["what"] = told.rawValue }
  request.httpBody = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
  return request
}

enum StillRinging: Equatable {
  case yes
  /// The call is over. `missed` is false when the server says the person dealt with it elsewhere.
  case no(missed: Bool)
}

/// The server's answer about a ring. Only its own word ends one: `{ ringing: false }` or a 404. No answer (`status`
/// none), an error or anything unreadable keeps ringing, since a weak network must not hang up on a caller.
func readAnswer(status: Int?, body: Data?) -> StillRinging {
  if status == 404 { return .no(missed: true) }
  guard status == 200, let body = body,
    let answer = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
    let ringing = answer["ringing"] as? Bool, !ringing
  else { return .yes }
  return .no(missed: answer["missed"] as? Bool ?? true)
}

/// Whether the server heard a word: it answered, and not with a failure of its own.
func heard(_ status: Int?) -> Bool {
  status.map { $0 < 500 } ?? false
}

/// How long to wait before telling the server again what the person did, or none when it has been told or is not worth
/// another try. `tries` is how many were made. The caller waits on this word, so it is tried for about 15 seconds.
func tellAgain(after tries: Int, status: Int?) -> TimeInterval? {
  if heard(status) { return nil }
  let waits: [TimeInterval] = [1, 2, 4, 8]
  return tries >= 1 && tries <= waits.count ? waits[tries - 1] : nil
}

/// The last word this phone has for the server about each call. A word that was not heard is told again only while it is
/// still the last: "answered" arriving after "declined" would show the caller a phone that has hung up as one that is there.
struct LastWords {
  private var words: [UUID: Told] = [:]

  mutating func say(_ told: Told, about id: UUID) { words[id] = told }
  func stands(_ told: Told, about id: UUID) -> Bool { words[id] == told }
  /// The word was heard, or given up on.
  mutating func settle(_ told: Told, about id: UUID) {
    if stands(told, about: id) { words[id] = nil }
  }
}

/// Why iOS would not show a call.
enum Refusal: Equatable {
  /// A Focus or Do Not Disturb: the phone shows nothing at all.
  case focus
  /// The person blocked the caller.
  case blocked
  case other
}

/// CallKit's error codes for an incoming call (CXErrorCodeIncomingCallError).
func readRefusal(domain: String, code: Int) -> Refusal {
  guard domain == "com.apple.CallKit.error.incomingcall" else { return .other }
  switch code {
  case 3: return .focus
  case 4: return .blocked
  default: return .other
  }
}

enum RingTimer: Equatable {
  /// Nobody answered.
  case ring
  /// The sound never switched on after an answer.
  case soundOn
  /// The phone was never unlocked, or the app never came in front, after an answer.
  case open
  /// The server never said whether it took the answer.
  case accept
  /// The sound never switched off after the system call's end.
  case soundOff

  var seconds: TimeInterval {
    switch self {
    case .ring: return ringSeconds
    case .soundOn: return soundOnSeconds
    case .open: return openSeconds
    case .accept: return acceptSeconds
    case .soundOff: return soundOffSeconds
    }
  }
}

enum RingEvent {
  /// A push came, `ring` none when it cannot ring.
  case pushed(Ring?, UUID)
  /// iOS took the report of the call, or refused it.
  case shown(UUID)
  case refused(UUID, Refusal)
  /// The server's answer to one question.
  case heard(UUID, StillRinging)
  /// The server's answer to this phone's word that the person answered: over when the caller hung up first, or another
  /// phone took the call.
  case heardOfAnswer(UUID, StillRinging)
  case answered(UUID)
  /// The person ended the call on the phone's call screen, before or after answering.
  case hungUp(UUID)
  case soundOn
  case soundOff
  case inFront
  case timeUp(UUID, RingTimer)
  /// iOS dropped every call.
  case reset
}

enum EndReason: Equatable {
  case remoteEnded
  case unanswered
  case failed
}

enum RingAct: Equatable {
  /// Tell CallKit of the call, which every push must do at once, or iOS ends the app and stops delivering.
  case report(UUID, name: String)
  case end(UUID, EndReason)
  case startAsking(UUID, Ring)
  case stopAsking
  case startTimer(UUID, RingTimer)
  case tell(UUID, Ring, Told)
  case leaveMissed(Ring)
  /// Give the page the call.
  case open(String)
  /// Let go of a sound iOS switched on for a call that is over.
  case letGoOfSound
}

/// The one call the phone holds, from its push until the page has it. The call's sound is the reason for the order
/// after an answer: a web view's sound runs in WebKit's own process, so the system call ends before the page takes the
/// camera and microphone, and only after iOS switched the sound on. Ended earlier, the sound stays held by a call
/// CallKit has forgotten, and the page plays into silence.
struct RingRules {
  private struct Held {
    let id: UUID
    let ring: Ring
    var shown = false
    var answered = false
    var soundOn = false
    var ended = false
    var soundOff = false
    /// The server took this phone's answer, or did not say in time.
    var accepted = false
  }
  private var held: Held?
  /// Pushes reported only because every push must be, ended as soon as iOS has taken the report.
  private var passing: [UUID: Ring?] = [:]

  /// The call on the phone's call screen, for the log.
  var call: String? { held?.ring.call }

  func holds(_ id: UUID) -> Bool { held?.id == id }

  func canAnswer(_ id: UUID) -> Bool {
    held?.id == id && held?.answered == false
  }

  /// What to do about `event`, in order. `inFront` is whether the app is in front now.
  mutating func take(_ event: RingEvent, inFront: Bool) -> [RingAct] {
    switch event {
    case .pushed(let ring, let id):
      if let ring = ring, held == nil {
        held = Held(id: id, ring: ring)
        return [.report(id, name: ring.name), .startTimer(id, .ring)]
      }
      // A second push for the same call says nothing new; another call while one is here is missed.
      passing[id] = ring?.call == held?.ring.call ? Ring?.none : ring
      return [.report(id, name: ring?.name ?? "")]

    case .shown(let id):
      if let other = passing.removeValue(forKey: id) {
        return [.end(id, .failed)] + (other.map { [.leaveMissed($0)] } ?? [])
      }
      guard var now = held, now.id == id else { return [] }
      now.shown = true
      held = now
      return now.answered ? [] : [.startAsking(id, now.ring)]

    case .refused(let id, let why):
      if let other = passing.removeValue(forKey: id) {
        return other.map { why == .blocked ? [] : [.leaveMissed($0)] } ?? []
      }
      guard let now = held, now.id == id else { return [] }
      held = nil
      switch why {
      case .focus: return [.tell(id, now.ring, .silenced), .leaveMissed(now.ring)]
      case .blocked: return []
      case .other: return [.leaveMissed(now.ring)]
      }

    case .heard(let id, .no(let missed)):
      guard let now = held, now.id == id, !now.answered else { return [] }
      held = nil
      return [.stopAsking, .end(id, .remoteEnded)] + (missed ? [.leaveMissed(now.ring)] : [])
    case .heardOfAnswer(let id, .no(let missed)):
      guard let now = held, now.id == id else { return [] }
      held = nil
      return (now.ended ? [] : [.end(id, .remoteEnded)]) + (missed ? [.leaveMissed(now.ring)] : [])
    case .heardOfAnswer(let id, .yes):
      guard held?.id == id else { return [] }
      held?.accepted = true
      return handOver()
    case .heard(_, .yes):
      return []

    case .answered(let id):
      guard let now = held, canAnswer(id) else { return [] }
      held?.answered = true
      return [.stopAsking, .tell(id, now.ring, .answered), .startTimer(id, .soundOn), .startTimer(id, .open), .startTimer(id, .accept)] + endOnceReady(inFront)

    case .hungUp(let id):
      guard let now = held, now.id == id else { return [] }
      held = nil
      return [.stopAsking, .tell(id, now.ring, .declined)]

    case .soundOn:
      guard let now = held, !now.ended else { return [.letGoOfSound] }
      held?.soundOn = true
      return endOnceReady(inFront)

    case .soundOff:
      return soundWentOff()

    case .inFront:
      return endOnceReady(true)

    case .timeUp(let id, let timer):
      guard let now = held, now.id == id else { return [] }
      switch timer {
      case .ring:
        guard !now.answered else { return [] }
        held = nil
        return [.stopAsking, .end(id, .unanswered), .leaveMissed(now.ring)]
      case .soundOn:
        guard !now.soundOn, !now.ended else { return [] }
        held?.soundOn = true
        return endOnceReady(inFront)
      case .open:
        guard !now.ended else { return [] }
        held = nil
        return [.end(id, .failed), .tell(id, now.ring, .declined)]
      case .accept:
        held?.accepted = true
        return handOver()
      case .soundOff:
        return soundWentOff()
      }

    case .reset:
      passing = [:]
      guard let now = held else { return [] }
      // The system call is over already, and its sound with it: the page still gets the call.
      if now.ended { return soundWentOff() }
      held = nil
      return [.stopAsking] + (now.answered ? [.tell(now.id, now.ring, .declined)] : [.leaveMissed(now.ring)])
    }
  }

  /// Ends the system call once it is answered, its sound is on, and the app is in front to take over.
  private mutating func endOnceReady(_ inFront: Bool) -> [RingAct] {
    guard let now = held, now.answered, now.soundOn, !now.ended, inFront else { return [] }
    held?.ended = true
    return [.end(now.id, .remoteEnded), .startTimer(now.id, .soundOff)]
  }

  private mutating func soundWentOff() -> [RingAct] {
    guard held?.ended == true else { return [] }
    held?.soundOff = true
    return handOver()
  }

  /// Gives the page the call once its sound is free and the server has taken the answer.
  private mutating func handOver() -> [RingAct] {
    guard let now = held, now.ended, now.soundOff, now.accepted else { return [] }
    held = nil
    return [.open(now.ring.address)]
  }
}
