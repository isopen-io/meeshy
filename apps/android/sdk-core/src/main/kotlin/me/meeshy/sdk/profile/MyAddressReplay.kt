package me.meeshy.sdk.profile

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.profile.MyAddressBody
import me.meeshy.sdk.model.profile.MyAddressDraft
import me.meeshy.sdk.model.profile.MyAddressWire
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MyAddressesApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.net.routes.ApiRoutesUsers
import me.meeshy.sdk.outbox.SendResult
import me.meeshy.sdk.outbox.toSendResult
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Le rejeu par l'outbox d'une écriture de « Mes adresses », lu sur ce que la passerelle répond VRAIMENT :
 * - une CRÉATION rejouée se confronte d'abord à la liste servie : la route n'a pas d'idempotence, et un envoi dont seule la
 *   réponse s'est perdue a déjà posé l'adresse. Même adresse et même titre (normalisés) ⇒ rien ne repart, la liste servie fait
 *   foi au retour de la file. Sans liste lisible, rien ne part : on réessaiera ;
 * - un 404 sur une adresse nommée n'a pas de code (`sendNotFound(reply, error)`) : une suppression est déjà faite, une
 *   modification d'une adresse disparue s'abandonne — ni l'une ni l'autre ne se rejoue jusqu'à épuisement ;
 * - `409 ADDRESS_LIMIT_REACHED` est définitif, et se dit à l'écran encore ouvert ([refused]).
 */
@Singleton
class MyAddressReplay @Inject constructor(
    private val api: MyAddressesApi,
    private val json: Json,
) {
    private val refusals = MutableSharedFlow<MyAddressRefusal>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Les refus définitifs rendus au rejeu ; personne n'écoute quand l'écran est fermé, et rien ne s'accumule. */
    val refused: Flow<MyAddressRefusal> = refusals.asSharedFlow()

    fun handles(endpoint: String): Boolean =
        endpoint == ApiRoutesUsers.ME_ADDRESSES || endpoint.startsWith(ApiRoutesUsers.ME_ADDRESSES + "/")

    suspend fun replay(
        method: String,
        endpoint: String,
        body: JsonObject,
        send: suspend () -> NetworkResult<JsonElement>,
    ): SendResult {
        if (method == "POST" && endpoint == ApiRoutesUsers.ME_ADDRESSES) {
            alreadyCreated(body)?.let { return it }
        }
        return when (val result = send()) {
            is NetworkResult.Success -> SendResult.Success
            is NetworkResult.Failure -> refusal(method, result)
        }
    }

    /** `Success` si la liste servie porte déjà cette création, `null` si elle ne la porte pas, l'échec de lecture sinon. */
    private suspend fun alreadyCreated(body: JsonObject): SendResult? {
        val wanted = runCatching { json.decodeFromJsonElement(MyAddressBody.serializer(), body) }.getOrNull() ?: return null
        val key = keyOf(wanted.title, wanted.url) ?: return null
        return when (val listed = apiCall { api.list() }) {
            is NetworkResult.Success -> SendResult.Success.takeIf { listed.data.addresses.any { keyOf(it) == key } }
            is NetworkResult.Failure -> listed.toSendResult()
        }
    }

    private fun refusal(method: String, failure: NetworkResult.Failure): SendResult = when {
        failure.error.code == LIMIT_CODE -> {
            refusals.tryEmit(MyAddressRefusal.LIMIT_REACHED)
            SendResult.PermanentFailure("Refused: HTTP ${failure.error.httpStatus} $LIMIT_CODE")
        }
        failure.error.httpStatus == NOT_FOUND && method == "DELETE" -> SendResult.Success
        failure.error.httpStatus == NOT_FOUND && method == "PATCH" -> SendResult.PermanentFailure("Address gone")
        else -> failure.toSendResult()
    }

    private fun keyOf(wire: MyAddressWire): Pair<String, String>? = keyOf(wire.title, wire.url)

    private fun keyOf(title: String, url: String): Pair<String, String>? {
        val check = MyAddressDraft(title = title, url = url).check()
        return check.title?.let { t -> check.url?.let { u -> t to u } }
    }

    private companion object {
        const val NOT_FOUND = 404
        const val LIMIT_CODE = "ADDRESS_LIMIT_REACHED"
    }
}
