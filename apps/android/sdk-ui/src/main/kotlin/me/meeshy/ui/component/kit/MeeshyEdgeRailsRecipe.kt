package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Le côté de l'écran où se pose un rail : celui de début ou celui de fin de lecture, retournés ensemble en écriture de
 * droite à gauche. Miroir de `MeeshyEdgeRailSide` (iOS).
 */
public enum class MeeshyEdgeRailSide {
    Leading,
    Trailing,
}

/** Les trois largeurs d'un rail libellé, en dp. Miroir de `MeeshyEdgeRailWidth` (iOS). */
public enum class MeeshyEdgeRailWidth(public val dp: Float) {
    Regular(210f),
    Narrow(150f),
    Tight(112f),
}

/**
 * Court et sans texte (il sort à la demande et se range par son bord), ou libellé (il reste sorti quand la place existe).
 * L'hôte élit : K12 exécute. Miroir de `MeeshyEdgeRailsPresentation` (iOS).
 */
@Immutable
public sealed interface MeeshyEdgeRailsPresentation {
    public data object Compact : MeeshyEdgeRailsPresentation

    public data class Labeled(val width: MeeshyEdgeRailWidth = MeeshyEdgeRailWidth.Regular) : MeeshyEdgeRailsPresentation
}

/** Ce que l'hôte demande à voir des rails. Miroir de `MeeshyEdgeRailsVisibility` (iOS). */
public enum class MeeshyEdgeRailsVisibility {
    Shown,
    Dimmed,
    Hidden,
}

/** Le rôle d'une rangée : le destructif prend la tenue rouge de K02. Miroir de `MeeshyEdgeRailRole` (iOS). */
public enum class MeeshyEdgeRailRole {
    Normal,
    Destructive,
}

/**
 * Ce que l'hôte garde libre autour d'un rail (pilule, ma vignette, colonne du journal) : le rail se centre dans ce qui
 * reste. Miroir de `MeeshyEdgeRailClearance` (iOS).
 */
@Immutable
public data class MeeshyEdgeRailClearance(
    val top: Dp = 0.dp,
    val bottom: Dp = 0.dp,
    val inline: Dp = 0.dp,
) {
    public companion object {
        public val Zero: MeeshyEdgeRailClearance = MeeshyEdgeRailClearance()
    }
}

/**
 * **La recette des rails d'actions** (K12) en VALEURS : toute mesure du rail vit ici, nulle part ailleurs, et ses lois sont
 * pures, lues sans écran. Les mesures sont des dp, les durées des millisecondes. Miroir de `MeeshyEdgeRailsRecipe` (iOS),
 * mêmes vecteurs de parité (`docs/product/kit/K12-MeeshyEdgeRails.vectors.json`).
 */
public object MeeshyEdgeRailsRecipe {

    // region Le rail court

    public val discSide: Float = MeeshyControlSize.tapTarget.value
    public val compactSpacing: Float = MeeshySpacing.xsPlus.value
    public const val COMPACT_PADDING: Float = 5f
    public val compactWidth: Float = discSide + 2 * COMPACT_PADDING
    public const val DIVIDER_HEIGHT: Float = 1f
    public val dividerInset: Float = MeeshySpacing.sm.value
    public const val COMPACT_DIVIDER_OPACITY: Float = 0.28f
    public const val LABELED_DIVIDER_OPACITY: Float = 0.14f
    public const val CARRIED_DOT_SIDE: Float = 8f
    public const val CARRIED_DOT_INSET: Float = 6f
    public val edgeFade: Float = MeeshySpacing.xxl.value

    // endregion

    // region Le rail libellé

    public const val LABELED_RADIUS: Float = 26f
    public val rowHeight: Float = MeeshyControlSize.tapTarget.value
    public val rowRadius: Float = MeeshyRadius.xlPlus.value
    public val rowSpacing: Float = MeeshySpacing.xs.value
    public val glyphSide: Float = MeeshyControlSize.tapTarget.value

    /** Le glyphe garde sa taille quelle que soit la police : il est figé dans sa case de [glyphSide], le mot porte la grande police. */
    public val glyphSize: Float = MeeshyIconSize.xl.value
    public val trailingInset: Float = MeeshySpacing.md.value
    public val headerSize: Float = MeeshyFontSize.small.value
    public const val HEADER_TRACKING_EM: Float = 0.08f
    public const val HEADER_OPACITY: Float = 0.75f
    public val headerTop: Float = MeeshySpacing.xs.value
    public val headerLeading: Float = MeeshySpacing.smPlus.value
    public val headerBottom: Float = MeeshySpacing.xsPlus.value
    public const val HEADER_BLOCK: Float = 26f
    public val footMargin: Float = MeeshySpacing.xsPlus.value
    public val footInset: Float = MeeshySpacing.sm.value
    public val footSpacing: Float = MeeshySpacing.xsPlus.value

    /** Le couloir à partir duquel chaque largeur est élue. */
    public const val LANE_FOR_REGULAR: Float = 250f
    public const val LANE_FOR_NARROW: Float = 166f

    /** À partir de cette échelle de police, le mot d'une rangée passe à deux lignes et la rangée grandit (loi existante : l'hôte revient au court). */
    public const val ACCESSIBILITY_FONT_SCALE: Float = 1.5f

    /** La cible tactile : 48 dp sur Android, par débord du disque et de la rangée de 44 (jamais leur encombrement). */
    public val tapTarget: Float = MeeshyControlSize.minTouchTarget.value

    // endregion

    // region Opacités, durées, bords

    public val defaultEdgeInset: Float = MeeshySpacing.smPlus.value
    public const val DIMMED_OPACITY: Float = 0.42f
    public const val DISABLED_OPACITY: Float = MeeshyGlassButtonRecipe.DISABLED_OPACITY
    public const val ITEM_DIMMED_OPACITY: Float = 0.6f
    public const val SLIDE_MILLIS: Int = 300
    public const val DIM_MILLIS: Int = 180
    public const val REDUCED_FADE_MILLIS: Int = 150
    public const val ROW_TINT_MILLIS: Int = 200
    public const val LONG_PRESS_MILLIS: Long = MeeshyGlassButtonRecipe.LONG_PRESS_MILLIS
    public const val LONG_PRESS_MAX_MOVEMENT_DP: Float = MeeshyGlassButtonRecipe.LONG_PRESS_MAX_MOVEMENT_DP

    /** Le rail entrant va à sa place une image plus tard : 16 ms, le temps d'un dessin à 60 images par seconde. */
    public const val SETTLE_MILLIS: Long = 16L

    // endregion

    // region Ce qui dépend de la largeur

    public fun padding(width: MeeshyEdgeRailWidth): Float =
        (if (width == MeeshyEdgeRailWidth.Narrow) MeeshySpacing.sm else MeeshySpacing.smPlus).value

    public fun glyphGap(width: MeeshyEdgeRailWidth): Float =
        (if (width == MeeshyEdgeRailWidth.Narrow) MeeshySpacing.xs else MeeshySpacing.smPlus).value

    public fun wordSize(width: MeeshyEdgeRailWidth): Float = when (width) {
        MeeshyEdgeRailWidth.Regular -> MeeshyFontSize.body.value
        MeeshyEdgeRailWidth.Narrow -> MeeshyFontSize.label.value
        MeeshyEdgeRailWidth.Tight -> MeeshyFontSize.small.value
    }

    public fun wordLines(width: MeeshyEdgeRailWidth): Int = if (width == MeeshyEdgeRailWidth.Tight) 2 else 1

    /** Les lignes du mot à une échelle de police donnée : deux aux tailles d'accessibilité, sinon celles de la largeur. */
    public fun wordLines(width: MeeshyEdgeRailWidth, fontScale: Float): Int =
        if (fontScale >= ACCESSIBILITY_FONT_SCALE) 2 else wordLines(width)

    // endregion

    // region Les lois

    /**
     * La longueur d'un rail court : `n × 44 + (n − 1) × 6 + 10`, un filet comptant pour un élément de la pile. Aucun
     * bouton, aucun rail.
     */
    public fun length(count: Int, dividers: Int): Float {
        if (count <= 0) return 0f
        val elements = count + dividers
        return count * discSide + dividers * DIVIDER_HEIGHT + (elements - 1) * compactSpacing + 2 * COMPACT_PADDING
    }

    /** Le pied épinglé : marge, filet, retrait, puis ses boutons écartés de 6. */
    public fun footLength(count: Int): Float {
        if (count <= 0) return 0f
        return footMargin + DIVIDER_HEIGHT + footInset + count * discSide + (count - 1) * footSpacing
    }

    /** La longueur d'un rail libellé : `46 + n × 44 + (n − 1) × 4 + pied`. */
    public fun labeledLength(
        count: Int,
        footCount: Int,
        hasHeader: Boolean,
        width: MeeshyEdgeRailWidth = MeeshyEdgeRailWidth.Regular,
    ): Float {
        if (count <= 0) return 0f
        return 2 * padding(width) + (if (hasHeader) HEADER_BLOCK else 0f) +
            count * rowHeight + (count - 1) * rowSpacing + footLength(footCount)
    }

    /** La largeur élue par le couloir libre : 210 dès 250, 150 dès 166, sinon 112. */
    public fun labeledWidth(lane: Float): MeeshyEdgeRailWidth = when {
        lane >= LANE_FOR_REGULAR -> MeeshyEdgeRailWidth.Regular
        lane >= LANE_FOR_NARROW -> MeeshyEdgeRailWidth.Narrow
        else -> MeeshyEdgeRailWidth.Tight
    }

    /** La translation d'un rail HORS de l'écran : vers son bord, le sien, retournée en lecture de droite à gauche. */
    public fun slideOffset(side: MeeshyEdgeRailSide, isRightToLeft: Boolean, edgeInset: Float, safeInset: Float): Float {
        val travel = compactWidth + edgeInset + safeInset
        val towardsLeft = (side == MeeshyEdgeRailSide.Leading) != isRightToLeft
        return if (towardsLeft) -travel else travel
    }

    /** La translation du moment : nulle à sa place, et nulle sous « réduire les animations » (le fondu seul en tient lieu). */
    public fun travel(
        side: MeeshyEdgeRailSide,
        isRightToLeft: Boolean,
        edgeInset: Float,
        safeInset: Float,
        isAway: Boolean,
        reduceMotion: Boolean,
    ): Float {
        if (!isAway || reduceMotion) return 0f
        return slideOffset(side, isRightToLeft, edgeInset, safeInset)
    }

    /** Combien de boutons tiennent dans la hauteur donnée. */
    public fun capacity(height: Float, labeled: Boolean): Int {
        val rows = if (labeled) {
            (height - 2 * padding(MeeshyEdgeRailWidth.Regular) - HEADER_BLOCK + rowSpacing) / (rowHeight + rowSpacing)
        } else {
            (height - 2 * COMPACT_PADDING + compactSpacing) / (discSide + compactSpacing)
        }
        if (!rows.isFinite()) return 0
        return maxOf(0, kotlin.math.floor(rows).toInt())
    }

    /** Un rail défile seulement s'il dépasse sa bande, d'un demi-point près. */
    public fun scrolls(length: Float, band: Float): Boolean = length > band + MeeshyScrollEdges.TOLERANCE

    public fun opacity(visibility: MeeshyEdgeRailsVisibility): Float = when (visibility) {
        MeeshyEdgeRailsVisibility.Shown -> 1f
        MeeshyEdgeRailsVisibility.Dimmed -> DIMMED_OPACITY
        MeeshyEdgeRailsVisibility.Hidden -> 0f
    }

    public fun isReadByScreenReader(visibility: MeeshyEdgeRailsVisibility): Boolean = visibility == MeeshyEdgeRailsVisibility.Shown

    public fun servesTouch(visibility: MeeshyEdgeRailsVisibility): Boolean = visibility == MeeshyEdgeRailsVisibility.Shown

    /** L'opacité d'un rail court selon qu'il est sorti ou rangé. */
    public fun opacity(away: Boolean): Float = if (away) 0f else 1f

    /** La durée de la sortie et du rangement : 300 ms, un fondu de 150 sous « réduire les animations ». */
    public fun slideMillis(reduceMotion: Boolean): Int = if (reduceMotion) REDUCED_FADE_MILLIS else SLIDE_MILLIS

    /** La durée du fondu `shown` ↔ `dimmed` ↔ `hidden`. */
    public fun dimMillis(reduceMotion: Boolean): Int = if (reduceMotion) REDUCED_FADE_MILLIS else DIM_MILLIS

    // endregion
}
