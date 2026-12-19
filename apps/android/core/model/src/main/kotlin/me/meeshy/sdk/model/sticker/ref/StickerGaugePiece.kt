package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

private const val C_MIN = StickerValueGauge.MIN_COORDINATE
private const val C_MAX = StickerValueGauge.MAX_COORDINATE
private const val L_MAX = StickerValueGauge.MAX_LENGTH
private const val A_MAX = StickerValueGauge.MAX_ANGLE

/** Une peinture : une couleur pleine, ou un dégradé linéaire posé sur la boîte de la pièce peinte. */
sealed interface StickerGaugePaint {
    fun toJson(): JsonObject

    data class Solid(val color: String) : StickerGaugePaint {
        override fun toJson(): JsonObject = JsonObject(mapOf("color" to JsonPrimitive(color)))
    }

    data class Gradient(val from: String, val to: String, val x1: Double, val y1: Double, val x2: Double, val y2: Double) : StickerGaugePaint {
        override fun toJson(): JsonObject = JsonObject(
            mapOf(
                "gradient" to JsonObject(
                    mapOf(
                        "from" to JsonPrimitive(from), "to" to JsonPrimitive(to),
                        "x1" to JsonPrimitive(x1), "y1" to JsonPrimitive(y1), "x2" to JsonPrimitive(x2), "y2" to JsonPrimitive(y2),
                    ),
                ),
            ),
        )
    }

    companion object {
        /** `z.union([{ color }, { gradient }])` : la couleur pleine d'abord. */
        fun read(value: JsonElement?): StickerGaugePaint? {
            val fields = value as? JsonObject ?: return null
            fields.color("color")?.let { return Solid(it) }
            val g = fields["gradient"] as? JsonObject ?: return null
            return Gradient(
                from = g.color("from") ?: return null,
                to = g.color("to") ?: return null,
                x1 = g.number("x1", UNIT) ?: return null,
                y1 = g.number("y1", UNIT) ?: return null,
                x2 = g.number("x2", UNIT) ?: return null,
                y2 = g.number("y2", UNIT) ?: return null,
            )
        }
    }
}

/** Une peinture qui change avec la valeur : la première bande dont `upTo` atteint la fraction l'emporte. */
data class StickerGaugeBand(val upTo: Double, val paint: StickerGaugePaint) {
    fun toJson(): JsonObject = JsonObject(mapOf("upTo" to JsonPrimitive(upTo), "paint" to paint.toJson()))
}

/** Une pièce d'une jauge : un arc, une barre, une aiguille, ou un bouton posé au bout d'une pièce précédente. */
sealed interface StickerGaugePiece {
    fun toJson(): JsonObject

    data class Arc(
        val cx: Double, val cy: Double, val r: Double, val start: Double, val sweep: Double, val width: Double,
        val cap: String, val paint: StickerGaugePaint, val bands: List<StickerGaugeBand>?, val opacity: Double,
    ) : StickerGaugePiece {
        override fun toJson(): JsonObject = JsonObject(
            piece("arc", "cx" to cx, "cy" to cy, "r" to r, "start" to start, "sweep" to sweep, "width" to width) +
                mapOf("cap" to JsonPrimitive(cap), "paint" to paint.toJson(), "opacity" to JsonPrimitive(opacity)) + bands(bands),
        )
    }

    data class Bar(
        val x: Double, val y: Double, val width: Double, val height: Double, val radius: Double, val floor: Double,
        val paint: StickerGaugePaint, val bands: List<StickerGaugeBand>?, val opacity: Double,
    ) : StickerGaugePiece {
        override fun toJson(): JsonObject = JsonObject(
            piece("barre", "x" to x, "y" to y, "width" to width, "height" to height, "radius" to radius, "floor" to floor) +
                mapOf("paint" to paint.toJson(), "opacity" to JsonPrimitive(opacity)) + bands(bands),
        )
    }

    data class Needle(
        val cx: Double, val cy: Double, val from: Double, val to: Double, val start: Double, val sweep: Double,
        val width: Double, val cap: String, val paint: StickerGaugePaint, val opacity: Double,
    ) : StickerGaugePiece {
        override fun toJson(): JsonObject = JsonObject(
            piece("aiguille", "cx" to cx, "cy" to cy, "from" to from, "to" to to, "start" to start, "sweep" to sweep, "width" to width) +
                mapOf("cap" to JsonPrimitive(cap), "paint" to paint.toJson(), "opacity" to JsonPrimitive(opacity)),
        )
    }

    data class Knob(val on: Int, val r: Double, val fill: String, val stroke: String?, val strokeWidth: Double) : StickerGaugePiece {
        override fun toJson(): JsonObject = JsonObject(
            mapOf(
                "kind" to JsonPrimitive("bouton"), "on" to JsonPrimitive(on), "r" to JsonPrimitive(r), "fill" to JsonPrimitive(fill),
                "stroke" to (stroke?.let(::JsonPrimitive) ?: JsonNull), "strokeWidth" to JsonPrimitive(strokeWidth),
            ),
        )
    }

    companion object {
        private val CAPS = listOf("round", "butt")
        private val COORDINATE = C_MIN..C_MAX
        private val LENGTH = 0.0..L_MAX
        private val ANGLE = -A_MAX..A_MAX

        /** Une pièce d'un genre connu, entière ; un genre inconnu, ou un champ hors de sa loi, rend `null`. */
        fun read(value: JsonElement): StickerGaugePiece? {
            val f = value as? JsonObject ?: return null
            return when (f.string("kind")) {
                "arc" -> Arc(
                    cx = f.number("cx", COORDINATE) ?: return null, cy = f.number("cy", COORDINATE) ?: return null,
                    r = f.positive("r") ?: return null, start = f.number("start", ANGLE) ?: return null,
                    sweep = f.number("sweep", ANGLE) ?: return null, width = f.positive("width") ?: return null,
                    cap = f.string("cap")?.takeIf(CAPS::contains) ?: return null,
                    paint = StickerGaugePaint.read(f["paint"]) ?: return null,
                    bands = (f.bands() ?: return null).value, opacity = f.opacity() ?: return null,
                )
                "barre" -> Bar(
                    x = f.number("x", COORDINATE) ?: return null, y = f.number("y", COORDINATE) ?: return null,
                    width = f.positive("width") ?: return null, height = f.positive("height") ?: return null,
                    radius = f.number("radius", LENGTH) ?: return null, floor = f.number("floor", LENGTH) ?: return null,
                    paint = StickerGaugePaint.read(f["paint"]) ?: return null,
                    bands = (f.bands() ?: return null).value, opacity = f.opacity() ?: return null,
                )
                "aiguille" -> Needle(
                    cx = f.number("cx", COORDINATE) ?: return null, cy = f.number("cy", COORDINATE) ?: return null,
                    from = f.number("from", LENGTH) ?: return null, to = f.positive("to") ?: return null,
                    start = f.number("start", ANGLE) ?: return null, sweep = f.number("sweep", ANGLE) ?: return null,
                    width = f.positive("width") ?: return null, cap = f.string("cap")?.takeIf(CAPS::contains) ?: return null,
                    paint = StickerGaugePaint.read(f["paint"]) ?: return null, opacity = f.opacity() ?: return null,
                )
                "bouton" -> Knob(
                    on = f["on"].integer(0 until StickerValueGauge.MAX_PIECES) ?: return null,
                    r = f.positive("r") ?: return null, fill = f.color("fill") ?: return null,
                    stroke = (f.nullableColor("stroke") ?: return null).value,
                    strokeWidth = f.number("strokeWidth", LENGTH) ?: return null,
                )
                else -> null
            }
        }

        /** `z.optional(z.array(band).check(maxLength, rising))` : absentes, `Present(null)` ; un refus rend `null`. */
        private fun JsonObject.bands(): Present<List<StickerGaugeBand>?>? {
            val value = this["bands"] ?: return Present(null)
            val entries = value as? JsonArray ?: return null
            if (entries.size > StickerValueGauge.MAX_BANDS) return null
            val bands = entries.map { entry ->
                val band = entry as? JsonObject ?: return null
                StickerGaugeBand(
                    upTo = band.number("upTo", UNIT) ?: return null,
                    paint = StickerGaugePaint.read(band["paint"]) ?: return null,
                )
            }
            val rising = bands.zipWithNext().all { (previous, next) -> next.upTo > previous.upTo }
            return if (rising) Present(bands) else null
        }

        private fun JsonObject.positive(key: String): Double? = number(key)?.takeIf { it > 0 && it <= L_MAX }

        private fun JsonObject.opacity(): Double? = number("opacity")?.takeIf { it > 0 && it <= 1 }

        /** `z.nullable(color)`, exigé : `null` JSON vaut `Present(null)` ; absent ou illisible rend `null`. */
        private fun JsonObject.nullableColor(key: String): Present<String?>? =
            if (this[key] is JsonNull) Present(null) else color(key)?.let(::Present)

        private fun piece(kind: String, vararg numbers: Pair<String, Double>): Map<String, JsonElement> =
            mapOf("kind" to JsonPrimitive(kind)) + numbers.associate { (key, number) -> key to JsonPrimitive(number) }

        private fun bands(bands: List<StickerGaugeBand>?): Map<String, JsonElement> =
            bands?.let { mapOf("bands" to JsonArray(it.map(StickerGaugeBand::toJson))) }.orEmpty()
    }
}

private fun JsonObject.color(key: String): String? = string(key)?.takeIf(StickerPackRevisionLimits::isColor)
