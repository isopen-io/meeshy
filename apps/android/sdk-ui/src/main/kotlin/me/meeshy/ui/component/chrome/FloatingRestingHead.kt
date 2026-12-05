package me.meeshy.ui.component.chrome

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity

/**
 * Le bas de la tete au repos de l'ecran courant (#21994), en dp dans le repere de la FENETRE — `NaN` tant qu'aucune
 * tete n'est composee. La tete l'ecrit ([floatingRestingHead]) ; le calque des disques le lit en phase de placement
 * seulement, jamais en composition : un defilement ne recompose pas le chrome.
 */
@Stable
public class FloatingRestingHead {
    public var bottomInWindow: Float by mutableFloatStateOf(Float.NaN)
        private set

    public fun publish(bottomInWindow: Float) {
        this.bottomInWindow = bottomInWindow
    }

    public fun clear() {
        bottomInWindow = Float.NaN
    }
}

/** Fourni par la racine, autour du NavHost ET du calque des disques ; `null` hors de l'app (tests, apercus). */
public val LocalFloatingRestingHead: ProvidableCompositionLocal<FloatingRestingHead?> = staticCompositionLocalOf { null }

/**
 * Publie le bas de CE noeud comme tete au repos ; le retire quand il quitte la composition (la tete sort au
 * defilement, l'ecran se ferme). Le bas est celui du noeud entier, pas de sa partie visible : une tete a demi
 * remontee sous l'en-tete fait remonter les disques d'autant.
 */
@Composable
public fun Modifier.floatingRestingHead(): Modifier {
    val head = LocalFloatingRestingHead.current ?: return this
    val density = LocalDensity.current.density
    DisposableEffect(head) { onDispose { head.clear() } }
    return onGloballyPositioned { coordinates ->
        head.publish((coordinates.positionInWindow().y + coordinates.size.height) / density)
    }
}
