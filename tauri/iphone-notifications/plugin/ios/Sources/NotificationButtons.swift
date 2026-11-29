import Foundation
import UserNotifications

// The buttons on a notification and what a press of one sends, apart from UIKit so `Tests/main.swift` runs them on the
// Mac with bare swiftc. The shell names the buttons and the site with `Builder::notification_buttons`; the plugin sets
// them at start and, on a press, POSTs the payload's answer to the site.

/// The payload's key beside `aps` that holds where a press sends its answer (`ANSWER_KEY` in names.ts).
let answerKey = "answer"

/// The record's source for a press (`BUTTON_SOURCE` in names.ts).
let buttonSource = "button"

/// How long a press may take to reach the site before it is recorded as failed and iOS is told it is done
/// (`ANSWER_SECONDS` in names.ts).
let answerSeconds = 20

struct NotificationButton: Codable, Equatable {
    let id: String
    let title: String
    /// Shown red. A destructive button is never the one an Apple Watch's double tap presses.
    let destructive: Bool
}

struct NotificationCategory: Codable, Equatable {
    let id: String
    let buttons: [NotificationButton]
}

/// What the shell sends at start: where answers go and each category's buttons.
struct NotificationButtons: Codable, Equatable {
    /// The site answers go to: https, or http in a debug build, whose page can be a dev server on the Mac.
    let site: String
    /// Whether this is a debug build, which may answer over http.
    let debug: Bool
    let categories: [NotificationCategory]

    /// The site's address, once `readNotificationButtons` has checked it.
    var siteAddress: URL? { URL(string: site) }

    /// Whether `id` is one of the app's buttons.
    func has(button id: String) -> Bool {
        categories.contains { $0.buttons.contains { $0.id == id } }
    }
}

/// The shell's buttons, or why they are refused: a site that is not https (http allowed in a debug build) or has no
/// host, a category with no id or no buttons, or a button with no id or title. Refused, no buttons are registered, since
/// a button whose press can go nowhere is worse than none.
func readNotificationButtons(_ json: String) -> Result<NotificationButtons, ButtonsRefused> {
    guard let data = json.data(using: .utf8),
          let buttons = try? JSONDecoder().decode(NotificationButtons.self, from: data) else {
        return .failure(ButtonsRefused(reason: "the buttons did not parse"))
    }
    guard let site = buttons.siteAddress, let scheme = site.scheme, let host = site.host, !host.isEmpty else {
        return .failure(ButtonsRefused(reason: "the site \(buttons.site) is not an address"))
    }
    guard scheme == "https" || (buttons.debug && scheme == "http") else {
        return .failure(ButtonsRefused(reason: "the site \(buttons.site) is not https\(buttons.debug ? " or http" : "")"))
    }
    for category in buttons.categories {
        guard !category.id.isEmpty, !category.buttons.isEmpty else {
            return .failure(ButtonsRefused(reason: "a category needs an id and at least one button"))
        }
        for button in category.buttons where button.id.isEmpty || button.title.isEmpty {
            return .failure(ButtonsRefused(reason: "a button of \(category.id) needs an id and a title"))
        }
    }
    return .success(buttons)
}

struct ButtonsRefused: Error, Equatable {
    let reason: String
}

/// What the plugin does with a person's answer to a notification.
enum PressDecision: Equatable {
    /// The notification itself was tapped: open its page, as a tap always has.
    case tap
    /// The person cleared it, which only a category that asks to hear it reports. Nothing to do.
    case dismissed
    /// A button was pressed: send this request to the site.
    case answer(button: String, request: URLRequest)
    /// A button was pressed and nothing is sent, for this reason.
    case skip(button: String, reason: String)
}

/// The decision for `action` (the response's `actionIdentifier`) on a notification whose payload is `userInfo`, with the
/// shell's `buttons`, none when it named none or they were refused. A press sends `{ ...answer.body, button: <id> }` as
/// JSON to the site plus `answer.path`, and only to the site.
func pressDecision(action: String, userInfo: [AnyHashable: Any], buttons: NotificationButtons?) -> PressDecision {
    if action == UNNotificationDefaultActionIdentifier { return .tap }
    if action == UNNotificationDismissActionIdentifier { return .dismissed }
    guard let buttons = buttons, let site = buttons.siteAddress else {
        return .skip(button: action, reason: "the app names no buttons")
    }
    guard buttons.has(button: action) else { return .skip(button: action, reason: "not one of the app's buttons") }
    guard let answer = userInfo[answerKey] as? [String: Any] else {
        return .skip(button: action, reason: "the notification has no answer")
    }
    guard let path = answer["path"] as? String, let address = answerAddress(path: path, site: site) else {
        return .skip(button: action, reason: "the answer's path is not a path on \(buttons.site)")
    }
    var body: [String: Any]
    if let given = answer["body"] {
        guard let object = given as? [String: Any] else { return .skip(button: action, reason: "the answer's body is not an object") }
        body = object
    } else {
        body = [:]
    }
    body["button"] = action
    guard JSONSerialization.isValidJSONObject(body),
          let json = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]) else {
        return .skip(button: action, reason: "the answer's body is not JSON")
    }
    var request = URLRequest(url: address, timeoutInterval: TimeInterval(answerSeconds))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = json
    return .answer(button: action, request: request)
}

/// `path` read on `site`, or none when it is not a path there: it must start with one `/`, since `//host` is another
/// site's address, and land on the site's own scheme, host and port.
func answerAddress(path: String, site: URL) -> URL? {
    guard path.hasPrefix("/"), !path.hasPrefix("//"), let address = URL(string: path, relativeTo: site)?.absoluteURL,
          address.scheme == site.scheme, address.host == site.host, address.port == site.port else { return nil }
    return address
}
