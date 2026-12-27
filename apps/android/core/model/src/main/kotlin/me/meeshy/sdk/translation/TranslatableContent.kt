package me.meeshy.sdk.translation

import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.lang.PrismRank
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.MessageEffectFlags

/**
 * **Un texte de publication, de réel, de commentaire ou de légende qu'une personne peut lire dans une autre langue
 * (#26315).** L'écran ne garde que la langue choisie ; ce type dit la version à montrer, l'action à proposer et ce qui
 * manque. Aucun écran ne refait cette descente. Miroir de `packages/shared/utils/translatable-content.ts`, qui fait foi
 * (vecteurs `translatable-content.vectors.json`).
 */
@ConsistentCopyVisibility
data class TranslatableContent private constructor(
    val target: TranslationRequest.Target,
    val place: TranslationPlace,
    val kind: TranslationDisplay.ContentKind,
    val text: String,
    val originalLanguage: String?,
    /** Les versions déjà là : langue → texte. */
    val translations: Map<String, String>,
    /** Éphémère, à vue unique ou flouté : aucun moteur ne le lit, et une version gardée ne se propose pas. */
    val isProtected: Boolean,
    /** Le serveur sait en produire une version. Faux : seules les versions déjà là se proposent. */
    val isRequestable: Boolean,
) {
    val hasText: Boolean get() = text.isNotBlank()

    /** Ce contenu et les versions arrivées depuis qu'il est à l'écran. */
    fun adding(arrived: Map<String, String>): TranslatableContent =
        if (arrived.isEmpty() || isProtected) this else copy(translations = translations + arrived.filterValues(String::isNotBlank))

    /**
     * La version à montrer ; `null` : l'original. Le choix fait sur CE contenu passe avant la descente automatique, et une
     * version encore en route laisse l'original en place. [automatic] : ce que les réglages traduisent d'eux-mêmes.
     */
    fun displayedLanguage(chosen: String?, offer: TranslationOffer, automatic: List<String>): String? {
        val language = offer.standingChoice(chosen, originalLanguage, translations.keys.toList())
            ?: PrismRank.admissible(automatic, originalLanguage).firstOrNull { isOriginal(it) || servedKey(it) != null }
        return language?.takeUnless(::isOriginal)?.let(::servedKey)
    }

    fun textIn(language: String?): String = language?.let(::servedKey)?.let(translations::get) ?: text

    fun action(chosen: String?, offer: TranslationOffer): TranslationAction =
        if (hasText) offer.action(kind, originalLanguage, translations.keys.sorted(), chosen) else TranslationAction.None

    /** La langue choisie manque : il faut la demander. */
    fun isMissing(language: String): Boolean = !isOriginal(language) && servedKey(language) == null

    private fun isOriginal(language: String): Boolean = originalLanguage != null && keyOf(language) == keyOf(originalLanguage)

    private fun servedKey(language: String): String? = translations.keys.sorted().firstOrNull { keyOf(it) == keyOf(language) }

    companion object {
        fun of(
            target: TranslationRequest.Target,
            place: TranslationPlace,
            kind: TranslationDisplay.ContentKind,
            text: String,
            originalLanguage: String?,
            translations: Map<String, String>,
            isProtected: Boolean = false,
            isRequestable: Boolean = true,
        ): TranslatableContent = TranslatableContent(
            target, place, kind, text, originalLanguage?.takeIf(String::isNotBlank),
            if (isProtected) emptyMap() else translations.filterValues(String::isNotBlank), isProtected, isRequestable,
        )

        fun of(post: ApiPost, isRequestable: Boolean = true): TranslatableContent = of(
            TranslationRequest.Target(TranslationRequest.Kind.POST, post.id), TranslationPlace.Post(post.id), TranslationDisplay.ContentKind.POST,
            post.content.orEmpty(), post.originalLanguage, post.translations.orEmpty().mapValues { it.value.text }, isRequestable = isRequestable,
        )

        /** Le contenu repartagé se traduit pour lui-même : ses versions ne sont pas celles du post qui le porte. */
        fun of(repost: ApiRepostOf): TranslatableContent = of(
            TranslationRequest.Target(TranslationRequest.Kind.POST, repost.id), TranslationPlace.Post(repost.id), TranslationDisplay.ContentKind.POST,
            repost.content.orEmpty(), repost.originalLanguage, repost.translations.orEmpty().mapValues { it.value.text },
        )

        fun of(comment: ApiPostComment, postId: String, isRequestable: Boolean = true): TranslatableContent = of(
            TranslationRequest.Target(TranslationRequest.Kind.COMMENT, comment.id), TranslationPlace.Post(postId, comment.id),
            TranslationDisplay.ContentKind.COMMENT, comment.content.orEmpty(), comment.originalLanguage,
            comment.translations.orEmpty().mapValues { it.value.text },
            isProtected = MessageEffectFlags.hasLifecycle(comment.effectFlags?.toLong() ?: 0L), isRequestable = isRequestable,
        )

        /** La légende propre d'un média : ses versions à elle, jamais celles du texte qui la porte (#6280). */
        fun ofCaption(media: ApiPostMedia, place: TranslationPlace, isRequestable: Boolean = true): TranslatableContent? =
            media.caption?.takeIf(String::isNotBlank)?.let { caption ->
                of(
                    TranslationRequest.Target(TranslationRequest.Kind.MEDIA_CAPTION, media.id), place, TranslationDisplay.ContentKind.CAPTION,
                    caption, media.captionLanguage, media.captionTranslations.orEmpty().mapValues { it.value.text }, isRequestable = isRequestable,
                )
            }

        /**
         * La voix d'une publication ou d'un commentaire : chaque version y est une PISTE, [text] en rend l'adresse. Ses pistes
         * arrivent avec elle, elles ne se demandent pas encore. [carrierLanguage] : tant que la transcription n'est pas là.
         */
        fun ofVoice(
            media: ApiPostMedia, carrierLanguage: String?, place: TranslationPlace, isProtected: Boolean = false, resolveUrl: (String) -> String = { it },
        ): TranslatableContent? =
            media.fileUrl?.takeIf(String::isNotBlank)?.takeIf { media.mimeType.orEmpty().startsWith("audio/") }?.let { url ->
                of(
                    TranslationRequest.Target(TranslationRequest.Kind.POST_MEDIA, media.id), place, TranslationDisplay.ContentKind.VOICE,
                    resolveUrl(url), media.transcription?.language?.takeIf(String::isNotBlank) ?: carrierLanguage,
                    media.translations.orEmpty().mapNotNull { (code, track) -> track.url?.takeIf(String::isNotBlank)?.let { code to resolveUrl(it) } }.toMap(),
                    isProtected = isProtected, isRequestable = false,
                )
            }

        private fun keyOf(language: String): String = LanguageCodeNormalizer.normalizeForDedup(language)
    }
}
