package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import me.meeshy.sdk.model.theme.CanvasChromeScheme
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshyPalette

/** La teinte de ce que la bande peint : le cercle, le fond plein, le voile d'attente et le nom. */
public enum class MeeshyTileTone {
    OnMedia,
    ThemeInk,
}

/** L'encre des glyphes que la bande dessine sur le fond plein de la courante. */
public enum class MeeshyTileInk {
    Indigo950,
    ThemeInverse,
}

/**
 * **La recette d'une vignette en VALEURS** : un composable ne s'inspecte pas, sa recette si. Toute valeur chiffrée de la
 * vignette vit ici, nulle part ailleurs. K19 ne pose aucune matière : ni verre, ni flou, ni liseré. Miroir de
 * `MeeshyTileRecipe` (iOS), mêmes vecteurs de parité.
 */
@Immutable
public data class MeeshyTileRecipe(
    val tone: MeeshyTileTone,
    /** L'opacité du cercle : 1 sur la courante en style `Ring`, sinon 0. */
    val ringOpacity: Float,
    /** L'opacité du fond derrière l'aperçu : nulle en `Ring`, pleine sur la courante en `Fill`, un voile sur les autres. */
    val fillOpacity: Float,
    val fillInk: MeeshyTileInk?,
    /** Appui et survol 85 %, désactivée 40 %. */
    val opacity: Float,
    val isActionEnabled: Boolean,
) {
    public val respondsToTouch: Boolean get() = isActionEnabled

    public val playsHaptic: Boolean get() = isActionEnabled

    public companion object {
        public const val DISABLED_OPACITY: Float = 0.4f
        public const val PRESSED_OPACITY: Float = MeeshyOpacity.intense

        /** Le voile d'un aperçu en attente. */
        public const val PLACEHOLDER_VEIL: Float = MeeshyOpacity.subtle

        /** Le voile des vignettes non courantes en style `Fill`. */
        public const val REST_FILL_OPACITY: Float = MeeshyOpacity.subtle
        public const val NEIGHBOUR_SCALE: Float = 0.78f
        public const val NEIGHBOUR_OPACITY: Float = 0.6f
        public const val RING_FADE_MILLIS: Int = 200
        public const val NEIGHBOUR_FADE_MILLIS: Int = 200
        public const val EDGE_FADE_MILLIS: Int = 150
        public const val REVEAL_MILLIS: Int = 250

        /** Le défilement est au repos quand le centre n'a plus bougé depuis ce délai. */
        public const val REST_MILLIS: Int = 150

        /** L'estompe de bord : la largeur d'une cible tactile iOS (44), sur les deux plateformes. */
        public val EDGE_FADE_DP: Float = MeeshyControlSize.tapTarget.value

        public fun resolve(
            surface: MeeshyTileSurface,
            selectionStyle: MeeshyTileSelectionStyle,
            isSelected: Boolean,
            isPressed: Boolean = false,
            isHovered: Boolean = false,
            isEnabled: Boolean = true,
        ): MeeshyTileRecipe {
            val responding = (isPressed || isHovered) && isEnabled
            return MeeshyTileRecipe(
                tone = if (surface == MeeshyTileSurface.Theme) MeeshyTileTone.ThemeInk else MeeshyTileTone.OnMedia,
                ringOpacity = if (selectionStyle == MeeshyTileSelectionStyle.Ring && isSelected) 1f else 0f,
                fillOpacity = fillOpacity(selectionStyle, isSelected),
                fillInk = fillInk(surface, selectionStyle, isSelected),
                opacity = if (isEnabled) (if (responding) PRESSED_OPACITY else 1f) else DISABLED_OPACITY,
                isActionEnabled = isEnabled,
            )
        }

        private fun fillOpacity(style: MeeshyTileSelectionStyle, isSelected: Boolean): Float = when {
            style != MeeshyTileSelectionStyle.Fill -> 0f
            isSelected -> 1f
            else -> REST_FILL_OPACITY
        }

        private fun fillInk(surface: MeeshyTileSurface, style: MeeshyTileSelectionStyle, isSelected: Boolean): MeeshyTileInk? = when {
            style != MeeshyTileSelectionStyle.Fill || !isSelected -> null
            surface == MeeshyTileSurface.Theme -> MeeshyTileInk.ThemeInverse
            else -> MeeshyTileInk.Indigo950
        }
    }
}

// region Jetons

/** La couleur du cercle, du fond plein, du voile et du nom. [themeInk] : l'encre du thème. */
public fun MeeshyTileRecipe.toneColor(themeInk: Color): Color = when (tone) {
    MeeshyTileTone.OnMedia -> MeeshyMediaChromeColors.OnMedia
    MeeshyTileTone.ThemeInk -> themeInk
}

/** L'encre des glyphes posés sur le fond plein ; `null` hors de la courante pleine. [themeInverse] : l'inverse de l'encre du thème. */
public fun MeeshyTileRecipe.fillInkColor(themeInverse: Color): Color? = when (fillInk) {
    MeeshyTileInk.Indigo950 -> MeeshyPalette.Indigo950
    MeeshyTileInk.ThemeInverse -> themeInverse
    null -> null
}

/** Le cercle (ou le nom) contre le fond sur lequel la bande se pose : le contraste est celui de la RECETTE, pas d'une valeur recopiée. */
public fun MeeshyTileRecipe.contrast(backdrop: Color, themeInk: Color): Double =
    CanvasChromeScheme.contrastRatio(toneColor(themeInk).luminance().toDouble(), backdrop.luminance().toDouble())

// endregion
