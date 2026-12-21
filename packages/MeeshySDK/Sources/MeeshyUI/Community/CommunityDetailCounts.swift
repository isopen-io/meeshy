import Foundation

/// Les compteurs du détail d'une communauté, dans les chiffres et l'abrégé de la langue du lecteur (#21899).
/// `"\(count)"` et `String(format:)` sans locale rendaient des chiffres latins partout, arabe compris.
enum CommunityDetailCounts {

    /// Membres, conversations : l'abrégé partagé (`CompactCountLabel`, CLDR).
    nonisolated static func statValue(_ count: Int, locale: Locale = .current) -> String {
        CompactCountLabel.text(count, locale: locale)
    }

    /// « N en ligne » — un agrégat sans identité (#18014), le nombre dans les chiffres de la langue.
    @MainActor
    static func onlineText(_ count: Int, locale: Locale = .current) -> String {
        String(
            format: String(localized: "community.online", defaultValue: "%lld online", bundle: .module),
            locale: locale,
            count
        )
    }
}
