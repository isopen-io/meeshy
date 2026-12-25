package me.meeshy.sdk.model

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * **La trace d'un regard** (#26335) : quelqu'un a épié, capturé ou enregistré la conversation.
 *
 * Une ligne du fil au nom de la personne, une par personne et par geste, que le serveur réécrit sous le MÊME identifiant
 * quand le geste se répète. Le sens voyage dans `Message.metadata` (`kind == "conversation-trace"`), la phrase se compose
 * chez le lecteur ([ConversationTraceText]) et `content` n'est qu'un repli français. Miroir de `parseConversationTrace`
 * (`packages/shared/utils/conversation-trace.ts`, qui fait foi).
 */
data class ConversationTraceMetadata(
    val actor: Actor,
    val action: Action,
    /** Combien de fois ; 1 quand la ligne ne le dit pas, [MAX_COUNT] au plus. */
    val count: Int = 1,
) {
    /** [isAnonymous] est OBLIGATOIRE sur le fil : un invité peut porter le nom d'un membre, la ligne le dit donc invité. */
    data class Actor(val participantId: String, val displayName: String, val isAnonymous: Boolean)

    enum class Action(val wire: String) {
        PEEK("peek"),
        SCREENSHOT("screenshot"),
        RECORDING("recording"),
        ;

        companion object {
            fun fromWire(raw: String?): Action? = entries.firstOrNull { it.wire == raw }
        }
    }

    companion object {
        const val KIND = "conversation-trace"
        const val MAX_COUNT = 999

        /** VALIDE plutôt que caste : un geste inconnu ou un acteur illisible ne font pas une trace, le fil garde `content`. */
        fun parse(metadata: JsonElement?): ConversationTraceMetadata? {
            val root = metadata as? JsonObject ?: return null
            if (root.strictText("kind") != KIND) return null
            val action = Action.fromWire(root.strictText("action")) ?: return null
            val rawActor = root["actor"] as? JsonObject ?: return null
            val participantId = rawActor.strictText("participantId")?.takeIf { it.isNotEmpty() } ?: return null
            val displayName = rawActor.strictText("displayName")?.takeIf { it.isNotEmpty() } ?: return null
            val isAnonymous = rawActor.flag("isAnonymous") ?: return null
            return ConversationTraceMetadata(Actor(participantId, displayName, isAnonymous), action, countOf(root["count"]))
        }

        private fun countOf(element: JsonElement?): Int {
            val raw = (element as? JsonPrimitive)?.takeIf { it !is JsonNull && !it.isString } ?: return 1
            val value = raw.content.toDoubleOrNull()?.takeIf { it == Math.rint(it) && it > 1 } ?: return 1
            return minOf(value, MAX_COUNT.toDouble()).toInt()
        }
    }
}
