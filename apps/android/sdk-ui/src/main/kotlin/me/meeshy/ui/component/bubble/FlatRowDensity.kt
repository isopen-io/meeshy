package me.meeshy.ui.component.bubble

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.reading.focal.FocalRowDensity
import me.meeshy.sdk.model.reading.focal.FocalRowRhythm

/**
 * La densité que le fil dit à ses rangées plates (#25144, décision porteur 2026-12-20) : Script se lit dense, Focal
 * aéré. L'hôte du fil la pose UNE fois, d'après le mode de lecture (`FocalRowDensity.of`) ; la rangée plate la LIT
 * — elle était calculée et jamais lue, si bien que les deux modes portaient le même fil resserré. Hors d'un fil
 * (aperçus, rendus de test) la rangée reste dense : ses cotes d'avant #25144.
 */
public val LocalFlatRowDensity = staticCompositionLocalOf { FocalRowDensity.SCRIPT }

/**
 * Le rythme vertical d'une rangée plate, en dp : [FocalRowRhythm] — la loi, en `Double`, qui décide — posé sur
 * l'échelle de Compose. Rien ici ne décide : chaque cote est lue sur la loi.
 */
internal class FlatRowRhythm(source: FocalRowRhythm) {
    /** La marge haute ET basse de la rangée, l'écart entre deux de ses blocs, et celui du bloc de la ligne de drapeaux. */
    val paddingVertical: Dp = source.paddingVertical.toFloat().dp

    /** L'air que la tête d'une suite ajoute au-dessus de sa marge haute. */
    val groupTop: Dp = source.groupTopPadding.toFloat().dp

    internal companion object {
        private val script = FlatRowRhythm(FocalRowRhythm.script)
        private val focal = FlatRowRhythm(FocalRowRhythm.focal)

        fun of(density: FocalRowDensity): FlatRowRhythm = when (density) {
            FocalRowDensity.SCRIPT -> script
            FocalRowDensity.FOCAL -> focal
        }
    }
}
