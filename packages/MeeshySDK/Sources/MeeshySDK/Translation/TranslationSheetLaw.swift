import Foundation

/// Ce que montre la feuille de traduction (K58, #26313), la même pour tout contenu.
///
/// Miroir de `packages/shared/utils/translation-sheet.ts`, qui fait foi ; vecteurs
/// `fixtures/reading-modes/translation-sheet.vectors.json`. Une langue n'a qu'UNE
/// rangée ; une rangée qui ne peut rien faire n'existe pas.
public struct TranslationSheetLaw: Equatable, Sendable {
    public struct Row: Equatable, Identifiable, Sendable {
        public enum State: String, Sendable { case original, available, running, failed, offered }

        public let language: String
        public let state: State
        public let isDisplayed: Bool
        /// 0...1 quand le moteur le mesure ; `nil` en cours = indéterminé.
        public let progress: Double?
        public let stage: TranslationRequest.Stage.Kind?
        public let failure: TranslationRequest.Failure?
        public let canRetry: Bool

        public var id: String { "\(state == .original ? "original" : "language")-\(language)" }

        public init(
            language: String, state: State, isDisplayed: Bool = false, progress: Double? = nil,
            stage: TranslationRequest.Stage.Kind? = nil, failure: TranslationRequest.Failure? = nil, canRetry: Bool = false
        ) {
            self.language = language
            self.state = state
            self.isDisplayed = isDisplayed
            self.progress = progress
            self.stage = stage
            self.failure = failure
            self.canRetry = canRetry
        }
    }

    public enum Transcript: String, Sendable { case none, absent, running, ready, failed }

    /// Ce que l'hôte remet pour la rangée de réglage (#26428). La portée est dite par l'hôte, jamais
    /// déduite du genre de contenu : une légende, un vocal ou une transcription vivent dans une
    /// conversation comme sous un post. Les réglages sont remis tels que relus. `hasAccount` : une
    /// session anonyme n'a personne pour tenir un réglage.
    public enum SettingContext: Equatable, Sendable {
        case conversation(conversationDisplay: TranslationDisplay.Setting, accountDisplay: TranslationDisplay.Setting, hasAccount: Bool)
        case account(accountDisplay: TranslationDisplay.Setting, hasAccount: Bool)
    }

    /// La rangée de réglage, en tête de la feuille : « Toujours traduire cette conversation » sous un contenu
    /// d'une conversation, « Traduire automatiquement en français » sous un post, un commentaire, un réel ou
    /// une story.
    ///
    /// `isOn` : le mode d'avant le contenu est `translated` ; `rules` est éteint. `writes` : ce que
    /// l'interrupteur écrit, tel quel (`inherit`, `original` ou `translated`), pour qu'aucun hôte ne le
    /// décide. Sous une conversation, `inherit` chaque fois que le compte donne déjà l'état voulu ; sur le
    /// compte, toujours un choix explicite. `language` : celle de l'interface, que la rangée du compte nomme.
    public enum Setting: Equatable, Sendable {
        case conversation(isOn: Bool, writes: String)
        case account(isOn: Bool, language: String, writes: String)
    }

    /// Ce que la feuille lit d'une demande : jamais son contenu.
    public struct Request: Equatable, Sendable {
        public let targetLanguage: String
        public let state: TranslationRequest.State
        public let stages: [TranslationRequest.Stage]
        public let failure: TranslationRequest.Failure?

        public init(targetLanguage: String, state: TranslationRequest.State, stages: [TranslationRequest.Stage], failure: TranslationRequest.Failure?) {
            self.targetLanguage = targetLanguage
            self.state = state
            self.stages = stages
            self.failure = failure
        }

        public init(_ request: TranslationRequest) {
            self.init(targetLanguage: request.targetLanguage, state: request.state, stages: request.stages, failure: request.failure)
        }
    }

    public struct Input: Equatable, Sendable {
        public var originalLanguage: String?
        /// La langue affichée ; `nil` = l'original.
        public var displayedLanguage: String?
        public var availableLanguages: [String]
        /// Les demandes de CE contenu, dans sa version courante.
        public var requests: [Request]
        public var interfaceLanguage: String
        public var profileLanguages: [String]
        public var supportedLanguages: [String]
        /// Ce que la loi du moteur rend pour une langue PAS ENCORE disponible.
        public var engine: TranslationEngineDecision
        public var transcript: Transcript
        /// `nil` : l'hôte ne porte pas encore la rangée de réglage, et la feuille est celle d'avant.
        public var setting: SettingContext?

        public init(
            originalLanguage: String?, displayedLanguage: String?, availableLanguages: [String], requests: [Request],
            interfaceLanguage: String, profileLanguages: [String], supportedLanguages: [String],
            engine: TranslationEngineDecision, transcript: Transcript = .none, setting: SettingContext? = nil
        ) {
            self.originalLanguage = originalLanguage
            self.displayedLanguage = displayedLanguage
            self.availableLanguages = availableLanguages
            self.requests = requests
            self.interfaceLanguage = interfaceLanguage
            self.profileLanguages = profileLanguages
            self.supportedLanguages = supportedLanguages
            self.engine = engine
            self.transcript = transcript
            self.setting = setting
        }
    }

    /// `nil` : rien à régler d'ici (hôte sans contexte, session anonyme, interrupteur sans effet).
    public let setting: Setting?
    public let original: Row?
    public let available: [Row]
    public let running: [Row]
    /// Les échecs, puis la langue de l'interface, celles du profil : visibles d'emblée.
    public let suggested: [Row]
    /// Le reste, sous la recherche.
    public let others: [Row]
    public let privacy: TranslationPrivacyNote?
    public let refusal: TranslationEngineDecision.Refusal?
    public let canTranscribe: Bool
    public let canReport: Bool

    public init(_ input: Input) {
        setting = Self.resolveSetting(input)
        let mayRequest = input.engine.mayRequest
        var taken = Self.keys(input.originalLanguage.map { [$0] } ?? [])

        available = Self.claim(input.availableLanguages, &taken).map { language in
            let partial = input.request(for: language).flatMap { $0.state == .partial ? $0 : nil }
            return Row(
                language: language, state: .available, isDisplayed: Self.isSame(language, input.displayedLanguage),
                failure: partial?.failure, canRetry: partial.map { mayRequest && $0.canRetry } ?? false
            )
        }
        running = Self.claim(input.requests.filter { !$0.state.isSettled }.map(\.targetLanguage), &taken).map { language in
            let stage = input.request(for: language)?.stages.first { $0.state == .running }
            return Row(language: language, state: .running, progress: stage?.progress, stage: stage?.kind)
        }
        let failed = Self.claim(input.requests.filter { $0.state == .failed }.map(\.targetLanguage), &taken).map { language in
            let request = input.request(for: language)
            return Row(language: language, state: .failed, failure: request?.failure, canRetry: mayRequest && (request?.canRetry ?? false))
        }
        let supported = Self.keys(input.supportedLanguages)
        let offerable: ([String]) -> [String] = { languages in
            mayRequest ? languages.filter { supported.contains(MeeshyUser.normalizeLanguageForDedup($0)) } : []
        }
        suggested = failed + Self.claim(offerable([input.interfaceLanguage] + input.profileLanguages), &taken).map { Row(language: $0, state: .offered) }
        others = Self.claim(offerable(input.supportedLanguages), &taken).map { Row(language: $0, state: .offered) }

        let showsTranslation = available.contains(where: \.isDisplayed)
        original = input.originalLanguage == nil && available.isEmpty
            ? nil
            : Row(language: input.originalLanguage ?? "", state: .original, isDisplayed: !showsTranslation)
        switch input.engine {
        case .device: (privacy, refusal) = (.onDevice, nil)
        case .meeshy: (privacy, refusal) = (.meeshyServer, nil)
        case .available: (privacy, refusal) = (nil, nil)
        case .none(let reason): (privacy, refusal) = (nil, reason)
        }
        canTranscribe = mayRequest && (input.transcript == .absent || input.transcript == .failed)
        canReport = showsTranslation
    }

    /// Pas de rangée sans compte pour tenir le réglage, ni quand l'interrupteur n'aurait aucun effet.
    /// Une rangée ALLUMÉE reste toujours, pour qu'on puisse l'éteindre ; être hors ligne ne la retire
    /// pas ; celle du compte agit ailleurs que sur ce contenu, et reste.
    private static func resolveSetting(_ input: Input) -> Setting? {
        switch input.setting {
        case nil:
            return nil
        case .account(let accountDisplay, let hasAccount):
            guard hasAccount else { return nil }
            let isOn = translatesByDefault(conversationDisplay: .unset, accountDisplay: accountDisplay)
            return .account(isOn: isOn, language: input.interfaceLanguage, writes: isOn ? "original" : "translated")
        case .conversation(let conversationDisplay, let accountDisplay, let hasAccount):
            guard hasAccount else { return nil }
            let isOn = translatesByDefault(conversationDisplay: conversationDisplay, accountDisplay: accountDisplay)
            if !isOn, input.engine.translatesNothingHere { return nil }
            let inherited = translatesByDefault(conversationDisplay: .unset, accountDisplay: accountDisplay)
            let explicit = isOn ? "original" : "translated"
            return .conversation(isOn: isOn, writes: inherited == isOn ? explicit : "inherit")
        }
    }

    private static func translatesByDefault(conversationDisplay: TranslationDisplay.Setting, accountDisplay: TranslationDisplay.Setting) -> Bool {
        TranslationDisplay.mode(conversationDisplay: conversationDisplay, accountDisplay: accountDisplay).mode == .translated
    }

    private static func keys(_ languages: [String]) -> Set<String> {
        Set(languages.map(MeeshyUser.normalizeLanguageForDedup))
    }

    /// Garde, dans l'ordre, les langues que rien n'a encore prises, et les prend.
    private static func claim(_ languages: [String], _ taken: inout Set<String>) -> [String] {
        languages.filter { language in
            let key = MeeshyUser.normalizeLanguageForDedup(language)
            return !key.isEmpty && taken.insert(key).inserted
        }
    }

    fileprivate static func isSame(_ language: String, _ other: String?) -> Bool {
        guard let other else { return false }
        return MeeshyUser.normalizeLanguageForDedup(language) == MeeshyUser.normalizeLanguageForDedup(other)
    }
}

private extension TranslationSheetLaw.Input {
    func request(for language: String) -> TranslationSheetLaw.Request? {
        requests.first { TranslationSheetLaw.isSame($0.targetLanguage, language) }
    }
}

private extension TranslationSheetLaw.Request {
    var canRetry: Bool { failure?.isFinal != true }
}

private extension TranslationEngineDecision {
    /// Chiffré de bout en bout, sans appareil capable : rien ne traduira ici, quel que soit le réglage.
    var translatesNothingHere: Bool {
        if case .none(.encrypted) = self { return true }
        return false
    }
}
