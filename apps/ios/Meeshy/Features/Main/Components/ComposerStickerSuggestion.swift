import Foundation
import MeeshySDK
import MeeshyUI

/// **Le sticker posé à droite du champ** (loi 11 de
/// `docs/product/barre-de-saisie-vue-finale.md`, #22485, #22767) : celui que
/// le texte en cours appelle — le dernier mot d'abord, par les mêmes emojis
/// que la bande —, sinon le plus récent, sinon le premier du catalogue.
/// Tout se calcule sur l'appareil : aucun texte ne part au serveur, que la
/// conversation soit chiffrée ou non.
nonisolated enum ComposerStickerSuggestion {
    static func pick(text: String, recents: [StickerUsageEntry], catalog: [MeeSticker]) -> MeeSticker? {
        contextual(text: text, catalog: catalog) ?? mostRecent(recents, catalog: catalog) ?? catalog.first
    }

    /// Le sticker que la barre montre, là où l'hôte sert l'onglet Stickers.
    @MainActor static func served(offered: Bool, text: String) -> MeeSticker? {
        offered ? pick(text: text, recents: StickerUsageStore.shared.recents, catalog: MeeStickerCatalog.all) : nil
    }

    private static func contextual(text: String, catalog: [MeeSticker]) -> MeeSticker? {
        ComposerTextEmojis.contextual(for: text).lazy
            .compactMap { emoji in catalog.first { $0.emoji == emoji } }
            .first
    }

    private static func mostRecent(_ recents: [StickerUsageEntry], catalog: [MeeSticker]) -> MeeSticker? {
        recents.lazy
            .filter { $0.kind == .mee }
            .compactMap { entry in catalog.first { $0.id == entry.value } }
            .first
    }
}
