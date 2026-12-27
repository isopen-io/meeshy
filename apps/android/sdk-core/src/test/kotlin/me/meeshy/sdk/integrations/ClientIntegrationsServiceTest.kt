package me.meeshy.sdk.integrations

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.integrations.ClientIntegrations
import org.junit.Test

class ClientIntegrationsServiceTest {
    private val open = ClientIntegrations.from(Json.parseToJsonElement("""{"klipy":{"key":"$KLIPY_KEY"}}""").jsonObject)

    private class Id : KlipyCustomerId {
        override fun stable() = "c-1"
    }

    @Test
    fun `les cles se lisent une fois par lancement, meme demandees ensemble`() = runTest {
        var reads = 0
        val service = ClientIntegrationsService({ reads++; open }, backgroundScope)
        val asked = List(3) { async { service.integrations().klipyKey } }
        assertThat(asked.map { it.await() }).containsExactly(KLIPY_KEY, KLIPY_KEY, KLIPY_KEY)
        service.integrations()
        assertThat(reads).isEqualTo(1)
    }

    @Test
    fun `une passerelle muette ferme les services sans rien memoriser`() = runTest {
        var answer: ClientIntegrations? = null
        val service = ClientIntegrationsService({ answer }, backgroundScope)
        assertThat(service.integrations().klipyKey).isNull()
        answer = open
        assertThat(service.integrations().klipyKey).isEqualTo(KLIPY_KEY)
    }

    @Test
    fun `un changement de compte oublie tout, reponse en vol comprise`() = runTest {
        val late = CompletableDeferred<ClientIntegrations?>()
        var reads = 0
        val service = ClientIntegrationsService({ if (reads++ == 0) late.await() else ClientIntegrations.NONE }, backgroundScope)
        val before = async { service.integrations() }
        runCurrent()
        service.clear()
        late.complete(open)
        before.await()
        assertThat(service.integrations().klipyKey).isNull()
        assertThat(reads).isEqualTo(2)
    }

    @Test
    fun `sans cle servie, KLIPY est absent`() = runTest {
        val wire = KlipyWire(klipyPage())
        val closed = ClientIntegrationsService({ ClientIntegrations.NONE }, backgroundScope)
        assertThat(KlipyAccess(closed, Id(), wire).client()).isNull()
        assertThat(KlipyAccess(ClientIntegrationsService({ open }, backgroundScope), Id(), wire).client()).isNotNull()
        assertThat(wire.sent).isEmpty()
    }
}
