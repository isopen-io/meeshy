package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/** Les emplacements que la rangée compose : l'action principale, une sonde par taille essayée, la rangée retenue. */
private sealed interface PillSlot {
    data object Primary : PillSlot

    data class Probe(val size: MeeshyGlassButtonSize) : PillSlot

    data object Real : PillSlot

    data object Scrolling : PillSlot
}

/** Ce que la rangée a retenu : valable tant que la place, l'action principale et le contenu sont ceux qui l'ont élu. */
private class PillElection {
    var key: Any? = null
    var size: MeeshyGlassButtonSize = MeeshyGlassPillRecipe.sizes.first()
    var scrolls: Boolean = false
}

private data class ElectionKey(val place: Int, val primary: Int, val buttons: Any?)

/**
 * **La rangée de la pilule** : les boutons, du début à la fin, puis l'action principale, jamais dans le défilement. Elle
 * applique la loi d'ajustement ([MeeshyGlassPillFit]) : la première taille (48, 44, 40) dont la rangée tient dans la place
 * est composée ; sinon 40, et les boutons défilent sous un fondu de bord.
 *
 * L'élection se fait par SONDES (des rangées hors rendu, sans sémantique ni focus) : la rangée retenue est la seule que le
 * lecteur d'écran trouve. Elle est mémorisée pour la place, l'action principale et le contenu ; tant qu'ils ne changent
 * pas, une passe de mise en page ne compose que la rangée retenue. Les sondes d'une élection sont libérées par la passe
 * qui la suit, déclenchée ici.
 *
 * Les positions sont comptées depuis le DÉBUT ([MeeshyGlassPillRecipe.rowOffsets]) et posées par `placeRelative` : Compose
 * miroite lui-même la rangée en RTL, `primary` reste à la fin. Sans bouton ni action principale, la rangée a une taille
 * nulle : aucune bande vide (loi 13), et [onMeasuresEmpty] dit à la pilule que ses boutons n'ont rien émis. Pendant iOS : `rowSection` et `MeeshyGlassPillRowLayout`.
 */
@Composable
internal fun MeeshyGlassPillRow(
    buttons: (@Composable (MeeshyGlassButtonSize) -> Unit)?,
    primary: (@Composable () -> Unit)?,
    spreads: Boolean,
    onMeasuresEmpty: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val election = remember { PillElection() }
    val settle = remember { mutableIntStateOf(0) }
    SubcomposeLayout(modifier) { constraints ->
        val observed = settle.intValue
        val unit = density
        val loose = Constraints()
        val inset = (MeeshyGlassPillRecipe.inset * unit).roundToInt()
        val gap = (MeeshyGlassPillRecipe.gap * unit).roundToInt()
        val vertical = ((if (spreads) MeeshyGlassPillRecipe.spreadVerticalInset else MeeshyGlassPillRecipe.inset) * unit).roundToInt()
        val bounded = constraints.hasBoundedWidth
        val place = if (bounded) constraints.maxWidth else Int.MAX_VALUE

        val primaryPlaceable: Placeable? = primary?.let { content ->
            subcompose(PillSlot.Primary) { Box { content() } }.firstOrNull()?.measure(loose)
        }
        val primaryWidth = primaryPlaceable?.width ?: 0

        fun fits(rowWidthPx: Int, hasRow: Boolean): Boolean {
            val required = MeeshyGlassPillFit.requiredWidth(
                rowWidth = if (hasRow) rowWidthPx / unit else 0f,
                primaryWidth = primaryPlaceable?.let { it.width / unit },
            )
            return !bounded || required * unit <= place + HALF_PIXEL
        }

        var probed = false
        if (buttons != null) {
            val key = ElectionKey(place, primaryWidth, buttons)
            if (election.key != key) {
                probed = true
                val elected = MeeshyGlassPillRecipe.sizes.firstOrNull { size ->
                    val probe = subcompose(PillSlot.Probe(size)) { PillProbe(size, buttons) }.firstOrNull()?.measure(loose)
                    probe != null && fits(probe.width, hasRow = probe.width > 0)
                }
                election.key = key
                election.size = elected ?: MeeshyGlassButtonSize.S40
                election.scrolls = elected == null
            }
        }

        val size = election.size
        val scrolls = buttons != null && election.scrolls
        val available = if (bounded) place - 2 * inset - (if (primaryPlaceable != null) gap + primaryWidth else 0) else 0
        val rowPlaceables: List<Placeable> = when {
            buttons == null -> emptyList()
            scrolls -> subcompose(PillSlot.Scrolling) { MeeshyGlassPillScrollRow { buttons(MeeshyGlassButtonSize.S40) } }
                .map { it.measure(Constraints(minWidth = available.coerceAtLeast(0), maxWidth = available.coerceAtLeast(0))) }
            else -> subcompose(PillSlot.Real) { buttons(size) }.map { it.measure(loose) }
        }

        if (probed) settle.intValue = observed + 1

        val hasRow = rowPlaceables.any { it.width > 0 }
        onMeasuresEmpty(buttons != null && !hasRow)
        val rowWidth = if (scrolls) rowPlaceables.sumOf { it.width } else rowPlaceables.sumOf { it.width } + gap * (rowPlaceables.size - 1).coerceAtLeast(0)
        val itemCount = (if (hasRow) 1 else 0) + (if (primaryPlaceable != null) 1 else 0)
        if (itemCount == 0) return@SubcomposeLayout layout(0, 0) { }

        val natural = rowWidth.takeIf { hasRow }.orZero() + primaryWidth + gap * (itemCount - 1) + 2 * inset
        val width = when {
            scrolls && bounded -> place
            else -> natural.coerceAtLeast(constraints.minWidth).let { if (bounded) it.coerceAtMost(constraints.maxWidth) else it }
        }
        val tallest = (rowPlaceables.maxOfOrNull { it.height } ?: 0).coerceAtLeast(primaryPlaceable?.height ?: 0)
        val height = tallest + 2 * vertical

        layout(width, height) {
            val primaryAt = width - inset - primaryWidth
            if (scrolls) {
                rowPlaceables.forEach { it.placeRelative(inset, (height - it.height) / 2) }
            } else if (spreads) {
                val widthsDp = rowPlaceables.map { it.width / unit }
                val availableDp = (width - 2 * inset - (if (primaryPlaceable != null) gap + primaryWidth else 0)) / unit
                val offsets = MeeshyGlassPillRecipe.rowOffsets(widthsDp, MeeshyGlassPillRecipe.gap, availableDp, spreads = true)
                rowPlaceables.forEachIndexed { index, it -> it.placeRelative(inset + (offsets[index] * unit).roundToInt(), (height - it.height) / 2) }
            } else {
                var cursor = (width - natural) / 2 + inset
                rowPlaceables.forEach {
                    it.placeRelative(cursor, (height - it.height) / 2)
                    cursor += it.width + gap
                }
            }
            if (primaryPlaceable != null) {
                val at = if (spreads || scrolls) primaryAt else primaryEnd(width, natural, inset, primaryWidth)
                primaryPlaceable.placeRelative(at, (height - primaryPlaceable.height) / 2)
            }
        }
    }
}

/** Le début de l'action principale d'une rangée serrée : à la suite des boutons, le contenu centré dans la largeur. */
private fun primaryEnd(width: Int, natural: Int, inset: Int, primaryWidth: Int): Int = (width - natural) / 2 + natural - inset - primaryWidth

private fun Int?.orZero(): Int = this ?: 0

private const val HALF_PIXEL: Float = 0.5f

/** Une sonde : la rangée d'une taille, hors rendu — ni sémantique, ni focus —, dont la largeur dit si la taille tient. */
@Composable
private fun PillProbe(size: MeeshyGlassButtonSize, buttons: @Composable (MeeshyGlassButtonSize) -> Unit) {
    Row(
        modifier = Modifier.clearAndSetSemantics { }.focusProperties { canFocus = false },
        horizontalArrangement = Arrangement.spacedBy(MeeshyGlassPillRecipe.gap.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { buttons(size) }
}
