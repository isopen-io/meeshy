// apps/ios/MeeshyTests/Unit/Views/StickerHalfOpeningsTests.swift

import XCTest
import Combine
@testable import Meeshy
@testable import MeeshySDK

/// **#22947 — une moitié protégée se réunit une fois ouverte par le lecteur.**
///
/// `docs/product/stickers-a-deux.md` : la fusion ne paraît qu'une fois LES DEUX moitiés ouvertes par ce lecteur. Ces
/// témoins tiennent la règle d'ouverture seule, et la mémoire des flous levés qui la nourrit ; ce que le fil et la
/// feuille en font est tenu par `StickerFusionPlacementTests` et `StickerComplementInvitationTests`.
@MainActor
final class StickerHalfOpeningsTests: XCTestCase {

    private static func half(
        ids: [String] = ["s1", "m1"],
        sender: String = "alice",
        isDeleted: Bool = false,
        holdsViewOnce: Bool = false,
        isBlurred: Bool = false
    ) -> StickerHalfOpenings.Half {
        StickerHalfOpenings.Half(
            ids: ids, senderId: sender, isDeleted: isDeleted, holdsViewOnce: holdsViewOnce, isBlurred: isBlurred)
    }

    private static func reader(_ viewerId: String? = "carol", revealed: Set<String> = []) -> StickerHalfOpenings {
        StickerHalfOpenings(viewerId: viewerId, revealedOnce: revealed)
    }

    private static func message(
        _ id: String,
        sender: String,
        deletedAt: Date? = nil,
        effects: MessageEffects = .none,
        attachments: [MeeshyMessageAttachment] = []
    ) -> MeeshyMessage {
        MeeshyMessage(
            id: id, conversationId: "c1", senderId: sender, content: "",
            deletedAt: deletedAt, effects: effects, attachments: attachments,
            sticker: MessageSticker(templateId: "cat.animes.duo-calin-a"))
    }

    // MARK: - La règle

    func test_hasOpened_anUnprotectedHalf_isOpenForEveryone() {
        XCTAssertTrue(Self.reader().hasOpened(Self.half()))
        XCTAssertTrue(StickerHalfOpenings.closed.hasOpened(Self.half()))
    }

    func test_hasOpened_aDeletedHalf_never() {
        XCTAssertFalse(Self.reader().hasOpened(Self.half(isDeleted: true)))
        XCTAssertFalse(Self.reader("alice").hasOpened(Self.half(isDeleted: true)), "même pour son auteur")
    }

    func test_hasOpened_aViewOnceHalf_neverHere() {
        let viewOnce = Self.half(holdsViewOnce: true)

        XCTAssertFalse(Self.reader().hasOpened(viewOnce))
        XCTAssertFalse(Self.reader(revealed: ["s1", "m1"]).hasOpened(viewOnce))
        XCTAssertFalse(Self.reader("alice").hasOpened(viewOnce), "le fil ne montre pas une vue unique à sa place, même à son auteur")
    }

    func test_hasOpened_aBlurredHalf_onceItsBlurWasLifted_underAnyOfItsIds() {
        let blurred = Self.half(isBlurred: true)

        XCTAssertFalse(Self.reader().hasOpened(blurred))
        XCTAssertFalse(Self.reader(revealed: ["s9"]).hasOpened(blurred))
        XCTAssertTrue(Self.reader(revealed: ["s1"]).hasOpened(blurred))
        XCTAssertTrue(Self.reader(revealed: ["m1"]).hasOpened(blurred))
    }

    func test_hasOpened_myOwnBlurredHalf_always() {
        XCTAssertTrue(Self.reader("alice").hasOpened(Self.half(isBlurred: true)))
    }

    func test_hasOpened_withoutAViewer_nobodyIsTheAuthor() {
        let blurred = Self.half(sender: "", isBlurred: true)

        XCTAssertFalse(Self.reader(nil).hasOpened(blurred))
        XCTAssertFalse(Self.reader("").hasOpened(blurred), "un lecteur sans identité n'est l'auteur de rien")
    }

    // MARK: - Ce que la règle lit d'un message

    func test_halfOfAMessage_readsItsProtections() {
        let plain = StickerHalfOpenings.Half(message: Self.message("m1", sender: "alice"))
        let deleted = StickerHalfOpenings.Half(
            message: Self.message("m1", sender: "alice", deletedAt: Date(timeIntervalSince1970: 1_800_000_000)))
        let viewOnce = StickerHalfOpenings.Half(
            message: Self.message("m1", sender: "alice", effects: MessageEffects(flags: .viewOnce)))
        let blurred = StickerHalfOpenings.Half(
            message: Self.message("m1", sender: "alice", effects: MessageEffects(flags: .blurred)))

        XCTAssertEqual(plain, Self.half(ids: ["m1"]))
        XCTAssertTrue(deleted.isDeleted)
        XCTAssertTrue(viewOnce.holdsViewOnce)
        XCTAssertTrue(blurred.isBlurred)
    }

    func test_halfOfAMessage_aProtectedPieceProtectsTheHalf() {
        let blurredPiece = StickerHalfOpenings.Half(
            message: Self.message("m1", sender: "alice", attachments: [MeeshyMessageAttachment(id: "a1", isBlurred: true)]))
        let viewOncePiece = StickerHalfOpenings.Half(
            message: Self.message("m1", sender: "alice", attachments: [MeeshyMessageAttachment(id: "a1", isViewOnce: true)]))

        XCTAssertTrue(blurredPiece.isBlurred)
        XCTAssertTrue(viewOncePiece.holdsViewOnce)
    }

    func test_ids_keepTheServerIdThenTheLocalOne_withoutEmptyOnes() {
        XCTAssertEqual(StickerHalfOpenings.Half.ids(serverId: "s1", localId: "m1"), ["s1", "m1"])
        XCTAssertEqual(StickerHalfOpenings.Half.ids(serverId: nil, localId: "m1"), ["m1"])
        XCTAssertEqual(StickerHalfOpenings.Half.ids(serverId: "", localId: "m1"), ["m1"])
    }

    // MARK: - La mémoire des flous levés

    func test_memory_notesEachLiftedBlurOnce() {
        let memory = BlurRevealMemory(currentAccountId: { "carol" })
        var published: [Set<String>] = []
        let subscription = memory.revealed.sink { published.append($0["carol"] ?? []) }

        memory.note("m1")
        memory.note("m1")
        memory.note("")
        memory.note("m2")

        XCTAssertEqual(published, [[], ["m1"], ["m1", "m2"]], "un flou déjà noté, ou sans identifiant, ne publie rien")
        XCTAssertEqual(memory.lifted(by: "carol"), ["m1", "m2"])
        subscription.cancel()
    }

    func test_memory_isKeptPerAccount_andASwitchOpensNothing() {
        let account = AccountBox("carol")
        let memory = BlurRevealMemory(currentAccountId: { account.id })

        memory.note("m1")
        account.id = "dave"
        memory.note("m2")

        XCTAssertEqual(memory.lifted(by: "carol"), ["m1"])
        XCTAssertEqual(memory.lifted(by: "dave"), ["m2"], "ce que Carol a levé n'ouvre rien à Dave sur le même appareil")
        XCTAssertTrue(memory.lifted(by: "erin").isEmpty)
    }

    func test_memory_withoutAnAccount_notesNothing() {
        let account = AccountBox(nil)
        let memory = BlurRevealMemory(currentAccountId: { account.id })

        memory.note("m1")
        account.id = ""
        memory.note("m1")

        XCTAssertTrue(memory.revealed.value.isEmpty)
    }

    func test_controller_aLiftedBlur_isNotedForTheSession() {
        let memory = BlurRevealMemory(currentAccountId: { "carol" })
        let controller = BubbleBlurRevealController(reveals: memory)

        controller.requestReveal(request: .init(messageId: "m1", isViewOnce: false), consumeViewOnce: nil)

        XCTAssertTrue(controller.isRevealed)
        XCTAssertEqual(memory.lifted(by: "carol"), ["m1"])
        controller.cancel()
    }

    func test_controller_aViewOnceOpening_isNotALiftedBlur() {
        let memory = BlurRevealMemory(currentAccountId: { "carol" })
        let controller = BubbleBlurRevealController(reveals: memory)

        controller.requestReveal(
            request: .init(messageId: "m1", isViewOnce: true),
            consumeViewOnce: { _, completion in completion(true) }
        )

        XCTAssertTrue(memory.revealed.value.isEmpty, "ouvrir une vue unique la consomme : ce n'est pas un flou levé")
        controller.cancel()
    }
}

/// Le compte connecté, que le témoin change en cours de route.
@MainActor
private final class AccountBox {
    var id: String?
    init(_ id: String?) { self.id = id }
}
