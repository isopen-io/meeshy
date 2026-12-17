import XCTest
@testable import Meeshy

/// Raccrocher un appel audio fabriquait le pipeline de filtres vidéo (un `CIContext` Metal, ~90 ms sur le fil
/// principal) pour seulement lire « filtres actifs : non » dans le relevé de fin : l'écran de fin perdait ses images
/// (#24280). Le relevé lit le pipeline s'il existe déjà, sans jamais le créer.
@MainActor
final class CallTeardownFilterPipelineSourceTests: XCTestCase {

    func test_endOfCallAnalytics_readsTheFiltersWithoutBuildingThePipeline() throws {
        let teardown = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+Teardown.swift"))
        XCTAssertFalse(teardown.contains("videoFilters.config"), "le relevé de fin ne doit pas forcer la création du pipeline")
        XCTAssertTrue(teardown.contains("filtersEnabledNow: webRTCService.videoFiltersEnabledNow"))
    }

    func test_theClientAnswersFromThePipelineOnlyIfItWasBuilt() throws {
        let client = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/WebRTC/P2PWebRTCClient.swift"))
        XCTAssertTrue(client.contains("var videoFiltersEnabledNow: Bool { builtVideoFilterPipeline?.config.isEnabled ?? false }"))
        XCTAssertFalse(client.contains("lazy var videoFilterPipeline"))
    }
}
