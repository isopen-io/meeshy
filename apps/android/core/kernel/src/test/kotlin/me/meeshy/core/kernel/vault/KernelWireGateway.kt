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
    )

    private class Refused(val status: Int, val body: JsonObject) : Exception()

    val items = mutableListOf<Item>()
    val parts = mutableMapOf<Pair<String, Int>, ByteArray>()
    val records = mutableMapOf<String, String>()
    val wrappedKeys = mutableMapOf<String, String>()
    val ownCodes = mutableSetOf<String>()
    var wrappedMasterKey: String? = null
    var uploadsToDrop = 0

    private val sessions = mutableMapOf<String, String>()
    private val logins = mutableMapOf<String, String>()

    override suspend fun send(request: KernelRequest): KernelResponse {
        val body = request.json?.let { Json.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
        tape += line(request, body)
        return try {
            answer(request, body)
        } catch (refused: Refused) {
            KernelResponse(refused.status, refused.body.toString().encodeToByteArray())
        }
    }

    private fun line(request: KernelRequest, body: JsonObject): String = listOfNotNull(
        "${request.method} ${request.path}",
        request.query.takeIf { it.isNotEmpty() }?.joinToString("&", prefix = "?") { (name, value) -> "$name=$value" },
        "session".takeIf { request.session != null },
        request.json?.let { body.keys.joinToString(",", "{", "}") },
        request.raw?.let { "<octets>" },
    ).joinToString(" ")

    private fun answer(request: KernelRequest, body: JsonObject): KernelResponse {
        val path = request.path.removePrefix("me/kernel").trim('/').split('/')
        return when ("${request.method} ${path.first()}") {
            "GET " -> ok(status())
            "POST setup" -> ok(if (path[1] == "start") buildJsonObject { put("registrationResponse", "r"); put("epoch", EPOCH) } else found(body))
            "POST unlock" -> ok(if (path[1] == "start") started(body) else granted(logins.getValue(body.text("loginId")), request.session))
            "POST lock" -> ok(JsonObject(emptyMap())).also { sessions.remove(request.session) }
            "POST code" -> ok(if (path[1] == "start") buildJsonObject { put("registrationResponse", "r") } else recoded(body))
            "POST folders" -> ok(buildJsonObject { put("wrappedKey", wrappedKeys.getOrPut(body.text("folder")) { body.text("wrappedKey") }) })
            "GET items" -> items(request, path)
            "POST items" -> ok(if (path.size == 1) created(body) else committed(path[1]))
            "PUT items" -> uploaded(path[1], path[3].toInt(), request)
            "DELETE items" -> ok(JsonObject(emptyMap())).also { items.removeAll { it.id == path[1] } }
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
    }

    private fun found(body: JsonObject): JsonObject {
        records["VAULT"] = body.text("registrationRecord")
        wrappedMasterKey = body.text("wrappedMasterKey")
        body.getValue("categories").jsonArray.forEach { wrappedKeys[it.jsonObject.text("category")] = it.jsonObject.text("wrappedKey") }
        return granted("VAULT", session = null)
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
        2 -> ok(row(items.first { it.id == path[1] }))
        else -> KernelResponse(200, parts.getValue(path[1] to path[3].toInt()))
    }

    private fun created(body: JsonObject): JsonObject {
        val known = items.firstOrNull { it.clientItemId == body.text("clientItemId") }
        val item = known ?: Item(
            id = "it${items.size}", folder = body.text("category"), clientItemId = body.text("clientItemId"),
            cipherSize = body.text("cipherSize").toLong(), partCount = body.text("partCount").toInt(),
            encryptedManifest = body.text("encryptedManifest"), wrappedDek = body.text("wrappedDek"),
            createdAt = "2026-12-24T10:%02d:00.000Z".format(items.size),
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
