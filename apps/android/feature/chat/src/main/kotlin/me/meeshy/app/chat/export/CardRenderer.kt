package me.meeshy.app.chat.export

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import kotlin.math.hypot

/** Une carte peinte : ses pixels, sa taille en pixels de la CARTE, ses zones et si elle a été coupée. */
class CardImage(
    val bitmap: Bitmap,
    val layoutWidth: Double,
    val layoutHeight: Double,
    val regions: List<CardRegion>,
    val truncated: Boolean,
    val scene: CardScene? = null,
)

/** De quoi repeindre une carte déjà mise en page sans la remesurer : un cadrage la suit au doigt. */
class CardScene(val layout: CardLayout, val input: CardInput, val fonts: CardRenderer.Fonts)

/**
 * LA PEINTURE D'UNE CARTE — la moitié impure de la mise en page (miroir de `MessageCardRenderer`).
 * UN SEUL moteur pour l'aperçu, l'image exportée et les vignettes : ils ne diffèrent que par
 * l'échelle. Aucun appel ici ne doit tenir le thread principal : l'appelant la lance sur
 * `Dispatchers.Default`.
 */
object CardRenderer {

    /** Les polices de story d'iOS, portées sur les familles du système (aucune police n'est embarquée). */
    internal fun typeface(face: CardFace): Typeface = when (face) {
        is CardFace.Native -> nativeFace(face.weight, face.italic)
        is CardFace.Story -> when (face.style) {
            StoryFace.BUBBLE -> Typeface.create("sans-serif-medium", Typeface.NORMAL)
            StoryFace.ELEGANT -> Typeface.create("serif", Typeface.NORMAL)
            StoryFace.BRUSH -> Typeface.create("cursive", Typeface.NORMAL)
            StoryFace.NOTE -> Typeface.create("casual", Typeface.NORMAL)
            StoryFace.POSTER -> Typeface.create("sans-serif-black", Typeface.NORMAL)
            StoryFace.FUTURISTIC -> Typeface.create("sans-serif-condensed", Typeface.BOLD)
            StoryFace.RETRO -> Typeface.create("monospace", Typeface.NORMAL)
            StoryFace.TAG -> Typeface.create("sans-serif-black", Typeface.ITALIC)
        }
    }

    /**
     * La graisse exacte n'existe qu'à l'API 28 ; en deçà (minSdk 26), la famille du système ne
     * connaît que normal et gras — on y projette la graisse, plutôt que de planter.
     */
    internal fun nativeFace(weight: Int, italic: Boolean, sdkInt: Int = Build.VERSION.SDK_INT): Typeface =
        if (sdkInt >= Build.VERSION_CODES.P) {
            Typeface.create(Typeface.DEFAULT, weight.coerceIn(100, 900), italic)
        } else {
            Typeface.create(Typeface.DEFAULT, legacyStyle(weight, italic))
        }

    internal fun legacyStyle(weight: Int, italic: Boolean): Int = when {
        weight >= 600 && italic -> Typeface.BOLD_ITALIC
        weight >= 600 -> Typeface.BOLD
        italic -> Typeface.ITALIC
        else -> Typeface.NORMAL
    }

    /** La mesure réelle : un `Paint` par police, résolu une fois. */
    class Fonts {
        private val paints = HashMap<CardFont, Paint>()

        fun paint(font: CardFont): Paint = paints.getOrPut(font) {
            Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
                typeface = typeface(font.face)
                textSize = font.size.toFloat()
            }
        }

        val measure: CardMeasure = { text, font -> paint(font).measureText(text).toDouble() }
    }

    fun layout(input: CardInput, fonts: Fonts = Fonts()): CardLayout =
        CardForwarder(input, fonts.measure).signed(CardDecorator(input).decorated(CardLayoutEngine.layout(input, fonts.measure)))

    /**
     * L'aperçu et l'export : la carte peinte à [targetWidth] pixels de large (la taille de la carte si `null`). [pictures] porte
     * l'image de chaque média déjà chargée, par identifiant ; une tuile sans la sienne se peint en attente.
     */
    fun render(input: CardInput, targetWidth: Int? = null, pictures: Map<String, Bitmap> = emptyMap()): CardImage {
        val fonts = Fonts()
        val layout = layout(input, fonts)
        val scale = targetWidth?.let { it / layout.width } ?: 1.0
        return CardImage(draw(layout, input, scale, fonts, pictures), layout.width, layout.height, layout.regions, layout.truncated, CardScene(layout, input, fonts))
    }

    /** La VIGNETTE d'un template : la même carte, peinte à [width] pixels, traits portés à une épaisseur lisible. */
    fun thumbnail(input: CardInput, width: Int, pictures: Map<String, Bitmap> = emptyMap()): Bitmap {
        val fonts = Fonts()
        val full = layout(input, fonts)
        val scale = width / full.width
        return draw(full.legible(scale), input, scale, fonts, pictures)
    }

    private fun draw(layout: CardLayout, input: CardInput, scale: Double, fonts: Fonts, pictures: Map<String, Bitmap> = emptyMap()): Bitmap {
        val bitmap = Bitmap.createBitmap(
            maxOf(1, (layout.width * scale).toInt()), maxOf(1, (layout.height * scale).toInt()), Bitmap.Config.ARGB_8888,
        )
        val canvas = Canvas(bitmap)
        canvas.scale(scale.toFloat(), scale.toFloat())
        paint(canvas, layout, input, fonts, pictures, offset = null)
        return bitmap
    }

    /**
     * Une image de la carte : le fond, le fond choisi et le cadre restent sous la fenêtre ; le filigrane passe au-dessus
     * d'eux ; le contenu, décalé de [offset] quand la carte défile (#18671), ne peint que ce que la fenêtre montre.
     * [offset] `null` : la carte entière. [moment] : l'instant du son qui joue ; [playing] : les vidéos
     * qui jouent, dont [pictures] porte alors l'image du moment.
     */
    internal fun paint(
        canvas: Canvas, layout: CardLayout, input: CardInput, fonts: Fonts, pictures: Map<String, Bitmap>, offset: Double?, moment: CardMoment? = null,
        playing: Set<String> = emptySet(),
    ) {
        val palette = input.template.palette.palette
        val window = if (offset == null) layout else layout.copy(height = layout.viewportHeight ?: layout.height)
        paintBackground(canvas, window, palette)
        val painter = OpPainter(fonts, palette, pictures, moment, playing)
        layout.backdrop.forEach { painter.paint(canvas, it) }
        paintWatermark(canvas, window, palette, fonts)
        if (offset == null) {
            layout.ops.forEach { painter.paint(canvas, it) }
            return
        }
        canvas.save()
        canvas.clipRect(0f, 0f, window.width.toFloat(), window.height.toFloat())
        canvas.translate(0f, -offset.toFloat())
        layout.opsBetween(offset, offset + window.height).forEach { painter.paint(canvas, it) }
        canvas.restore()
    }

    /** Quelques opérations hors d'une carte : le dessin d'une liaison sur sa tuile. */
    internal fun paintOps(canvas: Canvas, ops: List<CardOp>, palette: CardPalette, fonts: Fonts) {
        val painter = OpPainter(fonts, palette, emptyMap())
        ops.forEach { painter.paint(canvas, it) }
    }

    private fun paintBackground(canvas: Canvas, layout: CardLayout, palette: CardPalette) {
        val w = layout.width.toFloat()
        val h = layout.height.toFloat()
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(
                0f, 0f, w * 0.35f, h,
                palette.background.map { it.color.toArgb() }.toIntArray(),
                palette.background.map { it.offset.toFloat() }.toFloatArray(),
                Shader.TileMode.CLAMP,
            )
        }
        canvas.drawRect(0f, 0f, w, h, paint)
        val glow = palette.glow ?: return
        val radial = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = RadialGradient(
                w * 0.85f, h * 0.12f, w * 0.9f,
                intArrayOf(glow.toArgb(), glow.copy(alpha = 0.0).toArgb()), floatArrayOf(0f, 1f), Shader.TileMode.CLAMP,
            )
        }
        canvas.drawRect(0f, 0f, w, h, radial)
    }

    /** Le filigrane : « Meeshy @pseudo », en diagonale, répété sur toute la carte. */
    private fun paintWatermark(canvas: Canvas, layout: CardLayout, palette: CardPalette, fonts: Fonts) {
        val font = CardFont(CardFace.system(700), 34.0)
        val paint = Paint(fonts.paint(font)).apply { color = palette.watermarkInk.toArgb(palette.watermarkAlpha) }
        val step = paint.measureText("${layout.watermark}    ")
        if (step <= 0f) return
        val span = hypot(layout.width, layout.height).toFloat()
        canvas.save()
        canvas.translate(layout.width.toFloat() / 2, layout.height.toFloat() / 2)
        canvas.rotate(-180f / 7f)
        var row = -span / 2
        while (row < span / 2) {
            val shift = ((row / 150f) % 2f) * (step / 2f)
            var x = -span / 2 - step + shift
            while (x < span / 2) {
                canvas.drawText(layout.watermark, x, row, paint)
                x += step
            }
            row += 150f
        }
        canvas.restore()
    }

    private class OpPainter(
        val fonts: Fonts,
        val palette: CardPalette,
        val pictures: Map<String, Bitmap>,
        val moment: CardMoment? = null,
        val playing: Set<String> = emptySet(),
    ) {
        fun paint(canvas: Canvas, op: CardOp) {
            when (op) {
                is CardOp.Text -> CardTextPainter.paint(canvas, op, fonts)
                is CardOp.Bar -> roundRect(canvas, op.x, op.y, op.width, op.height, op.radius, null, op.color)
                is CardOp.Panel -> roundRect(canvas, op.x, op.y, op.width, op.height, op.radius, op.corners, op.color)
                is CardOp.Chain -> paintChain(canvas, op)
                is CardOp.Dot -> canvas.drawCircle(
                    op.x.toFloat(), op.y.toFloat(), op.radius.toFloat(),
                    Paint(Paint.ANTI_ALIAS_FLAG).apply { color = op.color.toArgb() },
                )
                is CardOp.Separator -> paintSeparator(canvas, op)
                is CardOp.Picture -> CardPicturePainter.paint(canvas, op, pictures[op.media.id], palette, fonts, playing = op.media.id in playing)
                is CardOp.Fade -> paintFade(canvas, op)
                is CardOp.Glyph -> paintGlyph(canvas, op)
                is CardOp.Live -> op.at(moment).forEach { paint(canvas, it) }
                is CardOp.Group -> {
                    canvas.save()
                    canvas.rotate(Math.toDegrees(op.rotation).toFloat(), op.cx.toFloat(), op.cy.toFloat())
                    op.ops.forEach { paint(canvas, it) }
                    canvas.restore()
                }
            }
        }
    }

    private fun roundRect(canvas: Canvas, x: Double, y: Double, w: Double, h: Double, radius: Double, corners: CardCorners?, color: CardColor) {
        val frame = RectF(x.toFloat(), y.toFloat(), (x + w).toFloat(), (y + h).toFloat())
        canvas.drawPath(roundedPath(frame, radius, corners), Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color.toArgb() })
    }

    private fun paintFade(canvas: Canvas, op: CardOp.Fade) {
        val frame = RectF(op.x.toFloat(), op.y.toFloat(), (op.x + op.width).toFloat(), (op.y + op.height).toFloat())
        val veil = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, frame.top, 0f, frame.bottom, op.from.toArgb(), op.to.toArgb(), Shader.TileMode.CLAMP)
        }
        canvas.drawPath(roundedPath(frame, 0.0, op.corners), veil)
    }

    private fun paintGlyph(canvas: Canvas, op: CardOp.Glyph) {
        val drawn = CardGlyphPaths.of(op.glyph)
        val scale = op.size.toFloat() / drawn.side
        canvas.save()
        canvas.translate((op.x - op.size / 2).toFloat(), (op.y - op.size / 2).toFloat())
        canvas.scale(scale, scale)
        canvas.drawPath(drawn.path, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = op.color.toArgb() })
        canvas.restore()
    }

    /** Un cadre arrondi : un rayon pour tous ses coins, ou un par coin ; jamais plus que la moitié de son petit côté. */
    internal fun roundedPath(frame: RectF, radius: Double, corners: CardCorners?): Path {
        val most = (minOf(frame.width(), frame.height()) / 2).coerceAtLeast(0f)
        val each = corners ?: CardCorners(radius, radius, radius, radius)
        val radii = listOf(each.topLeft, each.topRight, each.bottomRight, each.bottomLeft)
            .flatMap { value -> value.toFloat().coerceIn(0f, most).let { listOf(it, it) } }.toFloatArray()
        return Path().apply { addRoundRect(frame, radii, Path.Direction.CW) }
    }

    /** Deux maillons, couchés en diagonale. */
    private fun paintChain(canvas: Canvas, op: CardOp.Chain) {
        val size = op.size.toFloat()
        val width = size * 0.6f
        val height = size * 0.36f
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = op.color.toArgb()
            style = Paint.Style.STROKE
            strokeWidth = size * 0.12f
        }
        canvas.save()
        canvas.translate(op.x.toFloat(), op.y.toFloat())
        canvas.rotate(-45f)
        listOf(-size * 0.56f, size * 0.56f - width).forEach { x ->
            canvas.drawRoundRect(RectF(x, -height / 2, x + width, height / 2), height / 2, height / 2, paint)
        }
        canvas.restore()
    }

    private fun paintSeparator(canvas: Canvas, op: CardOp.Separator) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = op.color.toArgb()
            style = Paint.Style.STROKE
            strokeWidth = op.lineWidth.toFloat()
            strokeCap = Paint.Cap.ROUND
            if (op.dash.isNotEmpty()) pathEffect = android.graphics.DashPathEffect(op.dash.map { it.toFloat() }.toFloatArray(), 0f)
        }
        val y = op.y.toFloat()
        if (op.radius == 0.0) {
            canvas.drawLine(op.x1.toFloat(), y, op.x2.toFloat(), y, paint)
            return
        }
        val middle = ((op.x1 + op.x2) / 2).toFloat()
        val gap = (op.radius + 18).toFloat()
        canvas.drawLine(op.x1.toFloat(), y, middle - gap, y, paint)
        canvas.drawLine(middle + gap, y, op.x2.toFloat(), y, paint)
        paint.pathEffect = null
        canvas.drawCircle(middle, y, op.radius.toFloat(), paint)
    }
}
