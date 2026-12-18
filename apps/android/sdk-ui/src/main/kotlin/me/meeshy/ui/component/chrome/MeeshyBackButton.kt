package me.meeshy.ui.component.chrome

import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshyPalette

/**
 * La flèche « < » en haut à gauche de tout écran empilé (iOS : le bouton retour de la barre de
 * navigation). Cible de 48 dp, lue « Retour » par TalkBack, couleur d'accent, miroitée en RTL
 * (`MeeshyIcons.Back` est directionnel). Un écran non racine la pose dans son en-tête ; le témoin
 * `NavBackChromeTest` refuse qu'une route empilée l'oublie. [enabled] éteint la flèche quand quitter l'écran
 * couperait un travail en vol (lue « désactivée » par TalkBack, encre estompée).
 */
@Composable
public fun MeeshyBackButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = MeeshyPalette.Indigo500,
    enabled: Boolean = true,
) {
    IconButton(onClick = onClick, enabled = enabled, modifier = modifier.size(BACK_TARGET_DP.dp)) {
        Icon(
            imageVector = leadingNavigationIcon(),
            contentDescription = leadingNavigationLabel(stringResource(R.string.fullscreen_back)),
            tint = if (enabled) tint else tint.copy(alpha = DISABLED_ALPHA),
        )
    }
}

private const val BACK_TARGET_DP = 48
private const val DISABLED_ALPHA = 0.38f
