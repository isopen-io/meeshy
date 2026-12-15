import Foundation
@testable import Meeshy

/// Double de `DirectionsLauncherProviding` : les schémas que « l'appareil » confirme, et ce qui a été ouvert.
@MainActor
final class MockDirectionsLauncher: DirectionsLauncherProviding {
    nonisolated deinit {}

    var installedSchemes: Set<String>
    private(set) var canOpenCallCount = 0
    private(set) var openedURLs: [URL] = []
    private(set) var appleMapsDestinations: [DirectionsDestination] = []

    init(installedSchemes: Set<String> = ["maps"]) {
        self.installedSchemes = installedSchemes
    }

    func canOpen(_ url: URL) -> Bool {
        canOpenCallCount += 1
        guard let scheme = url.scheme else { return false }
        return installedSchemes.contains(scheme)
    }

    func open(_ url: URL) {
        openedURLs.append(url)
    }

    func openAppleMaps(to destination: DirectionsDestination) {
        appleMapsDestinations.append(destination)
    }

    func reset() {
        canOpenCallCount = 0
        openedURLs = []
        appleMapsDestinations = []
    }
}
