import Foundation
import MeeshyCore

/// **Ce que la personne et le serveur ont décidé de l'affichage des traductions (#26314).**
///
/// Trois faits : le réglage du compte, celui de chaque conversation qui en a un, et
/// les paires ouvertes par le serveur. Les producteurs les y déposent
/// (`UserPreferencesManager`, `ConversationStore`, `GET /translation-display`) ; tout
/// ce qui affiche les lit par `ReaderPrism.displayed(…)`, y compris hors du fil
/// principal et dans les extensions, d'où le groupe d'app.
///
/// Un fait absent rend l'ORIGINAL. La déconnexion efface tout.
public final class TranslationDisplayStore: Sendable {

    public struct Settings: Equatable, Sendable {
        public let account: TranslationDisplay.Setting
        public let conversation: TranslationDisplay.Setting
        public let rules: [TranslationDisplay.DefaultRule]

        public init(
            account: TranslationDisplay.Setting = .unset,
            conversation: TranslationDisplay.Setting = .unset,
            rules: [TranslationDisplay.DefaultRule] = []
        ) {
            self.account = account
            self.conversation = conversation
            self.rules = rules
        }
    }

    /// Une paire telle que le serveur la sert ; `*` = tout contenu, tout moteur.
    public struct ServedRule: Codable, Equatable, Sendable {
        public let source: String
        public let target: String
        public let kind: String
        public let engine: String

        public init(source: String, target: String, kind: String = "*", engine: String = "*") {
            self.source = source
            self.target = target
            self.kind = kind
            self.engine = engine
        }

        var rule: TranslationDisplay.DefaultRule? {
            let kind = kind == "*" ? nil : TranslationDisplay.ContentKind(rawValue: kind)
            let engine = engine == "*" ? nil : TranslationEngine(rawValue: engine)
            guard (kind != nil) == (self.kind != "*"), (engine != nil) == (self.engine != "*") else { return nil }
            return TranslationDisplay.DefaultRule(source: source, target: target, kind: kind, engine: engine)
        }
    }

    private struct State: Codable, Equatable, Sendable {
        var account: String?
        var conversations: [String: String] = [:]
        var rules: [ServedRule] = []
    }

    /// L'affichage a changé : ce qui grave ou met en cache une version servie la redemande.
    public static let didChange = Notification.Name("meeshy.translation-display.changed")
    public static let key = "meeshy.translation.display"
    public static let shared = TranslationDisplayStore()

    private let suiteName: String
    private let state: Locked<State>

    public init(suiteName: String = AppGroupPreferences.suiteName) {
        self.suiteName = suiteName
        let stored = UserDefaults(suiteName: suiteName)?.data(forKey: Self.key)
        state = Locked(stored.flatMap { try? JSONDecoder().decode(State.self, from: $0) } ?? State())
    }

    public func settings(for conversationId: String? = nil) -> Settings {
        let current = state.read { $0 }
        return Settings(
            account: .init(rawValue: current.account),
            conversation: .init(rawValue: conversationId.flatMap { current.conversations[$0] }),
            rules: Self.rules(current.rules)
        )
    }

    public func adoptAccount(_ display: String?) {
        update { $0.account = display }
    }

    /// Les conversations CONNUES de l'appelant : `nil` et `inherit` retirent l'entrée, les autres restent.
    public func adoptConversations(_ displays: [String: String?]) {
        update { state in
            for (id, display) in displays {
                state.conversations[id] = display == "inherit" ? nil : display
            }
        }
    }

    public func adoptRules(_ rules: [ServedRule]) {
        update { $0.rules = rules }
    }

    /// Déconnexion : le compte suivant ne reprend aucun choix du précédent.
    public func reset() {
        update { $0 = State() }
    }

    /// Tout ou rien : une moitié de liste traduirait une partie que personne n'a choisie.
    private static func rules(_ served: [ServedRule]) -> [TranslationDisplay.DefaultRule] {
        let read = served.compactMap(\.rule)
        return read.count == served.count ? read : []
    }

    private func update(_ change: @Sendable (inout State) -> Void) {
        let next: State? = state.mutate { state in
            var candidate = state
            change(&candidate)
            guard candidate != state else { return nil }
            state = candidate
            return candidate
        }
        guard let next else { return }
        UserDefaults(suiteName: suiteName)?.set(try? JSONEncoder().encode(next), forKey: Self.key)
        NotificationCenter.default.post(name: Self.didChange, object: nil)
    }
}
