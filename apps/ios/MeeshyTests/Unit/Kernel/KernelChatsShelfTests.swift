import MeeshySDK
import XCTest
@testable import Meeshy

/// La puce « Chats » du Kernel et l'action qui y range un chat protégé (#26777).
@MainActor
final class KernelChatsShelfTests: XCTestCase {

    private func makeConversation(_ id: String, minutesAgo: Double) -> MeeshyConversation {
        MeeshyConversation(id: id, identifier: id, type: .group, title: id,
                           lastMessageAt: Date(timeIntervalSince1970: 1_800_000_000 - minutesAgo * 60))
    }

    // MARK: - Les lignes

    func test_known_listsOnlyTheKeptChats_mostRecentFirst() async {
        let cached = [makeConversation("vieux", minutesAgo: 60), makeConversation("ailleurs", minutesAgo: 1), makeConversation("neuf", minutesAgo: 5)]
        let sut = KernelChatsLister(cached: { cached }, fetch: { _ in nil })

        let rows = await sut.known(["vieux", "neuf"])

        XCTAssertEqual(rows.map(\.id), ["neuf", "vieux"])
        XCTAssertTrue(rows.allSatisfy { $0.conversation != nil })
    }

    /// Un chat que l'appareil n'a plus en cache se demande au serveur ; les autres ne se redemandent pas.
    func test_completed_asksTheServerForWhatTheCacheMisses() async {
        let cached = [makeConversation("neuf", minutesAgo: 5)], missing = makeConversation("absent", minutesAgo: 1)
        var asked: [String] = []
        let sut = KernelChatsLister(cached: { cached }, fetch: { id in asked.append(id); return missing })

        let rows = await sut.completed(await sut.known(["neuf", "absent"]))

        XCTAssertEqual(asked, ["absent"])
        XCTAssertEqual(rows.map(\.id), ["absent", "neuf"])
        XCTAssertNotNil(rows.first?.conversation)
    }

    /// Hors ligne, il reste une ligne, et on peut encore l'en sortir : un chat rangé ne se perd pas en silence.
    func test_completed_whenTheServerDoesNotAnswer_keepsALineForTheChat() async {
        let sut = KernelChatsLister(cached: { [] }, fetch: { _ in nil })

        let rows = await sut.completed(await sut.known(["absent"]))

        XCTAssertEqual(rows.map(\.id), ["absent"])
        XCTAssertNil(rows.first?.conversation)
    }

    /// Le visage d'un direct porte la présence de son pair ; un groupe n'a personne à montrer en ligne.
    func test_peer_isTheOtherPersonOfADirectChat_andNobodyInAGroup() {
        var direct = MeeshyConversation(id: "d", identifier: "d", type: .direct, title: "Awa")
        direct.participantUserId = "awa"
        var group = makeConversation("g", minutesAgo: 1)
        group.participantUserId = "awa"

        XCTAssertEqual(KernelChatRowView.peer(of: direct), "awa")
        XCTAssertNil(KernelChatRowView.peer(of: group))
    }

    // MARK: - Un Kernel qui n'existe plus rend ses chats

    func test_isGone_onlyWhenTheKernelDoesNotExist_neverOnADoubt() {
        XCTAssertTrue(KernelChatsShelf.isGone(.intro))
        XCTAssertTrue(KernelChatsShelf.isGone(.destroyed(at: nil, cause: .unknown)))
        for phase in [KernelPhase.loading, .unavailable, .open, .failed("panne")] {
            XCTAssertFalse(KernelChatsShelf.isGone(phase), "\(phase)")
        }
    }

    // MARK: - Ranger

    private func makeMove(_ state: @escaping @MainActor () async throws -> KernelStatus)
        -> (sut: ConversationKernelMove, moved: () -> [String]) {
        var moved: [String] = []
        let sut = ConversationKernelMove(status: state, move: { id in moved.append(id); return true })
        return (sut, { moved })
    }

    private func status(_ json: String) throws -> KernelStatus {
        try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(json.utf8))
    }

    /// Le code du chat se demande avant tout rangement (#26897).
    func test_readiness_withAKernel_asksTheCode_andMovesNothing() async throws {
        let active = try KernelVaultModelTests.status(failures: 0, before: 3)
        let (sut, moved) = makeMove({ active })

        let readiness = await sut.readiness()

        XCTAssertEqual(readiness, .asksCode)
        XCTAssertEqual(moved(), [])
    }

    /// Sans Kernel, le chat reste où il est : on ne l'enferme pas dans un coffre qui n'existe pas.
    func test_readiness_withoutAKernel_asksForOne_andNoCode() async throws {
        let none = try status(#"{"state":"NONE","supportedFolders":["KEPT"]}"#)
        let (sut, moved) = makeMove({ none })

        let readiness = await sut.readiness()

        XCTAssertEqual(readiness, .needsKernel)
        XCTAssertEqual(moved(), [])
    }

    func test_readiness_whenTheServerDoesNotAnswer_saysSo_andAsksNoCode() async {
        let (sut, moved) = makeMove({ throw URLError(.notConnectedToInternet) })

        let readiness = await sut.readiness()

        XCTAssertEqual(readiness, .failed)
        XCTAssertEqual(moved(), [])
    }

    /// Du balayage au rangement : la feuille du code entre les deux, dont seul le succès range.
    func test_theSwipe_presentsTheCodeSheet_andOnlyItsSuccessMoves() throws {
        let rows = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+RowBuilder.swift"))
        XCTAssertTrue(rows.contains("keepInKernel: { ConversationKernelMove.begin($0, mode: $lockSheetMode, sheet: $sheetTargets.lockSheet) { conversationViewModel.shelves.scope.showsProtected } }"))

        let sheets = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+Presentations.swift"))
        XCTAssertTrue(sheets.contains("if case .moveToKernel = lockSheetMode { return ConversationKernelMove.finish("))

        let move = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/ConversationKernelMove.swift"))
        XCTAssertTrue(move.contains("guard sheet.wrappedValue == nil, isShown() else { return }"))
        XCTAssertTrue(move.contains("mode.wrappedValue = .moveToKernel"))
        XCTAssertTrue(move.contains("ConversationLockManager.shared.moveToKernelBehindCode($0)"))
    }
}
