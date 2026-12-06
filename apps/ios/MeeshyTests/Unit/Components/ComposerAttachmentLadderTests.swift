import XCTest
import MeeshySDK
@testable import Meeshy

/// Loi du panneau du (+) : QUELLES tuiles, dans QUEL ordre. L'ordre est celui
/// du web (`composer-attachment-panel.tsx`) et de l'Android
/// (`ComposerAttachmentLadder.kt`). Le sondage (#12640) se range entre Contact
/// et Position. Une feature, une porte (#22113) : ni Caméra (l'angle de la
/// plaque), ni Vocal (le micro du champ), ni Sticker, ni Emoji (leurs onglets).
final class ComposerAttachmentLadderTests: XCTestCase {

    private func makeOffer(
        photoLibrary: Bool = true,
        recentMediaStrip: Bool = false,
        file: Bool = true,
        sources: Bool = true,
        contact: Bool = true,
        poll: Bool = true,
        location: Bool = true,
        emoji: Bool = true,
        sticker: Bool = true
    ) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(
            photoLibrary: photoLibrary,
            recentMediaStrip: recentMediaStrip,
            file: file,
            sources: sources,
            contact: contact,
            poll: poll,
            location: location,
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
            [.photo, .file, .sources, .contact, .poll, .location]
        )
    }

    func test_tiles_noDoorOpen_isEmpty() {
        let closed = makeOffer(
            photoLibrary: false, file: false, sources: false, contact: false,
            poll: false, location: false, emoji: false, sticker: false
        )
        XCTAssertEqual(tiles(closed), [])
    }

    /// Un hôte qui ne câble que photo et fichier ne montre aucune tuile morte,
    /// et l'ordre relatif tient.
    func test_tiles_commentHost_listsOnlyWiredDoorsInOrder() {
        let comment = makeOffer(sources: false, contact: false, poll: false, location: false, emoji: false, sticker: false)
        XCTAssertEqual(tiles(comment), [.photo, .file])
    }

    // MARK: - Chaque porte fermée retire SA tuile, et elle seule

    func test_tiles_fileDoorClosed_removesFileOnly() {
        XCTAssertEqual(
            tiles(makeOffer(file: false)),
            [.photo, .sources, .contact, .poll, .location]
        )
    }

    func test_tiles_contactDoorClosed_removesContactOnly() {
        XCTAssertEqual(
            tiles(makeOffer(contact: false)),
            [.photo, .file, .sources, .poll, .location]
        )
    }

    func test_tiles_pollDoorClosed_removesPollOnly() {
        XCTAssertEqual(
            tiles(makeOffer(poll: false)),
            [.photo, .file, .sources, .contact, .location]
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
            [.photo, .file, .sources, .contact, .poll]
        )
    }

    func test_tiles_photoLibraryDoorClosed_removesPhotoOnly() {
        XCTAssertEqual(
            tiles(makeOffer(photoLibrary: false)),
            [.file, .sources, .contact, .poll, .location]
        )
    }

    // MARK: - La bande des récents sert déjà la photothèque

    func test_tiles_recentMediaStripPresent_removesPhotoTile() {
        XCTAssertEqual(
            tiles(makeOffer(recentMediaStrip: true)),
            [.file, .sources, .contact, .poll, .location]
        )
    }

    // MARK: - Fichier et Sources : deux portes, deux tuiles (#22001)

    /// « Fichier » ouvre le sélecteur du système en un geste ; la feuille
    /// Sources (Scènes, Conversations, Kernel) a SA tuile, juste après.
    func test_tiles_sourcesDoorOpen_isDistinctTileRightAfterFile() {
        let all = tiles(makeOffer())
        let file = all.firstIndex(of: .file)
        XCTAssertEqual(file.map { all[$0 + 1] }, .sources)
        XCTAssertNotEqual(ComposerAttachmentTileKind.sources.label, ComposerAttachmentTileKind.file.label)
        XCTAssertNotEqual(ComposerAttachmentTileKind.sources.symbol, ComposerAttachmentTileKind.file.symbol)
    }

    func test_tiles_sourcesDoorClosed_removesSourcesOnly() {
        XCTAssertEqual(
            tiles(makeOffer(sources: false)),
            [.photo, .file, .contact, .poll, .location]
        )
    }

    // MARK: - Où mène la tuile Fichier de la conversation (#22001)

    func test_fileDoor_unrestrictedAccount_opensSystemPicker() {
        XCTAssertEqual(ConversationFileDoor.target(allowance: .unrestricted), .systemPicker)
    }

    func test_fileDoor_restrictedGuest_opensGuestSheet() {
        let worldWide = GuestAttachmentAllowance(kinds: [.audio])
        XCTAssertEqual(ConversationFileDoor.target(allowance: worldWide), .guestSheet)
    }

    func test_sourcesDoor_account_isOffered() {
        XCTAssertTrue(ConversationFileDoor.offersSources(allowance: .unrestricted, isGuest: false))
    }

    func test_sourcesDoor_guest_isNotOffered() {
        XCTAssertFalse(ConversationFileDoor.offersSources(allowance: .unrestricted, isGuest: true))
    }

    /// Une conversation chiffrée scelle les pièces (`sealing`) : la feuille ne s'offre pas non plus.
    func test_sourcesDoor_sealedConversation_isNotOffered() {
        XCTAssertFalse(ConversationFileDoor.offersSources(allowance: .closed, isGuest: false))
    }

    // MARK: - Identité stable des tuiles

    /// #22112 : stickers et emojis se choisissent dans LEUR onglet ; une tuile
    /// de plus serait une seconde porte vers la même feature (loi 1).
    func test_tileKinds_neverCarryStickerOrEmoji_theyLiveInTheirTabs() {
        let kinds = ComposerAttachmentTileKind.allCases.map(\.rawValue)
        XCTAssertFalse(kinds.contains("sticker"))
        XCTAssertFalse(kinds.contains("emoji"))
    }

    func test_tabs_stickerDoorClosed_removesStickersTabOnly() {
        XCTAssertEqual(tabs(makeOffer(recentMediaStrip: true, sticker: false)), [.recents, .emoji, .plus])
    }

    func test_tabs_emojiDoorClosed_removesEmojiTabOnly() {
        XCTAssertEqual(tabs(makeOffer(recentMediaStrip: true, emoji: false)), [.recents, .stickers, .plus])
    }

    func test_tiles_everyDoorOpen_hasNoDuplicate() {
        let all = tiles(makeOffer())
        XCTAssertEqual(Set(all).count, all.count)
    }

    // MARK: - Les onglets du tiroir (#22111, tranche de #21962)

    private func tabs(_ offer: ComposerAttachmentOffer) -> [ComposerDrawerTab] {
        ComposerDrawerTabs.tabs(offer: offer)
    }

    private func plus(_ offer: ComposerAttachmentOffer) -> [ComposerAttachmentTileKind] {
        ComposerDrawerTabs.plusTiles(offer: offer)
    }

    /// Conversation : toutes les portes câblées, la bande des récents comprise.
    private var conversationOffer: ComposerAttachmentOffer { makeOffer(recentMediaStrip: true) }

    /// Fil de commentaires (`FeedCommentsSheet`) : photothèque avec récents,
    /// fichier, position, vocal, la porte Sticker de l'environnement et la
    /// grille d'emojis que la barre porte elle-même (#22112) — ni contact, ni
    /// sondage (relevé en recette le 2026-12-06).
    private var commentsOffer: ComposerAttachmentOffer {
        makeOffer(recentMediaStrip: true, sources: false, contact: false, poll: false)
    }

    /// Story (`StoryViewerView+CanvasComposerBar`) : photothèque sans bande,
    /// fichier, position, emoji.
    private var storyOffer: ComposerAttachmentOffer {
        makeOffer(sources: false, contact: false, poll: false, sticker: false)
    }

    /// Profil (`ProfileQuickComposer`) : photothèque sans bande, fichier et la
    /// grille d'emojis de la barre.
    private var profileOffer: ComposerAttachmentOffer {
        makeOffer(sources: false, contact: false, poll: false,
                  location: false, sticker: false)
    }

    func test_tabs_conversation_servesRecentsStickersEmojiPlus() {
        XCTAssertEqual(tabs(conversationOffer), [.recents, .stickers, .emoji, .plus])
    }

    /// Plus réunit les sélecteurs du système et les feuilles : fichier,
    /// Sources, contact, sondage, position. Ni caméra (elle vit à l'angle de
    /// la plaque, loi 3), ni vocal (le micro du champ, loi 1).
    func test_plusTiles_conversation_areFileSourcesContactPollLocation() {
        XCTAssertEqual(plus(conversationOffer), [.file, .sources, .contact, .poll, .location])
    }

    func test_tabs_comments_servesRecentsStickersEmojiAndPlus() {
        XCTAssertEqual(tabs(commentsOffer), [.recents, .stickers, .emoji, .plus])
        XCTAssertEqual(plus(commentsOffer), [.file, .location])
    }

    /// Sans bande des récents, la photothèque garde son chemin : une tuile de Plus.
    func test_tabs_story_servesEmojiAndPlusWithPhotoTile() {
        XCTAssertEqual(tabs(storyOffer), [.emoji, .plus])
        XCTAssertEqual(plus(storyOffer), [.photo, .file, .location])
    }

    func test_tabs_profile_servesEmojiAndPlus() {
        XCTAssertEqual(tabs(profileOffer), [.emoji, .plus])
        XCTAssertEqual(plus(profileOffer), [.photo, .file])
    }

    func test_tabs_noDoorOpen_isEmpty() {
        let closed = makeOffer(
            photoLibrary: false, file: false, sources: false, contact: false,
            poll: false, location: false, emoji: false, sticker: false
        )
        XCTAssertEqual(tabs(closed), [])
    }

    /// #22113, loi 1 : la caméra a sa porte à l'angle de la plaque (loi 3) et
    /// le vocal le micro du champ ; ni l'un ni l'autre n'a de tuile.
    func test_tileKinds_neverCarryCameraOrVoice_theyHaveTheirOwnDoors() {
        let kinds = ComposerAttachmentTileKind.allCases.map(\.rawValue)
        XCTAssertFalse(kinds.contains("camera"))
        XCTAssertFalse(kinds.contains("voice"))
    }

    /// Plus est la liste entière des tuiles : aucune tuile n'est servie hors
    /// d'un onglet, aucune n'est filtrée en double ailleurs.
    func test_plusTiles_areTheLadderItself() {
        XCTAssertEqual(plus(conversationOffer), tiles(conversationOffer))
        XCTAssertEqual(plus(storyOffer), tiles(storyOffer))
    }

    func test_tabs_haveDistinctNonEmptyLabels() {
        let labels = ComposerDrawerTab.allCases.map(\.label)
        XCTAssertEqual(Set(labels).count, labels.count)
        XCTAssertFalse(labels.contains(where: \.isEmpty))
    }
}
