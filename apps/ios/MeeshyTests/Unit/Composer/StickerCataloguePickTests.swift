import XCTest
import UIKit
@testable import MeeshySDK
@testable import Meeshy

/// **#22810 — un sticker du catalogue, choisi, arrive à chaque destination de la feuille.**
///
/// En conversation il part avec son descripteur (`cat.<id>`, celui du web) et, s'il complète la moitié d'une
/// autre personne, en RÉPONSE à elle ; sur une scène il se pose en image ; dans un commentaire, son image part.
///
/// **#23048 — et ce qu'un sticker complète se lit au moment où il PART, quelle que soit la page où on l'a pris** :
/// le complément d'un pack de créateur répond à sa moitié comme celui du catalogue, et une invitation relue
/// entre-temps décide (#23007).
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

    private static func pick(_ entry: StickerCatalogueEntry = calinB, image: UIImage = image()) -> StickerCataloguePick {
        StickerCataloguePick(entry: entry, image: image)
    }

    private static func sticker(_ templateId: String?) -> MessageSticker {
        MessageSticker(templateId: templateId, emoji: "🤗")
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

    func test_messageSticker_anInstantOfTheCatalogue_carriesWhatItWrites() {
        let slots = ["ligne.2": "On y va", StickerLive.slot: "heure"]
        let sticker = StickerCataloguePick(entry: Self.calinB, image: Self.image(), slots: slots).messageSticker

        XCTAssertEqual(sticker.slots, slots, "le lecteur réécrit la donnée dans le style du dessin")
    }

    func test_messageSticker_withoutAnEmoji_carriesTheTemplateAlone() {
        let sticker = Self.pick(Self.tkt).messageSticker

        XCTAssertEqual(sticker.templateId, "cat.fait-main.jeune-tkt")
        XCTAssertNil(sticker.emoji)
    }

    // MARK: - Ce qu'un sticker complète, lu au moment où il part

    func test_completedMessage_aCatalogueComplementOfTheInvitation_completesItsMessage() {
        let completed = StickerComplementReply.completedMessage(
            by: Self.pick().messageSticker, invitation: Self.invitation)

        XCTAssertEqual(completed, "m1")
    }

    func test_completedMessage_aCreatorPackComplement_completesItsMessageToo() {
        let completed = StickerComplementReply.completedMessage(
            by: Self.sticker("pack.ours.calin-ours"), invitation: Self.invitation)

        XCTAssertEqual(completed, "m1", "choisi dans l'onglet de son pack, il répond à la moitié comme celui du catalogue")
    }

    func test_completedMessage_anotherStickerOfTheSamePack_completesNothing() {
        XCTAssertNil(StickerComplementReply.completedMessage(
            by: Self.sticker("pack.ours.salut"), invitation: Self.invitation))
    }

    func test_completedMessage_anotherCatalogueSticker_completesNothing() {
        XCTAssertNil(StickerComplementReply.completedMessage(
            by: Self.pick(Self.tkt).messageSticker, invitation: Self.invitation))
    }

    func test_completedMessage_aStickerWithoutATemplate_completesNothing() {
        XCTAssertNil(StickerComplementReply.completedMessage(by: Self.sticker(nil), invitation: Self.invitation))
        XCTAssertNil(StickerComplementReply.completedMessage(by: nil, invitation: Self.invitation))
    }

    func test_completedMessage_withoutAnInvitation_completesNothing() {
        XCTAssertNil(StickerComplementReply.completedMessage(by: Self.pick().messageSticker, invitation: nil))
    }

    /// La feuille a été ouverte sur une invitation ; entre-temps la moitié a été complétée, et c'est une autre
    /// moitié qui attend. L'invitation RELUE décide : le sticker ne répond pas à un message déjà réuni.
    func test_completedMessage_theInvitationReadAgainDecides() {
        let moved = StickerComplementInvitation(messageId: "m7", templateIds: ["cat.animes.duo-calin-b"])
        let other = StickerComplementInvitation(messageId: "m7", templateIds: ["cat.animes.duo-tope-b"])

        XCTAssertEqual(StickerComplementReply.completedMessage(by: Self.pick().messageSticker, invitation: moved), "m7")
        XCTAssertNil(StickerComplementReply.completedMessage(by: Self.pick().messageSticker, invitation: other))
    }

    // MARK: - En conversation

    func test_conversationPayload_sendsThePickedImage_withItsDescriptor() {
        let image = Self.image()

        let pending = ConversationStickerPayload.catalogue(Self.pick(image: image))

        XCTAssertTrue(pending.image === image, "l'image de repos rendue au choix part telle quelle")
        XCTAssertEqual(pending.sticker?.templateId, "cat.animes.duo-calin-b")
        XCTAssertNil(pending.original, "aucun fichier d'origine : le lecteur rejoue le film depuis le catalogue")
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
