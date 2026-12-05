package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.LentilleMetrics
import org.junit.Test

/**
 * #21994 — la rangée plate est celle d'iOS (`LentilleConversationRow`) : 84 de haut, et 8 ENTRE deux rangées
 * (`LazyVStack(spacing: 8)`), pas 8 au-dessus ET 8 au-dessous — la liste Android avançait de 100 dp par
 * conversation là où iOS avance de 92.
 */
class ConversationRowMetricsTest {

    @Test
    fun `deux rangees consecutives sont separees de la marge verticale iOS, une seule fois`() {
        assertThat(ConversationRowMetrics.gapBetweenRows).isEqualTo(LentilleMetrics.Row.marginVertical)
    }

    @Test
    fun `une conversation avance de 92 dp, la hauteur iOS plus l'ecart`() {
        assertThat(ConversationRowMetrics.pitch.value).isEqualTo(92f)
    }

    @Test
    fun `la hauteur suit la taille du texte, bornee a deux fois celle du repos`() {
        assertThat(ConversationRowMetrics.height(fontScale = 1f).value).isEqualTo(84f)
        assertThat(ConversationRowMetrics.height(fontScale = 0.85f).value).isEqualTo(84f)
        assertThat(ConversationRowMetrics.height(fontScale = 1.3f).value).isEqualTo(109f)
        assertThat(ConversationRowMetrics.height(fontScale = 3f).value).isEqualTo(168f)
    }
}
