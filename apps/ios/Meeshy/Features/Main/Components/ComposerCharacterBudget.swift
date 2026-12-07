import Foundation

/// **Le compteur de caractères ne parle qu'à l'approche de la limite** (#22490,
/// loi 13 de `docs/product/barre-de-saisie-vue-finale.md`).
///
/// - plus de `revealThreshold` caractères restants : rien ne s'affiche ;
/// - à `revealThreshold` ou moins : le compteur dit ce qui RESTE (« 47 ») ;
/// - au-delà de la limite : il passe en négatif (« −12 ») et SEUL l'envoi se
///   désactive. La frappe n'est jamais tronquée ni refusée.
///
/// La mesure se fait comme le serveur (`content.length` en JavaScript), en
/// unités UTF-16 — la même que `MessageLimits` et le routage du collage.
nonisolated enum ComposerCharacterBudget: Equatable {
    case hidden
    case remaining(Int)
    case exceeded(by: Int)

    static let revealThreshold = 50

    static func resolve(text: String, limit: Int) -> ComposerCharacterBudget {
        let left = limit - text.utf16.count
        if left < 0 { return .exceeded(by: -left) }
        if left <= revealThreshold { return .remaining(left) }
        return .hidden
    }

    var blocksSend: Bool {
        if case .exceeded = self { return true }
        return false
    }

    var isVisible: Bool { self != .hidden }

    /// Ce que le compteur AFFICHE : le reste, ou le dépassement précédé du
    /// signe moins typographique (U+2212), jamais du trait d'union.
    var label: String? {
        switch self {
        case .hidden: return nil
        case .remaining(let left): return "\(left)"
        case .exceeded(let over): return "\u{2212}\(over)"
        }
    }

    /// Ce que VoiceOver dit : un nombre seul ne dit ni « reste » ni « trop ».
    func spoken(bundle: Bundle = .main, locale: Locale = .current) -> String? {
        switch self {
        case .hidden:
            return nil
        case .remaining(let left):
            return String(format: String(localized: "composer.counter.remaining.spoken",
                                         defaultValue: "%lld caractères restants",
                                         bundle: bundle, locale: locale),
                          locale: locale, left)
        case .exceeded(let over):
            return String(format: String(localized: "composer.counter.exceeded.spoken",
                                         defaultValue: "%lld caractères de trop, envoi désactivé",
                                         bundle: bundle, locale: locale),
                          locale: locale, over)
        }
    }
}
