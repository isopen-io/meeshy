import SwiftUI

/// **Le fond posé sous une pièce visuelle de la bulle** (#23235) — noir sous une photo ou une vidéo, transparent sous
/// une image dont le format porte de l'alpha.
///
/// Le noir tient la place pendant le chargement et borde une vidéo. Sous un sticker du clavier, de KLIPY ou de
/// « Mes stickers », qui part en image, il se voyait partout où le sticker est transparent. Le format se lit dans le
/// type MIME : un HEIC transparent quitte l'appareil en PNG (`OutgoingImagePlanner`), donc un HEIC reçu est une photo.
nonisolated enum MediaTileBackdrop {

    private static let alphaCarryingImageTypes: Set<String> = [
        "image/png", "image/apng", "image/gif", "image/webp", "image/avif", "image/svg+xml",
    ]

    /// Le format de l'image peut porter de la transparence : le fond de la bulle doit se voir à travers.
    static func showsThrough(mimeType: String) -> Bool {
        let essence = mimeType.split(separator: ";").first.map(String.init) ?? ""
        return alphaCarryingImageTypes.contains(essence.trimmingCharacters(in: .whitespaces).lowercased())
    }

    /// Le fond d'UNE case.
    static func color(mimeType: String) -> Color {
        showsThrough(mimeType: mimeType) ? .clear : .black
    }

    /// Le fond de la GRILLE : transparent seulement si toutes ses pièces le sont, sinon ses joints restent noirs.
    static func color(mimeTypes: [String]) -> Color {
        !mimeTypes.isEmpty && mimeTypes.allSatisfy(showsThrough(mimeType:)) ? .clear : .black
    }
}
