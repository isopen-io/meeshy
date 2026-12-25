package me.meeshy.sdk.model.reading.mode

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Les vignettes « Affichage » de la page « Réglages » : l'ordre de la planche, et rien qui ne puisse jamais s'ouvrir ici. */
class ReadingModeTilesTest {

    private fun tiles(type: String, members: Int? = 2, preference: ConversationReadingMode? = null, river: Boolean = true, anonymous: Boolean = false, flag: Boolean = true) =
        ReadingModeTiles.of(
            ReadingModeMenuModel.forConversation(
                conversationType = type,
                memberCount = members,
                isAnonymous = anonymous,
                isFlagEnabled = flag,
                isRiverFlagEnabled = river,
                preference = preference,
            ),
        )

    private fun List<ReadingModeMenuEntry>.modes() = map { (it.choice as? ReadingModeChoice.Mode)?.mode }

    @Test
    fun `en prive, cinq vignettes, sans la Riviere`() {
        assertThat(tiles("direct").modes()).containsExactly(
            null, ConversationReadingMode.BUBBLES, ConversationReadingMode.SCRIPT, ConversationReadingMode.FOCAL, ConversationReadingMode.SUMMARY,
        ).inOrder()
    }

    @Test
    fun `en groupe, la Riviere ferme la rangee`() {
        assertThat(tiles("group", members = 40).modes().last()).isEqualTo(ConversationReadingMode.RIVER)
        assertThat(tiles("group", members = 40).last().isDisabled).isFalse()
    }

    @Test
    fun `sous son seuil, la Riviere reste a sa place et dit pourquoi`() {
        val river = tiles("group", members = 2).last()

        assertThat((river.choice as ReadingModeChoice.Mode).mode).isEqualTo(ConversationReadingMode.RIVER)
        assertThat(river.isDisabled).isTrue()
        assertThat(river.reason).isInstanceOf(LensUnavailableReason.RiverBelowThreshold::class.java)
    }

    @Test
    fun `le choix en cours est coche, Automatique quand rien n est choisi`() {
        assertThat(tiles("group", members = 40).single { it.isSelected }.choice).isEqualTo(ReadingModeChoice.Auto)
        assertThat(tiles("group", members = 40, preference = ConversationReadingMode.SCRIPT).single { it.isSelected }.choice)
            .isEqualTo(ReadingModeChoice.Mode(ConversationReadingMode.SCRIPT))
    }

    @Test
    fun `sans mode a choisir, aucune vignette`() {
        assertThat(tiles("group", flag = false)).isEmpty()
    }
}
