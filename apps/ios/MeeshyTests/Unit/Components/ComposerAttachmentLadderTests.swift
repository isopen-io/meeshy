import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Les neuf onglets du panneau d'ajout du (+)** (#22444, planche
/// `panneau-d-ajout-vue-finale`, lois 2 et 3) : Récents · Galerie · Fichiers ·
/// Stickers · Sondage · Position · Contact · Emoji · Meeshy, chacun servi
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

    private func tabs(_ offer: ComposerAttachmentOffer) -> [ComposerDrawerTab] {
        ComposerDrawerTabs.tabs(offer: offer)
    }

    // MARK: - L'ordre de la planche

    /// L'ordre est celui de la planche, et celui des vecteurs de K56 que
    /// liront Android et le web.
    func test_allTabs_followThePlancheOrder() {
        XCTAssertEqual(ComposerDrawerTab.allCases,
                       [.recents, .gallery, .files, .stickers, .poll, .location, .contact, .emoji, .meeshy])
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

    func test_tabs_conversation_servesTheNineTabs() {
        XCTAssertEqual(tabs(conversation()), ComposerDrawerTab.allCases)
    }

    /// Conversation chiffrée de bout en bout : aucune pièce, aucun lieu, aucun
    /// sticker ne se chiffre encore, et le sondage y est refusé. Reste l'emoji,
    /// qui écrit dans le champ.
    func test_tabs_endToEndConversation_servesEmojiOnly() {
        XCTAssertEqual(tabs(conversation(refusal: .contentUnsealable)), [.emoji])
    }

    /// Invité d'un lien qui ne laisse passer que du texte et du son : le
    /// sélecteur de fichiers et l'emoji, rien d'autre.
    func test_tabs_restrictedGuest_servesFilesAndEmoji() {
        let worldWide = GuestAttachmentAllowance(kinds: [.text, .audio])
        XCTAssertEqual(tabs(conversation(allowance: worldWide, isGuest: true)), [.files, .emoji])
    }

    /// Invité d'un lien sans restriction : tout sauf l'espace Meeshy, qui est
    /// celui d'un compte, et le Sondage (planche, loi 3 : « pour un invité,
    /// pas de Sondage »).
    func test_tabs_unrestrictedGuest_servesAllButPollAndMeeshy() {
        XCTAssertEqual(tabs(conversation(isGuest: true)),
                       [.recents, .gallery, .files, .stickers, .location, .contact, .emoji])
    }

    /// Fil de commentaires (`FeedCommentsSheet`) : la bande des récents, la
    /// photothèque, le fichier, la position, la porte Sticker et l'emoji — ni
    /// contact, ni sondage, ni espace Meeshy.
    func test_tabs_comments_servesRecentsGalleryFilesStickersLocationEmoji() {
        let comments = makeOffer(recentMediaStrip: true, sources: false, contact: false, poll: false)
        XCTAssertEqual(tabs(comments), [.recents, .gallery, .files, .stickers, .location, .emoji])
    }

    /// Story : la photothèque sans bande, le fichier, la position, l'emoji.
    func test_tabs_story_servesGalleryFilesLocationEmoji() {
        let story = makeOffer(sources: false, contact: false, poll: false, sticker: false)
        XCTAssertEqual(tabs(story), [.gallery, .files, .location, .emoji])
    }

    /// Profil : la photothèque sans bande, le fichier, l'emoji.
    func test_tabs_profile_servesGalleryFilesEmoji() {
        let profile = makeOffer(sources: false, contact: false, poll: false, location: false, sticker: false)
        XCTAssertEqual(tabs(profile), [.gallery, .files, .emoji])
    }

    func test_tabs_noDoorOpen_isEmpty() {
        let closed = makeOffer(photoLibrary: false, file: false, sources: false, contact: false,
                               poll: false, location: false, emoji: false, sticker: false)
        XCTAssertEqual(tabs(closed), [])
    }

    // MARK: - Aucun onglet mort : chaque porte fermée retire SON onglet, et lui seul

    func test_tabs_eachClosedDoor_removesItsTabOnly() {
        let open = makeOffer(recentMediaStrip: true)
        let cases: [(ComposerAttachmentOffer, ComposerDrawerTab)] = [
            (makeOffer(recentMediaStrip: false), .recents),
            (makeOffer(recentMediaStrip: true, file: false), .files),
            (makeOffer(recentMediaStrip: true, sticker: false), .stickers),
            (makeOffer(recentMediaStrip: true, poll: false), .poll),
            (makeOffer(recentMediaStrip: true, location: false), .location),
            (makeOffer(recentMediaStrip: true, contact: false), .contact),
            (makeOffer(recentMediaStrip: true, emoji: false), .emoji),
            (makeOffer(recentMediaStrip: true, sources: false), .meeshy)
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
        for tab in [ComposerDrawerTab.gallery, .files, .poll, .location, .contact] {
            XCTAssertFalse((tab.doorAction ?? "").isEmpty, "\(tab) n'a pas de verbe")
        }
        for tab in [ComposerDrawerTab.recents, .stickers, .emoji] {
            XCTAssertNil(tab.doorAction, "\(tab) a son contenu")
        }
    }

    /// La feuille « Sources » est retirée (#22456) : l'espace Meeshy n'existe
    /// qu'EN LIGNE dans le panneau, il n'a plus de porte vers une modale.
    func test_doorAction_meeshy_isNil_theSpaceLivesOnlyInThePanel() {
        XCTAssertNil(ComposerDrawerTab.meeshy.doorAction)
    }

    /// L'onglet Meeshy n'existe que si l'hôte le SERT en ligne : plus de porte
    /// qui le câble à une feuille (#22456).
    @MainActor
    func test_inlinePages_serves_onlyTheTabsTheHostDeclares() {
        let none = ComposerDrawerInlinePages(page: { _ in nil })
        let conversation = ComposerDrawerInlinePages(page: { _ in nil }, served: ComposerDrawerInlinePages.conversationTabs)

        XCTAssertFalse(none.serves(.meeshy))
        XCTAssertTrue(conversation.serves(.meeshy))
        XCTAssertFalse(conversation.serves(.gallery))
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
        XCTAssertEqual(Set(deferred), [.stickers, .emoji, .poll, .location, .contact, .meeshy])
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
