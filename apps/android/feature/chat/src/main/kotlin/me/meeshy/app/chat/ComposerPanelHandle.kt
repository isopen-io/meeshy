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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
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
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerPanelDetent
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.collapsing
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le ressort du panneau ; `null` sous « réduire les animations » : la hauteur se pose d'un coup. */
@Composable
internal fun composerPanelSpring(): AnimationSpec<Float>? =
    if (LocalReduceMotion.current) null else remember { composerRise() }

/**
 * La poignée du panneau d'ajout (#26142, #26155, iOS `ComposerPanelGrabHandle`) : l'onglet OUVERT suit le doigt et reste où
 * il s'arrête ; tout en bas, le panneau se referme. Elle ne change jamais d'onglet. [onOpenLibrary], servi à la Galerie seule :
 * l'arrivée tout en haut ouvre la photothèque du système, qui prolonge le geste. TalkBack, qui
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
    val scope = rememberCoroutineScope()
    val close by rememberUpdatedState(onClose)
    val library by rememberUpdatedState(onOpenLibrary)
    ComposerPanelLibraryFold(size)
    val label = stringResource(R.string.composer_panel_handle_label)
    val growLabel = stringResource(R.string.composer_panel_handle_grow, tabTitle)
    val shrinkLabel = stringResource(R.string.composer_panel_handle_shrink, tabTitle)
    val closeLabel = stringResource(R.string.composer_panel_handle_close)
    val served = size.detents
    val resting = served?.let(size::restingDp) ?: 0f
    val above = served?.step(resting, up = true)
    val below = served?.step(resting, up = false)
    val sizeLabel = stringResource((served?.nearest(resting) ?: ComposerPanelDetent.COMPACT).labelRes())
    val climbsToLibrary = onOpenLibrary != null && above != null && served.reachesTop(resting, served.height(above))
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
                        .takeIf { above != null },
                    CustomAccessibilityAction(shrinkLabel) { stepTo(up = false) }
                        .takeIf { below != null },
                    CustomAccessibilityAction(closeLabel) { close(); true },
                )
            }
            .followsFinger(
                travelPx = { size.travelPx(density) },
                onGrab = { size.grab() },
                onDrag = { delta -> size.drag(delta / density) },
                onRelease = {
                    if (size.release(library)) {
                        haptics.light()
                        close()
                    }
                },
            ),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            Modifier
                .size(width = 36.dp, height = 4.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(MeeshyTheme.tokens.textSecondary.copy(alpha = 0.4f)),
        )
        Text(
            text = tabTitle,
            color = MeeshyTheme.tokens.textPrimary,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.collapsing(size::cover).padding(top = MeeshySpacing.xs, bottom = MeeshySpacing.lg).clearAndSetSemantics { },
        )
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
 * la moitié et tremblerait. Et la zone qui écoute le doigt reste où il l'a prise ([travelPx] la retient) : si elle montait
 * avec lui, le doigt n'y bougerait plus, Compose tairait l'évènement, et le panneau avancerait par à-coups. Un doigt immobile n'écrit rien ; un geste repris par le système se relâche où il en est.
 */
private fun Modifier.followsFinger(
    travelPx: () -> Int,
    onGrab: () -> Unit,
    onDrag: (deltaPx: Float) -> Unit,
    onRelease: () -> Unit,
): Modifier = composed {
    val anchor = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val grab by rememberUpdatedState(onGrab)
    val drag by rememberUpdatedState(onDrag)
    val release by rememberUpdatedState(onRelease)
    fun rootY(change: PointerInputChange): Float? =
        anchor[0]?.takeIf { it.isAttached }?.localToRoot(change.position)?.y
    offset { IntOffset(0, -travelPx()) }.onPlaced { anchor[0] = it }.pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val start = awaitVerticalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() } ?: return@awaitEachGesture
            var last = rootY(start) ?: return@awaitEachGesture
            grab()
            try {
                while (true) {
                    val change = awaitPointerEvent().changes.firstOrNull { it.id == start.id } ?: break
                    if (change.isConsumed) break
                    val now = rootY(change) ?: break
                    if (now != last) drag(now - last)
                    last = now
                    change.consume()
                    if (!change.pressed) break
                }
            } finally {
                release()
            }
        }
    }.offset { IntOffset(0, travelPx()) }
}

private fun ComposerPanelDetent.labelRes(): Int = when (this) {
    ComposerPanelDetent.COMPACT -> R.string.composer_panel_size_compact
    ComposerPanelDetent.MEDIUM -> R.string.composer_panel_size_medium
    ComposerPanelDetent.LARGE -> R.string.composer_panel_size_large
    ComposerPanelDetent.WHOLE -> R.string.composer_panel_size_whole
}
