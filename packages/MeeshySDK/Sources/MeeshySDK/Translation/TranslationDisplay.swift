import Foundation

/// La loi d'affichage : quelle version d'un contenu on montre (#26311).
///
/// Miroir de `packages/shared/utils/translation-display.ts`, qui fait foi ;
/// vecteurs communs `fixtures/reading-modes/translation-display.vectors.json`.
/// Étape actuelle du produit : l'ORIGINAL par défaut. Le Prisme élit toujours la
/// traduction ; cette loi dit si l'on a le droit de l'élire, et avec quelles
/// langues. Aucun écran ne tranche lui-même.
///
/// Priorité : choix sur ce contenu, réglage de la conversation, réglage du
/// compte, règles servies par le serveur, original.
public enum TranslationDisplay: Equatable, Sendable {
    /// `awaiting` : la langue choisie sur ce contenu, qui n'est pas encore là.
    case original(reason: Reason, awaiting: String?)
    case translation(reason: Reason, language: String, text: String)

    public enum Reason: String, Sendable {
        case choice, conversation, account, server
        case fallback = "default"
    }

    public enum Mode: String, Sendable {
        case original, translated, rules
    }

    /// Un réglage tel qu'il a été relu. Une valeur PRÉSENTE mais inconnue n'est
    /// pas une absence : elle vaut « original » et arrête la descente.
    public enum Setting: Equatable, Sendable {
        case unset, inherit, original, translated, unreadable

        public init(rawValue: String?) {
            switch rawValue {
            case nil: self = .unset
            case "inherit": self = .inherit
            case "original": self = .original
            case "translated": self = .translated
            default: self = .unreadable
            }
        }
    }

    public enum Choice: Equatable, Sendable {
        case original
        case language(String)
    }

    public enum ContentKind: String, CaseIterable, Codable, Sendable {
        case message, voice, caption, post, comment, story, transcript
    }

    /// Une paire passée en automatique par défaut par le serveur. `nil` = tout contenu, tout moteur.
    public struct DefaultRule: Equatable, Sendable {
        public let source: String
        public let target: String
        public let kind: ContentKind?
        public let engine: TranslationEngine?

        public init(source: String, target: String, kind: ContentKind?, engine: TranslationEngine?) {
            self.source = source
            self.target = target
            self.kind = kind
            self.engine = engine
        }
    }

    public struct Stored: Equatable, Sendable {
        public let text: String
        public let engine: TranslationEngine?
        public let sourceVersion: String?

        public init(text: String, engine: TranslationEngine? = nil, sourceVersion: String? = nil) {
            self.text = text
            self.engine = engine
            self.sourceVersion = sourceVersion
        }

        /// Une version connue ET différente de celle du texte : cette traduction n'est plus la sienne.
        func isCurrent(for contentVersion: String?) -> Bool {
            guard let sourceVersion, !sourceVersion.isEmpty, let contentVersion, !contentVersion.isEmpty else { return true }
            return sourceVersion == contentVersion
        }
    }

    public struct Input: Sendable {
        public var choice: Choice?
        public var conversationDisplay: Setting
        public var accountDisplay: Setting
        public var defaultRules: [DefaultRule]
        public var kind: ContentKind
        public var originalLanguage: String?
        public var contentVersion: String?
        public var translations: [String: Stored]
        public var interfaceLanguage: String?
        public var readerLanguages: [String]

        public init(
            choice: Choice? = nil,
            conversationDisplay: Setting = .unset,
            accountDisplay: Setting = .unset,
            defaultRules: [DefaultRule] = [],
            kind: ContentKind,
            originalLanguage: String?,
            contentVersion: String? = nil,
            translations: [String: Stored],
            interfaceLanguage: String?,
            readerLanguages: [String]
        ) {
            self.choice = choice
            self.conversationDisplay = conversationDisplay
            self.accountDisplay = accountDisplay
            self.defaultRules = defaultRules
            self.kind = kind
            self.originalLanguage = originalLanguage
            self.contentVersion = contentVersion
            self.translations = translations
            self.interfaceLanguage = interfaceLanguage
            self.readerLanguages = readerLanguages
        }

        fileprivate var currentTranslations: [String: Stored] {
            translations.filter { $0.value.isCurrent(for: contentVersion) }
        }
    }

    public static func resolve(_ input: Input) -> TranslationDisplay {
        switch input.choice {
        case .original:
            return .original(reason: .choice, awaiting: nil)
        case .language(let language):
            return resolve(input, choosing: MeeshyUser.normalizeLanguageForDedup(language))
        case nil:
            break
        }

        let (mode, reason) = Self.mode(conversationDisplay: input.conversationDisplay, accountDisplay: input.accountDisplay)
        guard mode != .original else { return .original(reason: reason, awaiting: nil) }

        let candidates = mode == .translated ? input.currentTranslations : input.currentTranslations.filter { language, stored in
            matches(rules: input.defaultRules, source: input.originalLanguage, target: language, kind: input.kind, engine: stored.engine)
        }
        let languages = automaticLanguages(interfaceLanguage: input.interfaceLanguage, readerLanguages: input.readerLanguages)
        if let served = elect(languages, among: candidates, originalLanguage: input.originalLanguage) {
            return .translation(reason: reason, language: served.language, text: served.text)
        }
        return .original(reason: mode == .translated ? reason : .fallback, awaiting: nil)
    }

    /// Le mode AVANT de regarder le contenu. `rules` : personne n'a tranché, le serveur décide paire par paire.
    public static func mode(conversationDisplay: Setting, accountDisplay: Setting) -> (mode: Mode, reason: Reason) {
        switch conversationDisplay {
        case .translated: return (.translated, .conversation)
        case .original, .unreadable: return (.original, .conversation)
        case .unset, .inherit: break
        }
        switch accountDisplay {
        case .translated: return (.translated, .account)
        // « Hériter » n'a pas de sens au niveau du compte : illisible, donc original.
        case .original, .unreadable, .inherit: return (.original, .account)
        case .unset: return (.rules, .server)
        }
    }

    /// La chaîne du mode automatique : la langue de l'interface d'abord, puis celles du profil.
    public static func automaticLanguages(interfaceLanguage: String?, readerLanguages: [String]) -> [String] {
        var seen = Set<String>()
        return ([interfaceLanguage ?? ""] + readerLanguages)
            .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .map(MeeshyUser.normalizeLanguageForDedup)
            .filter { seen.insert($0).inserted }
    }

    public static func matches(rules: [DefaultRule], source: String?, target: String, kind: ContentKind, engine: TranslationEngine?) -> Bool {
        guard let source, !source.isEmpty else { return false }
        let from = MeeshyUser.normalizeLanguageForDedup(source)
        let to = MeeshyUser.normalizeLanguageForDedup(target)
        let served = engine ?? .meeshy
        return rules.contains { rule in
            MeeshyUser.normalizeLanguageForDedup(rule.source) == from
                && MeeshyUser.normalizeLanguageForDedup(rule.target) == to
                && (rule.kind == nil || rule.kind == kind)
                && (rule.engine == nil || rule.engine == served)
        }
    }

    /// La piste jouée est celle de la langue AFFICHÉE ; sans elle, l'audio original (`nil`).
    public func trackLanguage(among trackLanguages: [String]) -> String? {
        guard case .translation(_, let language, _) = self else { return nil }
        let shown = MeeshyUser.normalizeLanguageForDedup(language)
        return trackLanguages.first { MeeshyUser.normalizeLanguageForDedup($0) == shown }
    }

    private static func resolve(_ input: Input, choosing wanted: String) -> TranslationDisplay {
        if let original = input.originalLanguage, !original.isEmpty, MeeshyUser.normalizeLanguageForDedup(original) == wanted {
            return .original(reason: .choice, awaiting: nil)
        }
        guard let chosen = elect([wanted], among: input.currentTranslations, originalLanguage: input.originalLanguage) else {
            return .original(reason: .choice, awaiting: wanted)
        }
        return .translation(reason: .choice, language: chosen.language, text: chosen.text)
    }

    private static func elect(_ languages: [String], among candidates: [String: Stored], originalLanguage: String?) -> PrismTranslation? {
        PrismTranslationResolver.resolve(
            originalLanguage: originalLanguage,
            translations: candidates.mapValues(\.text),
            preferredLanguages: languages
        )
    }
}

/// L'action unique posée sous un contenu : « Voir en français », « Voir l'original », ou rien.
///
/// Rien sur un contenu que le lecteur sait lire, ni quand sa langue est inconnue
/// (la feuille reste au menu), ni quand rien n'est prêt et qu'aucun moteur n'a le
/// droit de traduire. Qui vient de demander l'original garde le chemin du retour.
public enum TranslationAction: Equatable, Sendable {
    case none
    case showOriginal
    case translate(language: String, state: State)

    public enum State: String, Sendable {
        case ready, request, pending
    }

    public static func resolve(_ input: TranslationDisplay.Input, canRequest: Bool) -> TranslationAction {
        let display = TranslationDisplay.resolve(input)
        guard case .original(_, let awaiting) = display else { return .showOriginal }
        guard let original = input.originalLanguage, !original.isEmpty,
              let interface = input.interfaceLanguage, !interface.isEmpty else { return .none }
        if let awaiting { return .translate(language: awaiting, state: .pending) }

        let source = MeeshyUser.normalizeLanguageForDedup(original)
        let target = MeeshyUser.normalizeLanguageForDedup(interface)
        guard source != target else { return .none }

        let reads = TranslationDisplay.automaticLanguages(interfaceLanguage: interface, readerLanguages: input.readerLanguages)
        if reads.contains(source), input.choice != .original { return .none }

        let isReady = input.currentTranslations.contains { language, stored in
            MeeshyUser.normalizeLanguageForDedup(language) == target
                && !stored.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        if isReady { return .translate(language: target, state: .ready) }
        return canRequest ? .translate(language: target, state: .request) : .none
    }
}
