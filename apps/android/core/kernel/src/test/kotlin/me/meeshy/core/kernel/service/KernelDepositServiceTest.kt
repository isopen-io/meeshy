package me.meeshy.core.kernel.service

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelProblem
import org.junit.Test

/** Le fil de l'ajout sans code (#25158, § 6.3 et 6.4) : ce que l'appareil lit, et ce qu'il envoie. */
class KernelDepositServiceTest {

    private class Recorder(private val status: Int = 200, private val body: String) : KernelTransport {
        lateinit var request: KernelRequest
        val sent: JsonObject get() = Json.parseToJsonElement(checkNotNull(request.json)).jsonObject
        override suspend fun send(request: KernelRequest) = KernelResponse(status, body.encodeToByteArray()).also { this.request = request }
    }

    private fun ok(data: String) = Recorder(body = """{"success":true,"data":$data}""")

    @Test
    fun `l'etat et l'accord portent le bloc des depots, absent d'une passerelle ancienne`() = runTest {
        val status = KernelService(ok("""{"state":"ACTIVE","deposit":{"available":true,"requiresCode":false,"settingVersion":2,"unconverted":3,"folders":[{"folder":"IMAGE","keyId":"k"}]}}""")).status()
        assertThat(status.deposit).isEqualTo(KernelDepositStatus(available = true, requiresCode = false, settingVersion = 2, unconverted = 3, folders = listOf(KernelDepositStatus.Folder("IMAGE", "k"))))
        assertThat(KernelService(ok("""{"state":"ACTIVE"}""")).status().deposit).isNull()

        val grant = KernelService(
            ok("""{"sessionToken":"s","expiresAt":"2999-01-01T00:00:00Z","epoch":3,"deposit":{"vaultId":"v","epoch":3,"requiresCode":true,"settingSeal":null,"settingVersion":0,"keys":[{"folder":"KEPT","keyId":"k","publicKey":"p","sealedPrivateKey":"x"}]}}"""),
        ).unlockFinish("l", "f", null)
        assertThat(grant.deposit).isEqualTo(KernelDepositGrant("v", 3, requiresCode = true, settingSeal = null, settingVersion = 0, keys = listOf(KernelDepositPair("KEPT", "k", "p", "x"))))
    }

    @Test
    fun `une ligne deposee se lit sans enveloppe, ou convertie`() = runTest {
        val row = """"id":"i","clientItemId":"c","category":"IMAGE","cipherSize":29,"partCount":1,"encryptedManifest":"m","createdAt":"d""""
        val page = KernelService(
            ok("""[{$row,"origin":"deposit","depositSeal":"s","depositKeyId":"k","unreadable":true},{$row,"origin":"deposit","wrappedDek":"w"},{$row,"wrappedDek":"w"}]"""),
        ).items(KernelCategory.IMAGE, null, "s")

        assertThat(page.items.map { it.isDeposit }).containsExactly(true, true, false).inOrder()
        assertThat(page.items[0].depositSeal).isEqualTo("s")
        assertThat(page.items[0].depositKeyId).isEqualTo("k")
        assertThat(page.items[0].unreadable).isTrue()
        assertThat(page.items[0].wrappedDek).isEmpty()
        assertThat(page.items[1].depositSeal).isNull()
    }

    @Test
    fun `un element depose est garde, il n'y a rien a envoyer`() = runTest {
        suspend fun committed(state: String) = KernelService(ok("""{"id":"i","state":"$state","partCount":1,"wrappedDek":""}""")).let {
            it.createItem("c", KernelCategory.IMAGE, "m", "w", 29, 1, "s").isCommitted to it.createKeptItem(KernelKeptDeposit("c", "m", "w", 29, 1), "s").isCommitted
        }
        assertThat(committed("DEPOSITED")).isEqualTo(true to true)
        assertThat(committed("COMMITTED")).isEqualTo(true to true)
        assertThat(committed("PENDING")).isEqualTo(false to false)
    }

    @Test
    fun `la paire d'un dossier se pose sous session, et la reponse est celle de la base`() = runTest {
        val wire = ok("""{"folder":"IMAGE","keyId":"k","publicKey":"p","sealedPrivateKey":"x","created":false}""")
        val pair = KernelService(wire).postDepositKey("IMAGE", "mine", "sealed", "s")

        assertThat(pair).isEqualTo(KernelDepositPair("IMAGE", "k", "p", "x"))
        assertThat(wire.request.method to wire.request.path).isEqualTo("POST" to "me/kernel/deposit-keys")
        assertThat(wire.request.session).isEqualTo("s")
        assertThat(wire.sent.keys).containsExactly("folder", "publicKey", "sealedPrivateKey")
    }

    @Test
    fun `le reglage part avec son sceau, et un conflit rend le reglage courant`() = runTest {
        val wire = ok("""{"requiresCode":true,"settingSeal":"seal","settingVersion":4}""")
        val reply = KernelService(wire).putDepositSetting(requiresCode = true, settingSeal = "seal", version = 4, session = "s", origin = "o")
        assertThat(reply).isEqualTo(KernelDepositSettingReply(requiresCode = true, settingSeal = "seal", settingVersion = 4))
        assertThat(wire.request.method to wire.request.path).isEqualTo("PUT" to "me/kernel/deposit-setting")
        assertThat(wire.sent.keys).containsExactly("requiresCode", "settingSeal", "version", "origin")

        val conflict = Recorder(409, """{"success":false,"error":"x","code":"KERNEL_DEPOSIT_SETTING_CONFLICT","requiresCode":false,"settingSeal":"other","settingVersion":7}""")
        val error = runCatching { KernelService(conflict).putDepositSetting(true, "seal", 4, "s", "o") }.exceptionOrNull()
        assertThat(error).isEqualTo(KernelServiceError.DepositSettingConflict(KernelDepositSettingReply(false, "other", 7)))
    }

    @Test
    fun `les depots non convertis se lisent par cent, se convertissent et se retirent`() = runTest {
        val listing = ok("""[{"id":"i","folder":"KEPT","clientItemId":"c","depositSeal":"s","depositKeyId":"k","unreadable":false}]""")
        assertThat(KernelService(listing).unconvertedDeposits(after = "i0", session = "s"))
            .containsExactly(KernelUnconvertedDeposit("i", "KEPT", "c", "s", "k", unreadable = false))
        assertThat(listing.request.path).isEqualTo("me/kernel/deposits/unconverted")
        assertThat(listing.request.query).containsExactly("limit" to "100", "after" to "i0").inOrder()

        val converting = ok("""{"converted":["i"],"already":[]}""")
        KernelService(converting).convertDeposits(listOf(KernelDepositConversion("i", "w")), listOf("j"), "s")
        assertThat(converting.request.path).isEqualTo("me/kernel/deposits/convert")
        assertThat(converting.sent.getValue("items").jsonArray.single().jsonObject.mapValues { it.value.jsonPrimitive.content }).isEqualTo(mapOf("id" to "i", "wrappedDek" to "w"))
        assertThat(converting.sent.getValue("unreadable").jsonArray.single().jsonPrimitive.content).isEqualTo("j")

        val discarding = ok("""{"discarded":["j"]}""")
        assertThat(KernelService(discarding).discardDeposits(listOf("j", "k"), "s")).containsExactly("j")
        assertThat(discarding.request.path).isEqualTo("me/kernel/deposits/discard")
        assertThat(discarding.sent.keys).containsExactly("ids")
    }

    @Test
    fun `l'ajout sans code part sous son jeton, jamais sous une session du Kernel`() = runTest {
        val sealed = KernelSealedDeposit("c", "IMAGE", 1, "k", "seal", "m", 29, 1)
        val started = ok("""{"id":"i","state":"PENDING","partCount":1,"depositToken":"t","depositExpiresAt":"2999-01-01T00:00:00Z"}""")
        val reply = KernelService(started).startDeposit(sealed)
        assertThat(reply.id to reply.token).isEqualTo("i" to "t")
        assertThat(started.request.method to started.request.path).isEqualTo("POST" to "me/kernel/deposits")
        assertThat(started.sent.keys).containsExactly("clientItemId", "folder", "epoch", "keyId", "depositSeal", "encryptedManifest", "cipherSize", "partCount")

        val part = ok("{}")
        KernelService(part).uploadDepositPart("i", 2, byteArrayOf(1), "t")
        val commit = ok("""{"id":"i","state":"DEPOSITED"}""")
        KernelService(commit).commitDeposit("i", "t")
        val gone = ok("""{"deleted":true}""")
        KernelService(gone).abandonDeposit("i", "t")

        val requests = listOf(started, part, commit, gone).map { it.request }
        assertThat(requests.map { "${it.method} ${it.path}" }).containsExactly(
            "POST me/kernel/deposits", "PUT me/kernel/deposits/i/parts/2", "POST me/kernel/deposits/i/commit", "DELETE me/kernel/deposits/i",
        ).inOrder()
        assertThat(requests.map { it.deposit }).containsExactly(null, "t", "t", "t").inOrder()
        assertThat(requests.mapNotNull { it.session }).isEmpty()
    }

    @Test
    fun `sans jeton, l'element est deja garde, en attente sans jeton, la reponse ne vaut rien`() = runTest {
        val sealed = KernelSealedDeposit("c", "IMAGE", 1, "k", "seal", "m", 29, 1)
        assertThat(KernelService(ok("""{"id":"i","state":"DEPOSITED","partCount":1}""")).startDeposit(sealed).token).isNull()
        assertThat(KernelService(ok("""{"id":"i","state":"COMMITTED","partCount":1}""")).startDeposit(sealed).token).isNull()
        assertThat(runCatching { KernelService(ok("""{"id":"i","state":"PENDING","partCount":1}""")).startDeposit(sealed) }.isFailure).isTrue()
        assertThat(runCatching { KernelService(ok("""{"id":"i","state":"PENDING"}""")).commitDeposit("i", "t") }.isFailure).isTrue()
    }

    @Test
    fun `les deux refus propres a l'ajout sans code ont leur nom`() = runTest {
        suspend fun refused(code: String) = runCatching {
            KernelService(Recorder(403, """{"success":false,"error":"x","code":"$code"}""")).commitDeposit("i", "t")
        }.exceptionOrNull()
        assertThat(refused("KERNEL_DEPOSIT_CODE_REQUIRED")).isEqualTo(KernelServiceError.DepositCodeRequired)
        assertThat(refused("KERNEL_DEPOSIT_TOKEN_INVALID")).isEqualTo(KernelServiceError.DepositTokenInvalid)
    }

    @Test
    fun `un Kernel plein se dit plein, sans redemander le code`() = runTest {
        val full = Recorder(409, """{"success":false,"error":"x","code":"KERNEL_QUOTA_EXCEEDED"}""")
        val error = runCatching { KernelService(full).createItem("c", KernelCategory.IMAGE, "m", "w", 29, 1, "s") }.exceptionOrNull()!!
        assertThat(error).isEqualTo(KernelServiceError.VaultFull)
        assertThat(KernelPhases.problem(error)).isEqualTo(KernelProblem.FULL)
    }
}
