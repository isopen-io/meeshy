package me.meeshy.ui.component.lottie

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * **Le type d'abord** : Lottie Android lit une forme en cherchant `"ty"` et IGNORE toute clé posée avant lui
 * (`ContentModelParser`). Un dégradé dont `"g"` précède `"ty":"gs"` perd ses couleurs, et la première image fait
 * tomber l'app (`GradientStroke.getGradientColor()` nul) ; Lottie iOS accepte n'importe quel ordre. Chaque objet du
 * film est donc réécrit avec `"ty"` en tête, le reste dans son ordre d'origine (#21988).
 *
 * L'ordre se tient par kotlinx.serialization, jamais par `org.json` : la copie que socket.io embarque range ses clés
 * dans une `HashMap`, et R8 la renomme, donc l'app publiée l'utilisait à la place de celle d'Android (#22091, 3.1.3).
 */
internal object LottieTypeFirst {
    private const val TYPE_KEY = "ty"

    fun normalize(json: String): String = reorder(Json.parseToJsonElement(json)).toString()

    private fun reorder(value: JsonElement): JsonElement = when (value) {
        is JsonObject -> reorderObject(value)
        is JsonArray -> JsonArray(value.map(::reorder))
        else -> value
    }

    private fun reorderObject(source: JsonObject): JsonObject {
        val (type, rest) = source.entries.partition { it.key == TYPE_KEY }
        return JsonObject((type + rest).associate { (key, value) -> key to reorder(value) })
    }
}
