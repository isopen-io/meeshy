package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import me.meeshy.sdk.model.call.CallBannerArrival

/**
 * Le temps que la navigation tient l'écran d'en dessous pendant que l'écran d'appel grandit depuis la carte : au moins
 * celui du ressort [CallBannerReveal.expansion], sans quoi un trou paraîtrait autour du cadre avant qu'il se pose.
 */
const val CALL_BANNER_REVEAL_MILLIS = 600

/**
 * **Le relais de la carte étirée vers l'écran d'appel** (iOS `CallFormHandoff`). La bannière le [post]e juste avant
 * de naviguer ; [CallBannerRevealHost] le lit à la montée et le rend quand le passage est fini. Tant qu'il est
 * [isPending], la navigation garde l'écran d'en dessous au lieu de le faire glisser. Hors état Compose : le poser ou
 * le rendre ne recompose rien.
 */
object CallBannerHandoff {
    var origin: CallBannerOrigin? = null
        private set

    val isPending: Boolean get() = origin != null

    fun post(from: CallBannerOrigin) {
        origin = from
    }

    fun finish() {
        origin = null
    }
}

/**
 * **Le relais du bouton vert** (#24402, iOS `CallBannerAnswerHandoff`) : la carte de la bannière, posée au décroché, que
 * la vignette reprend en paraissant. En état Compose : la bannière le lit pour s'en aller d'un coup dans l'image même où
 * la vignette paraît.
 */
object CallBannerAnswerHandoff {
    var arrival by mutableStateOf<CallBannerArrival?>(null)
        private set

    fun post(from: CallBannerArrival) {
        arrival = from
    }

    fun clear() {
        arrival = null
    }
}

/**
 * L'écran d'appel découpé au cadre où le doigt a laissé la bannière, son contenu rempli dans ce cadre, puis grandi
 * jusqu'à la fenêtre sur le ressort d'iOS (`playExpansion`, [CallBannerReveal.shape]). Sans relais en attente, il
 * montre [content] tel quel.
 */
@Composable
fun CallBannerRevealHost(content: @Composable () -> Unit) {
    val origin = remember { CallBannerHandoff.origin }
    val progress = remember { Animatable(if (origin == null) 1f else 0f) }
    var position by remember { mutableStateOf(Offset.Zero) }
    val outline = remember { Path() }
    if (origin != null) {
        LaunchedEffect(Unit) {
            progress.animateTo(1f, CallBannerReveal.expansion())
            CallBannerHandoff.finish()
        }
        DisposableEffect(Unit) { onDispose { CallBannerHandoff.finish() } }
    }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .onGloballyPositioned { position = it.positionInWindow() }
            .drawWithContent {
                val reached = progress.value
                if (origin == null || reached >= 1f) {
                    drawContent()
                    return@drawWithContent
                }
                val local = origin.copy(
                    frame = origin.frame.copy(x = origin.frame.x - position.x, y = origin.frame.y - position.y),
                )
                val shape = CallBannerReveal.shape(local, size.width, size.height, reached)
                val frame = shape.frame
                outline.rewind()
                outline.addRoundRect(
                    RoundRect(Rect(Offset(frame.x, frame.y), Size(frame.width, frame.height)), CornerRadius(shape.cornerRadius)),
                )
                clipPath(outline) {
                    translate(shape.offsetX, shape.offsetY) {
                        scale(shape.scale, pivot = center) { this@drawWithContent.drawContent() }
                    }
                }
            },
    ) { content() }
}
