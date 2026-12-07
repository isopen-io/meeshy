import XCTest
@testable import Meeshy
import MeeshySDK

/// #22601 — l'entrée « My Kernel » des réglages n'existe que sur un serveur qui
/// sert le Kernel : jamais grisée, jamais « bientôt », simplement absente.
@MainActor
final class KernelEntryAvailabilityTests: XCTestCase {

    private static let origin = "https://gate.meeshy.me"

    private func memory() -> GatewayCapabilityMemory {
        let suite = "KernelEntryAvailabilityTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return GatewayCapabilityMemory(defaults: defaults)
    }

    private static let routeNotFound = Data(#"{"message":"Route GET:/api/v1/me/kernel not found","error":"Not Found","statusCode":404}"#.utf8)

    func test_isShown_onlyWhenTheServerServesTheKernel() {
        XCTAssertTrue(KernelEntryAvailability.isShown(.served, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.absent, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.unknown, hasClient: true))
    }

    func test_resolve_unknownServer_readsTheStatusOnce_andShowsWhatItLearned() async {
        let memory = memory()
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(memory: memory, origin: Self.origin) {
            reads += 1
            memory.observe(.kernel, origin: Self.origin, status: 200, body: Data())
        }
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(verdict, .served)
    }

    func test_resolve_serverWithoutTheRoute_hidesTheEntry() async {
        let memory = memory()
        let verdict = await KernelEntryAvailability.resolve(memory: memory, origin: Self.origin) {
            memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        }
        XCTAssertEqual(verdict, .absent)
        XCTAssertFalse(KernelEntryAvailability.isShown(verdict, hasClient: true))
    }

    func test_resolve_knownVerdict_costsNoRequest() async {
        let memory = memory()
        memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(memory: memory, origin: Self.origin) { reads += 1 }
        XCTAssertEqual(reads, 0)
        XCTAssertEqual(verdict, .absent)
    }
}
