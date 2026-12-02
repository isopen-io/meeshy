package me.meeshy.ui.component.kit

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.MeeshyAnimatedVisibility

/**
 * **La barre d'outils collée au clavier, et le panneau qui prend exactement sa place** (K17). Pendant qu'on écrit, une
 * capsule de verre porte les outils du champ et « OK », posée au-dessus du clavier ; toucher un outil remplace le clavier
 * par son panneau, à la hauteur exacte du clavier, sans que la barre, le champ ni la scène ne bougent.
 *
 * Le dock s'aligne en bas de son parent (il en prend la taille, sans rien intercepter hors de la capsule, de la bande et
 * du panneau : glisser, pincer, tourner le texte traversent jusqu'à l'hôte). Il se pose dans le cadre déjà retranché des
 * barres système.
 *
 * - [input] est contrôlé par l'hôte ; [onInputChange] rend la valeur que la loi a élue ([MeeshyKeyboardDockRule]) : un
 *   outil à panneau l'ouvre, le bascule ou le referme ; toucher le champ (le clavier qui remonte) et le retour matériel
 *   rendent le clavier. Jamais le clavier ET un panneau.
 * - [onItem] entend chaque toucher d'un outil actif, [onKeyboardDismissed] le rangement du clavier par le système (jamais à
 *   l'ouverture d'un panneau), [onPlaceChange] la place prise, une fois par mouvement du clavier.
 * - [above] se pose au-dessus de la barre, à 4 dp : la bande des mentions, un compteur. Sans lui, ni bande ni écart.
 * - [state] porte la place : l'hôte lit `state.reserve(density)` dans un `graphicsLayer` pour réduire sa scène, sans
 *   recomposition pendant que le clavier glisse.
 * - [isActive] faux : rien n'est monté, aucun toucher n'est reçu, le clavier n'est pas touché.
 * - Le panneau se fond en 150 ms d'un outil à l'autre ; « réduire les animations » : fondus seuls, aucune translation.
 *
 * Pendant iOS : `MeeshyKeyboardDock`.
 */
@Composable
public fun MeeshyKeyboardDock(
    label: String,
    items: List<MeeshyKeyboardDockItem>,
    input: MeeshyKeyboardDockInput,
    onInputChange: (MeeshyKeyboardDockInput) -> Unit,
    confirm: MeeshyKeyboardDockConfirm,
    modifier: Modifier = Modifier,
    state: MeeshyKeyboardDockState = rememberMeeshyKeyboardDockState(),
    isActive: Boolean = true,
    tone: MeeshyGlassTone = MeeshyGlassTone.Deep,
    maxBarWidth: Dp = MeeshyKeyboardDockRecipe.MAX_BAR_WIDTH.dp,
    keyboard: MeeshyKeyboardInsets? = null,
    safeBottom: Dp = 0.dp,
    windowHeight: Dp? = null,
    onItem: (String) -> Unit = {},
    onKeyboardDismissed: () -> Unit = {},
    onPlaceChange: ((MeeshyKeyboardDockPlace) -> Unit)? = null,
    glyph: (@Composable (id: String, size: Dp) -> Unit)? = null,
    above: (@Composable () -> Unit)? = null,
    panel: @Composable ColumnScope.(id: String) -> Unit,
) {
    require(label.isNotEmpty()) { "MeeshyKeyboardDock : le nom de la barre est obligatoire et non vide" }
    val resolution = remember(isActive, input, items, above != null) {
        MeeshyKeyboardDockRule.resolve(isActive = isActive, input = input, items = items, hasAbove = above != null)
    }
    val windowInsets = rememberWindowKeyboardInsets()
    val insets = keyboard ?: windowInsets
    val window = windowHeight ?: LocalConfiguration.current.screenHeightDp.dp
    val density = LocalDensity.current
    SideEffect {
        val opensPanel = resolution.showsPanel && state.input == MeeshyKeyboardDockInput.Keyboard
        state.isActive = resolution.showsBar
        state.input = resolution.input
        if (opensPanel) state.expectsHide = insets.target(density) > 0f
        state.insets = insets
        state.windowHeight = window.value
        state.safeBottom = safeBottom.value
    }
    if (!resolution.showsBar) return

    val latestInput by rememberUpdatedState(resolution.input)
    val latestItems by rememberUpdatedState(items)
    val latestOnItem by rememberUpdatedState(onItem)
    val latestOnInputChange by rememberUpdatedState(onInputChange)
    val onTool: (String) -> Unit = remember {
        { id ->
            latestItems.firstOrNull { it.id == id }?.let { tool ->
                MeeshyKeyboardDockRule.activate(tool, latestInput, { latestOnItem(it) }, { latestOnInputChange(it) })
            }
        }
    }

    KeyboardWatcher(
        state = state,
        insets = insets,
        onFieldTouched = { latestOnInputChange(MeeshyKeyboardDockRule.fieldTouched(latestInput)) },
        onKeyboardDismissed = onKeyboardDismissed,
        onPlaceChange = onPlaceChange,
    )
    KeyboardOwnership(isPanel = resolution.showsPanel)
    HoldRelease(state)
    BackHandler(enabled = resolution.showsPanel) {
        MeeshyKeyboardDockRule.escaped(latestInput)?.let { latestOnInputChange(it) }
    }

    val announced = remember(resolution.input, items) { MeeshyKeyboardDockRule.announcement(resolution.input, items) }
    Box(modifier = modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .onPreviewKeyEvent { event ->
                    if (event.key != Key.Escape || event.type != KeyEventType.KeyUp) return@onPreviewKeyEvent false
                    val next = MeeshyKeyboardDockRule.escaped(latestInput) ?: return@onPreviewKeyEvent false
                    latestOnInputChange(next)
                    true
                }
                .offset {
                    val lift = if (resolution.showsPanel) 0f else state.dockBottom(this)
                    IntOffset(0, -(lift * density.density).roundToInt())
                },
        ) {
            Column(Modifier.onSizeChanged { state.block.floatValue = it.height / density.density }) {
                Band(above)
                MeeshyKeyboardBar(
                    label = label,
                    items = items,
                    openItem = resolution.input.panelId,
                    confirm = confirm,
                    tone = tone,
                    maxWidth = maxBarWidth,
                    onItem = onTool,
                    glyph = glyph,
                )
            }
            if (resolution.showsPanel) {
                Spacer(Modifier.height(MeeshyKeyboardDockRecipe.keyboardGap.dp))
                PanelSlot(state = state, panelId = resolution.input.panelId.orEmpty(), name = announced.orEmpty(), safeBottom = safeBottom, content = panel)
            }
        }
    }
}

/** La coque du panneau, à la hauteur du clavier retenu : lue en phase de mesure, jamais en composition. */
@Composable
private fun PanelSlot(
    state: MeeshyKeyboardDockState,
    panelId: String,
    name: String,
    safeBottom: Dp,
    content: @Composable ColumnScope.(String) -> Unit,
) {
    val density = LocalDensity.current
    MeeshyKeyboardPanel(
        label = name.ifEmpty { panelId },
        modifier = Modifier.fillMaxWidth().layout { measurable, constraints ->
            val height = (state.panelHeight() * density.density).roundToInt()
            val placeable = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
            layout(placeable.width, height) { placeable.place(0, 0) }
        },
        safeBottom = safeBottom,
    ) {
        MeeshyKeyboardPanelContent(panelId, content)
    }
}

/**
 * La bande `above` : elle entre par le bas avec un fondu (250 ms), sort en 200 ms et garde son dernier contenu pendant la
 * sortie. « Réduire les animations » : un fondu de 150 ms, sans translation, par `MeeshyAnimatedVisibility`.
 */
@Composable
private fun Band(above: (@Composable () -> Unit)?) {
    val density = LocalDensity.current
    val reduceMotion = LocalReduceMotion.current
    val enterMs = MeeshyKeyboardDockRecipe.bandEnterMillis(reduceMotion)
    val exitMs = MeeshyKeyboardDockRecipe.bandExitMillis(reduceMotion)
    val travel = remember(density, reduceMotion) { (MeeshyKeyboardDockRecipe.bandTravel(reduceMotion) * density.density).roundToInt() }
    val enter = if (travel == 0) fadeIn(tween(enterMs)) else fadeIn(tween(enterMs)) + slideInVertically(tween(enterMs)) { travel }
    val exit = if (travel == 0) fadeOut(tween(exitMs)) else fadeOut(tween(exitMs)) + slideOutVertically(tween(exitMs)) { travel }
    MeeshyAnimatedVisibility(value = above, enter = enter, exit = exit) { band ->
        Column(Modifier.fillMaxWidth()) {
            band()
            Spacer(Modifier.height(MeeshyKeyboardDockRecipe.aboveGap.dp))
        }
    }
}

/**
 * Le champ garde le focus pendant toute la bascule : l'ouverture d'un panneau range le clavier, le retour au clavier le
 * rend. Jamais à la première composition (le champ n'a peut-être pas encore le focus de l'hôte).
 */
@Composable
private fun KeyboardOwnership(isPanel: Boolean) {
    val controller = LocalSoftwareKeyboardController.current
    val composed = remember { BooleanArray(1) }
    LaunchedEffect(isPanel) {
        val isFirst = !composed[0]
        composed[0] = true
        if (isFirst && !isPanel) return@LaunchedEffect
        if (isPanel) controller?.hide() else controller?.show()
    }
}

/** La hauteur tenue en revenant d'un panneau se rend d'elle-même si le clavier n'a jamais fini de remonter. */
@Composable
private fun HoldRelease(state: MeeshyKeyboardDockState) {
    val held = state.held
    val input = state.input
    LaunchedEffect(held, input) {
        if (!held || input != MeeshyKeyboardDockInput.Keyboard) return@LaunchedEffect
        delay(HOLD_RELEASE_MILLIS)
        state.held = false
    }
}

private const val HOLD_RELEASE_MILLIS: Long = 600

private data class KeyboardReading(
    val bottom: Float,
    val target: Float,
    val block: Float,
    val safeBottom: Float,
    val input: MeeshyKeyboardDockInput,
)

/**
 * Ce que le clavier annonce, lu hors de la composition : la hauteur retenue une fois posé, le clavier qui remonte de
 * lui-même (le champ touché : seul le FRONT montant compte, pour que le clavier qu'on range en ouvrant un panneau ne le
 * referme pas aussitôt), son rangement par le système, et la place publiée, une valeur par mouvement. Quand le dock se
 * retire (inactif, ou quitté), la place revient à 0 : l'hôte ne garde jamais une réserve que plus rien n'occupe.
 */
@Composable
private fun KeyboardWatcher(
    state: MeeshyKeyboardDockState,
    insets: MeeshyKeyboardInsets,
    onFieldTouched: () -> Unit,
    onKeyboardDismissed: () -> Unit,
    onPlaceChange: ((MeeshyKeyboardDockPlace) -> Unit)?,
) {
    val density = LocalDensity.current
    val touched by rememberUpdatedState(onFieldTouched)
    val dismissed by rememberUpdatedState(onKeyboardDismissed)
    val placed by rememberUpdatedState(onPlaceChange)
    val gate = remember { MeeshyKeyboardDockPlaceGate() }
    DisposableEffect(state) {
        onDispose {
            val rested = MeeshyKeyboardDockRule.place(
                overlap = 0f,
                retained = state.retained.floatValue,
                durationMs = MeeshyKeyboardDockRule.durationMs(null),
            )
            placed?.let { publish -> gate.publish(rested)?.let(publish) }
        }
    }
    LaunchedEffect(insets, density) {
        var wasRaised = insets.target(density) > 0f
        snapshotFlow {
            KeyboardReading(insets.bottom(density), insets.target(density), state.block.floatValue, state.safeBottom, state.input)
        }.collect { reading ->
            state.retained.floatValue = MeeshyKeyboardDockRule.retainedWhenSettled(
                state.retained.floatValue, reading.bottom, reading.target, reading.input,
            )
            state.held = MeeshyKeyboardDockRule.holdsAfterPanel(state.held, reading.input, reading.bottom, reading.target)
            val isRaised = reading.target > 0f
            if (isRaised && !wasRaised && reading.input != MeeshyKeyboardDockInput.Keyboard) touched()
            if (!isRaised && wasRaised) {
                val hiddenByDock = state.expectsHide
                state.expectsHide = false
                if (!hiddenByDock && MeeshyKeyboardDockRule.reportsDismissal(reading.input)) {
                    state.held = false
                    dismissed()
                }
            }
            wasRaised = isRaised
            placed?.let { publish ->
                val space = MeeshyKeyboardDockRule.keyboardSpace(
                    reading.input, reading.target, state.retained.floatValue, false, state.windowHeight.takeIf { it > 0f },
                )
                val place = MeeshyKeyboardDockRule.place(
                    overlap = MeeshyKeyboardDockRule.overlap(space, reading.block, reading.safeBottom),
                    retained = state.retained.floatValue,
                    durationMs = MeeshyKeyboardDockRule.durationMs(null),
                )
                gate.publish(place)?.let(publish)
            }
        }
    }
}
