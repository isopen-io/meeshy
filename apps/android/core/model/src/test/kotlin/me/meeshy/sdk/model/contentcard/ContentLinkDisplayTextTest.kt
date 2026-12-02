package me.meeshy.sdk.model.contentcard

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * La carte REMPLACE le lien (#21338, parapluie #21305 ; iOS `ContentLinkDisplayTextTests`) : le texte affiché perd
 * l'adresse que la carte montre, et la phrase « 🔗 Réel de X : » qui l'annonçait ; le texte autour reste.
 */
class ContentLinkDisplayTextTest {

    private val reel = "https://meeshy.me/l/VePnU2"

    @Test
    fun `a link alone on its line leaves the surrounding text`() {
        val text = "Ca met the videos as you propose?\nhttps://meeshy.me/l/VFaEgP"
        assertThat(ContentLinkDisplayText.hiding("https://meeshy.me/l/VFaEgP", text)).isEqualTo("Ca met the videos as you propose?")
    }

    @Test
    fun `the generated share phrase leaves with its link`() {
        assertThat(ContentLinkDisplayText.hiding(reel, "Test for reels\n🔗 Reel by elvira ndjiki: $reel")).isEqualTo("Test for reels")
    }

    @Test
    fun `a translated share phrase leaves too`() {
        assertThat(ContentLinkDisplayText.hiding(reel, "🔗 Réel de elvira ndjiki : $reel")).isEmpty()
        assertThat(ContentLinkDisplayText.hiding(reel, "🔗 مقطع elvira: $reel")).isEmpty()
    }

    @Test
    fun `a link inside a sentence leaves the sentence whole`() {
        assertThat(ContentLinkDisplayText.hiding(reel, "regarde $reel ce soir")).isEqualTo("regarde ce soir")
        assertThat(ContentLinkDisplayText.hiding(reel, "regarde ça $reel")).isEqualTo("regarde ça")
    }

    @Test
    fun `a link alone becomes empty`() {
        assertThat(ContentLinkDisplayText.hiding(reel, "  $reel  ")).isEmpty()
    }

    @Test
    fun `a line prefixed by the link glyph but carrying more text keeps that text`() {
        assertThat(ContentLinkDisplayText.hiding(reel, "🔗 $reel à voir absolument")).isEqualTo("🔗 à voir absolument")
    }

    @Test
    fun `other links and a text without the link are untouched`() {
        val text = "voir https://example.com/a\net merci"
        assertThat(ContentLinkDisplayText.hiding(reel, text)).isEqualTo(text)
        assertThat(ContentLinkDisplayText.hiding(reel, "$reel et https://example.com/a")).isEqualTo("et https://example.com/a")
    }

    @Test
    fun `every occurrence of the card link leaves`() {
        assertThat(ContentLinkDisplayText.hiding(reel, "$reel\nhaut\n$reel")).isEqualTo("haut")
    }

    @Test
    fun `an empty url changes nothing`() {
        assertThat(ContentLinkDisplayText.hiding("", "bonjour")).isEqualTo("bonjour")
    }
}
