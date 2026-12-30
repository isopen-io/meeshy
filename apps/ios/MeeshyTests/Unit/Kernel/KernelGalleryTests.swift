import AVFoundation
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
        XCTAssertTrue(KernelGalleryRule.loads(isActive: true, distance: 0, plainSize: heavy))
        XCTAssertFalse(KernelGalleryRule.loads(isActive: false, distance: 1, plainSize: heavy))
        XCTAssertTrue(KernelGalleryRule.loads(isActive: false, distance: -1, plainSize: 1_000))
        XCTAssertFalse(KernelGalleryRule.loads(isActive: false, distance: 2, plainSize: 1_000))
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
