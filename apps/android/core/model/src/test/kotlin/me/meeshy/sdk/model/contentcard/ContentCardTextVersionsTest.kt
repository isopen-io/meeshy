package me.meeshy.sdk.model.contentcard

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

/**
 * La zone du bas de la carte porte le texte servi par le Prisme du lecteur, sans contrôle propre (#21338, retour du
 * porteur du 2026-12-02) : ce sont les drapeaux du MESSAGE qui explorent une autre langue, et la description suit.
 */
class ContentCardTextVersionsTest {
    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    private fun prefs(system: String?) = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = system
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun post(translations: Map<String, String>) = ApiPost(
        id = "66f0c0ffee0000000000c0de",
        type = "POST",
        content = "Hello world",
        originalLanguage = "EN",
        translations = translations.mapValues { ApiPostTranslationEntry(text = it.value) },
    )

    @Test
    fun `the served text is the reader's translation, and every version stays readable`() {
        val card = ContentCardProjection.of(post(mapOf("fr" to "Bonjour le monde", "de" to "Hallo Welt")), prefs("fr"), null)
        assertThat(card.text).isEqualTo("Bonjour le monde")
        assertThat(card.textVersions.servedLanguage).isEqualTo("fr")
        assertThat(card.textVersions.text("en")).isEqualTo("Hello world")
        assertThat(card.textVersions.text("DE")).isEqualTo("Hallo Welt")
    }

    @Test
    fun `the language chosen on the message serves the description, else the prism's`() {
        val card = ContentCardProjection.of(post(mapOf("fr" to "Bonjour le monde", "de" to "Hallo Welt")), prefs("fr"), null)
        assertThat(card.textIn("de")).isEqualTo("Hallo Welt")
        assertThat(card.textIn("en")).isEqualTo("Hello world")
        assertThat(card.textIn("ja")).isEqualTo("Bonjour le monde")
        assertThat(card.textIn(null)).isEqualTo("Bonjour le monde")
    }

    @Test
    fun `a content without text has no versions`() {
        val card = ContentCardProjection.of(ApiPost(id = "66f0c0ffee0000000000c0de", type = "REEL"), prefs("fr"), null)
        assertThat(card.text).isEmpty()
        assertThat(card.textVersions).isEqualTo(ContentCardTextVersions.None)
        assertThat(card.textIn("en")).isEmpty()
    }
    @Test
    fun `the card follows the message only once the reader chose a flag on it`() {
        assertThat(ContentCardTextLanguage.chosen(activeCode = "fr", primaryCode = "fr", secondaryCode = null)).isNull()
        assertThat(ContentCardTextLanguage.chosen(activeCode = "en", primaryCode = "fr", secondaryCode = null)).isEqualTo("en")
        assertThat(ContentCardTextLanguage.chosen(activeCode = "fr", primaryCode = "fr", secondaryCode = "de")).isEqualTo("de")
        assertThat(ContentCardTextLanguage.chosen(activeCode = null, primaryCode = "fr", secondaryCode = null)).isNull()
    }
}
