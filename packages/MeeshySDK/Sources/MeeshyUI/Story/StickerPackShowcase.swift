import SwiftUI
import MeeshySDK

// MARK: - La fiche d'un pack de stickers, où qu'on la demande (#23105)

/// **Ce que la fiche d'un pack de stickers lit de qui la présente** : les packs de la Boutique en
/// rangées, les gestes en cours, et le bouton Installer ou Retirer. Un seul site : la ligne qui mène au pack
/// d'un complément la présente (la Boutique de la feuille est devenue LA boutique, #25274).
enum StickerPackShowcase {
    static func context(packs: [StickerPack]?, pending: Set<String>,
                        onToggle: @escaping (StickerPack) -> Void) -> PackShowcaseContext {
        PackShowcaseContext(
            rows: packs?.map(row) ?? [],
            pending: pending,
            wearer: .current,
            onToggle: { slug in
                guard let pack = packs?.first(where: { $0.slug == slug }) else { return }
                onToggle(pack)
            }
        )
    }

    /// Un pack de stickers en rangée de fiche : illustré par son film Mee s'il est intégré, par son image servie
    /// sinon.
    static func row(_ pack: StickerPack) -> PackRow {
        let cover: PackCover = MeeStickerCatalog.cast(forPackSlug: pack.slug) != nil
            ? .mee(slug: pack.slug)
            : .remote(pack.coverUrl ?? pack.items.first?.fileUrl)
        return PackRow(slug: pack.slug, name: pack.name, author: pack.author, description: pack.description,
                       installed: pack.installed, removable: pack.removable, cover: cover,
                       bundled: pack.isBuiltin)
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
