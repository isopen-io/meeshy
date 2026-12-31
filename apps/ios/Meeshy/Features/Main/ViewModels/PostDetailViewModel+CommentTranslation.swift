import Foundation
import MeeshySDK

extension PostDetailViewModel {
    // MARK: - Translation Resolution

    // `nonisolated`: pure Prisme resolver (params in, String? out — no actor
    // state). Lets the comment/reply maps run it from a detached task.
    nonisolated static func resolveCommentTranslation(
        translations: [String: APIPostTranslationEntry]?,
        originalLanguage: String?,
        preferredLanguages: [String]
    ) -> String? {
        guard let translations, !translations.isEmpty else { return nil }
        return PrismTranslationResolver.resolve(
            originalLanguage: originalLanguage,
            translations: translations.mapValues(\.text),
            preferredLanguages: preferredLanguages
        )?.text
    }
}
