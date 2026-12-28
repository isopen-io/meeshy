package me.meeshy.sdk.kernel

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelRequest
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Test

/**
 * Le coffre sur le VRAI client (Retrofit + le socle d'intercepteurs), contre une passerelle simulée : le chemin
 * résolu, la requête ordonnée, l'en-tête de session, le corps binaire d'une part et un refus lu dans son corps.
 */
class RetrofitKernelTransportTest {

    private val server = MockWebServer().apply { start() }
    private val config = MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x")
    private val service = KernelService(RetrofitKernelTransport(MeeshyApi.create(config, InMemoryTokenStore()) {}))

    @After
    fun tearDown() = server.shutdown()

    @Test
    fun `une part part en octets bruts, sous la session du coffre, au chemin de l'élément`() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"data":{}}"""))
        val part = ByteArray(4096) { (it % 251).toByte() }

        service.uploadPart("it42", 3, part, session = "ks")

        val recorded = server.takeRequest()
        assertThat(recorded.method).isEqualTo("PUT")
        assertThat(recorded.path).isEqualTo("/api/v1/me/kernel/items/it42/parts/3")
        assertThat(recorded.getHeader("X-Kernel-Session")).isEqualTo("ks")
        assertThat(recorded.getHeader("Content-Type")).startsWith("application/octet-stream")
        assertThat(recorded.body.readByteArray()).isEqualTo(part)
    }

    @Test
    fun `la page des éléments garde l'ordre de sa requête et rend le curseur suivant`() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"data":[],"pagination":{"nextCursor":"c2"}}"""))

        val page = service.items(KernelCategory.VIDEO, cursor = "c1", session = "ks")

        assertThat(server.takeRequest().path).isEqualTo("/api/v1/me/kernel/items?category=VIDEO&limit=60&cursor=c1")
        assertThat(page.nextCursor).isEqualTo("c2")
    }

    @Test
    fun `sans session de coffre, aucun en-tête de session ne part`() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"data":{"state":"NONE"}}"""))

        service.status()

        assertThat(server.takeRequest().getHeader("X-Kernel-Session")).isNull()
    }

    @Test
    fun `chaque verbe du coffre dit que cette version lit les ajouts sans code`() = runTest {
        repeat(4) { server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"data":{"state":"NONE"}}""")) }

        service.status()
        service.commitItem("it42", session = "ks")
        service.uploadPart("it42", 0, ByteArray(1), session = "ks")
        service.deleteItem("it42", session = "ks")

        val sent = List(4) { server.takeRequest() }
        assertThat(sent.map { it.method }).containsExactly("GET", "POST", "PUT", "DELETE").inOrder()
        assertThat(sent.map { it.getHeader("X-Kernel-Deposits") }.toSet()).containsExactly("1")
    }

    @Test
    fun `l'ajout sans code part sous son jeton, et jamais sous une session du coffre`() = runTest {
        repeat(2) { server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"data":{}}""")) }
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"data":{"id":"it42","state":"DEPOSITED"}}"""))

        service.uploadDepositPart("it42", 0, ByteArray(3), token = "jeton")
        service.abandonDeposit("it42", token = "jeton")
        service.commitDeposit("it42", token = "jeton")

        val sent = List(3) { server.takeRequest() }
        assertThat(sent.map { "${it.method} ${it.path}" }).containsExactly(
            "PUT /api/v1/me/kernel/deposits/it42/parts/0", "DELETE /api/v1/me/kernel/deposits/it42", "POST /api/v1/me/kernel/deposits/it42/commit",
        ).inOrder()
        assertThat(sent.map { it.getHeader("X-Kernel-Deposit") }.toSet()).containsExactly("jeton")
        assertThat(sent.mapNotNull { it.getHeader("X-Kernel-Session") }).isEmpty()
    }

    @Test
    fun `un refus est lu dans le corps de l'erreur`() = runTest {
        server.enqueue(
            MockResponse().setResponseCode(423)
                .setBody("""{"success":false,"error":"LOCKED","code":"KERNEL_LOCKED","lockedUntil":"2026-12-14T10:00:00.000Z","consecutiveFailures":3}"""),
        )

        val error = runCatching { service.status() }.exceptionOrNull()

        assertThat(error).isInstanceOf(KernelServiceError.Locked::class.java)
        error as KernelServiceError.Locked
        assertThat(error.until).isEqualTo("2026-12-14T10:00:00.000Z")
        assertThat(error.failures).isEqualTo(3)
    }

    /** #26665 — le client partagé rejoue un 503 après 5 s au moins ; la vérification d'un code, elle, suit le délai servi. */
    @Test
    fun `une panne pendant la vérification d'un code refait la même demande, sans le rejeu du client`() = runTest {
        val pauses = mutableListOf<Long>()
        val verifying = KernelService(RetrofitKernelTransport(MeeshyApi.create(config, InMemoryTokenStore()) {}), replayPause = { pauses += it })
        repeat(2) { server.enqueue(MockResponse().setResponseCode(503).setHeader("Retry-After", "2").setBody("""{"success":false,"code":"KERNEL_UNAVAILABLE"}""")) }
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"data":{"sessionToken":"ks","expiresAt":"2026-12-28T11:00:00.000Z","epoch":1}}"""))

        val grant = verifying.unlockFinish("essai", "preuve", session = "ks")

        assertThat(grant.sessionToken).isEqualTo("ks")
        assertThat(pauses).containsExactly(2_000L, 2_000L).inOrder()
        val sent = List(3) { server.takeRequest() }
        assertThat(sent.map { "${it.method} ${it.path}" }.toSet()).containsExactly("POST /api/v1/me/kernel/unlock/finish")
        assertThat(sent.map { it.body.readUtf8() }.toSet()).containsExactly("""{"loginId":"essai","finishLoginRequest":"preuve"}""")
    }

    @Test
    fun `une part se télécharge en octets, sans détour par une chaîne`() = runTest {
        val sealed = ByteArray(2048) { (255 - it % 256).toByte() }
        server.enqueue(MockResponse().setResponseCode(200).setBody(okio.Buffer().write(sealed)))

        val bytes = service.downloadPart("it42", 0, session = "ks")

        assertThat(bytes).isEqualTo(sealed)
        assertThat(server.takeRequest().method).isEqualTo("GET")
    }

    /** #24587 : sans l'en-tête `Date`, une pause se jugerait à l'horloge de l'appareil. */
    @Test
    fun `la réponse rend la date que le serveur a servie`() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setHeader("Date", "Fri, 25 Dec 2026 10:00:00 GMT").setBody("{}"))
        val transport = RetrofitKernelTransport(MeeshyApi.create(config, InMemoryTokenStore()) {})

        assertThat(transport.send(KernelRequest("GET", "me/kernel")).date).isEqualTo("Fri, 25 Dec 2026 10:00:00 GMT")
    }
}
