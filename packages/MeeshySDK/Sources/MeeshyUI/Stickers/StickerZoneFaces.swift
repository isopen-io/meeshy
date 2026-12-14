import Foundation
import MeeshySDK

// MARK: - La police d'une zone, prête à écrire (#23530)

/// **Les polices des zones, en mémoire.** Une zone qui déclare une police de la liste fermée
/// (`StickerTextMetrics.zoneFont`) s'écrit dans ce fichier, à sa graisse : le même que celui des Instants du
/// catalogue (`StickerCatalogueInstantStore`), servi par l'origine web et gardé sur l'appareil.
///
/// - Une police se lit une fois par identifiant, puis se sert sans attendre (`face`), ce qui laisse une image
///   fabriquée hors écran (`ImageRenderer`) l'écrire dès qu'elle a été chargée (`load`).
/// - Une police inconnue, un fichier absent ou illisible rendent `nil` : la zone s'écrit alors dans la police
///   système, à la graisse de la zone, et la mise en page partagée reste la même.
@MainActor
final class StickerZoneFaces {
    nonisolated deinit {}

    static let shared = StickerZoneFaces()

    private let store: any StickerCatalogueInstantProviding
    private var faces: [String: StickerCatalogueInstantFace] = [:]

    init(store: any StickerCatalogueInstantProviding = StickerCatalogueInstantStore.shared) {
        self.store = store
    }

    /// La police déjà chargée de cet identifiant, sans rien lire.
    func face(_ id: String?) -> StickerCatalogueInstantFace? {
        id.flatMap { faces[$0] }
    }

    /// La police de cet identifiant : la mémoire d'abord, le magasin des Instants sinon.
    func load(_ id: String?) async -> StickerCatalogueInstantFace? {
        guard let id, let font = StickerTextMetrics.zoneFont(id) else { return nil }
        if let known = faces[id] { return known }
        let file = StickerCatalogueInstantFont(file: font.file, weight: font.weight)
        guard let data = await store.fontData(file),
              let face = StickerCatalogueInstantFace(data: data, weight: font.weight) else { return nil }
        faces[id] = face
        return face
    }

    /// Les polices de ces zones, chargées avant d'écrire une image fixe.
    func load(_ texts: [StickerZoneText]) async {
        for id in Set(texts.compactMap(\.zone.font)) {
            _ = await load(id)
        }
    }
}
