package me.meeshy.sdk.model.call

import kotlin.math.min

/**
 * The side of the screen where the rail of a family sits. « My image » opens the march, « the call » closes it:
 * in right-to-left reading the rails turn round with the rest of the screen. Mirrors iOS `CallRailSide`.
 */
enum class CallRailSide { Leading, Trailing }

val CallActionFamily.railSide: CallRailSide
    get() = when (this) {
        CallActionFamily.MyImage -> CallRailSide.Leading
        else -> CallRailSide.Trailing
    }

/**
 * #17327 — where the actions that the « (…) » unfolds are put. Mirrors iOS `CallControlsDisposition`.
 * - [Rails]: on a duo, one vertical rail per family on the edges of the screen; the pill does not grow.
 * - [Rows]: on a group, two labelled rows INSIDE the pill. No rail is laid over the grid: it would hide tiles.
 *
 * The disposition is a function of the number of participants, never a state: going from two to three during a call
 * changes the shape, not the state of the « (…) » ([CallScreenLayer]).
 */
enum class CallControlsDisposition {
    Rails,
    Rows,
    ;

    /** The rails on screen: the ones the open « (…) » brings out. Record, React and the Journal open INSIDE the pill: the rails give way. */
    fun railRows(set: CallActionSet, layer: CallScreenLayer): List<CallActionFamilyRow> =
        if (this == Rails && layer.showsFamilyRows) set.familyRows else emptyList()

    /** The labelled rows that the open « (…) » unfolds in the pill. */
    fun pillRows(set: CallActionSet, layer: CallScreenLayer): List<CallActionFamilyRow> =
        if (this == Rows && layer.showsFamilyRows) set.familyRows else emptyList()

    /** The pill grows for an option it holds, and on a group for its rows. On a duo the « (…) » alone does not. */
    fun unfoldsPill(layer: CallScreenLayer): Boolean =
        layer.pillPanel != null || (this == Rows && layer.showsFamilyRows)

    /**
     * #24248 — the base row is captioned as soon as the « (…) » is open, on a duo (rails) as on a group (rows); never at
     * rest nor under an option drawn in the pill (G3.2). Mirrors iOS `CallControlsDisposition.captionsBaseRow(for:)`.
     */
    fun captionsBaseRow(layer: CallScreenLayer): Boolean =
        layer.captionsBaseRow && (unfoldsPill(layer) || layer.showsFamilyRows)

    companion object {
        const val MAX_PARTICIPANTS_ON_RAILS: Int = 2

        /** [showsGroupGrid]: the group grid is on screen (#9085: it replaces the 1:1 screen as soon as the mesh holds a member). */
        fun resolve(participantCount: Int, showsGroupGrid: Boolean = false): CallControlsDisposition =
            if (showsGroupGrid || participantCount > MAX_PARTICIPANTS_ON_RAILS) Rows else Rails
    }
}

/** A vertical stretch of the screen, in dp from the top of the safe area. */
data class CallVerticalSpan(val topDp: Float, val bottomDp: Float)

/** What the rails leave free above and below them. */
data class CallRailBounds(val topDp: Float, val bottomDp: Float)

/**
 * #17327 · #24248 — the geometry of the rails: captioned cells (a 48 dp disc over its caption) in a glass capsule,
 * [EDGE_INSET_DP] from the edge (safe area on top of it), centered vertically. Mirrors iOS `CallRailsLayout` with
 * Android's 48 dp target. The cell widens with the font, up to [MAX_CELL_FONT_SCALE], so that a caption keeps its word.
 */
object CallRailsLayout {
    const val BUTTON_SIDE_DP: Float = 48f
    const val BUTTON_SPACING_DP: Float = 8f
    const val PADDING_DP: Float = 8f
    /** The fade of the capsule's two edges: inside it, no resting caption is dimmed nor clipped by the round ends. */
    const val VERTICAL_PADDING_DP: Float = 24f
    const val EDGE_INSET_DP: Float = 8f
    const val PILL_MAX_WIDTH_DP: Float = CallPillWidth.RESTING_DP
    const val PILL_SIDE_PADDING_DP: Float = 20f
    /** The CAPTIONED pill: the rails only show with the « (…) » open, which captions it. */
    const val PILL_HEIGHT_DP: Float = 88f
    const val CAPTION_LINE_DP: Float = 16f
    const val PILL_GAP_DP: Float = 8f
    const val CELL_WIDTH_DP: Float = 64f
    const val MAX_CELL_FONT_SCALE: Float = 1.5f
    const val RAIL_WIDTH_DP: Float = CELL_WIDTH_DP + 2 * PADDING_DP
    const val TILE_GAP_DP: Float = 8f
    /** Under this height a rail cannot show two of its buttons: it does not move away from my tile. */
    const val MIN_RAIL_HEIGHT_DP: Float = 180f

    fun cellWidthDp(fontScale: Float): Float = CELL_WIDTH_DP * fontScale.coerceIn(1f, MAX_CELL_FONT_SCALE)

    fun railWidthDp(fontScale: Float): Float = cellWidthDp(fontScale) + 2 * PADDING_DP

    fun pillHeightDp(fontScale: Float): Float = PILL_HEIGHT_DP + CAPTION_LINE_DP * (fontScale.coerceIn(1f, 2f) - 1f)

    /**
     * What the rails leave free at the foot of the screen: nothing when the pill fits BETWEEN them (landscape, tablet) —
     * they center on the whole height —, the height of the pill when it takes their column (portrait).
     */
    fun bottomClearance(containerWidthDp: Float, safeHorizontalDp: Float, fontScale: Float = 1f): Float {
        val pillWidth = min(PILL_MAX_WIDTH_DP, containerWidthDp - 2 * PILL_SIDE_PADDING_DP)
        val between = containerWidthDp - 2 * (safeHorizontalDp + EDGE_INSET_DP + railWidthDp(fontScale))
        return if (between >= pillWidth) 0f else pillHeightDp(fontScale) + PILL_GAP_DP
    }

    /**
     * In portrait the rails center UNDER my tile when it rests in the upper half, above it in the lower half (iOS « en
     * portrait, ils se centrent sous elle »). In landscape the tile yields its corner instead ([CallSelfTileLaw]).
     */
    fun bounds(containerHeightDp: Float, topDp: Float, bottomDp: Float, isLandscape: Boolean, tile: CallVerticalSpan?): CallRailBounds {
        val free = CallRailBounds(topDp, bottomDp)
        if (isLandscape || tile == null) return free
        val cleared = if (tile.topDp + tile.bottomDp < containerHeightDp) {
            CallRailBounds(maxOf(topDp, tile.bottomDp + TILE_GAP_DP), bottomDp)
        } else {
            CallRailBounds(topDp, maxOf(bottomDp, containerHeightDp - tile.topDp + TILE_GAP_DP))
        }
        return if (containerHeightDp - cleared.topDp - cleared.bottomDp < MIN_RAIL_HEIGHT_DP) free else cleared
    }

    /**
     * The translation of a rail OFF the screen: toward its own edge (« my image » opens the march, « the call » closes
     * it), turned round in right-to-left reading. Negative = toward the left.
     */
    fun slideOffset(side: CallRailSide, isRightToLeft: Boolean, safeHorizontalDp: Float, fontScale: Float = 1f): Float {
        val travel = railWidthDp(fontScale) + EDGE_INSET_DP + safeHorizontalDp
        val towardsLeft = (side == CallRailSide.Leading) != isRightToLeft
        return if (towardsLeft) -travel else travel
    }
}

/**
 * #24248 — a caption that does not fit its cell shrinks, never below [MIN_SCALE] (iOS `minimumScaleFactor(0.7)`); past
 * that it is cut on its one line (iOS `lineLimit(1)`), so the captioned pill and the rail cells keep their height.
 */
object CallCaptionFit {
    const val MIN_SCALE: Float = 0.7f

    fun scale(naturalWidth: Float, availableWidth: Float): Float =
        if (naturalWidth <= availableWidth || naturalWidth <= 0f) 1f else maxOf(availableWidth / naturalWidth, MIN_SCALE)
}
