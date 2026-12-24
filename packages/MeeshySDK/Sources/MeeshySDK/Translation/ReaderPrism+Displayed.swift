import Foundation

/// **La porte d'AFFICHAGE (#26314) : les langues qu'un écran montre sans geste.**
///
/// `ReaderPrism.resolve(for:)` reste entier : il dit ce que la personne sait lire,
/// donc ce qu'on lui PROPOSE. Ce qu'un écran affiche, joue ou grave descend
/// `displayed(…)` — vide par défaut, et une liste vide fait servir l'original par
/// tous les résolveurs. Miroir de `displayPrism` (`apps/web/src/lib/view/display-prism.ts`) ;
/// la loi est `TranslationDisplay` (`packages/shared/utils/translation-display.ts`).
public extension ReaderPrism {

    static func displayed(
        for user: MeeshyUser?,
        as kind: TranslationDisplay.ContentKind,
        in conversationId: String? = nil,
        store: TranslationDisplayStore = .shared,
        interfaceLanguage: @autoclosure () -> String? = AppGroupInterfaceLanguageStore().publishedCode
    ) -> [String] {
        let settings = store.settings(for: conversationId)
        guard TranslationDisplay.mode(
            conversationDisplay: settings.conversation, accountDisplay: settings.account
        ).mode != .original else { return [] }
        return displayed(
            readerLanguages: resolve(for: user), kind: kind, settings: settings, interfaceLanguage: interfaceLanguage()
        )
    }

    /// La décision elle-même, pure.
    static func displayed(
        readerLanguages: [String],
        kind: TranslationDisplay.ContentKind,
        settings: TranslationDisplayStore.Settings,
        interfaceLanguage: String?
    ) -> [String] {
        let languages = TranslationDisplay.automaticLanguages(
            interfaceLanguage: interfaceLanguage, readerLanguages: readerLanguages)
        switch TranslationDisplay.mode(conversationDisplay: settings.conversation, accountDisplay: settings.account).mode {
        case .original: return []
        case .translated: return languages
        case .rules: return bounded(languages, by: settings.rules, kind: kind)
        }
    }

    private static func bounded(
        _ languages: [String], by rules: [TranslationDisplay.DefaultRule], kind: TranslationDisplay.ContentKind
    ) -> [String] {
        let open = rules.filter { ($0.kind == nil || $0.kind == kind) && ($0.engine == nil || $0.engine == .meeshy) }
        guard !open.isEmpty else { return [] }
        return languages.map { target in
            let sources = open
                .filter { MeeshyUser.normalizeLanguageForDedup($0.target) == target }
                .map { MeeshyUser.normalizeLanguageForDedup($0.source) }
            return PrismRank.bounded(target, to: sources)
        }
    }
}
