package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.app.feed.SocialTranslations
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.StoryComment
import me.meeshy.sdk.model.StoryCommentStatus
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.StoryTextObject
import me.meeshy.sdk.model.StoryTranslation as CaptionTranslation
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationRequest
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class StoryTranslationTest {

    @Before
    @After
    fun reset() = TranslationDisplaySettings.reset()

    private fun text(id: String, text: String, vararg versions: Pair<String, String>, language: String? = null) =
        StoryTextObject(id = id, text = text, translations = versions.toMap(), sourceLanguage = language)

    private fun story(vararg texts: StoryTextObject, caption: String? = null, versions: List<CaptionTranslation> = emptyList()) = StoryItem(
        id = "s1", content = caption, originalLanguage = "en", translations = versions, storyEffects = StoryEffects(textObjects = texts.toList()),
    )

    @Test
    fun `a story without a word has nothing to translate`() {
        assertThat(StoryTexts.of(story())).isNull()
        assertThat(StoryTexts.of(story(text("a", "  ")))).isNull()
    }

    @Test
    fun `a language counts only when every text of the story has it`() {
        val texts = StoryTexts.of(
            story(
                text("a", "Hello", "fr" to "Bonjour", "es" to "Hola"), text("b", "Bye", "fr" to "Au revoir"),
                caption = "Sunset", versions = listOf(CaptionTranslation("fr", "Coucher de soleil"), CaptionTranslation("es", "Atardecer")),
            ),
        )!!
        assertThat(texts.target).isEqualTo(TranslationRequest.Target(TranslationRequest.Kind.STORY_TEXT, "s1"))
        assertThat(texts.place).isEqualTo(TranslationPlace.Story("s1"))
        assertThat(texts.translations).containsExactly("fr", "Bonjour\nAu revoir\nCoucher de soleil")
    }

    @Test
    fun `a text already written in the language does not hold the others back`() {
        val texts = StoryTexts.of(story(text("a", "Hello", "fr" to "Bonjour"), text("b", "Salut", language = "fr")))!!
        assertThat(texts.translations.keys).containsExactly("fr")
    }

    @Test
    fun `a caption derived from the scene is not a second text`() {
        val texts = StoryTexts.of(story(text("a", "Hello", "fr" to "Bonjour"), caption = "Hello"))!!
        assertThat(texts.translations).containsExactly("fr", "Bonjour")
    }

    @Test
    fun `a comment keeps its own choice, and an ephemeral one is never translated`() {
        val comment = StoryComment(
            id = "k1", clientId = null, authorName = "Ana", avatarUrl = null, content = "Salut", originalContent = "Hi", isTranslated = true,
            createdAt = null, status = StoryCommentStatus.Sent, originalLanguage = "en",
            translations = mapOf("fr" to ApiPostTranslationEntry(text = "Salut")),
        )
        val texts = StoryTexts.of(comment, "s1", null)!!.main
        assertThat(texts.text).isEqualTo("Hi")
        assertThat(texts.place).isEqualTo(TranslationPlace.Story("s1", "k1"))
        assertThat(StoryTexts.of(comment.copy(effectFlags = 1), "s1", null)!!.main.isProtected).isTrue()
        assertThat(StoryTexts.of(comment.copy(status = StoryCommentStatus.Pending), "s1", null)!!.main.isRequestable).isFalse()
    }

    @Test
    fun `a chosen version that never came here is read again once`() = runTest {
        val translations = SocialTranslations(backgroundScope, MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr")))
        val reading = StoryTranslation(translations)
        val item = story(text("a", "Hello"))
        val reread = mutableListOf<String>()
        reading.show(item)
        val job = launch { reading.follow(reread = { reread += it }, onChange = {}) }
        runCurrent()
        assertThat(reading.override(item)).isNull()

        translations.show(reading.content.value!!, "fr")
        advanceTimeBy(SocialTranslations.ARRIVAL_GRACE_MILLIS + 1)
        translations.show(reading.content.value!!, "fr")
        advanceTimeBy(SocialTranslations.ARRIVAL_GRACE_MILLIS + 1)
        assertThat(reread).containsExactly("s1")

        reading.show(story(text("a", "Hello", "fr" to "Bonjour")))
        runCurrent()
        assertThat(reading.override(story(text("a", "Hello", "fr" to "Bonjour")))).isEqualTo("fr")
        translations.show(reading.content.value!!, null)
        assertThat(reading.override(item)).isEqualTo(StoryLanguageOverride.ORIGINAL)
        job.cancelAndJoin()
    }
}
