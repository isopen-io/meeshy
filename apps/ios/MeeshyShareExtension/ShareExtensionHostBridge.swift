import Foundation
import Photos
import MeeshySDK

/// Le pont de l'écran unique, dans l'extension de partage (#10947) — le jumeau
/// de `ShareSheetHostBridge` de l'app (`ShareSheetHost+App.swift`), qui y pose
/// un toast LOCAL.
///
/// L'extension n'a pas de toast : sa feuille se ferme dès que l'envoi est
/// servi, et chaque ligne a déjà dit « Envoyé » ou « En file » avant. Une
/// confirmation d'ici serait montrée à une feuille qui disparaît.
enum ShareSheetHostBridge {
    static func announce(_ title: String, open: (() -> Void)?) {}

    /// « Imager la discussion » n'est jamais offert ici : l'extension ne
    /// branche pas `onImageDiscussion`, donc la pastille n'est pas rendue.
    static var imagerLabel: String { "" }
    static var imagerSymbol: String { "photo" }
}

/// « Enregistrer » dans l'extension (#22723) : les copies de l'App Group
/// partent dans Photos, en ajout seul — l'extension ne lit jamais la
/// photothèque. Rend `false` sans permission ou sur un échec d'import.
enum SharePhotoLibraryWriter {
    static func save(_ items: [SharePhotoLibraryItem]) async -> Bool {
        guard !items.isEmpty else { return false }
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { return false }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                for item in items {
                    PHAssetCreationRequest.forAsset()
                        .addResource(with: item.isVideo ? .video : .photo, fileURL: item.fileURL, options: nil)
                }
            }
            return true
        } catch {
            return false
        }
    }
}
