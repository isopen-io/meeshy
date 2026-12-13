import SwiftUI
import MeeshySDK

extension StickerFlatChip {
    /// Ce que Favoris ou Récents disent quand ils sont vides. `.module` est isolé au `MainActor` (SE-0466).
    @MainActor
    var usageEmptyLabel: String {
        switch self {
        case .favorites:
            String(localized: "sticker.sheet.favorites.empty",
                   defaultValue: "Appuyez longuement sur une décoration pour l'épingler ici.", bundle: .module)
        default:
            String(localized: "sticker.sheet.recents.empty",
                   defaultValue: "Ce que vous posez apparaîtra ici.", bundle: .module)
        }
    }
}
