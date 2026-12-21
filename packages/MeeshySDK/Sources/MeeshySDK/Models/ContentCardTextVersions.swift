import Foundation

extension ContentCard {

    /// **Le texte que la carte montre** (#21305, retour sur la build 1994) : dans la
    /// langue choisie sur le MESSAGE qui porte la carte si le contenu l'a, sinon
    /// celui que le Prisme du lecteur a servi. La carte n'a pas de drapeaux à
    /// elle : ceux du message pilotent aussi sa description.
    public func shownText(in chosenLanguage: String?) -> String? {
        chosenLanguage.flatMap(textVersions.text(in:)) ?? text
    }

    /// **Les versions du texte d'une carte** (#21306) : l'original, ses
    /// traductions, et la langue que le Prisme du lecteur a servie. Rien n'est
    /// re-résolu ici : `servedLanguage` se LIT sur le texte que la descente a
    /// déjà élu (`APIPost.resolveTranslation`).
    public struct TextVersions: Equatable, Sendable {
        public let originalLanguage: String?
        public let original: String?
        /// Langue (en minuscules) → texte traduit non vide.
        public let translations: [String: String]
        public let servedLanguage: String?

        public init(originalLanguage: String?, original: String?, translations: [String: String], servedLanguage: String?) {
            self.originalLanguage = originalLanguage
            self.original = original
            self.translations = translations
            self.servedLanguage = servedLanguage
        }

        init(shown: ShownContent, servedText: String?) {
            self.init(content: shown.content, originalLanguage: shown.originalLanguage,
                      translationTexts: (shown.translations ?? [:]).mapValues(\.text), servedText: servedText)
        }

        /// Les versions d'un texte, lues sur l'original, sa langue et ses traductions `langue → texte` — que le
        /// contenu vienne de la réponse de l'API ou du cache du fil (#19365).
        init(content: String?, originalLanguage rawOriginalLanguage: String?, translationTexts: [String: String],
             servedText: String?) {
            let original = ContentCard.nonBlank(content)
            let translations = translationTexts.reduce(into: [String: String]()) { result, entry in
                guard let text = ContentCard.nonBlank(entry.value) else { return }
                result[entry.key.lowercased()] = text
            }
            let originalLanguage = rawOriginalLanguage?.lowercased()
            let served = servedText.flatMap { text in
                text == original ? originalLanguage : translations.first { $0.value == text }?.key
            }
            self.init(originalLanguage: originalLanguage, original: original, translations: translations,
                      servedLanguage: served ?? originalLanguage)
        }

        /// Les langues traduites, triées : l'ordre ne dépend jamais du dictionnaire.
        public var languages: [String] { translations.keys.sorted() }

        /// Le texte d'une langue : l'original pour sa langue, sinon sa traduction.
        public func text(in language: String) -> String? {
            let code = language.lowercased()
            if code == originalLanguage { return original }
            return translations[code]
        }
    }
}
