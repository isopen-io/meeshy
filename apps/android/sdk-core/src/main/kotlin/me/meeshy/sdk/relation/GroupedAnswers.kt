package me.meeshy.sdk.relation

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.net.ApiError

private const val NETWORK = "NETWORK"
private const val UNAUTHORIZED = 401
private const val TOO_MANY_REQUESTS = 429
private val CLIENT_ERRORS = 400..499

/** Un bloc d'une réponse groupée ; illisible, il vaut un bloc absent : l'appelant lit sa route. */
internal fun <T : Any> Json.blockOrNull(serializer: KSerializer<T>, block: JsonObject): T? = try {
    decodeFromJsonElement(serializer, block)
} catch (_: SerializationException) {
    null
} catch (_: IllegalArgumentException) {
    null
}

/** Réseau coupé, session refusée ou limite atteinte : demander la même chose par les routes unitaires n'y changerait rien. */
internal val ApiError.isOutOfReach: Boolean
    get() = code == NETWORK || httpStatus == UNAUTHORIZED || httpStatus == TOO_MANY_REQUESTS

/** Un 4xx qui n'est ni la session ni la limite : une passerelle d'avant la réponse groupée. */
internal val ApiError.isUnknownRoute: Boolean
    get() = !isOutOfReach && httpStatus?.let { it in CLIENT_ERRORS } == true
