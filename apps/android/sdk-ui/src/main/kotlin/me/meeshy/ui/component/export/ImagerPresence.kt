package me.meeshy.ui.component.export

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * L'atelier « Imager » est ouvert (#25967) : les scènes, réels et stories qu'il recouvre se taisent tant qu'il l'est, et
 * reprennent là où ils étaient quand il se ferme. Les autres lecteurs s'arrêtent par le registre de lecture, sans reprise.
 */
@Stable
public class ImagerPresence {
    private var open by mutableIntStateOf(0)

    public val isOpen: Boolean get() = open > 0

    public fun entered() {
        open += 1
    }

    public fun left() {
        open = (open - 1).coerceAtLeast(0)
    }
}

public val LocalImagerPresence: ProvidableCompositionLocal<ImagerPresence> = staticCompositionLocalOf { ImagerPresence() }

/** À poser en tête de l'atelier : présent dès sa première image, parti quand il quitte l'écran. */
@Composable
public fun ImagerPresenceEffect(presence: ImagerPresence = LocalImagerPresence.current) {
    DisposableEffect(presence) {
        presence.entered()
        onDispose { presence.left() }
    }
}
