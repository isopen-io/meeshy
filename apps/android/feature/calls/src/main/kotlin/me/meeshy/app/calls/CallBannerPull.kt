package me.meeshy.app.calls

import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.DraggableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyRadius

/**
 * L'état du tirage de la grande bannière : la course du doigt, la place qui restait sous la carte à son départ, et le
 * cadre posé de la carte. Les mesures qui en découlent viennent de [CallInAppBannerStretch].
 */
internal class CallBannerPull(
    private val density: Float,
    private val windowHeightPx: () -> Int,
    private val scope: CoroutineScope,
) {
    private var travelled by mutableFloatStateOf(0f)
    private var roomDp by mutableFloatStateOf(0f)
    private var settling: Job? = null

    /** Le cadre de la carte dans la fenêtre, en px, tel que la dernière mise en page l'a posé. */
    var bounds: Rect = Rect.Zero

    val drag = DraggableState { delta -> travelled += delta }

    val travelledDp: Float get() = travelled / density
    val stretchDp: Float get() = CallInAppBannerStretch.stretchDp(travelledDp, roomDp)
    private val progress: Float get() = CallInAppBannerStretch.progress(stretchDp, roomDp)
    val margins: Float get() = CallInAppBannerStretch.marginScale(progress)
    val radiusDp: Float get() = CallInAppBannerStretch.cornerRadiusDp(progress, MeeshyRadius.xl.value)

    /** La translation de la carte, en px : vers le haut seulement. */
    val offsetPx: Float get() = CallInAppBannerRule.dragOffsetDp(travelledDp) * density

    fun start() {
        settling?.cancel()
        roomDp = CallInAppBannerStretch.roomDp(
            windowHeightDp = windowHeightPx() / density,
            cardBottomDp = bounds.bottom / density - stretchDp,
        )
    }

    fun origin(): CallBannerOrigin =
        CallBannerOrigin(DockRect(bounds.left, bounds.top, bounds.width, bounds.height), radiusDp * density)

    fun rest() {
        travelled = 0f
    }

    /** Lâchée sans rien décider : la carte revient sur le ressort ordinaire d'iOS (`MeeshyAnimation.springDefault`). */
    fun settle(reduceMotion: Boolean) {
        if (!CallInAppBannerRule.settlesBySpring(travelledDp, reduceMotion)) {
            rest()
            return
        }
        settling = scope.launch {
            animate(initialValue = travelled, targetValue = 0f, animationSpec = MeeshyMotion.springDefault()) { value, _ ->
                travelled = value
            }
        }
    }
}

@Composable
internal fun rememberCallBannerPull(): CallBannerPull {
    val density = LocalDensity.current.density
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    return remember(density, view) { CallBannerPull(density, { view.rootView.height }, scope) }
}
