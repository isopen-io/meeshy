import Combine
import Foundation
import MeeshySDK

/// Provides the user's resolved content language without coupling consumers
/// to `AuthManager.shared`. Allows tests to inject deterministic values
/// instead of fighting singleton state pollution.
///
/// The default production implementation `AuthManagerLanguageProvider` reads
/// the reader's strict prism (`ReaderPrism.resolve(for:)`) exactly once
/// per call so updates to the authenticated user are picked up automatically.
///
/// Usage in ViewModels:
/// ```
/// init(languageProvider: LanguageProviding = AuthManagerLanguageProvider()) { ... }
///
/// var preferredLanguages: [String] { languageProvider.preferredLanguages }
/// var userLanguage: String { preferredLanguages.first ?? "en" }
/// ```
@MainActor
protocol LanguageProviding {
    var preferredLanguages: [String] { get }
}

/// Default implementation that defers to the live `AuthManager` singleton.
/// Reads the reader's strict prism (`ReaderPrism.resolve(for:)`) once per call so
/// that updates to the authenticated user are picked up automatically.
@MainActor
struct AuthManagerLanguageProvider: LanguageProviding {
    var preferredLanguages: [String] {
        ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post)
    }
}

/// Ce qu'un fil affiche a pu changer de langue : le profil, le réglage de traduction automatique, ou une paire
/// ouverte par le serveur (#26314). Émet sur le fil principal, jamais à l'abonnement.
@MainActor
enum DisplayedLanguagesChange {
    static func publisher() -> AnyPublisher<Void, Never> {
        let profile = AuthManager.shared.currentUserPublisher
            .removeDuplicates { old, new in
                old?.systemLanguage == new?.systemLanguage
                && old?.regionalLanguage == new?.regionalLanguage
                && old?.customDestinationLanguage == new?.customDestinationLanguage
            }
            .dropFirst()
            .map { _ in () }
        let display = NotificationCenter.default.publisher(for: TranslationDisplayStore.didChange)
            .receive(on: DispatchQueue.main)
            .map { _ in () }
        return profile.merge(with: display).eraseToAnyPublisher()
    }
}

/// **La langue que le détail d'un post AFFICHE** (#9857) — la descente STRICTE du prisme du lecteur (`ReaderPrism`),
/// rangs 1 à 4 : la première langue servie gagne, par une traduction ou parce que le post est déjà écrit dedans ; sans
/// correspondance, l'original. Jamais l'ordre des clés d'un dictionnaire, qui change à chaque lancement.
nonisolated enum PostDisplayLanguage {
    static func code(originalLanguage: String?, translations: [String: PostTranslation]?, prism: [String]) -> String? {
        let servie = PrismTranslationResolver.resolve(
            originalLanguage: originalLanguage,
            translations: (translations ?? [:]).mapValues(\.text),
            preferredLanguages: prism
        )
        return (servie?.language ?? originalLanguage)?.lowercased()
    }
}
