package me.meeshy.app.chat

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitVerticalTouchSlopOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerPanelDetent
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le ressort du panneau ; `null` sous « réduire les animations » : la hauteur se pose d'un coup. */
@Composable
internal fun composerPanelSpring(): AnimationSpec<Float>? =
    if (LocalReduceMotion.current) null else remember { composerRise() }

/**
 * La poignée du panneau d'ajout (#26142, iOS `ComposerPanelGrabHandle`) : l'onglet OUVERT suit le doigt et se pose sur une
 * hauteur ; tout en bas, le panneau se referme. Elle ne change jamais d'onglet. [onOpenLibrary], servi à la Galerie seule :
 * la montée vers le cran le plus haut ouvre la photothèque du système, qui prolonge le geste. TalkBack, qui
 * ne peut pas glisser, reçoit « Agrandir » et « Réduire » avec le nom de l'onglet ([tabTitle]), que la poignée affiche quand
 * il prend toute la fenêtre. La cible tactile fait au moins 48 dp.
 */
@Composable
internal fun ComposerPanelHandle(
    size: ComposerPanelSizeState,
    tabTitle: String,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    onOpenLibrary: (() -> Unit)? = null,
) {
    val haptics = rememberMeeshyHaptics()
    val density = LocalDensity.current.density
    val spring = composerPanelSpring()
    val springNow by rememberUpdatedState(spring)
    val scope = rememberCoroutineScope()
    val close by rememberUpdatedState(onClose)
    val library by rememberUpdatedState(onOpenLibrary)
    ComposerPanelLibraryFold(size)
    val label = stringResource(R.string.composer_panel_handle_label)
    val growLabel = stringResource(R.string.composer_panel_handle_grow, tabTitle)
    val shrinkLabel = stringResource(R.string.composer_panel_handle_shrink, tabTitle)
    val closeLabel = stringResource(R.string.composer_panel_handle_close)
    val detent = size.detent
    val sizeLabel = stringResource(detent.labelRes())
    val served = size.detents
    val above = served?.step(detent, up = true) ?: detent
    val climbsToLibrary = onOpenLibrary != null && served?.reachesTop(detent, above) == true
    val libraryLabel = stringResource(R.string.composer_panel_handle_open_library)
    fun stepTo(up: Boolean): Boolean {
        scope.launch { size.step(up, spring, library) }
        return true
    }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .semantics(mergeDescendants = true) {
                contentDescription = label
                stateDescription = "$tabTitle, $sizeLabel"
                customActions = listOfNotNull(
                    CustomAccessibilityAction(if (climbsToLibrary) libraryLabel else growLabel) { stepTo(up = true) }
                        .takeIf { above != detent },
                    CustomAccessibilityAction(shrinkLabel) { stepTo(up = false) }
                        .takeIf { served != null && served.step(detent, up = false) != detent },
                    CustomAccessibilityAction(closeLabel) { close(); true },
                )
            }
            .followsFinger(
                onGrab = { size.grab() },
                onDrag = { delta -> size.drag(delta / density) },
                onRelease = { velocity ->
                    scope.launch {
                        if (size.release(velocity / density, springNow, library, onDetentChange = haptics::light)) {
                            haptics.light()
                            close()
                        }
                    }
                },
            ),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs, Alignment.CenterVertically),
    ) {
        Box(
            Modifier
                .size(width = 36.dp, height = 4.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(MeeshyTheme.tokens.textSecondary.copy(alpha = 0.4f)),
        )
        if (detent == ComposerPanelDetent.WHOLE) {
            Text(
                text = tabTitle,
                color = MeeshyTheme.tokens.textSecondary,
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clearAndSetSemantics { },
            )
        }
    }
}

/**
 * L'écran passe derrière la photothèque : l'onglet entier s'y replie. Si elle ne l'a jamais caché tout à fait, il redescend
 * au retour.
 */
@Composable
private fun ComposerPanelLibraryFold(size: ComposerPanelSizeState) {
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { size.foldUnderLibrary() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { size.foldUnderLibrary() }
}

/**
 * Le doigt lu dans le repère de la RACINE : la poignée monte avec lui, un déplacement lu dans son propre repère en perdrait
 * la moitié et tremblerait. Un geste repris par le système se relâche sans vitesse.
 */
private fun Modifier.followsFinger(
    onGrab: () -> Unit,
    onDrag: (deltaPx: Float) -> Unit,
    onRelease: (velocityPxPerSecond: Float) -> Unit,
): Modifier = composed {
    val anchor = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val grab by rememberUpdatedState(onGrab)
    val drag by rememberUpdatedState(onDrag)
    val release by rememberUpdatedState(onRelease)
    fun rootY(change: PointerInputChange): Float? =
        anchor[0]?.takeIf { it.isAttached }?.localToRoot(change.position)?.y
    onPlaced { anchor[0] = it }.pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val start = awaitVerticalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() } ?: return@awaitEachGesture
            val tracker = VelocityTracker()
            var last = rootY(start) ?: return@awaitEachGesture
            tracker.addPosition(start.uptimeMillis, Offset(0f, last))
            grab()
            var velocity = 0f
            try {
                while (true) {
                    val change = awaitPointerEvent().changes.firstOrNull { it.id == start.id } ?: break
                    if (change.isConsumed) break
                    val now = rootY(change) ?: break
                    tracker.addPosition(change.uptimeMillis, Offset(0f, now))
                    if (now != last) drag(now - last)
                    last = now
                    change.consume()
                    if (!change.pressed) {
                        velocity = tracker.calculateVelocity().y
                        break
                    }
                }
            } finally {
                release(velocity)
            }
        }
    }
}

private fun ComposerPanelDetent.labelRes(): Int = when (this) {
    ComposerPanelDetent.COMPACT -> R.string.composer_panel_size_compact
    ComposerPanelDetent.MEDIUM -> R.string.composer_panel_size_medium
    ComposerPanelDetent.LARGE -> R.string.composer_panel_size_large
    ComposerPanelDetent.WHOLE -> R.string.composer_panel_size_whole
}
