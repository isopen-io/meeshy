package me.meeshy.sdk.model.relation

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull

/** Le verdict servi d'UNE capacité : ouverte ou fermée pour ce cercle, et le plancher de la matrice (`circle`). */
public data class ServedCapability(val open: Boolean, val circle: RelationLevel)

/**
 * La fiche par cercle que la passerelle sert sur `GET /directory/people/:handle?as=<cercle>&expand=circle` (#18861) : ce
 * qu'un lecteur ORDINAIRE de ce cercle reçoit de ma vitrine, jugé avec MON âge déclaré et MON rôle — ce que l'écran ne sait pas.
 * Miroir de `decodeProfileCircleView` (`apps/web/src/lib/api/profile-circle.ts`) : fermé par défaut.
 *
 * Un état qui n'est pas `open` se lit FERMÉ ; une capacité dont le cercle est illisible est écartée (une rangée qui ne dit pas
 * ce qui l'ouvre n'aurait rien à montrer) ; une charge sans niveau lisible ni `capabilities` ne sert AUCUN verdict (`null`).
 * Les clés sont celles du contrat partagé (`PROFILE_CAPABILITY_FEATURE`), non typées ici : une capacité servie après ce
 * client reste une clé que personne ne demande.
 */
public data class ProfileCircleView(val level: RelationLevel, val capabilities: Map<String, ServedCapability>) {

    internal fun encode(): JsonObject = buildJsonObject {
        put("level", JsonPrimitive(level.wire))
        put(
            "capabilities",
            buildJsonObject {
                capabilities.forEach { (key, capability) ->
                    put(
                        key,
                        buildJsonObject {
                            put("state", JsonPrimitive(if (capability.open) OPEN else "locked"))
                            put("circle", JsonPrimitive(capability.circle.wire))
                        },
                    )
                }
            },
        )
    }

    public companion object {
        private const val OPEN = "open"

        public fun decode(element: JsonElement?): ProfileCircleView? {
            val root = element as? JsonObject ?: return null
            val level = levelOf(root["level"]) ?: return null
            val raw = root["capabilities"] as? JsonObject ?: return null
            val capabilities = raw.mapNotNull { (key, value) -> served(value)?.let { key to it } }.toMap()
            return ProfileCircleView(level, capabilities)
        }

        private fun served(value: JsonElement): ServedCapability? {
            val state = value as? JsonObject ?: return null
            val circle = levelOf(state["circle"]) ?: return null
            return ServedCapability(open = (state["state"] as? JsonPrimitive)?.contentOrNull == OPEN, circle = circle)
        }

        private fun levelOf(element: JsonElement?): RelationLevel? {
            val wire = (element as? JsonPrimitive)?.contentOrNull ?: return null
            return RelationLevel.entries.firstOrNull { it.wire == wire }
        }
    }
}
