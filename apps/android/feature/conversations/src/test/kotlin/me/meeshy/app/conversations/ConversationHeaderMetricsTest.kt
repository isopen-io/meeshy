package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * L'en-tête Chats à l'iso d'iOS (#21857) : `HeaderActionButton(chrome: .glass)` est un `MeeshyGlassButton` `.s40`
 * (disque de 40, glyphe de 18 pt SF), espacés de `MeeshySpacing.md` (12), sous le titre « Chats » de
 * `MeeshyFont.displaySize` (28).
 */
class ConversationHeaderMetricsTest {

    @Test
    fun `les actions de l'en-tete sont des disques de verre de 40 dp, comme le s40 iOS`() {
        assertThat(ConversationHeaderMetrics.ACTION_DIAMETER_DP).isEqualTo(40)
    }

    @Test
    fun `le glyphe Material de 20 dp rend les 18 pt du symbole iOS, son cadre gardant 2 dp de marge par cote`() {
        assertThat(ConversationHeaderMetrics.ACTION_ICON_DP).isEqualTo(20)
    }

    @Test
    fun `deux disques sont separes de 12 dp visibles, la cible de 48 dp de chacun comprise`() {
        val slack = ConversationHeaderMetrics.ACTION_TARGET_DP - ConversationHeaderMetrics.ACTION_DIAMETER_DP

        assertThat(ConversationHeaderMetrics.ACTION_TARGET_DP).isAtLeast(48)
        assertThat(ConversationHeaderMetrics.ACTION_GAP_DP + slack).isEqualTo(12)
    }

    @Test
    fun `le titre Chats se lit au corps display d'iOS, 28 sp`() {
        assertThat(ConversationHeaderMetrics.TITLE_SP).isEqualTo(28)
    }
}
