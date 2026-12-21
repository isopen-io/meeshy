import Foundation

/// Un repère de la poignée de défilement de la Galerie : un mois (`start`
/// inclus, `end` exclu), son libellé, et son année, posée le long de la piste.
nonisolated struct ComposerGalleryMark: Equatable, Sendable {
    let id: String
    let label: String
    let year: String
    let start: Date
    let end: Date

    /// Le saut que ce repère demande à la grille.
    func jump(token: Int) -> RecentMediaJump {
        RecentMediaJump(start: start, end: end, token: token)
    }
}

/// **Les repères par mois** (écran P2, #22445) : tirée, la poignée de droite
/// annonce « Août 2026 » et la grille saute au premier média de ce mois.
nonisolated enum ComposerGalleryDateMarks {
    /// Un repère par mois présent dans `dates` (dans n'importe quel ordre :
    /// ce sont des ÉCHANTILLONS de la portée), du plus récent au plus ancien ;
    /// un média sans date ne pose pas de repère.
    static func marks(dates: [Date?], calendar: Calendar = .current, locale: Locale = .current) -> [ComposerGalleryMark] {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = locale
        formatter.setLocalizedDateFormatFromTemplate("LLLL yyyy")
        let starts = Set(dates.compactMap { $0.flatMap { calendar.dateInterval(of: .month, for: $0)?.start } })
        return starts.sorted(by: >).compactMap { start in
            guard let end = calendar.date(byAdding: .month, value: 1, to: start),
                  let year = calendar.dateComponents([.year], from: start).year else { return nil }
            return ComposerGalleryMark(id: monthId(of: start, calendar: calendar),
                                       label: formatter.string(from: start).capitalized(with: locale),
                                       year: String(year), start: start, end: end)
        }
    }

    /// « 2026-08 » : l'identifiant du mois d'une date.
    static func monthId(of date: Date, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", parts.year ?? 0, parts.month ?? 0)
    }
}

/// **L'échantillonnage de la portée** (#22445) : la poignée ne lit pas la date
/// de chaque média — sur 30 000 photos, ce serait 30 000 `PHAsset` à chaque
/// ouverture —, mais celle de `budget` rangs régulièrement espacés, les deux
/// bouts compris. Un mois de quelques photos entre deux échantillons peut
/// manquer à la piste ; la grille, elle, n'en perd aucune.
nonisolated enum ComposerGallerySampling {
    static let budget = 240

    static func indexes(count: Int, budget: Int = budget) -> [Int] {
        guard count > 0, budget > 0 else { return [] }
        guard count > budget else { return Array(0..<count) }
        guard budget > 1 else { return [0] }
        let stride = Double(count - 1) / Double(budget - 1)
        return (0..<budget).map { Int((Double($0) * stride).rounded()) }
    }
}
