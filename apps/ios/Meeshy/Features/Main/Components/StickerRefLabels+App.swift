import Foundation
import MeeshyUI

/// **Les mots d'une vue de sticker, lus dans le catalogue de l'APPLICATION (#23147).** MeeshyUI n'ouvre aucune
/// clé pour eux : la bulle, les commentaires et la fiche les passent à `StickerRefView` depuis ce site unique.
extension StickerRefLabels {
    static var app: StickerRefLabels {
        StickerRefLabels(unavailable: String(localized: "sticker.ref.unavailable", bundle: .main))
    }
}
