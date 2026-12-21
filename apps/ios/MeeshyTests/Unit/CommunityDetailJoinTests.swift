import XCTest
@testable import Meeshy
import MeeshySDK
@testable import MeeshyUI

/// #18290 N4 — « Rejoindre » ne part qu'une fois, et une adhésion qui n'est pas
/// passée se dit sous le bouton.
@MainActor
final class CommunityDetailJoinTests: XCTestCase {

    private func makeSUT(service: MockCommunityService = MockCommunityService()) -> CommunityDetailViewModel {
        CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-visitor" })
    }

    func test_join_unDoubleToucher_nEnvoieQuUneAdhesion() async {
        let service = MockCommunityService()
        let inFlight = JoinInFlight()
        service.onJoin = { await inFlight.hold() }
        let viewModel = makeSUT(service: service)

        let first = Task { await viewModel.joinCommunity() }
        while !inFlight.isHeld { await Task.yield() }
        await viewModel.joinCommunity()
        inFlight.release()
        await first.value

        XCTAssertEqual(service.joinCallCount, 1)
        XCTAssertFalse(viewModel.isJoining, "l'adhésion finie rend la main")
    }

    func test_join_horsLigne_leDitSansInviterARien() async {
        let service = MockCommunityService()
        service.joinResult = .failure(MeeshyError.network(.noConnection))
        let viewModel = makeSUT(service: service)

        await viewModel.joinCommunity()

        XCTAssertEqual(viewModel.joinFailure, .offline)
        XCTAssertFalse(viewModel.isJoining)
        XCTAssertFalse(viewModel.isMember)
    }

    func test_join_pannePasserelle_ditLEchec() async {
        let service = MockCommunityService()
        service.joinResult = .failure(MeeshyError.server(statusCode: 500, message: "boom"))
        let viewModel = makeSUT(service: service)

        await viewModel.joinCommunity()

        XCTAssertEqual(viewModel.joinFailure, .failed)
    }

    func test_join_refusNomme_garderSesPropresMots() async {
        let service = MockCommunityService()
        let body = Data(#"{"success":false,"error":"declined recently","code":"COMMUNITY_JOIN_COOLDOWN"}"#.utf8)
        service.joinResult = .failure(MeeshyError.forbidden(reason: "declined recently", body: body))
        let viewModel = makeSUT(service: service)

        await viewModel.joinCommunity()

        XCTAssertEqual(viewModel.joinRefusal, .cooldown)
        XCTAssertNil(viewModel.joinFailure, "le délai se dit par le refus, pas par « Échec »")
    }

    func test_join_dejaMembre_relitLaFicheSansEchec() async {
        let service = MockCommunityService()
        service.joinResult = .failure(MeeshyError.server(statusCode: 409, message: "You are already a member of this community"))
        let viewModel = makeSUT(service: service)

        await viewModel.joinCommunity()

        XCTAssertNil(viewModel.joinFailure, "l'état voulu est atteint")
        XCTAssertEqual(service.getCallCount, 1, "la fiche servie dit l'adhésion")
    }

    func test_join_nouvelEssaiApresEchec_effaceLEchec() async {
        let service = MockCommunityService()
        service.joinResult = .failure(MeeshyError.network(.noConnection))
        let viewModel = makeSUT(service: service)
        await viewModel.joinCommunity()

        service.joinResult = .success(.joined(CommunityStubs.member(id: "m", userId: "u-visitor", role: "member")))
        await viewModel.joinCommunity()

        XCTAssertNil(viewModel.joinFailure)
        XCTAssertEqual(service.joinCallCount, 2)
    }

    func test_detailScreen_desactiveRejoindreEnVolEtDitLEchec() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let source = AppSourceGuard.stripComments(try String(
            contentsOf: root.appendingPathComponent("packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityDetailScreen.swift"),
            encoding: .utf8
        ))

        XCTAssertTrue(source.contains(".disabled(viewModel.isJoining)"), "« Rejoindre » ne repart pas pendant le vol")
        XCTAssertTrue(source.contains("if let failure = viewModel.joinFailure"), "l'échec se dit sous le bouton")
    }
}

/// Tient la PREMIÈRE adhésion en vol jusqu'au relâchement (#23976) : le second toucher
/// arrive donc pendant qu'elle part, quel que soit l'ordonnancement. Toute adhésion
/// suivante passe sans attendre, pour qu'une garde cassée rougisse au lieu de bloquer.
@MainActor
private final class JoinInFlight {
    private var continuation: CheckedContinuation<Void, Never>?
    private(set) var isHeld = false

    func hold() async {
        guard !isHeld else { return }
        isHeld = true
        await withCheckedContinuation { continuation = $0 }
    }

    func release() {
        continuation?.resume()
        continuation = nil
    }
}
