import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **#22858, moitié RENDU — une ligne dessine la fusion de deux moitiés de sticker.**
///
/// Le message porte SA moitié ; la liste lui a posé la fusion (`MeeshyMessage.stickerFusion`). Ces témoins mesurent
/// ce que le builder en projette (le sticker entier, l'image de la moitié gardée hors de la grille, la signature),
/// la source de rendu, la taille (#22875 : la fusion est le plus grand des stickers) et l'étiquette VoiceOver.
@MainActor
final class StickerFusionRenderingTests: XCTestCase {

    // MARK: - Fabriques

    private static let calin = StickerCombination(
        key: "calin",
        a: "cat.animes.duo-calin-a",
        b: "cat.animes.duo-calin-b",
        fusion: "cat.animes.duo-calin"
    )

    private func makeAttachment(id: String = "a1") -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(
            id: id,
            messageId: "m2",
            fileName: "sticker.png",
            originalName: "sticker.png",
            mimeType: "image/png",
            fileSize: 2048,
            filePath: "",
            fileUrl: "https://cdn.example/moitie-b.png",
            uploadedBy: "bob",
            createdAt: Date(timeIntervalSince1970: 0)
        )
    }

    private func makeFusion(authorAName: String? = "Alice", authorBName: String? = "Bob") -> StickerFusion {
        StickerFusion(
            combination: Self.calin,
            authorAId: "alice",
            authorBId: "bob",
            authorAName: authorAName,
            authorBName: authorBName
        )
    }

    /// Le message de Bob : la moitié `b`, avec son image jointe.
    private func makeMessage(fusion: StickerFusion?, senderId: String = "bob") -> MeeshyMessage {
        var message = MeeshyMessage(
            id: "m2",
            conversationId: "c1",
            senderId: senderId,
            content: "",
            originalLanguage: "fr",
            attachments: [makeAttachment()],
            senderName: "Bob",
            cachedTimeString: "12:34",
            sticker: MessageSticker(templateId: senderId == "bob" ? Self.calin.b : Self.calin.a, emoji: "🤗")
        )
        message.stickerFusion = fusion
        return message
    }

    private func build(_ message: MeeshyMessage) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil, currentUserId: "carol")
    }

    private func halves(ownHalfIsA: Bool = false, signature: String? = "Alice + Bob") -> BubbleContent.Sticker.Fusion {
        BubbleContent.Sticker.Fusion(
            halfATemplateId: Self.calin.a,
            halfBTemplateId: Self.calin.b,
            ownHalfIsA: ownHalfIsA,
            signature: signature
        )
    }

    // MARK: - Le builder

    func test_build_fusedHalf_drawsTheWholeSticker() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: makeFusion())).sticker)

        XCTAssertEqual(sticker.templateId, Self.calin.fusion)
        XCTAssertEqual(sticker.fusion, halves(ownHalfIsA: false, signature: "Alice + Bob"))
        XCTAssertNil(sticker.animation)
        XCTAssertTrue(sticker.slots.isEmpty)
        XCTAssertNil(sticker.libraryStickerId)
    }

    /// L'image jointe est celle de la MOITIÉ : elle reste rattachée au sticker, donc hors de la grille. Sans cela
    /// la ligne montrerait la fusion et, dessous, la moitié en photo.
    func test_build_fusedHalf_keepsItsPictureOutOfTheGrid() throws {
        let content = build(makeMessage(fusion: makeFusion()))

        XCTAssertEqual(content.sticker?.picture?.attachmentId, "a1")
        XCTAssertEqual(content.attachments, .none)
    }

    func test_build_fusedHalf_knowsWhichHalfIsItsOwn() throws {
        let fromBob = try XCTUnwrap(build(makeMessage(fusion: makeFusion(), senderId: "bob")).sticker?.fusion)
        let fromAlice = try XCTUnwrap(build(makeMessage(fusion: makeFusion(), senderId: "alice")).sticker?.fusion)

        XCTAssertFalse(fromBob.ownHalfIsA)
        XCTAssertTrue(fromAlice.ownHalfIsA)
    }

    func test_build_withoutFusion_staysTheHalfItIs() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: nil)).sticker)

        XCTAssertEqual(sticker.templateId, Self.calin.b)
        XCTAssertNil(sticker.fusion)
    }

    /// Un nom seul dirait que le sticker est à lui : sans les deux, pas de signature.
    func test_fusionSignature_needsBothNames() {
        XCTAssertEqual(BubbleContent.fusionSignature(makeFusion()), "Alice + Bob")
        XCTAssertNil(BubbleContent.fusionSignature(makeFusion(authorAName: nil)))
        XCTAssertNil(BubbleContent.fusionSignature(makeFusion(authorBName: "")))
    }

    // MARK: - La source de rendu

    func test_renderSource_fusion_playsTheWholeStickerAndKeepsTheHalves() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: makeFusion())).sticker)
        let picture = try XCTUnwrap(sticker.picture)

        XCTAssertEqual(
            BubbleSticker.RenderSource.resolve(sticker: sticker) { _ in false },
            .fusion(templateId: Self.calin.fusion, halves: halves(), ownPicture: picture)
        )
    }

    /// La fusion passe avant tout le reste : un registre qui saurait dessiner ce gabarit ne la remplace pas.
    func test_renderSource_fusion_winsOverTheRegistry() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: makeFusion())).sticker)

        guard case .fusion = BubbleSticker.RenderSource.resolve(sticker: sticker, registryKnows: { _ in true }) else {
            return XCTFail("une fusion se dessine comme une fusion")
        }
    }

    /// Une fusion dont le sticker entier n'est pas du catalogue n'a pas de film à jouer ici : la ligne suit le
    /// chemin ordinaire, celui de l'image jointe.
    func test_renderSource_fusionOutsideTheCatalogue_fallsBackToThePicture() {
        let picture = BubbleContent.Sticker.Picture(
            attachmentId: "a1", fileUrl: "https://cdn.example/s.png", thumbnailUrl: nil, thumbHash: nil, thumbnailColor: "4ECDC4")
        let sticker = BubbleContent.Sticker(
            templateId: "pack.ours.calin-entier", slots: [:], animation: nil, emoji: "🤗", picture: picture, fusion: halves())

        XCTAssertEqual(BubbleSticker.RenderSource.resolve(sticker: sticker) { _ in false }, .picture(picture))
    }

    // MARK: - La fusion d'un pack de créateur (#22862)

    private static let wholeOfOurs = StickerPackItem(
        key: "calin-entier", title: "Câlin", emoji: "🤗", kind: .cinematic, mimeType: "image/png",
        fileUrl: "https://cdn.example/ours/calin-entier.png", width: 512, height: 512)

    private static func ours(whole: StickerPackItem?) -> StickerCombination {
        StickerCombination(
            key: "ours.calin", a: "pack.ours.calin-a", b: "pack.ours.calin-b", fusion: "pack.ours.calin-entier",
            fusionItem: whole)
    }

    private func makeCreatorFusion(whole: StickerPackItem? = wholeOfOurs) -> StickerFusion {
        StickerFusion(
            combination: Self.ours(whole: whole),
            authorAId: "alice",
            authorBId: "bob",
            authorAName: "Alice",
            authorBName: "Bob"
        )
    }

    /// La table des créateurs sert le sticker entier avec la combinaison : le builder en projette l'image, et
    /// garde celle de la moitié rattachée au sticker, hors de la grille.
    func test_build_creatorFusion_carriesTheImageOfTheWholeSticker() throws {
        let content = build(makeMessage(fusion: makeCreatorFusion()))
        let sticker = try XCTUnwrap(content.sticker)

        XCTAssertEqual(sticker.templateId, "pack.ours.calin-entier")
        XCTAssertEqual(sticker.fusion?.whole?.fileUrl, "https://cdn.example/ours/calin-entier.png")
        XCTAssertEqual(sticker.fusion?.signature, "Alice + Bob")
        XCTAssertEqual(sticker.picture?.attachmentId, "a1")
        XCTAssertEqual(content.attachments, .none)
    }

    func test_build_catalogueFusion_hasNoWholeImage() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: makeFusion())).sticker)

        XCTAssertNil(sticker.fusion?.whole)
    }

    func test_fusionWhole_needsAnImageAddress() {
        let withoutAddress = StickerPackItem(
            key: "calin-entier", title: "Câlin", emoji: "🤗", kind: .still, mimeType: "image/png",
            fileUrl: "", width: 512, height: 512)

        XCTAssertNil(BubbleContent.fusionWhole(nil))
        XCTAssertNil(BubbleContent.fusionWhole(withoutAddress))
        XCTAssertEqual(BubbleContent.fusionWhole(Self.wholeOfOurs)?.attachmentId, "")
    }

    /// Le sticker entier d'un créateur a une image : elle se dessine tout de suite, puis son film la remplace
    /// s'il en a un. Les deux moitiés ne servent pas d'attente.
    func test_renderSource_creatorFusion_drawsTheWholeStickerThenItsFilm() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: makeCreatorFusion())).sticker)
        let whole = try XCTUnwrap(sticker.fusion?.whole)

        XCTAssertEqual(
            BubbleSticker.RenderSource.resolve(sticker: sticker) { _ in false },
            .filmed(templateId: "pack.ours.calin-entier", picture: whole)
        )
        XCTAssertEqual(
            BubbleSticker.RenderSource.resolve(sticker: sticker, registryKnows: { _ in true }),
            .filmed(templateId: "pack.ours.calin-entier", picture: whole)
        )
    }

    /// Sans son sticker entier, une fusion de créateur n'emprunte ni le film ni l'image d'un autre : la ligne
    /// montre la moitié qu'elle porte.
    func test_renderSource_creatorFusionWithoutItsWholeSticker_showsItsOwnHalf() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: makeCreatorFusion(whole: nil))).sticker)
        let own = try XCTUnwrap(sticker.picture)

        XCTAssertNil(sticker.fusion?.whole)
        XCTAssertEqual(BubbleSticker.RenderSource.resolve(sticker: sticker) { _ in false }, .picture(own))
    }

    // MARK: - La taille (#22875)

    func test_displaySide_aFusionIsTheLargestSticker() {
        XCTAssertEqual(BubbleSticker.displaySide(fused: false, containerWidth: 390), 200)
        XCTAssertEqual(BubbleSticker.displaySide(fused: true, containerWidth: 390), 280)
    }

    func test_displaySide_inANarrowConversation_everythingShrinksTogether() {
        let ordinary = BubbleSticker.displaySide(fused: false, containerWidth: 320)
        let fused = BubbleSticker.displaySide(fused: true, containerWidth: 320)

        XCTAssertEqual(fused, 250)
        XCTAssertEqual(ordinary, 178)
        XCTAssertLessThanOrEqual(fused, 320 * 0.78 + 0.5)
        XCTAssertGreaterThan(fused, ordinary)
    }

    func test_displaySide_withoutAKnownWidth_nothingShrinks() {
        XCTAssertEqual(BubbleSticker.displaySide(fused: false, containerWidth: nil), BubbleSticker.side)
        XCTAssertEqual(BubbleSticker.displaySide(fused: true, containerWidth: nil), 280)
    }

    /// La rangée plate garde SA cote, et la fusion y grandit du même rapport.
    func test_displaySide_followsTheUnitOfItsSurface() {
        XCTAssertEqual(
            BubbleSticker.displaySide(fused: false, containerWidth: nil, unit: FocalMetrics.Sticker.side),
            FocalMetrics.Sticker.side
        )
        XCTAssertEqual(BubbleSticker.displaySide(fused: true, containerWidth: nil, unit: FocalMetrics.Sticker.side), 196)
    }

    // MARK: - Le film, à l'arrêt

    /// Une fusion n'a pas d'image jointe : là où rien ne bouge, son film se monte quand même, à l'arrêt.
    func test_catalogueFilmRule_mountsAFilmThatIsTheOnlyDrawing() {
        XCTAssertTrue(CatalogueStickerFilmRule.mounts(plays: true, holdsFilmAtRest: false))
        XCTAssertTrue(CatalogueStickerFilmRule.mounts(plays: false, holdsFilmAtRest: true))
        XCTAssertFalse(CatalogueStickerFilmRule.mounts(plays: false, holdsFilmAtRest: false))
    }

    // MARK: - VoiceOver

    func test_accessibilityLabel_fusion_saysBothAuthors() throws {
        let sticker = try XCTUnwrap(build(makeMessage(fusion: makeFusion())).sticker)

        let label = BubbleSticker.accessibilityLabel(for: sticker)

        XCTAssertTrue(label.hasSuffix(", Alice + Bob"), label)
        XCTAssertTrue(
            label.hasPrefix(StoryStickerAccessibility.description(for: BubbleSticker.storyProjection(of: sticker))),
            label
        )
    }

    func test_accessibilityLabel_fusionWithoutSignature_isTheStickerAlone() {
        let sticker = BubbleContent.Sticker(
            templateId: Self.calin.fusion, slots: [:], animation: nil, emoji: "🤗", picture: nil,
            fusion: halves(signature: nil))

        XCTAssertEqual(
            BubbleSticker.accessibilityLabel(for: sticker),
            StoryStickerAccessibility.description(for: BubbleSticker.storyProjection(of: sticker))
        )
    }
}
