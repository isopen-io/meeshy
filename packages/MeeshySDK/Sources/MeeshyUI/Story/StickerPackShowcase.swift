import SwiftUI
import MeeshySDK

// MARK: - La fiche d'un pack de stickers, où qu'on la demande (#23105)

/// **Ce que la fiche d'un pack de stickers lit de qui la présente** : les packs de la Boutique en
/// rangées, les gestes en cours, et le bouton Installer ou Retirer. Un seul site : la Boutique de la
/// feuille et la ligne qui mène au pack d'un complément présentent la même fiche.
enum StickerPackShowcase {
    static func context(packs: [StickerPack]?, pending: Set<String>,
                        onToggle: @escaping (StickerPack) -> Void) -> PackShowcaseContext {
        PackShowcaseContext(
            rows: packs?.map(StickerPackShopView.row) ?? [],
            pending: pending,
            wearer: .current,
            onToggle: { slug in
                guard let pack = packs?.first(where: { $0.slug == slug }) else { return }
                onToggle(pack)
            }
        )
    }
}

public extension View {
    /// **La fiche d'un pack de stickers et le plein écran de ses stickers, en feuille au-dessus de
    /// cette vue.** Qui tient le modèle ouvre la fiche par `openDetail(domain: .sticker, slug:)` ;
    /// la fiche refermée rend la vue d'en dessous telle qu'elle était.
    func stickerPackShowcase(_ model: PackShowcaseModel, packs: [StickerPack]?, pending: Set<String>,
                             onToggle: @escaping (StickerPack) -> Void) -> some View {
        task(id: packs) { model.seed(stickerPacks: packs ?? []) }
            .packShowcase(model) { _ in
                StickerPackShowcase.context(packs: packs, pending: pending, onToggle: onToggle)
            }
    }
}
