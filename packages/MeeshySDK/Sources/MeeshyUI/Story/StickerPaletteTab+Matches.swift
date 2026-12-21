import SwiftUI
import MeeshySDK

extension StickerPaletteTab {
    /// La famille répond-elle à la requête ? Sans casse ni accent ; une requête vide les garde toutes.
    func matches(_ query: String) -> Bool {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return true }
        return StickerPickerView.tabTitle(self).range(of: wanted, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }
}
