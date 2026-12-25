import Foundation

/// **Ce qu'un écran propose sous un contenu : « Voir en français », « Voir l'original », ou rien (#26314).**
///
/// Miroir de `contentTranslationAction` (`apps/web/src/lib/view/message-translation.ts`). L'écran dit une fois ce que la
/// personne lit, ses réglages et ce qu'il a le droit de demander ; chaque contenu n'y ajoute que ses langues, la version
/// qu'on y a choisie et ce que l'appareil sait de ses demandes : la loi dit alors ce qui court, attend le réseau, a échoué
/// ou n'aboutira pas (#26426).
public struct TranslationOffer: Equatable, Sendable {
    public var settings: TranslationDisplayStore.Settings
    public var interfaceLanguage: String
    public var readerLanguages: [String]
    /// Un moteur a le droit de traduire ce contenu, et sait le faire.
    public var canRequest: Bool
    /// Les langues demandées pour ce contenu, pas encore arrivées, quand l'hôte n'a pas les entrées du registre.
    public var runningLanguages: [String]
    /// Les entrées du registre pour ce contenu, dans sa version courante. L'offre les remet telles quelles à la loi.
    public var requests: [TranslationRequestLedger.Entry]
    /// Le réseau de l'appareil : une demande gardée hors ligne se dit en attente, pas en cours.
    public var isOnline: Bool

    public init(
        settings: TranslationDisplayStore.Settings, interfaceLanguage: String, readerLanguages: [String],
        canRequest: Bool = false, runningLanguages: [String] = [],
        requests: [TranslationRequestLedger.Entry] = [], isOnline: Bool = true
    ) {
        self.settings = settings
        self.interfaceLanguage = interfaceLanguage
        self.readerLanguages = readerLanguages
        self.canRequest = canRequest
        self.runningLanguages = runningLanguages
        self.requests = requests
        self.isOnline = isOnline
    }

    /// - Parameter chosen: la langue choisie sur CE contenu ; la langue d'origine y vaut « l'original ».
    public func action(
        kind: TranslationDisplay.ContentKind, originalLanguage: String?, languages: [String], chosen: String?
    ) -> TranslationAction {
        let choice = chosen.flatMap { self.choice($0, originalLanguage: originalLanguage, languages: languages) }
        let action = TranslationAction.resolve(
            TranslationDisplay.Input(
                choice: choice, conversationDisplay: settings.conversation, accountDisplay: settings.account,
                defaultRules: settings.rules, kind: kind, originalLanguage: originalLanguage,
                translations: Dictionary(languages.map { ($0, TranslationDisplay.Stored(text: $0)) }, uniquingKeysWith: { first, _ in first }),
                interfaceLanguage: interfaceLanguage, readerLanguages: readerLanguages
            ),
            canRequest: canRequest, requests: requests, isOnline: isOnline
        )
        guard requests.isEmpty, case .translate(let language, .request, _, _) = action,
              Self.contains(runningLanguages, language) else { return action }
        return .translate(language: language, state: .pending)
    }

    /// Une langue choisie qui n'est ni là ni en route n'attend plus rien : la demande a échoué, elle se repropose.
    private func choice(_ chosen: String, originalLanguage: String?, languages: [String]) -> TranslationDisplay.Choice? {
        if let originalLanguage, Self.contains([originalLanguage], chosen) { return .original }
        return Self.contains(languages, chosen) || isUnderWay(chosen) ? .language(chosen) : nil
    }

    private func isUnderWay(_ language: String) -> Bool {
        Self.contains(runningLanguages, language)
            || Self.contains(requests.filter { !$0.request.state.isSettled }.map(\.request.targetLanguage), language)
    }

    /// La langue choisie, tant qu'elle vaut encore quelque chose : l'original, une version servie, ou une qui arrive.
    public func standingChoice(_ chosen: String?, originalLanguage: String?, languages: [String]) -> String? {
        chosen.flatMap { choice($0, originalLanguage: originalLanguage, languages: languages) == nil ? nil : $0 }
    }

    private static func contains(_ languages: [String], _ language: String) -> Bool {
        let key = MeeshyUser.normalizeLanguageForDedup(language)
        return languages.contains { MeeshyUser.normalizeLanguageForDedup($0) == key }
    }
}
