package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius

/** L'encre du halo : blanche sur une scène sombre ou moyenne, sombre sur une scène claire (ton [MeeshyGlassTone.OnLight]). */
public enum class MeeshySelectionHaloInk {
    OnMedia,
    MediaBackdrop,
    ;

    public val color: Color
        get() = when (this) {
            OnMedia -> MeeshyMediaChromeColors.OnMedia
            MediaBackdrop -> MeeshyMediaChromeColors.MediaBackdrop
        }
}

/** Ce que le halo suit : la silhouette de l'objet (sticker, texte, dessin) ou la boîte arrondie d'un média opaque. */
@Immutable
public sealed interface MeeshySelectionHaloShape {
    public data object Content : MeeshySelectionHaloShape

    @Immutable
    public data class Rounded(val radius: Dp) : MeeshySelectionHaloShape
}

/** Une lueur du halo : sans décalage, un flou (en dp) et une opacité. */
@Immutable
public data class MeeshySelectionHaloLayer(public val radius: Float, public val opacity: Float)

/** Le halo résolu : son encre et ses deux lueurs, rayons en dp d'écran. */
@Immutable
public data class MeeshySelectionHaloRecipe(
    public val ink: MeeshySelectionHaloInk,
    public val layers: List<MeeshySelectionHaloLayer>,
)

/**
 * Ce que le halo peint pour une forme et une intensité de lueur (0 : éteint, 1 : allumé) : les opacités des deux lueurs de
 * la silhouette, et les lueurs de la boîte arrondie. Éteint, la boîte n'a AUCUNE couche : un objet non choisi ne porte aucun calque.
 */
@Immutable
public data class MeeshySelectionHaloPaint(
    public val silhouette: List<Float>,
    public val box: List<MeeshySelectionHaloLayer>,
)

/** Les traits des repères : la ligne engagée, les lignes candidates et le contour de la scène (dp et fractions). */
@Immutable
public data class MeeshySnapGuidesStyle(
    public val engagedWidth: Float,
    public val engagedEdgeWidth: Float,
    public val candidateOpacity: Float,
    public val candidateWidth: Float,
    public val candidateDash: List<Float>,
    public val boundsOpacity: Float,
    public val boundsWidth: Float,
    public val boundsInset: Float,
)

/**
 * La recette en valeurs de K23 : toutes ses mesures propres, nulle part ailleurs. Miroir de `MeeshySelectionFeedbackRecipe`
 * (iOS). Les mesures sont en dp, les opacités en fraction, les durées en ms.
 */
public object MeeshySelectionFeedbackRecipe {
    /** Les deux lueurs de la planche : flou 10 à 95 %, flou 24 à 55 % (σ 5 et 12). */
    public val haloLayers: List<MeeshySelectionHaloLayer> = listOf(
        MeeshySelectionHaloLayer(radius = 10f, opacity = 0.95f),
        MeeshySelectionHaloLayer(radius = 24f, opacity = 0.55f),
    )

    /** « Augmenter le contraste » : 100 % et 80 %. */
    public val haloLayersIncreasedContrast: List<MeeshySelectionHaloLayer> = listOf(
        MeeshySelectionHaloLayer(radius = 10f, opacity = 1f),
        MeeshySelectionHaloLayer(radius = 24f, opacity = 0.8f),
    )

    public const val HALO_FADE_IN_MILLIS: Int = 150
    public const val HALO_FADE_OUT_MILLIS: Int = 100

    public const val ENGAGED_WIDTH_DP: Float = 1.5f

    /** Le liseré sombre de chaque côté de la ligne engagée, pour qu'elle tienne sur une scène claire. */
    public const val ENGAGED_EDGE_WIDTH_DP: Float = 0.5f
    public const val CANDIDATE_OPACITY: Float = 0.3f
    public const val CANDIDATE_WIDTH_DP: Float = 0.5f
    public val candidateDash: List<Float> = listOf(2f, 6f)
    public const val BOUNDS_OPACITY: Float = 0.9f
    public const val BOUNDS_WIDTH_DP: Float = 2f
    public const val BOUNDS_INSET_DP: Float = 1f

    /** Deux fractions à moins de cet écart sont la même ligne. */
    public const val SAME_LINE_TOLERANCE: Float = 0.000_001f

    /** Android 8 à 11 n'a pas de `RenderEffect` : la silhouette retombe sur la boîte arrondie de ce rayon (choix 14 de la fiche). */
    public val fallbackBoxRadius: Dp = MeeshyRadius.md

    /**
     * Le halo d'un ton : l'encre suit le ton, les rayons se divisent par l'échelle que l'hôte applique à l'objet (le flou
     * reste en dp d'écran). Une échelle nulle, négative ou non finie vaut 1.
     */
    public fun halo(tone: MeeshyGlassTone, isIncreasedContrast: Boolean, scale: Float): MeeshySelectionHaloRecipe {
        val divisor = if (scale.isFinite() && scale > 0f) scale else 1f
        val layers = if (isIncreasedContrast) haloLayersIncreasedContrast else haloLayers
        return MeeshySelectionHaloRecipe(
            ink = if (tone == MeeshyGlassTone.OnLight) MeeshySelectionHaloInk.MediaBackdrop else MeeshySelectionHaloInk.OnMedia,
            layers = layers.map { MeeshySelectionHaloLayer(radius = it.radius / divisor, opacity = it.opacity) },
        )
    }

    /** La forme réellement peinte : sans `RenderEffect`, la silhouette se rabat sur la boîte arrondie. */
    public fun effectiveShape(shape: MeeshySelectionHaloShape, supportsSilhouette: Boolean): MeeshySelectionHaloShape =
        if (shape == MeeshySelectionHaloShape.Content && !supportsSilhouette) MeeshySelectionHaloShape.Rounded(fallbackBoxRadius) else shape

    /**
     * La boîte se remplit-elle sous l'objet ? Oui pour un média opaque ([MeeshySelectionHaloShape.Rounded], que l'objet
     * recouvre, comme sur iOS) ; jamais pour une silhouette retombée sur la boîte (Android 8 à 11, capture logicielle) : seule
     * la lueur EXTÉRIEURE se peint, un texte ou un sticker ne se pose pas sur une carte de l'encre du halo.
     */
    public fun boxFillsInside(shape: MeeshySelectionHaloShape): Boolean = shape is MeeshySelectionHaloShape.Rounded

    /** La peinture d'un halo : la silhouette ne prend que la forme [MeeshySelectionHaloShape.Content], la boîte que `Rounded`, et rien ne se peint lueur éteinte. */
    public fun paint(recipe: MeeshySelectionHaloRecipe, shape: MeeshySelectionHaloShape, glow: Float): MeeshySelectionHaloPaint {
        val lit = glow.isFinite() && glow > 0f
        val intensity = if (lit) minOf(glow, 1f) else 0f
        return when (shape) {
            MeeshySelectionHaloShape.Content -> MeeshySelectionHaloPaint(
                silhouette = recipe.layers.map { it.opacity * intensity },
                box = emptyList(),
            )
            is MeeshySelectionHaloShape.Rounded -> MeeshySelectionHaloPaint(
                silhouette = recipe.layers.map { 0f },
                box = if (lit) recipe.layers.map { MeeshySelectionHaloLayer(radius = it.radius, opacity = it.opacity * intensity) } else emptyList(),
            )
        }
    }

    public fun guides(): MeeshySnapGuidesStyle = MeeshySnapGuidesStyle(
        engagedWidth = ENGAGED_WIDTH_DP,
        engagedEdgeWidth = ENGAGED_EDGE_WIDTH_DP,
        candidateOpacity = CANDIDATE_OPACITY,
        candidateWidth = CANDIDATE_WIDTH_DP,
        candidateDash = candidateDash,
        boundsOpacity = BOUNDS_OPACITY,
        boundsWidth = BOUNDS_WIDTH_DP,
        boundsInset = BOUNDS_INSET_DP,
    )

    /** Le fondu du halo : 150 ms à l'apparition, 100 ms au retrait, aucun (0) sous « réduire les animations ». */
    public fun fadeMillis(appearing: Boolean, reduceMotion: Boolean): Int = when {
        reduceMotion -> 0
        appearing -> HALO_FADE_IN_MILLIS
        else -> HALO_FADE_OUT_MILLIS
    }
}
