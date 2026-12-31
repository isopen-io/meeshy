package me.meeshy.core.kernel.service

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #26665 — une panne du serveur pendant la vérification d'un code refait la MÊME demande, et ne dit jamais que le code est faux. */
class KernelVerificationReplayTest {

    private val sent = mutableListOf<KernelRequest>()
    private val pauses = mutableListOf<Long>()

    /** Dans l'ordre ; la dernière réponse se répète. */
    private fun service(vararg answers: KernelResponse) = KernelService(
        KernelTransport { request -> answers[sent.size.coerceAtMost(answers.lastIndex)].also { sent += request } },
        replayPause = { pauses += it },
    )

    private fun answer(status: Int, body: String, retryAfter: String? = null) = KernelResponse(status, body.encodeToByteArray(), retryAfter = retryAfter)

    private suspend fun KernelService.finish(): KernelSessionGrant = unlockFinish("essai", "preuve", session = null)

    private suspend fun refusalOf(ask: suspend () -> Unit): Throwable? = runCatching { ask() }.exceptionOrNull()

    @Test
    fun `une courte panne refait la meme demande, au meme essai, apres le delai servi`() = runTest {
        val grant = service(OUTAGE, OUTAGE, OPENED).finish()

        assertThat(grant.sessionToken).isEqualTo("s")
        assertThat(sent).hasSize(3)
        assertThat(sent.map { it.path to it.json }.toSet()).hasSize(1)
        assertThat(sent.first().json).contains(""""loginId":"essai"""")
        assertThat(pauses).containsExactly(2_000L, 2_000L).inOrder()
    }

    @Test
    fun `une panne qui dure se dit apres trois demandes`() = runTest {
        val service = service(OUTAGE)

        assertThat(refusalOf { service.finish() }).isEqualTo(KernelServiceError.ServerSilent(2_000))
        assertThat(sent).hasSize(3)
    }

    /** La place rendue pendant la panne : l'essai n'existe plus, et rien ne dit que le code était faux. */
    @Test
    fun `un essai parti avec la panne se dit comme un silence, sans panne le refus reste le sien`() = runTest {
        val afterOutage = service(OUTAGE, NO_ATTEMPT)
        assertThat(refusalOf { afterOutage.finish() }).isEqualTo(KernelServiceError.ServerSilent(null))

        sent.clear()
        val straight = service(NO_ATTEMPT)
        assertThat(refusalOf { straight.finish() }).isEqualTo(KernelServiceError.Server(409))
    }

    @Test
    fun `un long delai ne s'attend pas`() = runTest {
        val service = service(answer(503, "{}", retryAfter = "60"))

        assertThat(refusalOf { service.finish() }).isEqualTo(KernelServiceError.ServerSilent(60_000))
        assertThat(sent).hasSize(1)
        assertThat(pauses).isEmpty()
    }

    @Test
    fun `un Kernel ferme ne donne pas de delai, et ne se redemande pas`() = runTest {
        for (delay in listOf(null, "bientôt", "-1", "Infinity", "NaN")) {
            sent.clear()
            val service = service(answer(503, """{"code":"KERNEL_UNAVAILABLE"}""", retryAfter = delay))

            assertWithMessage("$delay").that(refusalOf { service.finish() }).isEqualTo(KernelServiceError.Unavailable)
            assertThat(sent).hasSize(1)
        }
    }

    @Test
    fun `un code faux pas encore compte se declare a nouveau, et le compte est servi`() = runTest {
        val refusal = service(OUTAGE, WRONG).unlockAbort("essai")

        assertThat((refusal as KernelServiceError.WrongCode).failure.consecutiveFailures).isEqualTo(1)
        assertThat(sent.map { it.path to it.json }).containsExactly(
            "me/kernel/unlock/abort" to """{"loginId":"essai"}""", "me/kernel/unlock/abort" to """{"loginId":"essai"}""",
        )
    }

    @Test
    fun `une courte panne avant l'essai le redemande, une longue se dit`() = runTest {
        val started = answer(200, """{"success":true,"data":{"loginId":"essai","loginResponse":"r","expiresAt":"2026-12-27T10:02:00.000Z"}}""")
        assertThat(service(OUTAGE, started).unlockStart("VAULT", "q", session = null).loginId).isEqualTo("essai")
        assertThat(sent.map { it.json }.toSet()).hasSize(1)
        assertThat(pauses).containsExactly(2_000L)

        sent.clear()
        val silent = service(OUTAGE)
        assertThat(refusalOf { silent.unlockStart("VAULT", "q", session = null) }).isEqualTo(KernelServiceError.ServerSilent(2_000))
        assertThat(sent).hasSize(3)
    }

    /** Le client partagé rejoue déjà un 503 : ces demandes-là, le Kernel les refait seul. */
    @Test
    fun `seule la verification d'un code se refait elle-meme`() = runTest {
        val service = service(answer(503, "{}", retryAfter = "2"))

        assertThat(refusalOf { service.status() }).isEqualTo(KernelServiceError.Unavailable)
        assertThat(sent).hasSize(1)
        assertThat(sent.single().replaysItself).isFalse()

        sent.clear()
        refusalOf { service.finish() }
        refusalOf { service.unlockStart("VAULT", "q", session = null) }
        service.unlockAbort("essai")
        assertThat(sent.map { it.replaysItself }.toSet()).containsExactly(true)
    }

    private companion object {
        val OUTAGE = KernelResponse(503, """{"code":"KERNEL_UNAVAILABLE"}""".encodeToByteArray(), retryAfter = "2")
        val NO_ATTEMPT = KernelResponse(409, """{"code":"KERNEL_NO_ATTEMPT"}""".encodeToByteArray())
        val OPENED = KernelResponse(200, """{"success":true,"data":{"sessionToken":"s","expiresAt":"2026-12-27T11:00:00.000Z","epoch":1}}""".encodeToByteArray())
        val WRONG = KernelResponse(403, """{"code":"KERNEL_WRONG_CODE","consecutiveFailures":1,"attemptsBeforeNextConsequence":2}""".encodeToByteArray())
    }
}
