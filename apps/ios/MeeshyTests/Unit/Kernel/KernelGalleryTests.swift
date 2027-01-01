import AVFoundation
import SwiftUI
import XCTest
@testable import Meeshy
import MeeshySDK
@testable import MeeshyUI

/// #26894 — la galerie du Kernel : ce que le glissement parcourt, ce qui se charge, et la vidéo dans le lecteur commun.
@MainActor
final class KernelGalleryTests: XCTestCase {

    // MARK: - Le même code

    func test_folders_inheritedOnesTurnTogether_photosVideosAndSounds() {
        let folders = KernelGalleryRule.folders(sharingCodeWith: .video, mode: { _ in .inherited }, readable: { _ in true })
        XCTAssertEqual(folders, [.image, .video, .audio])
    }

    func test_folders_ownCode_turnsAlone_andStaysOutOfTheOthers() {
        let mode: (KernelCategory) -> KernelCategoryMode = { $0 == .video ? .ownCode : .inherited }
        XCTAssertEqual(KernelGalleryRule.folders(sharingCodeWith: .video, mode: mode, readable: { _ in true }), [.video])
        XCTAssertEqual(KernelGalleryRule.folders(sharingCodeWith: .image, mode: mode, readable: { _ in true }), [.image, .audio])
    }

    func test_folders_oneThatIsNotOpen_isNotTurned() {
        let folders = KernelGalleryRule.folders(sharingCodeWith: .image, mode: { _ in .inherited }, readable: { $0 != .audio })
        XCTAssertEqual(folders, [.image, .video])
    }

    func test_shows_onlyWhatAPageCanPlay() {
        XCTAssertTrue(KernelGalleryRule.shows(category: .audio, mimeType: "audio/ogg"))
        XCTAssertFalse(KernelGalleryRule.shows(category: .document, mimeType: "application/pdf"))
        XCTAssertFalse(KernelGalleryRule.shows(category: .video, mimeType: "application/octet-stream"))
    }

    // MARK: - Ce qui se charge

    func test_loads_theShownPageAlways_aNeighborOnlyWhenLight() {
        let heavy = KernelGalleryRule.neighborLimit + 1
        XCTAssertTrue(KernelGalleryRule.loads(isActive: true, distance: 0, openingSize: heavy))
        XCTAssertFalse(KernelGalleryRule.loads(isActive: false, distance: 1, openingSize: heavy))
        XCTAssertTrue(KernelGalleryRule.loads(isActive: false, distance: -1, openingSize: 1_000))
        XCTAssertFalse(KernelGalleryRule.loads(isActive: false, distance: 2, openingSize: 1_000))
    }

    /// Une vidéo lue à mesure ne pèse que ses bouts : la voisine s'ouvre d'avance, et y revenir ne montre pas d'attente (#26933).
    func test_openingSize_ofAVideoIsItsEnds_ofTheRestIsEverything() {
        let long = 500_000_000
        let video = KernelGalleryRule.openingSize(mimeType: "video/mp4", plainSize: long)
        XCTAssertTrue(KernelGalleryRule.loads(isActive: false, distance: 1, openingSize: video))
        XCTAssertEqual(KernelGalleryRule.openingSize(mimeType: "video/mp4", plainSize: 1_000), 1_000)
        XCTAssertEqual(KernelGalleryRule.openingSize(mimeType: "image/jpeg", plainSize: long), long)
    }

    func test_openingSize_neverKeepsAnyVideoFromBeingReadAhead() {
        let part = KernelCrypto.partPlainSize
        for size in [part - 1, part, part + 1, 2 * part + 1, 9 * part + 1, 9 * part + KernelCrypto.segmentSize - 1, 10 * part] {
            let opening = KernelGalleryRule.openingSize(mimeType: "video/mp4", plainSize: size)
            XCTAssertLessThanOrEqual(opening, KernelGalleryRule.neighborLimit, "\(size)")
            XCTAssertLessThanOrEqual(opening, size)
        }
    }

    func test_resumePoint_startsOverWhenBarelyBegunOrFinished() {
        XCTAssertEqual(KernelHeldVideo.resumePoint(at: 12, of: 60), 12)
        XCTAssertNil(KernelHeldVideo.resumePoint(at: 0.4, of: 60))
        XCTAssertNil(KernelHeldVideo.resumePoint(at: 59.5, of: 60))
        XCTAssertNil(KernelHeldVideo.resumePoint(at: 5, of: 0), "durée inconnue")
        XCTAssertNil(KernelHeldVideo.resumePoint(at: .nan, of: 60))
        XCTAssertEqual(KernelHeldVideo.resumePoint(at: 0, of: 0, before: 12), 12, "repartie avant d'être prête : sa place reste")
        XCTAssertNil(KernelHeldVideo.resumePoint(at: 0.4, of: 60, before: 12))
    }

    // MARK: - La page

    private final class Place: ObservableObject {
        nonisolated deinit {}
        @Published var distance: Int
        init(_ distance: Int) { self.distance = distance }
    }

    private struct Page: View {
        @ObservedObject var place: Place
        let model: KernelVaultModel
        let entry: KernelEntry
        let onOpened: (Data) -> Void
        var body: some View {
            page.overlay(alignment: .top) { Text(verbatim: "galerie") }
        }
        private var page: some View {
            KernelGalleryPage(model: model, entry: entry, distance: place.distance,
                              stage: MediaStageFraming.Result(frame: CGSize(width: 402, height: 600), media: CGSize(width: 402, height: 600), cornerRadius: 0),
                              presentation: .carded, label: "photo", onOpened: onOpened, onEnterStage: { _ in }, onDismiss: {})
        }
    }

    private func photo() async throws -> (phone: KernelPhone, model: KernelVaultModel, entry: KernelEntry, bytes: Data) {
        let bytes = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8)) }
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        _ = await model.add(KernelIncoming(data: bytes, name: "a.png", mimeType: "image/png", category: .image, source: nil))
        return (phone, model, try XCTUnwrap(model.entries[.image]?.first), bytes)
    }

    /// Le réseau est tombé pendant qu'elle se préparait, à côté : y arriver la relit, sans toucher ↻ (#26933).
    func test_aNeighborThatFailedAhead_readsAgainOnceShown() async throws {
        let (phone, model, entry, bytes) = try await photo()
        phone.gateway.cut("GET /me/kernel/items/:id/parts/:n")
        let place = Place(1)
        var opened: Data?
        let screen = RenderedScreen(Page(place: place, model: model, entry: entry, onOpened: { opened = $0 }))
        defer { screen.dismount() }
        let failed = await screen.waitUntil { screen.says(KernelViewerCopy.failed) }
        XCTAssertTrue(failed)

        place.distance = 0
        let shown = await screen.waitUntil { opened == bytes }
        XCTAssertTrue(shown)
        XCTAssertFalse(screen.says(KernelViewerCopy.failed))
    }

    /// Un anneau qui avance dit ce qu'il attend, et combien (#26933).
    func test_aPieceThatTakesTime_saysItIsDownloading_andItsSize() async throws {
        let (phone, model, entry, _) = try await photo()
        phone.gateway.during("GET /me/kernel/items/:id/parts/:n") { Thread.sleep(forTimeInterval: 3) }
        let screen = RenderedScreen(Page(place: Place(0), model: model, entry: entry, onOpened: { _ in }))
        defer { screen.dismount() }
        let says = await screen.waitUntil(borne: 2.5) { screen.says(KernelViewerCopy.downloading) }
        XCTAssertTrue(says, "\(screen.labels)")
        XCTAssertTrue(screen.says(MediaFormat.bytes(Int64(entry.manifest.plainSize))), "\(screen.labels)")
    }

    /// Reçu sur total (#26952), sans jamais sortir de ses bornes.
    func test_whatIsReceived_isSaidOverTheTotal() {
        let total = 90_000_000
        let said = { (part: Int64) in MediaFormat.bytes(part) + " / " + MediaFormat.bytes(Int64(total)) }
        XCTAssertEqual(KernelViewerCopy.received(nil, of: total), said(0))
        XCTAssertEqual(KernelViewerCopy.received(0.5, of: total), said(45_000_000))
        XCTAssertEqual(KernelViewerCopy.received(1.2, of: total), said(90_000_000))
    }

    func test_removingThePage_showsTheNext_thenThePrevious_thenNothing() {
        XCTAssertEqual(KernelGalleryRule.page(afterRemoving: "b", from: ["a", "b", "c"]), "c")
        XCTAssertEqual(KernelGalleryRule.page(afterRemoving: "c", from: ["a", "b", "c"]), "b")
        XCTAssertNil(KernelGalleryRule.page(afterRemoving: "a", from: ["a"]))
    }

    // MARK: - L'ouverture

    func test_opening_mixesPhotosAndVideos_startsOnTheTouchedOne_andLeavesDocumentsOut() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        for (name, mime, category) in [("a.jpg", "image/jpeg", KernelCategory.image), ("b.mp4", "video/mp4", .video),
                                       ("c.txt", "text/plain", .document)] {
            _ = await model.add(KernelIncoming(data: Data(name.utf8), name: name, mimeType: mime, category: category, source: nil))
        }
        let photo = try XCTUnwrap(model.entries[.image]?.first)
        let opening = try XCTUnwrap(KernelGalleryOpening(from: photo, in: model))

        XCTAssertEqual(opening.id, photo.id)
        XCTAssertEqual(Set(opening.pages.map(\.manifest.name)), ["a.jpg", "b.mp4"])
        XCTAssertNil(KernelGalleryOpening(from: try XCTUnwrap(model.entries[.document]?.first), in: model), "un document garde sa visionneuse")
    }

    // MARK: - Le lecteur commun

    func test_heldVideo_playsInTheSharedEngine_withoutAttachmentNorExternalPlayback_andIsGivenBack() async throws {
        let engine = SharedAVPlayerManager.shared
        engine.stop()
        let video = KernelHeldVideo(manager: engine)
        let key = KernelHeldVideo.key("plage")
        let movie = try await KernelVideoPosterTests.tinyMovie()

        XCTAssertTrue(video.mount(movie, mimeType: "video/mp4", key: key, plays: false))
        XCTAssertEqual(engine.activeURL, key)
        XCTAssertNil(engine.attachmentId, "rien d'un visionnage du Kernel ne part vers le serveur")
        XCTAssertEqual(engine.player?.allowsExternalPlayback, false)
        let mounted = engine.player
        video.mount(movie, mimeType: "video/mp4", key: key, plays: false)
        XCTAssertTrue(engine.player === mounted, "la même page ne remonte pas sa piste")

        video.unmount(key: key)
        XCTAssertEqual(engine.activeURL, "")
        XCTAssertNil(engine.player)
    }

    /// Quitter une page déjà remplacée ne coupe pas la suivante.
    func test_unmountingAnOldPage_leavesTheNewOnePlaying() async throws {
        let engine = SharedAVPlayerManager.shared
        engine.stop()
        let movie = try await KernelVideoPosterTests.tinyMovie()
        let first = KernelHeldVideo(manager: engine), second = KernelHeldVideo(manager: engine)
        first.mount(movie, mimeType: "video/mp4", key: "kernel-memory://1", plays: false)
        second.mount(movie, mimeType: "video/mp4", key: "kernel-memory://2", plays: false)
        first.unmount(key: "kernel-memory://1")
        XCTAssertEqual(engine.activeURL, "kernel-memory://2")
        second.unmount(key: "kernel-memory://2")
    }

    // MARK: - La durée et la trame

    func test_durationPill_saysNothingOfAnUnknownDuration() {
        XCTAssertNil(MediaDurationPill.label(seconds: nil))
        XCTAssertNil(MediaDurationPill.label(seconds: 0))
        XCTAssertNil(MediaDurationPill.label(seconds: .nan))
        XCTAssertEqual(MediaDurationPill.label(seconds: 65), MediaFormat.duration(65))
    }

    func test_kernelGrid_isTheMediaGridOfConversations() {
        XCTAssertEqual(KernelTileGrid.columns.count, MediaHubGridLayout.columns.count)
        XCTAssertEqual(KernelTileGrid.spacing, MediaHubGridLayout.spacing)
        XCTAssertEqual(KernelTileGrid.margin, MediaHubGridLayout.margin)
    }
}
