package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * **L'ancrage de la pilule** : en bas, au centre, à [sideMargin] des bords et à `max(zone sûre + bottomGap,
 * minimumBottom)` du bas de l'écran. Il ne suit jamais le clavier (l'hôte range la pilule pendant l'écriture) et il remet
 * sa marge à la pilule pour la sortie. Il ne prend aucun toucher hors de son contenu.
 *
 * La pilule déborde de 8 dp, invisibles, pour garder un toucher de bord ([MeeshyGlassPillRecipe.OVERFLOW]) : le dock
 * retranche ce débord de ses marges, la pilule se voit donc exactement à 12 des bords et à 28 du bas.
 *
 * [safeBottom] vaut la barre de navigation du système ; un hôte qui a déjà inséré son cadre passe `0.dp`.
 * Pendant iOS : `MeeshyGlassPillDock`.
 */
@Composable
public fun MeeshyGlassPillDock(
    modifier: Modifier = Modifier,
    bottomGap: Dp = MeeshyGlassPillRecipe.defaultBottomGap.dp,
    minimumBottom: Dp = MeeshyGlassPillRecipe.DEFAULT_MINIMUM_BOTTOM.dp,
    sideMargin: Dp = MeeshyGlassPillRecipe.defaultSideMargin.dp,
    safeBottom: Dp? = null,
    content: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val inset = safeBottom ?: with(density) { WindowInsets.navigationBars.getBottom(density).toDp() }
    val fromScreenBottom = remember(inset, bottomGap, minimumBottom) {
        MeeshyGlassPillRecipe.bottomMargin(inset.value, bottomGap.value, minimumBottom.value).dp
    }
    val overflow = MeeshyGlassPillRecipe.OVERFLOW.dp
    CompositionLocalProvider(LocalMeeshyGlassPillStowMargin provides fromScreenBottom) {
        Box(
            modifier = modifier
                .fillMaxSize()
                .padding(
                    start = (sideMargin - overflow).coerceAtLeast(0.dp),
                    end = (sideMargin - overflow).coerceAtLeast(0.dp),
                    bottom = (fromScreenBottom - overflow).coerceAtLeast(0.dp),
                ),
            contentAlignment = Alignment.BottomCenter,
        ) { content() }
    }
}
