import Foundation

/// Un repère de la poignée de défilement de la Galerie : un mois, et le rang
/// de son premier média dans la grille.
nonisolated struct ComposerGalleryMark: Equatable, Sendable {
    let id: String
    let label: String
    let index: Int
}

/// **Les repères par mois** (écran P2, #22445) : tirée, la poignée de droite
/// annonce « Août 2026 » et la grille saute au premier média de ce mois.
nonisolated enum ComposerGalleryDateMarks {
    /// `dates` dans l'ordre de la grille (le plus récent d'abord) ; un média
    /// sans date ne pose pas de repère.
    static func marks(dates: [Date?], calendar: Calendar = .current, locale: Locale = .current) -> [ComposerGalleryMark] {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = locale
        formatter.setLocalizedDateFormatFromTemplate("LLLL yyyy")
        var seen = Set<String>()
        return dates.enumerated().compactMap { index, date in
            guard let date else { return nil }
            let parts = calendar.dateComponents([.year, .month], from: date)
            guard let year = parts.year, let month = parts.month else { return nil }
            let id = String(format: "%04d-%02d", year, month)
            guard seen.insert(id).inserted else { return nil }
            return ComposerGalleryMark(id: id, label: formatter.string(from: date).capitalized(with: locale), index: index)
        }
    }
}
