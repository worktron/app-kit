// swift-tools-version:5.3

import PackageDescription

let package = Package(
  name: "tauri-plugin-calls",
  platforms: [
    .iOS(.v14),
  ],
  products: [
    .library(
      name: "tauri-plugin-calls",
      type: .static,
      targets: ["tauri-plugin-calls"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-calls",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)
