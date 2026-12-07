import XCTest
@testable import Meeshy
import MeeshySDK

/// #22695 — le client OPAQUE natif n'existe que dans un build qui l'EMBARQUE
/// (`apps/ios/scripts/kernel-local.sh`, ou la release publiée). Sans lui, le
/// Kernel est absent : aucune entrée, jamais un écran « indisponible ».
@MainActor
final class KernelOpaqueProviderTests: XCTestCase {

    func test_entry_servedButNoClient_isAbsent() {
        XCTAssertFalse(KernelEntryAvailability.isShown(.served, hasClient: false))
    }

    func test_entry_servedWithClient_isShown() {
        XCTAssertTrue(KernelEntryAvailability.isShown(.served, hasClient: true))
    }

    func test_entry_clientButServerWithoutKernel_isAbsent() {
        XCTAssertFalse(KernelEntryAvailability.isShown(.absent, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.unknown, hasClient: true))
    }

    func test_nativeClient_startRegistration_producesARequestAndAState() async throws {
        guard let client = KernelOpaqueProvider.current else { throw XCTSkip("client OPAQUE non embarqué dans ce build") }
        let started = try await client.startRegistration(code: "correct-horse-7")
        XCTAssertEqual(Data(base64URLOrStandard: started.request)?.count, 32)
        XCTAssertFalse(started.state.isEmpty)
    }

    /// Ne prouve QUE ceci : une réponse étrangère n'ouvre jamais rien (erreur
    /// ou `nil`). Le chemin « code faux ⇒ nil ⇒ échec compté » et
    /// l'interopérabilité avec `@serenity-kit/opaque` sont gardés par
    /// `packages/KernelOpaque/scripts/interop.mjs` (kernel-opaque-ffi.yml).
    func test_nativeClient_finishLogin_withAForeignResponse_neverYieldsASession() async throws {
        guard let client = KernelOpaqueProvider.current else { throw XCTSkip("client OPAQUE non embarqué dans ce build") }
        let login = try await client.startLogin(code: "correct-horse-7")
        let forged = String(repeating: "A", count: 428)
        let outcome = try? await client.finishLogin(code: "correct-horse-7", state: login.state, response: forged)
        XCTAssertNil(outcome ?? nil)
    }
}

private extension Data {
    init?(base64URLOrStandard text: String) {
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        self.init(base64Encoded: s)
    }
}
