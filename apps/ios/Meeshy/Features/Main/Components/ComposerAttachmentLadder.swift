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
    /// L'espace Meeshy (Scènes, Conversations) — un compte seulement (#22001).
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
    /// L'onglet My Kernel : un compte, servi en ligne, et `KernelEntryAvailability` (#23087).
    var kernel: Bool = false

    /// **L'offre d'une conversation** : la projection de sa graine
    /// (`ComposerAddPanelSeed.conversation`, #22700).
    static func conversation(allowance: GuestAttachmentAllowance,
                             endToEndRefusal: EndToEndSendRefusal?,
                             isGuest: Bool) -> ComposerAttachmentOffer {
        ComposerAddPanelSeed.conversation(allowance: allowance, endToEndRefusal: endToEndRefusal, isGuest: isGuest).offer
    }
}

/// **Un onglet du panneau d'ajout du (+)** (#22444, #23087) : Récents · Galerie ·
/// Meeshy · Stickers · Sondage · Position · Contact · Emoji · My Kernel, dans
/// l'ordre de la planche et des vecteurs de K56. Meeshy réunit les fichiers
/// passés par Meeshy et l'espace Meeshy ; My Kernel ne porte que le coffre.
/// Chaque tuile de l'ancien
/// « Plus » est devenue un onglet (loi 2) ; ni caméra (l'angle de la plaque),
/// ni vocal (le micro du champ).
nonisolated enum ComposerDrawerTab: String, Hashable, CaseIterable, Sendable {
    case recents
    case gallery
    case meeshy
    case stickers
    case poll
    case location
    case contact
    case emoji
    case kernel

    var label: String {
        switch self {
        case .recents: return String(localized: "composer.drawer.tab.recents", defaultValue: "Récents", bundle: .main)
        case .gallery: return String(localized: "composer.viewfinder.gallery", defaultValue: "Galerie", bundle: .main)
        case .meeshy: return String(localized: "about.app_name", defaultValue: "Meeshy", bundle: .main)
        case .stickers: return String(localized: "composer.drawer.tab.stickers", defaultValue: "Stickers", bundle: .main)
        case .poll: return String(localized: "composer.attach.poll", defaultValue: "Sondage", bundle: .main)
        case .location: return String(localized: "composer.attach.location", defaultValue: "Position", bundle: .main)
        case .contact: return String(localized: "composer.attach.contact", defaultValue: "Contact", bundle: .main)
        case .emoji: return String(localized: "composer.drawer.tab.emoji", defaultValue: "Emoji", bundle: .main)
        case .kernel: return String(localized: "composer.drawer.tab.myKernel", defaultValue: "My Kernel", bundle: .main)
        }
    }

    var systemImage: String {
        switch self {
        case .recents: return "clock"
        case .gallery: return "photo.on.rectangle"
        case .meeshy: return "tray.full"
        case .stickers: return "rectangle.portrait.on.rectangle.portrait.angled"
        case .poll: return "chart.bar"
        case .location: return "location"
        case .contact: return "person.crop.circle"
        case .emoji: return "face.smiling"
        case .kernel: return "lock.shield"
        }
    }

    /// Le verbe d'un onglet-PORTE, qui ouvre la feuille ou le sélecteur
    /// d'aujourd'hui ; `nil` pour un onglet qui porte son contenu (la bande des
    /// récents, la feuille des stickers, la grille d'emojis, le Kernel qui
    /// n'existe qu'en ligne depuis le retrait de la feuille « Sources »,
    /// #22456). La Galerie est la
    /// porte de la photothèque : la bande ne se monte qu'une fois, dans Récents.
    var doorAction: String? {
        switch self {
        case .recents, .stickers, .emoji, .kernel:
            return nil
        case .gallery:
            return String(localized: "settings.media.opening.library.title", defaultValue: "Ouvrir la photothèque", bundle: .main)
        case .meeshy:
            return String(localized: "sources.browseFiles", defaultValue: "Parcourir les fichiers", bundle: .main)
        case .poll:
            return String(localized: "poll.compose.title", defaultValue: "Nouveau sondage", bundle: .main)
        case .location:
            return String(localized: "location.title", defaultValue: "Choisir un lieu", bundle: .main)
        case .contact:
            return String(localized: "composer.drawer.door.contact", defaultValue: "Choisir un contact", bundle: .main)
        }
    }

    /// L'onglet tel que K56 le pose : une puce du kit. Les pages lourdes
    /// attendent leur première visite.
    var panelTab: MeeshyAddPanelTab<ComposerDrawerTab> {
        MeeshyAddPanelTab(id: self, title: label, systemImage: systemImage, defersMount: defersMount)
    }

    /// Une feuille entière, une carte (MapKit et la demande de position), le
    /// carnet ou le coffre : construits à la première visite seulement.
    private var defersMount: Bool {
        switch self {
        case .stickers, .emoji, .poll, .location, .contact, .kernel: return true
        case .recents, .gallery, .meeshy: return false
        }
    }
}

/// **Les onglets servis** : chacun seulement si l'hôte a câblé sa porte (loi 3).
///
/// **Récents et Emoji ne sont plus servis** (#23181) : la Galerie
/// ouvre le panneau, Meeshy la suit. Leur SUIVI continue — emojis, stickers, médias, contenus —,
/// car d'autres surfaces de l'app le relisent en attendant que la section soit repensée.
nonisolated enum ComposerDrawerTabs {
    static let withheld: Set<ComposerDrawerTab> = [.recents, .emoji]


    /// `asking` : un onglet retenu que l'utilisateur DEMANDE se sert le temps de la demande — l'appui long
    /// sur l'emoji, ou le (+) de la rangée d'emojis, ouvre l'onglet Emoji (#24356, F1, F2).
    static func tabs(offer: ComposerAttachmentOffer, asking: ComposerDrawerTab? = nil) -> [ComposerDrawerTab] {
        ComposerDrawerTab.allCases.filter { (!withheld.contains($0) || $0 == asking) && isServed($0, by: offer) }
    }

    /// L'onglet retenu que la sélection demande, s'il en est un.
    static func asked(_ selection: ComposerDrawerTab?) -> ComposerDrawerTab? {
        selection.flatMap { withheld.contains($0) ? $0 : nil }
    }

    private static func isServed(_ tab: ComposerDrawerTab, by offer: ComposerAttachmentOffer) -> Bool {
        switch tab {
        case .recents: return offer.recentMediaStrip
        case .gallery: return offer.photoLibrary || offer.recentMediaStrip
        case .meeshy: return offer.file || offer.sources
        case .stickers: return offer.sticker
        case .poll: return offer.poll
        case .location: return offer.location
        case .contact: return offer.contact
        case .emoji: return offer.emoji
        case .kernel: return offer.kernel
        }
    }
}

/// **L'onglet My Kernel** (#23181) : servi dès que le serveur SERT le Kernel et que le build embarque le client
/// (`KernelEntryAvailability`), configuré ou non — non configuré, sa page ouvre le parcours de création existant
/// (`KernelRootView` → `KernelSetupView`). Un verdict INCONNU ne le cache plus pour toujours : l'ouverture du
/// panneau lit le statut, là seulement où l'onglet pourrait exister (ni invité, ni chiffré, ni sans client).
nonisolated enum ComposerKernelTab {
    static func isServed(servedInline: Bool, hasClient: Bool, verdict: GatewayCapabilityVerdict) -> Bool {
        servedInline && hasClient && verdict == .served
    }

    static func readsStatusOnOpen(seedOffers: Bool, servedInline: Bool, hasClient: Bool,
                                  verdict: GatewayCapabilityVerdict) -> Bool {
        seedOffers && servedInline && hasClient && verdict == .unknown
    }
}
