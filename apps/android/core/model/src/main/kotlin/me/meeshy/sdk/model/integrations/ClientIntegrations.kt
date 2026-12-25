package me.meeshy.sdk.model.integrations

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * **Les services tiers que l'appareil appelle lui-même** (#22989, miroir de `ClientIntegrations` d'iOS) : ce que
 * `GET /integrations` sert à la plateforme que l'appel déclare. Une clé absente ou mal formée vaut service fermé — la
 * fonction qu'il porte est ABSENTE, jamais grisée. Une clé ne s'embarque, ne s'écrit et ne s'imprime nulle part.
 */
class ClientIntegrations private constructor(val klipyKey: String?) {

    override fun toString(): String = "ClientIntegrations(klipy=${if (klipyKey == null) "absent" else "servi"})"

    companion object {
        val NONE: ClientIntegrations = ClientIntegrations(null)
        private val KEY = Regex("[A-Za-z0-9_-]{16,128}")

        fun from(served: JsonObject?): ClientIntegrations {
            val key = ((served?.get("klipy") as? JsonObject)?.get("key") as? JsonPrimitive)?.takeIf { it.isString }?.content
            return if (key != null && KEY.matches(key)) ClientIntegrations(key) else NONE
        }
    }
}
