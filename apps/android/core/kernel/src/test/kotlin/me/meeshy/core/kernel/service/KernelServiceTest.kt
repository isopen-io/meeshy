package me.meeshy.core.kernel.service

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.core.kernel.screen.KernelCodeKind
import org.junit.Test

class KernelServiceTest {

    private class FakeTransport(private val respond: (KernelRequest) -> KernelResponse) : KernelTransport {
        val requests = mutableListOf<KernelRequest>()
        override suspend fun send(request: KernelRequest): KernelResponse = respond(request).also { requests += request }
    }

    private fun ok(json: String) = KernelResponse(200, json.encodeToByteArray())
    private fun refusal(status: Int, json: String) = KernelResponse(status, json.encodeToByteArray())

    private suspend fun refusalOf(status: Int, json: String): KernelServiceError? =
        runCatching { KernelService(FakeTransport { refusal(status, json) }).status() }.exceptionOrNull() as? KernelServiceError

    @Test
    fun `l'etat du coffre se lit dans l'enveloppe`() = runTest {
        val transport = FakeTransport {
            ok("""{"success":true,"data":{"state":"ACTIVE","vaultId":"v1","epoch":3,"consecutiveFailures":1,"categories":[{"category":"IMAGE","mode":"INHERITED","itemCount":4}],"inconnu":true}}""")
        }
        val status = KernelService(transport).status()

        assertThat(status.state).isEqualTo(KernelStatus.State.ACTIVE)
        assertThat(status.epoch).isEqualTo(3)
        assertThat(status.categories?.single()?.category).isEqualTo(KernelCategory.IMAGE)
        assertThat(transport.requests.single().method).isEqualTo("GET")
        assertThat(transport.requests.single().path).isEqualTo("me/kernel")
    }

    @Test
    fun `le jeton du coffre voyage a part, et la fin d'ouverture porte son corps`() = runTest {
        val transport = FakeTransport {
            ok("""{"success":true,"data":{"sessionToken":"ks","expiresAt":"2026-12-13T10:00:00.000Z","epoch":2,"wrappedMasterKey":"w","categories":[{"category":"VIDEO","mode":"OWN_CODE","wrappedKey":null}]}}""")
        }
        val grant = KernelService(transport).unlockFinish(loginId = "l1", finishLoginRequest = "f", session = "outer")
        val request = transport.requests.single()
        val body = Json.parseToJsonElement(request.json!!).jsonObject

        assertThat(grant.sessionToken).isEqualTo("ks")
        assertThat(grant.categories?.single()?.mode).isEqualTo(KernelCategoryMode.OWN_CODE)
        assertThat(request.session).isEqualTo("outer")
        assertThat(request.path).isEqualTo("me/kernel/unlock/finish")
        assertThat(body.getValue("loginId").jsonPrimitive.content).isEqualTo("l1")
    }

    @Test
    fun `la creation renvoie l'epoque servie, et n'en invente pas`() = runTest {
        suspend fun bodyFor(served: String) = FakeTransport { request ->
            if (request.path.endsWith("start")) ok("""{"success":true,"data":{"registrationResponse":"r"$served}}""")
            else ok("""{"success":true,"data":{"sessionToken":"ks","expiresAt":"2026-12-13T10:00:00.000Z","epoch":2}}""")
        }.let { transport ->
            val service = KernelService(transport)
            val started = service.setupStart("q")
            service.setupFinish(KernelSetupProposal("rec", "w", emptyList(), started.epoch), origin = null, proof = null)
            Json.parseToJsonElement(transport.requests.last().json!!).jsonObject
        }

        assertThat(bodyFor(""","epoch":2""").getValue("epoch").jsonPrimitive.content).isEqualTo("2")
        assertThat(bodyFor("").containsKey("epoch")).isFalse()
    }

    @Test
    fun `la forme du code du coffre se lit, et une valeur inconnue ne vaut rien`() = runTest {
        suspend fun kind(served: String) = KernelService(FakeTransport { ok("""{"success":true,"data":{"state":"ACTIVE"$served}}""") }).status().codeKind

        assertThat(kind(""","codeKind":"digits"""")).isEqualTo(KernelCodeKind.DIGITS)
        assertThat(kind(""","codeKind":"alphanumeric"""")).isEqualTo(KernelCodeKind.ALPHANUMERIC)
        assertThat(kind(""","codeKind":"pattern"""")).isNull()
        assertThat(kind("")).isNull()
    }

    @Test
    fun `la forme declaree part avec le code du coffre, et rien ne part sans elle`() = runTest {
        suspend fun sent(call: suspend (KernelService) -> Unit): String? {
            val transport = FakeTransport { ok("""{"success":true,"data":{"state":"ACTIVE","sessionToken":"ks","expiresAt":"2026-12-13T10:00:00.000Z","epoch":2}}""") }
            call(KernelService(transport))
            return Json.parseToJsonElement(transport.requests.single().json!!).jsonObject["codeKind"]?.jsonPrimitive?.content
        }

        assertThat(sent { it.setupFinish(KernelSetupProposal("rec", "w", emptyList(), 1, KernelCodeKind.ALPHANUMERIC), null, null) }).isEqualTo("alphanumeric")
        assertThat(sent { it.codeFinish("VAULT", KernelCategoryMode.INHERITED, "rec", "w", "ks", null, null, KernelCodeKind.DIGITS) }).isEqualTo("digits")
        assertThat(sent { it.codeFinish("IMAGE", KernelCategoryMode.OWN_CODE, "rec", "w", "ks", null, null) }).isNull()
    }

    @Test
    fun `la position part avec l'essai, et rien ne part sans elle`() = runTest {
        suspend fun sent(call: suspend (KernelService) -> Unit): KernelRequest {
            val transport = FakeTransport { ok("""{"success":true,"data":{"state":"ACTIVE","sessionToken":"ks","expiresAt":"2026-12-13T10:00:00.000Z","epoch":2}}""") }
            call(KernelService(transport))
            return transport.requests.single()
        }
        fun position(request: KernelRequest) = Json.parseToJsonElement(request.json!!).jsonObject["position"]?.toString()
        val here = KernelAlertPosition(48.1, 2.3, 12.0)

        assertThat(position(sent { it.unlockFinish("l", "f", null, here) })).isEqualTo("""{"latitude":48.1,"longitude":2.3,"accuracy":12.0}""")
        assertThat(position(sent { it.unlockAbort("l", here) })).isEqualTo("""{"latitude":48.1,"longitude":2.3,"accuracy":12.0}""")
        assertThat(position(sent { it.unlockAbort("l") })).isNull()
        assertThat(here.toString()).doesNotContain("48")

        val setting = sent { it.setAlertPosition(true, "ks") }
        assertThat(listOf(setting.method, setting.path, setting.session, setting.json)).containsExactly("PUT", "me/kernel/alert-position", "ks", """{"enabled":true}""").inOrder()
    }

    @Test
    fun `une passerelle sans essai laisse poser le code, une panne passagere non`() = runTest {
        suspend fun trial(response: KernelResponse) = KernelService(FakeTransport { response }).codeTrial("VAULT", KernelCategoryMode.INHERITED, "rec", "w", "q", "ks")

        assertThat(trial(refusal(404, """{"statusCode":404,"error":"Not Found","message":"Route POST:/api/v1/me/kernel/code/trial not found"}"""))).isNull()
        assertThat(runCatching { trial(refusal(503, """{"code":"KERNEL_UNAVAILABLE"}""")) }.exceptionOrNull()).isEqualTo(KernelServiceError.Unavailable)
        assertThat(trial(ok("""{"success":true,"data":{"wrappedKey":"w","loginResponse":"r","trialToken":"t","expiresAt":"2026-12-25T10:00:00.000Z"}}""")))
            .isEqualTo(KernelCodeTrial("w", "r", "t"))
    }

    @Test
    fun `une part part en octets bruts sous son rang`() = runTest {
        val transport = FakeTransport { ok("""{"success":true,"data":{}}""") }
        KernelService(transport).uploadPart(itemId = "it", index = 3, bytes = byteArrayOf(1, 2), session = "ks")
        val request = transport.requests.single()

        assertThat(request.method).isEqualTo("PUT")
        assertThat(request.path).isEqualTo("me/kernel/items/it/parts/3")
        assertThat(request.raw).isEqualTo(byteArrayOf(1, 2))
        assertThat(request.json).isNull()
    }

    @Test
    fun `une page d'elements garde son curseur`() = runTest {
        val transport = FakeTransport {
            ok("""{"success":true,"data":[{"id":"a","clientItemId":"c","category":"IMAGE","cipherSize":30,"partCount":1,"encryptedManifest":"m","wrappedDek":"d","createdAt":"2026-12-13T10:00:00.000Z"}],"pagination":{"nextCursor":"n2"}}""")
        }
        val page = KernelService(transport).items(KernelCategory.IMAGE, cursor = "n1", session = "ks")

        assertThat(page.items.single().clientItemId).isEqualTo("c")
        assertThat(page.nextCursor).isEqualTo("n2")
        assertThat(transport.requests.single().query).containsExactly("category" to "IMAGE", "limit" to "60", "cursor" to "n1").inOrder()
    }

    @Test
    fun `le journal se demande en entier, et une ligne sans type se lit`() = runTest {
        val transport = FakeTransport {
            ok("""{"success":true,"data":[{"kind":"KERNEL_UNLOCK_INTERRUPTED","success":false,"at":"2026-12-23T10:00:00.000Z"},{"success":false,"at":"2026-12-23T09:00:00.000Z"}]}""")
        }
        val rows = KernelService(transport).attempts(session = "ks")

        assertThat(rows.map { it.kind }).containsExactly("KERNEL_UNLOCK_INTERRUPTED", null).inOrder()
        assertThat(transport.requests.single().query).containsExactly("all" to "1")
    }

    @Test
    fun `un depot deja valide est reconnu`() = runTest {
        val transport = FakeTransport { ok("""{"success":true,"data":{"id":"x","state":"COMMITTED"}}""") }
        val created = KernelService(transport).createItem("c", KernelCategory.DOCUMENT, "m", "d", cipherSize = 10, partCount = 1, session = "ks")

        assertThat(created).isEqualTo(KernelService.CreatedItem(id = "x", isCommitted = true))
    }

    @Test
    fun `un code faux rend l'echelle d'echecs servie`() = runTest {
        val error = refusalOf(403, """{"success":false,"code":"KERNEL_WRONG_CODE","consecutiveFailures":3,"lockedUntil":"2026-12-13T11:00:00.000Z","destroyed":false,"attemptsBeforeNextConsequence":2,"nextFailureDestroys":false}""")

        assertThat(error).isEqualTo(
            KernelServiceError.WrongCode(KernelUnlockFailure(3, "2026-12-13T11:00:00.000Z", false, 2, false)),
        )
    }

    @Test
    fun `chaque refus a son nom, dans l'ordre d'iOS`() = runTest {
        assertThat(refusalOf(401, """{"code":"KERNEL_LOCKED"}""")).isEqualTo(KernelServiceError.AccountSessionExpired)
        assertThat(refusalOf(503, "{}")).isEqualTo(KernelServiceError.Unavailable)
        assertThat(refusalOf(404, """{"code":"KERNEL_NO_VAULT"}""")).isEqualTo(KernelServiceError.NoVault)
        assertThat(refusalOf(409, """{"code":"KERNEL_VAULT_EXISTS"}""")).isEqualTo(KernelServiceError.AlreadyExists)
        assertThat(refusalOf(410, "{}")).isEqualTo(KernelServiceError.Destroyed)
        assertThat(refusalOf(423, """{"consecutiveFailures":5}""")).isEqualTo(KernelServiceError.Locked(until = null, failures = 5))
        assertThat(refusalOf(409, """{"code":"KERNEL_ATTEMPT_IN_PROGRESS"}""")).isEqualTo(KernelServiceError.AttemptInProgress(interrupted = false))
        assertThat(refusalOf(409, """{"code":"KERNEL_ATTEMPT_IN_PROGRESS","reason":"interrupted"}""")).isEqualTo(KernelServiceError.AttemptInProgress(interrupted = true))
        assertThat(refusalOf(409, """{"code":"KERNEL_ATTEMPT_IN_PROGRESS","reason":"interrupted","retryAt":"2026-12-13T11:00:00.000Z"}"""))
            .isEqualTo(KernelServiceError.AttemptInProgress(interrupted = true, until = "2026-12-13T11:00:00.000Z"))
        assertThat(refusalOf(403, """{"code":"KERNEL_SESSION_REQUIRED"}""")).isEqualTo(KernelServiceError.SessionRequired)
        assertThat(refusalOf(403, """{"code":"INVALID_PASSWORD"}""")).isEqualTo(KernelServiceError.InvalidPassword)
        assertThat(refusalOf(400, """{"code":"PASSWORD_REQUIRED"}""")).isEqualTo(KernelServiceError.InvalidPassword)
        assertThat(refusalOf(409, """{"code":"PASSWORD_NOT_SET"}""")).isEqualTo(KernelServiceError.PasswordNotSet)
        val limited = """{"code":"RATE_LIMIT_EXCEEDED","retryAfter":1200}"""
        assertThat(refusalOf(429, """{"code":"KERNEL_TOO_MANY_CODE_CHANGES"}""")).isEqualTo(KernelServiceError.TooManyCodeChanges)
        assertThat(refusalOf(429, limited)).isEqualTo(KernelServiceError.Server(429))
        val erasing = KernelService(FakeTransport { refusal(429, limited) })
        assertThat(runCatching { erasing.destroy("p") }.exceptionOrNull()).isEqualTo(KernelServiceError.TooManyAttempts)
        assertThat(runCatching { erasing.confirmDestroy("t", "p") }.exceptionOrNull()).isEqualTo(KernelServiceError.TooManyAttempts)
        assertThat(refusalOf(503, """{"code":"KERNEL_DESTROY_UNAVAILABLE"}""")).isEqualTo(KernelServiceError.Server(503))
        assertThat(refusalOf(400, """{"code":"BAD"}""")).isEqualTo(KernelServiceError.Invalid("BAD"))
        assertThat(refusalOf(500, "pas du json")).isEqualTo(KernelServiceError.Server(500))
    }

    @Test
    fun `une route absente de la passerelle rend le Kernel indisponible`() = runTest {
        assertThat(refusalOf(404, """{"message":"Route GET:/api/v1/me/kernel not found","error":"Not Found","statusCode":404}"""))
            .isEqualTo(KernelServiceError.Unavailable)
    }

    @Test
    fun `l'abandon d'une ouverture rend toujours une erreur typee`() = runTest {
        val error = KernelService(FakeTransport { refusal(423, """{"code":"KERNEL_LOCKED","consecutiveFailures":3}""") }).unlockAbort("l1")

        assertThat(error).isEqualTo(KernelServiceError.Locked(until = null, failures = 3))
    }

    @Test
    fun `chaque route du service est une route du manifeste`() {
        assertThat(KernelRoute.entries.map { it.template }).containsAtLeast(
            "me/kernel", "me/kernel/items/{id}/parts/{n}", "me/kernel/unlock/abort", "me/media-library",
        )
    }
}
