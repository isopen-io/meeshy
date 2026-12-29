import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// #26804 — un texte tapé qui est une adresse devient un lien posé, à sa place ;
/// une phrase reste une phrase, et ce que l'auteur annule lui est rendu.
@MainActor
final class SceneTypedLinkPoseTests: XCTestCase {

    private static let postId = "66f0c0ffee0000000000c0de"

    @discardableResult
    private func typing(_ text: String, in viewModel: StoryComposerViewModel,
                      retouch: (inout StoryTextObject) -> Void = { _ in }) throws -> StoryTextObject {
        let object = try XCTUnwrap(viewModel.addText())
        viewModel.enterTextEditingMode(textId: object.id)
        var effects = viewModel.currentEffects
        let index = try XCTUnwrap(effects.textObjects.firstIndex { $0.id == object.id })
        effects.textObjects[index].text = text
        retouch(&effects.textObjects[index])
        viewModel.currentEffects = effects
        viewModel.exitTextEditingMode()
        return effects.textObjects[index]
    }

    func test_exitTextEditingMode_anAddress_becomesALinkWhereTheTextWas() throws {
        let viewModel = StoryComposerViewModel()
        let text = try typing("example.org/recette", in: viewModel) {
            $0.x = 0.25
            $0.y = 0.75
            $0.rotation = 12
            $0.scale = 1.5
        }
        XCTAssertTrue(viewModel.currentEffects.textObjects.isEmpty)
        let link = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        XCTAssertEqual(SceneLink.url(of: link)?.absoluteString, "https://example.org/recette")
        XCTAssertEqual(link.templateId, SceneLinkStyle.ordered[0])
        XCTAssertEqual([link.x, link.y, link.rotation], [text.x, text.y, text.rotation])
        XCTAssertEqual(link.scale, SceneLink.posedScale(link.slots) * 1.5, accuracy: 0.0001)
        XCTAssertEqual(viewModel.selectedElementId, link.id)
        XCTAssertEqual(viewModel.textEditingMode, .inactive)
    }

    func test_exitTextEditingMode_aMeeshyAddress_becomesItsCard() throws {
        let viewModel = StoryComposerViewModel()
        try typing("https://meeshy.me/reel/\(Self.postId)", in: viewModel)
        let card = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        XCTAssertEqual(SceneContentRef(sticker: card), SceneContentRef(postId: Self.postId, type: .reel))
    }

    func test_exitTextEditingMode_aSentence_staysAText() throws {
        let viewModel = StoryComposerViewModel()
        for sentence in ["Regarde example.org", "readme.md", "Bonjour"] {
            try typing(sentence, in: viewModel)
        }
        XCTAssertEqual(viewModel.currentEffects.textObjects.map(\.text), ["Regarde example.org", "readme.md", "Bonjour"])
        XCTAssertTrue((viewModel.currentEffects.stickerObjects ?? []).isEmpty)
    }

    /// Rouvrir puis refermer un texte sans le changer ne le reprend pas : c'est
    /// ce qui rend l'annulation de la conversion durable.
    func test_exitTextEditingMode_anUntouchedAddress_staysAText() throws {
        let viewModel = StoryComposerViewModel()
        var effects = viewModel.currentEffects
        effects.textObjects = [StoryTextObject(id: "t", text: "example.org")]
        viewModel.currentEffects = effects
        viewModel.enterTextEditingMode(textId: "t")
        viewModel.exitTextEditingMode()
        XCTAssertEqual(viewModel.currentEffects.textObjects.map(\.id), ["t"])
    }

    func test_exitTextEditingMode_whenTurnedOff_keepsTheText() throws {
        let viewModel = StoryComposerViewModel()
        viewModel.typedLinkPose.isEnabled = false
        try typing("example.org", in: viewModel)
        XCTAssertEqual(viewModel.currentEffects.textObjects.map(\.text), ["example.org"])
    }

    func test_exitTextEditingMode_aMentionBadge_isNeverALink() throws {
        let viewModel = StoryComposerViewModel()
        try typing("example.org", in: viewModel) { $0.referenceUserId = "u-amani" }
        XCTAssertEqual(viewModel.currentEffects.textObjects.count, 1)
    }

    // MARK: - Ce qu'on apprend après la pose

    func test_apply_facts_completeTheLinkThatIsStillThere() throws {
        let viewModel = StoryComposerViewModel()
        try typing("https://meeshy.me/l/abc123", in: viewModel)
        let link = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        let url = try XCTUnwrap(SceneLink.url(of: link))
        let publication = SceneContentRef(postId: Self.postId, type: .story)
        SceneTypedLinkPose.apply(SceneLinkFacts(publication: publication), to: link.id, url: url, on: viewModel)
        let card = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        XCTAssertEqual(card.id, link.id)
        XCTAssertEqual(SceneContentRef(sticker: card), publication)
    }

    /// Le titre arrive après la pose : la carte se réduit pour rester dans la
    /// scène, et le titre entier reste dans le sticker.
    func test_apply_facts_aLongTitle_keepsTheCardInTheScene() throws {
        let viewModel = StoryComposerViewModel()
        try typing("example.org", in: viewModel)
        let link = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        let url = try XCTUnwrap(SceneLink.url(of: link))
        let title = "Dix recettes d'hiver à préparer un dimanche soir"
        SceneTypedLinkPose.apply(SceneLinkFacts(title: title), to: link.id, url: url, on: viewModel)
        let card = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        XCTAssertEqual(card.slots[SceneLink.titleSlot], title)
        XCTAssertLessThan(card.scale, link.scale)
        let metrics = StickerTemplateMetrics.sticker(
            geometry: CanvasGeometry(renderSize: CGSize(width: 1080, height: 1920)),
            baseSize: card.baseSize, scale: card.scale)
        XCTAssertLessThan(LinkStickerTemplates.cardSize(slots: card.slots, metrics: metrics).width, 1080)
    }

    func test_apply_facts_keepTheSizeTheAuthorGave() throws {
        let viewModel = StoryComposerViewModel()
        try typing("example.org", in: viewModel) { $0.scale = 1.5 }
        let link = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        let url = try XCTUnwrap(SceneLink.url(of: link))
        SceneTypedLinkPose.apply(SceneLinkFacts(title: "Dix recettes d'hiver à préparer"), to: link.id, url: url, on: viewModel)
        let card = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        XCTAssertEqual(card.scale, SceneLink.posedScale(card.slots) * 1.5, accuracy: 0.0001)
    }

    func test_apply_facts_ignoreALinkRemovedSince() throws {
        let viewModel = StoryComposerViewModel()
        try typing("example.org", in: viewModel)
        let link = try XCTUnwrap(viewModel.currentEffects.stickerObjects?.first)
        let url = try XCTUnwrap(SceneLink.url(of: link))
        viewModel.deleteElement(id: link.id)
        SceneTypedLinkPose.apply(SceneLinkFacts(title: "Une page"), to: link.id, url: url, on: viewModel)
        XCTAssertTrue((viewModel.currentEffects.stickerObjects ?? []).isEmpty)
    }
}
