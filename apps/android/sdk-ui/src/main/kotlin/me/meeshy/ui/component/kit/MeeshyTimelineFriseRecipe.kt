package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.theme.CanvasChromeScheme
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/** L'encre de la frise : blanche sur la plaque sombre d'un média, celle du thème sur une feuille claire (ton `Theme`). */
public enum class MeeshyTimelineFriseInk { OnMedia, Theme }

/**
 * **La recette en valeurs de la frise** : toutes ses mesures propres, nulle part ailleurs (fiche K22 § 6), et ce que l'état
 * du geste en fait. Aucun verre, aucune couleur en dur. Miroir de `MeeshyTimelineFriseRecipe` (iOS), mêmes mesures en dp.
 */
@Immutable
public data class MeeshyTimelineFriseRecipe(
    val heldPart: MeeshyTimelineFrisePart?,
    val isSnapped: Boolean,
    val isZoomed: Boolean,
    val hasSelection: Boolean,
    val contentOpacity: Float,
    val ink: MeeshyTimelineFriseInk,
) {
    /** Une piste choisie efface les autres barres à 50 % ; rien de choisi, aucune. */
    public fun barOpacity(isSelected: Boolean): Float = if (hasSelection && !isSelected) DIMMED_OPACITY else 1f

    /** Les losanges s'effacent pendant qu'une poignée est tenue. */
    public val keyframeOpacity: Float
        get() = if (heldPart == MeeshyTimelineFrisePart.Start || heldPart == MeeshyTimelineFrisePart.End) 0f else 1f

    public companion object {
        // Rangées, barres, couloir. La rangée suit la cible tactile d'Android : 48 dp.
        public val ROW_HEIGHT: Dp = MeeshyControlSize.minTouchTarget
        public val REGULAR_BAR_HEIGHT: Dp = 34.dp
        public val TALL_BAR_HEIGHT: Dp = 40.dp
        public val LANE_WIDTH: Dp = 26.dp
        public val LANE_GAP: Dp = MeeshySpacing.xsPlus
        public val ICON_SIZE: Dp = MeeshyIconSize.md
        public const val ICON_OPACITY: Float = 0.75f
        public const val BED_OPACITY: Float = 0.06f
        public val RADIUS: Dp = MeeshyRadius.xs

        // Règle.
        public val RULER_HEIGHT: Dp = MeeshyControlSize.minTouchTarget
        public val RULER_DRAWN_HEIGHT: Dp = 18.dp
        public val MINOR_TICK_HEIGHT: Dp = 4.dp
        public val MAJOR_TICK_HEIGHT: Dp = 9.dp
        public val TICK_WIDTH: Dp = 1.dp
        public const val MINOR_TICK_OPACITY: Float = 0.35f
        public const val MAJOR_TICK_OPACITY: Float = 0.7f
        public const val LABEL_OPACITY: Float = 0.85f
        public val SCROLL_BAR_HEIGHT: Dp = 1.5.dp
        public val SCROLL_BAR_MINIMUM_WIDTH: Dp = 6.dp
        public const val SCROLL_BAR_OPACITY: Float = 0.8f

        // Piste choisie.
        public val RING_WIDTH: Dp = 2.dp
        public val HALO_RADIUS: Dp = 14.dp
        public const val HALO_OPACITY: Float = 0.45f
        public const val DIMMED_OPACITY: Float = 0.5f
        public val HANDLE_WIDTH: Dp = 10.dp
        public val KEYFRAME_SIZE: Dp = 12.dp
        public val KEYFRAME_BORDER: Dp = 2.dp

        // Accroche.
        public val SNAP_LINE_WIDTH: Dp = 2.dp
        public val SNAP_DASH: Dp = 4.dp
        public val SNAP_GAP: Dp = 3.dp

        // Tête.
        public val PLAYHEAD_WIDTH: Dp = 2.dp
        public val PLAYHEAD_OVERFLOW: Dp = 5.dp
        public val PLAYHEAD_CAP: Dp = 14.dp
        public val PLAYHEAD_HALO_RADIUS: Dp = 10.dp

        // Liserés, désactivée, anneau de focus.
        public val EDGE_WIDTH: Dp = 1.dp
        public const val EDGE_OPACITY: Float = 0.55f
        public const val DISABLED_OPACITY: Float = 0.4f
        public val FOCUS_RING_WIDTH: Dp = 2.dp

        // Ligne du haut.
        public val TOP_LINE_GAP: Dp = MeeshySpacing.smPlus
        public val HINT_HEIGHT: Dp = 34.dp

        // Durées.
        public const val SNAP_FADE_MILLIS: Int = 100
        public const val SELECTION_FADE_MILLIS: Int = 150
        public const val SETTLE_MILLIS: Int = 200

        /** Le glissé d'une barre ou d'une poignée ne part qu'au-delà de ce seuil (dp). */
        public val DRAG_THRESHOLD: Dp = 2.dp

        /** Le défilement du fond d'une frise zoomée (dp). */
        public val PAN_THRESHOLD: Dp = 8.dp

        /** Ce que la cible d'une poignée gagne sur la loi partagée (44) pour atteindre les 48 dp d'Android. */
        public val HANDLE_REACH: Dp = MeeshyControlSize.minTouchTarget - MeeshyControlSize.tapTarget

        /** Le couloir d'icônes et la règle (fiche : 26 + 6). */
        public val TIME_INSET: Dp = LANE_WIDTH + LANE_GAP

        public fun barHeight(height: MeeshyTimelineFriseTrackHeight): Dp =
            if (height == MeeshyTimelineFriseTrackHeight.Tall) TALL_BAR_HEIGHT else REGULAR_BAR_HEIGHT

        public fun resolve(
            tone: MeeshyGlassTone,
            isEnabled: Boolean,
            held: MeeshyTimelineFrisePart?,
            isSnapped: Boolean,
            isZoomed: Boolean,
            hasSelection: Boolean,
        ): MeeshyTimelineFriseRecipe {
            val active = if (isEnabled) held else null
            return MeeshyTimelineFriseRecipe(
                heldPart = active,
                isSnapped = isSnapped && active != null && active != MeeshyTimelineFrisePart.Playhead,
                isZoomed = isZoomed,
                hasSelection = hasSelection,
                contentOpacity = if (isEnabled) 1f else DISABLED_OPACITY,
                ink = if (tone == MeeshyGlassTone.Theme) MeeshyTimelineFriseInk.Theme else MeeshyTimelineFriseInk.OnMedia,
            )
        }
    }
}

// region Jetons

/** La tête, l'anneau, les poignées et les losanges : blancs, toujours sur un liseré sombre. */
public val MeeshyTimelineFriseRecipe.markColor: Color get() = MeeshyMediaChromeColors.OnMedia

public val MeeshyTimelineFriseRecipe.edgeColor: Color
    get() = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = MeeshyTimelineFriseRecipe.EDGE_OPACITY)

public val MeeshyTimelineFriseRecipe.haloColor: Color
    get() = MeeshyMediaChromeColors.OnMedia.copy(alpha = MeeshyTimelineFriseRecipe.HALO_OPACITY)

/** L'encre de la frise : blanche sur un média, [themeInk] sur une feuille claire. */
public fun MeeshyTimelineFriseRecipe.inkColor(themeInk: Color): Color = when (ink) {
    MeeshyTimelineFriseInk.OnMedia -> MeeshyMediaChromeColors.OnMedia
    MeeshyTimelineFriseInk.Theme -> themeInk
}

public fun MeeshyTimelineFriseRecipe.labelColor(themeInk: Color): Color =
    inkColor(themeInk).copy(alpha = MeeshyTimelineFriseRecipe.LABEL_OPACITY)

public fun MeeshyTimelineFriseRecipe.tickColor(isMajor: Boolean, themeInk: Color): Color =
    inkColor(themeInk).copy(alpha = if (isMajor) MeeshyTimelineFriseRecipe.MAJOR_TICK_OPACITY else MeeshyTimelineFriseRecipe.MINOR_TICK_OPACITY)

public fun MeeshyTimelineFriseRecipe.bedColor(themeInk: Color): Color =
    inkColor(themeInk).copy(alpha = MeeshyTimelineFriseRecipe.BED_OPACITY)

public fun MeeshyTimelineFriseRecipe.iconColor(themeInk: Color): Color =
    inkColor(themeInk).copy(alpha = MeeshyTimelineFriseRecipe.ICON_OPACITY)

public fun MeeshyTimelineFriseRecipe.scrollBarColor(themeInk: Color): Color =
    inkColor(themeInk).copy(alpha = MeeshyTimelineFriseRecipe.SCROLL_BAR_OPACITY)

/** La ligne d'accroche : jaune sur la plaque d'un média, à l'encre du thème sur une feuille claire (le jaune y tomberait à 1,7:1). */
public fun MeeshyTimelineFriseRecipe.snapLineColor(themeInk: Color): Color = when (ink) {
    MeeshyTimelineFriseInk.OnMedia -> MeeshyMediaChromeColors.MediaTrim
    MeeshyTimelineFriseInk.Theme -> themeInk
}

/** L'étiquette d'accroche reste jaune, encre sombre, dans les deux tons. */
public val MeeshyTimelineFriseRecipe.snapLabelFill: Color get() = MeeshyMediaChromeColors.MediaTrim

public val MeeshyTimelineFriseRecipe.snapLabelInk: Color get() = MeeshyMediaChromeColors.MediaBackdrop

/** La puce de l'invite : le voile d'un média, ou un voile de l'encre du thème sur une feuille claire (le voile blanc y disparaîtrait). */
public fun MeeshyTimelineFriseRecipe.hintFill(themeInk: Color): Color = when (ink) {
    MeeshyTimelineFriseInk.OnMedia -> MeeshyMediaChromeColors.MediaFill
    MeeshyTimelineFriseInk.Theme -> inkColor(themeInk).copy(alpha = MeeshyTimelineFriseRecipe.BED_OPACITY)
}

public fun MeeshyTimelineFriseRecipe.focusColor(themeInk: Color): Color = inkColor(themeInk)

private fun contrast(foreground: Color, background: Color): Double =
    CanvasChromeScheme.contrastRatio(foreground.luminance().toDouble(), background.luminance().toDouble())

/** Le contraste calculé, jamais déclaré : l'encre de l'étiquette sur son jaune. */
public val MeeshyTimelineFriseRecipe.snapLabelContrast: Double get() = contrast(snapLabelInk, snapLabelFill)

/** La ligne d'accroche contre ce qui la porte : la plaque sombre, ou [themeBackground], le fond de l'app. */
public fun MeeshyTimelineFriseRecipe.snapLineContrast(themeInk: Color, themeBackground: Color): Double {
    val ground = if (ink == MeeshyTimelineFriseInk.Theme) themeBackground else MeeshyMediaChromeColors.MediaBackdrop
    return contrast(snapLineColor(themeInk), ground)
}

/** Une marque blanche contre son liseré sombre : lisible sur toute barre teintée. */
public val MeeshyTimelineFriseRecipe.markContrast: Double get() = contrast(markColor, MeeshyMediaChromeColors.MediaBackdrop)

// endregion
