package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.StoryTextObject
import me.meeshy.sdk.model.StoryTranslation
import me.meeshy.sdk.translation.TranslationDisplaySettings
import org.junit.After
import org.junit.Before
import org.junit.Test

class StoryReaderPrismLawsTest {

    private fun prefs(
        system: String? = null,
        regional: String? = null,
        device: String? = null,
    ) = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage = system
        override val regionalLanguage = regional
        override val customDestinationLanguage: String? = null
        override val deviceLocale = device
    }

    @Before
    fun readsInTheirLanguage() = TranslationDisplaySettings.adoptAccount("translated")

    @After
    fun reset() = TranslationDisplaySettings.reset()

    @Test
    fun `the original is the default - no language is served by itself`() {
        TranslationDisplaySettings.reset()
        assertThat(StoryContentResolver.readerLanguages(prefs(system = "fr", regional = "en"))).isEmpty()
    }

    @Test
    fun `fr and fr-FR are one language`() {
        assertThat(StoryContentResolver.readerLanguages(prefs(system = "fr", device = "fr-FR"))).containsExactly("fr")
    }

    @Test
    fun `the rank two translation is served when rank one is missing`() {
        val item = StoryItem(
            id = "s",
            content = "Hallo",
            originalLanguage = "de",
            translations = listOf(StoryTranslation("es", "Hola"), StoryTranslation("en", "Hello")),
        )
        val resolved = StoryContentResolver.resolve(item, prefs(system = "fr", regional = "en"))
        assertThat(resolved.content).isEqualTo("Hello")
        assertThat(resolved.languageCode).isEqualTo("en")
    }

    @Test
    fun `content derived from the text objects is not rendered as a caption`() {
        val item = StoryItem(
            id = "s",
            content = "Bonjour le monde",
            originalLanguage = "fr",
            translations = listOf(StoryTranslation("en", "Hello world")),
            storyEffects = StoryEffects(
                textObjects = listOf(
                    StoryTextObject(id = "a", text = "Bonjour"),
                    StoryTextObject(id = "b", text = "le monde"),
                ),
            ),
        )
        assertThat(StoryContentResolver.resolve(item, prefs(system = "en")).content).isEmpty()
        assertThat(StoryContentResolver.resolve(item.copy(content = "Ma légende", translations = null), prefs()).content)
            .isEqualTo("Ma légende")
    }
}
