import Foundation

/// **Les langues vers lesquelles l'en-tête du détail d'un post permet de
/// basculer** (#24315).
///
/// Choisir une langue REMPLACE le texte lu, si bien que la langue lue n'a pas
/// de drapeau : on ne bascule pas vers ce qu'on lit. Le drapeau de la langue
/// quittée réapparaît donc à sa place, et c'est lui qui permet d'y revenir.
///
/// L'ordre suit ce que le lecteur cherche d'abord : l'ORIGINAL, puis les
/// langues de son Prisme dans leur ordre, puis le reste par code.
nonisolated struct PostDetailHeaderLanguages: Equatable, Sendable {
    let switchable: [String]

    static func resolve(served: String, originalLanguage: String?,
                        translatedLanguages: [String], prism: [String]) -> PostDetailHeaderLanguages {
        let servedCode = served.lowercased()
        let available = Set(translatedLanguages.map { $0.lowercased() })
        let original = originalLanguage?.lowercased()
        let prismFirst = prism.map { $0.lowercased() }.filter { available.contains($0) }
        let ordered = [original].compactMap { $0 } + prismFirst + available.sorted()
        let unique = ordered.reduce(into: [String]()) { codes, code in
            guard code != servedCode, !codes.contains(code) else { return }
            codes.append(code)
        }
        return PostDetailHeaderLanguages(switchable: unique)
    }

    func visibleFlags(limit: Int) -> (codes: [String], overflow: Int) {
        let codes = Array(switchable.prefix(limit))
        return (codes, switchable.count - codes.count)
    }
}

/// **La durée courte de l'en-tête** — « 6 j », « 3 h », « 12 min » : une seule
/// unité, abrégée par le système dans la langue de l'appareil, jamais
/// « 6 days, 21 hrs ». Sous la minute, et pour une horloge en avance, elle dit
/// une minute : « 0 min » ne décrit rien.
nonisolated enum PostDetailHeaderAge {
    static func label(since date: Date, now: Date = Date(), locale: Locale = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        let formatter = DateComponentsFormatter()
        formatter.calendar = calendar
        formatter.unitsStyle = .abbreviated
        formatter.maximumUnitCount = 1
        formatter.allowedUnits = [.year, .month, .weekOfMonth, .day, .hour, .minute]
        let elapsed = max(60, now.timeIntervalSince(date))
        return formatter.string(from: elapsed) ?? ""
    }
}
