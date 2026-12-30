// swift-tools-version:6.0
// A Swift Mac app's updates from its own signed feed, on Sparkle: a quiet check when the app comes forward, at most
// hourly, the newer build downloaded and offered as "Update to <version>", and Check for Updates… with its result in the
// menu item itself. A package of its own beside swift/mac-app, so an app that builds the Mac app package with bare swiftc
// needs Sparkle only once it takes updates. An Xcode or Swift package app adds this folder, as the kit bun installed holds
// it, as a local package; a bare swiftc build compiles Sources/AppUpdates into a module of its own against the Sparkle
// framework `app-kit mac sparkle` fetches (README.md, "Updates for a Swift app"). The Sparkle version here is
// swift/mac-release/sparkle.ts's, which test/swift-update-words.test.ts holds.
import PackageDescription

let package = Package(
    name: "AppUpdates",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "AppUpdates", targets: ["AppUpdates"]),
    ],
    dependencies: [
        .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.10.1"),
    ],
    targets: [
        .target(name: "AppUpdates", dependencies: [.product(name: "Sparkle", package: "Sparkle")]),
        .testTarget(name: "AppUpdatesTests", dependencies: ["AppUpdates", .product(name: "Sparkle", package: "Sparkle")]),
    ]
)
