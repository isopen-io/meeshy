import SwiftUI
import MeeshySDK

// MARK: - Épingler une décoration

/// **L'appui long épingle** (directive porteur 2026-09-05 : un onglet FAVORIS
/// suppose un geste qui le remplit).
///
/// `contextMenu` plutôt qu'une étoile posée sur chaque vignette : une étoile
/// permanente occuperait un coin de chacune des ~200 décorations pour un geste
/// qu'on fait une fois. L'appui long est le geste que l'app emploie déjà pour
/// « ce que je peux faire de cet élément » (menu de la scène, menu d'un
/// message) — la cohérence de positionnement (dimension 6) veut qu'il fasse
/// ici la même chose.
///
/// Le libellé DIT l'état courant, jamais l'action neutre : « Retirer des
/// favoris » sur une décoration épinglée, « Épingler » sinon. Un menu qui
/// afficherait « Favori » sans dire dans quel sens il bascule oblige à essayer
/// pour savoir.
struct StickerFavoriteMenu: ViewModifier {
    let entree: StickerUsageEntry
    @ObservedObject var usage: StickerUsageStore

    func body(content: Content) -> some View {
        content.contextMenu {
            Button {
                usage.toggleFavorite(entree)
                HapticFeedback.light()
            } label: {
                if usage.isFavorite(entree) {
                    Label(String(localized: "sticker.sheet.unpin",
                                 defaultValue: "Retirer des favoris", bundle: .module),
                          systemImage: "star.slash")
                } else {
                    Label(String(localized: "sticker.sheet.pin",
                                 defaultValue: "Épingler aux favoris", bundle: .module),
                          systemImage: "star")
                }
            }
        }
    }
}

extension View {
    func stickerFavoriteMenu(_ entree: StickerUsageEntry,
                             usage: StickerUsageStore) -> some View {
        modifier(StickerFavoriteMenu(entree: entree, usage: usage))
    }

    /// Le même appui long, pour une case que l'APP dessine (le panneau du (+), la page du catalogue Meeshy,
    /// #22939) : un seul geste et un seul libellé pour épingler, où que soit la case.
    public func stickerFavoriteMenu(_ entree: StickerUsageEntry) -> some View {
        modifier(StickerFavoriteMenu(entree: entree, usage: .shared))
    }
}
