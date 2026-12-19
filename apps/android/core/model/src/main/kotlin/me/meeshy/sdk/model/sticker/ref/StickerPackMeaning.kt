package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/** Les humeurs d'un sticker (`STICKER_MOODS` de `sticker-catalogue.ts`), dans leur ordre. */
enum class StickerMood(val wire: String) {
    JOIE("joie"), RIRE("rire"), FETE("fete"), AMOUR("amour"), TENDRESSE("tendresse"), COQUIN("coquin"), COOL("cool"),
    FIERTE("fierte"), SURPRISE("surprise"), PEUR("peur"), STRESS("stress"), RAGE("rage"), AGACEMENT("agacement"),
    REFUS("refus"), BOUDE("boude"), JALOUSIE("jalousie"), TRISTESSE("tristesse"), COEUR_BRISE("coeur-brise"),
    MOROSE("morose"), NOSTALGIE("nostalgie"), FATIGUE("fatigue"), DOULEUR("douleur"), GENE("gene"), FAIM("faim"),
    SALUT("salut"), SOUTIEN("soutien"), DEFI("defi"), MORBIDE("morbide"), QUOTIDIEN("quotidien");

    companion object {
        fun of(wire: String): StickerMood? = entries.firstOrNull { it.wire == wire }
    }
}

/** La sorte déclarée d'un sticker (`STICKER_SORTS`, #23999) : fixe, animé, instant ou live. */
enum class StickerSort(val wire: String) {
    FIXED("fixed"), ANIMATED("animated"), INSTANT("instant"), LIVE("live");

    companion object {
        fun of(wire: String): StickerSort? = entries.firstOrNull { it.wire == wire }
    }
}

/**
 * **Une face du moment (#23125)** — `StickerMomentFace` de `sticker-moment.ts` : le moment où un sticker est JUSTE.
 * Une face porte EXACTEMENT une dimension. Tout le reste (une dimension inconnue, une valeur hors de sa loi, deux
 * dimensions) n'est pas une face : [read] rend `null`, et le sticker reste, sans moment.
 */
sealed interface StickerMomentFace {
    val dimension: String

    fun toJson(): JsonObject

    /** `fete` (« MM-JJ »), `moment`, `saison`, `meteo`. */
    data class Named(override val dimension: String, val value: String) : StickerMomentFace {
        override fun toJson(): JsonObject = JsonObject(mapOf(dimension to JsonPrimitive(value)))
    }

    /** `jour` (1 = lundi … 7), `heure` (0 à 23), `mois` (1 à 12). */
    data class Numbered(override val dimension: String, val value: Int) : StickerMomentFace {
        override fun toJson(): JsonObject = JsonObject(mapOf(dimension to JsonPrimitive(value)))
    }

    companion object {
        val MOMENTS_OF_DAY: List<String> = listOf("aube", "matin", "midi", "apres-midi", "soir", "nuit")
        val SEASONS: List<String> = listOf("printemps", "ete", "automne", "hiver")
        val WEATHERS: List<String> = listOf(
            "soleil", "eclaircies", "nuages", "pluie", "deluge", "orage", "neige", "grele", "brouillard", "vent", "canicule", "gel",
        )
        private val NUMBERED: Map<String, IntRange> = mapOf("jour" to 1..7, "heure" to 0..23, "mois" to 1..12)
        private val NAMED: Map<String, (String) -> Boolean> = mapOf(
            "fete" to ::isFeast,
            "moment" to MOMENTS_OF_DAY::contains,
            "saison" to SEASONS::contains,
            "meteo" to WEATHERS::contains,
        )

        fun read(value: JsonElement?): StickerMomentFace? {
            val face = (value as? JsonObject)?.entries?.singleOrNull() ?: return null
            val inner = face.value as? JsonPrimitive ?: return null
            NAMED[face.key]?.let { rule ->
                return inner.takeIf { it.isString && rule(it.content) }?.let { Named(face.key, it.content) }
            }
            val range = NUMBERED[face.key] ?: return null
            if (inner.isString) return null
            val number = inner.doubleOrNull ?: return null
            return Numbered(face.key, number.toInt()).takeIf { number == number.toInt().toDouble() && it.value in range }
        }

        /** `^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$`. */
        private fun isFeast(text: String): Boolean {
            if (text.length != 5 || text[2] != '-' || !text.removeRange(2, 3).all { it in '0'..'9' }) return false
            return text.substring(0, 2).toInt() in 1..12 && text.substring(3).toInt() in 1..31
        }
    }
}
