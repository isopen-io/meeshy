package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerOneLineLayout.AboveAdd
import me.meeshy.sdk.model.composer.ComposerOneLineLayout.Context
import me.meeshy.sdk.model.composer.ComposerOneLineLayout.FieldEnd
import me.meeshy.sdk.model.composer.ComposerOneLineLayout.Offer
import me.meeshy.sdk.model.composer.ComposerOneLineLayout.Spot
import me.meeshy.sdk.model.composer.ComposerTrailingSlot.Item
import org.junit.Test

class ComposerOneLineLayoutTest {

    private fun placement(
        stage: ComposerLineStage = ComposerLineStage.SHORT,
        focused: Boolean = false,
        words: Int = 0,
        editing: Boolean = false,
        offer: Offer = Offer(),
    ) = ComposerOneLineLayout.placement(
        Context(stage = stage, fieldFocused = focused, wordCount = words, hasText = words > 0, editing = editing, offer = offer),
    )

    @Test fun `le palier monte au-dela de douze puis de soixante caracteres`() {
        assertThat(ComposerOneLineLayout.stage(12)).isEqualTo(ComposerLineStage.SHORT)
        assertThat(ComposerOneLineLayout.stage(13)).isEqualTo(ComposerLineStage.LONG)
        assertThat(ComposerOneLineLayout.stage(60)).isEqualTo(ComposerLineStage.LONG)
        assertThat(ComposerOneLineLayout.stage(61)).isEqualTo(ComposerLineStage.VERY_LONG)
    }

    @Test fun `effacer un caractere au seuil ne fait pas redescendre le palier`() {
        assertThat(ComposerOneLineLayout.stage(12, previous = ComposerLineStage.LONG)).isEqualTo(ComposerLineStage.LONG)
        assertThat(ComposerOneLineLayout.stage(59, previous = ComposerLineStage.VERY_LONG)).isEqualTo(ComposerLineStage.VERY_LONG)
    }

    @Test fun `le palier redescend une fois le texte passe sous le seuil moins l'hysteresis`() {
        assertThat(ComposerOneLineLayout.stage(6, previous = ComposerLineStage.LONG)).isEqualTo(ComposerLineStage.SHORT)
        assertThat(ComposerOneLineLayout.stage(54, previous = ComposerLineStage.VERY_LONG)).isEqualTo(ComposerLineStage.LONG)
        assertThat(ComposerOneLineLayout.stage(0, previous = ComposerLineStage.VERY_LONG)).isEqualTo(ComposerLineStage.SHORT)
    }

    @Test fun `le palier monte des le seuil franchi quelle que soit sa memoire`() {
        assertThat(ComposerOneLineLayout.stage(61, previous = ComposerLineStage.SHORT)).isEqualTo(ComposerLineStage.VERY_LONG)
    }

    @Test fun `un emoji compose compte pour un seul caractere`() {
        val family = "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67"
        assertThat(ComposerOneLineLayout.stage(family.repeat(12), ComposerLineStage.SHORT)).isEqualTo(ComposerLineStage.SHORT)
        assertThat(ComposerOneLineLayout.stage(family.repeat(13), ComposerLineStage.SHORT)).isEqualTo(ComposerLineStage.LONG)
    }

    @Test fun `la langue se fige au seuil du detecteur`() {
        assertThat(ComposerOneLineLayout.LANGUAGE_WORD_LIMIT).isEqualTo(10)
        assertThat(ComposerToolbarLaw.wordCount("  un  deux\ntrois ")).isEqualTo(3)
    }

    @Test fun `au repos sans focus tout est dans le champ et la fin porte la photo`() {
        val p = placement()
        assertThat(p.mic).isTrue()
        assertThat(p.wand).isEqualTo(Spot.FIELD)
        assertThat(p.emoji).isTrue()
        assertThat(p.mention).isEqualTo(Spot.FIELD)
        assertThat(p.fieldEnd).isEqualTo(FieldEnd.PHOTO)
        assertThat(p.aboveAdd).isEmpty()
        assertThat(p.stickerOnRight).isFalse()
    }

    @Test fun `avec le focus la langue remplace la photo jusqu'a dix mots`() {
        assertThat(placement(focused = true, words = 10).fieldEnd).isEqualTo(FieldEnd.LANGUAGE)
        assertThat(placement(stage = ComposerLineStage.LONG, focused = true, words = 11).fieldEnd).isEqualTo(FieldEnd.NONE)
    }

    @Test fun `une edition garde la langue modifiable au-dela de dix mots et au palier tres long`() {
        assertThat(placement(stage = ComposerLineStage.VERY_LONG, focused = true, words = 30, editing = true).fieldEnd)
            .isEqualTo(FieldEnd.LANGUAGE)
    }

    @Test fun `au palier long le micro part la baguette monte et l'emoji devient le sticker`() {
        val p = placement(stage = ComposerLineStage.LONG, focused = true, words = 3)
        assertThat(p.mic).isFalse()
        assertThat(p.wand).isEqualTo(Spot.ABOVE_ADD)
        assertThat(p.emoji).isFalse()
        assertThat(p.stickerOnRight).isTrue()
        assertThat(p.mention).isEqualTo(Spot.FIELD)
        assertThat(p.aboveAdd).containsExactly(AboveAdd.WAND)
    }

    @Test fun `au palier tres long @ monte au-dessus de la baguette et le champ n'a plus d'icone`() {
        val p = placement(stage = ComposerLineStage.VERY_LONG, focused = true, words = 12)
        assertThat(p.aboveAdd).containsExactly(AboveAdd.MENTION, AboveAdd.WAND).inOrder()
        assertThat(p.fieldHasNoIcon).isTrue()
    }

    @Test fun `une porte que l'hote ne cable pas n'est jamais posee`() {
        val bare = Offer(voice = false, effects = false, emoji = false, mentions = false, camera = false, language = false)
        val p = placement(offer = bare)
        assertThat(p.fieldHasNoIcon).isTrue()
        assertThat(placement(stage = ComposerLineStage.VERY_LONG, offer = bare).aboveAdd).isEmpty()
        assertThat(placement(stage = ComposerLineStage.LONG, offer = bare).stickerOnRight).isFalse()
    }

    @Test fun `pendant une prise le micro part et la fin du champ reste la photo`() {
        val p = ComposerOneLineLayout.placement(Context(fieldFocused = true, recording = true))
        assertThat(p.mic).isFalse()
        assertThat(p.fieldEnd).isEqualTo(FieldEnd.PHOTO)
    }

    @Test fun `un vocal joint a un texte retire le micro`() {
        val p = ComposerOneLineLayout.placement(Context(audioAttached = true, hasText = true))
        assertThat(p.mic).isFalse()
    }

    @Test fun `envoyer parait sans clavier logiciel ou avec le panneau d'emojis`() {
        assertThat(ComposerOneLineLayout.sendVisible(hasContent = true, softwareKeyboardShown = false, emojiKeyboard = false)).isTrue()
        assertThat(ComposerOneLineLayout.sendVisible(hasContent = true, softwareKeyboardShown = true, emojiKeyboard = false)).isFalse()
        assertThat(ComposerOneLineLayout.sendVisible(hasContent = true, softwareKeyboardShown = true, emojiKeyboard = true)).isTrue()
        assertThat(ComposerOneLineLayout.sendVisible(hasContent = false, softwareKeyboardShown = false, emojiKeyboard = false)).isFalse()
    }

    @Test fun `le bouton de droite porte la coche en edition, envoyer avec du contenu, sinon le sticker`() {
        assertThat(ComposerTrailingSlot.items(isRecording = false, hasSticker = true, isEditing = true, canSend = true))
            .containsExactly(Item.SAVE_EDIT)
        assertThat(ComposerTrailingSlot.items(isRecording = false, hasSticker = true, canSend = true)).containsExactly(Item.SEND)
        assertThat(ComposerTrailingSlot.items(isRecording = false, hasSticker = true)).containsExactly(Item.STICKER)
        assertThat(ComposerTrailingSlot.items(isRecording = false, hasSticker = false)).isEmpty()
        assertThat(ComposerTrailingSlot.items(isRecording = true, hasSticker = true)).isEmpty()
        assertThat(ComposerTrailingSlot.items(isRecording = true, hasSticker = true, canSend = true)).containsExactly(Item.SEND)
    }

    @Test fun `le clavier logiciel retire envoyer et rend sa place au sticker`() {
        val send = listOf(Item.SEND)
        assertThat(ComposerTrailingSlot.visible(send, softwareKeyboardShown = true, hasSticker = true)).containsExactly(Item.STICKER)
        assertThat(ComposerTrailingSlot.visible(send, softwareKeyboardShown = true, hasSticker = false)).isEmpty()
        assertThat(ComposerTrailingSlot.visible(send, softwareKeyboardShown = false, hasSticker = true)).containsExactly(Item.SEND)
        assertThat(ComposerTrailingSlot.visible(send, softwareKeyboardShown = true, emojiKeyboard = true)).containsExactly(Item.SEND)
    }

    @Test fun `la coche d'edition reste avec le clavier`() {
        assertThat(ComposerTrailingSlot.visible(listOf(Item.SAVE_EDIT), softwareKeyboardShown = true, hasSticker = true))
            .containsExactly(Item.SAVE_EDIT)
    }
}
