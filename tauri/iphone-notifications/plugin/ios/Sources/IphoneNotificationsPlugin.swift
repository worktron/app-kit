// app-kit's copy of tauri-plugin-mobile-push 0.1.4's Swift side. Changed from the original: the notification delegate is
// set when the plugin starts, and set again once the window loads, so a tap that launches the app is not lost; and a tap
// keeps the notification's page (its `url`) until the page takes it, with an event telling an open page to take it now;
// and a passive notification shows no banner with the app in front; and a silent push's keep list, or the page, removes
// delivered notifications handled elsewhere, even when iOS starts the app in the background with no window, and keeps a
// record of each for the page to read; and a notification can carry the app's buttons, whose press answers the app's
// site in the background, recorded the same way.

import UIKit
import WebKit
import UserNotifications
import Tauri
import ObjectiveC

// MARK: - Token Fetcher (thread-safe async token retrieval)

/// Fetches an APNs device token by registering for remote notifications
/// and blocking until the AppDelegate callback fires.
private class TokenFetcher {
    let semaphore = DispatchSemaphore(value: 0)
    var token: String?
    var error: String?

    func resolve(_ tokenString: String) {
        self.token = tokenString
        semaphore.signal()
    }

    func reject(_ errorMessage: String) {
        self.error = errorMessage
        semaphore.signal()
    }
}

/// The active token fetcher — set during getDeviceToken, read by AppDelegate callbacks.
/// Access is serialized: only one getToken call can be in-flight at a time (guarded by tokenLock).
private var activeTokenFetcher: TokenFetcher?
private let tokenLock = NSLock()

// MARK: - AppDelegate method injection

/// Whether we've already injected APNs methods into the AppDelegate class.
private var apnsDelegateSetUp = false

/// Configured foreground presentation options. Set via FFI at plugin init.
/// Defaults to banner + list + sound + badge for back-compat with 0.1.3 and
/// earlier, which hardcoded this behavior.
private var configuredForegroundPresentation: UNNotificationPresentationOptions =
    [.banner, .list, .sound, .badge]

/// What iOS shows for a notification that arrives with the app in front. These options decide it, so a passive
/// notification, which the server sends to stay quiet, loses its banner here and keeps the rest of the configured options.
private func foregroundPresentation(for notification: UNNotification) -> UNNotificationPresentationOptions {
    var options = configuredForegroundPresentation
    if #available(iOS 15.0, *), notification.request.content.interruptionLevel == .passive {
        options.remove(.banner)
    }
    return options
}

/// UNUserNotificationCenter delegate for foreground notification handling.
/// `willPresent` fires only when the app is in the foreground; backgrounded
/// and locked states bypass this delegate entirely and iOS shows the system
/// banner natively.
private class PushNotificationHandler: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushNotificationHandler()

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        IphoneNotificationsPlugin.instance?.handleNotification(notification.request.content.userInfo)
        completionHandler(foregroundPresentation(for: notification))
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        switch pressDecision(action: response.actionIdentifier, userInfo: userInfo, buttons: currentButtons()) {
        case .tap:
            keepTappedAddress(userInfo)
            completionHandler()
        case .dismissed:
            completionHandler()
        case .skip(let button, let reason):
            NSLog("[iphone-notifications] press of %@: nothing sent, since %@", button, reason)
            let (state, dataAvailable) = appState()
            saveKeepRecord(KeepRecord(source: buttonSource, state: state, sent: sentOf(userInfo), keep: nil, skipped: reason, button: button), dataAvailable: dataAvailable)
            completionHandler()
        case .answer(let button, let request):
            sendAnswer(button: button, request: request, sent: sentOf(userInfo), completionHandler)
        }
    }
}

private func sentOf(_ userInfo: [AnyHashable: Any]) -> Double? {
    (userInfo[sentKey] as? NSNumber)?.doubleValue
}

// MARK: - The notification's buttons

/// The shell's buttons, once it has set them; none when it named none or they were refused.
private var configuredButtons: NotificationButtons?
private let buttonsLock = NSLock()

private func currentButtons() -> NotificationButtons? {
    buttonsLock.lock()
    defer { buttonsLock.unlock() }
    return configuredButtons
}

/// Register the shell's buttons with iOS, from the Rust setup right after the plugin starts, so they are there before
/// launch finishes, which a press that launches the app in the background needs (Apple, "Declaring your actionable
/// notification types"). No button has the `.foreground` option, so a press runs on the iPhone in the background, on the
/// lock screen and on an Apple Watch's copy alike (Apple, "Adding actions to notifications on watchOS"); a destructive
/// one is red. This sets the app's whole list of categories, replacing any another plugin set. Returns how many
/// categories it set, or -1 when they were refused.
@_cdecl("iphone_notifications_set_buttons")
func setButtons(_ json: UnsafePointer<CChar>) -> Int32 {
    switch readNotificationButtons(String(cString: json)) {
    case .failure(let refused):
        NSLog("[iphone-notifications] no buttons registered, since %@", refused.reason)
        return -1
    case .success(let buttons):
        buttonsLock.lock()
        configuredButtons = buttons
        buttonsLock.unlock()
        let categories = buttons.categories.map { category in
            UNNotificationCategory(
                identifier: category.id,
                actions: category.buttons.map { button in
                    UNNotificationAction(identifier: button.id, title: button.title, options: button.destructive ? [.destructive] : [])
                },
                intentIdentifiers: [],
                options: [])
        }
        UNUserNotificationCenter.current().setNotificationCategories(Set(categories))
        NSLog("[iphone-notifications] buttons registered: %@, answering %@",
              buttons.categories.map { "\($0.id) (\($0.buttons.map(\.id).joined(separator: ", ")))" }.joined(separator: "; "), buttons.site)
        return Int32(categories.count)
    }
}

/// Calls its closure the first time only, from any thread.
private final class Once {
    private let lock = NSLock()
    private var done = false
    func first() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if done { return false }
        done = true
        return true
    }
}

/// Refuses every redirect, so an answer, and the code its body carries, goes only to the address on the shell's site. The
/// refused answer comes back as it is, a 3xx, which the record shows.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        NSLog("[iphone-notifications] refused a redirect from %@ to %@", task.originalRequest?.url?.absoluteString ?? "the site", request.url?.absoluteString ?? "elsewhere")
        completionHandler(nil)
    }
}

/// The session answers go through: an ordinary one, never a background session, which a force quit cancels (Apple DTS,
/// forum thread 826318), and one that follows no redirect.
private let answerSession = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)

/// Send a press's answer under a background task. The record is saved, then iOS is told the press is handled, once the
/// site answers, the request fails, `answerSeconds` pass, or iOS ends the background time, whichever comes first. iOS's
/// own end is handled before its handler returns, as Apple asks, or iOS may stop the app instead of suspending it.
private func sendAnswer(button: String, request: URLRequest, sent: Double?, _ completionHandler: @escaping () -> Void) {
    let (state, dataAvailable) = appState()
    let address = request.url?.absoluteString ?? ""
    // Held while a finish checks and saves, so a second finish, such as iOS's handler, returns only once the record of
    // the first is saved, and iOS is never told the press is handled before it is recorded.
    let finishing = NSLock()
    var finished = false
    let ended = Once()
    var backgroundTask = UIBackgroundTaskIdentifier.invalid
    var dataTask: URLSessionDataTask?
    // Tells iOS the press is handled and ends the background time, once, on the main thread.
    let end = {
        guard ended.first() else { return }
        dataTask?.cancel()
        completionHandler()
        if backgroundTask != .invalid { UIApplication.shared.endBackgroundTask(backgroundTask) }
    }
    let finish = { (status: Int?, error: String?) in
        finishing.lock()
        if finished {
            finishing.unlock()
            return
        }
        finished = true
        if let status = status {
            NSLog("[iphone-notifications] press of %@: %@ answered %d", button, address, status)
        } else {
            NSLog("[iphone-notifications] press of %@: %@ did not answer, %@", button, address, error ?? "")
        }
        saveKeepRecord(KeepRecord(source: buttonSource, state: state, sent: sent, keep: nil, button: button, status: status, error: error), dataAvailable: dataAvailable)
        finishing.unlock()
        if Thread.isMainThread { end() } else { DispatchQueue.main.async(execute: end) }
    }
    // iOS runs this on the main thread. It ends the task itself before returning, even when the site's answer already
    // finished the press and queued its end, which would otherwise run only after this returns; its finish waits for
    // that answer's record to be saved first.
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "app-kit notification button") {
        finish(nil, "iOS ended the background time")
        end()
    }
    NSLog("[iphone-notifications] press of %@: sending to %@", button, address)
    let task = answerSession.dataTask(with: request) { _, response, error in
        if let error = error {
            finish(nil, error.localizedDescription)
        } else if let response = response as? HTTPURLResponse {
            finish(response.statusCode, nil)
        } else {
            finish(nil, "the site's answer was not HTTP")
        }
    }
    dataTask = task
    task.resume()
    DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(answerSeconds)) {
        finish(nil, "no answer in \(answerSeconds) seconds")
    }
}

// MARK: - The tapped notification's page

/// The page a tapped notification is about, kept until the page takes it. A file-level variable, not the plugin
/// instance's, since a tap that launches the app can arrive before the window, and so the instance, exists.
private var tappedAddress: String?
private let tappedLock = NSLock()

/// The event that tells an open page to take the address now (`TAPPED_EVENT` in tauri/iphone-notifications/names.ts).
/// It carries nothing: the page asks for the address, so nothing from the notification is written into a script.
private let tappedEvent = "app-kit-notification-tapped"

/// The page's web view, once the window has loaded.
private weak var pageWebview: WKWebView?

private func keepTappedAddress(_ userInfo: [AnyHashable: Any]) {
    guard let address = userInfo["url"] as? String, !address.isEmpty else {
        NSLog("[iphone-notifications] tap on a notification with no url: the app opens where it was")
        return
    }
    tappedLock.lock()
    tappedAddress = address
    tappedLock.unlock()
    NSLog("[iphone-notifications] tap kept %@ for the page", address)
    DispatchQueue.main.async {
        guard let webview = pageWebview else {
            NSLog("[iphone-notifications] no window yet: the page takes the tap when it starts")
            return
        }
        webview.evaluateJavaScript("window.dispatchEvent(new Event('\(tappedEvent)'))")
        NSLog("[iphone-notifications] told the page a tap came in")
    }
}

/// Make this plugin the notification center's delegate. Only one object can be, and tauri-plugin-notification takes
/// it when it starts and drops push taps, so this runs when the plugin starts (before launch finishes, as Apple
/// requires for a tap that launches the app) and again once the window loads, after every plugin has started.
private func takeNotificationDelegate(_ when: String) {
    let center = UNUserNotificationCenter.current()
    if center.delegate === PushNotificationHandler.shared { return }
    if let other = center.delegate {
        NSLog("[iphone-notifications] %@: took the notification delegate from %@, whose taps on local notifications now do nothing", when, NSStringFromClass(type(of: other)))
    }
    center.delegate = PushNotificationHandler.shared
}

/// Copy the kept address into the buffer and clear it, in one locked step, so each tap opens its page once.
/// Returns its length, 0 when no tap is waiting, -1 when it did not fit (it is dropped, never cut short).
@_cdecl("iphone_notifications_take_tapped_address")
func takeTappedAddress(_ buffer: UnsafeMutablePointer<CChar>, _ bufferLen: Int32) -> Int32 {
    tappedLock.lock()
    let address = tappedAddress
    tappedAddress = nil
    tappedLock.unlock()
    guard let address = address else { return 0 }
    let bytes = Array(address.utf8)
    guard bytes.count < Int(bufferLen) else {
        NSLog("[iphone-notifications] dropped a tapped address of %d bytes, longer than %d", bytes.count, bufferLen)
        return -1
    }
    for (i, b) in bytes.enumerated() {
        buffer[i] = CChar(bitPattern: b)
    }
    buffer[bytes.count] = 0
    NSLog("[iphone-notifications] the page took %@", address)
    return Int32(bytes.count)
}

// MARK: - Removing notifications handled elsewhere

/// The payload's keys beside `aps` (`SENT_KEY`, `COVERS_KEY` and `KEEP_KEY` in tauri/iphone-notifications/names.ts).
private let sentKey = "sent"
private let coversKey = "covers"
private let keepKey = "keep"

/// Remove each delivered notification `keepDecision` does not keep. Calls `done` with what it decided and did once iOS's
/// list no longer holds the removed ones, since iOS removes them in its own time (Apple's DTS, forum thread 774856), or
/// after five seconds.
private func removeHandled(keep: [String], before: Double, from source: String, done: @escaping (KeepOutcome) -> Void) {
    let kept = Set(keep.map(identifierOf))
    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { delivered in
        var outcome = KeepOutcome(delivered: delivered.count)
        for notification in delivered {
            let id = notification.request.identifier
            let info = notification.request.content.userInfo
            let facts = DeliveredNotification(
                id: id,
                fromPush: notification.request.trigger is UNPushNotificationTrigger,
                sent: (info[sentKey] as? NSNumber)?.doubleValue,
                covers: info[coversKey] as? [String])
            let decision = keepDecision(for: facts, kept: kept, before: before)
            outcome.count(decision, id: id)
            switch decision {
            case .remove: break
            case .keepNotFromPush: NSLog("[iphone-notifications] %@: kept %@, made on the phone", source, id)
            case .keepSentAfter: NSLog("[iphone-notifications] %@: kept %@, sent after the list", source, id)
            case .keepOnList(let waiting): NSLog("[iphone-notifications] %@: kept %@, since %@ is on the list", source, id, waiting)
            }
        }
        guard !outcome.removed.isEmpty else {
            NSLog("[iphone-notifications] %@: nothing to remove of %d delivered", source, delivered.count)
            done(outcome)
            return
        }
        center.removeDeliveredNotifications(withIdentifiers: outcome.removed)
        NSLog("[iphone-notifications] %@: removing %@", source, outcome.removed.joined(separator: ", "))
        waitUntilRemoved(Set(outcome.removed), until: Date().addingTimeInterval(5)) { left in
            if left > 0 { NSLog("[iphone-notifications] %@: %d still listed after five seconds", source, left) }
            outcome.left = left
            done(outcome)
        }
    }
}

private func waitUntilRemoved(_ ids: Set<String>, until deadline: Date, then: @escaping (Int) -> Void) {
    UNUserNotificationCenter.current().getDeliveredNotifications { delivered in
        let left = delivered.filter { ids.contains($0.request.identifier) }.count
        if left == 0 || Date() >= deadline {
            then(left)
            return
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.2) { waitUntilRemoved(ids, until: deadline, then: then) }
    }
}

// MARK: - The record of each keep list

/// Guards the saved records' read, change and write, since a keep list and the page can land at once.
private let keepRecordLock = NSLock()

/// Tells a phone that is locked from one not unlocked since it started (KeepRecord.swift).
private let unlockMarker = UnlockMarker(file: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("app-kit-iphone-notifications-unlocked"))
private var unlockObserver: NSObjectProtocol?

/// Mark the phone unlocked now, or at its next unlock, for an app iOS started while it was locked, so a push or a press
/// that comes once it locks again is recorded. Main thread only.
private func watchForUnlock() {
    guard unlockObserver == nil else { return }
    if UIApplication.shared.isProtectedDataAvailable { unlockMarker.mark() }
    unlockObserver = NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
        unlockMarker.mark()
    }
}

/// The app's state and whether its saved data can be read, read on the main thread as UIKit requires.
private func appState() -> (state: String, dataAvailable: Bool) {
    let read = { () -> (String, Bool) in
        let app = UIApplication.shared
        let state: String
        switch app.applicationState {
        case .active: state = "in front"
        case .inactive: state = "coming to the front"
        default: state = "in the background"
        }
        return (state, savedRecordsRead(protectedDataAvailable: app.isProtectedDataAvailable, marker: unlockMarker))
    }
    return Thread.isMainThread ? read() : DispatchQueue.main.sync(execute: read)
}

/// Add a record of what a keep list or the page's keep call did. Before the first unlock after a restart the saved
/// records read as none, and writing then would replace them, so nothing is written and the log says why.
private func saveKeepRecord(_ record: KeepRecord, dataAvailable: Bool) {
    guard dataAvailable else {
        NSLog("[iphone-notifications] %@: no record kept, since the phone has not been unlocked since it started and the saved records cannot be read", record.source)
        return
    }
    keepRecordLock.lock()
    defer { keepRecordLock.unlock() }
    let defaults = UserDefaults.standard
    let records = appendingKeepRecord(decodeKeepRecords(defaults.data(forKey: keepRecordKey)), record, now: now())
    defaults.set(encodeKeepRecords(records), forKey: keepRecordKey)
    NSLog("[iphone-notifications] %@: kept a record, %d saved", record.source, records.count)
}

private func now() -> Double {
    (Date().timeIntervalSince1970 * 1000).rounded()
}

/// Clear the records handled at or before `through` (milliseconds since 1970 on the phone's clock; 0 clears none), then
/// copy the rest into the buffer as a JSON array, oldest first, with a closing zero byte. Returns the JSON's length, or
/// when it does not fit, minus the bytes it needs: the records stay, and the caller asks again with that much room.
@_cdecl("iphone_notifications_keep_record")
func keepRecordDirect(_ buffer: UnsafeMutablePointer<CChar>, _ bufferLen: Int32, _ through: Double) -> Int32 {
    keepRecordLock.lock()
    defer { keepRecordLock.unlock() }
    let defaults = UserDefaults.standard
    let saved = decodeKeepRecords(defaults.data(forKey: keepRecordKey))
    let records = clearingKeepRecords(saved, through: through)
    if records.count < saved.count {
        defaults.set(encodeKeepRecords(records), forKey: keepRecordKey)
        NSLog("[iphone-notifications] the page cleared %d records, %d left", saved.count - records.count, records.count)
    }
    switch copyKeepRecords(encodeKeepRecords(records), capacity: Int(bufferLen)) {
    case .needs(let size):
        NSLog("[iphone-notifications] the records need %d bytes, more than %d: kept for the page to ask again", size, bufferLen)
        return -Int32(size)
    case .fits(let bytes):
        for (i, b) in bytes.enumerated() {
            buffer[i] = CChar(bitPattern: b)
        }
        return Int32(bytes.count - 1)
    }
}

/// A push that reached the app: a keep list removes what it leaves out, and anything else is left to iOS. Each one is
/// recorded before iOS is told it is finished, since iOS may stop the app right after.
private func handleBackgroundPush(_ userInfo: [AnyHashable: Any], _ completion: @escaping (UIBackgroundFetchResult) -> Void) {
    let (state, dataAvailable) = appState()
    guard let keep = userInfo[keepKey] as? [String] else {
        NSLog("[iphone-notifications] a push with no keep list reached the app %@: nothing to remove", state)
        saveKeepRecord(KeepRecord(source: "keep list", state: state, sent: (userInfo[sentKey] as? NSNumber)?.doubleValue, keep: nil, skipped: "no keep list"), dataAvailable: dataAvailable)
        completion(.noData)
        return
    }
    guard let before = (userInfo[sentKey] as? NSNumber)?.doubleValue else {
        NSLog("[iphone-notifications] a keep list with no send time: nothing removed, since a late one could remove a newer notification")
        saveKeepRecord(KeepRecord(source: "keep list", state: state, sent: nil, keep: keep.count, skipped: "no send time"), dataAvailable: dataAvailable)
        completion(.noData)
        return
    }
    NSLog("[iphone-notifications] a keep list of %d reached the app %@", keep.count, state)
    removeHandled(keep: keep, before: before, from: "keep list") { outcome in
        saveKeepRecord(KeepRecord(source: "keep list", state: state, sent: before, keep: keep.count, outcome: outcome), dataAvailable: dataAvailable)
        DispatchQueue.main.async { completion(outcome.removed.isEmpty ? .noData : .newData) }
    }
}

/// Whether the app delegate answers background pushes yet.
private var backgroundPushSetUp = false
private var launchObserver: NSObjectProtocol?

/// Give the Tao-generated app delegate class `application:didReceiveRemoteNotification:fetchCompletionHandler:`, which
/// iOS calls for a silent push, even after starting the app in the background for it, when no window or page loads.
/// It has to be there before launch finishes, so this runs when the plugin starts, or once launch finishes when the
/// delegate is not set yet. Main thread only.
private func setUpBackgroundPush(_ when: String) {
    guard !backgroundPushSetUp else { return }
    guard let delegate = UIApplication.shared.delegate else {
        guard launchObserver == nil else { return }
        NSLog("[iphone-notifications] %@: no app delegate yet, so background pushes are set up once launch finishes", when)
        launchObserver = NotificationCenter.default.addObserver(forName: UIApplication.didFinishLaunchingNotification, object: nil, queue: .main) { _ in
            setUpBackgroundPush("launch finished")
        }
        return
    }
    backgroundPushSetUp = true
    if let observer = launchObserver {
        NotificationCenter.default.removeObserver(observer)
        launchObserver = nil
    }
    let cls: AnyClass = type(of: delegate)
    let selector = sel_registerName("application:didReceiveRemoteNotification:fetchCompletionHandler:")
    let block: @convention(block) (AnyObject, UIApplication, NSDictionary, @escaping @convention(block) (UInt) -> Void) -> Void = { _, _, userInfo, completion in
        handleBackgroundPush(userInfo as? [AnyHashable: Any] ?? [:]) { result in completion(result.rawValue) }
    }
    if class_addMethod(cls, selector, imp_implementationWithBlock(block as Any), "v@:@@@?") {
        NSLog("[iphone-notifications] %@: %@ now answers background pushes", when, NSStringFromClass(cls))
    } else {
        NSLog("[iphone-notifications] %@: %@ already answers background pushes, so keep lists are left to it", when, NSStringFromClass(cls))
    }
}

/// Remove what the page says was handled: each delivered notification sent before `before` whose tag is not in
/// `idsJson`, a JSON array of strings. Blocks, so never call it on the main thread. Returns how many it removed, -1
/// when the list does not parse, -2 when iOS did not answer in ten seconds.
@_cdecl("iphone_notifications_keep")
func keepNotificationsDirect(_ idsJson: UnsafePointer<CChar>, _ before: Double) -> Int32 {
    guard let data = String(cString: idsJson).data(using: .utf8),
          let ids = (try? JSONSerialization.jsonObject(with: data)) as? [String] else {
        NSLog("[iphone-notifications] the page's keep list did not parse")
        return -1
    }
    let (state, dataAvailable) = appState()
    let sem = DispatchSemaphore(value: 0)
    var removed = 0
    removeHandled(keep: ids, before: before, from: "page") { outcome in
        saveKeepRecord(KeepRecord(source: "page", state: state, sent: before, keep: ids.count, outcome: outcome), dataAvailable: dataAvailable)
        removed = outcome.removed.count
        sem.signal()
    }
    if sem.wait(timeout: .now() + 10) == .timedOut { return -2 }
    return Int32(removed)
}

/// Injects APNs callback methods into the Tao-generated dynamic AppDelegate class
/// and makes sure this plugin is still the notification center's delegate.
/// Must be called on the main thread.
private func setupApnsDelegateInternal() {
    guard !apnsDelegateSetUp else { return }

    guard let delegate = UIApplication.shared.delegate else {
        NSLog("[iphone-notifications] setupApnsDelegate: no UIApplication.delegate found")
        return
    }

    let cls: AnyClass = type(of: delegate)
    NSLog("[iphone-notifications] Injecting APNs methods into %@", NSStringFromClass(cls))

    // application:didRegisterForRemoteNotificationsWithDeviceToken:
    let didRegisterSel = sel_registerName("application:didRegisterForRemoteNotificationsWithDeviceToken:")
    let didRegisterBlock: @convention(block) (AnyObject, UIApplication, NSData) -> Void = { _, _, tokenNSData in
        let tokenData = tokenNSData as Data
        let tokenString = tokenData.map { String(format: "%02.2hhx", $0) }.joined()
        NSLog("[iphone-notifications] APNs token received: %@...", String(tokenString.prefix(16)))
        activeTokenFetcher?.resolve(tokenString)
        IphoneNotificationsPlugin.instance?.handleToken(tokenData)
    }
    let didRegisterImp = imp_implementationWithBlock(didRegisterBlock as Any)
    if class_addMethod(cls, didRegisterSel, didRegisterImp, "v@:@@") {
        NSLog("[iphone-notifications] Added didRegisterForRemoteNotifications to AppDelegate")
    } else {
        NSLog("[iphone-notifications] didRegisterForRemoteNotifications already exists on AppDelegate")
    }

    // application:didFailToRegisterForRemoteNotificationsWithError:
    let didFailSel = sel_registerName("application:didFailToRegisterForRemoteNotificationsWithError:")
    let didFailBlock: @convention(block) (AnyObject, UIApplication, NSError) -> Void = { _, _, error in
        NSLog("[iphone-notifications] APNs registration failed: %@", error.localizedDescription)
        activeTokenFetcher?.reject(error.localizedDescription)
        IphoneNotificationsPlugin.instance?.handleTokenError(error as Error)
    }
    let didFailImp = imp_implementationWithBlock(didFailBlock as Any)
    if class_addMethod(cls, didFailSel, didFailImp, "v@:@@") {
        NSLog("[iphone-notifications] Added didFailToRegisterForRemoteNotifications to AppDelegate")
    } else {
        NSLog("[iphone-notifications] didFailToRegisterForRemoteNotifications already exists on AppDelegate")
    }

    takeNotificationDelegate("first token request")
    setUpBackgroundPush("first token request")

    apnsDelegateSetUp = true
}

// MARK: - Direct FFI functions (bypass PluginManager dispatch)

/// Configure what iOS shows when a notification arrives while the app is
/// foreground. `options` is the `UNNotificationPresentationOptions` bitmask
/// assembled on the Rust side from `ForegroundPresentationOptions`.
/// Called once from the Rust plugin setup after `register_ios_plugin`.
@_cdecl("iphone_notifications_set_foreground_presentation")
func setForegroundPresentation(_ options: UInt32) {
    configuredForegroundPresentation =
        UNNotificationPresentationOptions(rawValue: UInt(options))
    NSLog("[iphone-notifications] Foreground presentation set: %u", options)
}

/// Request notification permission. Blocks until the user responds (30s timeout).
/// Returns 1 if granted, 0 if denied or error.
@_cdecl("iphone_notifications_request_permission")
func requestPermissionDirect() -> Int32 {
    let sem = DispatchSemaphore(value: 0)
    var granted = false

    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { result, error in
        if let error = error {
            NSLog("[iphone-notifications] requestAuthorization error: %@", error.localizedDescription)
        }
        granted = result
        sem.signal()
    }

    let result = sem.wait(timeout: .now() + 30)
    if result == .timedOut {
        NSLog("[iphone-notifications] requestAuthorization timed out")
        return 0
    }

    NSLog("[iphone-notifications] Permission %@", granted ? "granted" : "denied")
    return granted ? 1 : 0
}

/// Get the APNs device token. Blocks until the token is received or timeout.
/// Writes the hex token string (null-terminated) to buffer.
/// Returns: >0 = token length, -1 = error, -2 = timeout.
@_cdecl("iphone_notifications_get_device_token")
func getDeviceTokenDirect(_ buffer: UnsafeMutablePointer<CChar>, _ bufferLen: Int32, _ timeoutSecs: Int32) -> Int32 {
    // Serialize concurrent calls
    tokenLock.lock()
    defer { tokenLock.unlock() }

    // Ensure APNs delegate is set up
    if !apnsDelegateSetUp {
        if Thread.isMainThread {
            setupApnsDelegateInternal()
        } else {
            DispatchQueue.main.sync {
                setupApnsDelegateInternal()
            }
        }
    }

    let fetcher = TokenFetcher()
    activeTokenFetcher = fetcher

    // Register for remote notifications (must be on main thread)
    DispatchQueue.main.async {
        NSLog("[iphone-notifications] Calling registerForRemoteNotifications...")
        UIApplication.shared.registerForRemoteNotifications()
    }

    // Wait for the token
    let timeout = max(Int(timeoutSecs), 5)
    let result = fetcher.semaphore.wait(timeout: .now() + .seconds(timeout))
    activeTokenFetcher = nil

    if result == .timedOut {
        NSLog("[iphone-notifications] Token request timed out after %ds", timeout)
        return -2
    }

    if let error = fetcher.error {
        NSLog("[iphone-notifications] Token error: %@", error)
        return -1
    }

    guard let token = fetcher.token else {
        NSLog("[iphone-notifications] Token is nil after semaphore signal")
        return -1
    }

    // Write token to buffer
    let bytes = Array(token.utf8)
    guard bytes.count < Int(bufferLen) else {
        NSLog("[iphone-notifications] Token too long for buffer: %d >= %d", bytes.count, bufferLen)
        return -1
    }
    for (i, b) in bytes.enumerated() {
        buffer[i] = CChar(bitPattern: b)
    }
    buffer[bytes.count] = 0

    NSLog("[iphone-notifications] Token (%d chars) written to buffer", bytes.count)
    return Int32(bytes.count)
}

// MARK: - Plugin class (kept for event system + lifecycle)

@objc(IphoneNotificationsPlugin)
public class IphoneNotificationsPlugin: Plugin {
    public static var instance: IphoneNotificationsPlugin?

    override public func load(webview: WKWebView) {
        IphoneNotificationsPlugin.instance = self
        pageWebview = webview
        takeNotificationDelegate("window loaded")
        NSLog("[iphone-notifications] Plugin loaded (webview ready)")
    }

    // MARK: - PluginManager command handlers (kept as fallback)
    // These handle commands routed through run_mobile_plugin / PluginManager.
    // Currently bypassed by the direct FFI functions above.

    @objc override public func requestPermissions(_ invoke: Invoke) {
        NSLog("[iphone-notifications] requestPermissions via PluginManager")
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, error in
            if let error = error {
                invoke.reject(error.localizedDescription)
                return
            }
            invoke.resolve(["granted": granted])
        }
    }

    @objc public func getToken(_ invoke: Invoke) {
        NSLog("[iphone-notifications] getToken via PluginManager")
        DispatchQueue.main.async {
            UIApplication.shared.registerForRemoteNotifications()
        }
        // Token arrives via handleToken() callback from AppDelegate
    }

    // MARK: - Callbacks from AppDelegate injection

    public func handleToken(_ token: Data) {
        let tokenString = token.map { String(format: "%02.2hhx", $0) }.joined()
        NSLog("[iphone-notifications] handleToken: %@...", String(tokenString.prefix(16)))
        self.trigger("token-received", data: ["token": tokenString])
    }

    public func handleTokenError(_ error: Error) {
        NSLog("[iphone-notifications] handleTokenError: %@", error.localizedDescription)
    }

    public func handleNotification(_ userInfo: [AnyHashable: Any]) {
        var data: JSObject = [:]
        for (key, value) in userInfo {
            guard let stringKey = key as? String else { continue }
            if let stringValue = value as? String {
                data[stringKey] = stringValue
            } else if let numberValue = value as? NSNumber {
                data[stringKey] = numberValue.intValue
            }
        }
        self.trigger("notification-received", data: data)
    }
}

// MARK: - Plugin entry point

@_cdecl("init_plugin_iphone_notifications")
func initPlugin() -> Plugin {
    // The AppDelegate's token methods wait for the first getDeviceToken call, since during plugin init
    // UIApplication.shared.delegate may not be set yet (Tao creates it dynamically, and this runs before
    // didFinishLaunchingWithOptions completes). The notification center's delegate needs no AppDelegate, and must be
    // set before launch finishes for iOS to hand over a tap that launched the app.
    takeNotificationDelegate("plugin start")
    let onMain = {
        setUpBackgroundPush("plugin start")
        watchForUnlock()
    }
    if Thread.isMainThread { onMain() } else { DispatchQueue.main.async(execute: onMain) }
    return IphoneNotificationsPlugin()
}
