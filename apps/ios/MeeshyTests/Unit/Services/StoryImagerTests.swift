import XCTest
@testable import Meeshy
@testable import MeeshySDK
@testable import MeeshyUI

/// **« Imager » ouvre UN atelier, celui de la carte** (#16393). Un post, un réel,
/// une story et la scène d'une galerie s'imagent comme un message : l'atelier
/// de carte s'ouvre tout de suite, et une œuvre composée y arrive par le RENDU
/// de sa scène, produit quand l'atelier le demande. Rien ne s'enregistre avant
/// le geste de l'atelier.
@MainActor
final class StoryImagerTests: XCTestCase {

    @MainActor private final class Workshop {
        var presented: [MessageCardExportRequest] = []
    }

    private func makeSUT() -> (StoryPhotoSaveService, ScriptedStoryExporter, StubPhotoSaver) {
        let exporter = ScriptedStoryExporter()
        let photos = StubPhotoSaver()
        let sut = StoryPhotoSaveService(
            exporter: exporter,
            photoSaver: photos,
            toasts: MockFeedbackToast(),
            preferredLanguages: { ["fr"] },
            intro: { nil },
            authorIntro: { _ in nil },
            stillFrame: { _ in
                let image = FileManager.default.temporaryDirectory.appendingPathComponent("still-\(UUID().uuidString).jpg")
                try? Data([0xFF, 0xD8, 0xFF]).write(to: image)
                return image
            }
        )
        return (sut, exporter, photos)
    }

    private static let viewer = MessageCardSubject.Viewer(id: "me", displayName: "Moi", username: "moi")

    private func story(seconds: TimeInterval) -> StoryItem {
        var effects = StoryEffects(textObjects: [StoryTextObject(text: "Imager", startTime: 0, duration: seconds)])
        effects.timelineDuration = seconds
        return StoryItem(id: "story-\(UUID().uuidString)", content: "Imager", storyEffects: effects)
    }

    private func composedPost() -> FeedPost {
        var post = FeedPost(id: "post-\(UUID().uuidString)", author: "alice", authorUsername: "alice", type: "POST", content: "Imager")
        var effects = StoryEffects(textObjects: [StoryTextObject(text: "Imager", startTime: 0, duration: 90)])
        effects.timelineDuration = 90
        post.storyEffects = effects
        return post
    }

    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<300 {
            if condition() { return }
            await Task.yield()
        }
        XCTFail("condition jamais vraie")
    }

    // MARK: - Un post s'image par l'atelier de carte

    func test_imagerAction_composedPost_presentsTheCardWorkshop_withItsSceneAsLead_andRendersNothing() throws {
        let (sut, exporter, photos) = makeSUT()
        let workshop = Workshop()
        let post = composedPost()

        let action = try XCTUnwrap(PostSaveAction.imagerAction(for: post, coordinator: MediaSaveCoordinator(exitGate: .open),
                                                               service: sut, present: { workshop.presented.append($0) }))
        action()

        let request = try XCTUnwrap(workshop.presented.first)
        XCTAssertEqual(workshop.presented.count, 1)
        XCTAssertEqual(request.lead?.id, "scene:\(post.id)")
        XCTAssertEqual(request.subject.media.map(\.media.id), ["scene:\(post.id)"])
        XCTAssertNil(request.subject.heroID, "la scène rendue est la publication : elle se place comme toute vidéo (#26087)")
        XCTAssertEqual(exporter.prepareCallCount, 0, "le rendu attend l'atelier")
        XCTAssertTrue(photos.savedVideoURLs.isEmpty)
        XCTAssertTrue(photos.savedImageFileURLs.isEmpty)
    }

    /// La vidéo de tête d'une carte Imager finit, elle aussi, sur le générique
    /// de son auteur (décision porteur du 2026-12-07, #22721).
    func test_lead_ofAComposedPost_endsOnTheAuthorsCard_withoutTouchingPhotos() async throws {
        let (sut, exporter, photos) = makeSUT()
        let request = try XCTUnwrap(ImagerCardRequest.post(composedPost(), viewer: Self.viewer, preferredLanguages: ["fr"], service: sut))

        let rendered = await request.lead?.render()
        let file = try XCTUnwrap(rendered)
        defer { try? FileManager.default.removeItem(at: file) }

        XCTAssertEqual(exporter.prepareCallCount, 1)
        XCTAssertEqual(exporter.lastAppendsBrandOutro, true, "le générique de clôture sur tous, Imager compris")
        XCTAssertNil(exporter.lastIntro, "la carte présente déjà l'œuvre : pas d'interlude")
        XCTAssertTrue(photos.savedVideoURLs.isEmpty)
        XCTAssertEqual(request.lead?.media(rendered: file).media.kind, .video)
    }

    func test_imagerAction_textPost_imagesAsACard_withoutAnyScene() throws {
        let workshop = Workshop()
        let post = FeedPost(author: "alice", authorUsername: "alice", type: "POST", content: "Un texte simple")

        let action = try XCTUnwrap(PostSaveAction.imagerAction(for: post, coordinator: MediaSaveCoordinator(exitGate: .open),
                                                               present: { workshop.presented.append($0) }))
        action()

        let request = try XCTUnwrap(workshop.presented.first)
        XCTAssertNil(request.lead)
        XCTAssertEqual(request.subject.reply.text, "Un texte simple")
        XCTAssertEqual(request.subject.reply.handle, "alice")
    }

    func test_imagerAction_photoPost_paintsItsPhotos() throws {
        let photos = [FeedMedia(id: "p1", type: .image, url: "https://staging.meeshy.me/p1.jpg", width: 1200, height: 800),
                      FeedMedia(id: "p2", type: .image, url: "https://staging.meeshy.me/p2.jpg", width: 800, height: 1200)]
        let post = FeedPost(author: "alice", type: "POST", content: "", media: photos)

        let request = try XCTUnwrap(ImagerCardRequest.post(post, viewer: Self.viewer, preferredLanguages: ["fr"]))

        XCTAssertNil(request.lead)
        XCTAssertEqual(request.subject.media.map(\.media.id), ["p1", "p2"])
    }

    func test_imagerAction_closedExitGate_offersNothing() {
        let post = FeedPost(author: "alice", type: "POST", content: "texte")
        XCTAssertNil(PostSaveAction.imagerAction(for: post, coordinator: MediaSaveCoordinator()), "la loi de sortie gagne sur tout")
        XCTAssertNil(PostSaveAction.imagerAction(for: composedPost(), coordinator: MediaSaveCoordinator()))
    }

    func test_imagerAction_emptyPost_offersNothing() {
        let post = FeedPost(author: "alice", type: "POST", content: "   ")
        XCTAssertNil(PostSaveAction.imagerAction(for: post, coordinator: MediaSaveCoordinator(exitGate: .open)))
    }

    func test_imagerAction_offered_buildsItsRequestOnlyWhenTouched() throws {
        let workshop = Workshop()
        var built = 0
        let post = FeedPost(author: "alice", authorUsername: "alice", type: "POST", content: "Un texte simple")

        let action = try XCTUnwrap(PostSaveAction.imagerAction(
            for: post, coordinator: MediaSaveCoordinator(exitGate: .open),
            build: { post, quick in
                built += 1
                return ImagerCardRequest.post(post, quick: quick, viewer: Self.viewer, preferredLanguages: ["fr"])
            },
            present: { workshop.presented.append($0) }))

        XCTAssertEqual(built, 0, "une carte du fil se dessine sans construire sa requête Imager")
        action()
        XCTAssertEqual(built, 1)
        XCTAssertEqual(workshop.presented.first?.subject.reply.text, "Un texte simple")
    }

    func test_imagerAction_storyWithoutScene_offersNothing() {
        let post = FeedPost(author: "alice", type: "STORY", content: "Une story sans scène")
        XCTAssertNil(PostSaveAction.imagerAction(for: post, coordinator: MediaSaveCoordinator(exitGate: .open)))
    }

    func test_offers_agreesWithTheRequest_forTextPhotoEmptyStoryAndScene() {
        let photo = FeedMedia(id: "p1", type: .image, url: "https://staging.meeshy.me/p1.jpg", width: 1200, height: 800)
        let posts = [FeedPost(author: "alice", type: "POST", content: "texte"),
                     FeedPost(author: "alice", type: "POST", content: "", media: [photo]),
                     FeedPost(author: "alice", type: "POST", content: "   "),
                     FeedPost(author: "alice", type: "STORY", content: "story"),
                     composedPost()]
        for post in posts {
            XCTAssertEqual(ImagerCardRequest.offers(post),
                           ImagerCardRequest.post(post, viewer: Self.viewer, preferredLanguages: ["fr"]) != nil,
                           "type \(post.type ?? "") contenu « \(post.content) »")
        }
    }

    func test_postRequest_originalBelowRankOne_imagesTheServedLanguage() throws {
        let post = FeedPost(author: "alice", type: "POST", content: "Hello", originalLanguage: "en",
                            translations: ["fr": PostTranslation(text: "Bonjour")])

        let request = try XCTUnwrap(ImagerCardRequest.post(post, viewer: Self.viewer, preferredLanguages: ["fr", "en"]))

        XCTAssertEqual(request.subject.reply.text, "Bonjour")
    }

    func test_quickly_keepsTheCard_andAsksForTheDefaultFormat() throws {
        let request = try XCTUnwrap(ImagerCardRequest.post(composedPost(), viewer: Self.viewer, preferredLanguages: ["fr"]))

        XCTAssertFalse(request.quick)
        XCTAssertTrue(request.quickly.quick)
        XCTAssertEqual(request.quickly.subject, request.subject)
        XCTAssertEqual(request.quickly.lead?.id, request.lead?.id)
    }

    // MARK: - Une story et une scène de galerie aussi

    func test_storyRequest_paintsTheStoryRender_signedByItsAuthor() async throws {
        let (sut, exporter, _) = makeSUT()
        let story = story(seconds: 45)

        let request = ImagerCardRequest.story(story, author: StoryExportAuthor(userId: "u1", name: "awa"),
                                              accentColor: "6366F1", service: sut)

        XCTAssertEqual(request.lead?.id, "story:\(story.id)")
        XCTAssertEqual(request.subject.reply.author, "awa")
        XCTAssertEqual(request.subject.media.first?.author?.name, "awa")
        XCTAssertEqual(exporter.prepareCallCount, 0)
        let rendered = await request.lead?.render()
        let file = try XCTUnwrap(rendered)
        defer { try? FileManager.default.removeItem(at: file) }
        XCTAssertEqual(exporter.lastAppendsBrandOutro, true, "le générique de clôture sur tous, Imager compris (#22721)")
        XCTAssertNil(exporter.lastIntro, "la carte présente déjà la story : pas d'interlude")
        XCTAssertEqual(exporter.lastSlide?.computedTotalDuration(), 45)
    }

    func test_sceneRequest_rendersTheOpenScene() async throws {
        let (sut, exporter, _) = makeSUT()
        let document = CanvasV3(scenes: [SceneV3(id: "sc0", objects: [
            ObjectV3(id: "t0", kind: .text, anchor: .free(x: 0.5, y: 0.5), plane: .fg, z: 1,
                     transform: TransformV3(), payload: ["text": .string("Scène")])
        ])])
        let scene = GallerySceneItem(
            id: "scene:post-g#0", postId: "post-g", document: document, sceneIndex: 0,
            carrier: StoryItem(id: "post-g", content: "", storyEffects: StoryEffects(rendering: document, sceneIndex: 0),
                               createdAt: Date(timeIntervalSince1970: 0)),
            mediaId: nil, aspect: SceneShape.aspect, canvasAspect: SceneShape.aspect, moves: false,
            thumbHash: nil, thumbnailURL: nil)

        let request = ImagerCardRequest.scene(scene, accentColor: "6366F1", service: sut)

        XCTAssertEqual(request.lead?.id, scene.id)
        XCTAssertEqual(request.subject.media.map(\.media.id), [scene.id])
        XCTAssertNil(request.subject.heroID, "la scène rendue se place comme toute vidéo (#26087)")
        let rendered = await request.lead?.render()
        let file = try XCTUnwrap(rendered)
        defer { try? FileManager.default.removeItem(at: file) }
        XCTAssertEqual(exporter.prepareCallCount, 1)
        XCTAssertEqual(request.lead?.media(rendered: file).media.kind, .image, "une scène fixe arrive en photo")
    }

    func test_save_fourMinutes_rendersEverything() async {
        let (sut, exporter, photos) = makeSUT()

        sut.save(story: story(seconds: 240), author: nil)
        await waitUntil { photos.savedVideoURLs.count == 1 }

        XCTAssertEqual(exporter.lastSlide?.computedTotalDuration(), 240)
    }

    func test_choiceLabel_saysTheQuarterAndItsDuration() {
        XCTAssertEqual(ImagerLengthLabel.label(for: ImagerLengthChoice(quarter: .two, duration: 120)), "2/4 · 2:00")
        XCTAssertEqual(ImagerLengthLabel.label(for: ImagerLengthChoice(quarter: .one, duration: 75.4)), "1/4 · 1:15")
        XCTAssertEqual(ImagerLengthLabel.label(for: ImagerLengthChoice(quarter: .four, duration: 3725)), "4/4 · 1:02:05")
    }

    // MARK: - Plus aucun chemin n'ouvre la vue de scène

    func test_noHost_opensTheSceneImagerView() throws {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("Meeshy")
        let walker = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
        let sources = walker.compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(sources.count, 100, "la garde lit les sources de l'app")
        let callers = sources.filter { file in
            guard let source = try? String(contentsOf: file, encoding: .utf8) else { return false }
            let code = MyStoriesSourceCorpus.strippingComments(source)
            return ["ImagerPresenter", "ImagerSheet", ".image(story:", ".image(post:", ".image(scene:", "presentImager"]
                .contains { code.contains($0) }
        }.map(\.lastPathComponent)
        XCTAssertEqual(callers, [], "« Imager » n'ouvre que l'atelier de carte")
        let rules = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelPlaybackRules.swift"))
        XCTAssertTrue(rules.contains("ImagerCardRequest.post($0, quick: $1, service: service)"))
    }

    func test_storyRail_imagesThroughTheCardWorkshop() throws {
        let rail = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift"))
        XCTAssertTrue(rail.contains("MessageCardExportPresenter.present(ImagerCardRequest.story(story"))
    }

    /// « Imager » n'est offert qu'une fois au lecteur de réels (#21864) : la
    /// baguette du rail, jamais une seconde fois dans le ⋯ de la barre haute.
    func test_theReelPlayer_offersImager_onlyFromItsRail() throws {
        let player = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelsPlayerView.swift"))
        let wiring = "onImager: PostSaveAction.imagerAction(for: reel, coordinator: mediaSaveCoordinator)"
        XCTAssertEqual(player.components(separatedBy: wiring).count - 1, 1, "une seule baguette câblée : celle du rail")
        let file = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift"))
        let menuStart = try XCTUnwrap(file.range(of: "struct ReelMoreOptionsMenu"))
        let rail = String(file[..<menuStart.lowerBound])
        let menu = String(file[menuStart.lowerBound...])
        XCTAssertTrue(rail.contains("if let onImager"), "le rail porte la baguette")
        XCTAssertTrue(rail.contains("systemImage: FullscreenChromeSymbol.imager"))
        XCTAssertFalse(menu.contains("onImager"), "le ⋯ du lecteur ne redit pas la baguette du rail")
        XCTAssertFalse(menu.contains("MessageCardExportMenu.imageLabel"), "le ⋯ du lecteur ne redit pas la baguette du rail")
        XCTAssertTrue(menu.contains("\"feed.reel.save_media\""), "« Sauvegarder » le média reste au ⋯")
    }

    func test_storyMenu_offersImager_rightAfterTheVideoExport() {
        let plan = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: false, hasAudioTranscript: false, canCompose: true)
        XCTAssertTrue(plan.sections.contains([.share, .compose, .save, .imager]))
        let bare = StoryOptionsMenuPlan.resolve(hasStory: false, isOwnStory: false, hasAudioTranscript: false, canCompose: true)
        XCTAssertFalse(bare.entries.contains(.imager), "sans story, rien à imager")
    }

    func test_storyMenu_imagerEntry_imagesTheCurrentStory_signedByItsAuthor() throws {
        let header = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Header.swift"))
        let start = try XCTUnwrap(header.range(of: "case .imager:"))
        let block = String(header[start.upperBound...].prefix(600))
        XCTAssertTrue(block.contains("MessageCardExportPresenter.present(ImagerCardRequest.story(story, author: currentGroup.map { StoryExportAuthor.served(from: $0) }"))
        XCTAssertTrue(block.contains("MessageCardExportMenu.imageLabel"), "le mot « Imager » est celui de la conversation")
    }

    /// L'entrée « Imager » suit « Sauvegarder », comme au lecteur de réels, et
    /// précède ce qui vient après dans chaque menu : l'hôte la pose par `call`,
    /// entre `save` et `next`.
    private func assertImagerFollows(_ save: String, before next: String, in path: String,
                                     calling call: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let source = MyStoriesSourceCorpus.strippingComments(try AppSourceGuard.unit(path))
        let saveAt = try XCTUnwrap(source.range(of: save), "\(path) : \(save)", file: file, line: line)
        let imagerAt = try XCTUnwrap(source.range(of: call, range: saveAt.upperBound..<source.endIndex),
                                     "\(path) : « Imager » (\(call)) après « Sauvegarder »", file: file, line: line)
        let nextAt = try XCTUnwrap(source.range(of: next, range: saveAt.upperBound..<source.endIndex), file: file, line: line)
        XCTAssertLessThan(imagerAt.lowerBound, nextAt.lowerBound, "\(path) : « Imager » juste après « Sauvegarder »",
                          file: file, line: line)
    }

    /// Le couple partagé pose « Sauvegarder » PUIS « Imager » — l'ordre ne se
    /// réécrit plus chez chaque hôte.
    func test_theSharedSaveItems_putImagerRightAfterSave() throws {
        let items = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Export/PostSaveMenuItems.swift"))
        let saveAt = try XCTUnwrap(items.range(of: "Button(action: save)"))
        let imagerAt = try XCTUnwrap(items.range(of: "ImagerMenuButton(action: imager)"))
        XCTAssertLessThan(saveAt.lowerBound, imagerAt.lowerBound)
        let button = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Export/ImagerMenuButton.swift"))
        XCTAssertTrue(button.contains("if let action"), "rien à rendre ⇒ pas d'entrée")
        XCTAssertTrue(button.contains("MessageCardExportMenu.imageLabel"), "le mot « Imager » des autres menus")
    }

    /// « Imager » a UN chemin sur la carte, la baguette de la rangée (#16541) :
    /// le ⋯ ne garde que « Sauvegarder » le média, sans redire « Imager » ni le
    /// marque-page (#21859).
    func test_theFeedPostCard_offersImager_onlyFromItsRow_andTheMenuKeepsSaveMedia() throws {
        let header = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedPostCard+Header.swift"))
        XCTAssertTrue(header.contains("\"feed.reel.save_media\""), "« Sauvegarder » le média reste dans le ⋯")
        XCTAssertTrue(header.contains("imager: nil"), "le ⋯ ne redit pas la baguette de la rangée")
        XCTAssertFalse(header.contains("\"feed.post.save\""), "le ⋯ ne redit pas le marque-page de la rangée")
        let bar = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedPostActionsBar.swift"))
        XCTAssertTrue(bar.contains("ImagerWandButton("), "la baguette de la rangée est le chemin d'« Imager »")
        let card = MyStoriesSourceCorpus.strippingComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedPostCard.swift"))
        XCTAssertTrue(card.contains("PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator)"))
    }

    /// « Imager » n'est offert qu'une fois sur la carte d'un réel du fil
    /// (#21864) : la baguette de la rangée, jamais une seconde fois dans le ⋯.
    func test_theReelFeedCard_offersImager_onlyFromItsRow_andTheMenuKeepsSaveMedia() throws {
        let card = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelFeedCard.swift"))
        let menuStart = try XCTUnwrap(card.range(of: "private var moreOptionsMenuContent"))
        let menu = String(card[menuStart.lowerBound...])
        XCTAssertTrue(menu.contains("\"feed.reel.save_media\""), "« Sauvegarder » le média reste au ⋯")
        XCTAssertFalse(menu.contains("ImagerMenuButton("), "le ⋯ ne redit pas la baguette de la rangée")
        XCTAssertTrue(card.contains("ImagerWandButton("), "la baguette de la rangée est le chemin d'« Imager »")
        XCTAssertTrue(card.contains("PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator)"))
    }

    /// « Imager » a UN chemin au détail, la baguette de la barre (#16541) : le ⋯
    /// ne garde que « Sauvegarder » le média et « Ajouter au Kernel », sans
    /// redire « Imager » ni le favori (#21859).
    func test_thePostDetail_offersImager_onlyFromItsBar_andTheMenuKeepsSaveMedia() throws {
        let detail = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/PostDetailView.swift"))
        let bar = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/PostDetailView+Actions.swift"))
        XCTAssertTrue(detail.contains("imager: nil"), "le ⋯ ne redit pas la baguette de la barre")
        XCTAssertFalse(detail.contains("\"feed.post.save\""), "le ⋯ ne redit pas le favori de la barre")
        XCTAssertTrue(detail.contains("keepInKernel: keepInKernel"), "« Ajouter au Kernel » reste au ⋯")
        XCTAssertTrue(bar.contains("ImagerWandButton("), "la baguette de la barre est le chemin d'« Imager »")
        XCTAssertTrue(bar.contains("PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator)"))
    }

    func test_theGalleryScene_offersImager_rightAfterSave_andImagesTheOpenScene() throws {
        try assertImagerFollows("Text(saveVerb)", before: "currentOffersForward",
                                in: "Meeshy/Features/Main/Views/ConversationMediaGalleryView+Menu.swift",
                                calling: "ImagerMenuButton(action: { imageCurrent(scene) })")
        let menu = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationMediaGalleryView+Menu.swift"))
        XCTAssertTrue(menu.contains("if case .scene(let scene) = subject"), "une pièce transmise n'a rien à imager")
        XCTAssertTrue(menu.contains("MessageCardExportPresenter.present(ImagerCardRequest.scene(scene, accentColor: accentColor))"))
    }
}
