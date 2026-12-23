package me.meeshy.ui.appearance

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import me.meeshy.sdk.model.appearance.AppearanceDesign
import me.meeshy.sdk.model.appearance.AppearanceDesignPalette
import me.meeshy.sdk.model.appearance.AppearanceDesignStroke
import me.meeshy.sdk.model.appearance.AppearanceDesignTile
import me.meeshy.sdk.model.appearance.AppearanceScheme
import me.meeshy.sdk.model.appearance.AppearanceTilePlan

/**
 * Le rendu d'une tuile de motif (spec § 8.2) : hors écran, déterministe, depuis les MÊMES chemins que le web
 * et iOS. Les nombres du contrat sont en unités de tuile ; l'échelle du modèle agrandit la
 * tuile, jamais l'épaisseur seule.
 *
 * La tuile se rend au plus à ×2 (#24363, [AppearanceTilePlan.renderDensity]) ; [shader] l'agrandit au dessin
 * ([AppearanceTilePlan.drawScale]) pour qu'elle couvre sa taille d'écran.
 *
 * Une tuile est TRANSPARENTE hors de ses traits (#25918, comme le `<pattern>` de `designToSvg`) : le fond de la vue
 * (aplat ou dégradé de profondeur) et les couches lointaines se voient à travers elle. Une couche de profondeur se rend
 * par le même chemin et le même cache ([layerImage]).
 */
internal object AppearanceTileRenderer {

    fun tileImage(
        design: AppearanceDesign,
        scheme: AppearanceScheme,
        accentHex: String,
        density: Float,
        cache: AppearanceTileCache = AppearanceTileCache.shared,
    ): ImageBitmap? {
        val tile = design.tile ?: return null
        val renderDensity = AppearanceTilePlan.renderDensity(density.toDouble())
        val key = AppearanceTilePlan.key(design, scheme, accentHex, renderDensity)
        return cache.image(key) { render(tile, design.palette(scheme), accentHex, renderDensity.toFloat()) }
    }

    /** La couche de profondeur de rang [index] dans [AppearanceTilePlan.depthLayers], rendue une fois et cachée à part de la tuile. */
    fun layerImage(
        design: AppearanceDesign,
        index: Int,
        scheme: AppearanceScheme,
        accentHex: String,
        density: Float,
        cache: AppearanceTileCache = AppearanceTileCache.shared,
    ): ImageBitmap? {
        val layer = AppearanceTilePlan.depthLayers(design).getOrNull(index) ?: return null
        val renderDensity = AppearanceTilePlan.renderDensity(density.toDouble())
        val key = AppearanceTilePlan.layerKey(design, index, scheme, accentHex, renderDensity)
        return cache.image(key) { render(layer.tile, design.palette(scheme), accentHex, renderDensity.toFloat()) }
    }

    /** Le shader répété d'une tuile rendue par [tileImage], agrandi de [AppearanceTilePlan.drawScale] pour la [density] d'écran. */
    fun shader(image: ImageBitmap, density: Float): Shader {
        val shader = ImageShader(image, TileMode.Repeated, TileMode.Repeated)
        val upscale = AppearanceTilePlan.drawScale(density.toDouble()).toFloat()
        if (upscale != 1f) shader.setLocalMatrix(android.graphics.Matrix().apply { setScale(upscale, upscale) })
        return shader
    }

    private fun render(tile: AppearanceDesignTile, palette: AppearanceDesignPalette, accentHex: String, density: Float): ImageBitmap {
        val (width, height) = AppearanceTilePlan.pixelSize(tile, density.toDouble())
        val bitmap = ImageBitmap(width, height)
        val factor = (tile.scale * density).toFloat()
        CanvasDrawScope().draw(Density(density), LayoutDirection.Ltr, Canvas(bitmap), Size(width.toFloat(), height.toFloat())) {
            withTransform({ scale(factor, factor, Offset.Zero) }) {
                tile.paths.forEach { drawStroke(it, palette, accentHex) }
            }
        }
        return bitmap
    }

    fun DrawScope.drawStroke(stroke: AppearanceDesignStroke, palette: AppearanceDesignPalette, accentHex: String) {
        val color = appearanceColor(stroke.role, palette, accentHex).let { it.copy(alpha = it.alpha * stroke.opacity.toFloat()) }
        val path = svgComposePath(stroke.d)
        val width = stroke.width
        if (width != null) drawPath(path, color, style = Stroke(width = width.toFloat())) else drawPath(path, color)
    }
}
