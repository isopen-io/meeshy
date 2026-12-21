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

    @Test fun `sans focus baguette emoji et @ sont dans le champ, la camera et le micro a cote de lui (#25394)`() {
        val p = placement()
        assertThat(p.mic).isTrue()
        assertThat(p.camera).isTrue()
        assertThat(p.wand).isEqualTo(Spot.FIELD)
        assertThat(p.emoji).isTrue()
        assertThat(p.mention).isEqualTo(Spot.FIELD)
        assertThat(p.fieldEnd).isEqualTo(FieldEnd.NONE)
        assertThat(p.aboveAdd).isEmpty()
        assertThat(p.stickerOnRight).isFalse()
    }

    @Test fun `au focus la camera et le micro restent a cote du champ (#25394)`() {
        val p = placement(focused = true)
        assertThat(p.camera).isTrue()
        assertThat(p.mic).isTrue()
    }

    @Test fun `au repos le champ borne sa largeur, et la place du texte se compte sur cette borne (#25394)`() {
        val wide = ComposerOneLineLayout.Room(rowWidthDp = 600f)
        val capped = wide.copy(fieldCapDp = 300f)
        assertThat(ComposerOneLineLayout.textWidthDp(placement(), capped)).isLessThan(ComposerOneLineLayout.textWidthDp(placement(), wide))
        assertThat(ComposerOneLineLayout.textWidthDp(ComposerOneLineLayout.fit(placement(), capped), capped)).isAtLeast(ComposerOneLineLayout.MIN_TEXT_DP)
    }

    @Test fun `avec le focus la langue parait au bout du champ jusqu'a dix mots`() {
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

    @Test fun `pendant une prise le micro part, la camera reste a cote du champ et sa fin reste vide`() {
        val p = ComposerOneLineLayout.placement(Context(fieldFocused = true, recording = true))
        assertThat(p.mic).isFalse()
        assertThat(p.camera).isTrue()
        assertThat(p.fieldEnd).isEqualTo(FieldEnd.NONE)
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

    private val phone360 = ComposerOneLineLayout.Room(rowWidthDp = 344f)

    @Test fun `sur 360 dp sans focus la camera et le micro gardent leur place a cote du champ, et le texte la sienne`() {
        val fitted = ComposerOneLineLayout.fit(placement(), phone360)
        assertThat(fitted.camera).isTrue()
        assertThat(fitted.mic).isTrue()
        assertThat(ComposerOneLineLayout.textWidthDp(fitted, phone360)).isAtLeast(ComposerOneLineLayout.MIN_TEXT_DP)
    }

    @Test fun `sur 360 dp avec le focus la langue, la camera et le micro restent, l'emoji cede, et le texte garde de quoi s'ecrire`() {
        val fitted = ComposerOneLineLayout.fit(placement(focused = true), phone360)
        assertThat(fitted.wand).isEqualTo(Spot.ABOVE_ADD)
        assertThat(fitted.fieldEnd).isEqualTo(FieldEnd.LANGUAGE)
        assertThat(fitted.mic).isTrue()
        assertThat(fitted.camera).isTrue()
        assertThat(fitted.emoji).isFalse()
        assertThat(ComposerOneLineLayout.textWidthDp(fitted, phone360)).isAtLeast(ComposerOneLineLayout.MIN_TEXT_DP)
    }

    @Test fun `le bouton de droite compte dans la largeur du champ`() {
        val room = phone360.copy(trailing = true)
        assertThat(ComposerOneLineLayout.textWidthDp(placement(), room))
            .isLessThan(ComposerOneLineLayout.textWidthDp(placement(), phone360))
        assertThat(ComposerOneLineLayout.textWidthDp(ComposerOneLineLayout.fit(placement(), room), room)).isAtLeast(ComposerOneLineLayout.MIN_TEXT_DP)
    }

    @Test fun `les portes posees a cote du champ se comptent sur sa place (#25394)`() {
        val room = ComposerOneLineLayout.Room(rowWidthDp = 600f)
        val beside = placement()
        val none = beside.copy(camera = false, mic = false)
        assertThat(ComposerOneLineLayout.textWidthDp(none, room) - ComposerOneLineLayout.textWidthDp(beside, room))
            .isEqualTo(2 * (ComposerOneLineGeometry.SIDE_DOOR_DP + ComposerOneLineGeometry.BESIDE_GAP_DP))
    }

    @Test fun `une ligne assez large ou une largeur inconnue ne fait rien ceder`() {
        val rest = placement()
        assertThat(ComposerOneLineLayout.fit(rest, ComposerOneLineLayout.Room(rowWidthDp = 520f))).isEqualTo(rest)
        assertThat(ComposerOneLineLayout.fit(rest, ComposerOneLineLayout.Room(rowWidthDp = 0f))).isEqualTo(rest)
    }

    @Test fun `trop etroite la ligne fait monter la baguette et @, puis cede l'emoji, la camera et en dernier le micro`() {
        val fitted = ComposerOneLineLayout.fit(placement(), ComposerOneLineLayout.Room(rowWidthDp = 200f))
        assertThat(fitted.aboveAdd).containsExactly(AboveAdd.MENTION, AboveAdd.WAND).inOrder()
        assertThat(fitted.emoji).isFalse()
        assertThat(fitted.camera).isFalse()
        assertThat(fitted.mic).isFalse()
    }

    @Test fun `l'emoji du champ cede avant la camera et le micro poses a cote de lui (#25394)`() {
        val room = ComposerOneLineLayout.Room(rowWidthDp = 320f, trailing = true)
        val fitted = ComposerOneLineLayout.fit(placement(), room)
        assertThat(fitted.emoji).isFalse()
        assertThat(fitted.mic).isTrue()
    }

    @Test fun `sans (+) la colonne au-dessus compte des qu'une porte y monte`() {
        val bare = ComposerOneLineLayout.Room(rowWidthDp = 344f, plus = false)
        val alone = placement(offer = Offer(voice = false, effects = false, emoji = false, camera = false))
        val inField = ComposerOneLineLayout.textWidthDp(alone.copy(mention = Spot.FIELD), bare)
        val above = ComposerOneLineLayout.textWidthDp(alone.copy(mention = Spot.ABOVE_ADD), bare)
        assertThat(above).isLessThan(inField)
    }

    @Test fun `sur 360 dp avec le focus, taper le premier caractere ne deplace ni la baguette ni @`() {
        val empty = Context(fieldFocused = true, hasText = false)
        val typed = Context(fieldFocused = true, hasText = true, wordCount = 1)
        val before = ComposerOneLineLayout.fit(ComposerOneLineLayout.placement(empty), phone360)
        val after = ComposerOneLineLayout.fit(ComposerOneLineLayout.placement(typed), phone360)
        assertThat(after.mic).isEqualTo(before.mic)
        assertThat(after.wand).isEqualTo(before.wand)
        assertThat(after.mention).isEqualTo(before.mention)
        assertThat(after.aboveAdd).isEqualTo(before.aboveAdd)
    }

    @Test fun `sans (+), une cession qui retrecit le texte ne s'applique pas`() {
        val editRow = ComposerOneLineLayout.Room(rowWidthDp = 304f, plus = false, trailing = true)
        val editing = placement(
            focused = true,
            editing = true,
            offer = Offer(voice = false, effects = false, camera = false),
        )
        val fitted = ComposerOneLineLayout.fit(editing, editRow)
        assertThat(fitted.mention).isEqualTo(Spot.FIELD)
        assertThat(fitted.aboveAdd).isEmpty()
        assertThat(ComposerOneLineLayout.textWidthDp(fitted, editRow))
            .isAtLeast(ComposerOneLineLayout.textWidthDp(editing.copy(mention = Spot.ABOVE_ADD), editRow))
    }

    @Test fun `quand aucune cession ne suffit, la ligne garde celle qui laisse le plus de texte`() {
        val narrow = ComposerOneLineLayout.Room(rowWidthDp = 200f)
        val fitted = ComposerOneLineLayout.fit(placement(), narrow)
        val widest = listOf(
            placement(),
            placement().copy(wand = Spot.ABOVE_ADD),
            placement().copy(wand = Spot.ABOVE_ADD, mention = Spot.ABOVE_ADD),
            placement().copy(wand = Spot.ABOVE_ADD, mention = Spot.ABOVE_ADD, emoji = false),
            placement().copy(wand = Spot.ABOVE_ADD, mention = Spot.ABOVE_ADD, emoji = false, camera = false),
            placement().copy(wand = Spot.ABOVE_ADD, mention = Spot.ABOVE_ADD, emoji = false, camera = false, mic = false),
        ).maxOf { ComposerOneLineLayout.textWidthDp(it, narrow) }
        assertThat(ComposerOneLineLayout.textWidthDp(fitted, narrow)).isEqualTo(widest)
    }

    @Test fun `une pastille de langue elargie par la police fait ceder davantage, et la langue reste`() {
        val largeFont = phone360.copy(languagePillDp = 90f)
        val fitted = ComposerOneLineLayout.fit(placement(focused = true), largeFont)
        assertThat(fitted.aboveAdd).containsExactly(AboveAdd.MENTION, AboveAdd.WAND).inOrder()
        assertThat(fitted.fieldEnd).isEqualTo(FieldEnd.LANGUAGE)
        assertThat(fitted.camera).isFalse()
        assertThat(ComposerOneLineLayout.textWidthDp(fitted, largeFont))
            .isGreaterThan(ComposerOneLineLayout.textWidthDp(placement(focused = true), largeFont))
    }

    @Test fun `la loi compte la geometrie que les vues posent`() {
        val bare = placement(offer = Offer(voice = false, effects = false, emoji = false, mentions = false, camera = false))
        val room = ComposerOneLineLayout.Room(rowWidthDp = 300f, plus = false)
        val expected = 300f - 2 * ComposerOneLineGeometry.ROW_INSET_DP - 2 * ComposerOneLineGeometry.BARE_TEXT_INSET_DP
        assertThat(ComposerOneLineLayout.textWidthDp(bare, room)).isEqualTo(expected)
        val oneDoor = bare.copy(emoji = true)
        assertThat(ComposerOneLineLayout.textWidthDp(bare, room) - ComposerOneLineLayout.textWidthDp(oneDoor, room))
            .isEqualTo(ComposerOneLineGeometry.FIELD_DOOR_DP + ComposerOneLineGeometry.DOOR_TEXT_INSET_DP - ComposerOneLineGeometry.BARE_TEXT_INSET_DP)
    }

    @Test fun `la coche d'edition reste avec le clavier`() {
        assertThat(ComposerTrailingSlot.visible(listOf(Item.SAVE_EDIT), softwareKeyboardShown = true, hasSticker = true))
            .containsExactly(Item.SAVE_EDIT)
    }
}
