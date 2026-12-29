package me.meeshy.ui.accessibility

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.intl.LocaleList
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/** Un contenu se lit dans sa langue, le reste dans celle de l'interface (#26430). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SpokenLanguageTest {

    private fun tag(language: String?) = SpokenLanguage.tag(language, Locale.FRANCE)

    @Test
    fun `une langue connue et autre que celle de l'interface se pose, sinon rien`() {
        assertThat(tag("ar")).isEqualTo("ar")
        assertThat(tag(" ja ")).isEqualTo("ja")
        listOf(null, "", "  ", "und", "fr", "fr-CA").forEach { assertThat(tag(it)).isNull() }
    }

    @Test
    fun `le texte entier prend la langue, et garde ses autres styles`() {
        val spoken = AnnotatedString("¿Quedamos?").spokenIn("es")
        assertThat(spoken.text).isEqualTo("¿Quedamos?")
        val style = spoken.spanStyles.single()
        assertThat(style.item.localeList).isEqualTo(LocaleList("es"))
        assertThat(style.start to style.end).isEqualTo(0 to spoken.length)
        assertThat(AnnotatedString("Bonjour").spokenIn(null).spanStyles).isEmpty()
    }

    @Test
    fun `dans une phrase de l'interface, seul le contenu cite prend sa langue`() {
        val phrase = spokenPhrase("Ana, réponse. Hola. 2 min", "Hola", "es")
        val style = phrase.spanStyles.single()
        assertThat(phrase.text.substring(style.start, style.end)).isEqualTo("Hola")
        assertThat(spokenPhrase("Ana, réponse.", "Hola", "es").spanStyles).isEmpty()
    }
}
