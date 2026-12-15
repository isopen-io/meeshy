import Foundation
@testable import Meeshy

/// Double de `UnifiedMapPlaceGeocoderProviding` : ce que « le géocodage » rend, et ce qu'on lui a demandé.
@MainActor
final class MockUnifiedMapPlaceGeocoder: UnifiedMapPlaceGeocoderProviding {
    nonisolated deinit {}

    var partsResult: UnifiedMapPlaceParts?
    private(set) var partsCallCount = 0
    private(set) var requestedLatitudes: [Double] = []

    init(partsResult: UnifiedMapPlaceParts? = nil) {
        self.partsResult = partsResult
    }

    func parts(latitude: Double, longitude: Double) async -> UnifiedMapPlaceParts? {
        partsCallCount += 1
        requestedLatitudes.append(latitude)
        return partsResult
    }

    func reset() {
        partsResult = nil
        partsCallCount = 0
        requestedLatitudes = []
    }
}
