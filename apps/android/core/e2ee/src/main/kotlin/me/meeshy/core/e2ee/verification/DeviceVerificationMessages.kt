package me.meeshy.core.e2ee.verification

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull

/** Une génération d'appareil, telle que le relais l'adresse et la pose (`relayedFrom`, `answeredBy`). */
public data class DeviceGenerationRef(val deviceId: Int, val registrationId: Int) {
    public companion object {
        /** La génération servie, dans les bornes d'`E2EEDevice` (place 1…127, `registrationId` 1…16383), ou `null`. */
        public fun decodeOrNull(element: JsonElement?): DeviceGenerationRef? {
            val o = element as? JsonObject ?: return null
            val device = (o["deviceId"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull ?: return null
            val registration = (o["registrationId"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull ?: return null
            return DeviceGenerationRef(device, registration).takeIf { device in 1..127 && registration in 1..16383 }
        }
    }
}

/** Un identifiant que le relais sert et relit (`id`, `ids`, `after`) : ObjectId en minuscules. */
internal val RELAY_OBJECT_ID: Regex = Regex("^[0-9a-f]{24}$")

public enum class DeviceVerificationMethod(public val wire: String) {
    EMOJI("emoji"),
    DECIMAL("decimal"),
    ;

    public companion object {
        public fun of(wire: String): DeviceVerificationMethod? = entries.firstOrNull { it.wire == wire }
    }
}

public enum class DeviceVerificationCancelReason(public val wire: String) {
    USER_DENIED("user-denied"),
    USER_MISMATCH("user-mismatch"),
    COMMITMENT_MISMATCH("commitment-mismatch"),
    KEY_MISMATCH("key-mismatch"),
    TIMEOUT("timeout"),
    ACCEPTED_ELSEWHERE("accepted-elsewhere"),
    SUPERSEDED("superseded"),
    UNEXPECTED_MESSAGE("unexpected-message"),
    UNSUPPORTED("unsupported"),
    LIMIT("limit"),
    ;

    public companion object {
        public fun of(wire: String): DeviceVerificationCancelReason? = entries.firstOrNull { it.wire == wire }
    }
}

/**
 * Les cinq messages de comparaison (spec 2026-11-17 § 4.8), miroir des schémas de `e2ee-device-trust.ts`. Publics par
 * construction : le relais les sert en clair entre deux appareils du MÊME compte. Les champs binaires restent leur base64
 * CANONIQUE : le relais ne corrige jamais, et les octets que deux appareils comparent sont ceux du message.
 */
public sealed class DeviceVerificationMessage(public val type: String) {
    public abstract val tx: String

    public data class Request(
        override val tx: String,
        val from: VerificationDescriptor,
        val commitment: String,
        val methods: List<DeviceVerificationMethod>,
    ) : DeviceVerificationMessage("request")

    public data class Accept(
        override val tx: String,
        val from: VerificationDescriptor,
        val nonce: String,
        val method: DeviceVerificationMethod,
    ) : DeviceVerificationMessage("accept")

    public data class Reveal(override val tx: String, val nonce: String) : DeviceVerificationMessage("reveal")

    public data class MethodSwitch(override val tx: String, val method: DeviceVerificationMethod) : DeviceVerificationMessage("method")

    public data class Cancel(override val tx: String, val reason: DeviceVerificationCancelReason) : DeviceVerificationMessage("cancel")
}

public object DeviceVerificationMessages {
    public const val VERSION: Int = 1
    public const val MAX_BYTES: Int = 2048

    private val DESCRIPTOR_KEYS = setOf("userId", "deviceId", "registrationId", "identityKey", "platform", "label")

    private fun JsonObject.exactKeys(required: Set<String>, optional: Set<String> = emptySet()): Boolean =
        keys.containsAll(required) && (keys - required - optional).isEmpty()

    private fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonElement?.integer(): Int? = (this as? JsonPrimitive)?.takeIf { !it.isString && this !is JsonNull }?.intOrNull

    private fun bytes(element: JsonElement?, size: Int): String? = element.string()?.takeIf { CanonicalBase64.decode(it, size) != null }

    private fun descriptor(element: JsonElement?): VerificationDescriptor? {
        val o = element as? JsonObject ?: return null
        if (!o.exactKeys(DESCRIPTOR_KEYS - "label", setOf("label"))) return null
        val label = o["label"]?.let { it.string() ?: return null }
        val d = VerificationDescriptor(
            userId = o["userId"].string() ?: return null,
            deviceId = o["deviceId"].integer() ?: return null,
            registrationId = o["registrationId"].integer() ?: return null,
            identityKey = o["identityKey"].string() ?: return null,
            platform = o["platform"].string() ?: return null,
            label = label,
        )
        return d.takeIf { DeviceDescriptorCodec.problem(it) == null }
    }

    /** Le message, ou `null` s'il ne passe pas les schémas du relais : version, clés exactes, canonique, 2 Kio. */
    public fun decode(element: JsonElement): DeviceVerificationMessage? {
        val o = element as? JsonObject ?: return null
        if (o["v"].integer() != VERSION) return null
        val tx = bytes(o["tx"], DeviceVerificationSas.TX_BYTES) ?: return null
        val base = setOf("v", "type", "tx")
        val message: DeviceVerificationMessage = when (o["type"].string()) {
            "request" -> {
                if (!o.exactKeys(base + setOf("from", "commitment", "methods"))) return null
                val methods = (o["methods"] as? JsonArray)?.map { DeviceVerificationMethod.of(it.string() ?: return null) ?: return null } ?: return null
                if (methods.isEmpty() || methods.toSet().size != methods.size) return null
                DeviceVerificationMessage.Request(tx, descriptor(o["from"]) ?: return null, bytes(o["commitment"], DeviceVerificationSas.COMMITMENT_BYTES) ?: return null, methods)
            }
            "accept" -> {
                if (!o.exactKeys(base + setOf("from", "nonce", "method"))) return null
                DeviceVerificationMessage.Accept(tx, descriptor(o["from"]) ?: return null, bytes(o["nonce"], DeviceVerificationSas.NONCE_BYTES) ?: return null, DeviceVerificationMethod.of(o["method"].string() ?: return null) ?: return null)
            }
            "reveal" -> {
                if (!o.exactKeys(base + "nonce")) return null
                DeviceVerificationMessage.Reveal(tx, bytes(o["nonce"], DeviceVerificationSas.NONCE_BYTES) ?: return null)
            }
            "method" -> {
                if (!o.exactKeys(base + "method")) return null
                DeviceVerificationMessage.MethodSwitch(tx, DeviceVerificationMethod.of(o["method"].string() ?: return null) ?: return null)
            }
            "cancel" -> {
                if (!o.exactKeys(base + "reason")) return null
                DeviceVerificationMessage.Cancel(tx, DeviceVerificationCancelReason.of(o["reason"].string() ?: return null) ?: return null)
            }
            else -> return null
        }
        return message.takeIf { encode(it).toString().toByteArray(Charsets.UTF_8).size <= MAX_BYTES }
    }

    private fun encodeDescriptor(d: VerificationDescriptor): JsonObject = buildJsonObject {
        put("userId", JsonPrimitive(d.userId))
        put("identityKey", JsonPrimitive(d.identityKey))
        put("deviceId", JsonPrimitive(d.deviceId))
        put("registrationId", JsonPrimitive(d.registrationId))
        put("platform", JsonPrimitive(d.platform))
        d.label?.let { put("label", JsonPrimitive(it)) }
    }

    public fun encode(message: DeviceVerificationMessage): JsonObject = buildJsonObject {
        put("v", JsonPrimitive(VERSION))
        put("type", JsonPrimitive(message.type))
        put("tx", JsonPrimitive(message.tx))
        when (message) {
            is DeviceVerificationMessage.Request -> {
                put("from", encodeDescriptor(message.from))
                put("commitment", JsonPrimitive(message.commitment))
                put("methods", JsonArray(message.methods.map { JsonPrimitive(it.wire) }))
            }
            is DeviceVerificationMessage.Accept -> {
                put("from", encodeDescriptor(message.from))
                put("nonce", JsonPrimitive(message.nonce))
                put("method", JsonPrimitive(message.method.wire))
            }
            is DeviceVerificationMessage.Reveal -> put("nonce", JsonPrimitive(message.nonce))
            is DeviceVerificationMessage.MethodSwitch -> put("method", JsonPrimitive(message.method.wire))
            is DeviceVerificationMessage.Cancel -> put("reason", JsonPrimitive(message.reason.wire))
        }
    }
}

/**
 * Un message servi à SA génération destinataire (`GET /e2ee/devices/self/verifications`). [relayedFrom] est la génération
 * que le relais a vérifiée ; [answeredBy] n'existe que sur un `cancel(accepted-elsewhere)` substitué à une copie en attente.
 *
 * [raw] est le message tel que servi, et [message] sa lecture par les schémas du relais (`null` s'il ne les passe pas : une
 * version future, une forme fausse). Un message illisible RESTE dans la page : il se lit par [read], qui dit quoi répondre
 * (`cancel(unsupported)` ou `cancel(unexpected-message)`, § 4.8), et son [id] s'accuse comme les autres.
 */
public data class ServedDeviceVerification(
    val id: String,
    val relayedFrom: DeviceGenerationRef,
    val raw: JsonElement,
    val message: DeviceVerificationMessage?,
    val answeredBy: DeviceGenerationRef?,
    val createdAt: String,
) {
    /** La lecture à la réception (§ 4.8) par CETTE génération, la génération émettrice étant celle que le relais a vérifiée. */
    public fun read(account: String, self: VerificationDescriptor, peer: DeviceGenerationRef? = null): DeviceVerificationReading =
        DeviceVerificationReception.read(raw, DeviceVerificationReceptionContext(account, self, relayedFrom, peer))

    public companion object {
        /** L'enveloppe d'un message servi, décodée SEULE : mal formée, elle est écartée (`null`) sans empêcher ses voisines. */
        public fun decodeOrNull(element: JsonElement): ServedDeviceVerification? {
            val o = element as? JsonObject ?: return null
            val id = (o["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { RELAY_OBJECT_ID.matches(it) } ?: return null
            val answeredBy = o["answeredBy"]?.takeUnless { it is JsonNull }?.let { DeviceGenerationRef.decodeOrNull(it) ?: return null }
            val raw = o["message"]?.takeUnless { it is JsonNull } ?: return null
            return ServedDeviceVerification(
                id = id,
                relayedFrom = DeviceGenerationRef.decodeOrNull(o["relayedFrom"]) ?: return null,
                raw = raw,
                message = DeviceVerificationMessages.decode(raw),
                answeredBy = answeredBy,
                createdAt = (o["createdAt"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null,
            )
        }

        public fun decodeAll(array: JsonArray): List<ServedDeviceVerification> = array.mapNotNull { decodeOrNull(it) }
    }
}

/** À qui s'adresse un message : tous mes autres appareils actifs capables, ou la génération nommée après une course (§ 4.6). */
public sealed interface DeviceVerificationTarget {
    public data object Others : DeviceVerificationTarget
    public data class Generation(val ref: DeviceGenerationRef) : DeviceVerificationTarget
}

/** Ce que le relais rend à l'émetteur : un identifiant par copie déposée, et les générations atteintes. */
public data class DeviceVerificationSent(val ids: List<String>, val recipients: List<DeviceGenerationRef>)

/** Une page du `GET` : les messages non expirés de CETTE génération, et le curseur du suivant. */
public data class DeviceVerificationPage(val verifications: List<ServedDeviceVerification>, val nextCursor: String?)

/** Les corps du relais, bruts dans les deux sens (aucune coercition) : `E2eeJson` ne les décode pas à notre place. */
public object DeviceVerificationRelayBodies {
    private fun generation(ref: DeviceGenerationRef): JsonObject = buildJsonObject {
        put("deviceId", JsonPrimitive(ref.deviceId))
        put("registrationId", JsonPrimitive(ref.registrationId))
    }

    public fun send(to: DeviceVerificationTarget, message: DeviceVerificationMessage): JsonObject = buildJsonObject {
        put(
            "to",
            when (to) {
                DeviceVerificationTarget.Others -> JsonPrimitive("others")
                is DeviceVerificationTarget.Generation -> generation(to.ref)
            },
        )
        put("message", DeviceVerificationMessages.encode(message))
    }

    /** `deviceVerificationAckSchema` : 1 à 200 identifiants par accusé. */
    public const val ACK_MAX_IDS: Int = 200

    public fun ack(ids: List<String>): JsonObject = buildJsonObject { put("ids", JsonArray(ids.map { JsonPrimitive(it) })) }

    /** L'accusé du dépôt : chaque identifiant repartira dans un `ack`, chaque génération est une place servie. */
    public fun decodeSent(data: JsonElement): DeviceVerificationSent? {
        val o = data as? JsonObject ?: return null
        val ids = (o["ids"] as? JsonArray)?.map { element ->
            (element as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { RELAY_OBJECT_ID.matches(it) } ?: return null
        } ?: return null
        val recipients = (o["recipients"] as? JsonArray)?.map { DeviceGenerationRef.decodeOrNull(it) ?: return null } ?: return null
        return DeviceVerificationSent(ids, recipients)
    }

    /** Une page du `GET` ; un curseur hors forme est écarté (il ferait refuser chaque `?after=` suivant). */
    public fun decodePage(data: JsonElement): DeviceVerificationPage? {
        val o = data as? JsonObject ?: return null
        val list = o["verifications"] as? JsonArray ?: return null
        val cursor = (o["nextCursor"] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content?.takeIf { RELAY_OBJECT_ID.matches(it) }
        return DeviceVerificationPage(ServedDeviceVerification.decodeAll(list), cursor)
    }

    public fun decodeAcknowledged(data: JsonElement): Int? =
        ((data as? JsonObject)?.get("acknowledged") as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
}
