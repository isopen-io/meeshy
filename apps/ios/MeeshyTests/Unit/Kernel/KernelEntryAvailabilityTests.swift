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
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) {
            reads += 1
            memory.observe(.kernel, origin: Self.origin, status: 200, body: Data())
        }
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(verdict, .served)
    }

    func test_resolve_serverWithoutTheRoute_hidesTheEntry() async {
        let memory = memory()
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) {
            memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        }
        XCTAssertEqual(verdict, .absent)
        XCTAssertFalse(KernelEntryAvailability.isShown(verdict, hasClient: true))
    }

    func test_resolve_knownVerdict_costsNoRequest() async {
        let memory = memory()
        memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) { reads += 1 }
        XCTAssertEqual(reads, 0)
        XCTAssertEqual(verdict, .absent)
    }
}

/// #22695 — l'onglet Kernel de la feuille Sources suit la loi de l'entrée des
/// réglages : un build qui embarque le client, face à un serveur qui ne sert pas
/// `/me/kernel`, n'offre pas un onglet qui aboutirait à « indisponible ».
@MainActor
final class SourcesKernelTabAvailabilityTests: XCTestCase {

    func test_kernelTab_needsTheServerAndTheClient() {
        XCTAssertTrue(KernelEntryAvailability.sources(.served, hasClient: true).contains(.kernel))
        XCTAssertFalse(KernelEntryAvailability.sources(.absent, hasClient: true).contains(.kernel))
        XCTAssertFalse(KernelEntryAvailability.sources(.unknown, hasClient: true).contains(.kernel))
        XCTAssertFalse(KernelEntryAvailability.sources(.served, hasClient: false).contains(.kernel))
    }

    func test_theOtherTabs_remainWhateverTheKernel() {
        XCTAssertEqual(KernelEntryAvailability.sources(.absent, hasClient: false), [.scenes, .conversations])
    }

    func test_aBuildWithoutTheClient_neverReadsTheKernelStatus() async {
        let suite = "SourcesKernelTabAvailabilityTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(
            hasClient: false, memory: GatewayCapabilityMemory(defaults: defaults), origin: "https://gate.meeshy.me") { reads += 1 }
        XCTAssertEqual(reads, 0)
        XCTAssertFalse(KernelEntryAvailability.isShown(verdict, hasClient: false))
    }
}
