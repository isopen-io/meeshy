package me.meeshy.ui.component.chrome

import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.toIntSize
import me.meeshy.sdk.model.chrome.GLASS_BLUR_MIN_SDK

/**
 * Un contenu vivant (le fil) qu'un verre posé dessus laisse deviner, flouté (#26168). [GlassBackdrop] ne connaît que le
 * décor de l'écran : sans la scène, un verre cache les messages qu'il recouvre. Elle n'est enregistrée que pendant qu'un
 * verre la regarde ([isWatched]) : au repos elle ne coûte rien.
 */
@Stable
public class GlassScene internal constructor(internal val layer: GraphicsLayer, private val motion: () -> Float) {
    internal var origin: Offset by mutableStateOf(Offset.Zero)
    private var watchers: Int by mutableIntStateOf(0)

    public val isWatched: Boolean get() = watchers > 0

    /** Lu au dessin du verre : le contenu qui défile déplace ses calques sans redessiner, le verre doit donc suivre. */
    internal fun trackMotion(): Float = motion()

    internal fun watch() { watchers += 1 }
    internal fun unwatch() { watchers -= 1 }
}

public val LocalGlassScene = compositionLocalOf<GlassScene?> { null }

/** `null` avant l'API 31, où le verre est opaque. [motion] : une valeur qui change quand le contenu défile. */
@Composable
public fun rememberGlassScene(motion: () -> Float): GlassScene? {
    if (Build.VERSION.SDK_INT < GLASS_BLUR_MIN_SDK) return null
    val layer = rememberGraphicsLayer()
    val latest by rememberUpdatedState(motion)
    return remember(layer) { GlassScene(layer) { latest() } }
}

/** Le contenu que [scene] donne à voir. */
public fun Modifier.glassScene(scene: GlassScene?): Modifier = if (scene == null) {
    this
} else {
    onGloballyPositioned { scene.origin = it.positionInWindow() }.drawWithContent {
        if (scene.isWatched) {
            scene.layer.record(this, layoutDirection, size.toIntSize()) { this@drawWithContent.drawContent() }
            drawLayer(scene.layer)
        } else {
            drawContent()
        }
    }
}

@Composable
internal fun WatchGlassScene(scene: GlassScene?) {
    DisposableEffect(scene) {
        scene?.watch()
        onDispose { scene?.unwatch() }
    }
}
