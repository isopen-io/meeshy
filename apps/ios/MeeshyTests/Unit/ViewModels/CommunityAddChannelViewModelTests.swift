import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

@MainActor
final class CommunityAddChannelViewModelTests: XCTestCase {

    private func conversation(id: String, communityId: String?) -> APIConversation {
        let community = communityId.map { "\"\($0)\"" } ?? "null"
        return JSONStub.decode("""
        {"id":"\(id)","type":"group","identifier":"mshy_\(id)","title":"T-\(id)","communityId":\(community),"createdAt":"2026-10-01T10:00:00.000Z"}
        """)
    }

    private func makeSUT(
        _ items: [APIConversation],
        community: MockCommunityService = MockCommunityService(),
        conversations: MockConversationService = MockConversationService(),
        keptInKernel: Set<String> = [],
        onAdded: @escaping () -> Void = {}
    ) -> CommunityAddChannelViewModel {
        conversations.listResult = .success(CommunityStubs.page(items))
        return CommunityAddChannelViewModel(
            communityId: "c1",
            onAdded: onAdded,
            communityService: community,
            conversationService: conversations,
            currentUserId: { "u1" },
            keptInKernel: { keptInKernel }
        )
    }

    func test_load_exclutLesConversationsDeLaCommunaute() async {
        let sut = makeSUT([conversation(id: "a", communityId: "c1"), conversation(id: "b", communityId: nil)])

        await sut.load()

        XCTAssertEqual(sut.conversations.map(\.id), ["b"])
        XCTAssertFalse(sut.isLoading)
    }

    /// #26777 — ce qui est rangé dans le Kernel n'est nommé par aucun choix, première page ou suivante.
    func test_load_neverOffersAKernelChat() async {
        let sut = makeSUT([conversation(id: "a", communityId: nil), conversation(id: "k", communityId: nil)], keptInKernel: ["k"])

        await sut.load()
        XCTAssertEqual(sut.conversations.map(\.id), ["a"])
        XCTAssertNil(sut.titles["k"])

        await sut.loadMore()
        XCTAssertEqual(sut.conversations.map(\.id), ["a"])
        XCTAssertNil(sut.titles["k"])
    }

    /// La page suivante part de ce que le serveur a rendu, pas de ce qu'on en montre : sinon elle en resservait une partie.
    func test_loadMore_startsAfterTheServedPage_notAfterTheShownOne() async {
        let service = MockConversationService()
        let sut = makeSUT([conversation(id: "a", communityId: "c1"), conversation(id: "b", communityId: nil)], conversations: service)
        await sut.load()

        await sut.loadMore()

        XCTAssertEqual(service.lastListOffset, 2)
    }

    func test_tap_conversationDUneAutreCommunaute_demandeConfirmation() async {
        let other = conversation(id: "x", communityId: "c2")
        let sut = makeSUT([other])
        await sut.load()

        sut.handleTap(other)

        XCTAssertTrue(sut.showMoveConfirm)
        XCTAssertEqual(sut.pendingMoveConversation?.id, "x")
    }

    func test_cancelMove_oubliLaConversationEnAttente() async {
        let other = conversation(id: "x", communityId: "c2")
        let sut = makeSUT([other])
        await sut.load()
        sut.handleTap(other)

        sut.cancelMove()

        XCTAssertNil(sut.pendingMoveConversation)
    }

    func test_tap_conversationLibre_ajouteSansConfirmation() async {
        let free = conversation(id: "f", communityId: nil)
        let community = MockCommunityService()
        let sut = makeSUT([free], community: community)
        await sut.load()

        sut.handleTap(free)
        for _ in 0..<50 where community.addConversationCallCount == 0 { await Task.yield() }

        XCTAssertFalse(sut.showMoveConfirm)
        XCTAssertEqual(community.addConversationCallCount, 1)
    }

    // MARK: - Un rattachement plus gros que le plafond se dit avec le plafond servi (#22208)

    private func tooMany(_ limit: Int) -> MeeshyError {
        .rejected(APIRejection(statusCode: 409, code: CommunityAdditionBudget.tooManyCode, message: "Un même geste…", limit: limit))
    }

    func test_tap_refusTropDEntrants_ditLePlafondServi_etGardeLaConversation() async {
        let free = conversation(id: "f", communityId: nil)
        let community = MockCommunityService()
        community.addConversationError = tooMany(30)
        let sut = makeSUT([free], community: community)
        await sut.load()

        sut.handleTap(free)
        for _ in 0..<50 where sut.errorMessage == nil { await Task.yield() }

        XCTAssertEqual(sut.errorMessage, CommunityAdditionBudget.Refusal.tooMany(limit: 30).text)
        XCTAssertTrue(sut.errorMessage?.contains("30") == true)
        XCTAssertEqual(sut.conversations.map(\.id), ["f"])
    }

    func test_tap_budgetEpuise_ditReessayerPlusTard() async {
        let free = conversation(id: "f", communityId: nil)
        let community = MockCommunityService()
        community.addConversationError = MeeshyError.rejected(APIRejection(
            statusCode: 429, code: CommunityAdditionBudget.refusalCode, message: "Trop"
        ))
        let sut = makeSUT([free], community: community)
        await sut.load()

        sut.handleTap(free)
        for _ in 0..<50 where sut.errorMessage == nil { await Task.yield() }

        XCTAssertEqual(sut.errorMessage, CommunityAdditionBudget.Refusal.throttled.text)
    }
}
