package me.meeshy.ui.component.kit

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.EaseInOut
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Un disque résolu, en VALEURS : un composable ne s'inspecte pas, sa recette si. Le repos est un verre dense à l'encre
 * blanche ; le chaud reprend le fond et l'encre de la tenue de K02 (`Active` pour la duplication, `Destructive` pour la
 * poubelle) et pose un anneau de la couleur du fond. Miroir de `MeeshyDragTargetsDiscRecipe` (iOS).
 */
@Immutable
public data class MeeshyDragTargetsDiscRecipe(
    val target: MeeshyDragTarget,
    val isHot: Boolean,
    val diameterDp: Float,
    val scale: Float,
    val glyphSizeDp: Float,
    val density: MeeshyGlassDensity,
    /** Ce que K25 demande à K01 : le verre au ton de l'hôte, ou aucune matière quand le fond est plein. */
    val glass: MeeshyGlassButtonGlassRequest,
    val fill: MeeshyGlassButtonFill,
    val fillOpacity: Float,
    val ink: MeeshyGlassButtonInk,
    val ringWidthDp: Float,
    val ringOpacity: Float,
    /**
     * L'ombre de la surface K01 sous le disque chaud à fond plein ; `null` au repos (le verre porte la sienne) et en fond
     * plein de « réduire la transparence ».
     */
    val shadow: MeeshyGlassButtonShadow?,
    internal val button: MeeshyGlassButtonRecipe,
) {
    /** Le fond chaud, avant son opacité. [themeInk] : l'encre du thème, pour le ton `Theme`. */
    public fun fillColor(themeInk: Color): Color = if (isHot) button.fillColor(themeInk) else Color.Transparent

    public fun inkColor(themeInk: Color, themeInverse: Color): Color =
        if (isHot) button.inkColor(themeInk, themeInverse) else MeeshyMediaChromeColors.OnMedia

    /** La couleur de l'anneau : celle du fond chaud. */
    public fun ringColor(themeInk: Color): Color = button.fillColor(themeInk)

    /** L'encre contre son fond plein, à pleine opacité ; `null` au repos et quand le fond est le verre. */
    public fun solidContrast(themeInk: Color, themeInverse: Color): Double? =
        if (isHot) button.solidContrast(themeInk, themeInverse) else null
}

/** La recette de K25 : toutes ses mesures propres, nulle part ailleurs. Miroir de `MeeshyDragTargetsRecipe` (iOS). */
public object MeeshyDragTargetsRecipe {
    public const val DIAMETER_DP: Float = 60f
    public const val HOT_SCALE: Float = 1.25f
    public const val GLYPH_SIZE_DP: Float = 26f
    public val RING_WIDTH_DP: Float = MeeshySpacing.xsPlus.value
    public const val RING_OPACITY: Float = 0.3f

    /** L'objet glissé au-dessus de la poubelle : 64 sur 112, à 75 %. */
    public const val DRAGGED_SCALE: Float = 0.57f
    public const val DRAGGED_OPACITY: Float = 0.75f

    public const val APPEAR_MILLIS: Int = 200
    public const val APPEAR_SCALE: Float = 0.8f
    public const val EXIT_MILLIS: Int = 150
    public const val HEAT_FADE_MILLIS: Int = 150
    public const val HEAT_RESPONSE: Float = 0.3f
    public const val HEAT_DAMPING: Float = 0.7f

    /** La raideur d'un ressort de réponse [HEAT_RESPONSE] : `(2π / réponse)²`, comme le ressort du système sur iOS. */
    public val HEAT_STIFFNESS: Float = (2.0 * Math.PI / HEAT_RESPONSE).let { (it * it).toFloat() }

    /** Le rayon du disque chaud : on entre quand le doigt y arrive. */
    public val CAPTURE_RADIUS_DP: Float = DIAMETER_DP * HOT_SCALE / 2f

    /** Le bord de l'anneau : on sort quand le doigt le dépasse. */
    public val RELEASE_RADIUS_DP: Float = CAPTURE_RADIUS_DP + RING_WIDTH_DP

    public fun disc(
        target: MeeshyDragTarget,
        isHot: Boolean,
        tone: MeeshyGlassTone,
        material: MeeshyGlassMaterial,
    ): MeeshyDragTargetsDiscRecipe {
        val button = MeeshyGlassButtonRecipe.resolve(
            kind = if (target == MeeshyDragTarget.Duplicate) MeeshyGlassButtonKind.Active else MeeshyGlassButtonKind.Destructive,
            size = MeeshyGlassButtonSize.S44,
            tone = tone,
        )
        return MeeshyDragTargetsDiscRecipe(
            target = target,
            isHot = isHot,
            diameterDp = DIAMETER_DP,
            scale = if (isHot) HOT_SCALE else 1f,
            glyphSizeDp = GLYPH_SIZE_DP,
            density = MeeshyGlassDensity.Dense,
            glass = if (isHot) button.glass else MeeshyGlassButtonGlassRequest.Neutral,
            fill = if (isHot) button.fill else MeeshyGlassButtonFill.Clear,
            fillOpacity = if (isHot) button.fillOpacity else 0f,
            ink = if (isHot) button.ink else MeeshyGlassButtonInk.OnMedia,
            ringWidthDp = RING_WIDTH_DP,
            ringOpacity = if (isHot) RING_OPACITY else 0f,
            shadow = if (isHot && button.glass == MeeshyGlassButtonGlassRequest.None) surfaceShadow(tone, material) else null,
            button = button,
        )
    }

    /** L'ombre de la surface K01, celle du verre dense du ton : le fond plein n'a pas la sienne. */
    internal fun surfaceShadow(tone: MeeshyGlassTone, material: MeeshyGlassMaterial): MeeshyGlassButtonShadow? {
        val surface = MeeshyGlassRecipe.resolve(
            tone = tone, density = MeeshyGlassDensity.Dense, isTinted = false, isInteractive = false,
            isPressed = false, material = material, reduceMotion = false,
        )
        if (surface.shadowOpacity <= 0f) return null
        return MeeshyGlassButtonShadow(opacity = surface.shadowOpacity, radiusDp = surface.shadowRadiusDp, yDp = surface.shadowYDp)
    }

    /** L'objet glissé : réduit et allégé au-dessus de la poubelle seulement. */
    public fun draggedScale(over: MeeshyDragTarget?): Float = if (over == MeeshyDragTarget.Remove) DRAGGED_SCALE else 1f

    public fun draggedOpacity(over: MeeshyDragTarget?): Float = if (over == MeeshyDragTarget.Remove) DRAGGED_OPACITY else 1f

    /** L'échelle de départ de l'apparition : 0,8, et 1 sous « réduire les animations » (fondu seul). */
    public fun appearScale(reduceMotion: Boolean): Float = if (reduceMotion) 1f else APPEAR_SCALE

    /** L'apparition : fondu, 200 ms. */
    public fun appear(): AnimationSpec<Float> = tween(durationMillis = APPEAR_MILLIS, easing = EaseOut)

    /** La sortie : fondu, 150 ms. */
    public fun exit(): AnimationSpec<Float> = tween(durationMillis = EXIT_MILLIS, easing = EaseOut)

    /** Le passage au chaud : un ressort sur l'échelle, aucun sous « réduire les animations ». */
    public fun heat(reduceMotion: Boolean): AnimationSpec<Float> =
        if (reduceMotion) snap() else spring(dampingRatio = HEAT_DAMPING, stiffness = HEAT_STIFFNESS)

    /** Le fondu enchaîné du fond au passage au chaud. */
    public fun heatFade(reduceMotion: Boolean): AnimationSpec<Float> =
        if (reduceMotion) snap() else tween(durationMillis = HEAT_FADE_MILLIS, easing = EaseInOut)

    /** L'objet glissé se réduit par ressort, d'un coup sous « réduire les animations ». */
    public fun dragged(reduceMotion: Boolean): AnimationSpec<Float> = heat(reduceMotion)
}
