package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import me.meeshy.sdk.model.call.CallBannerAnswerMorph
import me.meeshy.sdk.model.call.CallBannerArrival
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyTheme
import kotlin.math.roundToInt

/**
 * #24402 — l'arrivée de la vignette depuis la carte de la bannière décrochée (iOS `CallBubbleView.playArrival`) :
 * [progress] va de 1 (la carte) à 0 (la vignette) sur le jeton `morph` du kit. Sans relais, elle reste à 0 et rien ne
 * change. Les lois vivent dans [CallBannerAnswerMorph] ; ici, seulement la conversion des px de la fenêtre.
 */
@Stable
internal class CallVignetteArrival(private val from: CallBannerArrival?) {
    private val animatable = Animatable(if (from == null) 0f else 1f)
    private var layerOrigin by mutableStateOf(Offset.Zero)

    val progress: Float get() = animatable.value

    fun placedAt(layer: LayoutCoordinates) {
        layerOrigin = layer.positionInWindow()
    }

    suspend fun settle() {
        if (from != null) animatable.animateTo(0f, MeeshyMotion.spec(MeeshyMotionToken.Morph))
    }

    /** La taille montrée, en dp, entre la carte et la [vignette]. */
    fun size(vignette: DockRect, density: Density): DockRect {
        val card = from?.frame ?: return vignette
        val banner = with(density) { DockRect(0f, 0f, card.width.toDp().value, card.height.toDp().value) }
        return CallBannerAnswerMorph.frame(vignette, banner, progress)
    }

    /** La place montrée, en px de la couche, entre celle de la carte et [resting], la place de la vignette. */
    fun offset(resting: IntOffset): IntOffset {
        val card = from?.frame ?: return resting
        val frame = CallBannerAnswerMorph.frame(
            vignette = DockRect(resting.x.toFloat(), resting.y.toFloat(), card.width, card.height),
            banner = DockRect(card.x - layerOrigin.x, card.y - layerOrigin.y, card.width, card.height),
            progress = progress,
        )
        return IntOffset(frame.x.roundToInt(), frame.y.roundToInt())
    }

    fun bannerRadiusDp(density: Density): Float =
        from?.let { with(density) { it.cornerRadiusPx.toDp().value } } ?: 0f
}

/** Le verre de la carte, qui se fond à mesure que la forme devient la vignette. Muet et intouchable. */
@Composable
internal fun CallVignetteArrivalVeil(opacity: Float, cornerRadius: Dp) {
    MeeshyTheme(darkTheme = true) {
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = opacity }.clearAndSetSemantics { }) {
            CallGlassPlate(modifier = Modifier.fillMaxSize(), shape = RoundedCornerShape(cornerRadius)) {}
        }
    }
}
