package me.meeshy.sdk.model

import kotlinx.serialization.json.JsonObject

/**
 * **L'avis d'une action faite pendant un appel** (#24124) — « Karim a fait une capture d'écran de
 * l'appel », « Karim a partagé son écran ».
 *
 * Même contrat que l'avis de capture ([CaptureNoticeMetadata]) : le sens voyage dans
 * `Message.metadata` (`kind == "call-action"`), la phrase se compose CHEZ LE LECTEUR
 * ([CallActionNoticeText]), et `content` n'est qu'un repli français pour les clients d'avant.
 * L'avis ne porte AUCUN contenu de l'appel : l'acteur, l'action, l'identifiant de l'appel.
 *
 * Miroir de `parseCallActionNotice` (`packages/shared/utils/call-action-notice.ts`, qui fait foi).
 * La capture d'écran (une image) et l'enregistrement d'écran (une vidéo) sont deux actions
 * DISTINCTES (#24123). Le partage et l'enregistrement d'écran disent aussi leur arrêt (directive du 2026-12-16).
 */
data class CallActionNoticeMetadata(
    val actor: Actor,
    val action: Action,
    val callId: String,
) {
    data class Actor(val participantId: String, val displayName: String)

    enum class Action(val wire: String) {
        SCREENSHOT("screenshot"),
        SCREEN_RECORDING("screen-recording"),
        SCREEN_RECORDING_STOPPED("screen-recording-stopped"),
        SCREEN_SHARE("screen-share"),
        SCREEN_SHARE_STOPPED("screen-share-stopped"),
        CALL_RECORDING_STARTED("call-recording-started"),
        CALL_RECORDING_STOPPED("call-recording-stopped"),
        ;

        companion object {
            fun fromWire(raw: String?): Action? = entries.firstOrNull { it.wire == raw }
        }
    }

    companion object {
        const val KIND = "call-action"

        /**
         * VALIDE plutôt que caste : une action inconnue (publiée par une version plus récente),
         * un appel sans identifiant ou un acteur illisible ne font pas un avis — le message
         * retombe alors sur son `content`.
         */
        fun parse(metadata: JsonObject?): CallActionNoticeMetadata? {
            if (metadata.strictText("kind") != KIND) return null
            val rawActor = metadata?.get("actor") as? JsonObject ?: return null
            val participantId = rawActor.strictText("participantId")?.takeIf { it.isNotEmpty() } ?: return null
            val displayName = rawActor.strictText("displayName")?.takeIf { it.isNotEmpty() } ?: return null
            val action = Action.fromWire(metadata.strictText("action")) ?: return null
            val callId = metadata.strictText("callId")?.takeIf { it.isNotEmpty() } ?: return null
            return CallActionNoticeMetadata(
                actor = Actor(participantId = participantId, displayName = displayName),
                action = action,
                callId = callId,
            )
        }
    }
}
