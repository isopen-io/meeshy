import XCTest
import MeeshySDK
@testable import Meeshy

/// La feuille « Résultats du sondage » (#12640), dans ce qu'elle a de pur : ce
/// qu'une clôture manquée dit, qui elle nomme sous une option, et l'entrée
/// « Voir les résultats » du menu d'un message de sondage.
@MainActor
final class PollResultsFaceTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let viewerId = "6a0ad86a6e21a483b4443d01"

    private func rejection(_ code: PollErrorCode, status: Int) -> Error {
        MeeshyError.rejected(APIRejection(statusCode: status, code: code.rawValue, message: "refus"))
    }

    private func authority() -> ConversationMenuAuthority {
        ConversationMenuAuthority(
            viewer: ConversationViewerAuthority(
                id: viewerId,
                participantId: nil,
                hasAccount: true,
                isAnonymous: false,
                platformRoleRaw: "USER",
                conversationRoleRaw: "member",
                isActiveMember: true,
                canSendMessages: true,
                isDeclaredMinor: false
            ),
            conversation: MessageActionPolicy.Conversation(type: "group", encryptionMode: nil)
        )
    }

    private func message(type: Message.MessageType) -> Message {
        Message(
            id: "6a0ad86a6e21a483b4443d11",
            conversationId: "6a0ad86a6e21a483b4443d99",
            senderId: "6a0ad86a6e21a483b4443da2",
            content: "Où dîner ?",
            messageType: type,
            createdAt: now.addingTimeInterval(-3600),
            updatedAt: now.addingTimeInterval(-3600),
            senderUserId: "6a0ad86a6e21a483b4443d02",
            deliveryStatus: .sent,
            isMe: false
        )
    }

    private func menu(of message: Message) -> MessageMenuContext {
        MessageMenuContext.make(message: message, facts: MessageMenuFacts(), authority: authority(), now: now)
    }

    // MARK: - Ce qu'une clôture manquée dit

    func test_closeFailure_notCreatorRefusal_isNotCreator() {
        XCTAssertEqual(PollCloseFailure.of(rejection(.notCreator, status: 403)), .notCreator)
    }

    func test_closeFailure_networkLoss_isOffline() {
        XCTAssertEqual(PollCloseFailure.of(MeeshyError.network(.noConnection)), .offline)
        XCTAssertEqual(PollCloseFailure.of(URLError(.notConnectedToInternet)), .offline)
    }

    func test_closeFailure_anyOtherFailure_isFailed() {
        XCTAssertEqual(PollCloseFailure.of(rejection(.notFound, status: 404)), .failed)
        XCTAssertEqual(PollCloseFailure.of(MeeshyError.server(statusCode: 500, message: "panne")), .failed)
    }

    func test_closeFailureCopy_eachFailureSaysSomethingDifferent() {
        let said = [PollCloseFailure.notCreator, .offline, .failed].map(PollResultsCopy.closeFailure)

        XCTAssertEqual(Set(said).count, 3)
        XCTAssertFalse(said.contains(where: \.isEmpty))
    }

    // MARK: - Les votants d'une option

    func test_voterLine_anonymousPoll_namesNobody() {
        XCTAssertNil(PollVoterLine.of(nil, names: ["p1": "Alice"]))
    }

    func test_voterLine_optionWithoutVote_namesNobody() {
        XCTAssertNil(PollVoterLine.of([], names: ["p1": "Alice"]))
    }

    func test_voterLine_knownVoters_areNamedInServedOrder() {
        let line = PollVoterLine.of(["p2", "p1"], names: ["p1": "Alice", "p2": "Bob"])

        XCTAssertEqual(line, PollVoterLine(names: ["Bob", "Alice"], others: 0))
    }

    func test_voterLine_unknownVoters_areCounted() {
        let line = PollVoterLine.of(["p1", "p8", "p9"], names: ["p1": "Alice"])

        XCTAssertEqual(line, PollVoterLine(names: ["Alice"], others: 2))
    }

    func test_voterLine_noKnownName_namesNobody() {
        XCTAssertNil(PollVoterLine.of(["p8", "p9"], names: [:]))
    }

    func test_voterNames_index_readsTheParticipantIdAndItsName() {
        let participants = [
            PaginatedParticipant(id: "p1", userId: "u1", displayName: "Alice"),
            PaginatedParticipant(id: "p2", userId: "u2", displayName: "Bob"),
        ]

        XCTAssertEqual(PollVoterNames.index(participants), ["p1": participants[0].name, "p2": participants[1].name])
    }

    func test_votersCopy_allKnown_listsTheNames() {
        XCTAssertEqual(PollResultsCopy.voters(PollVoterLine(names: ["Alice", "Bob"], others: 0)), "Alice, Bob")
    }

    func test_votersCopy_someUnknown_addsTheirCount() {
        let said = PollResultsCopy.voters(PollVoterLine(names: ["Alice"], others: 2))

        XCTAssertTrue(said.contains("Alice"))
        XCTAssertTrue(said.contains(LocalizedNumber.exact(2)))
        XCTAssertNotEqual(said, "Alice")
    }

    // MARK: - « Voir les résultats » dans le menu

    func test_menu_pollMessage_offersViewResults() {
        let context = menu(of: message(type: .poll))

        XCTAssertEqual(context.kindActions, [.viewResults])
        XCTAssertTrue(MessageActionResolver.primaryActions(context).contains(.viewResults))
    }

    func test_menu_textMessage_doesNotOfferViewResults() {
        let context = menu(of: message(type: .text))

        XCTAssertFalse(context.kindActions.contains(.viewResults))
        XCTAssertFalse(MessageActionResolver.primaryActions(context).contains(.viewResults))
    }

    func test_viewResults_speaksLikeTheCard() {
        XCTAssertEqual(PrimaryAction.viewResults.verb, .viewResults)
        XCTAssertEqual(MessageActionVerb.viewResults.label, PollCardCopy.viewResults)
        XCTAssertFalse(MessageActionVerb.viewResults.symbol.isEmpty)
    }
}
