package me.meeshy.core.kernel.service

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/** #22782 — ce que l'app dit à la passerelle de son lancement, et une révocation manquée qui se dit. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelOpeningsTest {

    private var account: String? = "me"
    private val unrevoked = mutableListOf<Boolean>()
    private val announced = mutableListOf<Boolean?>()
    private var answer: suspend () -> KernelResponse = { GRANT }

    private val service = KernelService(
        transport = { request ->
            announced += Json.parseToJsonElement(request.json!!).jsonObject["firstSinceLaunch"]?.jsonPrimitive?.boolean
            answer()
        },
        account = { account },
        onUnrevoked = { unrevoked += it },
    )

    private suspend fun open(session: String? = null) = service.unlockFinish("l", "f", session)

    @Test
    fun `seule la premiere ouverture depuis le lancement le dit`() = runTest {
        open()
        open()
        assertThat(announced).containsExactly(true, null).inOrder()
    }

    @Test
    fun `un dossier ouvert sous une session n'est pas la premiere ouverture`() = runTest {
        open(session = "s")
        open()
        assertThat(announced).containsExactly(null, true).inOrder()
    }

    @Test
    fun `une ouverture echouee ou abandonnee laisse sa place a la suivante`() = runTest {
        answer = { throw IOException("hors ligne") }
        runCatching { open() }
        answer = { throw CancellationException("ecran parti") }
        runCatching { open() }
        answer = { GRANT }
        open()
        assertThat(announced).containsExactly(true, true, true).inOrder()
    }

    @Test
    fun `une premiere ouverture qui echoue ne rend pas sa place si une autre a abouti`() = runTest {
        val slow = CompletableDeferred<KernelResponse>()
        answer = { slow.await() }
        val first = launch { runCatching { open() } }
        runCurrent()
        answer = { GRANT }
        open()

        slow.completeExceptionally(IOException("coupure"))
        first.join()
        open()

        assertThat(announced).containsExactly(true, null, null).inOrder()
    }

    @Test
    fun `chaque compte a sa premiere ouverture`() = runTest {
        open()
        account = "autre"
        open()
        account = "me"
        open()
        assertThat(announced).containsExactly(true, true, null).inOrder()
    }

    @Test
    fun `une creation compte comme ouverture, sans le dire`() = runTest {
        service.setupFinish(KernelSetupProposal("r", "m", emptyList(), 1), origin = null, proof = null)
        open()
        assertThat(announced).containsExactly(null, null)
    }

    @Test
    fun `une revocation qui n'arrive pas se dit, une session deja eteinte non`() = runTest {
        service.lock("s")
        answer = { refusal(403, "KERNEL_SESSION_REQUIRED") }
        service.lock("s")
        assertThat(unrevoked).isEmpty()

        answer = { refusal(500, "INTERNAL") }
        service.lock("s")
        answer = { throw IOException("hors ligne") }
        service.lock("s")
        assertThat(unrevoked).containsExactly(true, false).inOrder()
    }

    private companion object {
        val GRANT = KernelResponse(200, """{"success":true,"data":{"sessionToken":"s","expiresAt":"2026-12-25T10:15:00.000Z","epoch":1}}""".encodeToByteArray())

        fun refusal(status: Int, code: String) = KernelResponse(status, """{"success":false,"error":"x","code":"$code"}""".encodeToByteArray())
    }
}
