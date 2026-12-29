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
    fun `une reponse suggeree inseree fait un brouillon suggested, une suggestion vide non`() {
        assertThat(ComposerDraftOrigin.afterSuggestion(SUGGESTION)).isEqualTo(ContentOrigin.SUGGESTED)
        assertThat(ComposerDraftOrigin.afterSuggestion("  ")).isEqualTo(ContentOrigin.TYPED)
    }

    @Test
    fun `la suggestion inchangee reste suggested, aux blancs pres`() {
        assertThat(ComposerDraftOrigin.afterTyping(ContentOrigin.SUGGESTED, "Avec plaisir ", SUGGESTION)).isEqualTo(ContentOrigin.SUGGESTED)
        assertThat(ComposerDraftOrigin.afterTyping(ContentOrigin.SUGGESTED, SUGGESTION, SUGGESTION)).isEqualTo(ContentOrigin.SUGGESTED)
    }

    @Test
    fun `une suggestion modifiee devient typed, et le reste meme ramenee au texte suggere`() {
        val modified = ComposerDraftOrigin.afterTyping(ContentOrigin.SUGGESTED, "Avec plaisir !", SUGGESTION)
        assertThat(modified).isEqualTo(ContentOrigin.TYPED)
        assertThat(ComposerDraftOrigin.afterTyping(modified, SUGGESTION, SUGGESTION)).isEqualTo(ContentOrigin.TYPED)
    }

    @Test
    fun `une suggestion videe repart a typed, collee elle devient pasted`() {
        assertThat(ComposerDraftOrigin.afterTyping(ContentOrigin.SUGGESTED, "", SUGGESTION)).isEqualTo(ContentOrigin.TYPED)
        val pasted = ComposerDraftOrigin.afterPaste()
        assertThat(ComposerDraftOrigin.afterTyping(pasted, "Avec plaisir https://horaires.example", SUGGESTION)).isEqualTo(ContentOrigin.PASTED)
    }

    @Test
    fun `un remplacement qui change la suggestion la rend typed, un brouillon restaure perd son origine`() {
        assertThat(ComposerDraftOrigin.afterReplace(ContentOrigin.SUGGESTED, "Avec plaisir @zoe ", restored = false, suggestion = SUGGESTION))
            .isEqualTo(ContentOrigin.TYPED)
        assertThat(ComposerDraftOrigin.afterReplace(ContentOrigin.SUGGESTED, SUGGESTION, restored = false, suggestion = SUGGESTION))
            .isEqualTo(ContentOrigin.SUGGESTED)
        assertThat(ComposerDraftOrigin.afterReplace(ContentOrigin.SUGGESTED, SUGGESTION, restored = true, suggestion = SUGGESTION)).isNull()
    }

    @Test
    fun `l'envoi ne declare suggested que pour la suggestion exacte`() {
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.SUGGESTED, " Avec plaisir\n", SUGGESTION)).isEqualTo(ContentOrigin.SUGGESTED)
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.SUGGESTED, "Avec grand plaisir", SUGGESTION)).isEqualTo(ContentOrigin.TYPED)
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.SUGGESTED, SUGGESTION, suggestion = null)).isEqualTo(ContentOrigin.TYPED)
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.SUGGESTED, " ", SUGGESTION)).isNull()
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.TYPED, SUGGESTION, SUGGESTION)).isEqualTo(ContentOrigin.TYPED)
    }

    @Test
    fun `la suggestion n'est retenue que tant que le brouillon est suggested`() {
        assertThat(ComposerDraftOrigin.retained(ContentOrigin.SUGGESTED, SUGGESTION)).isEqualTo(SUGGESTION)
        assertThat(ComposerDraftOrigin.retained(ContentOrigin.TYPED, SUGGESTION)).isNull()
        assertThat(ComposerDraftOrigin.retained(ContentOrigin.PASTED, SUGGESTION)).isNull()
        assertThat(ComposerDraftOrigin.retained(null, SUGGESTION)).isNull()
    }

    @Test
    fun `l'envoi ne declare une origine que pour un texte`() {
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.PASTED, "lien")).isEqualTo(ContentOrigin.PASTED)
        assertThat(ComposerDraftOrigin.declared(ContentOrigin.TYPED, " ")).isNull()
        assertThat(ComposerDraftOrigin.declared(null, "texte")).isNull()
    }

    private companion object {
        const val SUGGESTION = "Avec plaisir"
    }
}
