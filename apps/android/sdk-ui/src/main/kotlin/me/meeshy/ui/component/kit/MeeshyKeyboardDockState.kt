package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.Density

/**
 * Le clavier tel que le dock le lit, en dp au-dessus des barres système : ce qu'il occupe à l'instant ([bottom]) et où il
 * va ([target], 0 quand il se range). Un hôte qui connaît un autre clavier (une fenêtre, un test) le donne ; sinon c'est
 * celui de la fenêtre ([rememberWindowKeyboardInsets]). Pendant iOS : le recouvrement mesuré par `MeeshyKeyboardDockRule`.
 */
public interface MeeshyKeyboardInsets {
    public fun bottom(density: Density): Float

    public fun target(density: Density): Float
}

/** Le clavier de la fenêtre : l'encart IME, moins la barre de navigation que la disposition a déjà déduite. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
public fun rememberWindowKeyboardInsets(): MeeshyKeyboardInsets {
    val ime = WindowInsets.ime.exclude(WindowInsets.navigationBars)
    val target = WindowInsets.imeAnimationTarget.exclude(WindowInsets.navigationBars)
    return remember(ime, target) {
        object : MeeshyKeyboardInsets {
            override fun bottom(density: Density): Float = ime.getBottom(density) / density.density

            override fun target(density: Density): Float = target.getBottom(density) / density.density
        }
    }
}

@Composable
public fun rememberMeeshyKeyboardDockState(): MeeshyKeyboardDockState = remember { MeeshyKeyboardDockState() }

/**
 * **Ce que le dock mesure et retient pendant la vie de l'écran** : la hauteur du dernier clavier posé (celle que prendra
 * le panneau), la hauteur du bloc barre et bande, et le clavier lu. Tout se lit dans les phases de placement et de
 * dessin : le clavier qui glisse ne recompose rien, ni le dock ni l'hôte.
 *
 * L'hôte réduit sa scène de [reserve], lue dans un `graphicsLayer` ou un `layout` (jamais dans la composition). Pendant
 * iOS : `MeeshyKeyboardDockLink` et `MeeshyKeyboardDockPlace`.
 */
@Stable
public class MeeshyKeyboardDockState {
    internal val retained = mutableFloatStateOf(0f)
    internal val block = mutableFloatStateOf(0f)
    internal var held by mutableStateOf(false)

    /** Vrai quand le dock vient de ranger lui-même le clavier pour ouvrir un panneau : ce rangement n'est pas celui du système. */
    internal var expectsHide: Boolean = false
    internal var input: MeeshyKeyboardDockInput by mutableStateOf(MeeshyKeyboardDockInput.Keyboard)
    internal var isActive by mutableStateOf(false)
    internal var insets: MeeshyKeyboardInsets? by mutableStateOf(null)
    internal var windowHeight by mutableFloatStateOf(0f)
    internal var safeBottom by mutableFloatStateOf(0f)

    /** Ce que le dock laisse au clavier sous la barre, en dp, à l'instant où on le lit. */
    internal fun space(density: Density): Float {
        val ime = insets?.bottom(density) ?: 0f
        return MeeshyKeyboardDockRule.keyboardSpace(input, ime, retained.floatValue, held, windowHeight.takeIf { it > 0f })
    }

    /** La hauteur du panneau, en dp : celle du clavier retenu, le repli à défaut. */
    internal fun panelHeight(): Float = MeeshyKeyboardDockRule.panelHeight(retained.floatValue, windowHeight.takeIf { it > 0f })

    /** Le bas de la barre, en dp depuis le bas de l'hôte. */
    internal fun dockBottom(density: Density): Float = MeeshyKeyboardDockRule.dockBottom(space(density), safeBottom)

    /**
     * **La place que l'hôte laisse au dock**, en dp : le dock de son bord haut au bas de la fenêtre, plus l'écart de scène.
     * Sans clavier logiciel, elle couvre la barre posée au bas ; 0 quand le dock est inactif. À lire en phase de placement
     * ou de dessin.
     */
    public fun reserve(density: Density): Float =
        if (isActive) MeeshyKeyboardDockRule.reserve(MeeshyKeyboardDockRule.overlap(space(density), block.floatValue, safeBottom)) else 0f
}
