import Foundation

/// **Les langues qu'une fenêtre de messages DEMANDE (`?languages=`, #26651).**
///
/// Tout ce que la personne sait lire, plus la langue de l'interface — la cible de « Voir en … ». Ce n'est pas ce
/// qu'un écran affiche sans geste (`displayed`, vide par défaut) : une fenêtre filtrée sur l'affichage ne
/// transporterait aucune traduction. Une autre langue se demande au toucher, comme avant.
public extension ReaderPrism {

    /// Les langues du compte courant ; `nil` n'arrive que sans aucune langue connue, et la fenêtre part sans filtre.
    @MainActor
    static func requestedLanguages() -> [String]? {
        requested(
            readerLanguages: resolve(for: AuthManager.shared.currentUser),
            interfaceLanguage: AppGroupInterfaceLanguageStore().publishedCode
        )
    }

    /// La liste elle-même, pure : codes canoniques, dans l'ordre du Prisme, sans doublon. Une interface qui n'a rien
    /// publié parle français, comme le geste « Voir en … ».
    static func requested(readerLanguages: [String], interfaceLanguage: String?) -> [String]? {
        let languages = (readerLanguages + [interfaceLanguage ?? "fr"])
            .map(MeeshyUser.normalizeLanguageForDedup)
            .reduce(into: [String]()) { known, language in
                guard !language.isEmpty, !known.contains(language) else { return }
                known.append(language)
            }
        return languages.isEmpty ? nil : languages
    }
}
