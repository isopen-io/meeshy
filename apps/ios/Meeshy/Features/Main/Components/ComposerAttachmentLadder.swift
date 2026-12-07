import Foundation
import MeeshySDK
import MeeshyUI

/// Ce que l'hôte sait ouvrir. Chaque booléen est une porte : fermée, son onglet
/// n'existe pas (planche `panneau-d-ajout-vue-finale`, loi 3 — jamais un onglet mort).
nonisolated struct ComposerAttachmentOffer: Equatable {
    var photoLibrary: Bool
    /// La bande des médias récents (onglets Récents et Galerie).
    var recentMediaStrip: Bool
    var file: Bool
    /// L'espace Meeshy (Scènes, Conversations, Kernel) — un compte seulement (#22001).
    var sources: Bool
    var contact: Bool
    /// Fermée en conversation chiffrée de bout en bout et pour un invité
    /// (`PollComposeDoor`, planche loi 3).
    var poll: Bool
    var location: Bool
    /// L'onglet Emoji : la grille du kit, qui écrit dans le champ.
    var emoji: Bool
    /// L'onglet Stickers : la feuille unique du produit, dont le choix rejoint l'hôte.
    var sticker: Bool

    /// **L'offre d'une conversation** : les portes que la conversation câble,
    /// lues des lois de ses pièces. `allowance` est déjà scellée par le refus
    /// de bout en bout (`GuestAttachmentAllowance.sealing`) : une conversation
    /// chiffrée ne garde que l'emoji.
    static func conversation(allowance: GuestAttachmentAllowance,
                             endToEndRefusal: EndToEndSendRefusal?,
                             isGuest: Bool) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(
            photoLibrary: allowance.offersVisualMedia,
            recentMediaStrip: allowance.offersVisualMedia,
            file: allowance.offersFiles,
            sources: ConversationFileDoor.offersSources(allowance: allowance, isGuest: isGuest),
            contact: allowance.offersContactsAndPlaces,
            poll: PollComposeDoor.isOffered(allowance: allowance, endToEndRefusal: endToEndRefusal, isGuest: isGuest),
            location: allowance.offersContactsAndPlaces,
            emoji: true,
            sticker: allowance.offersVisualMedia
        )
    }
}

/// **Un onglet du panneau d'ajout du (+)** (#22444) : Récents · Galerie ·
/// Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy, dans
/// l'ordre de la planche et des vecteurs de K56. Chaque tuile de l'ancien
/// « Plus » est devenue un onglet (loi 2) ; ni caméra (l'angle de la plaque),
/// ni vocal (le micro du champ).
nonisolated enum ComposerDrawerTab: String, Hashable, CaseIterable, Sendable {
    case recents
    case gallery
    case files
    case stickers
    case poll
    case location
    case contact
    case emoji
    case meeshy

    var label: String {
        switch self {
        case .recents: return String(localized: "composer.drawer.tab.recents", defaultValue: "Récents", bundle: .main)
        case .gallery: return String(localized: "composer.viewfinder.gallery", defaultValue: "Galerie", bundle: .main)
        case .files: return String(localized: "sources.files", defaultValue: "Fichiers", bundle: .main)
        case .stickers: return String(localized: "composer.drawer.tab.stickers", defaultValue: "Stickers", bundle: .main)
        case .poll: return String(localized: "composer.attach.poll", defaultValue: "Sondage", bundle: .main)
        case .location: return String(localized: "composer.attach.location", defaultValue: "Position", bundle: .main)
        case .contact: return String(localized: "composer.attach.contact", defaultValue: "Contact", bundle: .main)
        case .emoji: return String(localized: "composer.drawer.tab.emoji", defaultValue: "Emoji", bundle: .main)
        case .meeshy: return String(localized: "about.app_name", defaultValue: "Meeshy", bundle: .main)
        }
    }

    var systemImage: String {
        switch self {
        case .recents: return "clock"
        case .gallery: return "photo.on.rectangle"
        case .files: return "doc"
        case .stickers: return "rectangle.portrait.on.rectangle.portrait.angled"
        case .poll: return "chart.bar"
        case .location: return "location"
        case .contact: return "person.crop.circle"
        case .emoji: return "face.smiling"
        case .meeshy: return "tray.full"
        }
    }

    /// Le verbe d'un onglet-PORTE, qui ouvre la feuille ou le sélecteur
    /// d'aujourd'hui ; `nil` pour un onglet qui porte son contenu (la bande des
    /// récents, la feuille des stickers, la grille d'emojis). La Galerie est la
    /// porte de la photothèque : la bande ne se monte qu'une fois, dans Récents.
    var doorAction: String? {
        switch self {
        case .recents, .stickers, .emoji:
            return nil
        case .gallery:
            return String(localized: "settings.media.opening.library.title", defaultValue: "Ouvrir la photothèque", bundle: .main)
        case .files:
            return String(localized: "sources.browseFiles", defaultValue: "Parcourir les fichiers", bundle: .main)
        case .poll:
            return String(localized: "poll.compose.title", defaultValue: "Nouveau sondage", bundle: .main)
        case .location:
            return String(localized: "location.title", defaultValue: "Choisir un lieu", bundle: .main)
        case .contact:
            return String(localized: "composer.drawer.door.contact", defaultValue: "Choisir un contact", bundle: .main)
        case .meeshy:
            return String(localized: "composer.attach.sources", defaultValue: "Sources", bundle: .main)
        }
    }

    /// L'onglet tel que K56 le pose : une puce du kit. Les pages lourdes
    /// attendent leur première visite.
    var panelTab: MeeshyAddPanelTab<ComposerDrawerTab> {
        MeeshyAddPanelTab(id: self, title: label, systemImage: systemImage, defersMount: defersMount)
    }

    /// Une feuille entière, une carte (MapKit et la demande de position), le
    /// carnet ou le coffre Meeshy : construits à la première visite seulement.
    private var defersMount: Bool {
        switch self {
        case .stickers, .emoji, .poll, .location, .contact, .meeshy: return true
        case .recents, .gallery, .files: return false
        }
    }
}

/// **Les onglets servis** : chacun seulement si l'hôte a câblé sa porte (loi 3).
nonisolated enum ComposerDrawerTabs {

    static func tabs(offer: ComposerAttachmentOffer) -> [ComposerDrawerTab] {
        ComposerDrawerTab.allCases.filter { isServed($0, by: offer) }
    }

    private static func isServed(_ tab: ComposerDrawerTab, by offer: ComposerAttachmentOffer) -> Bool {
        switch tab {
        case .recents: return offer.recentMediaStrip
        case .gallery: return offer.photoLibrary || offer.recentMediaStrip
        case .files: return offer.file
        case .stickers: return offer.sticker
        case .poll: return offer.poll
        case .location: return offer.location
        case .contact: return offer.contact
        case .emoji: return offer.emoji
        case .meeshy: return offer.sources
        }
    }
}
