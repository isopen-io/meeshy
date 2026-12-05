package me.meeshy.app.conversations

import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.LentilleMetrics
import kotlin.math.roundToInt

/**
 * Les cotes de la rangee plate, lues dans [LentilleMetrics.Row] — iOS `LentilleConversationRow` : 84 de haut a la
 * taille de texte par defaut, et 8 ENTRE deux rangees (`LazyVStack(spacing: 8)`). La marge verticale se partage donc
 * en deux moities, une au-dessus et une au-dessous ; posee entiere des deux cotes, elle faisait avancer la liste
 * Android de 100 dp par conversation la ou iOS avance de 92 (#21994).
 */
internal object ConversationRowMetrics {
    val gapBetweenRows: Dp = LentilleMetrics.Row.marginVertical

    /** La marge posee au-dessus ET au-dessous de chaque rangee : deux voisines en cumulent exactement [gapBetweenRows]. */
    val verticalMargin: Dp = gapBetweenRows / 2

    val pitch: Dp = LentilleMetrics.Row.height + gapBetweenRows

    /**
     * La hauteur de la rangee pour l'echelle de texte du systeme — iOS `Row.height(for:)` : 84 jusqu'a la taille par
     * defaut, puis proportionnelle, bornee a [LentilleMetrics.Row.maxScale] fois le repos.
     */
    fun height(fontScale: Float): Dp {
        val factor = fontScale.coerceIn(1f, LentilleMetrics.Row.maxScale)
        return (LentilleMetrics.Row.height.value * factor).roundToInt().dp
    }
}
