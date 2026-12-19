package me.meeshy.sdk.model.sticker.ref

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Les vecteurs COMMUNS de `packages/shared/fixtures/`, lus depuis la racine du dépôt (#23225). */
internal object StickerRefFixtures {

    fun file(path: String): JsonObject {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return Json.parseToJsonElement(candidate.readText()).jsonObject
            dir = dir.parentFile
        }
        error("$path introuvable depuis ${File(".").absolutePath}")
    }

    /** `[["a9","a9"], …]` → plages de points de code. */
    fun ranges(value: JsonElement): List<IntRange> = value.jsonArray.map { pair ->
        val bounds = pair.jsonArray.map { it.jsonPrimitive.content.toInt(16) }
        bounds[0]..bounds[1]
    }

    fun points(value: JsonElement): Set<Int> = value.jsonArray.map { it.jsonPrimitive.content.toInt(16) }.toSet()

    fun JsonObject.label(): String = getValue("_label").jsonPrimitive.content

    fun JsonObject.list(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

    fun JsonElement?.textOrNull(): String? = if (this == null || this is JsonNull) null else jsonPrimitive.content

    fun JsonElement?.isNullish(): Boolean = this == null || this is JsonNull

    /** Une zone écrite par un vecteur : sa clé, son texte par défaut et sa mise en page, chacun facultatif. */
    data class VectorZone(
        override val slot: String,
        override val defaultText: String,
        override val maxLength: Int,
        override val box: StickerTextBox,
        override val maxLines: Int,
        override val minFontSize: Int,
        override val maxFontSize: Int,
        override val weight: StickerTextWeight,
        override val font: String?,
    ) : StickerTextItemZone

    fun zone(value: JsonObject): VectorZone {
        val box = value["box"]?.jsonObject
        return VectorZone(
            slot = value["slot"].textOrNull() ?: "",
            defaultText = value["defaultText"].textOrNull() ?: "",
            maxLength = (value["maxLength"] as? JsonPrimitive)?.int ?: 0,
            box = StickerTextBox(
                x = box?.get("x")?.jsonPrimitive?.int ?: 0,
                y = box?.get("y")?.jsonPrimitive?.int ?: 0,
                width = box?.get("width")?.jsonPrimitive?.int ?: 0,
                height = box?.get("height")?.jsonPrimitive?.int ?: 0,
            ),
            maxLines = (value["maxLines"] as? JsonPrimitive)?.int ?: 0,
            minFontSize = (value["minFontSize"] as? JsonPrimitive)?.int ?: 0,
            maxFontSize = (value["maxFontSize"] as? JsonPrimitive)?.int ?: 0,
            weight = value["weight"].textOrNull()?.let(StickerTextWeight::of) ?: StickerTextWeight.REGULAR,
            font = value["font"].textOrNull(),
        )
    }

    fun zones(item: JsonObject?): List<VectorZone> =
        (item?.get("zones") as? JsonArray)?.map { zone(it.jsonObject) } ?: emptyList()
}
