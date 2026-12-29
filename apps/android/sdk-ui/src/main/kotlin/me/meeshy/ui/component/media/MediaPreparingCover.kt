package me.meeshy.ui.component.media

import androidx.compose.animation.EnterTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.component.presentation.MeeshyCoverDialog

/**
 * **ENTRE LE CHOIX ET L'ÉDITEUR** (#26812) : le plein écran que l'éditeur occupera est là dès le choix, et son anneau dit
 * que le média se copie et se décode. Le retour y renonce ([onCancel]). Il s'ouvre sans montée : l'éditeur prend sa suite.
 */
@Composable
public fun MediaPreparingCover(onCancel: () -> Unit) {
    MeeshyCoverDialog(
        onDismissRequest = onCancel,
        properties = DialogProperties(usePlatformDefaultWidth = false, dismissOnClickOutside = false, decorFitsSystemWindows = false),
        enter = EnterTransition.None,
    ) {
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            MeeshyProgressRing(progress = null, label = stringResource(R.string.media_preparing), diameter = RING, tone = MeeshyGlassTone.Plain)
        }
    }
}

private val RING = 64.dp
