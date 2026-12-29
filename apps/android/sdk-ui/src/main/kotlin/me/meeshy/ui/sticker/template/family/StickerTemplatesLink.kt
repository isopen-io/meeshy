package me.meeshy.ui.sticker.template.family

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.util.SizeF
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import me.meeshy.sdk.model.scene.SceneLinkFace
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.sticker.StickerTemplateFamily
import me.meeshy.ui.R
import me.meeshy.ui.sticker.template.StickerTemplateDrawer
import me.meeshy.ui.sticker.template.StickerTemplateDrawing
import me.meeshy.ui.sticker.template.StickerTemplateFamilyDrawing
import me.meeshy.ui.sticker.template.StickerTemplateMetrics
import me.meeshy.ui.sticker.template.StickerTemplatePalette
import me.meeshy.ui.sticker.template.StickerTemplateShapes

/**
 * **Les six formes d'un lien (#26804)** — miroir de `StickerTemplates+Link` et `+LinkStyles` (iOS), aux mêmes proportions du
 * corps : carte, pastille, bouton, contour, carte sombre, note de papier. On y lit le titre de la page et l'hôte
 * ([SceneLinkFace]), jamais l'adresse entière. Une publication posée a sa carte à elle (`SceneContentCardFace`), que l'hôte
 * de la scène monte à la place de ce gabarit.
 */
internal object LinkStickerTemplates : StickerTemplateFamilyDrawing {
    override val family: StickerTemplateFamily = StickerTemplateFamily.LINK

    override val drawers: List<StickerTemplateDrawer> = listOf(
        StickerTemplateDrawer(
            id = SceneLinkStyle.CARD,
            name = { it.getString(R.string.sticker_template_link_card) },
            measure = { slots, metrics -> CardLayout(slots, metrics).size },
            draw = ::drawCard,
        ),
        StickerTemplateDrawer(
            id = SceneLinkStyle.PILL,
            name = { it.getString(R.string.sticker_template_link_pill) },
            measure = { slots, metrics -> PillLayout(slots, metrics).size },
            draw = ::drawPill,
        ),
    ) + LinkStickerStyles.drawers

    private class CardLayout(slots: Map<String, String>, metrics: StickerTemplateMetrics) {
        val face = SceneLinkFace.of(slots)
        val titlePaint = StickerTemplateDrawing.font(metrics.fontSize * 0.72f, StickerTemplateDrawing.BOLD, StickerTemplatePalette.label)
        val hostPaint = StickerTemplateDrawing.font(metrics.fontSize * 0.5f, StickerTemplateDrawing.MEDIUM, StickerTemplatePalette.accent)
        val heading: String = face.title ?: face.host
        val tile: Float = metrics.fontSize * 1.5f
        val between: Float = metrics.gap * 0.3f
        val textHeight: Float = StickerTemplateDrawing.lineHeight(titlePaint) + between + StickerTemplateDrawing.lineHeight(hostPaint)
        val size: SizeF = SizeF(
            ceil(metrics.horizontalPadding * 2 + tile + metrics.gap + max(titlePaint.measureText(heading), hostPaint.measureText(face.host))),
            ceil(metrics.verticalPadding * 2 + max(tile, textHeight)),
        )
    }

    private fun drawCard(slots: Map<String, String>, metrics: StickerTemplateMetrics, density: Float) =
        CardLayout(slots, metrics).let { layout ->
            StickerTemplateDrawing.rasterize(layout.size, density) { canvas ->
                val stroke = max(1f, metrics.fontSize * 0.05f)
                val frame = StickerTemplateShapes.roundedRect(inset(layout.size, stroke / 2f), metrics.fontSize * 0.4f)
                StickerTemplateDrawing.fillPath(canvas, frame, StickerTemplatePalette.surface)
                canvas.drawPath(frame, LinkGlyph.stroke(StickerTemplatePalette.hairline, stroke))

                val top = (layout.size.height - layout.tile) / 2f
                val tile = RectF(metrics.horizontalPadding, top, metrics.horizontalPadding + layout.tile, top + layout.tile)
                StickerTemplateDrawing.fillPath(canvas, StickerTemplateShapes.roundedRect(tile, layout.tile * 0.28f), StickerTemplatePalette.accent)
                val margin = layout.tile * 0.24f
                LinkGlyph.LINK.draw(canvas, RectF(tile.left + margin, tile.top + margin, tile.right - margin, tile.bottom - margin), StickerTemplatePalette.surface)

                val x = tile.right + metrics.gap
                val y = (layout.size.height - layout.textHeight) / 2f
                line(canvas, layout.heading, layout.titlePaint, x, y)
                line(canvas, layout.face.host, layout.hostPaint, x, y + StickerTemplateDrawing.lineHeight(layout.titlePaint) + layout.between)
            }
        }

    private class PillLayout(slots: Map<String, String>, metrics: StickerTemplateMetrics) {
        val host: String = SceneLinkFace.of(slots).host
        val paint = StickerTemplateDrawing.font(metrics.fontSize * 0.7f, StickerTemplateDrawing.SEMIBOLD, StickerTemplatePalette.surface)
        val glyph: Float = metrics.fontSize * 0.7f
        val between: Float = metrics.gap * 0.6f
        val size: SizeF = (max(StickerTemplateDrawing.lineHeight(paint), glyph) + metrics.verticalPadding * 1.4f).let { height ->
            SizeF(ceil(height + glyph + between + paint.measureText(host)), ceil(height))
        }
    }

    private fun drawPill(slots: Map<String, String>, metrics: StickerTemplateMetrics, density: Float) =
        PillLayout(slots, metrics).let { layout ->
            StickerTemplateDrawing.rasterize(layout.size, density) { canvas ->
                StickerTemplateDrawing.fillPath(canvas, StickerTemplateShapes.pill(inset(layout.size, 0f)), StickerTemplatePalette.accent)
                val left = layout.size.height / 2f
                val top = (layout.size.height - layout.glyph) / 2f
                LinkGlyph.LINK.draw(canvas, RectF(left, top, left + layout.glyph, top + layout.glyph), StickerTemplatePalette.surface)
                line(canvas, layout.host, layout.paint, left + layout.glyph + layout.between, (layout.size.height - StickerTemplateDrawing.lineHeight(layout.paint)) / 2f)
            }
        }

    fun inset(size: SizeF, by: Float): RectF = RectF(by, by, size.width - by, size.height - by)

    /** Une ligne dont [top] est le HAUT, pas la ligne de base. */
    fun line(canvas: Canvas, text: String, paint: Paint, x: Float, top: Float) =
        canvas.drawText(text, x, top - paint.fontMetrics.ascent, paint)
}

/** Les deux glyphes d'un lien, TRACÉS : un emoji 🔗 change de dessin d'un appareil à l'autre. */
internal enum class LinkGlyph {
    LINK, OPENS;

    fun draw(canvas: Canvas, rect: RectF, color: Int) {
        val side = min(rect.width(), rect.height())
        canvas.drawPath(path(rect.left, rect.top, side), stroke(color, side * 0.13f))
    }

    private fun path(x: Float, y: Float, side: Float): Path = Path().apply {
        when (this@LinkGlyph) {
            LINK -> {
                moveTo(x + side * 0.42f, y + side * 0.28f)
                lineTo(x + side * 0.29f, y + side * 0.28f)
                arcTo(RectF(x + side * 0.07f, y + side * 0.28f, x + side * 0.51f, y + side * 0.72f), 270f, -180f)
                lineTo(x + side * 0.42f, y + side * 0.72f)
                moveTo(x + side * 0.58f, y + side * 0.28f)
                lineTo(x + side * 0.71f, y + side * 0.28f)
                arcTo(RectF(x + side * 0.49f, y + side * 0.28f, x + side * 0.93f, y + side * 0.72f), 270f, 180f)
                lineTo(x + side * 0.58f, y + side * 0.72f)
                moveTo(x + side * 0.33f, y + side * 0.5f)
                lineTo(x + side * 0.67f, y + side * 0.5f)
            }
            OPENS -> {
                moveTo(x + side * 0.22f, y + side * 0.78f)
                lineTo(x + side * 0.77f, y + side * 0.23f)
                moveTo(x + side * 0.33f, y + side * 0.22f)
                lineTo(x + side * 0.78f, y + side * 0.22f)
                lineTo(x + side * 0.78f, y + side * 0.67f)
            }
        }
    }

    companion object {
        fun stroke(color: Int, width: Float): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            style = Paint.Style.STROKE
            strokeWidth = width
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
    }
}
