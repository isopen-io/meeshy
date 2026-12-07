package me.meeshy.sdk.profile

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.profile.MyAddressBody
import me.meeshy.sdk.model.profile.MyAddressDeleted
import me.meeshy.sdk.model.profile.MyAddressDraft
import me.meeshy.sdk.model.profile.MyAddressOrderBody
import me.meeshy.sdk.model.profile.MyAddressWire
import me.meeshy.sdk.model.profile.MyAddressesPayload
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MyAddressesApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.outbox.SendResult
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

/** Le rejeu par l'outbox d'une écriture de « Mes adresses » : ce que la passerelle répond VRAIMENT, et la création rejouée. */
class MyAddressReplayTest {

    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }

    private class Served(var rows: () -> List<MyAddressWire>) : MyAddressesApi {
        var reads = 0
        override suspend fun list(): ApiResponse<MyAddressesPayload> {
            reads += 1
            return ApiResponse(success = true, data = MyAddressesPayload(rows()))
        }
        override suspend fun create(body: MyAddressBody): ApiResponse<MyAddressWire> = error("le rejeu passe par l'envoi générique")
        override suspend fun update(id: String, body: MyAddressBody): ApiResponse<MyAddressWire> = error("idem")
        override suspend fun delete(id: String): ApiResponse<MyAddressDeleted> = error("idem")
        override suspend fun reorder(body: MyAddressOrderBody): ApiResponse<MyAddressesPayload> = error("idem")
    }

    private val body: MyAddressBody = MyAddressBody.of(MyAddressDraft(title = "Ma musique", url = "soundcloud.com/aissa"))!!

    private fun bodyJson(): JsonObject = json.encodeToJsonElement(MyAddressBody.serializer(), body) as JsonObject

    private fun wire(id: String, title: String = body.title, url: String = body.url) =
        MyAddressWire(id = id, title = title, url = url, glyph = "music", position = 0, isShown = true, circle = "PUBLIC")

    private fun http(status: Int, envelope: String): suspend () -> NetworkResult<JsonElement> = {
        apiCall<JsonElement> { throw HttpException(Response.error<Any>(status, envelope.toResponseBody())) }
    }

    private class Sender(private val answer: suspend () -> NetworkResult<JsonElement>) {
        var sent = 0
        suspend fun send(): NetworkResult<JsonElement> {
            sent += 1
            return answer()
        }
    }

    private val accepted: suspend () -> NetworkResult<JsonElement> = { NetworkResult.Success(JsonNull) }

    @Test
    fun `seules les ecritures d'adresses sont rejouees par lui`() {
        val replay = MyAddressReplay(Served { emptyList() }, json)

        assertThat(replay.handles("users/me/addresses")).isTrue()
        assertThat(replay.handles("users/me/addresses/a")).isTrue()
        assertThat(replay.handles("users/me/addresses/order")).isTrue()
        assertThat(replay.handles("users/me/addressesX")).isFalse()
        assertThat(replay.handles("me/preferences/application")).isFalse()
    }

    @Test
    fun `une creation que le serveur a deja posee, sa reponse perdue, n'est pas recreee`() = runTest {
        val replay = MyAddressReplay(Served { listOf(wire("a", title = "Site", url = "https://aissandiaye.studio"), wire("posee")) }, json)
        val sender = Sender(accepted)

        val result = replay.replay("POST", "users/me/addresses", bodyJson(), sender::send)

        assertThat(result).isEqualTo(SendResult.Success)
        assertThat(sender.sent).isEqualTo(0)
    }

    @Test
    fun `une creation absente de la liste servie part au serveur`() = runTest {
        val replay = MyAddressReplay(Served { listOf(wire("a", title = "Ma musique", url = "https://autre.example")) }, json)
        val sender = Sender(accepted)

        assertThat(replay.replay("POST", "users/me/addresses", bodyJson(), sender::send)).isEqualTo(SendResult.Success)
        assertThat(sender.sent).isEqualTo(1)
    }

    @Test
    fun `sans liste lisible la creation ne part pas et se reessaiera`() = runTest {
        val served = object : MyAddressesApi by Served({ emptyList() }) {
            override suspend fun list(): ApiResponse<MyAddressesPayload> = throw IOException("offline")
        }
        val replay = MyAddressReplay(served, json)
        val sender = Sender(accepted)

        val result = replay.replay("POST", "users/me/addresses", bodyJson(), sender::send)

        assertThat(result).isAnyOf(SendResult.TransientFailure, SendResult.TransportFailure)
        assertThat(sender.sent).isEqualTo(0)
    }

    @Test
    fun `la limite de douze atteinte au rejeu est definitive et se dit a l'ecran`() = runTest {
        val replay = MyAddressReplay(Served { emptyList() }, json)
        val seen = mutableListOf<MyAddressRefusal>()
        val job = launch { replay.refused.collect { seen += it } }
        runCurrent()

        val result = replay.replay(
            "POST", "users/me/addresses", bodyJson(),
            Sender(http(409, """{"success":false,"error":"Too many addresses","code":"ADDRESS_LIMIT_REACHED"}"""))::send,
        )
        runCurrent()
        job.cancel()

        assertThat(result).isInstanceOf(SendResult.PermanentFailure::class.java)
        assertThat(seen).containsExactly(MyAddressRefusal.LIMIT_REACHED)
    }

    @Test
    fun `une suppression rejouee d'une adresse deja partie est un succes, au 404 sans code de la passerelle`() = runTest {
        val replay = MyAddressReplay(Served { emptyList() }, json)

        val result = replay.replay(
            "DELETE", "users/me/addresses/a", JsonObject(emptyMap()),
            Sender(http(404, """{"success":false,"error":"Address not found"}"""))::send,
        )

        assertThat(result).isEqualTo(SendResult.Success)
    }

    @Test
    fun `une modification rejouee d'une adresse disparue est abandonnee, pas rejouee`() = runTest {
        val replay = MyAddressReplay(Served { emptyList() }, json)

        val result = replay.replay(
            "PATCH", "users/me/addresses/a", bodyJson(),
            Sender(http(404, """{"success":false,"error":"Address not found"}"""))::send,
        )

        assertThat(result).isInstanceOf(SendResult.PermanentFailure::class.java)
    }

    @Test
    fun `un 5xx au rejeu se reessaie`() = runTest {
        val replay = MyAddressReplay(Served { emptyList() }, json)

        val result = replay.replay("PUT", "users/me/addresses/order", JsonObject(emptyMap()), Sender(http(503, "{}"))::send)

        assertThat(result).isEqualTo(SendResult.TransientFailure)
    }
}
