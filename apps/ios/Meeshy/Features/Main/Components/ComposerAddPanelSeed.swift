import Foundation
import MeeshySDK
import MeeshyUI

/// **La graine du panneau d'ajout** (#22700, planche `panneau-d-ajout-vue-finale`,
/// décision 6) : ce qu'un hôte déclare au panneau, sous la barre
/// comme en feuille. UN composant, deux montages, une graine par hôte.
///
/// Elle dit ce que l'hôte ACCEPTE (des genres, pas des boutons), où va le choix,
/// combien on en prend, et sur quel onglet le panneau s'ouvre. Les onglets
/// servis s'en déduisent par une loi (`offeredTabs`) ; l'offre de la barre
/// (`ComposerAttachmentOffer`) en est une projection. Ce que l'hôte n'a pas
/// encore câblé reste absent : le montage croise la graine et ses portes.
nonisolated struct ComposerAddPanelSeed: Equatable, Sendable {

    /// Où part ce qu'on choisit.
    enum Destination: Equatable, Sendable {
        /// Envoyer dans une conversation : rejoint la zone d'attachement.
        case conversation
        /// Poser sur une scène (story, réel) : « Poser (n) ».
        case scene
        /// Joindre à une publication.
        case publication
        /// Joindre à un commentaire.
        case comment
    }

    /// Combien on en prend, au plus.
    enum Selection: Equatable, Sendable {
        case single
        case multiple(limit: Int)

        var limit: Int {
            switch self {
            case .single: return 1
            case .multiple(let limit): return limit
            }
        }
    }

    /// Un genre de chose qu'on crée ou qu'on ajoute.
    enum Kind: String, Hashable, CaseIterable, Sendable {
        case publication
        case emoji
        case sticker
        case photo
        case video
        case audio
        case document
        case poll
        case contact
        case location
        case meeshy
        case kernel
    }

    var destination: Destination
    var accepts: Set<Kind>
    var initialTab: ComposerDrawerTab?
    /// Le filtre posé à l'ouverture d'un onglet (identifiant de puce).
    var initialFilters: [ComposerDrawerTab: String] = [:]
    var selection: Selection
    var isGuest = false
    var isEndToEnd = false

    // MARK: - La loi des onglets

    /// Les genres qui survivent aux règles de la conversation : chiffrée de bout
    /// en bout, l'emoji, les pièces que l'appareil chiffre (#10789) et le lieu (#12526) ; invité, ni sondage ni espace Meeshy (loi 3).
    var servedKinds: Set<Kind> {
        if isEndToEnd { return accepts.intersection([.emoji, .photo, .video, .audio, .document, .location]) }
        if isGuest { return accepts.subtracting([.poll, .meeshy, .kernel, .publication]) }
        return accepts
    }

    /// Les onglets que la graine offre, dans l'ordre de la planche.
    var offeredTabs: [ComposerDrawerTab] {
        ComposerDrawerTabs.tabs(offer: offer)
    }

    /// **Ce que la photothèque montre** (#23054) : les genres visuels que la graine
    /// sert, ni plus ni moins. Le sélecteur de l'hôte se lit d'ici.
    var libraryKinds: Set<Kind> { servedKinds.intersection([.photo, .video]) }

    /// L'onglet d'ouverture : celui que l'hôte demande s'il est servi, sinon le premier servi.
    func openingTab(among tabs: [ComposerDrawerTab]) -> ComposerDrawerTab? {
        guard let initialTab, tabs.contains(initialTab) else { return tabs.first }
        return initialTab
    }

    /// Le filtre de la grille des médias : celui que l'utilisateur a touché,
    /// sinon celui que la graine pose à l'ouverture (le réel : ses vidéos).
    func mediaFilter(chosen: RecentMediaFilter?) -> RecentMediaFilter {
        chosen ?? RecentMediaFilter.initial(initialFilters[.gallery])
    }

    /// **L'offre de la barre, projetée de la graine.**
    var offer: ComposerAttachmentOffer {
        let kinds = servedKinds
        let visual = !kinds.isDisjoint(with: [.photo, .video])
        return ComposerAttachmentOffer(
            photoLibrary: visual,
            recentMediaStrip: visual,
            file: !kinds.isDisjoint(with: [.document, .audio]),
            sources: !kinds.isDisjoint(with: [.meeshy, .publication]),
            contact: kinds.contains(.contact),
            poll: kinds.contains(.poll),
            location: kinds.contains(.location),
            emoji: kinds.contains(.emoji),
            sticker: kinds.contains(.sticker),
            kernel: kinds.contains(.kernel)
        )
    }
}

// MARK: - Une graine par hôte

nonisolated extension ComposerAddPanelSeed {

    /// Tout ce qu'un compte peut ajouter dans une conversation ouverte.
    static let conversationKinds: Set<Kind> = Set(Kind.allCases)

    /// Ce qu'une scène sait recevoir : pas de sondage tant qu'elle ne sait pas
    /// le poser, ni contact ni position par le panneau (écran C1).
    static let sceneKinds: Set<Kind> = [.photo, .video, .audio, .document, .sticker, .emoji, .meeshy, .kernel, .publication]

    /// **La conversation** : ses genres lus des lois de ses pièces. `allowance`
    /// est déjà scellée par le refus de bout en bout ; une conversation chiffrée
    /// garde l'emoji, les pièces qui se chiffrent sur l'appareil (#10789) et le lieu (#12526).
    static func conversation(allowance: GuestAttachmentAllowance,
                             endToEndRefusal: EndToEndSendRefusal?,
                             isGuest: Bool) -> ComposerAddPanelSeed {
        var kinds: Set<Kind> = [.emoji]
        if allowance.offersVisualMedia { kinds.formUnion([.photo, .video]) }
        if allowance.offersStickers { kinds.insert(.sticker) }
        if allowance.offersFiles { kinds.formUnion([.document, .audio]) }
        if ConversationFileDoor.offersSources(allowance: allowance, isGuest: isGuest) {
            kinds.formUnion([.meeshy, .kernel, .publication])
        }
        if allowance.offersContacts { kinds.insert(.contact) }
        if allowance.offersPlaces { kinds.insert(.location) }
        if PollComposeDoor.isOffered(allowance: allowance, endToEndRefusal: endToEndRefusal, isGuest: isGuest) {
            kinds.insert(.poll)
        }
        return ComposerAddPanelSeed(destination: .conversation, accepts: kinds, initialTab: .gallery,
                                    selection: .multiple(limit: MAX_POST_MEDIA), isGuest: isGuest,
                                    isEndToEnd: endToEndRefusal != nil)
    }

    /// **Le commentaire** : médias, fichiers, sticker, position, emoji.
    static let comment = ComposerAddPanelSeed(
        destination: .comment, accepts: [.photo, .video, .document, .audio, .sticker, .location, .emoji],
        initialTab: .gallery, selection: .multiple(limit: MAX_POST_MEDIA))

    /// **La réponse à un média** : le texte seul, sans (+).
    static let mediaReply = ComposerAddPanelSeed(destination: .conversation, accepts: [], initialTab: nil,
                                                 selection: .single)

    /// **La réponse à une story** : médias, fichiers, sticker, position, emoji. Le sticker
    /// a son onglet comme dans un commentaire (#23053) : la réponse en a le même tiroir.
    /// Elle n'emporte qu'UN média (`StoryComposerBarView.mediaLimit`) : la Galerie n'en choisit qu'un (#23056).
    static let storyReply = ComposerAddPanelSeed(
        destination: .conversation, accepts: [.photo, .video, .document, .audio, .sticker, .location, .emoji],
        initialTab: .gallery, selection: .single)

    /// **La publication** : la scène d'un post, jointe à la publication.
    static let publication = ComposerAddPanelSeed(destination: .publication, accepts: sceneKinds, initialTab: .gallery,
                                                  selection: .multiple(limit: MAX_POST_MEDIA))

    /// **Le réel** : la grille des récents s'ouvre sur ses vidéos.
    static let reel = ComposerAddPanelSeed(destination: .scene, accepts: sceneKinds, initialTab: .gallery,
                                           initialFilters: [.gallery: RecentMediaFilter.videos.rawValue],
                                           selection: .multiple(limit: MAX_POST_MEDIA))

    /// **Le message rapide d'une fiche** : photos, vidéos, fichiers et emoji.
    static let profileQuick = ComposerAddPanelSeed(
        destination: .conversation, accepts: [.photo, .video, .document, .audio, .emoji], initialTab: .gallery,
        selection: .multiple(limit: MAX_POST_MEDIA))

    /// **La réponse à un Bring** (#26050) : photos, vidéos, sticker et emoji. Le reste se fait dans la conversation.
    static let bringReply = ComposerAddPanelSeed(
        destination: .conversation, accepts: [.photo, .video, .sticker, .emoji], initialTab: .gallery,
        selection: .multiple(limit: MAX_POST_MEDIA))

    /// **Une scène** (story) : la feuille « Ajouter à la scène » (écran C1),
    /// ouverte sur l'onglet que la porte demande.
    static func scene(opening tab: ComposerDrawerTab = .gallery) -> ComposerAddPanelSeed {
        ComposerAddPanelSeed(destination: .scene, accepts: sceneKinds, initialTab: tab, selection: .multiple(limit: MAX_POST_MEDIA))
    }

    /// **La feuille d'une scène, selon le format qui la gouverne** : le post
    /// joint à la publication, le réel ouvre ses vidéos, la story et le statut
    /// posent sur la scène. L'onglet d'ouverture reste celui de la porte.
    static func scene(governedBy format: ComposerFormat?, opening tab: ComposerDrawerTab) -> ComposerAddPanelSeed {
        var seed: ComposerAddPanelSeed
        switch format {
        case .post: seed = .publication
        case .reel: seed = .reel
        case .story, .status, nil: seed = .scene(opening: tab)
        }
        seed.initialTab = tab
        return seed
    }

    /// La couleur que la publication portera une fois en ligne (`FeedPost.authorColor`) ; la marque sans compte.
    static func accentColor(of format: ComposerFormat, authorId: String?, language: String) -> String {
        guard let authorId else { return MeeshyColors.brandPrimaryHex }
        return DynamicColorGenerator.colorForPost(authorId: authorId, type: format.postType.rawValue, originalLanguage: language)
    }

    /// **Sans graine** : l'hôte n'a rien déclaré, ses portes décident seules.
    static let open = ComposerAddPanelSeed(destination: .conversation, accepts: Set(Kind.allCases), initialTab: nil,
                                           selection: .multiple(limit: MAX_POST_MEDIA))
}

// MARK: - Croiser la graine et les portes

nonisolated extension ComposerAttachmentOffer {
    /// Un onglet n'existe que si la graine l'offre ET que l'hôte en a câblé la porte.
    func served(by wired: ComposerAttachmentOffer) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(
            photoLibrary: photoLibrary && wired.photoLibrary,
            recentMediaStrip: recentMediaStrip && wired.recentMediaStrip,
            file: file && wired.file,
            sources: sources && wired.sources,
            contact: contact && wired.contact,
            poll: poll && wired.poll,
            location: location && wired.location,
            emoji: emoji && wired.emoji,
            sticker: sticker && wired.sticker,
            kernel: kernel && wired.kernel
        )
    }
}
