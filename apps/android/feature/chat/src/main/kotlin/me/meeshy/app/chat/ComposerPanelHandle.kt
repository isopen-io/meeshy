package me.meeshy.app.chat

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerPanelDetent
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.collapsing
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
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
 *
 * [filters] : les filtres de l'onglet, à la place de son nom (#26178). Toute la zone se tire, puces comprises ; un toucher y
 * reste un toucher. En plein écran, une croix au bout de la zone ferme le panneau ; pas à la Galerie, dont le plein écran est
 * la photothèque du système. [search] : le champ de recherche, entre le trait et les filtres (#26246), qui se tire aussi. Le
 * blanc des cibles se superpose, leur taille ne baisse pas : la page commence sous le DESSIN de la zone.
 */
@Composable
internal fun ComposerPanelHandle(
    size: ComposerPanelSizeState,
    tabTitle: String,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    onOpenLibrary: (() -> Unit)? = null,
    search: (@Composable () -> Unit)? = null,
    filters: (@Composable () -> Unit)? = null,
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
    SideEffect { size.library = onOpenLibrary }
    Column(
        modifier.fillMaxWidth().zIndex(if (filters != null) 1f else 0f)
            .overlapped(bottom = { if (filters != null) FILTER_BLANK else PAGE_OVERLAP * (1f - size.cover()) })
            .followsFinger(composerPanelGrip(size, { close() }, { library }, spring, scope, haptics::light, density)),
    ) {
        Box {
            Column(
                modifier = Modifier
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
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                PanelBar(tabTitle.takeIf { filters == null }, size::cover)
            }
            if (filters == null && onOpenLibrary == null) ClosePanelCross(size::cover, closeLabel, close, Modifier.align(Alignment.CenterEnd))
        }
        search?.let { field -> Box(Modifier.liftsSearch(size::cover, titled = filters == null)) { field() } }
        filters?.let {
            Row(Modifier.overlapped(top = { FILTER_OVERLAP }), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { it() }
                if (onOpenLibrary == null) ClosePanelCross(size::cover, closeLabel, close)
            }
        }
    }
}

internal const val COMPOSER_PANEL_BAR_TAG = "composer-panel-bar"

/** Le trait, et sous lui le nom de l'onglet ([title]) quand le panneau prend toute la fenêtre. */
@Composable
private fun PanelBar(title: String?, cover: () -> Float) {
    if (title != null) Spacer(Modifier.collapsing(cover).height(MeeshySpacing.sm))
    Box(
        Modifier
            .testTag(COMPOSER_PANEL_BAR_TAG)
            .size(width = 36.dp, height = 4.dp)
            .clip(RoundedCornerShape(2.dp))
            .background(MeeshyTheme.tokens.textSecondary.copy(alpha = 0.4f)),
    )
    if (title != null) {
        Text(
            text = title,
            color = MeeshyTheme.tokens.textPrimary,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.collapsing(cover).padding(top = MeeshySpacing.xs, bottom = MeeshySpacing.lg).clearAndSetSemantics { },
        )
    }
}

/** La croix du plein écran : sa place vient avec la hauteur, et à la hauteur d'attachement elle n'existe pas. */
@Composable
private fun ClosePanelCross(cover: () -> Float, label: String, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val latestCover by rememberUpdatedState(cover)
    val offered by remember { derivedStateOf { latestCover() > 0f } }
    if (!offered) return
    IconButton(
        onClick = onClose,
        modifier = modifier.layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            val shown = cover()
            layout((placeable.width * shown).roundToInt(), placeable.height) {
                placeable.placeRelativeWithLayer(0, 0) { alpha = shown }
            }
        }.size(48.dp),
    ) {
        Icon(MeeshyIcons.Close, contentDescription = label, tint = MeeshyTheme.tokens.textSecondary)
    }
}

/** Le blanc d'une puce compacte, entre son dessin de 24 dp et le bord de sa cible de 48 dp. */
private val FILTER_BLANK = 12.dp

/** Les filtres remontent sur le bas de la poignée : 8 dp entre le trait et le dessin des puces. */
private val FILTER_OVERLAP = 26.dp

/**
 * Une page sans filtre commence au ras du trait tant que la poignée n'écrit pas le nom de l'onglet. Elle passe DEVANT : ses
 * champs gardent toute leur cible, et tirée elle porte le panneau comme la poignée.
 */
private val PAGE_OVERLAP = 22.dp

/** Le champ de recherche se pose à 8 dp du trait, comme les filtres sans lui ; sous le nom de l'onglet quand la poignée l'écrit. */
private val SEARCH_LIFT = FILTER_OVERLAP - FILTER_BLANK
private val SEARCH_LIFT_TITLED = 8.dp
private val SEARCH_ROW = 56.dp

/**
 * Remonte le champ sur le bas de la poignée. Avec des filtres, eux aussi remontés, sa place reste la sienne ; sans eux
 * ([titled]), la page commence juste sous lui, et la place rendue suit son ouverture.
 */
private fun Modifier.liftsSearch(cover: () -> Float, titled: Boolean): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val whole = if (titled) cover() else 0f
    val lift = SEARCH_LIFT * (1f - whole) + SEARCH_LIFT_TITLED * whole
    val open = (placeable.height / SEARCH_ROW.toPx()).coerceIn(0f, 1f)
    val spare = if (titled) (PAGE_OVERLAP * (1f - whole) - lift) * open else 0.dp
    layout(placeable.width, constraints.constrainHeight(placeable.height + spare.roundToPx())) { placeable.place(0, -lift.roundToPx()) }
}

/** Garde la taille et les touchers de l'élément, mais rend [top] à ce qui le précède et [bottom] à ce qui le suit. */
private fun Modifier.overlapped(top: () -> Dp = { 0.dp }, bottom: () -> Dp = { 0.dp }): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val above = top().roundToPx()
    val height = constraints.constrainHeight(placeable.height - above - bottom().roundToPx())
    layout(placeable.width, height) { placeable.place(0, -above) }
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

private fun ComposerPanelDetent.labelRes(): Int = when (this) {
    ComposerPanelDetent.COMPACT -> R.string.composer_panel_size_compact
    ComposerPanelDetent.MEDIUM -> R.string.composer_panel_size_medium
    ComposerPanelDetent.LARGE -> R.string.composer_panel_size_large
    ComposerPanelDetent.WHOLE -> R.string.composer_panel_size_whole
}
