package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiMediaCaptionTranslationEntry
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationRequest.Kind
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Une rangée se lit d'un bloc dans la version choisie : le texte, les légendes et les voix (#26315). */
class SocialReadingTest {

    private val posted: Locale = Locale.getDefault()

    private object French : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    @Before
    fun setUp() {
        Locale.setDefault(Locale.FRENCH)
        TranslationDisplaySettings.reset()
    }

    @After
    fun tearDown() = Locale.setDefault(posted)

    private val picture = ApiPostMedia(
        id = "img", mimeType = "image/jpeg", fileUrl = "https://cdn/i.jpg", order = 0,
        caption = "Sunset", captionLanguage = "en", captionTranslations = mapOf("fr" to ApiMediaCaptionTranslationEntry(text = "Coucher de soleil")),
    )

    private val voice = ApiPostMedia(
        id = "voix", mimeType = "audio/mp4", fileUrl = "https://cdn/o.m4a", order = 1,
        translations = mapOf("fr" to ApiAttachmentTranslation(url = "https://cdn/fr.m4a")),
    )

    private fun row(texts: SocialTexts, language: String?): SocialTranslationRow {
        val translations = SocialTranslations(CoroutineScope(Dispatchers.Unconfined))
        translations.show(texts.main, language, texts.companions)
        return SocialTranslationRow(texts.main, translations.view(texts.main, texts.companions), translations, texts.companions)
    }

    private val post = ApiPost(
        id = "p1", content = "Hello", originalLanguage = "en", media = listOf(picture, voice),
        translations = mapOf("fr" to ApiPostTranslationEntry(text = "Bonjour")),
    )

    @Test
    fun `une publication se montre dans la langue choisie avec ses legendes et ses voix`() {
        val card = FeedPostBuilder.build(post, French, null)
        assertThat(card.content).isEqualTo("Hello")

        val read = card.reading(row(card.texts!!, "fr"))

        assertThat(read.content).isEqualTo("Bonjour")
        assertThat(read.media.first { it.id == "img" }.caption).isEqualTo("Coucher de soleil")
        assertThat(read.media.first { it.id == "voix" }.voice).isEqualTo(SocialVersion("https://cdn/fr.m4a", "fr"))
    }

    @Test
    fun `l original se rend d un bloc`() {
        val card = FeedPostBuilder.build(post, French, null)
        val read = card.reading(row(card.texts!!, null))
        assertThat(read.content).isEqualTo("Hello")
        assertThat(read.media.first { it.id == "img" }.caption).isEqualTo("Sunset")
        assertThat(read.media.first { it.id == "voix" }.voice).isEqualTo(SocialVersion("https://cdn/o.m4a", null))
    }

    @Test
    fun `sans texte, la premiere legende porte la marque`() {
        val texts = SocialTexts.of(
            TranslatableContent.of(post.copy(content = "")), post.media, null,
        )!!
        assertThat(texts.main.target.kind).isEqualTo(Kind.MEDIA_CAPTION)
        assertThat(texts.companions.map { it.target.id }).containsExactly("voix")
    }

    @Test
    fun `sans texte, sans legende et sans voix il n y a rien a traduire`() {
        assertThat(SocialTexts.of(TranslatableContent.of(ApiPost(id = "p2")), emptyList(), null)).isNull()
    }

    @Test
    fun `un commentaire vocal joue la piste de la langue choisie`() {
        val comment = CommentProjection.build(ApiPostComment(id = "c1", content = "", originalLanguage = "en", media = listOf(voice)), French, null, postId = "p1")
        assertThat(comment.media.single().url).isEqualTo("https://cdn/o.m4a")
        assertThat(comment.reading(row(comment.texts!!, "fr")).media.single().url).isEqualTo("https://cdn/fr.m4a")
    }
}
