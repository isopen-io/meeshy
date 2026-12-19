package me.meeshy.ui.component.kit

import androidx.compose.animation.core.EaseInOut
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import me.meeshy.ui.accessibility.LocalReduceMotion

/**
 * La distance de la pilule au bas de l'écran, que la pilule ajoute à sa hauteur pour sortir ENTIÈREMENT en se rangeant.
 * Un hôte qui s'ancre lui-même la pose par [ProvideMeeshyGlassPillStowMargin] ; le dock ([MeeshyGlassPillDock]) la pose seul.
 * Pendant iOS : `meeshyGlassPillStowMargin`.
 */
public val LocalMeeshyGlassPillStowMargin: ProvidableCompositionLocal<Dp> = compositionLocalOf { 0.dp }

/** Pour un hôte qui s'ancre lui-même : la marge basse qu'il laisse à la pilule. */
@Composable
public fun ProvideMeeshyGlassPillStowMargin(margin: Dp, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalMeeshyGlassPillStowMargin provides margin, content = content)
}

/**
 * L'horloge MONOTONE du retrait, en nanosecondes : `System.nanoTime()`, jamais l'heure murale. Un témoin la remplace par
 * celle de son horloge virtuelle ; aucun hôte n'a à la poser.
 */
internal val LocalMeeshyGlassPillClock: ProvidableCompositionLocal<() -> Long> = staticCompositionLocalOf { { System.nanoTime() } }

/** Ce que la pilule sait d'elle-même entre deux compositions : a-t-elle déjà été montrée (une pilule née rangée ne se retire pas). */
private class StowMemory {
    var wasShown: Boolean = false
}

/**
 * **Le retrait de la pilule** : rangée, elle sort par son bord et fond ; elle répond jusqu'au terme du fondu
 * ([MeeshyGlassPillPresenceRule]), et un toucher reçu pendant le retrait appelle [onRevive] sans prendre le toucher. La
 * grâce se mesure sur l'horloge monotone (`System.nanoTime`), jamais sur l'heure murale, qui peut reculer pendant le
 * fondu. Au terme, son contenu est RETIRÉ du rendu — ni toucher, ni focus, ni lecteur d'écran — en gardant sa place : le
 * toucher passe alors à la scène. Dès le début du retrait, le contenu n'est plus lu ni focalisable.
 *
 * Seules la translation et l'opacité s'animent, dans la phase de dessin : le contenu ne se recompose pas pendant le fondu.
 * La hauteur n'est lue qu'au changement de taille. Pendant iOS : `MeeshyGlassPillStowModifier`.
 */
@Composable
internal fun MeeshyGlassPillStow(
    presence: MeeshyGlassPillPresence,
    onRevive: (() -> Unit)?,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    val isStowed = presence.isStowed
    val memory = remember { StowMemory() }
    val nanoTime = LocalMeeshyGlassPillClock.current
    val stowedAt: Long? = remember(isStowed) { if (isStowed && memory.wasShown) nanoTime() else null }
    if (!isStowed) memory.wasShown = true
    val clock = remember(stowedAt) { mutableLongStateOf(stowedAt ?: 0L) }
    val millis = MeeshyGlassPillPresenceRule.durationMillis(reduceMotion)
    LaunchedEffect(stowedAt, millis) {
        if (stowedAt == null) return@LaunchedEffect
        delay(millis + GRACE_MARGIN_MILLIS)
        clock.longValue = nanoTime()
    }
    val accepts = MeeshyGlassPillPresenceRule.acceptsTouches(
        presence = presence,
        stowedFor = MeeshyGlassPillPresenceRule.stowedFor(stowedAt, clock.longValue),
        reduceMotion = reduceMotion,
    )

    val progress = animateFloatAsState(
        targetValue = if (isStowed) 1f else 0f,
        animationSpec = tween(durationMillis = millis, easing = EaseInOut),
        label = "meeshyGlassPillStow",
    )
    val travels = MeeshyGlassPillPresenceRule.leavesByItsEdge(MeeshyGlassPillPresence.Stowed, reduceMotion)
    val density = LocalDensity.current
    val marginPx = with(density) { LocalMeeshyGlassPillStowMargin.current.toPx() }
    var extent by remember { mutableIntStateOf(0) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val revives by rememberUpdatedState(onRevive)
    val canRevive = isStowed && accepts && onRevive != null

    Box(
        modifier = modifier
            .onSizeChanged {
                if (accepts) {
                    extent = it.height
                    size = it
                }
            }
            .graphicsLayer {
                val stowed = progress.value
                alpha = 1f - stowed
                if (travels) translationY = stowed * MeeshyGlassPillPresenceRule.travel(extent.toFloat(), marginPx)
            }
            .then(if (canRevive) Modifier.reviveOnTouch { revives?.invoke() } else Modifier)
            .then(if (isStowed) Modifier.clearAndSetSemantics { }.focusProperties { canFocus = false } else Modifier),
    ) {
        if (accepts) {
            content()
        } else {
            val (width, height) = with(density) { size.width.toDp() to size.height.toDp() }
            Spacer(Modifier.size(width, height))
        }
    }
}

/**
 * Un toucher reçu pendant le retrait rappelle la pilule : il est OBSERVÉ à la première passe, jamais consommé — le bouton
 * dessous reçoit le même toucher. Pendant iOS : `simultaneousGesture(TapGesture())`.
 */
private fun Modifier.reviveOnTouch(onTouch: () -> Unit): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        onTouch()
    }
}

/** Une milliseconde de plus que le fondu : l'horloge du délai ne se réveille jamais avant le terme que la loi mesure. */
private const val GRACE_MARGIN_MILLIS: Long = 1L
