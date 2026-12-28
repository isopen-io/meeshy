package me.meeshy.app.stories

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import me.meeshy.app.feed.SocialTexts
import me.meeshy.app.feed.SocialTranslationRow
import me.meeshy.app.feed.SocialTranslations
import me.meeshy.app.feed.versionOf
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.StoryComment
import me.meeshy.sdk.model.StoryCommentStatus
import me.meeshy.sdk.model.StoryDerivedContent
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationRequest

/**
 * Ce qu'une story dit, lu d'un bloc : ses textes de scène, puis sa légende quand elle en a une à elle. Une langue n'y est
 * que lorsque TOUS ses textes l'ont, comme au serveur : un texte resté seul en langue d'origine n'est pas une story traduite.
 */
internal object StoryTexts {

    private data class Piece(val text: String, val language: String?, val versions: Map<String, String>) {
        private fun keyOf(code: String) = LanguageCodeNormalizer.normalizeForDedup(code)

        fun textIn(language: String): String? =
            versions.entries.firstOrNull { keyOf(it.key) == keyOf(language) && it.value.isNotBlank() }?.value
                ?: text.takeIf { this.language != null && keyOf(this.language) == keyOf(language) }
    }

    fun of(item: StoryItem): TranslatableContent? {
        val pieces = pieces(item)
        if (pieces.isEmpty()) return null
        val original = item.originalLanguage?.takeIf { it.isNotBlank() } ?: pieces.firstNotNullOfOrNull { it.language }
        val versions = pieces.flatMap { it.versions.keys }.distinctBy(LanguageCodeNormalizer::normalizeForDedup).mapNotNull { language ->
            val texts = pieces.mapNotNull { it.textIn(language) }
            (language to texts.joinToString("\n")).takeIf { texts.size == pieces.size }
        }
        return TranslatableContent.of(
            target = TranslationRequest.Target(TranslationRequest.Kind.STORY_TEXT, item.id),
            place = TranslationPlace.Story(item.id),
            kind = ContentKind.STORY,
            text = pieces.joinToString("\n") { it.text },
            originalLanguage = original,
            translations = versions.toMap(),
        )
    }

    /** Un commentaire de story et ses voix : il se lit dans SA langue choisie, jamais dans celle de la story. */
    fun of(comment: StoryComment, storyId: String, mediaBaseUrl: String?): SocialTexts? = SocialTexts.of(
        TranslatableContent.of(
            target = TranslationRequest.Target(TranslationRequest.Kind.COMMENT, comment.id),
            place = TranslationPlace.Story(storyId, comment.id),
            kind = ContentKind.COMMENT,
            text = comment.originalContent,
            originalLanguage = comment.originalLanguage,
            translations = comment.translations.orEmpty().mapValues { it.value.text },
            isProtected = MessageEffectFlags.hasLifecycle(comment.effectFlags?.toLong() ?: 0L),
            isRequestable = comment.status == StoryCommentStatus.Sent,
        ),
        comment.media,
        mediaBaseUrl,
    )

    private fun pieces(item: StoryItem): List<Piece> {
        val scene = item.storyEffects?.textObjects.orEmpty().filter { it.text.isNotBlank() }
        val caption = item.content?.takeUnless { it.isBlank() || StoryDerivedContent.isDerivedIndex(it, scene.map { text -> text.text }) }
        return scene.map { Piece(it.text, it.sourceLanguage ?: item.originalLanguage, it.translations.orEmpty()) } +
            listOfNotNull(caption?.let { Piece(it, item.originalLanguage, item.translations.orEmpty().associate { v -> v.language to v.content }) })
    }
}

/** Le texte de ce commentaire dans la version lue. */
internal fun StoryComment.readText(row: SocialTranslationRow?): String =
    row?.versionOf(TranslationRequest.Kind.COMMENT, id)?.text ?: originalContent

/** La version lue de la story à l'écran : le lecteur y prend sa langue, et relit la story qu'une version a manquée. */
internal class StoryTranslation(private val translations: SocialTranslations?) {

    private val mutableContent = MutableStateFlow<TranslatableContent?>(null)

    /** Les textes de la story à l'écran ; `null` : elle ne dit rien. */
    val content: StateFlow<TranslatableContent?> = mutableContent

    fun show(item: StoryItem?) {
        mutableContent.value = item?.let(StoryTexts::of)
    }

    /** La langue que la personne a choisie pour cette story ; `null` : ses réglages décident, texte par texte. */
    fun override(item: StoryItem?): String? {
        val view = item?.let(StoryTexts::of)?.let { translations?.view(it) } ?: return null
        return if (view.isChosen) view.language ?: StoryLanguageOverride.ORIGINAL else null
    }

    /** [onChange] : ce que la story montre a pu changer. [reread] : une version conclue n'est pas arrivée jusqu'ici. */
    @OptIn(ExperimentalCoroutinesApi::class)
    suspend fun follow(reread: suspend (String) -> Unit, onChange: () -> Unit) {
        val translations = translations ?: return
        content.flatMapLatest { texts ->
            texts?.let { translations.views(it).map { view -> texts.target.id to view.missing } } ?: emptyFlow()
        }.onEach { onChange() }.distinctUntilChanged().collectLatest { (id, language) ->
            if (language == null) return@collectLatest
            delay(SocialTranslations.ARRIVAL_GRACE_MILLIS)
            reread(id)
        }
    }
}
