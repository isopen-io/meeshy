import Foundation
import MeeshySDK
import MeeshyUI

/// **Ce qu'un geste de traduction a donné, dit une fois** (#26430). La marque montre l'état ; ce type choisit ce qui s'en
/// dit à voix haute : la réponse au geste, l'attente du réseau, puis le résultat. Jamais une progression. Les mots sont
/// ceux de la marque.
nonisolated struct TranslationOutcome: Equatable {
    /// La langue demandée ; `nil` : l'original.
    let language: String?
    private(set) var isOver = false
    private var told: Set<TranslationAction.State> = []

    init(asked language: String?) {
        self.language = language
    }

    /// - Parameter displayed: la langue de la traduction affichée ; `nil` : l'original.
    @MainActor
    mutating func hear(_ action: TranslationAction, displayed: String?, locale: Locale) -> String? {
        guard !isOver else { return nil }
        guard let language else {
            isOver = true
            return MeeshyTranslationMarkWords.toggleValue(mode: .original, locale: locale)
        }
        switch action {
        case .none:
            return nil
        case .showOriginal:
            guard displayed.map({ MeeshyUser.isSameLanguage($0, language) }) ?? false else { return nil }
            isOver = true
            return Self.shown(in: language, locale: locale)
        case .translate(let target, let state, _, _):
            guard MeeshyUser.isSameLanguage(target, language), isNews(state) else { return nil }
            told.insert(state)
            isOver = state == .failed || state == .unavailable
            return TranslationMarkReading(action, locale: locale)?.verb
        }
    }

    /// « En cours » ne répond qu'au geste ; ensuite, seul ce qui arrive se dit.
    private func isNews(_ state: TranslationAction.State) -> Bool {
        switch state {
        case .ready, .request: false
        case .pending: told.isEmpty
        case .waiting, .failed, .unavailable: !told.contains(state)
        }
    }

    /// « Traduit en français ». Le nom vient du système.
    @MainActor
    static func shown(in code: String, locale: Locale) -> String {
        let name = locale.localizedString(forLanguageCode: code) ?? code
        return String(localized: "a11y.translation.shown_in", defaultValue: "Traduit en \(name)", bundle: .main, locale: locale)
    }
}

/// **La voix des gestes de traduction d'un écran** (#26430). L'écran lui dit le geste, puis l'état du contenu à chaque
/// changement. Un contenu qui a quitté l'écran revient à la pilule (`TranslationAnnouncer`) : rien ne se dit deux fois.
@MainActor
final class TranslationSpeech {
    nonisolated deinit {}

    struct State {
        let action: TranslationAction
        /// La langue de la traduction affichée ; `nil` : l'original.
        let displayed: String?
    }

    private let locale: () -> Locale
    private let say: @MainActor (String) -> Void
    /// Les gestes en cours, par contenu. Une suite de messages est UN contenu : son geste ne se dit qu'une fois.
    private var awaited: [[String]: TranslationOutcome] = [:]

    /// `.low` : VoiceOver finit sa phrase avant de le dire, sans déplacer le focus.
    init(
        locale: @escaping () -> Locale = { .current },
        say: @escaping @MainActor (String) -> Void = { AdaptiveAccessibility.announce($0, priority: .low) }
    ) {
        self.locale = locale
        self.say = say
    }

    /// Le dernier geste sur un contenu remplace le précédent.
    func ask(_ language: String?, of contentIds: [String]) {
        awaited = awaited.filter { Set($0.key).isDisjoint(with: contentIds) }
        awaited[contentIds] = TranslationOutcome(asked: language)
    }

    func follow(isOnScreen: ([String]) -> Bool, state: ([String]) -> State) {
        for (contentIds, outcome) in awaited {
            guard isOnScreen(contentIds) else {
                awaited[contentIds] = nil
                continue
            }
            let current = state(contentIds)
            var next = outcome
            let line = next.hear(current.action, displayed: current.displayed, locale: locale())
            awaited[contentIds] = next.isOver ? nil : next
            if let line { say(line) }
        }
    }

    func forget() {
        awaited = [:]
    }
}
