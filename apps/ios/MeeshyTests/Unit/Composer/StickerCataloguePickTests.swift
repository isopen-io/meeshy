import XCTest
import UIKit
@testable import MeeshySDK
@testable import Meeshy

/// **#22810 — un sticker du catalogue, choisi, arrive à chaque destination de la feuille.**
///
/// En conversation il part avec son descripteur (`cat.<id>`, celui du web) et, s'il complète la moitié d'une
/// autre personne, en RÉPONSE à elle ; sur une scène il se pose en image ; dans un commentaire, son image part.
@MainActor
final class StickerCataloguePickTests: XCTestCase {

    private static let calinB = StickerCatalogueEntry(
        id: "animes.duo-calin-b", pack: "meeshy-animes", title: "Câlin !", mood: "tendresse", category: "duo",
        keywords: ["câlin"], emoji: "🤗", duo: StickerCatalogueDuo(key: "calin", role: .b))
    private static let tkt = StickerCatalogueEntry(
        id: "fait-main.jeune-tkt", pack: "meeshy-fait-main", title: "TKT", mood: "cool", category: "jeune")
    private static let invitation = StickerComplementInvitation(
        messageId: "m1", templateIds: ["cat.animes.duo-calin-b", "pack.ours.calin-ours"])

    private static func image(side: CGFloat = 8) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { context in
            UIColor.systemIndigo.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        }
    }

    private static func pick(
        _ entry: StickerCatalogueEntry = calinB,
        image: UIImage = image(),
        completes: String? = nil
    ) -> StickerCataloguePick {
        StickerCataloguePick(entry: entry, image: image, completes: completes)
    }

    private static func message(_ id: String) -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: "c1", senderId: "alice", content: "")
    }

    // MARK: - Le descripteur qui voyage

    func test_messageSticker_carriesTheCatalogueTemplate_andTheFallbackEmoji() {
        let sticker = Self.pick().messageSticker

        XCTAssertEqual(sticker.templateId, "cat.animes.duo-calin-b")
        XCTAssertEqual(sticker.emoji, "🤗")
        XCTAssertEqual(sticker.slots, [:])
        XCTAssertNil(sticker.stickerId, "un sticker du catalogue n'est pas un sticker de « Mes stickers »")
    }

    func test_messageSticker_withoutAnEmoji_carriesTheTemplateAlone() {
        let sticker = Self.pick(Self.tkt).messageSticker

        XCTAssertEqual(sticker.templateId, "cat.fait-main.jeune-tkt")
        XCTAssertNil(sticker.emoji)
    }

    // MARK: - Ce qu'un choix complète

    func test_completedMessage_aComplementOfTheInvitation_completesItsMessage() {
        XCTAssertEqual(StickerCataloguePick.completedMessage(by: Self.calinB, invitation: Self.invitation), "m1")
    }

    func test_completedMessage_anotherSticker_completesNothing() {
        XCTAssertNil(StickerCataloguePick.completedMessage(by: Self.tkt, invitation: Self.invitation))
    }

    func test_completedMessage_withoutAnInvitation_completesNothing() {
        XCTAssertNil(StickerCataloguePick.completedMessage(by: Self.calinB, invitation: nil))
    }

    // MARK: - En conversation

    func test_conversationPayload_sendsThePickedImage_withItsDescriptor_andWhatItCompletes() {
        let image = Self.image()

        let pending = ConversationStickerPayload.catalogue(Self.pick(image: image, completes: "m1"))

        XCTAssertTrue(pending.image === image, "l'image de repos rendue au choix part telle quelle")
        XCTAssertEqual(pending.sticker?.templateId, "cat.animes.duo-calin-b")
        XCTAssertEqual(pending.completes, "m1")
        XCTAssertNil(pending.original, "aucun fichier d'origine : le lecteur rejoue le film depuis le catalogue")
    }

    func test_conversationPayload_anOrdinaryPick_completesNothing() {
        XCTAssertNil(ConversationStickerPayload.catalogue(Self.pick(Self.tkt)).completes)
    }

    // MARK: - Le complément part en réponse

    func test_replyTarget_isTheHalfTheStickerCompletes() {
        let messages = [Self.message("m0"), Self.message("m1"), Self.message("m2")]

        let target = StickerComplementReply.target(completing: "m1", hasPendingReply: false, among: messages)

        XCTAssertEqual(target?.id, "m1")
    }

    func test_replyTarget_aReplyTheAuthorAlreadySet_keepsTheHand() {
        let target = StickerComplementReply.target(
            completing: "m1", hasPendingReply: true, among: [Self.message("m1")])

        XCTAssertNil(target)
    }

    func test_replyTarget_aStickerThatCompletesNothing_repliesToNothing() {
        XCTAssertNil(StickerComplementReply.target(completing: nil, hasPendingReply: false, among: [Self.message("m1")]))
    }

    func test_replyTarget_aHalfThatLeftTheThread_repliesToNothing() {
        XCTAssertNil(StickerComplementReply.target(completing: "m1", hasPendingReply: false, among: [Self.message("m2")]))
    }

    // MARK: - Sur une scène et dans un commentaire

    func test_scenePose_posesThePickedImage_atThePosedScale() throws {
        let viewModel = StoryComposerViewModel()

        let id = try XCTUnwrap(SceneStickerPose.pose(.catalogue(Self.pick()), on: viewModel))

        let posed = try XCTUnwrap((viewModel.currentEffects.stickerObjects ?? []).first { $0.id == id })
        XCTAssertEqual(posed.provider, SceneStickerPose.catalogueProvider)
        XCTAssertEqual(posed.scale, StorySticker.posedScale)
        XCTAssertNotNil(viewModel.loadedImages[id])
    }

    func test_commentPiece_sendsThePickedImageAsPNG() async throws {
        let rendered = await CommentStickerPiece.imageData(for: .catalogue(Self.pick()))

        let data = try XCTUnwrap(rendered)
        XCTAssertEqual(Array(data.prefix(4)), [0x89, 0x50, 0x4E, 0x47], "PNG, pour garder la transparence")
    }
}
