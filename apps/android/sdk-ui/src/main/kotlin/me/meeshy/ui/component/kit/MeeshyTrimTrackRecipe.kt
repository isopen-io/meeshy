package me.meeshy.ui.component.kit

import androidx.compose.ui.graphics.Color
import kotlin.math.pow
import me.meeshy.ui.theme.MeeshyAdaptiveColors
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/** L'encre du relevé : blanche sur un média, un panneau ou un verre ; celle du thème sur une feuille claire (ton `theme`). */
public enum class MeeshyTrimTrackInk { OnMedia, Theme }

/**
 * La recette en valeurs d'une piste de coupe : toutes ses mesures propres, nulle part ailleurs. Miroir de
 * `MeeshyTrimTrackRecipe` (iOS). Les mesures sont en dp (le pendant de points), les opacités en fraction, les durées en ms.
 */
public data class MeeshyTrimTrackRecipe(
    public val heldPart: MeeshyTrimTrackPart?,
    public val isPrecise: Boolean,
    public val isRemoval: Boolean,
    public val contentOpacity: Float,
    public val ink: MeeshyTrimTrackInk,
) {
    /** La prise d'une poignée : 18 de haut, 26 tenue, 22 sous le pointeur. */
    public fun gripHeight(part: MeeshyTrimTrackPart, isHovered: Boolean = false): Float = when {
        heldPart == part -> HELD_GRIP_HEIGHT_DP
        isHovered -> HOVERED_GRIP_HEIGHT_DP
        else -> REST_GRIP_HEIGHT_DP
    }

    public val playheadWidth: Float get() = if (heldPart == MeeshyTrimTrackPart.Playhead) HELD_PLAYHEAD_WIDTH_DP else PLAYHEAD_WIDTH_DP

    /** En précision, seule la poignée tenue reste ; la tête, le liseré et le relevé s'effacent. */
    public fun handleOpacity(part: MeeshyTrimTrackPart): Float = if (isPrecise && heldPart != part) 0f else 1f

    public val chromeOpacity: Float get() = if (isPrecise) 0f else 1f

    // region Jetons

    /** Le jaune de la coupe, la couleur d'erreur d'un retrait. */
    public val handleColor: Color get() = if (isRemoval) MeeshyPalette.Error else MeeshyMediaChromeColors.MediaTrim

    public val bedColor: Color get() = MeeshyMediaChromeColors.MediaBackdrop

    public val veilColor: Color get() = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = VEIL_OPACITY)

    public val gripColor: Color get() = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = GRIP_OPACITY)

    public val handleShadowColor: Color get() = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = HANDLE_SHADOW_OPACITY)

    public val playheadColor: Color get() = MeeshyMediaChromeColors.OnMedia

    public val playheadHaloColor: Color get() = MeeshyMediaChromeColors.OnMedia.copy(alpha = PLAYHEAD_HALO_OPACITY)

    public val loupeColor: Color get() = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = LOUPE_OPACITY)

    public val capsuleColor: Color get() = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = CAPSULE_OPACITY)

    public val capsuleInk: Color get() = MeeshyMediaChromeColors.OnMedia

    public fun readoutColor(isDark: Boolean): Color = when (ink) {
        MeeshyTrimTrackInk.OnMedia -> MeeshyMediaChromeColors.OnMediaSecondary
        MeeshyTrimTrackInk.Theme -> MeeshyAdaptiveColors.textPrimary(isDark).copy(alpha = READOUT_OPACITY)
    }

    /** La durée gardée : en jaune sur un média, en encre pleine sur une feuille claire. */
    public fun keptColor(isDark: Boolean): Color = when (ink) {
        MeeshyTrimTrackInk.OnMedia -> MeeshyMediaChromeColors.MediaTrim
        MeeshyTrimTrackInk.Theme -> MeeshyAdaptiveColors.textPrimary(isDark)
    }

    public fun tickColor(isMajor: Boolean): Color =
        MeeshyMediaChromeColors.OnMedia.copy(alpha = if (isMajor) MAJOR_TICK_OPACITY else MINOR_TICK_OPACITY)

    /** Le contraste calculé, jamais déclaré : la tête sur le lit sombre. */
    public val playheadContrast: Double get() = contrastRatio(playheadColor, bedColor)

    /** La durée gardée contre ce qui la porte : le lit sombre, ou le fond de l'app en ton `theme`. */
    public fun keptContrast(isDark: Boolean): Double {
        val ground = if (ink == MeeshyTrimTrackInk.Theme) MeeshyAdaptiveColors.backgroundPrimary(isDark) else bedColor
        return contrastRatio(keptColor(isDark), ground)
    }

    // endregion

    public companion object {
        public const val REGULAR_HEIGHT_DP: Float = 56f
        public const val TALL_HEIGHT_DP: Float = 60f
        public val RADIUS_DP: Float = MeeshyRadius.smPlus.value
        public val HANDLE_WIDTH_DP: Float = MeeshySpacing.mdPlus.value
        public const val FRAME_THICKNESS_DP: Float = 3f
        public const val GRIP_WIDTH_DP: Float = 3f
        public const val REST_GRIP_HEIGHT_DP: Float = 18f
        public const val HELD_GRIP_HEIGHT_DP: Float = 26f
        public const val HOVERED_GRIP_HEIGHT_DP: Float = 22f
        public const val GRIP_RADIUS_DP: Float = 2f
        public const val GRIP_OPACITY: Float = 0.55f
        public const val HANDLE_SHADOW_RADIUS_DP: Float = 2f
        public const val HANDLE_SHADOW_OPACITY: Float = 0.35f
        public const val PLAYHEAD_WIDTH_DP: Float = 3f
        public const val HELD_PLAYHEAD_WIDTH_DP: Float = 4f
        public const val PLAYHEAD_HALO_RADIUS_DP: Float = 8f
        public const val PLAYHEAD_HALO_OPACITY: Float = 0.5f
        public const val VEIL_OPACITY: Float = 0.62f
        public const val LOUPE_OPACITY: Float = 0.78f
        public const val DISABLED_OPACITY: Float = 0.4f
        public const val READOUT_OPACITY: Float = 0.85f
        public val READOUT_GAP_DP: Float = MeeshySpacing.xsPlus.value
        public const val READOUT_SHRINK: Float = 0.7f

        /** La cible tactile d'une poignée et de la tête : 48 dp sur Android, centrée sur le trait, elle déborde le dessin. */
        public val HIT_WIDTH_DP: Float = MeeshyControlSize.minTouchTarget.value
        public const val FOCUS_RING_WIDTH_DP: Float = 2f
        public const val TICK_WIDTH_DP: Float = 1f
        public const val CENTER_LINE_WIDTH_DP: Float = 2f
        public const val MINOR_TICK_FRACTION: Float = 0.3f
        public const val MAJOR_TICK_FRACTION: Float = 0.6f
        public const val MINOR_TICK_OPACITY: Float = 0.5f
        public const val MAJOR_TICK_OPACITY: Float = 0.9f
        public const val CAPSULE_OPACITY: Float = 0.6f

        /** L'appui long qui ouvre la précision, et le jeu toléré pendant qu'il tient. */
        public const val HOLD_MILLIS: Long = 400L
        public const val HOLD_SLOP_DP: Float = 4f

        /** Le glissé ne part qu'au-delà de ce seuil. */
        public const val DRAG_THRESHOLD_DP: Float = 2f
        public const val LOUPE_FADE_MILLIS: Int = 150

        /** Plage changée par l'hôte (annuler, réinitialiser) : la poignée glisse en 200 ms. */
        public const val SETTLE_MILLIS: Int = 200

        public fun height(height: MeeshyTrimTrackHeight): Float =
            if (height == MeeshyTrimTrackHeight.Tall) TALL_HEIGHT_DP else REGULAR_HEIGHT_DP

        public fun resolve(
            tone: MeeshyGlassTone,
            selection: MeeshyTrimTrackSelection,
            isEnabled: Boolean,
            held: MeeshyTrimTrackPart?,
            isPrecise: Boolean,
        ): MeeshyTrimTrackRecipe {
            val active = if (isEnabled) held else null
            return MeeshyTrimTrackRecipe(
                heldPart = active,
                isPrecise = isPrecise && active != null && active != MeeshyTrimTrackPart.Playhead,
                isRemoval = selection == MeeshyTrimTrackSelection.Removed,
                contentOpacity = if (isEnabled) 1f else DISABLED_OPACITY,
                ink = if (tone == MeeshyGlassTone.Theme) MeeshyTrimTrackInk.Theme else MeeshyTrimTrackInk.OnMedia,
            )
        }
    }
}

/** Le rapport de contraste WCAG 2.x de deux couleurs opaques. */
private fun contrastRatio(first: Color, second: Color): Double {
    val a = first.relativeLuminance()
    val b = second.relativeLuminance()
    return (maxOf(a, b) + CONTRAST_OFFSET) / (minOf(a, b) + CONTRAST_OFFSET)
}

private fun Color.relativeLuminance(): Double {
    fun channel(value: Float): Double {
        val linear = value.toDouble()
        return if (linear <= LINEAR_THRESHOLD) linear / LINEAR_SLOPE else ((linear + GAMMA_OFFSET) / GAMMA_SCALE).pow(GAMMA)
    }
    return RED_WEIGHT * channel(red) + GREEN_WEIGHT * channel(green) + BLUE_WEIGHT * channel(blue)
}

private const val CONTRAST_OFFSET: Double = 0.05
private const val LINEAR_THRESHOLD: Double = 0.03928
private const val LINEAR_SLOPE: Double = 12.92
private const val GAMMA_OFFSET: Double = 0.055
private const val GAMMA_SCALE: Double = 1.055
private const val GAMMA: Double = 2.4
private const val RED_WEIGHT: Double = 0.2126
private const val GREEN_WEIGHT: Double = 0.7152
private const val BLUE_WEIGHT: Double = 0.0722
