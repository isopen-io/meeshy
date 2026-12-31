import MeeshySDK
import MeeshyUI
import SwiftUI

/// Une ouverture de la galerie du Kernel : la pièce touchée, et le lot que le glissement parcourt.
struct KernelGalleryOpening: Identifiable, Equatable {
    let id: String
    let pages: [KernelEntry]
}

/// **Ce que la galerie du Kernel feuillette** (#26894), sans vue.
nonisolated enum KernelGalleryRule {
    /// Les natures qu'une page plein écran sait montrer ; un document garde sa visionneuse.
    static let kinds: [KernelCategory] = [.image, .video, .audio]

    /// Une page voisine se prépare d'avance si elle est légère à ouvrir : une longue vidéo ne se télécharge pas parce qu'on
    /// a ouvert la photo d'à côté, mais ses deux bouts suffisent à la montrer prête (#26933).
    static let neighborLimit = 16 * 1_048_576

    static func shows(category: KernelCategory, mimeType: String) -> Bool {
        kinds.contains(category) && ["image/", "video/", "audio/"].contains { mimeType.hasPrefix($0) }
    }

    /// Les dossiers que le même code ouvre : un dossier à code propre se feuillette seul ; ceux qui héritent du code du
    /// Kernel se feuillettent ensemble, photos, vidéos et sons mêlés.
    static func folders(sharingCodeWith category: KernelCategory, mode: (KernelCategory) -> KernelCategoryMode,
                        readable: (KernelCategory) -> Bool) -> [KernelCategory] {
        guard mode(category) == .inherited else { return [category] }
        return kinds.filter { readable($0) && mode($0) == .inherited }
    }

    static func loads(isActive: Bool, distance: Int, openingSize: Int) -> Bool {
        isActive || (abs(distance) <= 1 && openingSize <= neighborLimit)
    }

    /// Ce qu'il faut lire pour ouvrir la page : une vidéo se lit à mesure, le reste s'ouvre en entier.
    static func openingSize(mimeType: String, plainSize: Int) -> Int {
        guard mimeType.hasPrefix("video/") else { return plainSize }
        return KernelStreamedContent.ends(plainSize: plainSize).reduce(0) { total, part in
            total + min(KernelCrypto.partPlainSize, plainSize - part * KernelCrypto.partPlainSize)
        }
    }

    /// Où l'on se retrouve quand la page courante quitte le lot : la suivante, sinon la précédente ; `nil`, plus rien.
    static func page(afterRemoving id: String, from ids: [String]) -> String? {
        guard let index = ids.firstIndex(of: id) else { return ids.first }
        if index + 1 < ids.count { return ids[index + 1] }
        return index > 0 ? ids[index - 1] : nil
    }
}

extension KernelEntry {
    /// La page de galerie d'un élément : ses dimensions, sa durée et sa nature, aucune adresse. Ses octets et sa vignette
    /// viennent de la mémoire.
    var galleryPiece: MessageAttachment {
        MessageAttachment(id: id, mimeType: manifest.mimeType, fileSize: manifest.plainSize, width: manifest.width,
                          height: manifest.height, duration: manifest.durationMs)
    }
}

extension KernelGalleryOpening {
    /// L'ouverture de la galerie depuis `entry`, du plus récent au plus ancien ; `nil` : cet élément n'a pas de page.
    /// `words` : une recherche en cours, dont on ne sort pas en glissant.
    @MainActor
    init?(from entry: KernelEntry, in model: KernelVaultModel, words: ComposerContactQuery? = nil) {
        guard KernelGalleryRule.shows(category: entry.row.category, mimeType: entry.manifest.mimeType) else { return nil }
        let folders = KernelGalleryRule.folders(sharingCodeWith: entry.row.category, mode: model.mode(of:), readable: model.isReadable)
        let all = KernelFeed.merged(folders.map { model.entries[$0] ?? [] }) { $0.row.createdAt }
            .filter { KernelGalleryRule.shows(category: $0.row.category, mimeType: $0.manifest.mimeType) }
        let pages = words.map { KernelSearch.found(all, words: $0) } ?? all
        self.init(id: entry.id, pages: pages.contains { $0.id == entry.id } ? pages : [entry])
    }
}
