package me.meeshy.app.conversations

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.clearAndSetSemantics
import me.meeshy.ui.accessibility.LocalReduceMotion

/**
 * L'aperçu d'une rangée est-il ouvert ? Miroir de `LongPressPeekPresence` (iOS). Seules les surfaces flottantes de
 * la liste le lisent, par [ConcealedUnderLongPressPeek] : la liste elle-même ne recompose pas.
 */
@Stable
internal class LongPressPeekPresence {
    private var openCount by mutableIntStateOf(0)

    val isOpen: Boolean get() = openCount > 0

    fun open() {
        openCount += 1
    }

    fun close() {
        openCount = (openCount - 1).coerceAtLeast(0)
    }
}

/** Ce que devient une surface flottante pendant que l'aperçu est ouvert (iOS `LongPressPeekConcealment`). */
internal object LongPressPeekConcealment {
    fun alpha(peekIsOpen: Boolean): Float = if (peekIsOpen) 0f else 1f
}

internal val LocalLongPressPeekPresence = staticCompositionLocalOf<LongPressPeekPresence?> { null }

/** L'aperçu se déclare ouvert le temps qu'il est monté. */
@Composable
internal fun AnnounceLongPressPeek() {
    val presence = LocalLongPressPeekPresence.current ?: return
    DisposableEffect(presence) {
        presence.open()
        onDispose { presence.close() }
    }
}

/**
 * #22604 — une surface flottante (la barre de recherche) s'efface sous l'aperçu ouvert : invisible et absente du
 * lecteur d'écran, sans quitter la mise en page — la liste ne bouge pas d'un pixel.
 */
@Composable
internal fun ConcealedUnderLongPressPeek(content: @Composable () -> Unit) {
    val isOpen = LocalLongPressPeekPresence.current?.isOpen == true
    val concealAlpha by animateFloatAsState(
        targetValue = LongPressPeekConcealment.alpha(isOpen),
        animationSpec = tween(durationMillis = if (LocalReduceMotion.current) 0 else CONCEAL_MILLIS),
        label = "longPressPeekConcealment",
    )
    val hidden = if (isOpen) Modifier.clearAndSetSemantics { } else Modifier
    Box(Modifier.graphicsLayer { alpha = concealAlpha }.then(hidden)) { content() }
}

private const val CONCEAL_MILLIS = 180
