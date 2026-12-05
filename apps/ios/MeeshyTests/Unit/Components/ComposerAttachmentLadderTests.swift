import XCTest
@testable import Meeshy

/// Loi du panneau du (+) : QUELLES tuiles, dans QUEL ordre. L'ordre est celui
/// du web (`composer-attachment-panel.tsx`) et de l'Android
/// (`ComposerAttachmentLadder.kt`) ; Caméra et Sticker y sont revenus (#21998),
/// les portes de la barre du haut restant en place. Le sondage (#12640) se
/// range entre Contact et Position.
final class ComposerAttachmentLadderTests: XCTestCase {

    private func makeOffer(
        photoLibrary: Bool = true,
        recentMediaStrip: Bool = false,
        camera: Bool = true,
        file: Bool = true,
        contact: Bool = true,
        poll: Bool = true,
        location: Bool = true,
        voice: Bool = true,
        emoji: Bool = true,
        sticker: Bool = true
    ) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(
            photoLibrary: photoLibrary,
            recentMediaStrip: recentMediaStrip,
            camera: camera,
            file: file,
            contact: contact,
            poll: poll,
            location: location,
            voice: voice,
            emoji: emoji,
            sticker: sticker
        )
    }

    private func tiles(_ offer: ComposerAttachmentOffer) -> [ComposerAttachmentTileKind] {
        ComposerAttachmentLadder.tiles(offer)
    }

    // MARK: - Liste et ordre

    func test_tiles_everyDoorOpen_listsAllTilesInWebOrder() {
        XCTAssertEqual(
            tiles(makeOffer()),
            [.photo, .camera, .file, .contact, .poll, .location, .voice, .emoji, .sticker]
        )
    }

    func test_tiles_noDoorOpen_isEmpty() {
        let closed = makeOffer(
            photoLibrary: false, camera: false, file: false, contact: false,
            poll: false, location: false, voice: false, emoji: false, sticker: false
        )
        XCTAssertEqual(tiles(closed), [])
    }

    /// Un hôte qui ne câble que photo, fichier et vocal (les commentaires) ne
    /// montre aucune tuile morte, et l'ordre relatif tient.
    func test_tiles_commentHost_listsOnlyWiredDoorsInOrder() {
        let comment = makeOffer(camera: false, contact: false, poll: false, location: false, emoji: false, sticker: false)
        XCTAssertEqual(tiles(comment), [.photo, .file, .voice])
    }

    // MARK: - Chaque porte fermée retire SA tuile, et elle seule

    func test_tiles_cameraDoorClosed_removesCameraOnly() {
        XCTAssertEqual(
            tiles(makeOffer(camera: false)),
            [.photo, .file, .contact, .poll, .location, .voice, .emoji, .sticker]
        )
    }

    func test_tiles_stickerDoorClosed_removesStickerOnly() {
        XCTAssertEqual(
            tiles(makeOffer(sticker: false)),
            [.photo, .camera, .file, .contact, .poll, .location, .voice, .emoji]
        )
    }

    func test_tiles_fileDoorClosed_removesFileOnly() {
        XCTAssertEqual(
            tiles(makeOffer(file: false)),
            [.photo, .camera, .contact, .poll, .location, .voice, .emoji, .sticker]
        )
    }

    func test_tiles_contactDoorClosed_removesContactOnly() {
        XCTAssertEqual(
            tiles(makeOffer(contact: false)),
            [.photo, .camera, .file, .poll, .location, .voice, .emoji, .sticker]
        )
    }

    func test_tiles_pollDoorClosed_removesPollOnly() {
        XCTAssertEqual(
            tiles(makeOffer(poll: false)),
            [.photo, .camera, .file, .contact, .location, .voice, .emoji, .sticker]
        )
    }

    /// Le sondage se range entre Contact et Position, comme sur le web.
    func test_tiles_pollDoorOpen_sitsBetweenContactAndLocation() {
        let all = tiles(makeOffer())
        let poll = all.firstIndex(of: .poll)
        XCTAssertEqual(poll.map { all[$0 - 1] }, .contact)
        XCTAssertEqual(poll.map { all[$0 + 1] }, .location)
    }

    func test_tiles_locationDoorClosed_removesLocationOnly() {
        XCTAssertEqual(
            tiles(makeOffer(location: false)),
            [.photo, .camera, .file, .contact, .poll, .voice, .emoji, .sticker]
        )
    }

    func test_tiles_voiceDoorClosed_removesVoiceOnly() {
        XCTAssertEqual(
            tiles(makeOffer(voice: false)),
            [.photo, .camera, .file, .contact, .poll, .location, .emoji, .sticker]
        )
    }

    func test_tiles_emojiDoorClosed_removesEmojiOnly() {
        XCTAssertEqual(
            tiles(makeOffer(emoji: false)),
            [.photo, .camera, .file, .contact, .poll, .location, .voice, .sticker]
        )
    }

    func test_tiles_photoLibraryDoorClosed_removesPhotoOnly() {
        XCTAssertEqual(
            tiles(makeOffer(photoLibrary: false)),
            [.camera, .file, .contact, .poll, .location, .voice, .emoji, .sticker]
        )
    }

    // MARK: - La bande des récents sert déjà la photothèque

    func test_tiles_recentMediaStripPresent_removesPhotoTile() {
        XCTAssertEqual(
            tiles(makeOffer(recentMediaStrip: true)),
            [.camera, .file, .contact, .poll, .location, .voice, .emoji, .sticker]
        )
    }

    /// La bande ne remplace que la tuile Photos : la caméra reste offerte.
    func test_tiles_recentMediaStripPresent_keepsCameraTile() {
        XCTAssertTrue(tiles(makeOffer(recentMediaStrip: true)).contains(.camera))
    }

    // MARK: - Identité stable des tuiles

    func test_tiles_everyDoorOpen_hasNoDuplicate() {
        let all = tiles(makeOffer())
        XCTAssertEqual(Set(all).count, all.count)
    }
}
