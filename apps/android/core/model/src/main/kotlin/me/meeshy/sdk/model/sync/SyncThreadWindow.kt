package me.meeshy.sdk.model.sync

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ApiMessage

/** La fenêtre récente d'un fil changé, jointe à `/sync` (#26651) : le corps de `GET /conversations/:id/messages`, et son `ETag`. */
@Serializable
data class SyncThreadWindow(
    @SerialName("data") val messages: List<ApiMessage> = emptyList(),
    val etag: String? = null,
)

/** Une fenêtre illisible manque, seule : son fil se lit par sa route, et la liste n'en souffre pas. */
internal object SyncThreadWindowsSerializer : KSerializer<Map<String, SyncThreadWindow>> {
    override val descriptor: SerialDescriptor = MapSerializer(String.serializer(), SyncThreadWindow.serializer()).descriptor

    override fun deserialize(decoder: Decoder): Map<String, SyncThreadWindow> {
        val input = decoder as? JsonDecoder ?: throw SerializationException("Une fenêtre de synchro ne se lit que du JSON")
        val served = input.decodeJsonElement() as? JsonObject ?: return emptyMap()
        return served.mapNotNull { (id, body) ->
            if ((body as? JsonObject)?.containsKey("data") != true) return@mapNotNull null
            runCatching { input.json.decodeFromJsonElement(SyncThreadWindow.serializer(), body) }.getOrNull()?.let { id to it }
        }.toMap()
    }

    override fun serialize(encoder: Encoder, value: Map<String, SyncThreadWindow>) =
        throw SerializationException("Une fenêtre de synchro se lit, elle ne s'écrit pas")
}
