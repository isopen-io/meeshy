import MeeshySDK
import MeeshyUI
import SwiftUI

/// **La langue dans laquelle un contenu se lit à voix haute** (#26430, loi 8) : celle de ce qui est affiché, l'origine
/// en original, la langue servie en traduction. Sans elle, VoiceOver lit l'arabe ou le japonais avec la voix du système.
///
/// Elle ne porte que sur le texte du contenu : le reste d'un libellé garde la langue de l'interface. Un libellé la reçoit
/// par l'attribut `languageIdentifier` du texte ; un texte posé seul, par la locale de son environnement
/// (`SpokenLanguage`), la voie que SwiftUI lit pour un `Text`.
nonisolated struct SpokenVersion: Equatable, Sendable {
    /// La langue affichée ; `nil` : inconnue, rien n'est dit.
    let language: String?
    let originalLanguage: String?

    init(language: String? = nil, originalLanguage: String? = nil) {
        let original = Self.identifier(originalLanguage)
        self.language = Self.identifier(language) ?? original
        self.originalLanguage = original
    }

    /// Le contenu seul.
    func text(_ content: String) -> AttributedString {
        var spoken = AttributedString(content)
        spoken.languageIdentifier = language
        return spoken
    }

    /// Une phrase de l'interface qui cite le contenu : lui seul prend sa langue.
    func phrase(_ phrase: String, quoting content: String) -> AttributedString {
        var spoken = AttributedString(phrase)
        guard let language, !content.isEmpty, let quoted = spoken.range(of: content, options: .backwards) else { return spoken }
        spoken[quoted].languageIdentifier = language
        return spoken
    }

    /// La locale de lecture d'un texte ; celle de l'environnement quand la langue est inconnue ou déjà la sienne.
    static func locale(for language: String?, in current: Locale) -> Locale {
        guard let language = identifier(language), !isInterface(language, of: current) else { return current }
        return Locale(identifier: language)
    }

    private static func isInterface(_ language: String, of locale: Locale) -> Bool {
        locale.language.languageCode.map { MeeshyUser.isSameLanguage(language, $0.identifier) } ?? false
    }

    private static func identifier(_ code: String?) -> String? {
        guard let code = code?.trimmingCharacters(in: .whitespacesAndNewlines), !code.isEmpty, code.lowercased() != "und" else { return nil }
        return code
    }
}

// MARK: - Ce que la bulle dit de sa langue

extension SpokenVersion {
    /// « en espagnol » pour un original, « traduit de l'espagnol » pour une traduction ; `nil` quand l'original est déjà
    /// dans la langue de l'interface. Les mots sont ceux de la marque (K51).
    @MainActor
    func provenance(locale: Locale = .current) -> String? {
        guard let language, let originalLanguage else { return nil }
        guard MeeshyUser.isSameLanguage(language, originalLanguage) else {
            let source = TranslationLanguagePhrase.phrase(code: originalLanguage, role: .source, locale: locale)
            let mention = MeeshyTranslationMarkWords.mention(mode: .translated, languageName: source, locale: locale)
            return mention.prefix(1).lowercased(with: locale) + mention.dropFirst()
        }
        guard !Self.isInterface(language, of: locale) else { return nil }
        return TranslationLanguagePhrase.phrase(code: language, role: .original, locale: locale)
    }

    /// Le texte d'une publication repartagée, dans sa carte.
    @MainActor
    func repostLabel(_ content: String) -> Text {
        Text(phrase(String(format: String(localized: "a11y.post.repost_content", defaultValue: "Contenu repartagé : %@", bundle: .main), content),
                    quoting: content))
    }

    /// « en espagnol : ¿Quedamos a las 7? » : la mention dans la langue de l'interface, le texte dans la sienne.
    @MainActor
    func introduced(_ content: String, locale: Locale = .current) -> AttributedString {
        guard !content.isEmpty, let mention = provenance(locale: locale) else { return text(content) }
        return AttributedString("\(mention) : ") + text(content)
    }
}

// MARK: - Les textes déjà résolus

nonisolated extension SpokenVersion {
    /// La version d'un texte que son modèle a déjà choisie : la langue dont la traduction est CE texte, sinon l'original.
    init(served text: String?, among versions: [String: String]?, originalLanguage: String?) {
        let served = text.flatMap { text in versions?.keys.sorted().first { versions?[$0] == text } }
        self.init(language: served, originalLanguage: originalLanguage)
    }

    init(repost: RepostContent) {
        self.init(served: repost.translatedContent, among: repost.translations?.mapValues(\.text), originalLanguage: repost.originalLanguage)
    }

    init(comment: FeedComment) {
        self.init(served: comment.translatedContent, among: comment.translations?.mapValues(\.text), originalLanguage: comment.originalLanguage)
    }

    /// Un texte posé sur la scène d'une story, dans la version que le lecteur y voit (`StoryTextObject.resolvedText`).
    init(textObject: StoryTextObject, preferredLanguages: [String]) {
        self.init(
            language: PrismTranslationResolver.resolve(
                originalLanguage: textObject.sourceLanguage, translations: textObject.translations ?? [:], preferredLanguages: preferredLanguages
            )?.language,
            originalLanguage: textObject.sourceLanguage
        )
    }

    /// La légende d'une story (`StoryItem.resolvedContent`).
    init(story: StoryItem, preferredLanguages: [String]) {
        self.init(
            served: story.resolvedContent(preferredLanguages: preferredLanguages),
            among: story.translations.map { Dictionary($0.map { ($0.language, $0.content) }, uniquingKeysWith: { _, latest in latest }) },
            originalLanguage: story.originalLanguage
        )
    }
}

/// Un libellé dit segment par segment, chacun gardant sa langue de lecture.
nonisolated struct SpokenLabel {
    private var segments: [AttributedString] = []

    mutating func append(_ segment: String) {
        segments.append(AttributedString(segment))
    }

    mutating func append(_ segment: AttributedString) {
        segments.append(segment)
    }

    mutating func append(contentsOf others: [String]) {
        segments.append(contentsOf: others.map { AttributedString($0) })
    }

    var text: AttributedString {
        segments.dropFirst().reduce(segments.first ?? AttributedString()) { $0 + AttributedString(", ") + $1 }
    }
}

/// À poser sur le texte d'un contenu, et sur lui seul : ce qui l'entoure garde la langue de l'interface.
struct SpokenLanguage: ViewModifier {
    let language: String?

    init(_ language: String?) {
        self.language = language
    }

    func body(content: Content) -> some View {
        content.transformEnvironment(\.locale) { $0 = SpokenVersion.locale(for: language, in: $0) }
    }
}
