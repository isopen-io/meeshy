package me.meeshy.sdk.model.appearance

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Le fond signature de chaque type de conversation (#24350) — miroir de `CONVERSATION_DEFAULT_WALLPAPERS` et de
 * `defaultWallpaperFor` (`packages/shared/types/conversation-appearance.ts`). La table n'est pas réécrite ici : elle se lit
 * du catalogue embarqué (`conversationDefaults`), généré depuis la même source partagée.
 *
 * Un type inconnu (d'une passerelle plus récente), ou absent, se lit comme une conversation privée (`direct`). Le type est
 * lu sans égard à la casse, comme le reste de l'application Android (`conversation.type.lowercase()`).
 */
internal class ConversationDefaultWallpapers private constructor(
    val pack: String,
    private val byType: Map<String, String>,
) {
    /** La clé du modèle de [pack] que le type [type] peint par défaut ; `null` si même `direct` n'est pas déclaré. */
    fun designKeyFor(type: String?): String? = type?.lowercase()?.let(byType::get) ?: byType[DIRECT]

    companion object {
        const val DIRECT: String = "direct"

        /**
         * Lecture INDULGENTE, comme le reste du catalogue : un bloc absent ou illisible se lit `null` (aucun fond par
         * défaut, le fil garde Signature) ; une entrée non textuelle de `byType` tombe seule.
         */
        fun decode(element: JsonElement?): ConversationDefaultWallpapers? {
            val root = element as? JsonObject ?: return null
            val pack = root["pack"].text() ?: return null
            val byType = (root["byType"] as? JsonObject).orEmpty()
                .mapNotNull { (type, key) -> key.text()?.let { type.lowercase() to it } }
                .toMap()
            return if (byType.isEmpty()) null else ConversationDefaultWallpapers(pack, byType)
        }

        private fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
    }
}
