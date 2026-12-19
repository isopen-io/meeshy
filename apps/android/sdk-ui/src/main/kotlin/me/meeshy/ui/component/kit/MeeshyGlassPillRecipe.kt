package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Ce que l'hôte demande à la pilule : la montrer, la resserrer autour de son dessus (la rangée se replie dans le même
 * verre), ou la ranger par son bord. Miroir de `MeeshyGlassPillPresence` (iOS).
 */
public enum class MeeshyGlassPillPresence {
    Shown,
    WithoutRow,
    Stowed,
    ;

    public val isStowed: Boolean get() = this == Stowed

    /** La rangée est dans l'arbre sauf quand l'hôte la replie. */
    public val showsRow: Boolean get() = this != WithoutRow
}

/**
 * La disposition de la rangée : serrée sur son contenu (le composer), ou répartie à largeur égale sous un plafond (les
 * appels). Miroir de `MeeshyGlassPillLayout` (iOS).
 */
@Immutable
public sealed interface MeeshyGlassPillLayout {
    public data object Hug : MeeshyGlassPillLayout

    public data class Spread(val maxWidth: Dp = MeeshyGlassPillRecipe.SPREAD_MAX_WIDTH.dp) : MeeshyGlassPillLayout

    public val isSpread: Boolean get() = this is Spread
}

/**
 * **Toutes les valeurs de la pilule de verre**, nulle part ailleurs : les mesures de la planche, les largeurs, les durées.
 * Les jetons du design system (`MeeshySpacing`) y sont nommés ; ce qui n'a pas de jeton (le rayon, les plafonds, le
 * filet, le débord) vit ici. Les mesures sont des dp, les durées des millisecondes. Miroir de `MeeshyGlassPillRecipe`
 * (iOS), mêmes vecteurs (`docs/product/kit/K10-MeeshyGlassPill.vectors.json`).
 */
public object MeeshyGlassPillRecipe {

    // region Mesures

    /** Les trois tailles essayées, dans l'ordre : la première qui tient gagne. */
    public val sizes: List<MeeshyGlassButtonSize> =
        listOf(MeeshyGlassButtonSize.S48, MeeshyGlassButtonSize.S44, MeeshyGlassButtonSize.S40)

    /** La hauteur au repos : des boutons de 48 et une marge de 8. */
    public const val RESTING_HEIGHT: Float = 64f

    /** Le rayon : la moitié de la hauteur au repos (`MeeshyRadius` s'arrête à 24). */
    public const val RADIUS: Float = 32f

    public val gap: Float = MeeshySpacing.xsPlus.value
    public val inset: Float = MeeshySpacing.sm.value
    public val spreadVerticalInset: Float = MeeshySpacing.smPlus.value
    public const val SPREAD_MAX_WIDTH: Float = 440f
    public const val EXPANDED_MAX_WIDTH: Float = 560f

    /** Un toucher à moins de 8 de son bord reste à la pilule (#8735). */
    public const val OVERFLOW: Float = 8f

    /** Le fondu de bord de la rangée qui défile. */
    public const val EDGE_FADE: Float = 8f

    // endregion

    // region Filet

    public val dividerInset: Float = MeeshySpacing.lg.value
    public const val DIVIDER_HEIGHT: Float = 0.5f
    public const val DIVIDER_OPACITY: Float = 0.14f

    // endregion

    // region Dock

    public val defaultSideMargin: Float = MeeshySpacing.md.value
    public val defaultBottomGap: Float = MeeshySpacing.md.value
    public const val DEFAULT_MINIMUM_BOTTOM: Float = 28f

    // endregion

    // region Durées

    public const val STOW_MILLIS: Int = 250
    public const val REDUCED_STOW_MILLIS: Int = 150
    public const val REDUCED_SIZE_MILLIS: Int = 200

    /** Le morphisme du verre : 250 ms ; sous « réduire les animations », 200 ms sans ressort ni échelle. */
    public const val SIZE_MILLIS: Int = 250

    public fun sizeMillis(reduceMotion: Boolean): Int = if (reduceMotion) REDUCED_SIZE_MILLIS else SIZE_MILLIS

    // endregion

    // region Lois pures

    /**
     * La largeur du verre. Avec un dessus, le plafond est [expandedMaxWidth] ; répartie, son plafond ; serrée, le contenu :
     * toujours sous la place.
     */
    public fun width(
        layout: MeeshyGlassPillLayout,
        hasAbove: Boolean,
        place: Float,
        naturalWidth: Float,
        expandedMaxWidth: Float = EXPANDED_MAX_WIDTH,
    ): Float {
        if (hasAbove) return minOf(place, expandedMaxWidth)
        return when (layout) {
            is MeeshyGlassPillLayout.Spread -> minOf(place, layout.maxWidth.value)
            MeeshyGlassPillLayout.Hug -> minOf(place, naturalWidth)
        }
    }

    /**
     * Loi 13 : la pilule ne demande un verre que si elle porte quelque chose. Le dessus compte toujours ; la rangée et
     * l'action principale qu'elle porte, seulement montrées, et des boutons seulement s'ils ne se mesurent pas vides.
     */
    public fun carriesGlass(
        hasButtons: Boolean,
        hasPrimary: Boolean,
        hasAbove: Boolean,
        showsRow: Boolean,
        rowMeasuresEmpty: Boolean,
    ): Boolean = hasAbove || (showsRow && (hasPrimary || (hasButtons && !rowMeasuresEmpty)))

    /** La distance du bas de l'écran : la zone sûre plus l'écart, jamais sous le plancher. */
    public fun bottomMargin(safeBottom: Float, bottomGap: Float, minimumBottom: Float): Float =
        maxOf(safeBottom + bottomGap, minimumBottom)

    /** La largeur d'une rangée serrée. */
    public fun rowWidth(widths: List<Float>, gap: Float): Float =
        if (widths.isEmpty()) 0f else widths.sum() + gap * (widths.size - 1)

    /**
     * Le début de chaque élément de la rangée. Serrée, ils se suivent à [gap]. Répartie, chacun est centré dans une case
     * de largeur égale ; si la place ne suffit pas, ils se suivent.
     */
    public fun rowOffsets(widths: List<Float>, gap: Float, available: Float, spreads: Boolean): List<Float> {
        if (widths.isEmpty()) return emptyList()
        val canSpread = spreads && available.isFinite() && rowWidth(widths, 0f) <= available
        if (!canSpread) return sequentialOffsets(widths, gap)
        val slot = available / widths.size
        return widths.mapIndexed { index, width -> index * slot + (slot - width) / 2f }
    }

    private fun sequentialOffsets(widths: List<Float>, gap: Float): List<Float> {
        var cursor = 0f
        return widths.map { width ->
            val start = cursor
            cursor += width + gap
            start
        }
    }

    // endregion
}
