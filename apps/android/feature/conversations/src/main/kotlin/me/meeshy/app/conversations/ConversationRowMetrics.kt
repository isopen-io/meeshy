package me.meeshy.app.conversations

import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

    /**
     * Les hauteurs de ligne des trois lignes, celles du texte iOS (Nunito a sa hauteur naturelle) : le nom et la date
     * heritaient de la hauteur du corps Material (24 sp), et la rangee debordait ses 84 dp (#21994).
     */
    val nameLineHeight: TextUnit = 20.sp
    val line2LineHeight: TextUnit = 18.sp
    val timeLineHeight: TextUnit = 16.sp

    /**
     * La premiere conversation AFFICHEE (#22018) : la premiere de la premiere section ouverte. Avec la tete, c'est la
     * zone que les disques laissent libre au repos ; `null` quand toutes les sections sont repliees.
     */
    fun firstShownRowId(sections: List<ConversationSection>, expandedSections: Set<String>): String? {
        val showsHeaders = ConversationSections.showsHeaders(sections)
        return sections
            .firstOrNull { (!showsHeaders || it.sectionId in expandedSections) && it.items.isNotEmpty() }
            ?.items?.first()?.id
    }
}
