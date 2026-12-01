package me.meeshy.ui.component.kit

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.State
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import kotlin.math.roundToInt
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyMediaChromeColors

/**
 * **Pose le menu d'un objet par-dessus son hôte** (K18) : à poser dans la boîte de l'hôte, après son contenu ; il remplit
 * son parent et ne dessine rien tant que [open] est faux. Le menu s'ancre au contrôle (…) que [anchor] a publié par
 * [meeshyObjectMenuAnchor], JAMAIS à un appui long : l'hôte bascule [open] au toucher du (…).
 *
 * - Le choix ferme le menu PUIS remet l'`id` à [onSelect], une fois chacun, avec un `light` par le site unique d'haptique.
 * - [onDismissRequest] est le chemin UNIQUE de la fermeture : toucher dehors (consommé, il ne désélectionne rien),
 *   Échap, retour matériel, échappement du lecteur d'écran, liste vide, ancre disparue.
 * - L'assombrissement de la scène est à l'hôte, qui sait ce qu'elle est ; [backdrop] `Dim` pose le voile doux sur tout le
 *   conteneur.
 * - Le menu est un frère en surimpression : le contenu de l'hôte ne se recompose ni à l'ouverture, ni à la fermeture, ni
 *   à l'appui. Il ne s'anime qu'en échelle et en opacité (graphicsLayer, lu en phase de dessin), n'est monté
 *   qu'ouvert et se démonte après sa sortie ; rien n'est retenu ensuite. Le verre est celui de K01, dans l'arbre de l'hôte.
 * - Le focus va à la première ligne à l'ouverture, et revient au (…) à la fermeture.
 *
 * Pendant iOS : `.meeshyObjectMenu(isPresented:label:items:…onSelect:)`.
 */
@Composable
@Suppress("LongParameterList")
public fun MeeshyObjectMenuHost(
    open: Boolean,
    label: String,
    items: List<MeeshyObjectMenuItem>,
    anchor: MeeshyObjectMenuAnchorState,
    onSelect: (String) -> Unit,
    onDismissRequest: () -> Unit,
    modifier: Modifier = Modifier,
    header: String? = null,
    preferredEdge: MeeshyObjectMenuEdge = MeeshyObjectMenuEdge.Above,
    alignment: MeeshyObjectMenuAlignment = MeeshyObjectMenuAlignment.End,
    backdrop: MeeshyObjectMenuBackdrop = MeeshyObjectMenuBackdrop.Clear,
    tone: MeeshyGlassTone? = null,
    haptic: MeeshyObjectMenuHaptic = MeeshyObjectMenuHaptic.Light,
    dismissLabel: String = stringResource(R.string.kit_object_menu_dismiss),
    pressedItemId: String? = null,
) {
    assert(label.isNotEmpty()) { "MeeshyObjectMenuHost : le nom du menu est obligatoire et non vide" }
    val reduceMotion = LocalReduceMotion.current
    val motion = remember(reduceMotion) { MeeshyObjectMenuMotion.resolve(reduceMotion) }
    val rows = remember(items) { MeeshyObjectMenuOrder.resolve(items) }
    val chrome = MeeshyObjectMenuChrome.resolve(rows.size, header, backdrop)
    val currentDismiss = rememberUpdatedState(onDismissRequest)
    val currentSelect = rememberUpdatedState(onSelect)
    val currentHaptic = rememberUpdatedState(haptic)
    val isOpen = open && chrome.showsMenu
    val presence = rememberMenuPresence(open = isOpen, motion = motion)
    val hasAnchor by remember(anchor) { derivedStateOf { anchor.control != null } }
    val firstRowFocus = remember { FocusRequester() }

    DismissalEffects(
        open = open,
        rowCount = rows.size,
        hasAnchor = hasAnchor,
        anchor = anchor,
        onDismiss = { currentDismiss.value() },
    )
    if (open) BackHandler(onBack = { currentDismiss.value() })

    var layout by remember { mutableStateOf<MenuHostLayout?>(null) }
    Box(
        modifier
            .fillMaxSize()
            .onGloballyPositioned { coordinates ->
                layout = MenuHostLayout(coordinates.boundsInRoot(), coordinates.findRootCoordinates().size.let { Size(it.width.toFloat(), it.height.toFloat()) })
            },
    ) {
        if (presence.isMounted) {
            val haptics = rememberMeeshyHaptics()
            val choose: (String) -> Unit = remember(haptics) {
                { id ->
                    MeeshyObjectMenuChoice.commit(
                        id = id,
                        haptic = currentHaptic.value,
                        playHaptic = { haptics.light() },
                        dismiss = { currentDismiss.value() },
                        select = { currentSelect.value(it) },
                    )
                }
            }
            MenuLayers(
                isActive = isOpen,
                presence = presence,
                motion = motion,
                label = label,
                dismissLabel = dismissLabel,
                items = items,
                header = header,
                chrome = chrome,
                anchor = anchor,
                layout = layout,
                preferredEdge = preferredEdge,
                alignment = alignment,
                tone = tone,
                pressedItemId = pressedItemId,
                firstRowFocus = firstRowFocus,
                onSelect = choose,
                onDismiss = { currentDismiss.value() },
            )
        }
    }
}

/** Où est l'hôte : son cadre dans la racine et la taille de la racine, en pixels. */
private data class MenuHostLayout(val bounds: Rect, val window: Size)

/** La présence du menu : monté de l'ouverture à la fin de la sortie, et l'avancement (0 → 1) de l'entrée. */
private class MenuPresence(val progress: Animatable<Float, AnimationVector1D>, mounted: State<Boolean>) {
    val isMounted: Boolean by mounted
}

@Composable
private fun rememberMenuPresence(open: Boolean, motion: MeeshyObjectMenuMotion): MenuPresence {
    val progress = remember { Animatable(0f) }
    val mounted = remember { mutableStateOf(open) }
    LaunchedEffect(open, motion) {
        if (open) {
            mounted.value = true
            progress.animateTo(1f, tween(motion.enterMilliseconds, easing = FastOutSlowInEasing))
        } else if (mounted.value) {
            progress.animateTo(0f, tween(motion.exitMilliseconds, easing = FastOutLinearInEasing))
            mounted.value = false
        }
    }
    return remember(progress, mounted) { MenuPresence(progress, mounted) }
}

/** Les fermetures d'office (liste vide, ancre disparue) et le focus rendu au (…) quand le menu se ferme. */
@Composable
private fun DismissalEffects(
    open: Boolean,
    rowCount: Int,
    hasAnchor: Boolean,
    anchor: MeeshyObjectMenuAnchorState,
    onDismiss: () -> Unit,
) {
    val dismiss = rememberUpdatedState(onDismiss)
    LaunchedEffect(open, rowCount) {
        if (MeeshyObjectMenuDismissal.isEmpty(isPresented = open, rowCount = rowCount)) dismiss.value()
    }
    val hadAnchor = remember { mutableStateOf(false) }
    LaunchedEffect(open, hasAnchor) {
        if (MeeshyObjectMenuDismissal.anchorLost(isPresented = open, hadAnchor = hadAnchor.value, hasAnchor = hasAnchor)) dismiss.value()
        hadAnchor.value = hasAnchor
    }
    val wasOpen = remember { mutableStateOf(open) }
    LaunchedEffect(open) {
        if (wasOpen.value && !open) runCatching { anchor.focusRequester.requestFocus() }
        wasOpen.value = open
    }
}

@Composable
@Suppress("LongParameterList")
private fun MenuLayers(
    isActive: Boolean,
    presence: MenuPresence,
    motion: MeeshyObjectMenuMotion,
    label: String,
    dismissLabel: String,
    items: List<MeeshyObjectMenuItem>,
    header: String?,
    chrome: MeeshyObjectMenuChrome,
    anchor: MeeshyObjectMenuAnchorState,
    layout: MenuHostLayout?,
    preferredEdge: MeeshyObjectMenuEdge,
    alignment: MeeshyObjectMenuAlignment,
    tone: MeeshyGlassTone?,
    pressedItemId: String?,
    firstRowFocus: FocusRequester,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val density = LocalDensity.current
    val fontScale = density.fontScale
    val isRightToLeft = LocalLayoutDirection.current == LayoutDirection.Rtl
    val safe = WindowInsets.safeDrawing
    val safeInsets = MeeshyObjectMenuInsets(
        top = safe.getTop(density) / density.density,
        left = safe.getLeft(density, LocalLayoutDirection.current) / density.density,
        bottom = safe.getBottom(density) / density.density,
        right = safe.getRight(density, LocalLayoutDirection.current) / density.density,
    )
    val rowCount = remember(items) { MeeshyObjectMenuOrder.resolve(items).size }
    var measuredPx by remember { mutableStateOf<Int?>(null) }
    val control = anchor.control
    val placement = if (layout != null && control != null) {
        val scale = density.density
        val menuHeight = measuredPx?.let { it / scale }
            ?: MeeshyObjectMenuRecipe.estimatedHeight(rowCount, chrome.showsHeader)
        MeeshyObjectMenuPlacement.resolve(
            control = control.toLocalDp(layout.bounds, scale),
            surface = anchor.surface?.toLocalDp(layout.bounds, scale),
            menu = Size(MeeshyObjectMenuRecipe.width(MeeshyObjectMenuRecipe.isAccessibilitySize(fontScale)), menuHeight),
            container = Size(layout.bounds.width / scale, layout.bounds.height / scale),
            insets = MeeshyObjectMenuInsets.within(
                safe = safeInsets,
                host = Rect(layout.bounds.left / scale, layout.bounds.top / scale, layout.bounds.right / scale, layout.bounds.bottom / scale),
                window = Size(layout.window.width / scale, layout.window.height / scale),
            ),
            preferredEdge = preferredEdge,
            alignment = alignment,
            isRightToLeft = isRightToLeft,
        )
    } else {
        null
    }

    Scrim(chrome.showsScrim, isActive, presence, dismissLabel, onDismiss)
    if (placement == null) return
    LaunchedEffect(isActive) {
        if (isActive) {
            withFrameNanos { }
            runCatching { firstRowFocus.requestFocus() }
        }
    }
    val scale = density.density
    val announced = if (isActive) {
        Modifier.semantics {
            isTraversalGroup = true
            traversalIndex = 0f
            paneTitle = label
            customActions = listOf(CustomAccessibilityAction(dismissLabel) { onDismiss(); true })
        }
    } else {
        Modifier.clearAndSetSemantics {}
    }
    Box(
        Modifier
            .offset { IntOffset((placement.frame.left * scale).roundToInt(), (placement.frame.top * scale).roundToInt()) }
            .graphicsLayer {
                val progress = presence.progress.value
                alpha = progress
                val grown = lerp(motion.scale, 1f, progress)
                scaleX = grown
                scaleY = grown
                transformOrigin = TransformOrigin(placement.origin.x, placement.origin.y)
            }
            .then(announced)
            .onPreviewKeyEvent { event ->
                val isEscape = isActive && event.key == Key.Escape && event.type == KeyEventType.KeyUp
                if (isEscape) onDismiss()
                isEscape
            },
    ) {
        MeeshyObjectMenuPanel(
            items = items,
            onSelect = onSelect,
            modifier = Modifier,
            header = header,
            tone = tone,
            pressedItemId = pressedItemId,
            width = placement.frame.width.dp,
            maxHeight = if (placement.scrolls) placement.frame.height.dp else null,
            firstRowFocus = firstRowFocus,
            onNaturalHeight = { height -> if (height > 0 && measuredPx != height) measuredPx = height },
        )
    }
}

/**
 * Hors du menu : un calque nommé qui le ferme et CONSOMME le toucher, voilé seulement sur demande. Lu après le menu par
 * TalkBack. Un menu qui SORT garde son voile jusqu'au bout de sa sortie, mais ne prend plus aucun toucher : l'hôte le reçoit.
 */
@Composable
private fun Scrim(showsScrim: Boolean, isActive: Boolean, presence: MenuPresence, dismissLabel: String, onDismiss: () -> Unit) {
    val veil = if (showsScrim) {
        Modifier.drawBehind { drawRect(MeeshyMediaChromeColors.ScrimSoft, alpha = presence.progress.value) }
    } else {
        Modifier
    }
    val touch = if (isActive) {
        Modifier
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClickLabel = dismissLabel,
                role = Role.Button,
                onClick = onDismiss,
            )
            .semantics {
                contentDescription = dismissLabel
                traversalIndex = 1f
            }
    } else {
        Modifier
    }
    Box(Modifier.fillMaxSize().then(veil).then(touch).testTag(MeeshyObjectMenuTags.SCRIM))
}

private fun Rect.toLocalDp(host: Rect, density: Float): Rect =
    Rect((left - host.left) / density, (top - host.top) / density, (right - host.left) / density, (bottom - host.top) / density)
