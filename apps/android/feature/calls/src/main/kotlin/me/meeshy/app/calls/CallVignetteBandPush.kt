package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.runtime.Stable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyMotion

/**
 * #26108 — la poussée de la vignette vers le bandeau du haut (#24160) : son avancée, de la vignette (0) au bandeau (1),
 * que le doigt porte et que le ressort du lâcher finit. Les lois sont celles de [CallVignetteDocking].
 */
@Stable
internal class CallVignetteBandPush(private val scope: CoroutineScope) {
    private val dock = Animatable(0f)

    val progress: Float get() = dock.value.coerceIn(0f, 1f)

    /** La poussée passe le point de non-retour, dans un sens ou dans l'autre : le moment du retour haptique. */
    fun crosses(push: CallVignettePush): Boolean = (push.dockProgress >= 1f) != (dock.value >= 1f)

    suspend fun follow(dockProgress: Float) {
        dock.snapTo(dockProgress)
    }

    /** La forme intermédiaire ; [vignette] n'est lue que pendant la poussée, un glissé ordinaire ne recompose pas. */
    fun frame(containerWidthDp: Float, vignette: () -> DockRect): DockRect? {
        val docking = progress
        if (docking <= 0f) return null
        return CallVignetteDocking.morphFrame(vignette(), containerWidthDp, CallBandGeometry.heightDp, docking)
    }

    /** Le lâcher au-delà du bord : la forme finit de devenir le bandeau, puis l'hôte est averti. */
    fun dockThen(reduceMotion: Boolean, onDock: (() -> Unit)?) {
        scope.launch {
            if (!reduceMotion) dock.animateTo(1f, MeeshyMotion.callDock())
            onDock?.invoke()
        }
    }

    fun springBack(reduceMotion: Boolean) {
        scope.launch { if (reduceMotion) dock.snapTo(0f) else dock.animateTo(0f, MeeshyMotion.callUndock()) }
    }
}
