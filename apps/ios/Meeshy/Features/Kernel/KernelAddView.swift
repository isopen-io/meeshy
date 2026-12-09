import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

// N11 retiré (#23117) : My Kernel n'a plus de porte vers la pellicule ni l'app Fichiers. On y ajoute par l'appui
// long « Ajouter au Kernel » (Galerie, onglet Meeshy, pièces de la zone), qui passe par la feuille G6
// (`KernelKeepSheet`). Ce fichier garde les aides de nommage et de vignette que G6 partage.

/// Le nom d'un élément qui n'en livre aucun (pellicule, URL de publication) :
/// son genre et l'instant de l'ajout, numéroté au-delà du premier.
nonisolated enum KernelIncomingName {
    static var photoWord: String { String(localized: "kernel.add.name.photo", defaultValue: "Photo") }
    static var videoWord: String { String(localized: "kernel.add.name.video", defaultValue: "Vidéo") }
    static var audioWord: String { String(localized: "kernel.add.name.audio", defaultValue: "Audio") }
    static var documentWord: String { String(localized: "kernel.add.name.document", defaultValue: "Document") }

    /// Le mot qui dit le genre : une photo, une vidéo, un audio, un document —
    /// jamais « Photo » pour un PDF.
    static func word(for category: KernelCategory) -> String {
        switch category {
        case .image: photoWord
        case .video: videoWord
        case .audio: audioWord
        case .document: documentWord
        }
    }

    /// Numéroté (« (2) », « (3) »…) seulement si le nom est déjà pris : deux
    /// sélections de la même seconde ne se répètent pas, un élément sauté ne
    /// laisse pas de trou.
    static func libraryItem(mimeType: String, fileExtension: String, at date: Date, taken: Set<String>,
                            timeZone: TimeZone = .current) -> String {
        let word = word(for: KernelCategory.inferred(fromMimeType: mimeType))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let stamp = String(format: "%04d-%02d-%02d %02d.%02d.%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0, c.hour ?? 0, c.minute ?? 0, c.second ?? 0)
        let ext = fileExtension.isEmpty ? "" : ".\(fileExtension)"
        let base = "\(word) \(stamp)"
        let free = sequence(first: 1) { $0 + 1 }.first { rank in
            !taken.contains(rank == 1 ? "\(base)\(ext)" : "\(base) (\(rank))\(ext)")
        } ?? 1
        return free == 1 ? "\(base)\(ext)" : "\(base) (\(free))\(ext)"
    }
}

/// Une vignette JPEG ≤ 256 px pour une image (scellée ensuite dans le manifeste).
nonisolated enum KernelThumbnail {
    static func make(from data: Data, mimeType: String) -> Data? {
        guard mimeType.hasPrefix("image/"), let image = UIImage(data: data) else { return nil }
        let side: CGFloat = 256
        let scale = min(1, side / max(image.size.width, image.size.height))
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let thumb = UIGraphicsImageRenderer(size: size).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return thumb.jpegData(compressionQuality: 0.7)
    }
}
