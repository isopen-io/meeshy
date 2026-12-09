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

    /// Une réponse BIEN FORMÉE (320 octets, points Ristretto valides) mais
    /// calculée pour une AUTRE requête que celle de ce `startLogin` (fixture
    /// figée) : elle se désérialise, puis l'enveloppe et le MAC serveur ne se
    /// vérifient pas. Le client doit rendre `nil` SANS lever d'erreur — c'est ce
    /// `nil` qui déclare l'abandon et fait compter l'échec. Aucun `try?` : une
    /// erreur ferait tomber le témoin au lieu de le faire passer. Le refus d'un
    /// serveur au `ServerSetup` différent, lui, est exercé dynamiquement côté
    /// Rust (`right_code_against_a_server_with_another_setup_yields_none`).
    /// Fixture produite par `@serenity-kit/opaque` 1.1.0 (identité `meeshy-kernel`).
    func test_nativeClient_finishLogin_withAWellFormedResponseToAnotherRequest_returnsNilWithoutThrowing() async throws {
        guard let client = KernelOpaqueProvider.current else { throw XCTSkip("client OPAQUE non embarqué dans ce build") }
        let login = try await client.startLogin(code: "correct-horse-7")
        XCTAssertEqual(Data(base64URLOrStandard: Self.staleLoginResponse)?.count, 320)
        let outcome = try await client.finishLogin(code: "correct-horse-7", state: login.state, response: Self.staleLoginResponse)
        XCTAssertNil(outcome)
    }

    /// Une réponse MAL FORMÉE n'est pas un code faux : elle lève, et n'ouvre rien.
    func test_nativeClient_finishLogin_withAMalformedResponse_throws() async throws {
        guard let client = KernelOpaqueProvider.current else { throw XCTSkip("client OPAQUE non embarqué dans ce build") }
        let login = try await client.startLogin(code: "correct-horse-7")
        do {
            _ = try await client.finishLogin(code: "correct-horse-7", state: login.state, response: String(repeating: "A", count: 428))
            XCTFail("une réponse mal formée doit lever")
        } catch {}
    }

    private static let staleLoginResponse =
        "BgPse4V-n0GcvgFLYut8prkKVyilAZyUAMJ9vBlqFgOiSaPhXLX6CTAjfbN1lwLvNV2-LMNACWFvnObkXc1EwmszjhRSNz7VRP5QarinssukTI-ZVY3UcWg65ZEpbmRY_fnuMeB7SCxcGm96GCcuqtTaI0zDhUmHGjCfJb3ESsTLqCYvine8Fpd90NdoDnpRU6DsZnvLK_XTDT3djq_8JzO_xuP01x25mkVyah0F9MZl6O97EAtDlZhGsZhzityKshoH_0LBG-x_LZm7WjAxdEN-TJTr0g3qrc39ScB8_UEaDt6669iVEzm_TpN9G5CJCmbi-lrpi9zCwGJXdOfETdijdsnotPrWJyyAzVUdRmslgBwrJaVuKvexQBby_WXJXoBJvkDXkfd66MznaUrj5bEkYpuMX1oc508imZmhBSE"
}

private extension Data {
    init?(base64URLOrStandard text: String) {
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        self.init(base64Encoded: s)
    }
}
