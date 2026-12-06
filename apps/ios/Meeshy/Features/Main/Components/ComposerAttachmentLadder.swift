import Foundation
import MeeshyUI

/// Une tuile du panneau du (+). La valeur brute est l'identité stable de la
/// tuile dans le carrousel.
nonisolated enum ComposerAttachmentTileKind: String, Hashable, CaseIterable {
    case photo
    case camera
    case file
    case sources
    case contact
    case poll
    case location
    case voice
    case emoji
    case sticker
}

/// Ce que l'hôte sait ouvrir. Chaque booléen est une porte : fermée, sa tuile
/// n'existe pas (loi 4 — jamais une tuile morte).
nonisolated struct ComposerAttachmentOffer: Equatable {
    var photoLibrary: Bool
    /// La bande des médias récents, sous les tuiles, ouvre déjà la photothèque.
    var recentMediaStrip: Bool
    var camera: Bool
    var file: Bool
    /// La feuille Sources (Scènes, Conversations, Kernel) — un compte seulement (#22001).
    var sources: Bool
    var contact: Bool
    /// Fermée en conversation chiffrée de bout en bout et pour un invité
    /// restreint (`PollComposeDoor`).
    var poll: Bool
    var location: Bool
    var voice: Bool
    var emoji: Bool
    var sticker: Bool
}

/// Loi pure du panneau du (+) : QUELLES tuiles et dans QUEL ordre. La vue ne
/// fait que brancher l'action (`carouselTiles`).
///
/// L'ordre est celui du web (`composer-attachment-panel.tsx`) et de l'Android
/// (`ComposerAttachmentLadder.kt`) : photo, caméra, fichier, contact,
/// sondage, position, vocal, emoji, sticker. « Sources » suit « Fichier » : le
/// sélecteur du système s'ouvre en un geste, la feuille Sources a sa tuile (#22001). Caméra et Sticker sont revenus dans le
/// panneau (#21998, qui revient sur #9173) ; leurs portes de la barre du haut
/// restent. Testée dans `ComposerAttachmentLadderTests`.
nonisolated enum ComposerAttachmentLadder {
    static func tiles(_ offer: ComposerAttachmentOffer) -> [ComposerAttachmentTileKind] {
        ComposerAttachmentTileKind.allCases.filter { isOffered($0, by: offer) }
    }

    private static func isOffered(_ kind: ComposerAttachmentTileKind, by offer: ComposerAttachmentOffer) -> Bool {
        switch kind {
        case .photo: return offer.photoLibrary && !offer.recentMediaStrip
        case .camera: return offer.camera
        case .file: return offer.file
        case .sources: return offer.sources
        case .contact: return offer.contact
        case .poll: return offer.poll
        case .location: return offer.location
        case .voice: return offer.voice
        case .emoji: return offer.emoji
        case .sticker: return offer.sticker
        }
    }
}

/// Le visage d'une tuile : glyphe, couleur du disque, libellé. La tuile Photos
/// n'existe que sans bande des récents (`ComposerAttachmentLadder`).
nonisolated extension ComposerAttachmentTileKind {
    var symbol: String {
        switch self {
        case .photo: return "photo.fill"
        case .camera: return "camera.fill"
        case .file: return "doc.fill"
        case .sources: return "tray.full.fill"
        case .contact: return "person.crop.circle.fill"
        case .poll: return "chart.bar.fill"
        case .location: return "location.fill"
        case .voice: return "mic.fill"
        case .emoji: return "face.smiling.fill"
        case .sticker: return "rectangle.portrait.on.rectangle.portrait.angled"
        }
    }

    var colorHex: String {
        switch self {
        case .photo: return MeeshyColors.tileAmethystHex
        case .camera: return MeeshyColors.tileSaffronHex
        case .file: return MeeshyColors.tileSkyHex
        case .sources: return MeeshyColors.tileBlueHex
        case .contact: return "5B8DEF"
        case .poll: return MeeshyColors.tileTealHex
        case .location: return MeeshyColors.tileEmeraldHex
        case .voice: return "E74C3C"
        case .emoji: return "FF9F43"
        case .sticker: return "6C5CE7"
        }
    }

    var label: String {
        switch self {
        case .photo: return String(localized: "composer.attach.photo", defaultValue: "Photos", bundle: .main)
        case .camera: return String(localized: "composer.attach.camera", defaultValue: "Caméra", bundle: .main)
        case .file: return String(localized: "composer.attach.file", defaultValue: "Fichier", bundle: .main)
        case .sources: return String(localized: "composer.attach.sources", defaultValue: "Sources", bundle: .main)
        case .contact: return String(localized: "composer.attach.contact", defaultValue: "Contact", bundle: .main)
        case .poll: return String(localized: "composer.attach.poll", defaultValue: "Sondage", bundle: .main)
        case .location: return String(localized: "composer.attach.location", defaultValue: "Position", bundle: .main)
        case .voice: return String(localized: "composer.attach.voice", defaultValue: "Vocal", bundle: .main)
        case .emoji: return String(localized: "composer.attach.emoji", defaultValue: "Emoji", bundle: .main)
        case .sticker: return String(localized: "composer.attach.sticker", defaultValue: "Sticker", bundle: .main)
        }
    }
}

/// Un onglet du tiroir du (+) (vue cible, écran 3). Pas d'onglet Caméra : la
/// caméra vit à l'angle de la plaque (loi 3).
nonisolated enum ComposerDrawerTab: String, Hashable, CaseIterable {
    case recents
    case stickers
    case emoji
    case plus

    var label: String {
        switch self {
        case .recents: return String(localized: "composer.drawer.tab.recents", defaultValue: "Récents", bundle: .main)
        case .stickers: return String(localized: "composer.drawer.tab.stickers", defaultValue: "Stickers", bundle: .main)
        case .emoji: return String(localized: "composer.drawer.tab.emoji", defaultValue: "Emoji", bundle: .main)
        case .plus: return String(localized: "composer.drawer.tab.plus", defaultValue: "Plus", bundle: .main)
        }
    }
}

/// **Les onglets du tiroir du (+)** (#22111, tranche de #21962) : Récents ·
/// Stickers · Emoji · Plus, chacun servi seulement si l'hôte a câblé sa porte
/// (loi 8). Plus réunit ce qui ouvre une feuille : photothèque (sans bande des
/// récents), fichier, Sources, contact, sondage, position — dans l'ordre de
/// `ComposerAttachmentLadder`. Le vocal garde le micro du champ (loi 1).
nonisolated enum ComposerDrawerTabs {
    static let plusKinds: Set<ComposerAttachmentTileKind> = [.photo, .file, .sources, .contact, .poll, .location]

    static func tabs(offer: ComposerAttachmentOffer) -> [ComposerDrawerTab] {
        ComposerDrawerTab.allCases.filter { isServed($0, by: offer) }
    }

    static func plusTiles(offer: ComposerAttachmentOffer) -> [ComposerAttachmentTileKind] {
        ComposerAttachmentLadder.tiles(offer).filter(plusKinds.contains)
    }

    private static func isServed(_ tab: ComposerDrawerTab, by offer: ComposerAttachmentOffer) -> Bool {
        switch tab {
        case .recents: return offer.recentMediaStrip
        case .stickers: return offer.sticker
        case .emoji: return offer.emoji
        case .plus: return !plusTiles(offer: offer).isEmpty
        }
    }
}
