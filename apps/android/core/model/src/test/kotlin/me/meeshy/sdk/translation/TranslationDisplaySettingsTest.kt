package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.PrismRank
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.translation.TranslationDisplaySettings.ServedRule
import org.junit.After
import org.junit.Before
import org.junit.Test

/** L'original par défaut (#26314) : ce qu'un écran montre sans geste, selon ce que la personne et le serveur ont décidé. */
class TranslationDisplaySettingsTest {

    private data class Reader(
        override val systemLanguage: String? = "fr",
        override val regionalLanguage: String? = "es",
        override val customDestinationLanguage: String? = null,
    ) : LanguageResolver.ContentLanguagePreferences

    private data class Entry(override val targetLanguage: String, override val translatedContent: String) :
        LanguageResolver.TranslationLike

    @Before
    fun setUp() {
        TranslationDisplaySettings.reset()
        TranslationDisplaySettings.adoptInterfaceLanguage("fr")
    }

    @After
    fun tearDown() {
        TranslationDisplaySettings.reset()
        TranslationDisplaySettings.adoptInterfaceLanguage(null)
    }

    private fun shown(kind: ContentKind = ContentKind.MESSAGE, conversationId: String? = null, original: String = "es") =
        PrismRank.admissible(ReaderPrism.displayed(Reader(), kind, conversationId), original)

    @Test
    fun `nobody chose anything - the original is shown`() {
        assertThat(shown()).isEmpty()
    }

    @Test
    fun `the account choice opens the interface language first`() {
        TranslationDisplaySettings.adoptAccount("translated")

        assertThat(shown().first()).isEqualTo("fr")
    }

    @Test
    fun `an unreadable account choice keeps the original`() {
        TranslationDisplaySettings.adoptAccount("sometimes")

        assertThat(shown()).isEmpty()
    }

    @Test
    fun `a conversation choice wins over the account in both directions`() {
        TranslationDisplaySettings.adoptAccount("translated")
        TranslationDisplaySettings.adoptConversations(mapOf("c-original" to "original", "c-inherit" to "inherit"))

        assertThat(shown(conversationId = "c-original")).isEmpty()
        assertThat(shown(conversationId = "c-inherit")).isNotEmpty()

        TranslationDisplaySettings.adoptAccount("original")
        TranslationDisplaySettings.adoptConversations(mapOf("c-translated" to "translated"))

        assertThat(shown(conversationId = "c-translated")).isNotEmpty()
        assertThat(shown(conversationId = "c-original")).isEmpty()
    }

    @Test
    fun `a conversation that lost its choice follows the account again`() {
        TranslationDisplaySettings.adoptConversations(mapOf("c1" to "translated"))
        TranslationDisplaySettings.adoptConversations(emptyMap())

        assertThat(shown(conversationId = "c1")).isEmpty()
    }

    @Test
    fun `a pair opened by the server translates that pair and that kind only`() {
        TranslationDisplaySettings.adoptRules(listOf(ServedRule("es", "fr", kind = "message")))

        assertThat(shown(original = "es").first()).isEqualTo("fr")
        assertThat(shown(original = "de")).isEmpty()
        assertThat(shown(kind = ContentKind.POST, original = "es")).isEmpty()
    }

    @Test
    fun `an explicit original wins over a pair opened by the server`() {
        TranslationDisplaySettings.adoptRules(listOf(ServedRule("es", "fr")))
        TranslationDisplaySettings.adoptAccount("original")

        assertThat(shown()).isEmpty()
    }

    @Test
    fun `one unreadable pair closes the whole list`() {
        TranslationDisplaySettings.adoptRules(listOf(ServedRule("es", "fr"), ServedRule("de", "fr", kind = "hologram")))

        assertThat(shown()).isEmpty()
    }

    @Test
    fun `signing out forgets every choice of the account`() {
        TranslationDisplaySettings.adoptAccount("translated")
        TranslationDisplaySettings.adoptConversations(mapOf("c1" to "translated"))
        TranslationDisplaySettings.adoptRules(listOf(ServedRule("es", "fr")))

        TranslationDisplaySettings.reset()

        assertThat(TranslationDisplaySettings.state.value).isEqualTo(TranslationDisplaySettings.State())
    }

    @Test
    fun `a resolver serves the original by default and the translation once chosen`() {
        val translations = listOf(Entry("fr", "Bonjour"))

        assertThat(LanguageResolver.preferredTranslation(translations, Reader(), "es", ContentKind.MESSAGE)).isNull()

        TranslationDisplaySettings.adoptAccount("translated")

        assertThat(LanguageResolver.preferredTranslation(translations, Reader(), "es", ContentKind.MESSAGE)?.translatedContent)
            .isEqualTo("Bonjour")
    }
}
