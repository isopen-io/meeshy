import Foundation

/// **Un texte de publication, de réel, de commentaire ou de légende qu'une personne peut lire dans une autre langue
/// (#26315).** L'écran ne garde que la langue choisie ; ce type dit la version à montrer, l'action à proposer et ce que
/// la feuille liste. Aucun écran ne refait cette descente. Miroir de `packages/shared/utils/translatable-content.ts`, qui
/// fait foi (vecteurs `translatable-content.vectors.json`).
public struct TranslatableContent: Equatable, Sendable {
    public var target: TranslationRequest.Target
    public var place: TranslationRequestLedger.Place
    public var kind: TranslationDisplay.ContentKind
    public var text: String
    public var originalLanguage: String?
    /// Les versions déjà là : langue → texte.
    public var translations: [String: String]
    /// Éphémère, à vue unique ou flouté : aucun moteur ne le lit, et une version gardée ne se propose pas.
    public var isProtected: Bool
    /// Le serveur sait en produire une version à la demande. Faux : seules les versions déjà là se proposent.
    public var isRequestable: Bool

    public init(
        target: TranslationRequest.Target, place: TranslationRequestLedger.Place, kind: TranslationDisplay.ContentKind,
        text: String, originalLanguage: String?, translations: [String: String], isProtected: Bool = false, isRequestable: Bool = true
    ) {
        self.target = target
        self.place = place
        self.kind = kind
        self.text = text
        self.originalLanguage = originalLanguage
        self.translations = isProtected ? [:] : Self.readable(translations)
        self.isProtected = isProtected
        self.isRequestable = isRequestable
    }

    public var hasText: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Ce contenu et les versions arrivées depuis qu'il est à l'écran.
    public func adding(_ arrived: [String: String]) -> TranslatableContent {
        guard !arrived.isEmpty, !isProtected else { return self }
        var copy = self
        copy.translations.merge(Self.readable(arrived)) { _, latest in latest }
        return copy
    }

    /// La version à montrer ; `nil` : l'original. Le choix fait sur CE contenu passe avant la descente automatique, et
    /// une version encore en route laisse l'original en place.
    /// - Parameter automatic: les langues que les réglages traduisent d'eux-mêmes, vide par défaut.
    public func displayedLanguage(chosen: String?, offer: TranslationOffer, automatic: [String]) -> String? {
        guard let standing = offer.standingChoice(chosen, originalLanguage: originalLanguage, languages: Array(translations.keys)) else {
            return automaticLanguage(automatic)
        }
        return isOriginal(standing) ? nil : servedKey(standing)
    }

    /// La descente seule, sans choix : la première langue servie, l'original concourant à son rang.
    public func automaticLanguage(_ languages: [String]) -> String? {
        PrismTranslationResolver.resolve(
            originalLanguage: originalLanguage, translations: translations, preferredLanguages: languages
        )?.language
    }

    public func text(in language: String?) -> String {
        language.flatMap(servedKey).flatMap { translations[$0] } ?? text
    }

    public func action(chosen: String?, offer: TranslationOffer) -> TranslationAction {
        guard hasText else { return .none }
        return offer.action(kind: kind, originalLanguage: originalLanguage, languages: translations.keys.sorted(), chosen: chosen)
    }

    /// La langue choisie manque : il faut la demander.
    public func isMissing(_ language: String) -> Bool {
        !isOriginal(language) && servedKey(language) == nil
    }

    /// Une version vide n'en est pas une.
    private static func readable(_ versions: [String: String]) -> [String: String] {
        versions.filter { !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private func isOriginal(_ language: String) -> Bool {
        originalLanguage.map { MeeshyUser.isSameLanguage(language, $0) } ?? false
    }

    private func servedKey(_ language: String) -> String? {
        translations.keys.sorted().first { MeeshyUser.isSameLanguage($0, language) }
    }
}

// MARK: - Les contenus du fil

public extension TranslatableContent {
    init(post: FeedPost) {
        self.init(
            target: .init(kind: .post, id: post.id), place: .post(postId: post.id, commentId: nil), kind: .post,
            text: post.content, originalLanguage: post.originalLanguage, translations: (post.translations ?? [:]).mapValues(\.text)
        )
    }

    /// Le contenu repartagé se traduit pour lui-même : ses versions ne sont pas celles du post qui le porte.
    init(repost: RepostContent) {
        self.init(
            target: .init(kind: .post, id: repost.id), place: .post(postId: repost.id, commentId: nil), kind: .post,
            text: repost.content, originalLanguage: repost.originalLanguage, translations: (repost.translations ?? [:]).mapValues(\.text)
        )
    }

    init(comment: FeedComment, postId: String) {
        self.init(comment: comment, in: .post(postId: postId, commentId: comment.id))
    }

    /// Un commentaire se traduit de même sous une publication ou sous une story ; seul l'endroit où il se lit change.
    init(comment: FeedComment, in place: TranslationRequestLedger.Place) {
        self.init(
            target: .init(kind: .comment, id: comment.id), place: place, kind: .comment,
            text: comment.content, originalLanguage: comment.originalLanguage,
            translations: (comment.translations ?? [:]).mapValues(\.text),
            isProtected: !comment.effects.flags.isDisjoint(with: .lifecycleMask)
        )
    }

    /// La légende propre d'un média : ses versions à elle, jamais celles du texte qui la porte (#6280).
    init?(captionOf media: FeedMedia, in place: TranslationRequestLedger.Place) {
        guard let caption = media.caption, !caption.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        self.init(
            target: .init(kind: .mediaCaption, id: media.id), place: place, kind: .caption,
            text: caption, originalLanguage: media.captionLanguage, translations: media.captionTranslations ?? [:]
        )
    }

    /// Une voix : chaque version y est une PISTE, `text` en rend l'adresse.
    init(
        voice target: TranslationRequest.Target, url: String, spokenLanguage: String?, tracks: [MessageTranslatedAudio],
        in place: TranslationRequestLedger.Place, isRequestable: Bool
    ) {
        self.init(
            target: target, place: place, kind: .voice, text: url, originalLanguage: spokenLanguage,
            translations: Dictionary(tracks.map { ($0.targetLanguage, $0.url) }, uniquingKeysWith: { first, _ in first }),
            isRequestable: isRequestable
        )
    }

    /// La voix d'une publication : ses pistes arrivent avec elle, elles ne se demandent pas encore.
    /// - Parameter carrierLanguage: la langue du contenu porteur, quand la transcription n'est pas encore revenue.
    init(voiceOf media: FeedMedia, carrierLanguage: String?, in place: TranslationRequestLedger.Place) {
        self.init(
            voice: .init(kind: .postMedia, id: media.id), url: media.url ?? media.id,
            spokenLanguage: media.transcription?.language ?? carrierLanguage, tracks: media.translatedAudios,
            in: place, isRequestable: false
        )
    }
}
