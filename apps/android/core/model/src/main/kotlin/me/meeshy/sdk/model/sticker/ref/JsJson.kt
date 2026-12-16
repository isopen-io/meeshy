package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * **Ce que JavaScript fait d'une valeur JSON là où la loi de référence la lit sans la typer (#23225)** — pour que la
 * forme d'un manifeste dise les MÊMES problèmes, dans le MÊME ordre, que `readStickerPackRevision` : l'ordre des clés
 * d'un objet (`Object.keys`) et la conversion numérique (`Number(value)`) du champ `length` d'un objet, que zod
 * compare aux bornes d'une liste.
 */
internal object JsJson {

    private const val MAX_ARRAY_INDEX = 4_294_967_294L
    private val DECIMAL = Regex("^[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?$")
    private val RADIX = mapOf('x' to 16, 'X' to 16, 'o' to 8, 'O' to 8, 'b' to 2, 'B' to 2)

    /** `Object.keys` : les indices de tableau d'abord, en ordre croissant, puis les autres clés dans leur ordre d'arrivée. */
    fun keyOrder(keys: Set<String>): List<String> {
        val (indices, names) = keys.partition { indexOf(it) != null }
        return indices.sortedBy { indexOf(it) } + names
    }

    /** `Number(value)` d'une valeur JSON : `NaN` quand JavaScript n'en tire aucun nombre. */
    fun toNumber(value: JsonElement): Double = when (value) {
        is JsonNull -> 0.0
        is JsonObject -> Double.NaN
        is JsonArray -> fromText(text(value))
        is JsonPrimitive -> when {
            value.isString -> fromText(value.content)
            value.content == "true" -> 1.0
            value.content == "false" -> 0.0
            else -> value.content.toDoubleOrNull() ?: Double.NaN
        }
    }

    private fun indexOf(key: String): Long? =
        key.toLongOrNull()?.takeIf { it in 0..MAX_ARRAY_INDEX && it.toString() == key }

    /** `String(value)` d'un élément de liste, comme `Array.prototype.join` l'écrit. */
    private fun text(value: JsonElement): String = when (value) {
        is JsonNull -> ""
        is JsonObject -> "[object Object]"
        is JsonArray -> value.joinToString(",", transform = ::text)
        is JsonPrimitive -> value.content
    }

    /** `Number(string)` : les espaces de bord retirées, vide vaut 0, décimal, `0x`/`0o`/`0b`, ou `Infinity` signé. */
    private fun fromText(raw: String): Double {
        val text = raw.trim { StickerTextLaw.contains(StickerPackRevisionLimits.TEXT_WHITESPACE, it.code) }
        val radix = RADIX[text.getOrNull(1)]?.takeIf { text.length > 2 && text[0] == '0' }
        return when {
            text.isEmpty() -> 0.0
            text in INFINITIES -> if (text.startsWith('-')) Double.NEGATIVE_INFINITY else Double.POSITIVE_INFINITY
            radix != null -> text.drop(2).takeIf { it.first().isLetterOrDigit() }?.toBigIntegerOrNull(radix)?.toDouble() ?: Double.NaN
            DECIMAL.matches(text) -> text.toDouble()
            else -> Double.NaN
        }
    }

    private val INFINITIES = setOf("Infinity", "+Infinity", "-Infinity")
}
