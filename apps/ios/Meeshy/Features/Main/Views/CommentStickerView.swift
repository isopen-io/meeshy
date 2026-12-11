import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le sticker d'un commentaire, par sa référence (#23147)** — la même vue que la bulle (`StickerRefView`), à la
/// taille d'un commentaire. Les trois surfaces (feuille, aperçu du fil, story) la montent sous le texte, dans le
/// corps qui porte les effets du commentaire.
///
/// Vue feuille `Equatable` : la référence et le prisme STRICT du lecteur, rien d'autre.
struct CommentStickerView: View, Equatable {

    /// Le côté d'un sticker de commentaire : la moitié de celui d'une bulle, pour ne pas écraser le fil.
    static let side: CGFloat = 96

    let ref: StickerReference
    /// La descente STRICTE du lecteur (`ReaderPrism.resolve(for:)`).
    let prism: [String]

    var body: some View {
        StickerRefView(ref: ref, prism: prism, labels: .app)
            .equatable()
            .frame(width: Self.side, height: Self.side)
    }
}

/// **Le corps d'un commentaire, et dessous le sticker qu'il porte par référence** (#23147) — le corps seul sans
/// référence. Posé AVANT `commentBody(effects:)` : le sticker est du corps, il en porte les effets et le voile.
/// Les trois surfaces (feuille, aperçu du fil, story) le montent de la même façon.
struct CommentStickerModifier: ViewModifier {
    let ref: StickerReference?
    /// La descente STRICTE du lecteur ; par défaut, celle du compte connecté.
    var prism: [String] = ReaderPrism.resolve(for: AuthManager.shared.currentUser)

    @ViewBuilder
    func body(content: Content) -> some View {
        if let ref {
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                content
                CommentStickerView(ref: ref, prism: prism)
                    .equatable()
            }
        } else {
            content
        }
    }
}
