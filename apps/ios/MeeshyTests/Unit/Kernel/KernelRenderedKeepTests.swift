import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Rend un fichier aux octets connus et retient la slide reçue.
@MainActor
private final class BytesExporter: StoryVideoExportServiceProviding {
    static let bytes = Data([0x52, 0x45, 0x4E, 0x44, 0x55])
    var fails = false
    private(set) var slides: [StorySlide] = []
    private(set) var rendered: [URL] = []

    func prepareExport(slide: StorySlide, languages: [String], watermark: StoryExportWatermark?,
                       intro: StoryExportIntroContent?, outro: StoryExportIntroContent?, inputs: StoryExportInputs,
                       appendsBrandOutro: Bool, onProgress: ((Double) -> Void)?,
                       onPhaseChange: ((StoryExportPhase) -> Void)?) async -> URL? {
        slides.append(slide)
        guard !fails else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("rendu-\(UUID().uuidString).mp4")
        try? Self.bytes.write(to: url)
        rendered.append(url)
        return url
    }

    func cleanupExport(at url: URL) { try? FileManager.default.removeItem(at: url) }
}

/// Un fichier de la publication ne se demande jamais.
private final class RefusingResolver: MediaSaveSourceResolving, @unchecked Sendable {
    private(set) var asked: [String] = []

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        asked.append(request.remoteURLString)
        throw MediaSaveError.sourceUnavailable
    }
}

@MainActor
private final class PermissionAnswers {
    nonisolated deinit {}
    var isWithdrawn = false
}

/// #22821 — un autre garde le RENDU d'une œuvre composée quand son auteur le permet, jamais la source.
@MainActor
final class KernelRenderedKeepTests: XCTestCase {
    private let viewerId = "68f33afa8ae497b2054c84e9"

    // MARK: - Fabriques

    private func post(extraJSON: String = "", bounded: Bool = true) -> FeedPost {
        let api: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8301","type":"POST","content":"Souvenirs","createdAt":"2026-12-08T10:00:00.000Z",
         "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"},
         "media":[{"id":"6aa868a7d5f0ce06898b8310","fileName":"plage.jpg","mimeType":"image/jpeg","fileUrl":"https://cdn.meeshy.test/plage.jpg","order":0},
                  {"id":"6aa868a7d5f0ce06898b8311","fileName":"vague.mp4","mimeType":"video/mp4","fileUrl":"https://cdn.meeshy.test/vague.mp4","order":1}]\(extraJSON)}
        """)
        var post = api.toFeedPost(preferredLanguages: [])
        if bounded { post.storyEffects = boundedScene() }
        return post
    }

    /// Recadrée à la moitié de sa largeur, et une vidéo qui commence à 20 s.
    private func boundedScene() -> StoryEffects {
        var cropped = StoryMediaObject(postMediaId: "6aa868a7d5f0ce06898b8310", mediaType: "image", aspectRatio: 1)
        cropped.crop = MediaCropRect(x: 0.2, y: 0.2, width: 0.5, height: 0.5)
        var trimmed = StoryMediaObject(postMediaId: "6aa868a7d5f0ce06898b8311", mediaType: "video", aspectRatio: 1)
        trimmed.sourceStart = 20
        var effects = StoryEffects()
        effects.mediaObjects = [cropped, trimmed]
        return effects
    }

    private func repostJSON(allowKeeping: Bool, extra: String = "") -> String {
        """
        ,"repostOf":{"id":"6aa868a7d5f0ce06898b8399","type":"POST","content":"Source","allowKeeping":\(allowKeeping)\(extra),
         "createdAt":"2026-12-07T10:00:00.000Z","author":{"id":"68f33afa8ae497b2054c84d1","username":"source"},
         "media":[{"id":"6aa868a7d5f0ce06898b8320","fileName":"dune.jpg","mimeType":"image/jpeg","fileUrl":"https://cdn.meeshy.test/dune.jpg","order":0}]}
        """
    }

    /// Un repartage nu : ni texte, ni média à lui ; la scène est celle de la source.
    private func bareRepost(allowKeeping: Bool, extra: String = "") -> FeedPost {
        let api: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8302","type":"POST","createdAt":"2026-12-08T10:00:00.000Z",
         "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"}\(repostJSON(allowKeeping: allowKeeping, extra: extra))}
        """)
        var post = api.toFeedPost(preferredLanguages: [])
        post.repost?.storyEffects = boundedScene()
        return post
    }

    private func service(_ exporter: BytesExporter) -> StoryPhotoSaveService {
        StoryPhotoSaveService(exporter: exporter, photoSaver: StubPhotoSaver(), toasts: MockFeedbackToast(),
                              preferredLanguages: { ["fr"] }, intro: { nil }, authorIntro: { _ in nil },
                              stillFrame: { _ in nil })
    }

    private func coordinator(_ resolver: RefusingResolver) -> MediaSaveCoordinator {
        MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
    }

    private func action(_ post: FeedPost, _ coordinator: MediaSaveCoordinator, _ service: StoryPhotoSaveService) -> (() -> Void)? {
        PostSaveAction.keepInKernelAction(for: post, coordinator: coordinator, viewerId: viewerId, isRegistered: true,
                                          kernelAvailable: true, service: service)
    }

    private func story(allowKeeping: Bool?, repostOfId: String? = nil, sourceAllowKeeping: Bool? = nil) -> StoryItem {
        var story = StoryItem(id: "s1", content: "Coucher", media: [], storyEffects: boundedScene(), createdAt: Date(),
                              expiresAt: nil, repostOfId: repostOfId, isViewed: false)
        story.allowKeeping = allowKeeping
        story.sourceAllowKeeping = sourceAllowKeeping
        return story
    }

    private func group(_ story: StoryItem) -> StoryGroup {
        StoryGroup(id: "68f33afa8ae497b2054c84d7", username: "auteur", avatarColor: "000000", stories: [story])
    }

    // MARK: - Publication

    func test_permittedScene_keepsTheRenderedBytes_neverASourceFile() async throws {
        var permitted = post()
        permitted.allowKeeping = true
        let exporter = BytesExporter()
        let resolver = RefusingResolver()
        let coordinator = coordinator(resolver)

        XCTAssertNotNil(action(permitted, coordinator, service(exporter)))
        await KernelRenderedKeep.keep(permitted, coordinator: coordinator, service: service(exporter), reread: rereads(allowKeeping: true))

        let item = try XCTUnwrap(coordinator.kernelBatch?.items.first)
        XCTAssertEqual(coordinator.kernelBatch?.items.count, 1)
        XCTAssertEqual(item.data, BytesExporter.bytes)
        XCTAssertEqual(item.provenance?.author, "auteur")
        XCTAssertEqual(resolver.asked, [], "aucun fichier de la publication n'est demandé")
        let objects = try XCTUnwrap(exporter.slides.first?.effects.mediaObjects)
        XCTAssertEqual(objects.first?.crop?.width, 0.5)
        XCTAssertEqual(objects.last?.sourceStart, 20)
        let file = try XCTUnwrap(exporter.rendered.first)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path), "le rendu temporaire ne reste pas")
    }

    func test_withoutPermission_offersNothing_andRendersNothing() async {
        let exporter = BytesExporter()
        let coordinator = coordinator(RefusingResolver())

        XCTAssertNil(action(post(), coordinator, service(exporter)))
        await KernelRenderedKeep.keep(post(), coordinator: coordinator, service: service(exporter))

        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertTrue(exporter.slides.isEmpty)
    }

    /// Un média SANS scène se garde comme avant : la permission ne concerne que ce qui se compose.
    func test_aPlainMedia_needsNoPermission() {
        XCTAssertNotNil(action(post(bounded: false), coordinator(RefusingResolver()), service(BytesExporter())))
    }

    func test_aFailedRender_saysSo_andReachesNoFile() async {
        var permitted = post()
        permitted.allowKeeping = true
        let exporter = BytesExporter()
        exporter.fails = true
        let coordinator = coordinator(RefusingResolver())

        await KernelRenderedKeep.keep(permitted, coordinator: coordinator, service: service(exporter))

        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertFalse(coordinator.isProcessing)
        guard case .failed = coordinator.lastOutcome else { return XCTFail("l'échec doit se dire") }
    }

    // MARK: - La permission se relit juste avant de garder

    /// Ce que la passerelle resservirait à l'instant de garder.
    private func rereads(allowKeeping: Bool) -> KernelRenderedKeep.Reread {
        { id in
            JSONStub.decode("""
            {"id":"\(id)","type":"POST","content":"Souvenirs","createdAt":"2026-12-08T10:00:00.000Z","allowKeeping":\(allowKeeping),
             "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"}}
            """)
        }
    }

    func test_aPermissionWithdrawnSinceTheCache_keepsNothing_andErasesTheRendering() async throws {
        var permitted = post()
        permitted.allowKeeping = true
        let cachedStory = story(allowKeeping: true)
        let offer = try XCTUnwrap(StoryKernelKeep.offer(for: cachedStory, in: group(cachedStory), viewerId: viewerId))
        let gone: KernelRenderedKeep.Reread = { _ in throw MeeshyError.server(statusCode: 404, message: "") }
        let forbidden: KernelRenderedKeep.Reread = { _ in throw MeeshyError.forbidden(reason: nil, body: nil) }
        for reread in [rereads(allowKeeping: false), gone, forbidden] {
            let exporter = BytesExporter()
            let coordinator = coordinator(RefusingResolver())
            await KernelRenderedKeep.keep(permitted, coordinator: coordinator, service: service(exporter), reread: reread)
            XCTAssertNil(coordinator.kernelBatch)
            guard case .failed = coordinator.lastOutcome else { return XCTFail("le refus doit se dire") }
            await KernelRenderedKeep.keep(offer, coordinator: coordinator, service: service(exporter), reread: reread)
            XCTAssertNil(coordinator.kernelBatch)
            XCTAssertEqual(exporter.rendered.count, 2)
            XCTAssertFalse(exporter.rendered.contains { FileManager.default.fileExists(atPath: $0.path) })
        }
    }

    /// Une coupure ne vaut pas un refus : le rendu attend, et la permission se redemande avant de sceller.
    func test_aPermissionTheNetworkHides_holdsTheRendering_untilItIsReadAgain() async throws {
        var permitted = post()
        permitted.allowKeeping = true
        for failure in [URLError(.notConnectedToInternet), MeeshyError.server(statusCode: 503, message: "")] as [any Error] {
            let coordinator = coordinator(RefusingResolver())

            await KernelRenderedKeep.keep(permitted, coordinator: coordinator, service: service(BytesExporter()), reread: { _ in throw failure })

            let item = try XCTUnwrap(coordinator.kernelBatch?.items.first)
            let permit = await item.permit()
            XCTAssertEqual(permit, .unread)
        }
    }

    /// La garde relit la permission elle-même, à la confirmation : ce que la feuille tient sait la redemander.
    func test_theBatchRereadsThePermission_whenItIsConfirmed() async throws {
        var permitted = post()
        permitted.allowKeeping = true
        let cachedStory = story(allowKeeping: true)
        let offer = try XCTUnwrap(StoryKernelKeep.offer(for: cachedStory, in: group(cachedStory), viewerId: viewerId))
        let answers = PermissionAnswers()
        let granted = rereads(allowKeeping: true), withdrawn = rereads(allowKeeping: false)
        let reread: KernelRenderedKeep.Reread = { try await (answers.isWithdrawn ? withdrawn : granted)($0) }
        for goIn in [
            { (c: MediaSaveCoordinator) in await KernelRenderedKeep.keep(permitted, coordinator: c, service: self.service(BytesExporter()), reread: reread) },
            { (c: MediaSaveCoordinator) in await KernelRenderedKeep.keep(offer, coordinator: c, service: self.service(BytesExporter()), reread: reread) },
        ] {
            answers.isWithdrawn = false
            let coordinator = coordinator(RefusingResolver())
            await goIn(coordinator)
            let item = try XCTUnwrap(coordinator.kernelBatch?.items.first)
            let before = await item.permit()
            XCTAssertEqual(before, .granted)

            answers.isWithdrawn = true

            let after = await item.permit()
            XCTAssertEqual(after, .withdrawn)
        }
    }

    // MARK: - Republication

    func test_aRepost_followsThePermissionOfTheOriginal() throws {
        let work = try XCTUnwrap(bareRepost(allowKeeping: true).renderedKeepWork)
        XCTAssertEqual(work.id, "6aa868a7d5f0ce06898b8399")
        XCTAssertEqual(work.kernelProvenance.author, "source")
        XCTAssertEqual(work.storyEffects?.mediaObjects?.first?.crop?.width, 0.5)

        var refused = bareRepost(allowKeeping: false)
        refused.allowKeeping = true
        XCTAssertNil(refused.renderedKeepWork, "la permission d'une enveloppe ne vaut rien pour l'œuvre d'un autre")
    }

    func test_aRepost_whoseSourceWithdrewItsPermission_keepsNothing() async throws {
        let cached = bareRepost(allowKeeping: true)
        let served: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8302","type":"POST","createdAt":"2026-12-08T10:00:00.000Z","allowKeeping":true,
         "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"}\(repostJSON(allowKeeping: false, extra: ""))}
        """)
        let exporter = BytesExporter()
        let coordinator = coordinator(RefusingResolver())

        await KernelRenderedKeep.keep(cached, coordinator: coordinator, service: service(exporter), reread: { _ in served })

        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertFalse(exporter.rendered.contains { FileManager.default.fileExists(atPath: $0.path) })
    }

    func test_aCopyOfAnEphemeralSource_isNeverKept() {
        var copy = post()
        copy.allowKeeping = true
        copy.copiesEphemeralSource = true
        XCTAssertNil(copy.renderedKeepWork)
        XCTAssertNil(bareRepost(allowKeeping: true, extra: #","copiesEphemeralSource":true"#).renderedKeepWork)
    }

    // MARK: - Story

    func test_aPermittedStory_keepsItsRendering() async throws {
        let permitted = story(allowKeeping: true)
        let offer = try XCTUnwrap(StoryKernelKeep.offer(for: permitted, in: group(permitted), viewerId: viewerId))
        let exporter = BytesExporter()
        let resolver = RefusingResolver()
        let coordinator = coordinator(resolver)

        await KernelRenderedKeep.keep(offer, coordinator: coordinator, service: service(exporter), reread: rereads(allowKeeping: true))

        XCTAssertEqual(coordinator.kernelBatch?.items.map(\.data), [BytesExporter.bytes])
        XCTAssertEqual(resolver.asked, [])
    }

    func test_aStory_offersNothingWithoutPermission_andARepostReadsItsSource() {
        let refused = story(allowKeeping: nil)
        XCTAssertNil(StoryKernelKeep.offer(for: refused, in: group(refused), viewerId: viewerId))

        XCTAssertTrue(StoryKernelKeep.allowsRendered(story(allowKeeping: false, repostOfId: "o1", sourceAllowKeeping: true)))
        XCTAssertFalse(StoryKernelKeep.allowsRendered(story(allowKeeping: true, repostOfId: "o1", sourceAllowKeeping: false)))
        var copy = story(allowKeeping: true)
        copy.copiesEphemeralSource = true
        XCTAssertFalse(StoryKernelKeep.allowsRendered(copy))
    }
}
