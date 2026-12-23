package me.meeshy.app.chat.export

import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import me.meeshy.sdk.model.imagine.CardNameMask
import me.meeshy.sdk.model.imagine.ImagerIdentity

/**
 * La peinture d'une ligne et de ce qui y recouvre un nom. Un masque ne cache pas un nom : [CardNaming] l'a déjà remplacé par le
 * mot « Anonyme », que « barré » et « particules » n'écrivent même pas.
 */
internal object CardTextPainter {

    fun paint(canvas: Canvas, op: CardOp.Text, fonts: CardRenderer.Fonts) {
        val paint = Paint(fonts.paint(op.font)).apply { color = op.color.toArgb() }
        val total = paint.measureText(op.text)
        val left = op.x.toFloat() - when (op.align) {
            CardAlignment.LEFT -> 0f
            CardAlignment.RIGHT -> total
            CardAlignment.CENTER -> total / 2
        }
        if (op.masks.isEmpty()) {
            canvas.drawText(op.text, left, op.y.toFloat(), paint)
            return
        }
        fun until(index: Int) = paint.measureText(op.text, 0, index)
        fun at(from: Int, to: Int) = if (op.direction == CardTextDirection.RTL) left + total - until(to) else left + until(from)
        fun write(from: Int, to: Int) {
            if (from < to) canvas.drawText(op.text, from, to, at(from, to), op.y.toFloat(), paint)
        }
        val end = op.masks.fold(0) { from, mask ->
            write(from, mask.from)
            cover(canvas, mask, op, at(mask.from, mask.to), until(mask.to) - until(mask.from), paint)
            mask.to
        }
        write(end, op.text.length)
    }

    private fun cover(canvas: Canvas, mask: CardTextMask, op: CardOp.Text, x: Float, width: Float, ink: Paint) {
        val tall = (op.font.size * CardMetrics.AUTHOR_LINE / CardMetrics.AUTHOR_SIZE).toFloat()
        val middle = (op.y - op.font.size * 0.35).toFloat()
        when (mask.kind) {
            CardNameMask.STRIKE ->
                canvas.drawRoundRect(RectF(x, middle - tall * 0.36f, x + width, middle + tall * 0.36f), 6f, 6f, Paint(ink))
            CardNameMask.BLUR -> {
                val out = tall * 0.3f
                canvas.save()
                canvas.clipRect(x - out, middle - tall / 2 - out, x + width + out, middle + tall / 2 + out)
                canvas.drawText(op.text, mask.from, mask.to, x, op.y.toFloat(), Paint(ink).apply { maskFilter = BlurMaskFilter(radiusOf(tall * 0.28f), BlurMaskFilter.Blur.NORMAL) })
                canvas.restore()
            }
            CardNameMask.PARTICLES -> {
                val grains = Paint(ink)
                val alpha = ink.alpha
                ImagerIdentity.maskParticles(width.toDouble(), tall.toDouble()).forEach { grain ->
                    grains.alpha = (alpha * grain.alpha).toInt()
                    canvas.drawCircle(x + grain.x.toFloat(), middle - tall / 2 + grain.y.toFloat(), grain.radius.toFloat(), grains)
                }
            }
        }
    }

    /** Skia tire l'écart type de son flou d'un rayon ; le contrat donne l'écart type. */
    private fun radiusOf(sigma: Float): Float = maxOf(1f, (sigma - 0.5f) / 0.57735f)
}
