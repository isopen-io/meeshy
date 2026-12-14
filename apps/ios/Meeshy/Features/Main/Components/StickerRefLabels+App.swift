import Foundation
import MeeshyUI

/// **Les mots d'une vue de sticker, lus dans le catalogue de l'APPLICATION (#23147).** MeeshyUI n'ouvre aucune
/// clé pour eux : la bulle, les commentaires, la fiche et la saisie des zones d'un item les passent à
/// `StickerRefView` et à `StickerPackRefCell` depuis ce site unique.
extension StickerRefLabels {
    static var app: StickerRefLabels {
        StickerRefLabels(unavailable: String(localized: "sticker.ref.unavailable", bundle: .main),
                         pose: String(localized: "sticker.ref.zones.pose", defaultValue: "Poser", bundle: .main),
                         cancel: String(localized: "sticker.ref.zones.cancel", defaultValue: "Annuler", bundle: .main),
                         tooLong: String(localized: "sticker.ref.zones.tooLong", defaultValue: "Trop long pour la zone",
                                         bundle: .main),
                         mediaUnavailable: String(localized: "sticker.ref.mediaUnavailable", defaultValue: "GIF indisponible",
                                                  bundle: .main))
    }
}
