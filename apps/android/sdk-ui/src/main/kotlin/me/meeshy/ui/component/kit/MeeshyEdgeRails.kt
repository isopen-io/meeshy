package me.meeshy.ui.component.kit

import androidx.compose.animation.core.EaseInOut
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import me.meeshy.ui.accessibility.LocalReduceMotion

// region Les deux rails

/**
 * **Les rails d'actions des bords** (K12) : deux rails verticaux de verre, au bord de début et au bord de fin de leur
 * conteneur. Courts et sans texte quand ils sortent à la demande et se rangent par leur bord ; libellés, avec un en-tête,
 * quand la place existe et qu'ils restent sortis.
 *
 * L'hôte choisit tout ce qui est produit : les actions, leur ordre, leurs mots, la présentation (élue par la place libre
 * autour du contenu, jamais par la classe de taille) et la visibilité. Ce composant ne porte aucune chaîne traduite et ne
 * nomme aucun type d'écran. Il occupe son conteneur (les rails se centrent dans la hauteur qu'on lui donne) et ne prend
 * le toucher que sur les boutons.
 *
 * - Un rail sans entrée n'existe pas.
 * - [onAction] part une fois, au relâcher dans la cible, avec un impact léger.
 * - [custom] rend les emplacements [MeeshyEdgeRailEntry.Custom] (Coller, une rangée enveloppée dans un menu) : une cellule de
 *   44 × 44 en court (la cible déborde jusqu à 48), une rangée de 44 de haut en libellé. Le contenu d'un emplacement porte son propre état.
 *
 * Les rappels sont lus au moment du geste : un hôte qui se recompose avec de nouvelles lambdas ne recompose ni les rails ni
 * leurs rangées. Pendant iOS : `MeeshyEdgeRails`.
 */
@Composable
public fun MeeshyEdgeRails(
    leading: MeeshyEdgeRailSpec? = null,
    trailing: MeeshyEdgeRailSpec? = null,
    onAction: (String) -> Unit,
    modifier: Modifier = Modifier,
    presentation: MeeshyEdgeRailsPresentation = MeeshyEdgeRailsPresentation.Compact,
    visibility: MeeshyEdgeRailsVisibility = MeeshyEdgeRailsVisibility.Shown,
    tone: MeeshyGlassTone? = null,
    edgeInset: Dp = MeeshyEdgeRailsRecipe.defaultEdgeInset.dp,
    safeInset: Dp = 0.dp,
    leadingClearance: MeeshyEdgeRailClearance = MeeshyEdgeRailClearance.Zero,
    trailingClearance: MeeshyEdgeRailClearance = MeeshyEdgeRailClearance.Zero,
    onLongPress: ((String) -> Unit)? = null,
    custom: (@Composable (id: String, presentation: MeeshyEdgeRailsPresentation) -> Unit)? = null,
) {
    val stableAction = rememberStableAction(onAction)
    val stableLongPress = rememberStableLongPress(onLongPress)
    Box(modifier.fillMaxSize()) {
        MeeshyEdgeRail(
            spec = leading, side = MeeshyEdgeRailSide.Leading, onAction = stableAction, presentation = presentation,
            visibility = visibility, tone = tone, edgeInset = edgeInset, safeInset = safeInset, clearance = leadingClearance,
            onLongPress = stableLongPress, custom = custom,
        )
        MeeshyEdgeRail(
            spec = trailing, side = MeeshyEdgeRailSide.Trailing, onAction = stableAction, presentation = presentation,
            visibility = visibility, tone = tone, edgeInset = edgeInset, safeInset = safeInset, clearance = trailingClearance,
            onLongPress = stableLongPress, custom = custom,
        )
    }
}

// endregion

// region Un rail

/**
 * **Un rail seul**, posé par l'hôte (le viseur n'en garde qu'un). [spec] nul : l'hôte veut le rail rangé. Un rail monté déjà
 * demandé s'affiche à sa place, sans entrer : l'entrée et le rangement se jouent quand la demande change.
 *
 * - Court : il sort et se range par SON bord (translation et opacité, 300 ms, interruptible) ; un rail qui repart garde sa
 *   dernière liste, répond au toucher jusqu'au bout, puis se démonte (ni minuteur, ni animation retenus). « Réduire les
 *   animations » : un fondu de 150 ms, rien ne se déplace.
 * - Libellé : jamais de translation. [MeeshyEdgeRailsVisibility.Shown], `Dimmed` (42 %, inerte, hors lecteur d'écran et hors
 *   focus) et `Hidden` (invisible, la place reste) se fondent en 180 ms.
 *
 * La présence vit au-dessus des deux présentations : un rail rangé ou changé pendant qu'il est libellé ne revient jamais, en
 * court, avec une liste périmée. Seules la translation et l'opacité s'animent, en phase de dessin. Pendant iOS : `MeeshyEdgeRail`.
 */
@Composable
public fun MeeshyEdgeRail(
    spec: MeeshyEdgeRailSpec?,
    side: MeeshyEdgeRailSide,
    onAction: (String) -> Unit,
    modifier: Modifier = Modifier,
    presentation: MeeshyEdgeRailsPresentation = MeeshyEdgeRailsPresentation.Compact,
    visibility: MeeshyEdgeRailsVisibility = MeeshyEdgeRailsVisibility.Shown,
    tone: MeeshyGlassTone? = null,
    edgeInset: Dp = MeeshyEdgeRailsRecipe.defaultEdgeInset.dp,
    safeInset: Dp = 0.dp,
    clearance: MeeshyEdgeRailClearance = MeeshyEdgeRailClearance.Zero,
    onLongPress: ((String) -> Unit)? = null,
    custom: (@Composable (id: String, presentation: MeeshyEdgeRailsPresentation) -> Unit)? = null,
) {
    val reduceMotion = LocalReduceMotion.current
    val stableAction = rememberStableAction(onAction)
    val stableLongPress = rememberStableLongPress(onLongPress)
    val wanted = remember(spec, visibility) { MeeshyEdgeRailSpec.wanted(spec, visibility) }
    var presence by remember { mutableStateOf(MeeshyEdgeRailsPresence<MeeshyEdgeRailSpec>().wants(wanted).settled()) }
    LaunchedEffect(wanted) { presence = presence.wants(wanted) }
    LaunchedEffect(presence.phase) {
        when (presence.phase) {
            MeeshyEdgeRailsPresence.Phase.Entering -> {
                delay(MeeshyEdgeRailsRecipe.SETTLE_MILLIS)
                presence = presence.settled()
            }
            MeeshyEdgeRailsPresence.Phase.Leaving -> {
                delay(MeeshyEdgeRailsRecipe.slideMillis(reduceMotion).toLong())
                presence = presence.exited()
            }
            MeeshyEdgeRailsPresence.Phase.Absent, MeeshyEdgeRailsPresence.Phase.Present -> Unit
        }
    }
    val place = EdgeRailPlace(side = side, edgeInset = edgeInset, safeInset = safeInset, clearance = clearance)

    Box(modifier.fillMaxSize()) {
        when (presentation) {
            MeeshyEdgeRailsPresentation.Compact -> CompactLayer(
                presence = presence, place = place, visibility = visibility, tone = tone,
                onAction = stableAction, onLongPress = stableLongPress, custom = custom,
            )
            is MeeshyEdgeRailsPresentation.Labeled -> LabeledLayer(
                spec = spec, width = presentation.width, place = place, visibility = visibility, tone = tone,
                onAction = stableAction, onLongPress = stableLongPress, custom = custom,
            )
        }
    }
}

/** Où le rail se pose : son côté, ses marges au bord et ce que l'hôte garde libre autour de lui. */
private class EdgeRailPlace(
    val side: MeeshyEdgeRailSide,
    val edgeInset: Dp,
    val safeInset: Dp,
    val clearance: MeeshyEdgeRailClearance,
) {
    val alignment: Alignment
        get() = if (side == MeeshyEdgeRailSide.Leading) Alignment.CenterStart else Alignment.CenterEnd

    fun frame(): Modifier = Modifier
        .fillMaxSize()
        .padding(top = clearance.top, bottom = clearance.bottom)
        .padding(horizontal = safeInset + edgeInset + clearance.inline)
}

@Composable
private fun CompactLayer(
    presence: MeeshyEdgeRailsPresence<MeeshyEdgeRailSpec>,
    place: EdgeRailPlace,
    visibility: MeeshyEdgeRailsVisibility,
    tone: MeeshyGlassTone?,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
    custom: (@Composable (String, MeeshyEdgeRailsPresentation) -> Unit)?,
) {
    val reduceMotion = LocalReduceMotion.current
    val isRightToLeft = LocalLayoutDirection.current == LayoutDirection.Rtl
    val density = LocalDensity.current
    val away = animateFloatAsState(
        targetValue = if (presence.isAway) 1f else 0f,
        animationSpec = tween(durationMillis = MeeshyEdgeRailsRecipe.slideMillis(reduceMotion), easing = EaseInOut),
        label = "meeshyEdgeRailAway",
    )
    val dim = animateFloatAsState(
        targetValue = if (visibility == MeeshyEdgeRailsVisibility.Dimmed) MeeshyEdgeRailsRecipe.DIMMED_OPACITY else 1f,
        animationSpec = tween(durationMillis = MeeshyEdgeRailsRecipe.dimMillis(reduceMotion), easing = EaseInOut),
        label = "meeshyEdgeRailDim",
    )
    val awayPx = with(density) {
        MeeshyEdgeRailsRecipe.travel(
            side = place.side, isRightToLeft = isRightToLeft, edgeInset = place.edgeInset.value, safeInset = place.safeInset.value,
            isAway = true, reduceMotion = reduceMotion,
        ).dp.toPx()
    }
    val content = presence.content ?: return
    Box(place.frame(), contentAlignment = place.alignment) {
        EdgeRailCompactBody(
            spec = content,
            tone = tone,
            servesTouch = presence.acceptsTouch && visibility != MeeshyEdgeRailsVisibility.Dimmed,
            onAction = onAction,
            onLongPress = onLongPress,
            custom = custom,
            modifier = Modifier.graphicsLayer {
                translationX = awayPx * away.value
                alpha = (1f - away.value) * dim.value
            },
            isSilent = !MeeshyEdgeRailsRecipe.isReadByScreenReader(visibility),
        )
    }
}

@Composable
private fun LabeledLayer(
    spec: MeeshyEdgeRailSpec?,
    width: MeeshyEdgeRailWidth,
    place: EdgeRailPlace,
    visibility: MeeshyEdgeRailsVisibility,
    tone: MeeshyGlassTone?,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
    custom: (@Composable (String, MeeshyEdgeRailsPresentation) -> Unit)?,
) {
    val reduceMotion = LocalReduceMotion.current
    val content = remember(spec) { spec?.normalized } ?: return
    val opacity = animateFloatAsState(
        targetValue = MeeshyEdgeRailsRecipe.opacity(visibility),
        animationSpec = tween(durationMillis = MeeshyEdgeRailsRecipe.dimMillis(reduceMotion), easing = EaseInOut),
        label = "meeshyEdgeRailVisibility",
    )
    Box(place.frame(), contentAlignment = place.alignment) {
        EdgeRailLabeledBody(
            spec = content,
            width = width,
            tone = tone,
            servesTouch = MeeshyEdgeRailsRecipe.servesTouch(visibility),
            onAction = onAction,
            onLongPress = onLongPress,
            custom = custom,
            modifier = Modifier.graphicsLayer { alpha = opacity.value },
            isSilent = !MeeshyEdgeRailsRecipe.isReadByScreenReader(visibility),
        )
    }
}

// endregion

/** Le rappel d'action est lu au geste : sa lambda ne change jamais d'identité, donc rien ne se recompose quand l'hôte le fait. */
@Composable
private fun rememberStableAction(onAction: (String) -> Unit): (String) -> Unit {
    val latest = rememberUpdatedState(onAction)
    return remember { { id: String -> latest.value(id) } }
}

/** Idem pour l'appui long ; sans rappel, aucun geste n'est posé. */
@Composable
private fun rememberStableLongPress(onLongPress: ((String) -> Unit)?): ((String) -> Unit)? {
    val latest = rememberUpdatedState(onLongPress)
    val stable: (String) -> Unit = remember { { id: String -> latest.value?.invoke(id) } }
    return if (onLongPress == null) null else stable
}
