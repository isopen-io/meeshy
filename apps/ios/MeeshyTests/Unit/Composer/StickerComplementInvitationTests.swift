import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// **#22810 — l'invitation à compléter la moitié qu'une autre personne a laissée ouverte.**
///
/// `docs/product/stickers-a-deux.md` : la feuille pose en premier les stickers qui complètent la moitié la plus
/// récente d'une AUTRE personne. Un message supprimé ou protégé ne se joue pas à deux, ici comme dans le fil.
@MainActor
final class StickerComplementInvitationTests: XCTestCase {

    private static let calin = StickerCombination(
        key: "calin",
        a: "cat.animes.duo-calin-a",
        b: "cat.animes.duo-calin-b",
        fusion: "cat.animes.duo-calin"
    )
    private static let ours = StickerCombination(
        key: "ours.calin",
        a: calin.a,
        b: "pack.ours.calin-ours",
        fusion: "pack.ours.calin-entier"
    )
    private static let table = StickerCombinationTable([calin, ours])
    private static let viewer = "user_me"

    private static func message(
        _ id: String,
        sender: String,
        template: String? = nil,
        replyTo: String? = nil,
        deletedAt: Date? = nil,
        expiresAt: Date? = nil,
        effects: MessageEffects = .none
    ) -> MeeshyMessage {
        MeeshyMessage(
            id: id, conversationId: "c1", senderId: sender, content: template == nil ? "bla" : "",
            deletedAt: deletedAt, replyToId: replyTo, expiresAt: expiresAt, effects: effects,
            sticker: template.map { MessageSticker(templateId: $0) })
    }

    private static func texts(_ count: Int, sender: String = viewer) -> [MeeshyMessage] {
        (0..<count).map { message("t\($0)", sender: sender) }
    }

    private static func invitation(
        in messages: [MeeshyMessage],
        table: StickerCombinationTable = table,
        viewer: String = viewer
    ) -> StickerComplementInvitation? {
        StickerComplementInvitation.awaited(in: messages, combinations: table, viewerId: viewer)
    }

    // MARK: - L'invitation

    func test_awaited_anotherPersonsOpenHalf_invitesToCompleteIt() {
        let found = Self.invitation(in: [Self.message("m1", sender: "alice", template: Self.calin.a)])

        XCTAssertEqual(found?.messageId, "m1")
    }

    func test_awaited_aHalfThatCompletesSeveralWays_listsEveryComplement_inTableOrder() {
        let found = Self.invitation(in: [Self.message("m1", sender: "alice", template: Self.calin.a)])

        XCTAssertEqual(
            found?.templateIds, [Self.calin.b, Self.ours.b],
            "la moitié du catalogue se complète par celle du catalogue ET par celle d'un créateur")
    }

    func test_awaited_theOtherHalf_invitesToTheFirstOne() {
        let found = Self.invitation(in: [Self.message("m1", sender: "alice", template: Self.calin.b)])

        XCTAssertEqual(found, StickerComplementInvitation(messageId: "m1", templateIds: [Self.calin.a]))
    }

    func test_awaited_theMostRecentOpenHalfWins() {
        let found = Self.invitation(in: [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: Self.viewer),
            Self.message("m3", sender: "bob", template: Self.calin.b),
        ])

        XCTAssertEqual(found, StickerComplementInvitation(messageId: "m3", templateIds: [Self.calin.a]))
    }

    func test_awaited_aMessageInBetween_doesNotCloseTheInvitation() {
        let found = Self.invitation(
            in: [Self.message("m1", sender: "alice", template: Self.calin.a)] + Self.texts(3, sender: "alice"))

        XCTAssertEqual(found?.messageId, "m1")
    }

    // MARK: - Ce qui n'invite pas

    func test_awaited_myOwnHalf_invitesNobodyHere() {
        XCTAssertNil(Self.invitation(in: [Self.message("m1", sender: Self.viewer, template: Self.calin.a)]))
    }

    func test_awaited_aPairAlreadyCompleted_invitesNoMore() {
        let byMe = [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: Self.viewer, template: Self.calin.b),
        ]
        let bySomeoneElse = [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: "bob", template: Self.calin.b),
        ]

        XCTAssertNil(Self.invitation(in: byMe))
        XCTAssertNil(Self.invitation(in: bySomeoneElse))
    }

    func test_awaited_aHalfCompletedByAReplyFurtherDown_invitesNoMore() {
        let messages = [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: "alice"),
            Self.message("m3", sender: "bob", template: Self.calin.b, replyTo: "m1"),
        ]

        XCTAssertNil(Self.invitation(in: messages))
    }

    func test_awaited_aConversationWithoutAnySticker_invitesNothing() {
        XCTAssertNil(Self.invitation(in: Self.texts(4, sender: "alice")))
        XCTAssertNil(Self.invitation(in: []))
    }

    func test_awaited_anOrdinarySticker_invitesNothing() {
        XCTAssertNil(Self.invitation(in: [Self.message("m1", sender: "alice", template: "cat.fait-main.jeune-tkt")]))
    }

    func test_awaited_aDeletedHalf_invitesNothing() {
        let deleted = Self.message("m1", sender: "alice", template: Self.calin.a, deletedAt: Date(timeIntervalSince1970: 1_800_000_000))

        XCTAssertNil(Self.invitation(in: [deleted]))
    }

    func test_awaited_aProtectedHalf_invitesNothing() {
        let expiring = Self.message(
            "m1", sender: "alice", template: Self.calin.a, expiresAt: Date(timeIntervalSince1970: 1_800_000_000))
        let ephemeral = Self.message(
            "m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .ephemeral, ephemeralDuration: 3600))
        let viewOnce = Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .viewOnce))
        let blurred = Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .blurred))

        XCTAssertNil(Self.invitation(in: [expiring]), "un message qui expire ne se joue pas à deux")
        XCTAssertNil(Self.invitation(in: [ephemeral]))
        XCTAssertNil(Self.invitation(in: [viewOnce]))
        XCTAssertNil(Self.invitation(in: [blurred]))
    }

    func test_awaited_anAppearanceEffect_doesNotProtectTheHalf() {
        let confetti = Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .confetti))

        XCTAssertEqual(Self.invitation(in: [confetti])?.messageId, "m1")
    }

    func test_awaited_withoutACombinationTable_invitesNothing() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)]

        XCTAssertNil(Self.invitation(in: messages, table: StickerCombinationTable([])))
    }

    func test_awaited_withoutAViewer_invitesNothing() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)]

        XCTAssertNil(Self.invitation(in: messages, viewer: ""))
    }

    // MARK: - La portée

    func test_awaited_aHalfWithinTheLastEightMessages_stillInvites() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)] + Self.texts(7)

        XCTAssertEqual(Self.invitation(in: messages)?.messageId, "m1")
    }

    func test_awaited_aHalfBeyondTheLastEightMessages_invitesNoMore() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)] + Self.texts(8)

        XCTAssertNil(Self.invitation(in: messages))
        XCTAssertEqual(StickerPairingLaw.defaultReach, 8)
    }
}
