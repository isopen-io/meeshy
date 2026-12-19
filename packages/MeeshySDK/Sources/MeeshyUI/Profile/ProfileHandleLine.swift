import Foundation

/// **La ligne sous le nom d'un profil (#19987)** : « @pseudo · depuis novembre 2026 · Vu il y a 5 min », la même sur ma
/// vitrine et sur la fiche d'un autre. Le pseudo, l'ancienneté puis la présence datée (#24850) se lisent d'un regard.
/// Dans la barre repliée, le seul @pseudo — la barre n'est que sa rangée.
@MainActor
public enum ProfileHandleLine {

    /// Sans date servie, aucun mois inventé ; sans présence servie, rien après l'ancienneté.
    @MainActor public static func text(username: String, memberSince: Date?, seen: String? = nil, locale: Locale,
                                       inBar: Bool = false) -> String {
        let handle = "@\(username)"
        guard !inBar else { return handle }
        let dated = memberSince.map { String(format: format, handle, monthAndYear(of: $0, locale: locale)) } ?? handle
        return seen.map { "\(dated) · \($0)" } ?? dated
    }

    /// La phrase, dans la langue de l'interface ; le mois, dans la locale demandée.
    /// `@MainActor` malgré le type `nonisolated` : `Bundle.module`.
    @MainActor static var format: String {
        String(localized: "profile.handle.since", defaultValue: "%1$@ · depuis %2$@", bundle: .module)
    }

    private static func monthAndYear(of date: Date, locale: Locale) -> String {
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.setLocalizedDateFormatFromTemplate("MMMMy")
        return formatter.string(from: date)
    }
}
