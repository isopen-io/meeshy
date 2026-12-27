package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPostMedia
import org.junit.Test

/** « Voir en français » sous une publication, un commentaire ou une légende (#26315). Jumeau de `TranslatableContentTests.swift`. */
class TranslatableContentTest {

    private val place = TranslationPlace.Post("p1")

    private fun content(translations: Map<String, String> = emptyMap(), text: String = "Hola", isProtected: Boolean = false) =
        TranslatableContent.of(
            target = TranslationRequest.Target(TranslationRequest.Kind.POST, "p1"), place = place, kind = TranslationDisplay.ContentKind.POST,
            text = text, originalLanguage = "es", translations = translations, isProtected = isProtected,
        )

    private fun offer(running: List<String> = emptyList()) = TranslationOffer(
        settings = TranslationDisplaySettings.Settings(), interfaceLanguage = "fr", readerLanguages = listOf("fr", "en"),
        canRequest = true, requests = running.map(::running),
    )

    private fun running(language: String) = TranslationRequestLedger().begin(
        TranslationRequest.Target(TranslationRequest.Kind.POST, "p1"), language, place, TranslationEngine.MEESHY, mayReachServer = true, nowMillis = 0L,
    ).entries.values.single()

    @Test
    fun `sans choix ni reglage l original se lit meme quand une traduction est la`() {
        val content = content(mapOf("fr" to "Bonjour"))
        val language = content.displayedLanguage(chosen = null, offer = offer(), automatic = emptyList())
        assertThat(language).isNull()
        assertThat(content.textIn(language)).isEqualTo("Hola")
        assertThat(content.action(null, offer())).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.READY))
    }

    @Test
    fun `la langue choisie se montre, l original se rend`() {
        val content = content(mapOf("fr" to "Bonjour"))
        assertThat(content.displayedLanguage("fr", offer(), emptyList())).isEqualTo("fr")
        assertThat(content.textIn("FR")).isEqualTo("Bonjour")
        assertThat(content.displayedLanguage("es", offer(), listOf("fr"))).isNull()
    }

    @Test
    fun `une version en route laisse l original en place et l action le dit`() {
        val offer = offer(running = listOf("fr"))
        assertThat(content(mapOf("en" to "Hello")).displayedLanguage("fr", offer, listOf("en"))).isNull()
        assertThat(content().action("fr", offer)).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.PENDING))
    }

    @Test
    fun `une demande qui a echoue rend la main au reglage`() {
        assertThat(content(mapOf("en" to "Hello")).displayedLanguage("de", offer(), listOf("en"))).isEqualTo("en")
    }

    @Test
    fun `la descente automatique suit l ordre du lecteur, un rang apres l autre`() {
        assertThat(content(mapOf("en" to "Hello")).displayedLanguage(null, offer(), listOf("fr", "en"))).isEqualTo("en")
        assertThat(content(mapOf("en" to "Hello")).displayedLanguage(null, offer(), listOf("es", "en"))).isNull()
    }

    @Test
    fun `ce qui arrive s ajoute et une version vide n en est pas une`() {
        val content = content(mapOf("de" to ""))
        assertThat(content.isMissing("de")).isTrue()
        assertThat(content.isMissing("es")).isFalse()
        assertThat(content.adding(mapOf("de" to "Hallo")).isMissing("de")).isFalse()
    }

    @Test
    fun `un contenu sans texte n offre rien`() {
        assertThat(content(mapOf("fr" to "Bonjour"), text = "  ").action(null, offer())).isEqualTo(TranslationAction.None)
    }

    @Test
    fun `un contenu protege ne garde aucune version, ni celles qui arrivent`() {
        val content = content(mapOf("fr" to "Bonjour"), isProtected = true)
        assertThat(content.translations).isEmpty()
        assertThat(content.adding(mapOf("fr" to "Bonjour")).translations).isEmpty()
    }

    @Test
    fun `une voix rend la piste de la langue choisie et sinon celle d origine`() {
        val piece = ApiPostMedia(id = "m1", mimeType = "audio/mp4", fileUrl = "original.m4a")
        val voice = TranslatableContent.ofVoice(piece, "en", place)!!.adding(mapOf("fr" to "fr.m4a"))
        assertThat(voice.textIn(null)).isEqualTo("original.m4a")
        assertThat(voice.textIn("FR")).isEqualTo("fr.m4a")
        assertThat(voice.isMissing("es")).isTrue()
        assertThat(voice.isRequestable).isFalse()
    }
}
