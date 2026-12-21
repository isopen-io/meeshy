package me.meeshy.ui.component.bubble

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.RetryBarPhase
import me.meeshy.sdk.model.RetryBarState
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.component.kit.MeeshyProgressRingTint
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.R

/**
 * Bande orange du bord côté écran d'un envoi échoué (iOS `BubbleFailedRetryBar`) : fixe avec un
 * glyphe de rafraîchissement, au toucher spinner blanc et clignotement doux (fixe sous Réduire
 * les animations). Toute la hauteur est la cible (>= 48 dp de large) ; son clic, plus profond que
 * l'appui long de la bulle, l'emporte. Un échec qui se retire (lieu, média perdu) garde la croix.
 */
@Composable
internal fun BubbleFailedRetryBar(
    failure: BubbleFailure,
    onRetry: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val retry = rememberRetryTap(failure, onRetry)
    Box(
        contentAlignment = Alignment.CenterEnd,
        modifier = modifier
            .width(RetryBarState.MIN_TARGET_DP.dp)
            .fillMaxHeight()
            .let { base -> retry.onTap?.let { tap -> base.clickable(onClickLabel = retry.label, onClick = tap) } ?: base }
            .retrySemantics(retry),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .width(RetryBarState.BAND_WIDTH_DP.dp)
                .fillMaxHeight()
                .background(MeeshyPalette.Warning)
                .graphicsLayer { alpha = retry.opacity() },
        ) { RetryGlyph(failure, retry.retrying) }
    }
}

/**
 * La machine du renvoi, partagée par la bande de la bulle et celle de la rangée plate : le toucher n'engage un renvoi
 * qu'au repos (haptique légère, puis spinner et clignotement doux), un second toucher pendant l'envoi est ignoré, et
 * un échec qui se retire (lieu, média perdu) agit à chaque toucher. L'opacité se lit au dessin.
 */
internal class RetryTap(
    val label: String,
    val retrying: Boolean,
    val sendingText: String,
    val opacity: () -> Float,
    val onTap: (() -> Unit)?,
)

@Composable
internal fun rememberRetryTap(failure: BubbleFailure, onRetry: (() -> Unit)?): RetryTap {
    var state by remember { mutableStateOf(RetryBarState.forStatus(isFailed = true)) }
    val reduceMotion = LocalReduceMotion.current
    val haptics = rememberMeeshyHaptics()
    val blink = state.blinks(reduceMotion) && !failure.removes
    val blinkAlpha: State<Float>? = if (blink) {
        rememberInfiniteTransition(label = "retry-blink").animateFloat(
            initialValue = RetryBarState.REST_OPACITY,
            targetValue = RetryBarState.BLINK_OPACITY,
            animationSpec = infiniteRepeatable(tween(RetryBarState.BLINK_MILLIS), RepeatMode.Reverse),
            label = "retry-blink-alpha",
        )
    } else {
        null
    }
    val onTap: (() -> Unit)? = onRetry?.let { retry ->
        {
            if (failure.removes) {
                retry()
            } else if (state.phase == RetryBarPhase.Rest) {
                haptics.light()
                state = state.onTap()
                retry()
            }
        }
    }
    return RetryTap(
        label = BubbleFailedTap.label(failure),
        retrying = !failure.removes && state.phase == RetryBarPhase.Retrying,
        sendingText = stringResource(R.string.bubble_retry_sending),
        opacity = { blinkAlpha?.value ?: RetryBarState.REST_OPACITY },
        onTap = onTap,
    )
}

/** Le nom du bouton, et « Envoi… » annoncé pendant le renvoi. */
internal fun Modifier.retrySemantics(retry: RetryTap): Modifier = semantics {
    role = Role.Button
    contentDescription = retry.label
    if (retry.retrying) stateDescription = retry.sendingText
}

/** Le glyphe de la bande : l'anneau du kit qui tourne pendant le renvoi, sinon le rafraîchissement (ou la croix). */
@Composable
internal fun RetryGlyph(failure: BubbleFailure, retrying: Boolean) {
    if (retrying) {
        MeeshyProgressRing(
            progress = null,
            label = null,
            diameter = 16.dp,
            tint = MeeshyProgressRingTint.Solid(MeeshyPalette.White),
            showsPercent = false,
            sweeps = true,
        )
    } else {
        Icon(
            imageVector = BubbleFailedTap.icon(failure),
            contentDescription = null,
            tint = MeeshyPalette.White,
            modifier = Modifier.size(16.dp),
        )
    }
}
