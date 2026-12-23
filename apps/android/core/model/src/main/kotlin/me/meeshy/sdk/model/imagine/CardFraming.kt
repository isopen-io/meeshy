package me.meeshy.sdk.model.imagine

import kotlin.math.abs

data class CardPixels(val width: Double, val height: Double)

data class CardBox(val x: Double, val y: Double, val width: Double, val height: Double)

/** Un cadrage après un geste, et si le geste a buté sur un bord. */
data class CardFramingMove(val framing: CardFraming, val hitEdge: Boolean)

/**
 * **Le cadrage d'un visuel dans son cadre** (#18805, #18807) : un zoom, ×1 couvrant juste le cadre, et le point du visuel
 * posé au milieu du cadre. Un visuel cadré COUVRE toujours : le point focal se borne à ce que le zoom permet d'atteindre.
 * Loi pure, miroir de `MessageCardFraming.swift`, vecteurs `packages/shared/fixtures/imager/framing.vectors.json`.
 */
data class CardFraming(val zoom: Double = MIN_ZOOM, val focusX: Double = 0.5, val focusY: Double = 0.5) {

    val isCentered: Boolean get() = this == CENTERED

    /** Où peindre un visuel de [pixels] pour qu'il couvre [frame]. */
    fun boxFor(pixels: CardPixels, frame: CardBox): CardBox {
        if (!drawable(pixels, frame)) return frame
        val size = sizeOf(pixels, frame, zoom)
        val x = frame.x + (frame.width - size.width) / 2 + (0.5 - focusX) * size.width
        val y = frame.y + (frame.height - size.height) / 2 + (0.5 - focusY) * size.height
        return CardBox(
            x = minOf(frame.x, maxOf(frame.x + frame.width - size.width, x)),
            y = minOf(frame.y, maxOf(frame.y + frame.height - size.height, y)),
            width = size.width,
            height = size.height,
        )
    }

    /** Le doigt a glissé de ([dx], [dy]) pixels de carte : le visuel le suit, jusqu'à son bord. */
    fun panned(dx: Double, dy: Double, pixels: CardPixels, frame: CardBox): CardFramingMove {
        if (!drawable(pixels, frame)) return CardFramingMove(this, hitEdge = false)
        val size = sizeOf(pixels, frame, zoom)
        val wantedX = reachable(focusX, size.width, frame.width) - (if (dx.isFinite()) dx else 0.0) / size.width
        val wantedY = reachable(focusY, size.height, frame.height) - (if (dy.isFinite()) dy else 0.0) / size.height
        val x = reachable(wantedX, size.width, frame.width)
        val y = reachable(wantedY, size.height, frame.height)
        return CardFramingMove(of(zoom, x, y), hitEdge = abs(x - wantedX) > EPSILON || abs(y - wantedY) > EPSILON)
    }

    /**
     * Un pincement de [factor] autour d'un point du cadre, normalisé : ce point reste sous les doigts, autant que la
     * couverture le permet.
     */
    fun zoomed(factor: Double, anchorX: Double, anchorY: Double, pixels: CardPixels, frame: CardBox): CardFramingMove {
        val wanted = zoom * (if (factor.isFinite() && factor > 0) factor else 1.0)
        val next = of(wanted, focusX, focusY)
        val hitEdge = abs(next.zoom - wanted) > EPSILON
        if (!drawable(pixels, frame)) return CardFramingMove(next, hitEdge)
        val before = sizeOf(pixels, frame, zoom)
        val after = sizeOf(pixels, frame, next.zoom)
        val ax = (unit(anchorX) - 0.5) * frame.width
        val ay = (unit(anchorY) - 0.5) * frame.height
        val x = reachable(focusX, before.width, frame.width) + ax / before.width - ax / after.width
        val y = reachable(focusY, before.height, frame.height) + ay / before.height - ay / after.height
        return CardFramingMove(
            of(next.zoom, reachable(x, after.width, frame.width), reachable(y, after.height, frame.height)),
            hitEdge,
        )
    }

    companion object {
        const val MIN_ZOOM: Double = 1.0
        const val MAX_ZOOM: Double = 4.0
        private const val EPSILON = 1e-9

        val CENTERED: CardFraming = CardFraming()

        /** Le cadrage le plus proche de ce qui est demandé : zoom et point focal ramenés dans leurs bornes. */
        fun of(zoom: Double, focusX: Double = 0.5, focusY: Double = 0.5): CardFraming = CardFraming(
            zoom = if (zoom.isFinite()) zoom.coerceIn(MIN_ZOOM, MAX_ZOOM) else MIN_ZOOM,
            focusX = unit(focusX),
            focusY = unit(focusY),
        )

        private fun unit(value: Double): Double = if (value.isFinite()) value.coerceIn(0.0, 1.0) else 0.5

        private fun drawable(pixels: CardPixels, frame: CardBox): Boolean =
            pixels.width > 0 && pixels.height > 0 && frame.width > 0 && frame.height > 0

        /** La taille peinte : celle qui couvre juste le cadre, multipliée par le zoom. */
        private fun sizeOf(pixels: CardPixels, frame: CardBox, zoom: Double): CardPixels {
            val scale = maxOf(frame.width / pixels.width, frame.height / pixels.height) * zoom
            return CardPixels(pixels.width * scale, pixels.height * scale)
        }

        /** Le point focal borné sur un axe : la moitié du cadre tient de chaque côté du point. */
        private fun reachable(focus: Double, extent: Double, window: Double): Double {
            val half = window / (2 * extent)
            return if (half >= 0.5) 0.5 else focus.coerceIn(half, 1 - half)
        }
    }
}
