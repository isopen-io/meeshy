package me.meeshy.ui.component.chrome

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity

/**
 * Le bas de la zone au repos de l'ecran courant que les disques ne recouvrent pas (#21994, #22018), en dp dans le repere
 * de la FENETRE — `NaN` tant que rien n'est publie. Elle se compose de morceaux nommes (la tete de la liste, sa premiere
 * conversation) ; son bas est celui du plus bas, et un morceau qui quitte la composition s'en retire. Le calque des
 * disques la lit en phase de placement seulement, jamais en composition : un defilement ne recompose pas le chrome.
 */
@Stable
public class FloatingRestingHead {
    private val bottoms = mutableStateMapOf<String, Float>()

    public val bottomInWindow: Float
        get() = bottoms.values.maxOrNull() ?: Float.NaN

    public fun publish(key: String, bottomInWindow: Float) {
        bottoms[key] = bottomInWindow
    }

    public fun clear(key: String) {
        bottoms.remove(key)
    }

    public companion object {
        public const val HEAD: String = "head"
        public const val FIRST_ROW: String = "first-row"
    }
}

/** Fourni par la racine, autour du NavHost ET du calque des disques ; `null` hors de l'app (tests, apercus). */
public val LocalFloatingRestingHead: ProvidableCompositionLocal<FloatingRestingHead?> = staticCompositionLocalOf { null }

/**
 * Publie le bas de CE noeud sous [key] ; le retire quand il quitte la composition (il sort au defilement, l'ecran se
 * ferme). Le bas est celui du noeud entier, pas de sa partie visible : un morceau a demi remonte sous l'en-tete fait
 * remonter les disques d'autant.
 */
@Composable
public fun Modifier.floatingRestingHead(key: String = FloatingRestingHead.HEAD): Modifier {
    val head = LocalFloatingRestingHead.current ?: return this
    val density = LocalDensity.current.density
    DisposableEffect(head, key) { onDispose { head.clear(key) } }
    return onGloballyPositioned { coordinates ->
        head.publish(key, (coordinates.positionInWindow().y + coordinates.size.height) / density)
    }
}
