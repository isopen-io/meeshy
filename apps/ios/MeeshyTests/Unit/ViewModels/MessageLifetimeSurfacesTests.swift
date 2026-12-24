import XCTest
import MeeshySDK
@testable import Meeshy

/// #26334 — **au bout de sa durée de vie, un message n'est plus nulle part.** Chaque surface qui lit une copie du fil le
/// refuse d'elle-même : la copie peut survivre à la ligne.
@MainActor
final class MessageLifetimeSurfacesTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func message(_ id: String, endsIn remaining: TimeInterval?) -> Message {
        var message = Message(
            id: id, conversationId: "c-1", senderId: "u-awa", content: "texte", createdAt: now.addingTimeInterval(-7_200),
            attachments: [MeeshyMessageAttachment(id: "a-\(id)", mimeType: "image/jpeg")]
        )
        message.lifetime = remaining.flatMap { ServedMessageLifetime(seconds: 3_600, endsAt: now.addingTimeInterval($0)) }
        return message
    }

    private var thread: [Message] {
        [message("parti", endsIn: 0), message("en-vie", endsIn: 60), message("ordinaire", endsIn: nil)]
    }

    func test_theGallery_refusesIt() {
        let admitted = thread.filter { ConversationMediaRules.admits($0, now: now, isHidden: { _ in false }) }
        XCTAssertEqual(admitted.map(\.id), ["en-vie", "ordinaire"])
    }

    func test_theMediaScreen_refusesIt() {
        let admitted = thread.filter { ConversationMediaHubRules.admits($0, now: now, isHidden: { _ in false }) }
        XCTAssertEqual(admitted.map(\.id), ["en-vie", "ordinaire"])
    }

    func test_theSearch_refusesIt() {
        let found = thread.filter { ConversationMessageSearchService.appearsInSearch($0, now: now) }
        XCTAssertEqual(found.map(\.id), ["en-vie", "ordinaire"])
    }

    func test_theStickerCatalogue_refusesIt() {
        let read = ConversationStickerCatalogue.living(thread, ledger: FakeEphemeralLedger(), now: now)
        XCTAssertEqual(read.map(\.id), ["en-vie", "ordinaire"])
    }

    func test_itsMenu_offersNothing() {
        let authority = ConversationMenuAuthority(
            viewer: ConversationViewerAuthority(
                id: "u-me", participantId: nil, hasAccount: true, isAnonymous: false, platformRoleRaw: "USER",
                conversationRoleRaw: "creator", isActiveMember: true, canSendMessages: true, isDeclaredMinor: false
            ),
            conversation: MessageActionPolicy.Conversation(type: "group", encryptionMode: nil)
        )
        func menu(_ message: Message) -> MessageMenuContext {
            MessageMenuContext.make(message: message, facts: MessageMenuFacts(), authority: authority, now: now)
        }

        XCTAssertEqual(menu(message("parti", endsIn: 0)), .closed)
        XCTAssertNotEqual(menu(message("en-vie", endsIn: 60)), .closed, "témoin : un message en vie garde ses gestes")
    }
}
