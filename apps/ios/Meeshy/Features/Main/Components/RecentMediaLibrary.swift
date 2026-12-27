import Foundation
import Photos

/// **Écrire dans la photothèque depuis la Galerie du panneau** (#22961) : le favori, et la suppression que PhotoKit fait
/// toujours confirmer lui-même.
///
/// `nonisolated` : PhotoKit appelle ses blocs depuis sa propre file, un bloc isolé au fil principal y ferait tomber l'app.
nonisolated enum RecentMediaLibrary {
    /// Sans accès en écriture, ni « Favori » ni « Supprimer de Photos ».
    static func mayEdit(_ status: PHAuthorizationStatus) -> Bool { status == .authorized || status == .limited }

    enum Deletion: Equatable {
        case done
        /// Le propriétaire a dit non à la question du système.
        case declined
        case failed
    }

    static func setFavorite(_ isFavorite: Bool, assetId: String) async throws {
        try await PHPhotoLibrary.shared().performChanges {
            PHAsset.fetchAssets(withLocalIdentifiers: [assetId], options: nil).enumerateObjects { asset, _, _ in
                PHAssetChangeRequest(for: asset).isFavorite = isFavorite
            }
        }
    }

    static func delete(_ assetIds: [String]) async -> Deletion {
        do {
            try await PHPhotoLibrary.shared().performChanges {
                PHAssetChangeRequest.deleteAssets(PHAsset.fetchAssets(withLocalIdentifiers: assetIds, options: nil))
            }
            return .done
        } catch {
            return isDeclined(error) ? .declined : .failed
        }
    }

    static func isDeclined(_ error: Error) -> Bool {
        (error as? PHPhotosError)?.code == .userCancelled
    }
}

/// Le favori d'une tuile : il change au toucher, et revient si la photothèque refuse.
nonisolated struct RecentMediaFavorite: Equatable {
    private var chosen: Bool?

    /// `served` : ce que dit la photothèque, tant que rien n'a été touché.
    func shown(_ served: Bool) -> Bool { chosen ?? served }

    mutating func choose(_ isFavorite: Bool) { chosen = isFavorite }
    /// Refusé, ou la photothèque a répondu : elle seule dit l'état.
    mutating func forget() { chosen = nil }
}

enum RecentMediaLibraryCopy {
    static var favorite: String { String(localized: "composer.recent.favorite", defaultValue: "Favori") }
    static var delete: String { String(localized: "composer.recent.deleteFromPhotos", defaultValue: "Supprimer de Photos") }
    static var deleteFailed: String {
        String(localized: "composer.recent.deleteFailed", defaultValue: "Photos n'a rien supprimé. Réessaie.")
    }
}
