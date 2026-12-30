import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// #26800 — le journal d'appels se lit sans le code du Kernel : l'appel d'un chat rangé y reste, sans rien qui le nomme.
@MainActor
final class CallJournalPrivacyTests: XCTestCase {

    override func setUp() async throws {
        try await super.setUp()
        await CacheCoordinator.shared.callHistory.invalidateAll()
    }

    override func tearDown() async throws {
        await CacheCoordinator.shared.callHistory.invalidateAll()
        try await super.tearDown()
    }

    private func family(id: String = "family", conversationId: String = "kernel") -> APICallRecord {
        APICallRecord(
            callId: id, conversationId: conversationId, conversationType: "group", conversationTitle: "Famille",
            conversationAvatar: "https://gate.meeshy.me/famille.jpg", mode: "p2p", status: "ended", endReason: "completed",
            direction: "missed", isVideo: true, startedAt: Date(timeIntervalSince1970: 1_798_000_000), durationSec: 60,
            participants: [CallHistoryParticipant(participantId: "p1", userId: "u1", displayName: "Chloé")], reactionCounts: ["❤️": 2]
        )
    }

    private func direct(id: String = "bob", conversationId: String = "dm") -> APICallRecord {
        APICallRecord(
            callId: id, conversationId: conversationId, conversationType: "direct", mode: "p2p", status: "ended",
            direction: "outgoing", isVideo: false, startedAt: Date(timeIntervalSince1970: 1_798_000_100), durationSec: 30,
            peer: CallHistoryPeer(userId: "u2", username: "bob", displayName: "Bob", phoneNumber: "+33600000000")
        )
    }

    private func makeSUT(_ records: [APICallRecord], kernel: DeclaredKernelChats, center: NotificationCenter = NotificationCenter())
        -> (sut: CallsViewModel, service: MockCallHistoryService) {
        let service = MockCallHistoryService()
        service.historyResult = .success(CallHistoryPage(records: records, nextCursor: nil, hasMore: false))
        return (CallsViewModel(service: service, networkMonitor: FakeNetworkMonitor(), kernel: kernel, notificationCenter: center), service)
    }

    func test_aKernelGroupCall_staysInTheJournal_withoutNameFaceNorMembers() async throws {
        let (sut, _) = makeSUT([family(), direct()], kernel: DeclaredKernelChats(["kernel"]))

        await sut.loadCalls()

        XCTAssertEqual(sut.visibleCalls.map(\.callId), ["family", "bob"], "l'appel n'est pas perdu, il est tu")
        let row = try XCTUnwrap(sut.visibleCalls.first)
        XCTAssertEqual(row.displayName(fallback: "Inconnu"), ProtectedConversationName.neutral)
        XCTAssertNil(row.conversationAvatar)
        XCTAssertTrue(row.participants.isEmpty)
        XCTAssertTrue(row.reactionCounts.isEmpty)
        XCTAssertEqual(row.isMissed, true, "manqué, en vidéo, à cette heure : cela reste dit")
        XCTAssertEqual(row.isVideo, true)
        XCTAssertEqual(row.startedAt, family().startedAt)
        XCTAssertEqual(sut.visibleCalls.last, direct(), "un appel ordinaire reste entier")
    }

    /// Un tête-à-tête rangé : son nom, son numéro et « Rappeler » désigneraient la même personne.
    func test_aKernelDirectCall_losesThePersonToo() async throws {
        let (sut, _) = makeSUT([direct()], kernel: DeclaredKernelChats(["dm"]))

        await sut.loadCalls()

        let row = try XCTUnwrap(sut.visibleCalls.first)
        XCTAssertNil(row.peer)
        XCTAssertEqual(row.displayName(fallback: "Inconnu"), ProtectedConversationName.neutral)
    }

    func test_shown_isWhatTheDetailSheetReceives() {
        let (sut, _) = makeSUT([], kernel: DeclaredKernelChats(["kernel"]))

        XCTAssertEqual(sut.shown(family()), family().unnamed(as: ProtectedConversationName.neutral))
        XCTAssertEqual(sut.shown(direct()), direct())
    }

    /// Retrouver l'appel en tapant « Famille » dirait de quel chat il s'agit, même sans son nom.
    func test_search_neverFindsAKernelCall_whetherLocalOrServed() async {
        let (sut, service) = makeSUT([family(), direct()], kernel: DeclaredKernelChats(["kernel"]))
        await sut.loadCalls()

        sut.searchQuery = "Famille"
        XCTAssertTrue(sut.visibleCalls.isEmpty, "avant la réponse du serveur")

        service.historyResultBySearch["Famille"] = .success(CallHistoryPage(records: [family()], nextCursor: nil, hasMore: false))
        await sut.applySearch()
        XCTAssertTrue(sut.visibleCalls.isEmpty, "après la réponse du serveur")
    }

    /// Le champ vidé, la liste tient encore un instant la réponse à « Famille » : elle ne se montre pas pour autant.
    func test_search_justCleared_doesNotFlashTheKernelCall() async {
        let (sut, service) = makeSUT([direct()], kernel: DeclaredKernelChats(["kernel"]))
        service.historyResultBySearch["Famille"] = .success(CallHistoryPage(records: [family()], nextCursor: nil, hasMore: false))
        sut.searchQuery = "Famille"
        await sut.applySearch()

        sut.searchQuery = ""

        XCTAssertTrue(sut.visibleCalls.isEmpty)
    }

    func test_rangingTheChat_redrawsTheOpenJournal() async {
        let kernel = DeclaredKernelChats(), center = NotificationCenter()
        let (sut, _) = makeSUT([family()], kernel: kernel, center: center)
        await sut.loadCalls()
        XCTAssertEqual(sut.visibleCalls.first?.conversationTitle, "Famille")
        let redrawn = expectation(description: "le journal se redessine")
        redrawn.assertForOverFulfill = false
        let watch = sut.objectWillChange.sink { redrawn.fulfill() }

        kernel.ids = ["kernel"]
        center.post(name: .conversationContentLocksDidChange, object: nil)

        await fulfillment(of: [redrawn], timeout: 2)
        watch.cancel()
        XCTAssertEqual(sut.visibleCalls.first?.conversationTitle, ProtectedConversationName.neutral)
    }

    /// La fiche ouverte lit l'enregistrement tu, et ne charge pas ce qui s'est dit dans une conversation à code.
    func test_theDetailSheet_isGivenTheSilencedCall_andSkipsTheTranscriptOfAProtectedChat() throws {
        let contacts = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Contacts")
        let tab = AppSourceGuard.stripComments(try String(contentsOf: contacts.appendingPathComponent("CallsTab.swift"), encoding: .utf8))
        let sheet = AppSourceGuard.stripComments(try String(contentsOf: contacts.appendingPathComponent("CallDetailSheet.swift"), encoding: .utf8))

        XCTAssertTrue(tab.contains("CallDetailSheet(record: viewModel.shown(record))"))
        let gate = try XCTUnwrap(sheet.range(of: "ConversationLockManager.shared.mayBeLocked(record.conversationId)"))
        let load = try XCTUnwrap(sheet.range(of: "CallTranscriptLoader.load(callId: record.callId)"))
        XCTAssertLessThan(gate.lowerBound, load.lowerBound)
    }
}
