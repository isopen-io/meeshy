import XCTest
@testable import Meeshy
import MeeshySDK
@testable import MeeshyUI

/// #23601 — le détail lit TOUTES les conversations d'une communauté, page
/// après page : la passerelle en sert vingt par page, et l'appel sans
/// pagination cachait le reste sans le dire.
@MainActor
final class CommunityDetailConversationsPagingTests: XCTestCase {

    private func conversations(_ ids: [String]) -> [APIConversation] {
        let payload: [[String: Any]] = ids.map { ["id": $0, "type": "group", "identifier": $0, "title": $0, "createdAt": "2026-10-01T10:00:00Z"] }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let decoded = try? decoder.decode([APIConversation].self, from: data) else { return [] }
        return decoded
    }

    private func ids(_ range: ClosedRange<Int>) -> [String] {
        range.map { "conv-\($0)" }
    }

    private func memberService(pages: [Int: Result<OffsetPaginatedAPIResponse<[APIConversation]>, Error>]) -> MockCommunityService {
        let service = MockCommunityService()
        service.getResult = .success(CommunityStubs.community(createdBy: "u-creator", members: nil, currentUserRole: "member"))
        service.conversationPages = pages
        return service
    }

    func test_load_membre_litLaPremierePage_etSaitQuIlEnReste() async {
        let service = memberService(pages: [0: .success(CommunityStubs.page(conversations(ids(1...20)), hasMore: true))])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })

        await viewModel.load()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...20))
        XCTAssertTrue(viewModel.hasMoreConversations)
        XCTAssertEqual(service.conversationPageOffsets, [0])
    }

    func test_loadMoreConversations_ajouteLaPageSuivante_auBoutDeLaListe() async {
        let service = memberService(pages: [
            0: .success(CommunityStubs.page(conversations(ids(1...20)), hasMore: true)),
            20: .success(CommunityStubs.page(conversations(ids(21...25)), hasMore: false)),
        ])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()

        await viewModel.loadMoreConversations()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...25))
        XCTAssertFalse(viewModel.hasMoreConversations)
        XCTAssertEqual(service.conversationPageOffsets, [0, 20])
    }

    func test_loadMoreConversations_sansSuite_neDemandeRien() async {
        let service = memberService(pages: [0: .success(CommunityStubs.page(conversations(ids(1...3)), hasMore: false))])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()

        await viewModel.loadMoreConversations()

        XCTAssertEqual(service.conversationPageOffsets, [0])
    }

    func test_loadMoreConversations_uneConversationDejaLue_neSeDoublePas() async {
        let service = memberService(pages: [
            0: .success(CommunityStubs.page(conversations(ids(1...20)), hasMore: true)),
            20: .success(CommunityStubs.page(conversations(["conv-20", "conv-21"]), hasMore: false)),
        ])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()

        await viewModel.loadMoreConversations()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...21))
    }

    func test_loadMoreConversations_horsLigne_garde_ceQuiEstLu_etNeBouclePas() async {
        let service = memberService(pages: [
            0: .success(CommunityStubs.page(conversations(ids(1...20)), hasMore: true)),
            20: .failure(URLError(.notConnectedToInternet)),
        ])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()

        await viewModel.loadMoreConversations()
        await viewModel.loadMoreConversations()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...20))
        XCTAssertTrue(viewModel.conversationsPageFailed)
        XCTAssertNil(viewModel.loadFailure)
        XCTAssertEqual(service.conversationPageOffsets, [0, 20])
    }

    func test_retryMoreConversations_apresUnEchec_relitLaPageManquee() async {
        let service = memberService(pages: [
            0: .success(CommunityStubs.page(conversations(ids(1...20)), hasMore: true)),
            20: .failure(URLError(.notConnectedToInternet)),
        ])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()
        await viewModel.loadMoreConversations()
        service.conversationPages[20] = .success(CommunityStubs.page(conversations(ids(21...22)), hasMore: false))

        await viewModel.retryMoreConversations()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...22))
        XCTAssertFalse(viewModel.conversationsPageFailed)
        XCTAssertEqual(service.conversationPageOffsets, [0, 20, 20])
    }

    func test_loadMoreConversations_visiteur_neDemandeRien() async {
        let service = MockCommunityService()
        service.getResult = .success(CommunityStubs.community(createdBy: "u-creator", members: nil, currentUserRole: nil))
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-visitor" })
        await viewModel.load()

        await viewModel.loadMoreConversations()

        XCTAssertTrue(service.conversationPageOffsets.isEmpty)
        XCTAssertFalse(viewModel.hasMoreConversations)
    }

    func test_load_relu_repartDeLaPremierePage() async {
        let service = memberService(pages: [
            0: .success(CommunityStubs.page(conversations(ids(1...20)), hasMore: true)),
            20: .success(CommunityStubs.page(conversations(ids(21...22)), hasMore: false)),
        ])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()
        await viewModel.loadMoreConversations()

        await viewModel.load()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...20))
        XCTAssertTrue(viewModel.hasMoreConversations)
        XCTAssertEqual(service.conversationPageOffsets, [0, 20, 0])
    }

    // MARK: - #21900 — la première page dit son échec, jamais « aucune conversation »

    func test_load_premierePageEchoue_laFicheResteLue_etLOngletDitLEchec() async {
        let service = memberService(pages: [0: .failure(URLError(.notConnectedToInternet))])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })

        await viewModel.load()

        XCTAssertNotNil(viewModel.community)
        XCTAssertNil(viewModel.loadFailure)
        XCTAssertTrue(viewModel.isMember)
        XCTAssertTrue(viewModel.conversationsFirstPageFailed)
        XCTAssertFalse(viewModel.isLoadingConversations)
    }

    func test_retryConversations_apresUnEchec_litLaPremierePage() async {
        let service = memberService(pages: [0: .failure(URLError(.notConnectedToInternet))])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()
        service.conversationPages[0] = .success(CommunityStubs.page(conversations(ids(1...2)), hasMore: false))

        await viewModel.retryConversations()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...2))
        XCTAssertFalse(viewModel.conversationsFirstPageFailed)
        XCTAssertFalse(viewModel.isLoadingConversations)
        XCTAssertEqual(service.conversationPageOffsets, [0, 0])
    }

    func test_retryConversations_sansEchec_neDemandeRien() async {
        let service = memberService(pages: [0: .success(CommunityStubs.page(conversations(ids(1...2)), hasMore: false))])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()

        await viewModel.retryConversations()

        XCTAssertEqual(service.conversationPageOffsets, [0])
    }

    func test_load_relectureEchouee_garde_laListeDejaLue_sansDireLEchec() async {
        let service = memberService(pages: [0: .success(CommunityStubs.page(conversations(ids(1...3)), hasMore: false))])
        let viewModel = CommunityDetailViewModel(communityId: "c1", service: service, currentUserId: { "u-member" })
        await viewModel.load()
        service.conversationPages[0] = .failure(URLError(.notConnectedToInternet))

        await viewModel.load()

        XCTAssertEqual(viewModel.conversations.map(\.id), ids(1...3))
        XCTAssertFalse(viewModel.conversationsFirstPageFailed)
        XCTAssertNil(viewModel.loadFailure)
    }
}
