import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

extension FeedPostCard {
    // MARK: - Prisme Linguistique

    /// Language code the main text is currently showing. Defaults to the
    /// deterministic Prisme resolution (`FeedPost.resolvedLanguageCode`,
    /// same algorithm as `resolved()`/`displayContent`) — NEVER
    /// `translations.keys.first` (non-deterministic dictionary order, the
    /// root cause of a FR post rendering as EN for a francophone). A manual
    /// flag tap (`activeDisplayLangCode`) always overrides the auto-resolution.
    var currentDisplayLangCode: String {
        activeDisplayLangCode
            ?? post.resolvedLanguageCode(preferredLanguages: ReaderPrism.resolve(for: AuthManager.shared.currentUser))
            ?? "fr"
    }

    /// Post « position seule » : aucun média visuel, aucun repost — la carte
    /// devient le visuel principal et le texte part en overlay dessus.
    var isLocationOnlyPost: Bool {
        post.location != nil && !post.hasMedia && post.repost == nil
    }

    var effectiveContent: String {
        if let active = activeDisplayLangCode {
            if active == post.originalLanguage?.lowercased() { return post.content }
            if let translation = post.translations?.first(where: { $0.key.lowercased() == active })?.value {
                return translation.text
            }
        }
        // No manual override — `post.displayContent` already carries the
        // correctly Prisme-resolved translation (set by `toFeedPost`/`resolved()`
        // upstream in the ViewModel), so it's the correct default.
        return post.displayContent
    }

    var secondaryContent: String? {
        guard let code = secondaryLangCode else { return nil }
        if code == post.originalLanguage?.lowercased() { return post.content }
        return post.translations?.first(where: { $0.key.lowercased() == code })?.value.text
    }

    func buildAvailableFlags() -> [String] {
        Self.availableFlags(
            originalLanguage: post.originalLanguage,
            translationKeys: post.translations.map { Array($0.keys) } ?? [],
            preferredLanguages: ReaderPrism.resolve(for: AuthManager.shared.currentUser),
            activeLanguage: currentDisplayLangCode
        )
    }

    /// Drapeaux de langue disponibles : original d'abord, puis les langues
    /// préférées de l'utilisateur (dans l'ordre de préférence) qui ont une
    /// traduction, dédupliquées, en excluant la langue actuellement affichée.
    /// Toutes en lowercase. Pré-calcule l'ensemble lowercase des clés traduites
    /// (O(keys)) pour des tests d'appartenance O(1) au lieu d'un `contains(where:)`
    /// par langue préférée — l'ancien code était O(langs × keys) par rendu.
    static func availableFlags(
        originalLanguage: String?,
        translationKeys: [String],
        preferredLanguages: [String],
        activeLanguage: String
    ) -> [String] {
        guard let origLang = originalLanguage?.lowercased() else { return [] }
        let translated = Set(translationKeys.map { $0.lowercased() })
        var all: [String] = [origLang]
        var seen: Set<String> = [origLang]
        for lang in preferredLanguages {
            let l = lang.lowercased()
            if !seen.contains(l), translated.contains(l) {
                all.append(l)
                seen.insert(l)
            }
        }
        return all.filter { $0 != activeLanguage }
    }

    /// Le retour haptique appartient à `LanguageFlagChip` — seul appelant de
    /// cette méthode — et non aux trois sorties de sa logique : une puce qui
    /// vibre à l'appui, toujours, quel que soit ce que l'appui déclenche.
    func handleFlagTap(_ code: String) {
        let isOriginal = code == post.originalLanguage?.lowercased()
        let hasContent = isOriginal || post.translations?.keys.contains(where: { $0.lowercased() == code }) == true

        if !hasContent {
            onSelectLanguage?(post.id, code)
            return
        }

        if isOriginal {
            withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
                activeDisplayLangCode = code
                secondaryLangCode = nil
            }
        } else {
            let isShowing = secondaryLangCode == code
            withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
                secondaryLangCode = isShowing ? nil : code
            }
        }
    }
}
