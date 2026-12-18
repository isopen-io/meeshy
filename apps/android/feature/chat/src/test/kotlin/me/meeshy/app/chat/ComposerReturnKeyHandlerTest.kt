package me.meeshy.app.chat

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Décision 16 : la touche Retour du clavier logiciel envoie toujours, texte long compris ; un collage n'envoie pas. */
class ComposerReturnKeyHandlerTest {

    private fun field(text: String) = TextFieldValue(text, TextRange(text.length))

    @Test
    fun `Retour envoie un texte long et retire le saut de ligne tapé`() {
        val long = List(25) { "mot" }.joinToString(" ")

        val resolution = ComposerReturnKeyHandler().resolve(field(long), field("$long\n"))

        assertThat(resolution.sends).isTrue()
        assertThat(resolution.value.text).isEqualTo(long)
    }

    @Test
    fun `un collage de plusieurs lignes reste dans le champ`() {
        val resolution = ComposerReturnKeyHandler().resolve(field("Bonjour"), field("Bonjour\nà toi\n"))

        assertThat(resolution.sends).isFalse()
        assertThat(resolution.value.text).isEqualTo("Bonjour\nà toi\n")
    }
}
