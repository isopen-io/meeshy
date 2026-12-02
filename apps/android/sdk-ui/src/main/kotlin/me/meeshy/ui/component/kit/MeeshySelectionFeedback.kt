package me.meeshy.ui.component.kit

import android.graphics.BlurMaskFilter
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RenderEffect as ComposeRenderEffect
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.toIntSize
import me.meeshy.ui.accessibility.LocalReduceMotion

/**
 * **Le halo d'un objet choisi (K23)** : une lueur sans cadre ni poignée qui suit la silhouette de l'objet
 * ([MeeshySelectionHaloShape.Content]) ou la boîte arrondie d'un média opaque ([MeeshySelectionHaloShape.Rounded]). Rien ne
 * se peint sans sélection, ni pendant la frappe : l'hôte passe `false`, et le modificateur rend alors le contenu tel quel,
 * sans calque ni filtre.
 *
 * - [scale] : l'échelle que l'hôte applique à l'objet, pour que le flou reste en dp d'écran ;
 * - [tone] : celui de la scène (par défaut, le ton de l'hôte).
 *
 * Le modificateur ne prend aucun toucher et n'agrandit pas la cible. Il pose l'état « sélectionné » à l'accessibilité,
 * sans rien ajouter à l'arbre. Seul l'alpha du halo s'anime (150 ms à l'apparition, 100 ms au retrait, d'un coup sous
 * « réduire les animations »). Android 8 à 11 n'a pas de `RenderEffect` : la silhouette retombe sur la lueur EXTÉRIEURE de
 * la boîte arrondie, qui ne remplit jamais l'objet (un texte blanc resterait sinon illisible sous son propre halo). Un objet
 * non choisi ne lance aucune animation : la lueur ne bouge que si sa cible change.
 * Jumeau iOS : `meeshySelectionHalo`.
 */
@Composable
public fun Modifier.meeshySelectionHalo(
    selected: Boolean,
    shape: MeeshySelectionHaloShape = MeeshySelectionHaloShape.Content,
    scale: Float = 1f,
    tone: MeeshyGlassTone = LocalMeeshyGlassTone.current,
): Modifier {
    val reduceMotion = LocalReduceMotion.current
    val increasedContrast = rememberMeeshyIncreasedContrast()
    val glow = remember { Animatable(if (selected) 1f else 0f) }
    var painting by remember { mutableStateOf(selected) }
    LaunchedEffect(selected, reduceMotion) {
        val target = if (selected) 1f else 0f
        if (selected) painting = true
        if (glow.value != target) {
            val millis = MeeshySelectionFeedbackRecipe.fadeMillis(appearing = selected, reduceMotion = reduceMotion)
            if (millis == 0) glow.snapTo(target) else glow.animateTo(target, tween(durationMillis = millis, easing = EaseOut))
        }
        if (!selected) painting = false
    }
    if (!selected && !painting) return this
    val supportsSilhouette = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val recipe = remember(tone, increasedContrast, scale) {
        MeeshySelectionFeedbackRecipe.halo(tone = tone, isIncreasedContrast = increasedContrast, scale = scale)
    }
    val painted = remember(shape, supportsSilhouette) { MeeshySelectionFeedbackRecipe.effectiveShape(shape, supportsSilhouette) }
    val silhouette = painted == MeeshySelectionHaloShape.Content
    val first = if (silhouette) rememberGraphicsLayer() else null
    val second = if (silhouette) rememberGraphicsLayer() else null
    val layers = remember(first, second) { listOfNotNull(first, second) }
    val state = if (selected) Modifier.semantics { this.selected = true } else Modifier
    val fillsBox = MeeshySelectionFeedbackRecipe.boxFillsInside(shape)
    val drawing = remember(recipe, painted, fillsBox, glow, layers) {
        haloDrawing(recipe = recipe, shape = painted, fillsBox = fillsBox, glow = glow, layers = layers)
    }
    return this.then(state).then(drawing)
}

private fun haloDrawing(
    recipe: MeeshySelectionHaloRecipe,
    shape: MeeshySelectionHaloShape,
    fillsBox: Boolean,
    glow: Animatable<Float, AnimationVector1D>,
    layers: List<GraphicsLayer>,
): Modifier = Modifier.drawWithCache {
    val ink = recipe.ink.color
    val density = this.density
    val effects: List<ComposeRenderEffect?> =
        if (shape == MeeshySelectionHaloShape.Content && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            recipe.layers.map { silhouetteEffect(ink = ink, sigma = it.radius / 2f * density) }
        } else {
            emptyList()
        }
    val blur = if (fillsBox) BlurMaskFilter.Blur.NORMAL else BlurMaskFilter.Blur.OUTER
    val paints = recipe.layers.map { boxPaint(ink = ink, sigma = it.radius / 2f * density, blur = blur) }
    val corner = ((shape as? MeeshySelectionHaloShape.Rounded)?.radius ?: MeeshySelectionFeedbackRecipe.fallbackBoxRadius).toPx()
    val boxShape = shape as? MeeshySelectionHaloShape.Rounded ?: MeeshySelectionHaloShape.Rounded(MeeshySelectionFeedbackRecipe.fallbackBoxRadius)
    onDrawWithContent {
        val silhouette = shape == MeeshySelectionHaloShape.Content && drawContext.canvas.nativeCanvas.isHardwareAccelerated
        if (silhouette) {
            val paint = MeeshySelectionFeedbackRecipe.paint(recipe, shape, glow.value)
            layers.forEachIndexed { index, layer ->
                layer.renderEffect = effects.getOrNull(index)
                layer.alpha = paint.silhouette[index]
                layer.record(this, layoutDirection, size.toIntSize()) { this@onDrawWithContent.drawContent() }
                drawLayer(layer)
            }
        } else {
            val box = MeeshySelectionFeedbackRecipe.paint(recipe, boxShape, glow.value).box
            val bounds = RectF(0f, 0f, size.width, size.height)
            drawIntoCanvas { canvas ->
                box.forEachIndexed { index, lit ->
                    paints[index].alpha = (lit.opacity * ALPHA_STEPS).toInt().coerceIn(0, ALPHA_STEPS.toInt())
                    canvas.nativeCanvas.drawRoundRect(bounds, corner, corner, paints[index])
                }
            }
        }
        drawContent()
    }
}

@RequiresApi(Build.VERSION_CODES.S)
private fun silhouetteEffect(ink: Color, sigma: Float): ComposeRenderEffect {
    val blur = RenderEffect.createBlurEffect(sigma, sigma, Shader.TileMode.DECAL)
    val tint = PorterDuffColorFilter(ink.toArgb(), PorterDuff.Mode.SRC_IN)
    return RenderEffect.createColorFilterEffect(tint, blur).asComposeRenderEffect()
}

private fun boxPaint(ink: Color, sigma: Float, blur: BlurMaskFilter.Blur): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = ink.copy(alpha = 1f).toArgb()
    maskFilter = BlurMaskFilter(maxOf((sigma - SIGMA_OFFSET) / SIGMA_PER_RADIUS, MIN_BLUR_RADIUS), blur)
}

private const val ALPHA_STEPS: Float = 255f
private const val MIN_BLUR_RADIUS: Float = 0.1f
private const val SIGMA_PER_RADIUS: Float = 0.57735f
private const val SIGMA_OFFSET: Float = 0.5f
