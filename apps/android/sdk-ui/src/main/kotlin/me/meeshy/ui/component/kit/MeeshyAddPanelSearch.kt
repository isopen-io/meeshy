package me.meeshy.ui.component.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToDown
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import kotlin.math.roundToInt
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La recherche d'un onglet du panneau d'ajout (#26246) : l'onglet qui sait chercher la déclare, le panneau pose le champ
 * au-dessus des filtres. Le texte appartient à l'hôte et s'AJOUTE au filtre choisi ; un onglet sans recherche n'est pas
 * déclaré. [text] se lit au plus bas : une lettre tapée ne refait pas le panneau. Pendant iOS : `MeeshyAddPanelSearch`.
 */
public class MeeshyAddPanelSearch(
    public val label: String,
    public val text: () -> String,
    public val onChange: (String) -> Unit,
    public val onFocusChange: (Boolean) -> Unit = {},
)

/**
 * La place du panneau, en dp : sa hauteur vive et celle de son ouverture, au-dessus de laquelle le champ de recherche
 * s'ouvre. Lues à la mesure : le champ suit le doigt sans rien recomposer.
 */
public class MeeshyAddPanelRoom(public val height: () -> Float, public val resting: () -> Float)

/** La part ouverte du champ. Un texte écrit ou la frappe le tient entier ; quitté, il se referme sans saut. */
@Stable
internal class MeeshyAddPanelSearchReveal(
    private val room: () -> MeeshyAddPanelRoom?,
    private val bandDp: () -> Float,
    private val hasText: () -> Boolean,
) {
    var focused by mutableStateOf(false)
    var fullDp by mutableFloatStateOf(0f)
    val hold = Animatable(if (hasText()) 1f else 0f)

    val held: Boolean by derivedStateOf { focused || hasText() }
    val reachable: Boolean by derivedStateOf { MeeshyAddPanelRule.searchIsReachable(share(fullDp), focused) }

    fun share(searchHeight: Float): Float {
        val served = room()
        val grown = if (served == null) 0f else {
            MeeshyAddPanelRule.searchReveal(served.height(), served.resting(), bandDp(), searchHeight, hasText = held)
        }
        return if (held) 1f else maxOf(grown, hold.value.coerceIn(0f, 1f))
    }
}

/**
 * Le champ de l'onglet courant, toujours composé et jamais désactivé : lui retirer la frappe pendant que le panneau cède la
 * place au clavier rendrait le clavier, qui rouvrirait le panneau, sans fin. Fermé, il ne se touche pas et TalkBack ne le
 * lit pas. Le panneau grandit vers le haut d'autant que le champ s'ouvre : la liste, dessous, ne bouge pas.
 */
@Composable
internal fun MeeshyAddPanelSearchField(
    search: MeeshyAddPanelSearch,
    room: MeeshyAddPanelRoom?,
    bandDp: () -> Float,
    surface: MeeshyChipRowSurface,
) {
    val served by rememberUpdatedState(search)
    val latestRoom by rememberUpdatedState(room)
    val reveal = remember { MeeshyAddPanelSearchReveal({ latestRoom }, bandDp) { served.text().isNotEmpty() } }
    val reduceMotion = LocalReduceMotion.current
    val density = LocalDensity.current.density
    LaunchedEffect(reveal.held) {
        if (reveal.held || reduceMotion) reveal.hold.snapTo(if (reveal.held) 1f else 0f) else reveal.hold.animateTo(0f)
    }
    DisposableEffect(Unit) {
        onDispose { if (reveal.focused) served.onFocusChange(false) }
    }
    Box(
        Modifier
            .fillMaxWidth()
            .opensBy(reveal)
            .touchedOnlyWhen { reveal.reachable }
            .then(if (reveal.reachable) Modifier else Modifier.clearAndSetSemantics { })
            .onSizeChanged { reveal.fullDp = it.height / density },
    ) {
        MeeshyField(
            label = search.label,
            text = search.text(),
            onChange = { served.onChange(it) },
            input = MeeshyFieldInput.Search,
            prompt = search.label,
            leading = MeeshyFieldLeading.Icon(MeeshyIcons.Search),
            tone = if (surface == MeeshyChipRowSurface.OnMedia) MeeshyGlassTone.Plain else MeeshyGlassTone.Theme,
            onFocusChange = {
                reveal.focused = it
                served.onFocusChange(it)
            },
            modifier = Modifier.padding(start = MeeshySpacing.md, end = MeeshySpacing.md, bottom = MeeshySpacing.sm),
        )
    }
}

/** Le champ paraît par le bas, contre les filtres, à mesure de sa part ouverte ; à zéro, il n'est pas posé. */
private fun Modifier.opensBy(reveal: MeeshyAddPanelSearchReveal): Modifier = clipToBounds().layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
    val share = reveal.share(placeable.height / density)
    val shown = (placeable.height * share).roundToInt()
    layout(placeable.width, shown) {
        if (shown > 0) placeable.placeWithLayer(0, shown - placeable.height) { alpha = share }
    }
}

/** Un champ entrouvert ne prend pas le toucher ; le doigt qui glisse dessus porte encore le panneau. */
private fun Modifier.touchedOnlyWhen(reachable: () -> Boolean): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            if (!reachable()) event.changes.forEach { if (it.changedToDown()) it.consume() }
        }
    }
}
