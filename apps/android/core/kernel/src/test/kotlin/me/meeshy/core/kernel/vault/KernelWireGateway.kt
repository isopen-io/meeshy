package me.meeshy.core.kernel.vault

import java.io.IOException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.deposit.KernelDepositBox
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.deposit.KernelDepositVault
import me.meeshy.core.kernel.service.KernelDepositPair
import me.meeshy.core.kernel.service.KernelRequest
import me.meeshy.core.kernel.service.KernelResponse
import me.meeshy.core.kernel.service.KernelTransport

/**
 * La passerelle du Kernel en mémoire, au niveau du FIL : le vrai [me.meeshy.core.kernel.service.KernelService] lui parle,
 * et [tape] garde chaque requête telle qu'elle est partie — méthode, chemin, session, clés du corps dans leur ordre.
 */
internal class KernelWireGateway : KernelTransport {
    val tape = mutableListOf<String>()

    data class Item(
        val id: String,
        val folder: String,
        val clientItemId: String,
        val cipherSize: Long,
        val partCount: Int,
        val encryptedManifest: String,
        var wrappedDek: String?,
        val createdAt: String,
        var state: String = "PENDING",
        val depositSeal: String? = null,
        val depositKeyId: String? = null,
        var unreadable: Boolean = false,
    ) {
        val isConverted: Boolean get() = wrappedDek != null
    }

    /** Une passerelle qui sert l'ajout sans code (#25158) ; sans lui, elle n'en dit rien, comme une plus ancienne. */
    class Deposits {
        var available = true
        var requiresCode = false
        var settingSeal: String? = null
        var settingVersion = 0
        val pairs = mutableMapOf<String, KernelDepositPair>()
        /** Le coffre que l'accord nomme ; une passerelle malveillante peut en nommer un autre. */
        var vaultId = VAULT_ID
        var epoch = EPOCH
        var beforeKeyIsStored: () -> Unit = {}
        /** Le jeton de chaque ajout sans code en cours. */
        val tokens = mutableMapOf<String, String>()
    }

    private class Refused(val status: Int, val body: JsonObject) : Exception()

    val items = mutableListOf<Item>()
    val parts = mutableMapOf<Pair<String, Int>, ByteArray>()
    val records = mutableMapOf<String, String>()
    val wrappedKeys = mutableMapOf<String, String>()
    val ownCodes = mutableSetOf<String>()
    var wrappedMasterKey: String? = null
    var uploadsToDrop = 0
    /** Les validations gardées dont la réponse se perd. */
    var commitAnswersToDrop = 0
    private var served = 0
    var deposits: Deposits? = null
    /** Les codes `HTTP code` que la prochaine requête de ce chemin reçoit. */
    val refusals = mutableMapOf<String, Pair<Int, String>>()

    /** Joué pendant qu'une page d'éléments, déjà lue côté passerelle, est encore en vol. */
    var whileListing: suspend () -> Unit = {}

    /** Une requête partie attend ici sa réponse ; lever, c'est une coupure. */
    var beforeAnswer: suspend (KernelRequest) -> Unit = {}

    var lastOrigin: String? = null
        private set

    private val sessions = mutableMapOf<String, String>()
    private val logins = mutableMapOf<String, String>()
    private val opened = mutableMapOf<String, MutableSet<String>>()

    override suspend fun send(request: KernelRequest): KernelResponse {
        val body = request.json?.let { Json.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
        tape += line(request, body)
        beforeAnswer(request)
        return try {
            refusals.remove(request.path)?.let { (status, code) -> refuse(status, code) }
            answer(request, body).also { if (request.path == "me/kernel/items" && request.method == "GET") whileListing() }
        } catch (refused: Refused) {
            KernelResponse(refused.status, refused.body.toString().encodeToByteArray())
        }
    }

    private fun line(request: KernelRequest, body: JsonObject): String = listOfNotNull(
        "${request.method} ${request.path}",
        request.query.takeIf { it.isNotEmpty() }?.joinToString("&", prefix = "?") { (name, value) -> "$name=$value" },
        "session".takeIf { request.session != null },
        "jeton".takeIf { request.deposit != null },
        request.json?.let { body.keys.joinToString(",", "{", "}") },
        request.raw?.let { "<octets>" },
    ).joinToString(" ")

    private fun answer(request: KernelRequest, body: JsonObject): KernelResponse {
        val path = request.path.removePrefix("me/kernel").trim('/').split('/')
        return when ("${request.method} ${path.first()}") {
            "GET " -> ok(status())
            "POST setup" -> ok(when (path[1]) { "start" -> buildJsonObject { put("registrationResponse", "r"); put("epoch", EPOCH) }; "trial" -> tried(body, body.text("wrappedMasterKey")); else -> found(body) })
            "POST unlock" -> ok(if (path[1] == "start") started(body) else granted(logins.getValue(body.text("loginId")), request.session))
            "POST lock" -> ok(JsonObject(emptyMap())).also { sessions.remove(request.session); opened.remove(request.session) }
            "POST code" -> ok(when (path[1]) { "start" -> buildJsonObject { put("registrationResponse", "r") }; "trial" -> tried(body, body.text("wrappedKey")); else -> recoded(body) })
            "POST folders" -> ok(buildJsonObject { put("wrappedKey", wrappedKeys.getOrPut(body.text("folder")) { body.text("wrappedKey") }) })
            "GET items" -> items(request, path)
            "POST items" -> ok(if (path.size == 1) created(body) else committed(path[1]))
            "PUT items" -> uploaded(path[1], path[3].toInt(), request)
            "DELETE items" -> if (items.removeAll { it.id == path[1] }) ok(JsonObject(emptyMap())) else refuse(400, "INVALID_INPUT", "not-found")
            "POST deposit-keys" -> ok(posted(body))
            "PUT deposit-setting" -> ok(set(body))
            "GET deposits" -> envelope { put("data", JsonArray(unconverted(request).map(::sealedRow))) }
            "POST deposits" -> ok(
                when (path.getOrNull(1)) {
                    null -> deposited(body)
                    "convert" -> converted(body)
                    "discard" -> discarded(body)
                    else -> validated(path[1], request)
                },
            )
            "PUT deposits" -> uploaded(leased(path[1], request).id, path[3].toInt(), request)
            "DELETE deposits" -> ok(JsonObject(emptyMap())).also { items.remove(leased(path[1], request)) }
            else -> error("route inattendue : ${request.method} ${request.path}")
        }
    }

    private fun status(): JsonObject = buildJsonObject {
        put("state", if (wrappedMasterKey == null) "NONE" else "ACTIVE")
        put("supportedFolders", JsonArray(listOf(JsonPrimitive("KEPT"))))
        if (wrappedMasterKey == null) return@buildJsonObject
        put("vaultId", VAULT_ID)
        put("epoch", EPOCH)
        put("ready", true)
        put("categories", array(CATEGORIES) { folder ->
            put("category", folder)
            put("mode", if (folder in ownCodes) "OWN_CODE" else "INHERITED")
            put("itemCount", kept(folder).size)
        })
        put("folders", array(listOf("KEPT")) { folder ->
            put("folder", folder)
            put("ready", folder in wrappedKeys)
            put("itemCount", kept(folder).size)
        })
        deposits?.let { served ->
            put("deposit", buildJsonObject {
                put("available", served.available)
                put("requiresCode", served.requiresCode)
                put("settingVersion", served.settingVersion)
                put("unconverted", items.count { it.depositSeal != null && !it.isConverted && !it.unreadable })
                put("folders", array(served.pairs.keys.toList()) { folder -> put("folder", folder); put("keyId", served.pairs.getValue(folder).keyId) })
            })
        }
    }

    private fun found(body: JsonObject): JsonObject {
        records["VAULT"] = body.text("registrationRecord")
        wrappedMasterKey = body.text("wrappedMasterKey")
        body.getValue("categories").jsonArray.forEach { wrappedKeys[it.jsonObject.text("category")] = it.jsonObject.text("wrappedKey") }
        return granted("VAULT", session = null)
    }

    /** L'ouverture d'essai (#26067) : ce qui est reçu revient tel quel, et rien n'est posé. */
    private fun tried(body: JsonObject, wrappedKey: String): JsonObject = buildJsonObject {
        put("wrappedKey", wrappedKey)
        put("loginResponse", body.text("registrationRecord"))
        put("trialToken", "essai")
        body["categories"]?.let { put("categories", it) }
    }

    private fun started(body: JsonObject): JsonObject = buildJsonObject {
        val login = "login${logins.size}"
        logins[login] = body.text("target")
        put("loginId", login)
        put("loginResponse", records.getValue(body.text("target")))
        put("expiresAt", FAR)
    }

    private fun granted(target: String, session: String?): JsonObject = buildJsonObject {
        val token = session ?: "s${sessions.size}".also { sessions[it] = target }
        if (target != "VAULT") opened.getOrPut(token) { mutableSetOf() } += target
        put("sessionToken", token)
        put("expiresAt", FAR)
        put("epoch", EPOCH)
        put("target", target)
        if (target == "VAULT") put("wrappedMasterKey", wrappedMasterKey)
        put("categories", array(CATEGORIES.filter { target == "VAULT" || it == target }) { folder ->
            put("category", folder)
            put("mode", if (folder in ownCodes) "OWN_CODE" else "INHERITED")
            put("wrappedKey", wrappedKeys[folder].takeIf { target == folder || folder !in ownCodes }?.let(::JsonPrimitive) ?: JsonNull)
        })
        if (target == "VAULT") put("folders", array(listOf("KEPT").filter { it in wrappedKeys }) { folder ->
            put("folder", folder)
            put("wrappedKey", wrappedKeys.getValue(folder))
        })
        deposits?.let { served -> put("deposit", grantedDeposits(served, target)) }
    }

    private fun grantedDeposits(served: Deposits, target: String): JsonObject = buildJsonObject {
        put("vaultId", served.vaultId)
        put("epoch", served.epoch)
        put("requiresCode", served.requiresCode)
        put("settingSeal", served.settingSeal?.let(::JsonPrimitive) ?: JsonNull)
        put("settingVersion", served.settingVersion)
        val folders = served.pairs.keys.filter { if (target == "VAULT") it !in ownCodes else it == target }
        put("keys", JsonArray(folders.map { pair(served.pairs.getValue(it)) }))
    }

    private fun pair(pair: KernelDepositPair): JsonObject = Json.encodeToJsonElement(KernelDepositPair.serializer(), pair).jsonObject

    private fun posted(body: JsonObject): JsonObject {
        val served = checkNotNull(deposits)
        served.beforeKeyIsStored()
        return pair(
            served.pairs.getOrPut(body.text("folder")) {
                val publicKey = body.text("publicKey")
                KernelDepositPair(body.text("folder"), KernelDepositKeyScope.keyId(KernelBase64Url.decode(publicKey)!!), publicKey, body.text("sealedPrivateKey"))
            },
        )
    }

    private fun set(body: JsonObject): JsonObject {
        val served = checkNotNull(deposits)
        if (body.text("version").toInt() != served.settingVersion + 1) {
            throw Refused(409, JsonObject(setting(served) + mapOf("success" to JsonPrimitive(false), "code" to JsonPrimitive("KERNEL_DEPOSIT_SETTING_CONFLICT"))))
        }
        lastOrigin = body.text("origin")
        served.requiresCode = body.text("requiresCode").toBoolean()
        served.settingSeal = body.text("settingSeal")
        served.settingVersion += 1
        return setting(served)
    }

    private fun setting(served: Deposits): JsonObject = buildJsonObject {
        put("requiresCode", served.requiresCode)
        put("settingSeal", served.settingSeal?.let(::JsonPrimitive) ?: JsonNull)
        put("settingVersion", served.settingVersion)
    }

    private fun unconverted(request: KernelRequest): List<Item> {
        val query = request.query.toMap()
        return items.filter { it.depositSeal != null && !it.isConverted }
            .filter { it.folder !in ownCodes || it.folder in opened[request.session].orEmpty() }
            .filter { query["after"] == null || it.id > query.getValue("after") }
            .take(query.getValue("limit").toInt())
    }

    private fun converted(body: JsonObject): JsonObject {
        body.getValue("items").jsonArray.map { it.jsonObject }.forEach { sent ->
            items.first { it.id == sent.text("id") && it.depositSeal != null }.takeUnless { it.isConverted }?.wrappedDek = sent.text("wrappedDek")
        }
        body.getValue("unreadable").jsonArray.map { it.jsonPrimitive.content }.forEach { id -> items.first { it.id == id }.unreadable = true }
        return buildJsonObject { put("converted", JsonArray(emptyList())); put("already", JsonArray(emptyList())) }
    }

    private fun discarded(body: JsonObject): JsonObject {
        val gone = body.getValue("ids").jsonArray.map { it.jsonPrimitive.content }
            .filter { id -> items.any { it.id == id && it.unreadable && !it.isConverted } }
        items.removeAll { it.id in gone }
        return buildJsonObject { put("discarded", JsonArray(gone.map(::JsonPrimitive))) }
    }

    private fun refuse(status: Int, code: String, reason: String? = null): Nothing =
        throw Refused(status, buildJsonObject { put("success", false); put("code", code); reason?.let { put("reason", it) } })

    /** La route C : même sceau, même élément, jeton neuf ; une ligne posée avec le code ne se touche pas. */
    private fun deposited(body: JsonObject): JsonObject {
        val served = deposits ?: refuse(503, "KERNEL_UNAVAILABLE")
        if (served.requiresCode) refuse(403, "KERNEL_DEPOSIT_CODE_REQUIRED")
        if (served.pairs[body.text("folder")]?.keyId != body.text("keyId")) refuse(409, "KERNEL_DEPOSIT_KEY_MISMATCH")
        val known = items.firstOrNull { it.clientItemId == body.text("clientItemId") }
        if (known != null && known.state != "PENDING") return buildJsonObject { put("id", known.id); put("state", known.state); put("partCount", known.partCount) }
        if (known != null && known.depositSeal != body.text("depositSeal")) refuse(409, "KERNEL_DEPOSIT_IN_PROGRESS")
        val item = known ?: Item(
            id = nextId(), folder = body.text("folder"), clientItemId = body.text("clientItemId"),
            cipherSize = body.text("cipherSize").toLong(), partCount = body.text("partCount").toInt(),
            encryptedManifest = body.text("encryptedManifest"), wrappedDek = null, createdAt = createdAt(),
            depositSeal = body.text("depositSeal"), depositKeyId = body.text("keyId"),
        ).also { items += it }
        val token = "j${served.tokens.size}-${tape.size}"
        served.tokens[item.id] = token
        return buildJsonObject { put("id", item.id); put("state", item.state); put("partCount", item.partCount); put("depositToken", token); put("depositExpiresAt", FAR) }
    }

    private fun leased(id: String, request: KernelRequest): Item =
        items.firstOrNull { it.id == id && it.state == "PENDING" && request.deposit != null && deposits?.tokens?.get(id) == request.deposit }
            ?: refuse(403, "KERNEL_DEPOSIT_TOKEN_INVALID")

    private fun validated(id: String, request: KernelRequest): JsonObject {
        val item = leased(id, request)
        if ((0 until item.partCount).sumOf { parts[id to it]?.size?.toLong() ?: 0L } != item.cipherSize) refuse(400, "INVALID_INPUT", "size")
        item.state = "DEPOSITED"
        checkNotNull(deposits).tokens.remove(id)
        if (commitAnswersToDrop > 0) {
            commitAnswersToDrop -= 1
            throw IOException("coupure")
        }
        return buildJsonObject { put("id", id); put("state", item.state) }
    }

    private fun nextId(): String = "it${served++}"

    private fun createdAt(): String = "2026-12-24T10:%02d:00.000Z".format(items.size)

    private fun sealedRow(item: Item): JsonObject = buildJsonObject {
        put("id", item.id)
        put("folder", item.folder)
        put("clientItemId", item.clientItemId)
        put("depositSeal", item.depositSeal)
        put("depositKeyId", item.depositKeyId)
        put("unreadable", item.unreadable)
    }

    /** Un appareil sans code dépose [plain] : il ne connaît que la clé publique du dossier. Rend l'identifiant de l'élément. */
    fun deposit(folder: String, plain: ByteArray, name: String = "photo.jpg", manifestJson: String? = null, vaultId: String = VAULT_ID): String {
        val pair = checkNotNull(deposits).pairs.getValue(folder)
        val clientItemId = "DEPOT-${items.size}"
        val scope = KernelDepositKeyScope(KernelDepositVault(vaultId, EPOCH), folder, pair.keyId)
        val dek = KernelCrypto.randomKey()
        val source = KernelPlainSource.of(plain)
        val item = Item(
            id = nextId(), folder = folder, clientItemId = clientItemId,
            cipherSize = KernelCrypto.cipherSize(source.size), partCount = KernelCrypto.partCount(source.size),
            encryptedManifest = manifestJson?.let { KernelCrypto.sealManifestJson(it, dek) }
                ?: KernelCrypto.sealManifest(KernelManifest(name = name, mimeType = "image/jpeg", plainSize = source.size, addedAtEpochMillis = 1), dek),
            wrappedDek = null, createdAt = createdAt(), state = "DEPOSITED",
            depositSeal = KernelDepositBox.seal(dek, KernelBase64Url.decode(pair.publicKey)!!, scope.sealAad(clientItemId)),
            depositKeyId = pair.keyId,
        )
        items += item
        repeat(item.partCount) { parts[item.id to it] = KernelCrypto.sealPart(source, it, dek) }
        return item.id
    }

    private fun recoded(body: JsonObject): JsonObject {
        val target = body.text("target")
        body["registrationRecord"]?.let { records[target] = it.jsonPrimitive.content }
        if (target == "VAULT") wrappedMasterKey = body.text("wrappedKey") else wrappedKeys[target] = body.text("wrappedKey")
        if (body.text("mode") == "OWN_CODE") ownCodes += target else ownCodes -= target
        return status()
    }

    private fun items(request: KernelRequest, path: List<String>): KernelResponse = when (path.size) {
        1 -> {
            val folder = request.query.toMap().getValue("category")
            envelope { put("data", JsonArray(kept(folder).asReversed().map(::row))) }
        }
        2 -> ok(row(items.firstOrNull { it.id == path[1] } ?: refuse(400, "INVALID_INPUT", "not-found")))
        else -> KernelResponse(200, parts.getValue(path[1] to path[3].toInt()))
    }

    private fun created(body: JsonObject): JsonObject {
        val known = items.firstOrNull { it.clientItemId == body.text("clientItemId") }
            ?.takeUnless { pending -> (pending.state == "PENDING" && pending.depositSeal != null).also { if (it) items.remove(pending) } }
        val item = known ?: Item(
            id = nextId(), folder = body.text("category"), clientItemId = body.text("clientItemId"),
            cipherSize = body.text("cipherSize").toLong(), partCount = body.text("partCount").toInt(),
            encryptedManifest = body.text("encryptedManifest"), wrappedDek = body.text("wrappedDek"),
            createdAt = createdAt(),
        ).also { items += it }
        return buildJsonObject {
            put("id", item.id)
            put("state", item.state)
            item.wrappedDek?.let { put("wrappedDek", it) }
        }
    }

    private fun committed(id: String): JsonObject {
        val item = items.first { it.id == id }
        item.state = "COMMITTED"
        return buildJsonObject { put("id", id); put("state", item.state) }
    }

    private fun uploaded(id: String, index: Int, request: KernelRequest): KernelResponse {
        if (uploadsToDrop > 0) {
            uploadsToDrop -= 1
            throw IOException("coupure")
        }
        parts[id to index] = checkNotNull(request.raw)
        return ok(buildJsonObject { put("part", index) })
    }

    private fun row(item: Item): JsonObject = buildJsonObject {
        put("id", item.id)
        put("clientItemId", item.clientItemId)
        put("category", item.folder)
        put("cipherSize", item.cipherSize)
        put("partCount", item.partCount)
        put("encryptedManifest", item.encryptedManifest)
        if (item.depositSeal != null) put("origin", "deposit")
        if (item.depositSeal != null && !item.isConverted) {
            put("depositSeal", item.depositSeal)
            put("depositKeyId", item.depositKeyId)
            put("unreadable", item.unreadable)
        }
        item.wrappedDek?.let { put("wrappedDek", it) }
        put("createdAt", item.createdAt)
    }

    private fun kept(folder: String): List<Item> = items.filter { it.folder == folder && it.state != "PENDING" }

    private fun ok(data: JsonElement): KernelResponse = envelope { put("data", data) }

    private fun envelope(fill: JsonObjectBuilder.() -> Unit): KernelResponse =
        KernelResponse(200, buildJsonObject { put("success", true); fill() }.toString().encodeToByteArray())

    private fun array(names: List<String>, fill: JsonObjectBuilder.(String) -> Unit): JsonArray =
        JsonArray(names.map { name -> buildJsonObject { fill(name) } })

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    companion object {
        const val VAULT_ID = "0123456789abcdef01234567"
        const val EPOCH = 1
        const val FAR = "2999-01-01T00:00:00Z"
        val CATEGORIES = listOf("IMAGE", "VIDEO", "DOCUMENT", "AUDIO")
    }
}
