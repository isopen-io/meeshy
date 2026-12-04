package me.meeshy.sdk.model.origin

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.composer.ComposerDraftOrigin
import org.junit.Test

class ComposerDraftOriginTest {

    @Test
    fun `un brouillon frappe reste typed`() {
        val origin = ComposerDraftOrigin.afterTyping(ComposerDraftOrigin.EMPTY, "Bonj")
        assertThat(ComposerDraftOrigin.afterTyping(origin, "Bonjour")).isEqualTo(ContentOrigin.TYPED)
    }

    @Test
    fun `un seul collage fait passer le brouillon a pasted, meme ensuite frappe`() {
        val pasted = ComposerDraftOrigin.afterPaste()
        assertThat(ComposerDraftOrigin.afterTyping(pasted, "https://horaires.example voici")).isEqualTo(ContentOrigin.PASTED)
    }

    @Test
    fun `un brouillon vide repart a typed`() {
        assertThat(ComposerDraftOrigin.afterTyping(ContentOrigin.PASTED, "  ")).isEqualTo(ContentOrigin.TYPED)
        assertThat(ComposerDraftOrigin.afterReplace(ContentOrigin.PASTED, "", restored = true)).isEqualTo(ContentOrigin.TYPED)
    }

    @Test
    fun `un brouillon restaure n'a plus d'origine connue, une insertion de l'app garde la sienne`() {
        assertThat(ComposerDraftOrigin.afterReplace(ContentOrigin.TYPED, "brouillon d'hier", restored = true)).isNull()
        assertThat(ComposerDraftOrigin.afterTyping(null, "brouillon d'hier !")).isNull()
        assertThat(ComposerDraftOrigin.afterReplace(ContentOrigin.PASTED, "@zoe ", restored = false)).isEqualTo(ContentOrigin.PASTED)
    }

    @Test
    fun `l'envoi ne declare une origine que pour un texte`() {
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.PASTED, "lien")).isEqualTo(ContentOrigin.PASTED)
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.TYPED, " ")).isNull()
        assertThat(ComposerDraftOrigin.declared(null, "texte")).isNull()
    }
}
