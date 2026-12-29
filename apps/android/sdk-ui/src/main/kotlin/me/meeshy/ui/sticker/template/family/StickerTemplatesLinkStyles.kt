package me.meeshy.ui.sticker.template.family

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Path
import android.graphics.RectF
import android.util.SizeF
import androidx.compose.ui.graphics.toArgb
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import me.meeshy.sdk.model.scene.SceneLinkFace
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.ui.R
import me.meeshy.ui.sticker.template.StickerTemplateDrawer
import me.meeshy.ui.sticker.template.StickerTemplateDrawing
import me.meeshy.ui.sticker.template.StickerTemplateMetrics
import me.meeshy.ui.sticker.template.StickerTemplatePalette
import me.meeshy.ui.sticker.template.StickerTemplateShapes
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Bouton, contour, carte sombre et note de papier — quatre fonds pour un même contenu (miroir de `LinkStickerFace`, iOS). La
 * carte sombre et la note lisent la page ; le bouton et le contour lisent où l'on va.
 */
internal object LinkStickerStyles {

    private val night: Int = Color.parseColor("#111827")
    private val paper: Int = Color.parseColor("#FBBF24")
    private val paperInk: Int = Color.parseColor("#1F2937")

    val drawers: List<StickerTemplateDrawer> = listOf(
        drawer(SceneLinkStyle.BUTTON, R.string.sticker_template_link_button, showsTitle = false, glyph = LinkGlyph.OPENS) { canvas, face, _ ->
            val frame = LinkStickerTemplates.inset(face.size, 0f)
            val shape = StickerTemplateShapes.roundedRect(frame, face.size.height * 0.32f)
            StickerTemplateDrawing.fillGradient(canvas, shape, StickerTemplatePalette.accent, MeeshyPalette.Purple500.toArgb(), frame)
            face.draw(canvas, Color.WHITE, Color.WHITE)
        },
        drawer(SceneLinkStyle.OUTLINE, R.string.sticker_template_link_outline, showsTitle = false) { canvas, face, metrics ->
            val stroke = max(1.5f, metrics.fontSize * 0.07f)
            canvas.drawPath(StickerTemplateShapes.pill(LinkStickerTemplates.inset(face.size, stroke / 2f)), LinkGlyph.stroke(Color.WHITE, stroke))
            face.draw(canvas, Color.WHITE, Color.WHITE)
        },
        drawer(SceneLinkStyle.DARK, R.string.sticker_template_link_dark, showsTitle = true) { canvas, face, metrics ->
            StickerTemplateDrawing.fillPath(canvas, StickerTemplateShapes.roundedRect(LinkStickerTemplates.inset(face.size, 0f), metrics.fontSize * 0.4f), night)
            face.draw(canvas, Color.WHITE, StickerTemplatePalette.hairline)
        },
        drawer(SceneLinkStyle.NOTE, R.string.sticker_template_link_note, showsTitle = true) { canvas, face, _ ->
            drawPaper(canvas, face)
            face.draw(canvas, paperInk, paperInk)
        },
    )

    private fun drawer(
        id: String,
        nameRes: Int,
        showsTitle: Boolean,
        glyph: LinkGlyph = LinkGlyph.LINK,
        paint: (Canvas, Face, StickerTemplateMetrics) -> Unit,
    ) = StickerTemplateDrawer(
        id = id,
        name = { it.getString(nameRes) },
        measure = { slots, metrics -> Face(slots, metrics, showsTitle, glyph).size },
        draw = { slots, metrics, density ->
            val face = Face(slots, metrics, showsTitle, glyph)
            StickerTemplateDrawing.rasterize(face.size, density) { canvas -> paint(canvas, face, metrics) }
        },
    )

    /** Une feuille au coin plié : elle ne s'incline pas d'elle-même, l'auteur la tourne. */
    private fun drawPaper(canvas: Canvas, face: Face) {
        val width = face.size.width
        val height = face.size.height
        val fold = min(face.paddingX, face.paddingY * 1.4f)
        val sheet = Path().apply {
            lineTo(width, 0f)
            lineTo(width, height - fold)
            lineTo(width - fold, height)
            lineTo(0f, height)
            close()
        }
        StickerTemplateDrawing.fillPath(canvas, sheet, paper)
        val corner = Path().apply {
            moveTo(width, height - fold)
            lineTo(width - fold, height - fold)
            lineTo(width - fold, height)
            close()
        }
        StickerTemplateDrawing.fillPath(canvas, corner, StickerTemplatePalette.withAlpha(paperInk, 0.22f))
    }

    /** Le contenu des quatre formes : un glyphe (la flèche du bouton suit le texte, le lien le précède), le titre, l'hôte. */
    private class Face(slots: Map<String, String>, metrics: StickerTemplateMetrics, showsTitle: Boolean, private val glyph: LinkGlyph) {
        private val read = SceneLinkFace.of(slots)
        private val title: String? = read.title.takeIf { showsTitle }
        private val titlePaint = StickerTemplateDrawing.font(metrics.fontSize * 0.7f, StickerTemplateDrawing.BOLD)
        private val hostPaint = StickerTemplateDrawing.font(
            metrics.fontSize * (if (title == null) 0.7f else 0.48f),
            if (title == null) StickerTemplateDrawing.BOLD else StickerTemplateDrawing.MEDIUM,
        )
        private val glyphSide: Float = metrics.fontSize * (if (title == null) 0.66f else 0.9f)
        private val gap: Float = metrics.gap
        private val textWidth: Float = max(title?.let(titlePaint::measureText) ?: 0f, hostPaint.measureText(read.host))
        private val textHeight: Float =
            (if (title == null) 0f else StickerTemplateDrawing.lineHeight(titlePaint) + gap * 0.2f) + StickerTemplateDrawing.lineHeight(hostPaint)
        val paddingX: Float = metrics.horizontalPadding * 1.1f
        val paddingY: Float = metrics.verticalPadding * 1.1f
        val size: SizeF = SizeF(
            ceil(paddingX * 2 + glyphSide + gap + textWidth),
            ceil(paddingY * 2 + max(glyphSide, textHeight)),
        )

        fun draw(canvas: Canvas, titleColor: Int, hostColor: Int) {
            val glyphTop = (size.height - glyphSide) / 2f
            val follows = glyph == LinkGlyph.OPENS
            val glyphLeft = if (follows) paddingX + textWidth + gap else paddingX
            val textLeft = if (follows) paddingX else paddingX + glyphSide + gap
            glyph.draw(canvas, RectF(glyphLeft, glyphTop, glyphLeft + glyphSide, glyphTop + glyphSide), hostColor)
            val top = (size.height - textHeight) / 2f
            title?.let {
                titlePaint.color = titleColor
                LinkStickerTemplates.line(canvas, it, titlePaint, textLeft, top)
            }
            hostPaint.color = hostColor
            LinkStickerTemplates.line(canvas, read.host, hostPaint, textLeft, top + textHeight - StickerTemplateDrawing.lineHeight(hostPaint))
        }
    }
}
