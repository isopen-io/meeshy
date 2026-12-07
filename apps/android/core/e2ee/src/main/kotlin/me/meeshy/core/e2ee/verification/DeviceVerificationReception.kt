package me.meeshy.core.e2ee.verification

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

/** Ce que la réception fait d'un message : le traiter, y répondre par `cancel(reason)`, ou l'ignorer sans rien compter. */
public sealed interface DeviceVerificationReading {
    public data class Accepted(val message: DeviceVerificationMessage) : DeviceVerificationReading

    /** [cancel] vaut [DeviceVerificationCancelReason.UNSUPPORTED] ou [DeviceVerificationCancelReason.UNEXPECTED_MESSAGE]. */
    public data class Refused(val cancel: DeviceVerificationCancelReason) : DeviceVerificationReading

    public data object Ignored : DeviceVerificationReading
}

/**
 * Ce que la génération qui reçoit sait d'elle-même et de la transaction : son compte (minuscules), son descripteur, la
 * génération émettrice telle que le relais l'a vérifiée (posée HORS du message), et le pair de la transaction ouverte pour
 * ce `tx`, s'il y en a une.
 */
public data class DeviceVerificationReceptionContext(
    val account: String,
    val self: VerificationDescriptor,
    val relayedFrom: DeviceGenerationRef,
    val peer: DeviceGenerationRef? = null,
)

/**
 * LA VALIDATION À LA RÉCEPTION (spec 2026-11-17 § 4.8), miroir de `readVerificationMessage`
 * (`packages/shared/encryption/device-verification/messages.ts`) :
 *  - un champ dont le NOM évoque une clé privée, une forme fausse, un champ en trop : `cancel(unexpected-message)` ;
 *  - `v` présent et différent de 1 : `cancel(unsupported)` ;
 *  - `request` / `accept` : `from.userId` est mon compte, `from` n'est pas moi (ni ma place, ni ma clé), et `from` est la
 *    génération que le relais a vérifiée ;
 *  - tout AUTRE message d'une transaction ouverte doit venir de son pair ; sinon il est IGNORÉ (un tiers ne fait pas
 *    échouer la comparaison de deux autres appareils).
 *
 * Ne journalise rien.
 */
public object DeviceVerificationReception {
    private val PRIVATE_KEY_FIELD = Regex("private|secret|privkey|seed", RegexOption.IGNORE_CASE)

    private fun containsPrivateKeyField(element: JsonElement): Boolean = when (element) {
        is JsonArray -> element.any { containsPrivateKeyField(it) }
        is JsonObject -> element.entries.any { (key, inner) -> PRIVATE_KEY_FIELD.containsMatchIn(key) || containsPrivateKeyField(inner) }
        else -> false
    }

    private fun declaresAnotherVersion(element: JsonElement): Boolean {
        val version = (element as? JsonObject)?.takeIf { it.containsKey("v") }?.get("v") ?: return false
        val primitive = version as? JsonPrimitive ?: return true
        return primitive is JsonNull || primitive.isString || primitive.intOrNull != DeviceVerificationMessages.VERSION
    }

    private fun DeviceGenerationRef.sameAs(other: DeviceGenerationRef): Boolean =
        deviceId == other.deviceId && registrationId == other.registrationId

    private fun VerificationDescriptor.generation(): DeviceGenerationRef = DeviceGenerationRef(deviceId, registrationId)

    private val unexpected = DeviceVerificationReading.Refused(DeviceVerificationCancelReason.UNEXPECTED_MESSAGE)

    public fun read(raw: JsonElement, context: DeviceVerificationReceptionContext): DeviceVerificationReading {
        if (containsPrivateKeyField(raw)) return unexpected
        if (declaresAnotherVersion(raw)) return DeviceVerificationReading.Refused(DeviceVerificationCancelReason.UNSUPPORTED)
        val message = DeviceVerificationMessages.decode(raw) ?: return unexpected
        val from = when (message) {
            is DeviceVerificationMessage.Request -> message.from
            is DeviceVerificationMessage.Accept -> message.from
            else -> {
                val peer = context.peer
                return if (peer != null && !context.relayedFrom.sameAs(peer)) {
                    DeviceVerificationReading.Ignored
                } else {
                    DeviceVerificationReading.Accepted(message)
                }
            }
        }
        return when {
            from.userId != context.account -> unexpected
            DeviceDescriptorCodec.isSelf(from, context.self) -> unexpected
            !from.generation().sameAs(context.relayedFrom) -> unexpected
            else -> DeviceVerificationReading.Accepted(message)
        }
    }
}
