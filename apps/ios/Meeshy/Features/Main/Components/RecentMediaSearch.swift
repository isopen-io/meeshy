import Foundation

/// Ce qu'une recherche de la Galerie désigne (#25154) : une puce fixe, une
/// collection de la pellicule, ou une période où la grille saute.
nonisolated enum RecentMediaSearchMatch: Equatable, Sendable {
    case filter(RecentMediaFilter)
    case collection(chipId: String)
    case period(start: Date, end: Date)
}

/// **La recherche de la Galerie** (#25154) : « mai 2025 », « 2024 »,
/// « vidéos », « Vacances ». Une date l'emporte (elle mène la grille à son
/// premier média), puis une puce fixe, puis un nom d'album. Casse et accents
/// ne comptent pas ; un mot partiel de trois lettres suffit.
nonisolated enum RecentMediaSearch {
    static let minimumPrefix = 3

    static func match(_ query: String, collections: [ComposerGalleryCollection],
                      calendar: Calendar = .current, locale: Locale = .current, now: Date = Date()) -> RecentMediaSearchMatch? {
        let folded = fold(query, locale: locale)
        guard !folded.isEmpty else { return nil }
        if let period = period(in: folded, calendar: calendar, locale: locale, now: now) { return period }
        guard folded.count >= minimumPrefix else { return nil }
        if let filter = RecentMediaFilter.allCases.first(where: { fold($0.label, locale: locale).hasPrefix(folded) }) {
            return .filter(filter)
        }
        return collections.first { fold($0.title, locale: locale).hasPrefix(folded) }.map { .collection(chipId: $0.chipId) }
    }

    static func fold(_ text: String, locale: Locale) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: locale)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Une année (« 2024 »), un mois (« mai », le dernier passé), ou les deux.
    private static func period(in folded: String, calendar: Calendar, locale: Locale, now: Date) -> RecentMediaSearchMatch? {
        let words = folded.split { !$0.isLetter && !$0.isNumber }.map(String.init)
        let year = words.compactMap { Int($0) }.first { (1900...2200).contains($0) }
        let month = words.lazy.compactMap { monthNumber(of: $0, calendar: calendar, locale: locale) }.first
        switch (month, year) {
        case let (month?, year?):
            return interval(year: year, month: month, months: 1, calendar: calendar)
        case let (nil, year?):
            return interval(year: year, month: 1, months: 12, calendar: calendar)
        case let (month?, nil):
            let current = calendar.dateComponents([.year, .month], from: now)
            let thisYear = current.year ?? 2000
            return interval(year: month <= (current.month ?? 12) ? thisYear : thisYear - 1, month: month, months: 1, calendar: calendar)
        case (nil, nil):
            return nil
        }
    }

    private static func monthNumber(of word: String, calendar: Calendar, locale: Locale) -> Int? {
        guard word.count >= minimumPrefix, Int(word) == nil else { return nil }
        var localized = calendar
        localized.locale = locale
        let names = [localized.monthSymbols, localized.standaloneMonthSymbols]
        return names.lazy.compactMap { symbols in
            symbols.firstIndex { fold($0, locale: locale).hasPrefix(word) }.map { $0 + 1 }
        }.first
    }

    private static func interval(year: Int, month: Int, months: Int, calendar: Calendar) -> RecentMediaSearchMatch? {
        guard let start = calendar.date(from: DateComponents(year: year, month: month, day: 1)),
              let end = calendar.date(byAdding: .month, value: months, to: start) else { return nil }
        return .period(start: start, end: end)
    }
}
