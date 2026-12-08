import XCTest
import MeeshySDK
@testable import Meeshy

/// Rend, pour chaque URL demandée, le fichier qu'on lui a confié.
private final class FilesByURLResolver: MediaSaveSourceResolving, @unchecked Sendable {
    var files: [String: URL] = [:]
    private(set) var requests: [MediaSaveRequest] = []

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        requests.append(request)
        guard let file = files[request.remoteURLString] else { throw MediaSaveError.sourceUnavailable }
        return file
    }
}

/// #22451 (G4) — une publication, une story ou un seul de leurs médias se
/// garde dans le Kernel : « toute la publication ou ce média ».
@MainActor
final class KernelKeepPublicationTests: XCTestCase {

    // MARK: - Fabriques

    private func post(media: [(name: String, mime: String)], type: String = "POST") -> FeedPost {
        let items = media.enumerated().map { index, item in
            #"{"id":"6aa868a7d5f0ce06898b83\#(String(format: "%02d", 10 + index))","fileName":"\#(item.name)","mimeType":"\#(item.mime)","fileUrl":"https://cdn.meeshy.test/\#(item.name)","order":\#(index)}"#
        }.joined(separator: ",")
        let api: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8301","type":"\(type)","content":"Trois souvenirs","createdAt":"2026-12-08T10:00:00.000Z",
         "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"},
         "media":[\(items)]}
        """)
        return api.toFeedPost(preferredLanguages: [])
    }

    private var threeMediaPost: FeedPost {
        post(media: [("plage.jpg", "image/jpeg"), ("vague.mp4", "video/mp4"), ("dune.jpg", "image/jpeg")])
    }

    private func story(media: [FeedMedia]) -> StoryItem {
        StoryItem(id: "s1", content: "Coucher", media: media, storyEffects: nil, createdAt: Date(), expiresAt: nil, isViewed: false)
    }

    private func file(_ bytes: [UInt8], _ ext: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("keep-pub-\(UUID().uuidString).\(ext)")
        try Data(bytes).write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func batch(of coordinator: MediaSaveCoordinator) async -> KernelKeepBatch? {
        for _ in 0..<200 {
            if let batch = coordinator.kernelBatch { return batch }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return nil
    }

    // MARK: - La règle : toute la publication, ou le média affiché

    func test_resolve_threeMediaPost_offersTheWholePublication_andTheMediaSaveWouldKeep() throws {
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true))
        XCTAssertEqual(keep.whole.map(\.fileName), ["plage.jpg", "vague.mp4", "dune.jpg"])
        XCTAssertEqual(keep.shown.fileName, "vague.mp4", "le média affiché est celui que « Sauvegarder » enregistre")
        XCTAssertEqual(keep.shownPosition, 2)
        XCTAssertTrue(keep.asksFirst, "une publication à plusieurs médias demande d'abord : tout, ou ce média")
    }

    /// Sur iOS, une publication porte presque toujours sa scène (`canvasV3`) :
    /// « Sauvegarder » la rend en vidéo, mais le Kernel garde ses MÉDIAS — le
    /// texte et la mise en scène restent sur le serveur. Mesuré au simulateur :
    /// sans cela, aucune publication réelle n'offrait l'entrée.
    func test_resolve_postCarryingItsScene_stillOffersItsMedia() throws {
        var scened = threeMediaPost
        var effects = StoryEffects()
        effects.canvasV3 = CanvasV3(scenes: [SceneV3(id: "s1", objects: [])])
        scened.storyEffects = effects
        XCTAssertEqual(PostSaveRoute.resolve(for: scened, mayLeave: true), .renderScene)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: scened, mayLeave: true))
        XCTAssertEqual(keep.whole.count, 3)
        XCTAssertEqual(keep.shown.fileName, "vague.mp4")
    }

    func test_resolve_singleMediaPost_keepsWithoutAsking() throws {
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: post(media: [("plage.jpg", "image/jpeg")]), mayLeave: true))
        XCTAssertFalse(keep.asksFirst)
        XCTAssertEqual(keep.whole.count, 1)
    }

    func test_resolve_closedGate_orNoMedia_offersNothing() {
        XCTAssertNil(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: false))
        XCTAssertNil(PublicationKernelKeep.resolve(for: post(media: []), mayLeave: true))
    }

    func test_choiceLabels_sayHowManyAndWhichOne() throws {
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true))
        XCTAssertTrue(KernelKeepCopy.wholePublication(count: keep.whole.count).contains("3"))
        let shown = KernelKeepCopy.shownMedia(position: keep.shownPosition, of: keep.whole.count)
        XCTAssertTrue(shown.contains("2") && shown.contains("3"), shown)
    }

    // MARK: - Le geste du « ⋯ »

    func test_postAction_multiMedia_asksFirst_andResolvesNothingYet() throws {
        let resolver = FilesByURLResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        let action = try XCTUnwrap(PostSaveAction.keepInKernelAction(for: threeMediaPost, coordinator: coordinator,
                                                                     isRegistered: true, kernelAvailable: true))
        action()
        XCTAssertEqual(coordinator.pendingKernelChoice?.whole.count, 3)
        XCTAssertTrue(resolver.requests.isEmpty, "rien n'est lu avant la réponse")
        XCTAssertNil(coordinator.kernelBatch)
    }

    /// Le critère du lot : garder une publication entière, puis un seul de ses
    /// médias — les deux arrivent à la feuille.
    func test_keepWholePublication_thenOneMedia_bothReachTheSheet() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = [
            "https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF, 0x01], "jpg"),
            "https://cdn.meeshy.test/vague.mp4": try file([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6D, 0x70, 0x34, 0x32], "mp4"),
            "https://cdn.meeshy.test/dune.jpg": try file([0xFF, 0xD8, 0xFF, 0x02], "jpg"),
        ]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true))

        await coordinator.keepInKernel(choice: .whole, of: keep)
        let whole = try XCTUnwrap(coordinator.kernelBatch)
        XCTAssertEqual(whole.items.map(\.name), ["plage.jpg", "vague.mp4", "dune.jpg"])
        XCTAssertEqual(whole.items.map(\.category), [.image, .video, .image], "les médias se rangent par type")
        XCTAssertEqual(Set(whole.items.compactMap(\.source)), ["publication"])

        coordinator.kernelBatch = nil
        await coordinator.keepInKernel(choice: .shown, of: keep)
        let one = try XCTUnwrap(coordinator.kernelBatch)
        XCTAssertEqual(one.items.map(\.name), ["vague.mp4"])
    }

    /// Un seul média de trop pour le Kernel : rien n'est préparé, et c'est dit.
    func test_keepWholePublication_oneMediaUnreachable_saysTheFailure_andPreparesNothing() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = ["https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF], "jpg")]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true))
        await coordinator.keepInKernel(choice: .whole, of: keep)
        XCTAssertNil(coordinator.kernelBatch)
        guard case .failed = coordinator.lastOutcome else { return XCTFail("l'échec se dit, il n'est jamais avalé") }
    }

    func test_keepInKernel_sealedGate_preparesNothing() async throws {
        let resolver = FilesByURLResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .sealed, resolver: resolver)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true))
        await coordinator.keepInKernel(choice: .whole, of: keep)
        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertTrue(resolver.requests.isEmpty)
    }

    // MARK: - La story

    func test_story_keepsItsMedia_notItsText() {
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000"),
                     FeedMedia(id: "m2", type: .video, url: nil, thumbnailColor: "000000")]
        let requests = StoryKernelKeep.requests(for: story(media: media), authorUsername: "auteur")
        XCTAssertEqual(requests.map(\.remoteURLString), ["https://cdn.meeshy.test/s1.jpg"])
        XCTAssertEqual(requests.first?.kind, .image)
        XCTAssertTrue(StoryKernelKeep.requests(for: story(media: []), authorUsername: nil).isEmpty)
    }

    func test_storyMenu_offersKeepRightAfterSave_onlyWhenTheKernelCanTakeIt() throws {
        let offered = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: false, hasAudioTranscript: false,
                                                   canCompose: false, offersKernel: true)
        let save = try XCTUnwrap(offered.entries.firstIndex(of: .save))
        XCTAssertEqual(offered.entries[save + 1], .keepInKernel)
        let absent = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: false, hasAudioTranscript: false, canCompose: false)
        XCTAssertFalse(absent.entries.contains(.keepInKernel), "jamais grisé : absent")
        let pending = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: true, hasAudioTranscript: false,
                                                   canCompose: false, isPending: true, offersKernel: true)
        XCTAssertFalse(pending.entries.contains(.keepInKernel), "une story en attente n'a rien sur le serveur à garder")
    }

    func test_storyKeep_bringsItsMediaToTheSheet_asAPublication() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = ["https://cdn.meeshy.test/s1.jpg": try file([0xFF, 0xD8, 0xFF], "jpg")]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000")]
        await coordinator.keepInKernel(StoryKernelKeep.requests(for: story(media: media), authorUsername: "auteur"), source: .publication)
        let prepared = await batch(of: coordinator)
        let incoming = try XCTUnwrap(prepared?.items.first)
        XCTAssertEqual(incoming.category, .image)
        XCTAssertEqual(incoming.source, "publication")
    }

    // MARK: - Câblage : l'hôte rend l'action, rien n'est inerte

    func test_storyHeader_wiresTheKeepEntry_andTheSheetsHostTheFlow() throws {
        let header = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Header.swift"))
        XCTAssertTrue(header.contains("case .keepInKernel:"))
        let sheets = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerSheets.swift"))
        XCTAssertTrue(sheets.contains(".mediaSaveFlow(kernelKeep)"))
    }

    func test_saveFlowHost_asksWhatToKeep_andPresentsTheBatchSheet() throws {
        let host = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/MediaSaveFlowHost.swift"))
        XCTAssertTrue(host.contains("pendingKernelChoice"))
        XCTAssertTrue(host.contains("KernelKeepSheet(batch:"))
    }
}
