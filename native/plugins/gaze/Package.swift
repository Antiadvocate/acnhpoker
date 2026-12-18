// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "HyperGaze",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "HyperGaze", targets: ["GazePlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor.git", from: "9.0.0")
    ],
    targets: [
        .target(
            name: "GazePlugin",
            dependencies: [.product(name: "Capacitor", package: "capacitor")],
            path: "ios/Sources/GazePlugin")
    ]
)
