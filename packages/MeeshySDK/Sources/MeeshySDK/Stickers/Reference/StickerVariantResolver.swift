import Foundation

/// Ce que la règle du Prisme lit d'une variante : sa langue, ou `*` pour toutes.
public protocol StickerLanguageVariant {
    var lang: String { get }
}

/// **La variante servie à un lecteur (#23141)** — `resolveStickerVariant` du shared, par la règle du
/// Prisme : la première langue de son prisme que l'item sert, sinon la langue de l'expéditeur, sinon la
/// variante `*`, sinon rien. Jamais « la première variante trouvée », jamais un repli sur le français. Les
/// langues se comparent en forme canonique (`normalizeLanguageForDedup`).
public enum StickerVariantResolver {

    /// La langue de la variante d'un item dont le dessin ne dépend pas de la langue.
    public static let anyLanguage = "*"

    public static func variant<Variant: StickerLanguageVariant>(among variants: [Variant], prism: [String],
                                                                senderLang: String?) -> Variant? {
        let languages = (prism + [senderLang ?? ""]).compactMap(servable)
        for language in languages {
            if let served = variants.first(where: { $0.lang != anyLanguage && MeeshyUser.normalizeLanguageForDedup($0.lang) == language }) {
                return served
            }
        }
        return variants.first { $0.lang == anyLanguage }
    }

    /// Le prisme du lecteur est sa descente STRICTE (`ReaderPrism.resolve`), la même que celle des messages.
    public static func variant<Variant: StickerLanguageVariant>(among variants: [Variant], for reader: MeeshyUser?,
                                                                senderLang: String?, current: Locale = .current) -> Variant? {
        variant(among: variants, prism: ReaderPrism.resolve(for: reader, current: current), senderLang: senderLang)
    }

    private static func servable(_ code: String) -> String? {
        guard !code.isEmpty else { return nil }
        let language = MeeshyUser.normalizeLanguageForDedup(code)
        return language.isEmpty || language == anyLanguage ? nil : language
    }
}
