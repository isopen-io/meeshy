package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/**
 * **Une jauge d'un Instant (#23532)** — `StickerGauge` de `sticker-gauge.ts`, lue par `readStickerGauges` : une pièce
 * graduée qui MONTRE la valeur d'une zone, peinte par le client par-dessus l'actif. Une jauge que ce lecteur ne
 * comprend pas, ou qui lit un emplacement sans zone, se retire sans refuser le manifeste.
 */
data class StickerValueGauge(
    val slot: String,
    val reading: String,
    val min: Double,
    val max: Double,
    val log: Boolean,
    val invert: Boolean,
    val floor: Double,
    val ceil: Double,
    /** La matrice du dessin, appliquée à toutes les pièces ; `null`, l'identité. */
    val m: List<Double>?,
    val pieces: List<StickerGaugePiece>,
) {
    fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("slot", JsonPrimitive(slot))
            put("reading", JsonPrimitive(reading))
            put("min", JsonPrimitive(min))
            put("max", JsonPrimitive(max))
            if (log) put("log", JsonPrimitive(true))
            if (invert) put("invert", JsonPrimitive(true))
            put("floor", JsonPrimitive(floor))
            put("ceil", JsonPrimitive(ceil))
            m?.let { matrix -> put("m", JsonArray(matrix.map(::JsonPrimitive))) }
            put("pieces", JsonArray(pieces.map(StickerGaugePiece::toJson)))
        },
    )

    companion object {
        const val MAX_GAUGES = 2
        const val MAX_PIECES = 4
        const val MAX_BANDS = 4
        const val MIN_COORDINATE = -512.0
        const val MAX_COORDINATE = 1024.0
        const val MAX_LENGTH = 512.0
        const val MAX_ANGLE = 720.0
        const val MAX_SLOT_LENGTH = 32
        val READINGS: List<String> = listOf("nombre", "pourcentage", "fraction", "duree", "heure", "distance")

        /** Les jauges comprises, dans l'ordre, au plus deux, chacune lisant un des `slots`. Autre chose qu'une liste se lit vide. */
        fun read(input: JsonElement?, slots: List<String>): List<StickerValueGauge> =
            (input as? JsonArray).orEmpty().take(MAX_GAUGES).mapNotNull { entry ->
                gauge(entry)?.takeIf { it.slot in slots }
            }

        private fun gauge(value: JsonElement): StickerValueGauge? {
            val f = value as? JsonObject ?: return null
            val gauge = StickerValueGauge(
                slot = f.string("slot")?.takeIf { it.length in 1..MAX_SLOT_LENGTH } ?: return null,
                reading = f.string("reading")?.takeIf(READINGS::contains) ?: return null,
                min = f.number("min") ?: return null,
                max = f.number("max") ?: return null,
                log = f.flag("log") ?: return null,
                invert = f.flag("invert") ?: return null,
                floor = f.number("floor", UNIT) ?: return null,
                ceil = f.number("ceil", UNIT) ?: return null,
                m = (f.matrix() ?: return null).value,
                pieces = f.pieces() ?: return null,
            )
            return gauge.takeIf { it.isCoherent() }
        }

        /** Les bornes se suivent, l'échelle logarithmique part d'un positif, un bouton suit une pièce peinte AVANT lui. */
        private fun StickerValueGauge.isCoherent(): Boolean =
            min < max && floor <= ceil && (!log || min > 0) &&
                pieces.withIndex().all { (i, piece) -> piece !is StickerGaugePiece.Knob || (piece.on < i && pieces[piece.on] !is StickerGaugePiece.Knob) }

        /** `z.optional(z.literal(true))` : absent, `false` ; `true`, `true` ; autre chose refuse la jauge (`null`). */
        private fun JsonObject.flag(key: String): Boolean? = when (val value = this[key]) {
            null -> false
            is JsonPrimitive -> if (!value.isString && value !is JsonNull && value.content == "true") true else null
            else -> null
        }

        /** `z.optional(z.tuple([finite × 6]))` : absente, la matrice vaut `Present(null)` ; un refus rend `null`. */
        private fun JsonObject.matrix(): Present<List<Double>?>? = when (val value = this["m"]) {
            null -> Present(null)
            is JsonArray -> value.takeIf { it.size == 6 }?.map { it.finite() ?: return null }?.let(::Present)
            else -> null
        }

        private fun JsonObject.pieces(): List<StickerGaugePiece>? {
            val entries = this["pieces"] as? JsonArray ?: return null
            if (entries.size !in 1..MAX_PIECES) return null
            return entries.map { StickerGaugePiece.read(it) ?: return null }
        }
    }
}

internal val UNIT = 0.0..1.0

/** Un nombre JSON fini, jamais une chaîne ni `null`. */
internal fun JsonElement?.finite(): Double? {
    val primitive = this as? JsonPrimitive ?: return null
    if (primitive.isString || primitive is JsonNull) return null
    return primitive.doubleOrNull?.takeIf(Double::isFinite)
}

internal fun JsonObject.number(key: String, range: ClosedFloatingPointRange<Double>? = null): Double? =
    this[key].finite()?.takeIf { range == null || it in range }
