package me.meeshy.app.stories

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateRotation
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.ui.story.canvas.edit.sceneObjectHoverCursor

/**
 * La phase d'un toucher sur un objet de la scène (#14207) : trois gestes qui ne se chevauchent jamais.
 * [PENDING] le doigt est posé et n'a pas dépassé la tolérance ; relâché ainsi, c'est un toucher. [MOVING] il l'a dépassée
 * (ou un second doigt s'est posé) : c'est un déplacement, et plus aucun appui long ne peut partir. [HELD] il est resté
 * immobile le temps de l'appui long : le menu s'ouvre, rien ne bouge plus jusqu'au relâcher.
 */
internal enum class SceneTouchPhase {
    PENDING, MOVING, HELD;

    /** [screenDistance] : le chemin du premier doigt depuis le posé, mesuré à l'ÉCRAN (jamais dans le calque mis à l'échelle). */
    fun afterMove(screenDistance: Float, pointers: Int, slopPx: Float): SceneTouchPhase =
        if (this == PENDING && (pointers > 1 || screenDistance > slopPx)) MOVING else this

    fun afterHold(): SceneTouchPhase = if (this == PENDING) HELD else this

    val releasesAsTap: Boolean get() = this == PENDING
}

/**
 * Ce qu'un toucher relâché déclenche sur un objet qui a plusieurs formes (#26804, #26805). [DOUBLE] : il suit de près le
 * précédent, l'objet change de forme. [WAITED] : le toucher simple changerait tout de suite d'écran (écrire le texte), il
 * attend de savoir qu'aucun second ne vient. [NOW] : partout ailleurs, le toucher simple part aussitôt, comme avant.
 */
internal enum class SceneTapVerdict {
    NOW, WAITED, DOUBLE;

    companion object {
        /** [sinceLastTap] : du relâcher du toucher précédent au posé de celui-ci ; `null` : aucun toucher à apparier. */
        fun of(sinceLastTap: Long?, window: Long, hasDouble: Boolean, tapWaits: Boolean): SceneTapVerdict = when {
            !hasDouble -> NOW
            sinceLastTap != null && sinceLastTap in 0..window -> DOUBLE
            tapWaits -> WAITED
            else -> NOW
        }
    }
}

/** Le double toucher d'un objet ; [tapWaits] : son toucher simple attend la fenêtre du second ([SceneTapVerdict.WAITED]). */
internal class SceneDoubleTap(val tapWaits: Boolean = false, val onDoubleTap: () -> Unit)

/** La pose de l'objet au moment du geste, pour ramener à l'écran ce qui se mesure dans son calque. */
internal data class SceneObjectPose(val scale: Float, val rotationDeg: Float)

/**
 * Les gestes d'un objet de la scène, en UN détecteur (#14207) : toucher → [onTap] ; toucher-déplacer → [onMove] (le
 * glissé en pixels du CANEVAS, l'objet suivant le doigt quelles que soient son échelle et sa rotation, puis le pincer et
 * la rotation) ; appui long immobile → [onLongPress] ; deux touchers rapprochés → [doubleTap], lu au moment du geste, chez les
 * seuls objets qui en ont un. La tolérance se mesure à l'écran : un objet agrandi ne la repousse
 * pas. Chaque geste se clôt par [onEnd] (un cran d'annulation). Le posé et les mouvements sont consommés : le canevas
 * dessous ne déplace pas le fond pendant qu'on déplace l'objet.
 */
internal fun Modifier.sceneObjectGestures(
    key: Any,
    pose: () -> SceneObjectPose,
    onTap: () -> Unit,
    onLongPress: (() -> Unit)?,
    onMove: (pan: Offset, zoom: Float, rotationDeg: Float) -> Unit,
    onEnd: () -> Unit,
    doubleTap: () -> SceneDoubleTap? = { null },
): Modifier = sceneObjectHoverCursor().pointerInput(key) {
    coroutineScope {
        val taps = SceneTaps(this, viewConfiguration.doubleTapTimeoutMillis, onTap, doubleTap)
        detectSceneObjectGestures(taps, pose, onLongPress, onMove, onEnd)
    }
}

/** Les touchers d'un objet, l'un après l'autre : le précédent se retient pour s'apparier au suivant. */
private class SceneTaps(
    private val scope: CoroutineScope,
    private val window: Long,
    private val onTap: () -> Unit,
    private val doubleTap: () -> SceneDoubleTap?,
) {
    private var lastReleaseAt: Long? = null
    private var waiting: Job? = null

    /** Un doigt se pose : le toucher simple qui attendait ne part plus. */
    fun pressed() {
        waiting?.cancel()
        waiting = null
    }

    fun released(pressedAt: Long, releasedAt: Long) {
        val double = doubleTap()
        val verdict = SceneTapVerdict.of(
            sinceLastTap = lastReleaseAt?.let { pressedAt - it },
            window = window,
            hasDouble = double != null,
            tapWaits = double?.tapWaits == true,
        )
        lastReleaseAt = releasedAt.takeIf { verdict != SceneTapVerdict.DOUBLE }
        when (verdict) {
            SceneTapVerdict.DOUBLE -> double?.onDoubleTap?.invoke()
            SceneTapVerdict.NOW -> onTap()
            SceneTapVerdict.WAITED -> waiting = scope.launch {
                delay(window)
                onTap()
            }
        }
    }

    /** Un déplacement ou un appui long n'est pas un toucher : il ne s'apparie à rien. */
    fun forgotten() {
        lastReleaseAt = null
    }
}

private suspend fun PointerInputScope.detectSceneObjectGestures(
    taps: SceneTaps,
    pose: () -> SceneObjectPose,
    onLongPress: (() -> Unit)?,
    onMove: (pan: Offset, zoom: Float, rotationDeg: Float) -> Unit,
    onEnd: () -> Unit,
) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        down.consume()
        taps.pressed()
        val slop = viewConfiguration.touchSlop
        val holdAt = down.uptimeMillis + viewConfiguration.longPressTimeoutMillis
        var phase = SceneTouchPhase.PENDING
        var now = down.uptimeMillis
        while (true) {
            val event: PointerEvent? = if (phase == SceneTouchPhase.PENDING && onLongPress != null) {
                withTimeoutOrNull((holdAt - now).coerceAtLeast(0L)) { awaitPointerEvent() }
            } else {
                awaitPointerEvent()
            }
            if (event == null) {
                phase = phase.afterHold()
                onLongPress?.invoke()
                continue
            }
            now = event.changes.maxOf { it.uptimeMillis }
            if (event.changes.none { it.pressed }) break
            if (phase == SceneTouchPhase.PENDING) {
                val first = event.changes.firstOrNull { it.id == down.id }
                val travelled = first?.let { (it.position - down.position).getDistance() * pose().scale } ?: Float.MAX_VALUE
                phase = phase.afterMove(travelled, event.changes.count { it.pressed }, slop)
                if (phase == SceneTouchPhase.PENDING && now >= holdAt && onLongPress != null) {
                    phase = phase.afterHold()
                    onLongPress()
                }
            }
            if (phase == SceneTouchPhase.MOVING) {
                val pan = event.calculatePan()
                val zoom = event.calculateZoom()
                val rotation = event.calculateRotation()
                if (pan != Offset.Zero || zoom != 1f || rotation != 0f) {
                    val current = pose()
                    onMove(PlacedMediaPan.toCanvas(pan, current.scale, current.rotationDeg), zoom, rotation)
                }
            }
            event.changes.forEach { if (it.positionChanged()) it.consume() }
        }
        if (phase.releasesAsTap) taps.released(down.uptimeMillis, now) else taps.forgotten()
        onEnd()
    }
}
