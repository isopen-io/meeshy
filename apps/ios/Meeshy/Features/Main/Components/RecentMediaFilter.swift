import Foundation
import Photos

/// **Les filtres de la grille des médias** (planche `panneau-d-ajout-vue-finale`,
/// écrans P2 et C1 : « Récents · Favoris · Vidéos · Images ») : une puce en
/// haut du panneau, que la graine de l'hôte peut poser à l'ouverture (le réel
/// s'ouvre sur ses vidéos, `ComposerAddPanelSeed.initialFilters`).
nonisolated enum RecentMediaFilter: String, CaseIterable, Sendable {
    case all
    case favorites
    case videos
    case images

    /// Le filtre qu'une graine demande ; un identifiant inconnu rend la grille entière.
    static func initial(_ raw: String?) -> RecentMediaFilter {
        raw.flatMap(RecentMediaFilter.init(rawValue:)) ?? .all
    }

    /// Ce que la photothèque lit : toujours photos et vidéos, puis le filtre.
    var predicate: NSPredicate {
        let image = PHAssetMediaType.image.rawValue
        let video = PHAssetMediaType.video.rawValue
        switch self {
        case .all: return NSPredicate(format: "mediaType == %d OR mediaType == %d", image, video)
        case .favorites: return NSPredicate(format: "(mediaType == %d OR mediaType == %d) AND favorite == YES", image, video)
        case .videos: return NSPredicate(format: "mediaType == %d", video)
        case .images: return NSPredicate(format: "mediaType == %d", image)
        }
    }

    /// La même règle, pour un lecteur qui ne passe pas par un prédicat.
    func admits(mediaType: PHAssetMediaType, isFavorite: Bool) -> Bool {
        switch self {
        case .all: return mediaType == .image || mediaType == .video
        case .favorites: return (mediaType == .image || mediaType == .video) && isFavorite
        case .videos: return mediaType == .video
        case .images: return mediaType == .image
        }
    }

    var label: String {
        switch self {
        case .all: return String(localized: "composer.drawer.tab.recents", defaultValue: "Récents", bundle: .main)
        case .favorites: return String(localized: "composer.recent.filter.favorites", defaultValue: "Favoris", bundle: .main)
        case .videos: return String(localized: "composer.recent.filter.videos", defaultValue: "Vidéos", bundle: .main)
        case .images: return String(localized: "composer.recent.filter.images", defaultValue: "Images", bundle: .main)
        }
    }

    static var rowLabel: String {
        String(localized: "composer.recent.filter.label", defaultValue: "Filtres des médias", bundle: .main)
    }
}
