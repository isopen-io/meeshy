package me.meeshy.core.kernel.service

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.hasOwnCode
import me.meeshy.core.kernel.vault.separates
import org.junit.Test

class KernelKeptServiceTest {
    private class FakeTransport(private val status: Int = 200, private val body: String) : KernelTransport {
        lateinit var request: KernelRequest
        override suspend fun send(request: KernelRequest): KernelResponse {
            this.request = request
            return KernelResponse(status, body.encodeToByteArray())
        }
        fun sent(key: String) = Json.parseToJsonElement(request.json!!).jsonObject.getValue(key).jsonPrimitive.content
    }

    @Test
    fun `l'etat dit les dossiers, y compris un dossier inconnu, et une ancienne passerelle n'en dit aucun`() = runTest {
        val served = KernelService(FakeTransport(body = """{"data":{"state":"ACTIVE","categories":[],"folders":[{"folder":"KEPT","ready":true,"itemCount":3},{"folder":"NEXT","ready":false,"itemCount":0}]}}""")).status()
        assertThat(served.folders?.map { it.folder }).containsExactly("KEPT", "NEXT").inOrder()
        assertThat(KernelService(FakeTransport(body = """{"data":{"state":"ACTIVE","categories":[]}}""")).status().folders).isNull()
    }

    @Test
    fun `la passerelle dit ce qu'elle sait garder sans Kernel comme apres sa destruction`() = runTest {
        listOf("NONE", "ACTIVE", "DESTROYED").forEach { state ->
            val served = KernelService(FakeTransport(body = """{"data":{"state":"$state","supportedFolders":["KEPT","NEXT"]}}""")).status()
            assertThat(served.supportedFolders).containsExactly("KEPT", "NEXT").inOrder()
        }
        assertThat(KernelService(FakeTransport(body = """{"data":{"state":"NONE"}}""")).status().supportedFolders).isNull()
    }

    @Test
    fun `la cle du dossier se pose et rend celle qui est en place`() = runTest {
        val transport = FakeTransport(body = """{"data":{"folder":"KEPT","wrappedKey":"autre"}}""")
        assertThat(KernelService(transport).ensureKeptFolder("mienne", "ks")).isEqualTo("autre")
        assertThat(transport.request.path).isEqualTo("me/kernel/folders")
        assertThat(transport.request.session).isEqualTo("ks")
        assertThat(transport.sent("folder")).isEqualTo("KEPT")
        assertThat(transport.sent("wrappedKey")).isEqualTo("mienne")
    }

    @Test
    fun `un genre a part dit son mode, meme inconnu`() = runTest {
        fun status(mode: String) = """{"data":{"state":"ACTIVE","categories":[],"supportedFolders":["KEPT","KEPT_MESSAGE"],"folders":[{"folder":"KEPT_MESSAGE","ready":true,"itemCount":2,"mode":"$mode"}]}}"""
        val served = listOf("OWN_CODE", "INHERITED", "AUTRE").map { KernelService(FakeTransport(body = status(it))).status() }
        assertThat(served.map { it.hasOwnCode(KernelSeparateFolder.MESSAGES) }).containsExactly(true, false, false).inOrder()
        assertThat(served.first().separates(KernelSeparateFolder.MESSAGES)).isTrue()
        assertThat(served.first().separates(KernelSeparateFolder.PUBLICATIONS)).isFalse()
    }

    @Test
    fun `la cle d'un dossier a part se pose, et rien ne revient s'il a deja son code`() = runTest {
        val transport = FakeTransport(body = """{"data":{"folder":"KEPT_POST","wrappedKey":null}}""")
        assertThat(KernelService(transport).ensureSeparateFolder("KEPT_POST", "mienne", "ks")).isNull()
        assertThat(transport.request.path).isEqualTo("me/kernel/folders")
        assertThat(transport.sent("folder")).isEqualTo("KEPT_POST")
        val placed = FakeTransport(body = """{"data":{"folder":"KEPT_POST","wrappedKey":"tenue"}}""")
        assertThat(KernelService(placed).ensureSeparateFolder("KEPT_POST", "mienne", "ks")).isEqualTo("tenue")
    }

    @Test
    fun `un rangement nomme les deux dossiers et rend ce qui y est`() = runTest {
        val transport = FakeTransport(body = """{"data":{"moved":["i1"],"already":["i2"]}}""")
        val ids = KernelService(transport).moveKeptItems(listOf(KernelKeptMove("i1", "d1"), KernelKeptMove("i2", "d2")), "KEPT", "KEPT_POST", "ks")
        assertThat(ids).containsExactly("i1", "i2").inOrder()
        assertThat(transport.request.method).isEqualTo("POST")
        assertThat(transport.request.path).isEqualTo("me/kernel/items/move")
        assertThat(transport.request.session).isEqualTo("ks")
        assertThat(Json.parseToJsonElement(transport.request.json!!)).isEqualTo(
            Json.parseToJsonElement("""{"from":"KEPT","to":"KEPT_POST","items":[{"id":"i1","wrappedDek":"d1"},{"id":"i2","wrappedDek":"d2"}]}"""),
        )
    }

    @Test
    fun `un depot nomme le dossier et rend l'enveloppe que la passerelle tient`() = runTest {
        val transport = FakeTransport(body = """{"data":{"id":"i1","state":"PENDING","partCount":1,"wrappedDek":"tenue"}}""")
        val created = KernelService(transport).createKeptItem(KernelKeptDeposit("C1", "m", "d", 4_124, 1), "ks")
        assertThat(created).isEqualTo(KernelKeptCreated("i1", isCommitted = false, wrappedDek = "tenue"))
        assertThat(transport.sent("category")).isEqualTo("KEPT")
        assertThat(transport.sent("cipherSize")).isEqualTo("4124")
    }

    @Test
    fun `une page se demande par dossier et porte sa suite`() = runTest {
        val row = """{"id":"i1","clientItemId":"C1","category":"KEPT","cipherSize":4124,"partCount":1,"encryptedManifest":"m","wrappedDek":"d","createdAt":"2026-12-23T10:00:00.000Z"}"""
        val transport = FakeTransport(body = """{"data":[$row],"pagination":{"nextCursor":"i1"}}""")
        val page = KernelService(transport).keptItems("i9", "ks")
        assertThat(page.items.single().id).isEqualTo("i1")
        assertThat(page.nextCursor).isEqualTo("i1")
        assertThat(transport.request.query).containsAtLeast("category" to "KEPT", "cursor" to "i9")
    }

    @Test
    fun `la raison d'un refus se lit a la racine du corps`() = runTest {
        val transport = FakeTransport(400, """{"success":false,"error":"INVALID_INPUT","code":"KERNEL_INVALID_INPUT","reason":"not-found"}""")
        val refusal = runCatching { KernelService(transport).keptItem("i1", "ks") }.exceptionOrNull()
        assertThat(refusal).isEqualTo(KernelServiceError.Invalid("KERNEL_INVALID_INPUT", "not-found"))
    }
}
