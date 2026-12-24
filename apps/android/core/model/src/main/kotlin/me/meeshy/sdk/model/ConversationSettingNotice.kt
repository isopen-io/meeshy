package me.meeshy.sdk.model

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.lifetime.MessageLifetime

/**
 * **L'avis d'un réglage COMMUN de la conversation** : la durée de vie des messages (#26334) ou le fond posé pour tous
 * (#26356). Il dit qui l'a changé, jamais quel fond. Miroir des deux dernières familles de `parseConversationNotice`
 * (`packages/shared/utils/conversation-notice.ts`, qui fait foi) ; la phrase vit dans [ConversationSettingNoticeText].
 */
sealed interface ConversationSettingNotice {
    val actor: Actor

    data class Actor(val participantId: String, val displayName: String)

    /** [seconds] nul : la durée de vie est désactivée. */
    data class Lifetime(override val actor: Actor, val seconds: Long?) : ConversationSettingNotice

    data class Background(override val actor: Actor, val change: Change) : ConversationSettingNotice {
        /** [RESET] : chacun retrouve le fond du type de la conversation. */
        enum class Change(val wire: String) {
            SET("set"),
            RESET("reset"),
            ;

            companion object {
                fun fromWire(raw: String?): Change? = entries.firstOrNull { it.wire == raw }
            }
        }
    }

    companion object {
        const val LIFETIME_KIND = "message-lifetime"
        const val BACKGROUND_KIND = "conversation-background"

        /** VALIDE plutôt que caste : une forme fausse n'est pas un avis, le fil garde `content`. */
        fun parse(metadata: JsonElement?): ConversationSettingNotice? {
            val root = metadata as? JsonObject ?: return null
            return when (root.strictText("kind")) {
                LIFETIME_KIND -> lifetime(root)
                BACKGROUND_KIND -> background(root)
                else -> null
            }
        }

        private fun lifetime(root: JsonObject): Lifetime? {
            val actor = actorOf(root) ?: return null
            val raw = root["seconds"] ?: return null
            if (raw is JsonNull) return Lifetime(actor, seconds = null)
            val seconds = MessageLifetime.wholeNumber(raw) ?: return null
            return MessageLifetime.partsOfSeconds(seconds)?.let { Lifetime(actor, seconds) }
        }

        private fun background(root: JsonObject): Background? {
            val actor = actorOf(root) ?: return null
            return Background.Change.fromWire(root.strictText("change"))?.let { Background(actor, it) }
        }

        private fun actorOf(root: JsonObject): Actor? {
            val raw = root["actor"] as? JsonObject ?: return null
            val participantId = raw.strictText("participantId")?.takeIf { it.isNotEmpty() } ?: return null
            val displayName = raw.strictText("displayName")?.takeIf { it.isNotEmpty() } ?: return null
            return Actor(participantId, displayName)
        }
    }
}
