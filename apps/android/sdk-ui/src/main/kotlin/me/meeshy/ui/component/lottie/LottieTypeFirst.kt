package me.meeshy.ui.component.lottie

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * **Le type d'abord** : Lottie Android lit une forme en cherchant `"ty"` et IGNORE toute clé posée avant lui
 * (`ContentModelParser`). Un dégradé dont `"g"` précède `"ty":"gs"` perd ses couleurs, et la première image fait
 * tomber l'app (`GradientStroke.getGradientColor()` nul) ; Lottie iOS accepte n'importe quel ordre. Chaque objet du
 * film est donc réécrit avec `"ty"` en tête, le reste dans son ordre d'origine (#21988).
 */
internal object LottieTypeFirst {
    private const val TYPE_KEY = "ty"

    fun normalize(json: String): String = reorder(JSONTokener(json).nextValue()).toString()

    private fun reorder(value: Any?): Any? = when (value) {
        is JSONObject -> reorderObject(value)
        is JSONArray -> JSONArray().also { out -> (0 until value.length()).forEach { out.put(reorder(value.get(it))) } }
        else -> value
    }

    private fun reorderObject(source: JSONObject): JSONObject {
        val out = JSONObject()
        if (source.has(TYPE_KEY)) out.put(TYPE_KEY, reorder(source.get(TYPE_KEY)))
        source.keys().asSequence().filter { it != TYPE_KEY }.forEach { out.put(it, reorder(source.get(it))) }
        return out
    }
}
