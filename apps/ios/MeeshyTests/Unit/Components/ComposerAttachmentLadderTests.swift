import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Les neuf onglets du panneau d'ajout du (+)** (#22444, #23087, planche
/// `panneau-d-ajout-vue-finale`, lois 2 et 3) : Récents · Galerie · Meeshy ·
/// Stickers · Sondage · Position · Contact · Emoji · My Kernel, chacun servi
/// seulement si l'hôte a câblé sa porte. L'ancien onglet « Plus » et ses tuiles
/// ont disparu : chaque tuile est devenue un onglet (loi 2). Ni caméra (l'angle
/// de la plaque), ni vocal (le micro du champ).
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
        sticker: Bool = true,
        kernel: Bool = true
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
            sticker: sticker,
            kernel: kernel
        )
    }

    private func tabs(_ offer: ComposerAttachmentOffer) -> [ComposerDrawerTab] {
        ComposerDrawerTabs.tabs(offer: offer)
    }

    // MARK: - L'ordre de la planche

    /// L'ordre est celui de la planche, et celui des vecteurs de K56 que
    /// liront Android et le web.
    func test_allTabs_followThePlancheOrder() {
        XCTAssertEqual(ComposerDrawerTab.allCases,
                       [.recents, .gallery, .meeshy, .stickers, .poll, .location, .contact, .emoji, .kernel])
    }

    /// Loi 2 : une feature, un chemin. Plus d'onglet « Plus » ; la caméra et
    /// le micro gardent leur porte.
    func test_allTabs_carryNeitherPlusNorCameraNorVoice() {
        let ids = ComposerDrawerTab.allCases.map(\.rawValue)
        XCTAssertFalse(ids.contains("plus"))
        XCTAssertFalse(ids.contains("camera"))
        XCTAssertFalse(ids.contains("voice"))
    }

    // MARK: - L'offre de chaque hôte (loi 3 : ce qui ne peut pas agir n'apparaît pas)

    private func conversation(allowance: GuestAttachmentAllowance = .unrestricted,
                              refusal: EndToEndSendRefusal? = nil,
                              isGuest: Bool = false) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer.conversation(allowance: allowance.sealing(refusal), endToEndRefusal: refusal,
                                             isGuest: isGuest)
    }

    /// #23181 : Récents (premier) et Emoji (dernier) ne sont plus servis — leur suivi continue
    /// (`RecentEmojiStore`, `StickerUsageStore`…) ; Meeshy vient juste après la Galerie.
    func test_tabs_conversation_servesSevenTabs_galleryThenMeeshy_neitherRecentsNorEmoji() {
        XCTAssertEqual(tabs(conversation()), [.gallery, .meeshy, .stickers, .poll, .location, .contact, .kernel])
    }

    func test_tabs_neverServeRecentsNorEmoji_whateverTheOffer() {
        let everything = makeOffer(recentMediaStrip: true)
        XCTAssertFalse(tabs(everything).contains(.recents))
        XCTAssertFalse(tabs(everything).contains(.emoji))
    }

    /// Conversation chiffrée de bout en bout : les pièces se chiffrent sur
    /// l'appareil (#10789) et un lieu fixe voyage scellé (#12526) ; ni sticker,
    /// ni fiche, ni sondage, ni espace Meeshy.
    func test_tabs_endToEndConversation_servesWhatTheDeviceSeals() {
        XCTAssertEqual(tabs(conversation(refusal: .contentUnsealable)), [.gallery, .meeshy, .location])
    }

    /// Invité d'un lien qui ne laisse passer que du texte et du son : le
    /// sélecteur de fichiers et l'emoji, rien d'autre.
    func test_tabs_restrictedGuest_servesFilesAndEmoji() {
        let worldWide = GuestAttachmentAllowance(kinds: [.text, .audio])
        XCTAssertEqual(tabs(conversation(allowance: worldWide, isGuest: true)), [.meeshy])
    }

    /// Invité d'un lien sans restriction : tout sauf le Kernel, qui est celui
    /// d'un compte, et le Sondage (planche, loi 3 : « pour un invité, pas de
    /// Sondage »). L'onglet Meeshy lui sert ses fichiers, sans l'espace.
    func test_tabs_unrestrictedGuest_servesAllButPollAndKernel() {
        XCTAssertEqual(tabs(conversation(isGuest: true)),
                       [.gallery, .meeshy, .stickers, .location, .contact])
    }

    /// Fil de commentaires (`FeedCommentsSheet`) : la bande des récents, la
    /// photothèque, le fichier, la position, la porte Sticker et l'emoji — ni
    /// contact, ni sondage, ni espace Meeshy.
    func test_tabs_comments_servesRecentsGalleryFilesStickersLocationEmoji() {
        let comments = makeOffer(recentMediaStrip: true, sources: false, contact: false, poll: false, kernel: false)
        XCTAssertEqual(tabs(comments), [.gallery, .meeshy, .stickers, .location])
    }

    /// Story : la photothèque sans bande, le fichier, la position, l'emoji.
    func test_tabs_story_servesGalleryFilesLocationEmoji() {
        let story = makeOffer(sources: false, contact: false, poll: false, sticker: false, kernel: false)
        XCTAssertEqual(tabs(story), [.gallery, .meeshy, .location])
    }

    /// Profil : la photothèque sans bande, le fichier, l'emoji.
    func test_tabs_profile_servesGalleryFilesEmoji() {
        let profile = makeOffer(sources: false, contact: false, poll: false, location: false, sticker: false, kernel: false)
        XCTAssertEqual(tabs(profile), [.gallery, .meeshy])
    }

    func test_tabs_noDoorOpen_isEmpty() {
        let closed = makeOffer(photoLibrary: false, file: false, sources: false, contact: false,
                               poll: false, location: false, emoji: false, sticker: false, kernel: false)
        XCTAssertEqual(tabs(closed), [])
    }

    // MARK: - Aucun onglet mort : chaque porte fermée retire SON onglet, et lui seul

    func test_tabs_eachClosedDoor_removesItsTabOnly() {
        let open = makeOffer(recentMediaStrip: true)
        let cases: [(ComposerAttachmentOffer, ComposerDrawerTab)] = [
            (makeOffer(recentMediaStrip: true, file: false, sources: false), .meeshy),
            (makeOffer(recentMediaStrip: true, sticker: false), .stickers),
            (makeOffer(recentMediaStrip: true, poll: false), .poll),
            (makeOffer(recentMediaStrip: true, location: false), .location),
            (makeOffer(recentMediaStrip: true, contact: false), .contact),
            (makeOffer(recentMediaStrip: true, kernel: false), .kernel)
        ]
        for (offer, removed) in cases {
            XCTAssertEqual(tabs(offer), tabs(open).filter { $0 != removed }, "porte de \(removed) fermée")
        }
    }

    /// La Galerie s'ouvre par la photothèque OU par la bande des récents :
    /// elle ne disparaît qu'avec les deux.
    func test_tabs_gallery_needsThePhotoLibraryOrTheRecentStrip() {
        XCTAssertTrue(tabs(makeOffer(photoLibrary: true, recentMediaStrip: false)).contains(.gallery))
        XCTAssertTrue(tabs(makeOffer(photoLibrary: false, recentMediaStrip: true)).contains(.gallery))
        XCTAssertFalse(tabs(makeOffer(photoLibrary: false, recentMediaStrip: false)).contains(.gallery))
    }

    /// Un onglet sans contenu propre est une PORTE : il porte le verbe qui
    /// l'ouvre. Ceux qui ont leur contenu (la bande, la feuille des stickers,
    /// la grille d'emojis) n'en ont pas besoin.
    func test_doorTabs_carryTheirVerb_contentTabsDoNot() {
        for tab in [ComposerDrawerTab.gallery, .meeshy, .poll, .location, .contact] {
            XCTAssertFalse((tab.doorAction ?? "").isEmpty, "\(tab) n'a pas de verbe")
        }
        for tab in [ComposerDrawerTab.recents, .stickers, .emoji] {
            XCTAssertNil(tab.doorAction, "\(tab) a son contenu")
        }
    }

    /// Le Kernel n'existe qu'EN LIGNE dans le panneau (#22456) : il n'a pas de
    /// porte vers une modale. L'onglet Meeshy garde « Parcourir les fichiers ».
    func test_doorAction_kernel_isNil_meeshyKeepsBrowseFiles() {
        XCTAssertNil(ComposerDrawerTab.kernel.doorAction)
        XCTAssertEqual(ComposerDrawerTab.meeshy.doorAction,
                       String(localized: "sources.browseFiles", defaultValue: "Parcourir les fichiers", bundle: .main))
    }

    /// L'espace Meeshy et le Kernel n'existent que si l'hôte les SERT en ligne :
    /// plus de porte qui les câble à une feuille (#22456).
    @MainActor
    func test_inlinePages_serves_onlyTheTabsTheHostDeclares() {
        let none = ComposerDrawerInlinePages(page: { _ in nil })
        let conversation = ComposerDrawerInlinePages(page: { _ in nil }, served: ComposerDrawerInlinePages.conversationTabs)

        XCTAssertFalse(none.serves(.meeshy))
        XCTAssertFalse(none.serves(.kernel))
        XCTAssertTrue(conversation.serves(.meeshy))
        XCTAssertTrue(conversation.serves(.kernel))
        XCTAssertFalse(conversation.serves(.gallery))
    }

    // MARK: - « Fichiers » devient Meeshy, « My Kernel » ferme la rangée (#23087)

    /// L'onglet Meeshy réunit les fichiers passés par Meeshy et l'espace : l'un
    /// OU l'autre suffit à le servir, et il n'a disparu qu'avec les deux.
    func test_tabs_meeshy_isServedByFilesOrBySpace() {
        XCTAssertTrue(tabs(makeOffer(file: true, sources: false)).contains(.meeshy))
        XCTAssertTrue(tabs(makeOffer(file: false, sources: true)).contains(.meeshy))
        XCTAssertFalse(tabs(makeOffer(file: false, sources: false)).contains(.meeshy))
    }

    /// Le Kernel est le DERNIER onglet, et il n'existe que si l'hôte le sert
    /// (loi 3) : l'espace Meeshy ne le fait pas apparaître.
    func test_tabs_kernel_lastWhenServed_absentOtherwise() {
        XCTAssertEqual(tabs(makeOffer()).last, .kernel)
        XCTAssertFalse(tabs(makeOffer(sources: true, kernel: false)).contains(.kernel))
    }

    /// #23181 — l'onglet My Kernel est servi dès que le serveur SERT le Kernel et que le build embarque
    /// le client, configuré ou non : non configuré, sa page ouvre le parcours de création existant.
    func test_kernelTab_isServed_onlyByAServingServerAndAnEmbeddedClient() {
        XCTAssertTrue(ComposerKernelTab.isServed(servedInline: true, hasClient: true, verdict: .served))
        XCTAssertFalse(ComposerKernelTab.isServed(servedInline: true, hasClient: true, verdict: .unknown))
        XCTAssertFalse(ComposerKernelTab.isServed(servedInline: true, hasClient: true, verdict: .absent))
        XCTAssertFalse(ComposerKernelTab.isServed(servedInline: true, hasClient: false, verdict: .served))
        XCTAssertFalse(ComposerKernelTab.isServed(servedInline: false, hasClient: true, verdict: .served))
    }

    /// #23181 — un verdict INCONNU ne cache plus l'onglet pour toujours : l'ouverture du panneau lit le
    /// statut, une fois, et seulement là où l'onglet pourrait exister (ni invité, ni chiffré, ni sans client).
    func test_kernelTab_readsTheStatusOnOpen_onlyWhenTheVerdictIsUnknownAndTheTabCouldExist() {
        XCTAssertTrue(ComposerKernelTab.readsStatusOnOpen(seedOffers: true, servedInline: true, hasClient: true, verdict: .unknown))
        XCTAssertFalse(ComposerKernelTab.readsStatusOnOpen(seedOffers: true, servedInline: true, hasClient: true, verdict: .served))
        XCTAssertFalse(ComposerKernelTab.readsStatusOnOpen(seedOffers: true, servedInline: true, hasClient: true, verdict: .absent))
        XCTAssertFalse(ComposerKernelTab.readsStatusOnOpen(seedOffers: true, servedInline: true, hasClient: false, verdict: .unknown))
        XCTAssertFalse(ComposerKernelTab.readsStatusOnOpen(seedOffers: false, servedInline: true, hasClient: true, verdict: .unknown))
        XCTAssertFalse(ComposerKernelTab.readsStatusOnOpen(seedOffers: true, servedInline: false, hasClient: true, verdict: .unknown))
    }

    /// #23181 — servi, le Kernel ferme TOUJOURS la rangée, quels que soient les autres onglets.
    func test_kernelTab_closesTheRow_whateverTheOtherDoors() {
        let offers = [makeOffer(), makeOffer(contact: false, poll: false, location: false),
                      makeOffer(file: false, sticker: false), makeOffer(recentMediaStrip: true, emoji: false)]
        offers.forEach { XCTAssertEqual(tabs($0).last, .kernel) }
    }

    /// #23181 — le verdict du Kernel est lu à l'ouverture du panneau : le sticker de la barre, qui bascule un
    /// panneau déjà ouvert sur Stickers, le garde — sans quoi l'onglet My Kernel disparaîtrait sous le doigt.
    @MainActor
    func test_kernelVerdict_survivesTheStickerSwitch_andStartsUnknown() {
        XCTAssertEqual(ComposerDrawerSelection().kernelVerdict, .unknown)
        var open = ComposerDrawerSelection()
        open.kernelVerdict = .served
        open.mediaLibraryVerdict = .served
        XCTAssertEqual(ComposerDrawerSelection.stickers(keeping: open).kernelVerdict, .served)
        XCTAssertEqual(ComposerDrawerSelection.stickers(keeping: open).mediaLibraryVerdict, .served)
        XCTAssertEqual(ComposerDrawerSelection.emojis(keeping: open).mediaLibraryVerdict, .served)
    }

    /// Un seul onglet Meeshy : plus de jumeau « Fichiers ».
    func test_tabs_carryNoFilesTabBesideMeeshy() {
        XCTAssertFalse(ComposerDrawerTab.allCases.map(\.rawValue).contains("files"))
        XCTAssertEqual(ComposerDrawerTab.kernel.label,
                       String(localized: "composer.drawer.tab.myKernel", defaultValue: "Kernel", bundle: .main))
        XCTAssertEqual(ComposerDrawerTab.meeshy.label,
                       String(localized: "about.app_name", defaultValue: "Meeshy", bundle: .main))
    }

    /// #26175 — le titre du Kernel et son onglet disent « Kernel », sans « My », dans chacune des sept langues.
    func test_kernelTitleAndTab_sayKernel_inTheSevenLanguages() throws {
        for code in ["fr", "en", "de", "es", "it", "pt-BR", "ar"] {
            let path = try XCTUnwrap(Bundle.main.path(forResource: code, ofType: "lproj"), "\(code).lproj absent du bundle")
            let catalog = try XCTUnwrap(Bundle(path: path))
            for key in ["kernel.title", "composer.drawer.tab.myKernel"] {
                XCTAssertEqual(catalog.localizedString(forKey: key, value: "absent", table: nil), "Kernel", "\(key) en \(code)")
            }
        }
        XCTAssertEqual(ComposerDrawerTab.kernel.label, "Kernel", "l'onglet lit bien cette valeur")
    }

    // MARK: - Les onglets sont des puces du kit

    func test_tabs_haveDistinctNonEmptyLabelsAndGlyphs() {
        let labels = ComposerDrawerTab.allCases.map(\.label)
        let glyphs = ComposerDrawerTab.allCases.map(\.systemImage)
        XCTAssertEqual(Set(labels).count, labels.count)
        XCTAssertEqual(Set(glyphs).count, glyphs.count)
        XCTAssertFalse(labels.contains(where: \.isEmpty))
        XCTAssertFalse(glyphs.contains(where: \.isEmpty))
    }

    /// Les pages lourdes (une feuille entière, une carte, le carnet, l'espace
    /// Meeshy) attendent leur première visite : ouvrir le (+) ne construit ni
    /// MapKit, ni le coffre, ni la lecture du carnet, et ne demande aucune
    /// permission. Récents et les portes de la Galerie et des Fichiers se
    /// construisent tout de suite.
    func test_panelTab_defersEveryHeavyPage() {
        let deferred = ComposerDrawerTab.allCases.filter { $0.panelTab.defersMount }
        XCTAssertEqual(Set(deferred), [.stickers, .emoji, .poll, .location, .contact, .kernel])
        XCTAssertEqual(ComposerDrawerTab.emoji.panelTab.id, .emoji)
        XCTAssertEqual(ComposerDrawerTab.emoji.panelTab.chip.title, ComposerDrawerTab.emoji.label)
        XCTAssertEqual(ComposerDrawerTab.emoji.panelTab.chip.systemImage, ComposerDrawerTab.emoji.systemImage)
    }

    // MARK: - Où mène l'onglet Fichiers de la conversation (#22001)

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
}
