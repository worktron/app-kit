import AVFoundation
import CallKit
import PushKit
import Tauri
import UIKit
import UserNotifications
import WebKit

// Rings the phone for a push from Apple's call service, asks the app's server once a second whether the call still
// rings, and hands an answered call to the page once CallKit has let go of the sound. RingRules.swift decides; this file
// tells it what happened and does what it says. Everything runs on the main queue, and each step logs a line starting
// `[calls]`.

private func note(_ what: String, _ call: String? = nil) {
  NSLog("[calls] %@", call.map { "\(what) (\($0))" } ?? what)
}

/// Refuses every redirect, so a ring's secret goes only to the address on the shell's site.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    note("refused a redirect from \(task.originalRequest?.url?.absoluteString ?? "the site")")
    completionHandler(nil)
  }
}

/// Time iOS gives the app to finish in the background, let go of once.
private final class BackgroundTime {
  private var id = UIBackgroundTaskIdentifier.invalid
  init(_ name: String) {
    id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in self?.end() }
  }
  func end() {
    guard id != .invalid else { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}

/// The phone's ringing: the push, the system's call screen, and the server's word on it.
final class Calls: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
  static let shared = Calls()

  private var site: URL?
  private var rules = RingRules()
  private var provider: CXProvider?
  private var registry: PKPushRegistry?
  private let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: .main)
  private var question: URLSessionDataTask?
  private var asking: UUID?
  /// The last word said about each call, and the request saying it.
  private var words = LastWords()
  private var telling: [UUID: URLSessionDataTask] = [:]
  private var ringingTime: BackgroundTime?

  #if targetEnvironment(simulator)
    private let standIn = SimulatorCallScreen()
  #endif

  /// This phone's token, once Apple has given it. Read from the page's command too, so guarded.
  private let tokenChanged = NSCondition()
  private var token = ""

  /// Listen for calls, from the shell's setup, before launch finishes: a push that starts the app is handed over as soon
  /// as the registry is there. A site calls cannot use still listens, since a push to a phone that registered before
  /// must be reported all the same.
  func start(site: String, debug: Bool) {
    self.site = readSite(site, debug: debug)
    if self.site == nil { note("the site \(site) is not https\(debug ? " or http" : ""): this app will not ring") }
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) {
      [weak self] _ in self?.happened(.inFront)
    }
    DispatchQueue.main.async {
      let setup = CXProviderConfiguration()
      setup.supportsVideo = true
      setup.maximumCallGroups = 1
      setup.maximumCallsPerCallGroup = 1
      setup.supportedHandleTypes = [.generic]
      setup.includesCallsInRecents = false
      let provider = CXProvider(configuration: setup)
      provider.setDelegate(self, queue: nil)
      self.provider = provider
      let registry = PKPushRegistry(queue: .main)
      registry.delegate = self
      registry.desiredPushTypes = [.voIP]
      self.registry = registry
    }
  }

  /// The token, waiting up to `seconds` for Apple to give it; empty when there is none, or no site to ring for.
  func waitForToken(seconds: TimeInterval) -> String {
    guard site != nil else { return "" }
    let until = Date().addingTimeInterval(seconds)
    tokenChanged.lock()
    defer { tokenChanged.unlock() }
    while token.isEmpty, tokenChanged.wait(until: until) {}
    return token
  }

  private func setToken(_ value: String) {
    tokenChanged.lock()
    token = value
    tokenChanged.broadcast()
    tokenChanged.unlock()
  }

  // MARK: What happened, and what to do

  private func happened(_ event: RingEvent) {
    for act in rules.take(event, inFront: UIApplication.shared.applicationState == .active) { perform(act) }
    if rules.call == nil {
      ringingTime?.end()
      ringingTime = nil
    }
  }

  private func perform(_ act: RingAct) {
    switch act {
    case .report(let id, let name): report(id, name: name)
    case .end(let id, let reason):
      note("system call ended: \(reason)", rules.holds(id) ? rules.call : nil)
      #if targetEnvironment(simulator)
        standIn.end(id) { [weak self] in self?.happened($0) }
      #else
        provider?.reportCall(with: id, endedAt: nil, reason: callKitReason(reason))
      #endif
    case .startAsking(let id, let ring):
      asking = id
      ask(id, ring)
    case .stopAsking:
      asking = nil
      question?.cancel()
      question = nil
    case .startTimer(let id, let timer):
      DispatchQueue.main.asyncAfter(deadline: .now() + timer.seconds) { [weak self] in self?.happened(.timeUp(id, timer)) }
    case .tell(let id, let ring, let told):
      words.say(told, about: id)
      telling[id]?.cancel()
      tell(id, ring, told, tries: 1, time: BackgroundTime("app-kit call \(told.rawValue)"))
    case .leaveMissed(let ring): leaveMissedCall(ring)
    case .open(let address):
      note("handed to the page: \(address)")
      keepAddress(address)
    case .letGoOfSound:
      note("let go of a sound switched on for a call that is over")
      try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }
  }

  private func callKitReason(_ reason: EndReason) -> CXCallEndedReason {
    switch reason {
    case .remoteEnded: return .remoteEnded
    case .unanswered: return .unanswered
    case .failed: return .failed
    }
  }

  // MARK: The push

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    setToken(credentials.token.map { String(format: "%02x", $0) }.joined())
    note("Apple gave this phone a token")
    tellPage(deviceEvent)
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    setToken("")
    note("Apple took this phone's token back")
  }

  func pushRegistry(
    _ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType,
    completion: @escaping () -> Void
  ) {
    pushed(payload.dictionaryPayload)
    completion()
  }

  /// A push to ring. Apple ends an app that takes one and reports no call, so every one is reported before this returns.
  func pushed(_ payload: [AnyHashable: Any]) {
    let ring = readRing(payload, site: site)
    if ring == nil { note("a push that cannot ring: its call, address, ring or secret is missing or not on the site") }
    if ringingTime == nil { ringingTime = BackgroundTime("app-kit call ringing") }
    happened(.pushed(ring, UUID()))
  }

  private func report(_ id: UUID, name: String) {
    let shown = name.isEmpty ? (Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "") : name
    #if targetEnvironment(simulator)
      standIn.show(id, name: shown) { [weak self] in self?.happened($0) }
    #else
      reportToCallKit(id, name: shown)
    #endif
  }

  private func reportToCallKit(_ id: UUID, name shown: String) {
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: shown)
    update.localizedCallerName = shown
    // A video call answered on a locked phone asks for the unlock and opens the app; a sound-only one never does.
    update.hasVideo = true
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    setSoundForACall()
    provider?.reportNewIncomingCall(with: id, update: update) { error in
      DispatchQueue.main.async {
        guard let error = error as NSError? else {
          note("ringing", self.rules.call)
          return self.happened(.shown(id))
        }
        note("iOS refused to ring: \(error.domain) \(error.code)", self.rules.call)
        self.happened(.refused(id, readRefusal(domain: error.domain, code: error.code)))
      }
    }
  }

  private func setSoundForACall() {
    do {
      try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .videoChat, options: [.allowBluetoothHFP, .defaultToSpeaker])
    } catch {
      note("sound setup failed: \(error.localizedDescription)")
    }
  }

  // MARK: The server's word

  /// Ask whether the call still rings, now and then once a second, one question at a time.
  private func ask(_ id: UUID, _ ring: Ring) {
    guard asking == id else { return }
    let asked = Date()
    question = session.dataTask(with: ringRequest(ring, phone: id)) { [weak self] body, response, _ in
      guard let self = self, self.asking == id else { return }
      let answer = readAnswer(status: (response as? HTTPURLResponse)?.statusCode, body: body)
      if answer != .yes { note("the server says the call is over", ring.call) }
      self.happened(.heard(id, answer))
      let wait = max(0, askSeconds - Date().timeIntervalSince(asked))
      DispatchQueue.main.asyncAfter(deadline: .now() + wait) { self.ask(id, ring) }
    }
    question?.resume()
  }

  /// Tell the server what the person did, again when it did not hear and nothing has been said since, in time iOS gives
  /// the app after the call.
  private func tell(_ id: UUID, _ ring: Ring, _ told: Told, tries: Int, time: BackgroundTime) {
    guard words.stands(told, about: id) else {
      note("not told again: \(told.rawValue), since something was said after it", ring.call)
      return time.end()
    }
    let telling = session.dataTask(with: ringRequest(ring, phone: id, told: told)) { [weak self] body, response, _ in
      guard let self = self, self.words.stands(told, about: id) else { return time.end() }
      let status = (response as? HTTPURLResponse)?.statusCode
      note("told the server \(told.rawValue): \(status.map(String.init) ?? "no answer")", ring.call)
      guard let wait = tellAgain(after: tries, status: status) else {
        self.words.settle(told, about: id)
        self.telling[id] = nil
        if told == .answered, heard(status) { self.happened(.heardOfAnswer(id, readAnswer(status: status, body: body))) }
        return time.end()
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + wait) { self.tell(id, ring, told, tries: tries + 1, time: time) }
    }
    self.telling[id] = telling
    telling.resume()
  }

  // MARK: The system call

  func providerDidReset(_ provider: CXProvider) {
    note("iOS dropped every call", rules.call)
    happened(.reset)
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard rules.canAnswer(action.callUUID) else { return action.fail() }
    note("answered", rules.call)
    setSoundForACall()
    action.fulfill()
    happened(.answered(action.callUUID))
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    note("declined, or hung up on the call screen", rules.call)
    happened(.hungUp(action.callUUID))
    action.fulfill()
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    note("sound on", rules.call)
    happened(.soundOn)
  }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    note("sound off", rules.call)
    happened(.soundOff)
  }
}

#if targetEnvironment(simulator)
  /// The Simulator has CallKit but no call screen: it takes the report of a call and ends the call itself at once. So an
  /// alert over the app stands in for the screen, and its answer brings the sound's two steps as CallKit does.
  private final class SimulatorCallScreen {
    private var alert: UIAlertController?
    private var id: UUID?
    private var answered = false

    func show(_ id: UUID, name: String, _ happened: @escaping (RingEvent) -> Void) {
      // A second call has no room on the screen; it is only reported and ended.
      if self.id == nil {
        self.id = id
        answered = false
        let alert = UIAlertController(title: name, message: "The Simulator has no call screen, so this stands in for it.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Decline", style: .destructive) { _ in
          self.id = nil
          note("declined on the stand-in")
          happened(.hungUp(id))
        })
        alert.addAction(UIAlertAction(title: "Answer", style: .default) { _ in
          self.answered = true
          note("answered on the stand-in")
          happened(.answered(id))
          happened(.soundOn)
        })
        self.alert = alert
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        windows.first { $0.rootViewController != nil }?.rootViewController?.present(alert, animated: false)
      }
      DispatchQueue.main.async { happened(.shown(id)) }
    }

    func end(_ id: UUID, _ happened: @escaping (RingEvent) -> Void) {
      guard self.id == id else { return }
      self.id = nil
      alert?.dismiss(animated: false)
      alert = nil
      if answered { DispatchQueue.main.async { happened(.soundOff) } }
    }
  }
#endif

// MARK: The missed call's notification

/// Leave a missed call's notification, silent as the phone's own, one per call. iOS shows none without the permission
/// the page asks for.
private func leaveMissedCall(_ ring: Ring) {
  guard let words = ring.missed else { return note("a missed call with no words: no notification", ring.call) }
  let content = UNMutableNotificationContent()
  content.title = words.title
  content.body = words.body
  content.userInfo = [missedAddressKey: missedAddress, missedMark: true]
  UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "app-kit-missed-call-\(ring.call)", content: content, trigger: nil)) { error in
    note(error.map { "no missed call's notification: \($0.localizedDescription)" } ?? "left a missed call's notification", ring.call)
  }
}

/// Marks a notification as this plugin's, so a tap on any other goes to whoever made it.
private let missedMark = "app-kit-missed-call"

/// The notification center has one delegate for the whole app. This one takes a missed call's notification and passes
/// every other to the delegate that was there, such as Tauri's notification plugin's. In an app that also has iPhone
/// notifications, whichever of the two took it last answers a tap on a missed call: both open the address under `url`.
private final class MissedCalls: NSObject, UNUserNotificationCenterDelegate {
  static let shared = MissedCalls()
  private weak var others: UNUserNotificationCenterDelegate?

  /// At the plugin's start, before launch finishes, for a tap that starts the app, and again once the window loads,
  /// after every plugin has started.
  func listen() {
    let center = UNUserNotificationCenter.current()
    if center.delegate === self { return }
    others = center.delegate
    center.delegate = self
  }

  private func isMissedCall(_ notification: UNNotification) -> Bool {
    notification.request.content.userInfo[missedMark] != nil
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    if isMissedCall(notification) { return completionHandler([.banner, .list]) }
    if others?.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler) == nil {
      completionHandler([])
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    guard isMissedCall(response.notification) else {
      if others?.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler) == nil {
        completionHandler()
      }
      return
    }
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
      note("a missed call's notification tapped")
      keepAddress(missedAddress)
    }
    completionHandler()
  }
}

// MARK: The page

/// The event that tells an open page to take the address now (`ADDRESS_EVENT` in tauri/calls/names.ts). It carries
/// nothing: the page asks for the address, so nothing from a push is written into a script.
private let addressEvent = "app-kit-call-address"
/// The event that tells an open page Apple gave the phone a token (`DEVICE_EVENT`), for its server to hear of it.
private let deviceEvent = "app-kit-ringing-device"

/// The address the page is to open, kept until it takes it. Not the plugin instance's, since a call can be answered, or
/// a notification tapped, before the window exists.
private var keptAddress: String?
private let keptLock = NSLock()
private weak var pageWebview: WKWebView?

private func keepAddress(_ address: String) {
  keptLock.lock()
  keptAddress = address
  keptLock.unlock()
  tellPage(addressEvent)
}

private func tellPage(_ event: String) {
  DispatchQueue.main.async {
    pageWebview?.evaluateJavaScript("window.dispatchEvent(new Event('\(event)'))")
  }
}

final class CallsPlugin: Plugin {
  override func load(webview: WKWebView) {
    pageWebview = webview
    MissedCalls.shared.listen()
  }
}

/// An answer to the plugin's Rust, which frees it with `calls_free`.
private func json(_ value: Any) -> UnsafeMutablePointer<CChar>? {
  let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
  return strdup(data.flatMap { String(data: $0, encoding: .utf8) } ?? "null")
}

@_cdecl("init_plugin_calls")
func initPlugin() -> Plugin {
  MissedCalls.shared.listen()
  return CallsPlugin()
}

@_cdecl("calls_start")
func callsStart(_ site: UnsafePointer<CChar>, _ debug: Bool) {
  Calls.shared.start(site: String(cString: site), debug: debug)
}

/// The phone's token as JSON, or null when Apple gives none within ten seconds. Blocks, so never on the main thread.
@_cdecl("calls_token")
func callsToken() -> UnsafeMutablePointer<CChar>? {
  let token = Calls.shared.waitForToken(seconds: tokenSeconds)
  return json(token.isEmpty ? NSNull() : token)
}

/// The kept address as JSON, once, or null.
@_cdecl("calls_take_address")
func callsTakeAddress() -> UnsafeMutablePointer<CChar>? {
  keptLock.lock()
  defer { keptLock.unlock() }
  let address = keptAddress
  keptAddress = nil
  if let address = address { note("the page took \(address)") }
  return json(address ?? NSNull())
}

/// Ask the person to allow notifications, with the same choices iPhone notifications asks for, since iOS asks once for
/// the app. Answers whether they are allowed. Blocks until the person has answered.
@_cdecl("calls_ask_for_notifications")
func callsAskForNotifications() -> Bool {
  let answered = DispatchSemaphore(value: 0)
  var granted = false
  UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { allowed, error in
    if let error = error { note("could not ask for notifications: \(error.localizedDescription)") }
    granted = allowed
    answered.signal()
  }
  answered.wait()
  return granted
}

/// On the Simulator, which Apple sends no calls to, ring for a push given as JSON, as if Apple had sent it, with an alert
/// in place of the call screen. False in an app built for a phone, where only Apple's push rings.
@_cdecl("calls_ring_simulator")
func callsRingSimulator(_ push: UnsafePointer<CChar>) -> Bool {
  #if targetEnvironment(simulator)
    guard let given = try? JSONSerialization.jsonObject(with: Data(String(cString: push).utf8)), let payload = given as? [String: Any] else { return false }
    DispatchQueue.main.async { Calls.shared.pushed(payload) }
    return true
  #else
    return false
  #endif
}

@_cdecl("calls_free")
func callsFree(_ text: UnsafeMutablePointer<CChar>?) {
  free(text)
}

#if targetEnvironment(simulator)
  private let tokenSeconds: TimeInterval = 2
#else
  private let tokenSeconds: TimeInterval = 10
#endif
