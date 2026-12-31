import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Une graine par hôte** (#22700, planche `panneau-d-ajout-vue-finale`,
/// décision 6) : le panneau d'ajout est UN composant, monté sous la barre ou
/// en feuille, et chaque hôte le configure par une graine — onglet initial,
/// onglets offerts, filtres, sélection, destination, invité, E2EE, genres.
final class ComposerAddPanelSeedTests: XCTestCase {

    private func conversation(allowance: GuestAttachmentAllowance = .unrestricted,
                              refusal: EndToEndSendRefusal? = nil,
                              isGuest: Bool = false) -> ComposerAddPanelSeed {
        ComposerAddPanelSeed.conversation(allowance: allowance.sealing(refusal), endToEndRefusal: refusal, isGuest: isGuest)
    }

    // MARK: - Conversation

    /// #23181 : ni Récents ni Emoji ; le panneau s'ouvre sur la Galerie, Meeshy en second.
    func test_seed_conversation_account_offersSevenTabsOpeningOnGallery() {
        let seed = conversation()
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .stickers, .poll, .location, .contact, .kernel])
        XCTAssertEqual(seed.openingTab(among: seed.offeredTabs), .gallery)
        XCTAssertEqual(seed.destination, .conversation)
        XCTAssertEqual(seed.selection, .multiple(limit: MAX_POST_MEDIA), "loi 4 : la borne d'un envoi (#26893)")
        XCTAssertTrue(seed.accepts.isSuperset(of: [.publication, .photo, .video, .audio, .document, .poll, .contact, .meeshy, .kernel]))
    }

    func test_seed_conversationEndToEnd_offersOnlyWhatTheDeviceSeals() {
        let seed = conversation(refusal: .contentUnsealable)
        XCTAssertTrue(seed.isEndToEnd)
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .location], "pièces chiffrées (#10789), lieu scellé (#12526)")
        XCTAssertFalse(seed.offer.sources, "l'espace Meeshy partirait en clair")
        XCTAssertEqual(seed.openingTab(among: seed.offeredTabs), .gallery)
    }

    func test_seed_guest_unrestricted_offersNeitherPollNorSpaceNorKernel() {
        let seed = conversation(isGuest: true)
        XCTAssertTrue(seed.isGuest)
        XCTAssertFalse(seed.offeredTabs.contains(.poll), "loi 3 : pas de Sondage pour un invité")
        XCTAssertFalse(seed.offer.sources, "l'espace Meeshy est celui d'un compte")
        XCTAssertFalse(seed.offeredTabs.contains(.kernel), "le Kernel est celui d'un compte")
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .stickers, .location, .contact])
    }

    /// Même déclarés acceptés, un invité ne reçoit ni sondage ni Meeshy : la loi
    /// est dans la graine, pas seulement dans les portes de la conversation.
    func test_seed_guest_declaringPoll_stillOffersNoPoll() {
        let seed = ComposerAddPanelSeed(destination: .conversation, accepts: [.poll, .meeshy, .emoji], initialTab: .poll,
                                        selection: .single, isGuest: true)
        XCTAssertEqual(seed.offeredTabs, [])
    }

    func test_seed_conversationEndToEnd_declaringEverything_stillOffersOnlyWhatTheDeviceSeals() {
        let seed = ComposerAddPanelSeed(destination: .conversation, accepts: Set(ComposerAddPanelSeed.Kind.allCases),
                                        initialTab: .gallery, selection: .multiple(limit: MAX_POST_MEDIA), isEndToEnd: true)
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .location])
    }

    /// L'offre de la barre EST la projection de la graine (une source de vérité).
    func test_seed_conversation_offer_isTheBarOffer() {
        let restricted = GuestAttachmentAllowance(kinds: [.text, .audio])
        XCTAssertEqual(ComposerAttachmentOffer.conversation(allowance: restricted, endToEndRefusal: nil, isGuest: true),
                       conversation(allowance: restricted, isGuest: true).offer)
    }

    // MARK: - Commentaire, réponse à un média, réponse à une story

    func test_seed_comment_account_offersMediaFilesStickersLocationEmoji() {
        let seed = ComposerAddPanelSeed.comment
        XCTAssertEqual(seed.destination, .comment)
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .stickers, .location])
        XCTAssertEqual(seed.selection.limit, MAX_POST_MEDIA, "le plafond du choix est celui de l'envoi (#6578)")
        XCTAssertFalse(seed.offeredTabs.contains(.poll))
    }

    func test_seed_mediaReply_textOnly_offersNoTab() {
        XCTAssertEqual(ComposerAddPanelSeed.mediaReply.offeredTabs, [])
        XCTAssertNil(ComposerAddPanelSeed.mediaReply.openingTab(among: []))
    }

    /// #23053 : la réponse à une story a l'onglet Stickers, comme un commentaire.
    func test_seed_storyReply_account_offersMediaFilesStickersLocationEmojiOpeningOnGallery() {
        let seed = ComposerAddPanelSeed.storyReply
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .stickers, .location])
        XCTAssertEqual(seed.openingTab(among: seed.offeredTabs), .gallery)
    }

    /// #23053 : le tiroir de stickers que la story confie à sa barre est servi par l'onglet.
    func test_seed_storyReply_wiredStickerDrawer_servesTheStickersTab() {
        let wired = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: false, file: true, sources: false,
                                            contact: false, poll: false, location: true, emoji: true, sticker: true,
                                            kernel: false)
        XCTAssertTrue(ComposerAddPanelSeed.storyReply.offer.served(by: wired).sticker)
    }

    /// #23056 : la réponse à une story n'envoie qu'un média, sa Galerie n'en choisit qu'un.
    func test_seed_storyReply_choosesOneMedia_likeItsSend() {
        XCTAssertEqual(ComposerAddPanelSeed.storyReply.selection, .single)
    }

    // MARK: - Chaque hôte montre ses onglets sur place (#23056)

    /// Un commentaire et une réponse à une story servent la Position sur place, et elle seule.
    @MainActor
    func test_placePages_serveThePositionTabInline_only() {
        let pages = ComposerDrawerInlinePages.place(accentColor: MeeshyColors.brandPrimaryHex) { _ in }
        XCTAssertTrue(pages.serves(.location))
        XCTAssertEqual(ComposerDrawerPageRoute.route(.location, servedInline: pages.page(.location) != nil), .inline)
        for tab in ComposerDrawerTab.allCases where tab != .location {
            XCTAssertFalse(pages.serves(tab), "\(tab)")
            XCTAssertNil(pages.page(tab), "\(tab)")
        }
    }

    /// Chaque hôte qui offre la Position la sert sur place, sans feuille de lieu à côté : il n'en reste qu'une.
    func test_hostsOfferingPosition_serveItInPlace_withoutALocationSheet() throws {
        let hosts = [
            "Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift": "commentPendingPlace = $0",
            "Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift": "pendingPlace = $0",
            "Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift": "pendingPlace = $0",
        ]
        for (path, landing) in hosts {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertTrue(source.contains(".environment(\\.composerDrawerPages, .place(accentColor: accentColor) { \(landing) })"),
                          "\(path) ne sert pas la Position sur place.")
            XCTAssertFalse(source.contains("LocationPickerView("), "\(path) garde une feuille de lieu à côté de l'onglet.")
            XCTAssertFalse(source.contains("onLocationRequest:"), "\(path) garde une porte vers une feuille de lieu.")
        }
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift"))
        XCTAssertTrue(bar.contains("location: showLocation && (onLocationRequest != nil || drawerPages?.serves(.location) == true)"),
                      "Une Position servie sur place doit ouvrir l'onglet sans porte vers une feuille.")
    }

    /// La Galerie montre ses médias sur place chez chaque hôte de la barre qui en accepte, plus seulement une porte.
    func test_barHostsAcceptingMedia_showTheGalleryGridInPlace() throws {
        for path in ["Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift",
                     "Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift",
                     "Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift",
                     "Meeshy/Features/Contacts/QuickComposerBar.swift"] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertTrue(source.contains("onRecentMediaSelected:"), "\(path) : la Galerie n'est qu'une porte vers la photothèque.")
        }
    }

    // MARK: - Publication, réel, scène (écran C1)

    func test_seed_publication_account_joinsThePostWithoutPollContactOrPlace() {
        let seed = ComposerAddPanelSeed.publication
        XCTAssertEqual(seed.destination, .publication)
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .stickers, .kernel])
        XCTAssertEqual(seed.selection.limit, MAX_POST_MEDIA)
    }

    func test_seed_reel_account_opensTheGalleryOnItsVideos() {
        let seed = ComposerAddPanelSeed.reel
        XCTAssertEqual(seed.destination, .scene)
        XCTAssertEqual(seed.openingTab(among: seed.offeredTabs), .gallery)
        XCTAssertEqual(seed.mediaFilter(chosen: nil), .videos, "la grille du réel s'ouvre sur ses vidéos")
    }

    /// Le filtre touché l'emporte sur celui de la graine ; sans graine, la grille entière.
    func test_mediaFilter_chosenWinsOverTheSeed() {
        XCTAssertEqual(ComposerAddPanelSeed.reel.mediaFilter(chosen: .favorites), .favorites)
        XCTAssertEqual(ComposerAddPanelSeed.comment.mediaFilter(chosen: nil), .all)
    }

    /// La feuille d'une scène suit le format qui la gouverne, l'onglet restant celui de la porte.
    func test_seed_sceneGovernedByFormat_postJoinsThePublication_reelOpensVideos() {
        let post = ComposerAddPanelSeed.scene(governedBy: .post, opening: .stickers)
        XCTAssertEqual(post.destination, .publication)
        XCTAssertEqual(post.selection.limit, MAX_POST_MEDIA)
        XCTAssertEqual(post.initialTab, .stickers)
        let reel = ComposerAddPanelSeed.scene(governedBy: .reel, opening: .stickers)
        XCTAssertEqual(reel.initialTab, .stickers)
        XCTAssertEqual(reel.mediaFilter(chosen: nil), .videos)
        XCTAssertEqual(ComposerAddPanelSeed.scene(governedBy: .story, opening: .gallery), .scene(opening: .gallery))
    }

    /// #23088 — une scène se compose à la couleur que sa publication portera dans le fil.
    func test_accentColor_isTheColourThePublicationWillCarry() {
        for (format, type) in [(ComposerFormat.post, "POST"), (.reel, "REEL"), (.story, "STORY"), (.status, "STATUS")] {
            let published = FeedPost(author: "Awa", authorId: "u1", type: type, content: "", originalLanguage: "fr")
            XCTAssertEqual(ComposerAddPanelSeed.accentColor(of: format, authorId: "u1", language: "fr"), published.authorColor, type)
        }
        XCTAssertEqual(ComposerAddPanelSeed.accentColor(of: .story, authorId: nil, language: "fr"), MeeshyColors.brandPrimaryHex)
    }

    func test_seed_profileQuick_offersMediaFilesEmojiOnly() {
        XCTAssertEqual(ComposerAddPanelSeed.profileQuick.offeredTabs, [.gallery, .meeshy])
    }

    // MARK: - La photothèque montre ce que la graine accepte (#23054)

    func test_libraryKinds_areTheVisualKindsTheSeedServes() {
        XCTAssertEqual(ComposerAddPanelSeed.profileQuick.libraryKinds, [.photo, .video])
        XCTAssertEqual(ComposerAddPanelSeed.mediaReply.libraryKinds, [])
        let photosOnly = ComposerAddPanelSeed(destination: .conversation, accepts: [.photo, .emoji], initialTab: nil,
                                              selection: .single)
        XCTAssertEqual(photosOnly.libraryKinds, [.photo])
        var sealed = ComposerAddPanelSeed.profileQuick
        sealed.isEndToEnd = true
        XCTAssertEqual(sealed.libraryKinds, [.photo, .video], "chiffrée de bout en bout, l'appareil chiffre les pièces (#10789)")
    }

    /// Le message rapide d'un profil acceptait la vidéo et n'en montrait aucune (`matching: .images`).
    func test_profileQuick_pickerShowsWhatItsSeedAccepts_andImportsVideosByFile() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/QuickComposerBar.swift"))
        XCTAssertTrue(source.contains("matching: .accepting(seed.libraryKinds)"),
                      "Le sélecteur ne lit pas la graine.")
        XCTAssertFalse(source.contains("matching: .images"), "Le sélecteur cache les vidéos que la graine accepte.")
        XCTAssertTrue(source.contains("PickedMedia.loadVideoFile("), "Une vidéo choisie doit entrer par son fichier.")
        XCTAssertTrue(source.contains("ProfileQuickPieceImport.piece(staged:"), "La vidéo posée doit devenir une pièce.")
    }

    /// Écran C1 : Récents · Galerie · Meeshy · Stickers · Emoji · My Kernel — pas
    /// de Sondage tant que la scène ne sait pas le poser (loi 3).
    func test_seed_scene_stickerDoor_opensOnStickersWithoutPoll() {
        let seed = ComposerAddPanelSeed.scene(opening: .stickers)
        XCTAssertEqual(seed.destination, .scene)
        XCTAssertEqual(seed.offeredTabs, [.gallery, .meeshy, .stickers, .kernel])
        XCTAssertEqual(seed.openingTab(among: seed.offeredTabs), .stickers)
        XCTAssertFalse(seed.offeredTabs.contains(.poll))
    }

    // MARK: - Une graine par hôte, lue par l'hôte

    /// Le compilateur exige une graine de chaque hôte (`addPanelSeed` n'a pas
    /// de défaut) ; ce témoin dit LAQUELLE, pour qu'un hôte qui retombe sur
    /// une graine ouverte à tout rougisse.
    func test_hosts_eachPassesItsOwnSeed() throws {
        let expected = [
            "Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift": "addPanelSeed: .comment",
            "Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift": "addPanelSeed: .comment",
            "Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift": "addPanelSeed: .storyReply",
            "Meeshy/Features/Main/Views/MediaReplyComposerBar.swift": "addPanelSeed: .mediaReply",
            "Meeshy/Features/Contacts/ProfileQuickComposer.swift": "seed: .profileQuick",
            "Meeshy/Features/Contacts/QuickComposerBar.swift": "addPanelSeed: seed",
            "Meeshy/Features/Bring/BringReplyComposer.swift": "seed: .bringReply",
            "Meeshy/Features/Main/Views/ConversationView+Composer.swift": "ComposerAddPanelSeed.conversation(",
            "Meeshy/Features/Composer/MeeshyComposerHost+Pickers.swift": ".scene(governedBy: selectedFormat",
        ]
        for (path, seed) in expected {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertTrue(source.contains(seed), "\(path) doit passer \(seed)")
        }
    }

    // MARK: - Croiser la graine et les portes

    /// Un onglet n'existe que si la graine l'offre ET que l'hôte en a câblé la
    /// porte : la scène sans bande des récents ni coffre n'en montre rien.
    func test_seed_scene_wiredDoorsOnly_servesTheIntersection() {
        let wired = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: false, file: true, sources: false,
                                            contact: true, poll: true, location: true, emoji: true, sticker: true)
        let served = ComposerAddPanelSeed.scene(opening: .stickers).offer.served(by: wired)
        XCTAssertEqual(ComposerDrawerTabs.tabs(offer: served), [.gallery, .meeshy, .stickers])
    }

    /// Le Kernel offert par la graine d'un compte n'a d'onglet que si l'hôte le câble — servi en ligne ET
    /// disponible (`KernelEntryAvailability`) : sinon, pas d'onglet My Kernel (loi 3, #23087).
    func test_seed_conversation_kernelNotWired_servesNoKernelTab() {
        var wired = conversation().offer
        XCTAssertTrue(ComposerDrawerTabs.tabs(offer: conversation().offer.served(by: wired)).contains(.kernel))
        wired.kernel = false
        let tabs = ComposerDrawerTabs.tabs(offer: conversation().offer.served(by: wired))
        XCTAssertFalse(tabs.contains(.kernel))
        XCTAssertTrue(tabs.contains(.meeshy), "l'espace Meeshy reste")
    }

    func test_seed_open_noDeclaration_letsTheDoorsDecide() {
        let wired = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: false, sources: false,
                                            contact: false, poll: false, location: true, emoji: true, sticker: false)
        XCTAssertEqual(ComposerAddPanelSeed.open.offer.served(by: wired), wired)
    }

    // MARK: - Le montage en feuille sur une scène (écran C1)

    @MainActor
    func test_seed_scene_sheetWiring_servesGalleryFilesStickersEmoji() {
        let wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in })
        XCTAssertEqual(ComposerAddPanelView<EmptyView, EmptyView>.tabs(seed: .scene(opening: .stickers), wired: wiring.wired),
                       [.gallery, .meeshy, .stickers])
    }

    /// Écran C1 : avec la grille des récents, la Galerie la porte (#23181 : plus d'onglet Récents).
    @MainActor
    func test_seed_scene_sheetWiringWithRecents_galleryCarriesTheGrid() {
        let wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        XCTAssertEqual(ComposerAddPanelView<EmptyView, EmptyView>.tabs(seed: .scene(opening: .stickers), wired: wiring.wired),
                       [.gallery, .meeshy, .stickers])
        XCTAssertTrue(wiring.galleryIsGrid)
    }

    /// La rangée de filtres de la grille n'existe que si l'hôte en tient le filtre.
    @MainActor
    func test_filters_recentsWithFilterRelay_offersTheFourMediaFilters() {
        var wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        XCTAssertNil(ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.gallery], wiring: wiring, stickers: nil)[.gallery])
        var chosen: RecentMediaFilter?
        wiring.mediaFilter = .videos
        wiring.onMediaFilter = { chosen = $0 }
        let row = ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.gallery], wiring: wiring, stickers: nil)[.gallery]
        XCTAssertEqual(row?.chips.map(\.id), ["all", "favorites", "videos", "images"])
        XCTAssertEqual(row?.selection, ["videos"])
        row?.onChange(["favorites"], "favorites")
        XCTAssertEqual(chosen, .favorites)
    }

    /// **Écran C1 : la Galerie de la feuille MONTRE sa grille** (#22454) — la
    /// demande porteur 4/7 vaut pour les deux montages : l'onglet ne referme
    /// plus la feuille sur le sélecteur du système. Récents passe en sections,
    /// la Galerie porte la grille, ses puces et ses albums.
    @MainActor
    func test_servingSceneGrid_withRecents_galleryShowsItsGridInline() {
        let wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        var served = wiring.servingSceneGrid(head: RecentMediaStripModel(authorizationStatus: { .denied }),
                                             gallery: ComposerGalleryIndex(observesLibrary: false),
                                             selection: .constant(ComposerDrawerSelection()))
        XCTAssertTrue(served.galleryIsGrid)
        XCTAssertEqual(Set(served.recents?.sectors ?? []), [.images, .stickers], "la scène ne pose pas de contact")
        XCTAssertEqual(ComposerDrawerPageRoute.route(.gallery, servedInline: false, galleryIsGrid: served.galleryIsGrid),
                       .content)
        served.onMediaFilter = { _ in }
        let row = ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.recents, .gallery], wiring: served, stickers: nil)
        XCTAssertEqual(row[.gallery]?.chips.prefix(4).map(\.id), ["all", "favorites", "videos", "images"],
                       "les puces de la grille passent sur la Galerie")
    }

    /// Sans relais des récents, la feuille ne change pas : la Galerie reste une porte.
    @MainActor
    func test_servingSceneGrid_withoutRecents_keepsTheDoors() {
        let wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in })
        let served = wiring.servingSceneGrid(head: RecentMediaStripModel(authorizationStatus: { .denied }),
                                             gallery: ComposerGalleryIndex(observesLibrary: false),
                                             selection: .constant(ComposerDrawerSelection()))
        XCTAssertFalse(served.galleryIsGrid)
    }

    @MainActor
    func test_seed_scene_doors_openThePhotoLibraryAndTheFiles() {
        var opened: [ComposerMediaIntake] = []
        let wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { opened.append($0) })
        wiring.door(.gallery)
        wiring.door(.meeshy)
        wiring.door(.kernel)
        XCTAssertEqual(opened, [.photoLibrary, .files])
    }

    @MainActor
    func test_seed_scene_emoji_isPosedLikeASticker() {
        var posed: [String] = []
        let wiring = ComposerAddPanelWiring.scene(pose: { choice in
            if case .emoji(let emoji) = choice { posed.append(emoji) }
        }, open: { _ in })
        wiring.emoji?("🎉")
        XCTAssertEqual(posed, ["🎉"], "sur une scène, l'emoji se POSE comme un objet")
    }
}
