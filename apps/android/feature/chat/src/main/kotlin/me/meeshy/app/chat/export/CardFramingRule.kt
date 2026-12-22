package me.meeshy.app.chat.export

import kotlin.math.cos
import kotlin.math.sin
import me.meeshy.sdk.model.imagine.CardBox
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardFramingMove
import me.meeshy.sdk.model.imagine.CardPixels

/** Le cadre d'un visuel PEINT, en pixels de la carte ; [rotation] tourne avec la carte inclinée, autour de ([pivotX], [pivotY]). */
data class CardPictureFrame(
    val mediaId: String,
    val box: CardBox,
    val radius: Double,
    val corners: CardCorners? = null,
    val rotation: Double = 0.0,
    val pivotX: Double = 0.0,
    val pivotY: Double = 0.0,
    val isBackdrop: Boolean = false,
) {
    /** Un déplacement lu sur l'écran, le long du visuel incliné. */
    fun unrotated(dx: Double, dy: Double): Pair<Double, Double> {
        if (rotation == 0.0) return dx to dy
        val cos = cos(rotation)
        val sin = sin(rotation)
        return (dx * cos + dy * sin) to (dy * cos - dx * sin)
    }

    fun contains(x: Double, y: Double): Boolean {
        val (along, across) = unrotated(x - pivotX, y - pivotY)
        val localX = along + pivotX
        val localY = across + pivotY
        return localX in box.x..(box.x + box.width) && localY in box.y..(box.y + box.height)
    }
}

/** Le visuel cadrable sous le doigt : le dernier peint, donc celui qu'on voit. */
fun List<CardPictureFrame>.under(x: Double, y: Double, framable: List<String>): CardPictureFrame? =
    lastOrNull { it.mediaId in framable && it.contains(x, y) }

/** La même carte sous d'autres cadrages : un cadrage ne déplace jamais la mise en page. */
fun CardLayout.reframed(framings: Map<String, CardFraming>): CardLayout =
    copy(ops = ops.map { it.reframed(framings) }, backdrop = backdrop.map { it.reframed(framings) })

private fun CardOp.reframed(framings: Map<String, CardFraming>): CardOp = when (this) {
    is CardOp.Picture -> copy(framing = framings[media.id] ?: CardFraming.CENTERED)
    is CardOp.Group -> copy(ops = ops.map { it.reframed(framings) })
    else -> this
}

/** Les visuels que la carte peint : le fond d'abord, il est dessous. */
fun CardLayout.pictureFrames(): List<CardPictureFrame> =
    backdrop.filterIsInstance<CardOp.Picture>().map { it.frame().copy(isBackdrop = true) } + ops.flatMap { op ->
        when (op) {
            is CardOp.Picture -> listOf(op.frame())
            is CardOp.Group -> op.ops.filterIsInstance<CardOp.Picture>().map { it.frame().copy(rotation = op.rotation, pivotX = op.cx, pivotY = op.cy) }
            else -> emptyList()
        }
    }

private fun CardOp.Picture.frame() = CardPictureFrame(media.id, CardBox(x, y, width, height), radius, corners)

/** Ce qu'un lecteur d'écran fait d'un visuel en mode cadrage. */
enum class CardFramingAction { ZOOM_IN, ZOOM_OUT, RECENTER, SHOW_TOP, SHOW_BOTTOM, SHOW_LEFT, SHOW_RIGHT }

/** **LES GESTES DU CADRAGE** (#18807) — loi pure, miroir de `MessageCardCropRule` : le zoom autour du milieu du cadre, puis le glissement. */
object CardFramingRule {

    /** Ce qu'une action nommée déplace : un cinquième du cadre. */
    private const val REVEAL_STEP = 0.2
    private const val ZOOM_STEP = 1.25

    fun followed(base: CardFraming, dx: Double, dy: Double, factor: Double, pixels: CardPixels, frame: CardBox): CardFramingMove {
        val zoomed = base.zoomed(factor, 0.5, 0.5, pixels, frame)
        val panned = zoomed.framing.panned(dx, dy, pixels, frame)
        return CardFramingMove(panned.framing, zoomed.hitEdge || panned.hitEdge)
    }

    fun zoomedTo(framing: CardFraming, zoom: Double, pixels: CardPixels, frame: CardBox): CardFraming =
        framing.zoomed(zoom / framing.zoom, 0.5, 0.5, pixels, frame).framing

    /** Montrer un côté fait glisser le visuel vers le côté opposé. */
    fun acted(action: CardFramingAction, framing: CardFraming, pixels: CardPixels, frame: CardBox): CardFramingMove {
        val dx = frame.width * REVEAL_STEP
        val dy = frame.height * REVEAL_STEP
        return when (action) {
            CardFramingAction.ZOOM_IN -> followed(framing, 0.0, 0.0, ZOOM_STEP, pixels, frame)
            CardFramingAction.ZOOM_OUT -> followed(framing, 0.0, 0.0, 1 / ZOOM_STEP, pixels, frame)
            CardFramingAction.RECENTER -> CardFramingMove(CardFraming.CENTERED, hitEdge = false)
            CardFramingAction.SHOW_TOP -> framing.panned(0.0, dy, pixels, frame)
            CardFramingAction.SHOW_BOTTOM -> framing.panned(0.0, -dy, pixels, frame)
            CardFramingAction.SHOW_LEFT -> framing.panned(dx, 0.0, pixels, frame)
            CardFramingAction.SHOW_RIGHT -> framing.panned(-dx, 0.0, pixels, frame)
        }
    }
}
